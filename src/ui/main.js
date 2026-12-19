// Page logic: owns the worker, keeps the latest numbers, and repaints once per display frame.
// All talk with the worker follows PROTOCOL.md. Which worker is used is decided in backend.js.
//
// The live view shows few words: numbers, two status pills and the chart carry it. The sentences
// behind them (what the gate rests on, why it shut, what the monitor caught, the evidence table)
// are one click away in a details popover, built here from the same state.

import { FAKE, SEED, createWorker, embedText } from './backend.js';
import { num, pct, sure, ratio, isNum } from './format.js';
import { createChart } from './chart.js';
import { createStream } from './stream.js';
import { createTry } from './tryit.js';
import { theme, toggleTheme, onThemeChange } from './theme.js';
import { compact, handheld, onLayoutChange, onTapOutside } from './layout.js';

const DRIFT_MIN_SEEN = 1200;     // "Change the traffic" unlocks here, once the gate has opened: before that there is nothing to hand back
const SLOW_SPEED = 25;           // playback speed while a change of traffic is being shown
const SLOW_REQUESTS = 600;       // ...for at most this many requests after the change

// What 10% audits bought and cost in the 20 measured runs at each rate (results/RESULTS.md, section 7)
const AUDIT_TRADE_OFF = 'At 5% the gate has thinner evidence, so it shuts on false alarms more often and can turn over-cautious late in a run. In 20 test runs, 10% against 5%: 41 shuts against 59, calls saved about the same (7,318 against 7,283), agreement about half a point lower (96.1% against 96.6%).';
const AUDIT_CAVEAT = 'Tested 5% to 40%: 10% saved as many calls as 5% with fewer gate shuts and far fewer over-cautious stretches; higher rates cost calls. 10% was chosen after seeing those results.';

const $ = (id) => document.getElementById(id);

const ui = {
  live: $('live'),
  startBtn: $('startBtn'), driftBtn: $('driftBtn'), monitorBtn: $('monitorBtn'),
  restartBtn: $('restartBtn'), retrain: $('retrain'), fakeTag: $('fakeTag'), h1Weights: $('h1Weights'),
  segLabel: $('segLabel'),
  gatePill: $('gatePill'), gatePillText: $('gatePillText'), gatePillShort: $('gatePillShort'),
  monitorPill: $('monitorPill'), monitorPillText: $('monitorPillText'), monitorPillShort: $('monitorPillShort'),
  driftFull: $('driftFull'), driftShort: $('driftShort'),
  errorBar: $('errorBar'), errorText: $('errorText'), errorRestart: $('errorRestart'),
  vSeen: $('vSeen'), sSeen: $('sSeen'), vBig: $('vBig'), sBig: $('sBig'), vSaved: $('vSaved'), sSaved: $('sSaved'),
  matchTile: $('matchTile'), vMatch: $('vMatch'), sMatch: $('sMatch'),
  shareValue: $('shareValue'), shareSub: $('shareSub'), splitBar: $('splitBar'),
  splitSmall: $('splitSmall'), splitBig: $('splitBig'),
  sourceNote: $('sourceNote'), aboutStandIn: $('aboutStandIn'), aboutModel: $('aboutModel'),
  aboutIntents: $('aboutIntents'), aboutTarget: $('aboutTarget'),
  speedBtns: [...document.querySelectorAll('.seg-btn[data-speed]')],
  auditBtns: [...document.querySelectorAll('.seg-btn[data-audit]')], auditInfo: $('auditInfo'),
  pop: $('pop'), popBody: $('popBody'), popClose: $('popClose'), themeBtn: $('themeBtn'),
  dock: $('dock'), moreBtn: $('moreBtn'), moreSheet: $('moreSheet'), tableBtn: $('tableBtn'), keyTarget: $('keyTarget'),
  speedSeg: document.querySelector('.controls > .seg:not(.audit)'), auditSeg: document.querySelector('.controls > .seg.audit'),
};

const state = {
  phase: 'loading',            // loading | idle | running | paused | done
  meta: null,
  speed: 100,                  // the speed the viewer chose
  monitorOn: true,
  auditRate: 0.1,              // share of the small model's answers also sent to the big model: 0.1 (default) or 0.05, chosen before a run
  runNo: 0,                    // runs started on this worker; messages from any other run are dropped
  workerBroken: false,
  dirty: true,
  pop: null,                   // which details popover is open: 'gate' | 'monitor' | 'match' | 'audit' | null
  ...freshRun(),
};

// everything that belongs to one run and is forgotten on restart
function freshRun() {
  return {
    tick: null,                // latest tick of the current run
    driftRequested: false,
    everOpened: false,
    gateEvent: null,           // last gate-open / gate-shut / alarm / recovered event: { kind, n, detail, info }
    alarmAt: null,             // latest alarm
    alarmDetail: '',
    recoveredAt: null,
    slow: null,                // { until } while playback is slowed to show a change of traffic
    caught: null,              // after a change of traffic: { since, alarmAt, wrongNew, exact, lastN }
    retrain: null,             // { labels, ms } of the last retraining seen
    shutTotals: { audits: 0, failed: 0 },   // audit counts last seen with the gate shut (audits only happen while it is open)
    openBase: null,            // those counts as the gate last opened
    lastOpen: null,            // { audits, failed } during the latest open stretch that has ended; null if the worker sends no counts
    retrainFlashAt: 0,
  };
}

const chart = createChart({
  canvas: $('chart'), body: $('chartBody'), tip: $('chartTip'),
  tableView: $('tableView'), tableRows: $('tableRows'), tableBtn: $('tableBtn'),
  viewBtns: [...document.querySelectorAll('#chartViews .view-btn')], figure: document.querySelector('.card.chart'),
});
const stream = createStream({ list: $('rows'), note: $('streamNote'), flow: $('flow') });
const tryIt = createTry({
  form: $('tryForm'), input: $('tryInput'), button: $('tryBtn'), out: $('tryOut'), chips: $('tryChips'),
  embedText,
  post: (msg) => post(msg),
  onError: (err) => showError(err && err.message ? err.message : 'The message could not be sent to the simulation.'),
  getPhase: () => state.phase,
});

// ---- worker ------------------------------------------------------------------------------------
let worker = null;

function boot() {
  state.workerBroken = false;
  state.runNo = 0;
  try {
    worker = createWorker();
  } catch (err) {
    workerFailed(err && err.message);
    return;
  }
  worker.onmessage = (e) => handle(e.data);
  worker.onerror = (e) => { if (e && e.preventDefault) e.preventDefault(); workerFailed(e && e.message); };
  worker.onmessageerror = () => workerFailed('a message from the simulation could not be read');
  post({ type: 'init' });
}

function post(msg) {
  if (worker && !state.workerBroken) worker.postMessage(msg);
}

function workerFailed(detail) {
  state.workerBroken = true;
  const what = FAKE
    ? 'The stand-in simulation stopped.'
    : 'The simulation (src/worker.js) could not be loaded or stopped. Add ?fake=1 to the address to run the stand-in instead.';
  showError(detail ? `${what} (${detail})` : what);
  tryIt.onWorkerError();
  if (state.phase === 'running') state.phase = 'paused';
  syncControls();
}

function handle(msg) {
  if (!msg || typeof msg !== 'object') return;
  const live = state.phase === 'running' || state.phase === 'paused';
  const ofThisRun = !isNum(msg.run) || msg.run === state.runNo;
  switch (msg.type) {
    case 'ready':
      onReady(msg.meta);
      break;
    case 'tick':
      if (!live || !ofThisRun) return;         // late messages from a run that was reset
      onTick(msg);
      break;
    case 'point':
      if (!live || !ofThisRun) return;
      chart.addPoint(msg);
      break;
    case 'event':
      if (!live || !ofThisRun) return;
      onEvent(msg);
      break;
    case 'classified':
      tryIt.onClassified(msg);
      break;
    case 'done':
      if (!live || !ofThisRun) return;
      endSlow(false);
      state.phase = 'done';
      state.dirty = true;
      syncControls();
      break;
    case 'error': {
      const text = typeof msg.message === 'string' && msg.message ? msg.message : 'The simulation reported an error without a description.';
      if (msg.id != null && tryIt.onClassifyError(msg.id, text)) break;   // about one typed message: the run carries on
      showError(text);
      tryIt.onWorkerError();
      break;
    }
    default:
      break;
  }
}

function onTick(msg) {
  const wasOpen = !!(state.tick && state.tick.gate && state.tick.gate.open);
  const first = !state.tick;
  state.tick = msg;
  const gate = msg.gate || {};
  if (gate.open) state.everOpened = true;
  // a typed-message card on screen is asked again when the gate moves, so it never contradicts the pills
  if (first || !!gate.open !== wasOpen) tryIt.refresh();

  // audits while the gate was open, so a shut can say whether any audit had failed. The big model
  // re-checks only what the small model answered, so the counts stand still while the gate is shut.
  const tot = msg.totals || {};
  const counts = isNum(tot.audits) && isNum(tot.auditedWrong) ? { audits: tot.audits, failed: tot.auditedWrong } : null;
  if (gate.open) {
    if (!wasOpen) state.openBase = state.shutTotals;
  } else {
    if (wasOpen) {
      state.lastOpen = counts && state.openBase
        ? { audits: counts.audits - state.openBase.audits, failed: counts.failed - state.openBase.failed }
        : null;
    }
    state.shutTotals = counts;
  }

  // retraining: the worker says so in `refit`; failing that, the count of answers learned from moving is the sign
  const labels = msg.totals && isNum(msg.totals.labels) ? msg.totals.labels : null;
  const refit = msg.refit && typeof msg.refit === 'object' ? msg.refit : null;
  const trainedOn = refit && isNum(refit.labels) ? refit.labels : labels;
  if (isNum(trainedOn) && trainedOn > 0 && (!state.retrain || state.retrain.labels !== trainedOn)) {
    state.retrain = { labels: trainedOn, ms: refit && isNum(refit.ms) ? refit.ms : null };
    state.retrainFlashAt = performance.now();
  }

  // after a change of traffic: count the small model's wrong answers on the new kinds until the alarm
  const drift = msg.drift || {};
  if (drift.active && isNum(drift.since)) {
    if (!state.caught) state.caught = { since: drift.since, alarmAt: null, wrongNew: 0, exact: true, lastN: drift.since };
    if (state.slow && state.slow.until == null) state.slow.until = drift.since + SLOW_REQUESTS;
    const c = state.caught;
    for (const ev of Array.isArray(msg.events) ? msg.events : []) {
      if (!ev || !isNum(ev.n) || ev.n <= c.lastN) continue;
      if (c.alarmAt != null && ev.n > c.alarmAt) break;       // the count is closed at the alarm
      if (ev.n > c.lastN + 1) c.exact = false;                // a request went by unseen (only at very high speed)
      c.lastN = ev.n;
      if (ev.isNew && ev.route === 'small' && ev.agree === false) c.wrongNew += 1;
    }
  }
  if (state.slow && state.slow.until != null && isNum(msg.seen) && msg.seen >= state.slow.until) endSlow(true);

  stream.push(msg.events, performance.now());
  chart.setSeen(msg.seen);
  state.dirty = true;
}

function onEvent(msg) {
  chart.addEvent(msg);
  const detail = typeof msg.detail === 'string' ? msg.detail : '';
  const info = msg.info && typeof msg.info === 'object' ? msg.info : {};
  if (['gate-open', 'gate-shut', 'alarm', 'recovered'].includes(msg.kind)) state.gateEvent = { kind: msg.kind, n: msg.n, detail, info };
  if (msg.kind === 'alarm') {
    state.alarmAt = msg.n;
    state.alarmDetail = detail;
    state.recoveredAt = null;
    if (state.caught && state.caught.alarmAt == null && isNum(msg.n) && msg.n >= state.caught.since) state.caught.alarmAt = msg.n;
  }
  if (msg.kind === 'recovered') {
    state.recoveredAt = msg.n;
    endSlow(true);
  }
  state.dirty = true;
}

// A readable name for the big model. The worker may send a short one (`teacher.display`); otherwise it is
// worked out from the name, e.g. "deepseek-flash (DeepSeek-V4.1-Flash-1214)" -> "DeepSeek V4.1 Flash".
function displayName(teacher) {
  if (typeof teacher.display === 'string' && teacher.display.trim()) return teacher.display.trim();
  const name = typeof teacher.name === 'string' ? teacher.name.trim() : '';
  if (!name) return '';
  const inner = name.match(/\(([^)]+)\)/);
  let out = inner ? inner[1].trim() : name;
  if (!/\s/.test(out)) out = out.replace(/-\d{3,}$/, '').replace(/[-_]+/g, ' ');
  return out;
}

function onReady(meta) {
  const m = meta && typeof meta === 'object' ? meta : {};
  state.meta = {
    nStream: isNum(m.nStream) ? m.nStream : null,
    intents: Array.isArray(m.intents) ? m.intents : [],
    heldOut: Array.isArray(m.heldOut) ? m.heldOut : [],
    weights: isNum(m.weights) ? m.weights : null,
    teacher: m.teacher && typeof m.teacher === 'object' ? m.teacher : { kind: 'stand-in', name: '', note: '' },
    target: isNum(m.target) ? m.target : 0.95,
  };
  const meta2 = state.meta;
  chart.setMeta(meta2);
  stream.setMeta(meta2);
  tryIt.setMeta(meta2);

  const standIn = meta2.teacher.kind !== 'model';
  const teacherName = displayName(meta2.teacher);
  const teacherNote = typeof meta2.teacher.note === 'string' ? meta2.teacher.note.trim() : '';

  // the small model's size sits in the headline
  ui.h1Weights.textContent = meta2.weights != null ? ` (${num(meta2.weights)} weights)` : '';

  // where the big model's answers come from: one short line by the stream, the rest below the live view
  // one line that always fits; the second piece shows only where there is room for all of it
  ui.sourceNote.replaceChildren();
  const first = document.createElement('span');
  const lead = document.createElement('strong');
  lead.textContent = 'Big model: ';
  first.append(lead, document.createTextNode(standIn ? 'dataset labels' : (teacherName || 'a recorded model')));
  const second = document.createElement('span');
  second.textContent = standIn ? '(not a model)' : '(recorded answers)';
  ui.sourceNote.append(first, second);
  ui.sourceNote.title = standIn
    ? 'Saved answers replayed, not live calls. In this run they are the dataset\u2019s own labels; no model was called.'
    : 'Its answers were recorded once and are replayed here; nothing is called live. ' + teacherNote;

  ui.aboutStandIn.hidden = !standIn;
  ui.aboutModel.hidden = standIn;
  for (const node of document.querySelectorAll('.teacher-name')) node.textContent = teacherName || 'The big model';

  if (meta2.intents.length) ui.aboutIntents.textContent = num(meta2.intents.length);
  ui.aboutTarget.textContent = pct(meta2.target);
  setText(ui.keyTarget, pct(meta2.target));

  if (state.phase === 'loading') state.phase = 'idle';
  syncControls();
  state.dirty = true;
}

// ---- controls ----------------------------------------------------------------------------------
function startRun() {
  clearRun();
  state.runNo += 1;
  post({ type: 'start', seed: SEED, speed: state.speed, monitor: state.monitorOn, audit: state.auditRate });
  state.phase = 'running';
  state.dirty = true;
  syncControls();
}

function clearRun() {
  Object.assign(state, freshRun());
  chart.reset();
  stream.reset();
  state.dirty = true;
}

ui.startBtn.addEventListener('click', () => {
  if (state.phase === 'idle') startRun();
  else if (state.phase === 'running') { post({ type: 'pause' }); state.phase = 'paused'; }
  else if (state.phase === 'paused') { post({ type: 'resume' }); state.phase = 'running'; }
  else if (state.phase === 'done') { post({ type: 'reset' }); tryIt.reset(); startRun(); }
  state.dirty = true;
  syncControls();
});

function restart() {
  hideError();
  closePop();
  closeMore();
  tryIt.reset();
  if (state.workerBroken) {
    if (worker) worker.terminate();
    state.phase = 'loading';
    clearRun();
    paint();
    boot();
    return;
  }
  if (state.phase === 'loading') return;
  post({ type: 'reset' });
  state.phase = 'idle';
  clearRun();
  paint();                       // clear every number and word now, not a frame later
  state.dirty = false;
}
ui.restartBtn.addEventListener('click', restart);
ui.errorRestart.addEventListener('click', restart);

function canChangeTraffic() {
  const seen = state.tick && isNum(state.tick.seen) ? state.tick.seen : 0;
  return state.everOpened && seen >= DRIFT_MIN_SEEN;
}

ui.driftBtn.addEventListener('click', () => {
  if (state.driftRequested || !(state.phase === 'running' || state.phase === 'paused') || !canChangeTraffic()) return;
  state.driftRequested = true;
  post({ type: 'drift' });
  // slow down so the change, the alarm and the recovery can be watched; the chosen speed comes back afterwards
  if (state.speed > SLOW_SPEED) {
    state.slow = { until: null };
    post({ type: 'speed', speed: SLOW_SPEED });
  }
  state.dirty = true;
  syncControls();
});

function endSlow(restore) {
  if (!state.slow) return;
  state.slow = null;
  if (restore && (state.phase === 'running' || state.phase === 'paused')) post({ type: 'speed', speed: state.speed });
  state.dirty = true;
}

ui.monitorBtn.addEventListener('click', () => {
  if (state.phase !== 'idle' && state.phase !== 'loading') return;
  state.monitorOn = !state.monitorOn;
  syncControls();
  state.dirty = true;
});

// the audit rate can be chosen before a run starts, like the monitor
for (const btn of ui.auditBtns) {
  btn.addEventListener('click', () => {
    if (state.phase !== 'idle' && state.phase !== 'loading') return;
    const v = Number(btn.dataset.audit);
    if (v !== 0.05 && v !== 0.1) return;
    state.auditRate = v;
    syncControls();
    state.dirty = true;
  });
}

for (const btn of ui.speedBtns) {
  btn.addEventListener('click', () => {
    const v = Number(btn.dataset.speed);
    if (!isNum(v) || v <= 0) return;
    state.speed = v;
    state.slow = null;                         // choosing a speed by hand ends the automatic slow-down
    if (state.phase === 'running' || state.phase === 'paused') post({ type: 'speed', speed: v });
    state.dirty = true;
    syncControls();
  });
}

function syncControls() {
  const p = state.phase;
  setAttr(document.documentElement, 'data-phase', p);
  const label = { loading: 'Loading\u2026', idle: 'Start', running: 'Pause', paused: 'Resume', done: 'Run again' }[p];
  setText(ui.startBtn, label);
  ui.startBtn.disabled = p === 'loading' || state.workerBroken;
  ui.restartBtn.disabled = !(p === 'running' || p === 'paused' || p === 'done' || state.workerBroken);

  const live = p === 'running' || p === 'paused';
  const ran = live || p === 'done';
  const driftOn = ran && (state.driftRequested || !!(state.tick && state.tick.drift && state.tick.drift.active));
  const unlocked = canChangeTraffic();
  const locked = live && !driftOn && !unlocked;
  ui.driftBtn.disabled = !live || driftOn || !unlocked || state.workerBroken;
  const since = state.tick && state.tick.drift ? state.tick.drift.since : null;
  const changed = isNum(since) ? `Changed at ${num(since)}` : 'Traffic changed';
  setText(ui.driftFull, driftOn ? changed : locked ? `Change the traffic: from ${num(DRIFT_MIN_SEEN)}` : 'Change the traffic');
  setText(ui.driftShort, driftOn ? changed : locked ? `Traffic: from ${num(DRIFT_MIN_SEEN)}` : 'Change the traffic');
  ui.driftBtn.classList.toggle('told', driftOn || locked);
  setAttr(ui.driftBtn, 'title', locked
    ? `Unlocks at request ${num(DRIFT_MIN_SEEN)}, once the small model has taken over. Before that there is nothing to hand back.`
    : '');

  const monitorOn = ran && state.tick && state.tick.monitor ? !!state.tick.monitor.on : state.monitorOn;
  setAttr(ui.monitorBtn, 'aria-checked', String(monitorOn));
  ui.monitorBtn.disabled = !(p === 'idle' || p === 'loading');
  setAttr(ui.monitorBtn, 'title', ui.monitorBtn.disabled ? 'The monitor can be switched before a run starts' : 'Switch the monitor on or off for the next run');

  const auditNow = ran && state.tick && isNum(state.tick.audit) ? state.tick.audit : state.auditRate;
  for (const btn of ui.auditBtns) {
    setAttr(btn, 'aria-pressed', String(Number(btn.dataset.audit) === auditNow));
    btn.disabled = !(p === 'idle' || p === 'loading');
    setAttr(btn, 'title', btn.disabled ? 'The audit rate can be chosen before a run starts' : `Audit ${btn.textContent} of the small model\u2019s answers in the next run`);
  }

  // speed: while slowed down, the speed in use is pressed and the chosen one stays marked
  const slow = !!state.slow && live;
  const inUse = slow ? SLOW_SPEED : state.speed;
  for (const btn of ui.speedBtns) {
    const v = Number(btn.dataset.speed);
    setAttr(btn, 'aria-pressed', String(v === inUse));
    btn.classList.toggle('chosen', slow && v === state.speed && v !== inUse);
  }
  ui.segLabel.classList.toggle('slow', slow);
}

function setAttr(node, name, value) {
  if (node.getAttribute(name) !== value) node.setAttribute(name, value);
}

function showError(text) {
  ui.errorText.textContent = text;
  ui.errorBar.hidden = false;
  chart.measure();
}
function hideError() {
  ui.errorBar.hidden = true;
  chart.measure();
}

// ---- what is known right now, worked out once per paint -------------------------------------------
function view() {
  const t = state.tick || {};
  const totals = t.totals || {};
  const win = t.window || {};
  const gate = t.gate || {};
  const monitor = t.monitor || {};
  const drift = t.drift || {};
  const meta = state.meta || {};
  const started = state.phase !== 'idle' && state.phase !== 'loading';
  const seen = isNum(t.seen) ? t.seen : 0;
  const bigCalls = isNum(totals.bigCalls) ? totals.bigCalls : 0;
  const winN = isNum(win.n) ? win.n : 0;
  const share = isNum(win.share) ? Math.min(1, Math.max(0, win.share)) : 0;
  const winServed = Math.round(share * winN);
  return {
    t, totals, win, gate, monitor, drift, meta, started, seen, bigCalls, winN, share, winServed,
    target: isNum(meta.target) ? meta.target : 0.95,
    audits: isNum(totals.audits) ? totals.audits : 0,
    auditedWrong: isNum(totals.auditedWrong) ? totals.auditedWrong : null,
    served: isNum(totals.smallServed) ? totals.smallServed : 0,
    wrongServed: isNum(totals.wrongServed) ? totals.wrongServed : 0,
    saved: Math.max(0, seen - bigCalls),
    nStream: isNum(t.nStream) ? t.nStream : meta.nStream,
    monitorOn: started && t.monitor ? !!monitor.on : state.monitorOn,
    auditRate: started && isNum(t.audit) ? t.audit : state.auditRate,
  };
}

function wrongNewText(c) {
  return `${c.exact ? '' : 'at least '}${num(c.wrongNew)} wrong ${c.wrongNew === 1 ? 'answer' : 'answers'} on the new kinds`;
}

// ---- painting ----------------------------------------------------------------------------------
function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function paint() {
  const v = view();
  const { gate, monitor, drift, started, seen } = v;

  // the hero: the small model's share of recent traffic
  setText(ui.shareValue, pct(v.share));
  setText(ui.shareSub, v.winN > 0 ? `${num(v.winServed)} of last ${num(v.winN)}` : 'no requests yet');
  paintSplit(v.share, v.winN > 0);

  // three plain counters
  setText(ui.vSeen, num(seen));
  setText(ui.sSeen, !started ? '\u00a0' : state.phase === 'done' ? 'finished' : state.phase === 'paused' ? 'paused' : v.nStream != null ? `/ ${num(v.nStream)}` : '\u00a0');
  setText(ui.vBig, num(v.bigCalls));
  setText(ui.sBig, v.audits > 0 ? `${num(v.audits)} ${v.audits === 1 ? 'audit' : 'audits'} \u00b7 ${pct(v.auditRate)}` : '\u00a0');
  setText(ui.vSaved, num(v.saved));
  setText(ui.sSaved, seen > 0 ? ratio(v.saved, seen) : '\u00a0');

  // one agreement figure (with the big model, not with the dataset's labels): the hidden truth, checked afterwards, with its count
  if (v.served > 0) {
    setText(ui.vMatch, ratio(v.served - v.wrongServed, v.served, 1));
    setText(ui.sMatch, `${num(v.wrongServed)} differ of ${num(v.served)}`);
  } else {
    setText(ui.vMatch, '\u2014');
    setText(ui.sMatch, started ? 'no answers yet' : '\u00a0');
  }

  // gate pill
  let gateState = 'shut', gateText;
  if (gate.open) {
    gateState = 'open';
    gateText = isNum(gate.threshold) ? `Gate open \u00b7 ${sure(gate.threshold)}+` : 'Gate open';
  } else if (started && monitor.state === 'alarm') {
    gateState = 'alarm';
    gateText = 'Gate shut \u00b7 alarm';
  } else if (started && state.everOpened) {
    const ge = state.gateEvent;
    gateText = ge && ge.kind === 'gate-shut' && isNum(ge.n) ? `Gate shut \u00b7 at ${num(ge.n)}` : 'Gate shut';
  } else {
    gateText = started ? 'Gate shut \u00b7 learning' : 'Gate shut';
  }
  setAttr(ui.gatePill, 'data-state', gateState);
  setText(ui.gatePillText, gateText);
  // in a narrow window: the dot's colour plus one or two words
  setText(ui.gatePillShort, gate.open && isNum(gate.threshold) ? `Gate ${sure(gate.threshold)}+` : gate.open ? 'Gate open' : 'Gate shut');
  setAttr(ui.gatePill, 'title', gateText);

  // monitor pill; after a change of traffic it keeps how quickly the change was caught
  const c = state.caught;
  let monState = 'ok', monText;
  if (!v.monitorOn) {
    monState = 'off';
    monText = 'Monitor off';
  } else if (monitor.state === 'alarm') {
    monState = 'alarm';
    monText = c && c.alarmAt != null ? `Alarm \u00b7 caught in ${num(c.alarmAt - c.since)}` : 'Monitor \u00b7 alarm';
  } else if (c && c.alarmAt != null) {
    monText = `Monitor \u00b7 caught in ${num(c.alarmAt - c.since)}`;
  } else if (isNum(state.recoveredAt)) {
    monText = 'Monitor \u00b7 recovered';
  } else {
    monText = started ? 'Monitor \u00b7 no alarm' : 'Monitor ready';
  }
  setAttr(ui.monitorPill, 'data-state', monState);
  setText(ui.monitorPillText, monText);
  setText(ui.monitorPillShort, monState === 'off' ? 'Monitor off' : monState === 'alarm' ? 'Alarm' : 'Monitor');
  setAttr(ui.monitorPill, 'title', monText);

  // top right: the last retraining, so the learning is visibly happening now; while playback is
  // slowed to show a change of traffic, a note saying so takes its place
  const r = state.retrain;
  const slowNow = !!state.slow && (state.phase === 'running' || state.phase === 'paused');
  setText(ui.retrain, slowNow
    ? 'slowed to show this'
    : r ? `retrained: ${num(r.labels)} answers` + (r.ms != null && !handheld() ? `, ${r.ms < 10 ? r.ms.toFixed(1) : Math.round(r.ms)} ms` : '') : '');   // a phone has no room for the time
  ui.retrain.classList.toggle('slow', slowNow);
  setAttr(ui.retrain, 'title', slowNow
    ? `Playing at ${SLOW_SPEED} a second; your speed comes back after the recovery, or ${SLOW_REQUESTS} requests`
    : 'The small model is retrained inside this tab as the big model\u2019s answers come in');

  if (state.pop) fillPop();
  syncControls();
}

function paintSplit(share, any) {
  const smallPct = share * 100;
  ui.splitBar.classList.toggle('idle', !any);
  ui.splitSmall.classList.toggle('empty', !any || smallPct < 0.5);
  ui.splitBig.classList.toggle('empty', any && smallPct > 99.5);
  ui.splitSmall.style.flexBasis = `${smallPct.toFixed(1)}%`;
}

// ---- details, one click away -----------------------------------------------------------------------
const popAnchors = { gate: ui.gatePill, monitor: ui.monitorPill, match: ui.matchTile, audit: ui.auditInfo };

function openPop(kind) {
  if (state.pop === kind) { closePop(); return; }
  closePop();
  state.pop = kind;
  popAnchors[kind].setAttribute('aria-expanded', 'true');
  ui.pop.hidden = false;
  fillPop();
  ui.pop.scrollTop = 0;
  placePop();
}

function closePop() {
  if (!state.pop) return;
  popAnchors[state.pop].setAttribute('aria-expanded', 'false');
  state.pop = null;
  ui.pop.hidden = true;
}

// In a wide window the details hang under whatever opened them. In the compact layout the page
// scrolls, so they are a sheet fixed to the bottom of the screen instead (styles.css): always in view.
function placePop() {
  if (!state.pop) return;
  if (compact()) {
    ui.pop.style.left = '';
    ui.pop.style.top = '';
    return;
  }
  const a = popAnchors[state.pop].getBoundingClientRect();
  const host = ui.live.getBoundingClientRect();
  const w = ui.pop.offsetWidth;
  let left = a.right - host.left - w;                       // right edges aligned
  left = Math.max(12, Math.min(left, host.width - w - 12));
  ui.pop.style.left = `${left}px`;
  ui.pop.style.top = `${a.bottom - host.top + 8}px`;
}

for (const [kind, anchor] of Object.entries(popAnchors)) {
  anchor.addEventListener('click', (e) => { e.stopPropagation(); openPop(kind); });
}
document.addEventListener('click', (e) => { if (state.pop && !ui.pop.contains(e.target)) closePop(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePop(); });
window.addEventListener('resize', placePop);
// by finger: a tap anywhere else closes the details (a tap on what opened them is that button's own click),
// and the sheet has a close button
onTapOutside((target) => ui.pop.contains(target) || Object.values(popAnchors).some((a) => a.contains(target)), closePop);
ui.popClose.addEventListener('click', (e) => { e.stopPropagation(); closePop(); });
onLayoutChange(() => { arrange(); placePop(); chart.relayout(); state.dirty = true; });

// ---- a phone: the dock and its "more" sheet --------------------------------------------------------
// On a phone the bottom edge holds what a thumb needs during a run: Start/Pause, the traffic button,
// and "more". Speed, the Monitor switch, the audit rate, Table and Restart wait in the sheet that
// "more" opens. They are the same buttons as in a wide window, moved, so there is one of each and
// nothing to keep in step; in any other layout they go back where index.html has them.
const docked = [ui.startBtn, ui.driftBtn];
const tucked = [ui.speedSeg, ui.monitorBtn, ui.auditSeg, ui.tableBtn, ui.restartBtn];
const homes = new Map();        // where each moved control lives in a wide window: its parent and the node after it
let arranged = false;

function arrange() {
  const want = handheld();
  if (want === arranged) return;
  arranged = want;
  if (want) {
    for (const node of [...docked, ...tucked]) homes.set(node, { parent: node.parentNode, next: node.nextSibling });
    ui.dock.prepend(...docked);
    ui.moreSheet.append(...tucked);
  } else {
    closeMore();
    for (const node of [...docked, ...tucked].reverse()) {
      const home = homes.get(node);
      home.parent.insertBefore(node, home.next);
    }
    homes.clear();
  }
}

function closeMore() {
  if (ui.moreSheet.hidden) return;
  ui.moreSheet.hidden = true;
  ui.moreBtn.setAttribute('aria-expanded', 'false');
}
ui.moreBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (!ui.moreSheet.hidden) { closeMore(); return; }
  closePop();
  ui.moreSheet.hidden = false;
  ui.moreBtn.setAttribute('aria-expanded', 'true');
});
const inMore = (target) => ui.moreSheet.contains(target) || ui.moreBtn.contains(target) || ui.pop.contains(target);
document.addEventListener('click', (e) => { if (!inMore(e.target)) closeMore(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMore(); });
onTapOutside(inMore, closeMore);
ui.tableBtn.addEventListener('click', closeMore);      // the table (or the chart) is what was asked for: show it
arrange();

let popText = '';
function fillPop() {
  const v = view();
  const parts = state.pop === 'gate' ? gateDetails(v) : state.pop === 'monitor' ? monitorDetails(v) : state.pop === 'audit' ? auditDetails(v) : matchDetails(v);
  const key = JSON.stringify(parts);
  if (key === popText && ui.popBody.childNodes.length) return;   // nothing changed: leave the DOM alone
  popText = key;
  ui.popBody.replaceChildren();
  for (const part of parts) {
    if (part.h) ui.popBody.append(node('h3', '', part.h));
    else if (part.p) ui.popBody.append(node('p', part.fine ? 'fine' : part.key ? 'key' : '', part.p));
    else if (part.rows) {
      const table = document.createElement('table');
      for (const [label, count, share] of part.rows) {
        const tr = document.createElement('tr');
        const th = node('th', '', label);
        th.scope = 'row';
        tr.append(th, node('td', '', count), node('td', '', share));
        table.append(tr);
      }
      ui.popBody.append(table);
    }
  }
}

function gateDetails(v) {
  const { gate, monitor, totals, target, started } = v;
  const ge = state.gateEvent;
  const out = [{ h: 'The gate' }, { p: `It decides how sure the small model must be before it may answer on its own, so that its answers match the big model\u2019s at least ${pct(target)} of the time.`, fine: true }];
  if (gate.open) {
    out.push({ p: isNum(gate.threshold) ? `Open: the small model answers when it is at least ${sure(gate.threshold)} sure.` : 'Open: the small model is answering.' });
    const bits = [];
    if (isNum(gate.basis) && gate.basis > 0) bits.push(`This rests on ${num(gate.basis)} checked answers`);
    if (isNum(gate.claimed)) bits.push(`${bits.length ? 'it' : 'It'} claims ${sure(gate.claimed, 1)} on those`);
    if (isNum(gate.lower)) bits.push(`with a lower bound of ${sure(gate.lower, 1)}`);
    if (bits.length) out.push({ p: `${bits.join(', ')} (target ${pct(target)}).` });
  } else if (!started) {
    out.push({ p: 'Shut: nothing has been learned yet. Press Start.' });
  } else if (monitor.state === 'alarm') {
    out.push({ p: `Shut by the alarm${isNum(state.alarmAt) ? ` at request ${num(state.alarmAt)}` : ''}. The big model answers everything until the small model has relearned.` });
  } else if (!state.everOpened) {
    out.push({ p: `Shut: the small model is still learning${isNum(totals.labels) ? `, from ${num(totals.labels)} big-model answers so far` : ''}. It opens when it can promise ${pct(target)}.` });
  } else {
    const info = ge && ge.kind === 'gate-shut' ? ge.info || {} : {};
    const lower = isNum(info.lower) ? info.lower : isNum(gate.bestLower) ? gate.bestLower : null;
    const basis = isNum(info.basis) ? info.basis : isNum(gate.bestBasis) ? gate.bestBasis : null;
    const records = isNum(info.records) && info.records > 0 ? info.records : null;
    const at = ge && ge.kind === 'gate-shut' && isNum(ge.n) ? ` at request ${num(ge.n)}` : '';
    let why;
    if (lower != null && basis) {
      why = `on ${num(basis)}${records != null && records >= basis ? ` of its ${num(records)}` : ''} recent checked answers it could only promise ${sure(lower, 1)}; the target is ${pct(target)}.`;
    } else if (records != null) {
      why = `its ${num(records)} recent checked answers count for fewer than 30 at any confidence level (one audit weighs as much as ${num(1 / v.auditRate)} other checks), and it needs 30.`;
    } else {
      why = `on recent checked answers no confidence level could promise ${pct(target)}.`;
    }
    out.push({ p: `Shut${at}: ${why} The big model answers everything until it reopens.` });
    // did any audit fail while it was open? Most shuts happen with none
    const lo = state.lastOpen;
    if (lo && lo.audits >= 0 && lo.failed === 0) {
      const all = lo.audits === 0 ? 'no audit had been drawn yet' : lo.audits === 1 ? 'the one audit since it opened agreed with the big model' : `all ${num(lo.audits)} audits since it opened agreed with the big model`;
      out.push({ p: `No audit failed: ${all}. This is caution on a small sample, not a fault it has found.`, key: true });
    } else if (lo && lo.failed > 0) {
      const some = lo.audits === 1 ? 'The one audit since it opened' : `${num(lo.failed)} of the ${num(lo.audits)} audits since it opened`;
      out.push({ p: `${some} disagreed with the big model, and an audit counts for ${num(1 / v.auditRate)} answers.`, key: true });
    }
    out.push({ p: 'In 20 test runs at 5% audits, the small model\u2019s answers during such shuts agreed with the big model 96.2% of the time, against 96.1% just before: these shuts cost big-model calls, not accuracy.', fine: true });
  }
  // the worker's own sentence about the last change; a recalibration shut is already spelled out above from the same numbers
  const told = !gate.open && started && monitor.state !== 'alarm' && state.everOpened && ge && ge.kind === 'gate-shut';
  if (ge && ge.detail && !told) out.push({ p: `Last change, at request ${num(ge.n)}: ${ge.detail}`, fine: true });
  out.push({ p: 'On the chart, grey marks every stretch with the gate shut.', fine: true });
  return out;
}

function monitorDetails(v) {
  const { monitor, drift, started, monitorOn } = v;
  const c = state.caught;
  const out = [{ h: 'The monitor' }, { p: 'It watches for a change in the kinds of message. On an alarm it hands all work back to the big model until the small model has relearned.', fine: true }];
  if (!monitorOn) {
    out.push({ p: started ? 'Off for this run: nothing watches the traffic.' : 'Off. Switch it on before starting to see it work.' });
    if (c) out.push({ p: `Nothing caught the change at request ${num(c.since)}. Since then: ${wrongNewText(c)} (checked afterwards).` });
  } else if (monitor.state === 'alarm') {
    out.push({ p: `Alarm${isNum(state.alarmAt) ? ` at request ${num(state.alarmAt)}` : ''}: all work is going to the big model.` });
  } else if (isNum(state.recoveredAt)) {
    out.push({ p: `Recovered at request ${num(state.recoveredAt)} after the alarm at ${num(state.alarmAt)}. No alarm now.` });
  } else if (drift.active) {
    out.push({ p: `The traffic changed at request ${num(drift.since)}. No alarm yet.` + (c ? ` So far: ${wrongNewText(c)} (checked afterwards).` : '') });
  } else {
    out.push({ p: started ? 'On: no alarm.' : 'On. It can be switched off before starting.' });
  }
  if (monitorOn && c && c.alarmAt != null) {
    out.push({ p: `Change caught after ${num(c.alarmAt - c.since)} requests; ${wrongNewText(c)} before that (checked afterwards).` });
  }
  if (state.alarmDetail) out.push({ p: `The alarm said: ${state.alarmDetail}`, fine: true });
  if (started && !drift.active && !state.driftRequested && !canChangeTraffic() && state.phase !== 'done') {
    out.push({ p: `\u201CChange the traffic\u201D unlocks at request ${num(DRIFT_MIN_SEEN)}, once the small model has taken over: before that there is nothing to hand back.`, fine: true });
  }
  if (state.slow) out.push({ p: `Playback is slowed to ${SLOW_SPEED} a second to show this; your speed comes back after the recovery.`, fine: true });
  return out;
}

// Figures: results/RESULTS.md section 7 (20 runs at each rate, same seeds, no change of traffic).
function auditDetails(v) {
  const { started, audits, auditRate } = v;
  const live = state.phase === 'running' || state.phase === 'paused' || state.phase === 'done';
  const out = [{ h: 'Audits' }, { p: 'An audit is an answer from the small model that is also sent to the big model, to check on it. Audits count as big-model calls.', fine: true }];
  out.push({ p: live && started
    ? `This run: ${pct(auditRate)} of the small model\u2019s answers, ${num(audits)} so far. The rate can be changed after Restart.`
    : `Next run: ${pct(auditRate)} of the small model\u2019s answers. Choose 10% or 5% before pressing Start.` });
  out.push({ p: AUDIT_TRADE_OFF });
  out.push({ p: AUDIT_CAVEAT, fine: true });
  return out;
}

function matchDetails(v) {
  const { audits, auditedWrong, served, wrongServed, win, winServed, auditRate } = v;
  const rows = [];
  rows.push([`Seen live: audits (${pct(auditRate)} of its answers)`, audits > 0 ? (auditedWrong != null ? `${num(auditedWrong)} differ of ${num(audits)}` : `${num(audits)} audits`) : 'none yet',
    audits > 0 && auditedWrong != null ? ratio(audits - auditedWrong, audits, 1) : '\u2014']);
  rows.push(['Checked afterwards: all answers', served > 0 ? `${num(wrongServed)} differ of ${num(served)}` : 'none yet',
    served > 0 ? ratio(served - wrongServed, served, 1) : '\u2014']);
  const winOk = winServed > 0 && isNum(win.agreement);
  rows.push(['Checked afterwards: last 500 requests', winOk ? `${num(Math.round((1 - win.agreement) * winServed))} differ of ${num(winServed)}` : 'none yet',
    winOk ? pct(win.agreement, 1) : '\u2014']);
  return [
    { h: 'Agreement: did the small model give the big model\u2019s answer?' },
    { rows },
    { p: 'Audits are the answers the big model re-checked while the run was live. \u201CChecked afterwards\u201D compares every answer with recorded big-model answers the live system never saw.', fine: true },
    { p: 'This is agreement, not accuracy: an answer that copies a big-model mistake still counts. In 20 test runs, where the big model differed from the dataset\u2019s label, the small model gave the big model\u2019s answer 74% of the time.', fine: true },
  ];
}

function node(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text != null) n.textContent = text;
  return n;
}

// ---- light or dark ---------------------------------------------------------------------------------
// The button switches the theme and nothing else: the run, its numbers and the worker are untouched,
// and the two canvases redraw what they already hold in the new colours.
function syncThemeBtn() {
  const label = `Switch to ${theme() === 'dark' ? 'light' : 'dark'} theme`;
  setAttr(ui.themeBtn, 'aria-label', label);
  setAttr(ui.themeBtn, 'title', label);
}
ui.themeBtn.addEventListener('click', toggleTheme);
onThemeChange(() => {
  syncThemeBtn();
  chart.repaint();
  stream.repaint();
});
syncThemeBtn();

function frame(now) {
  stream.frame(now);
  if (state.dirty) { state.dirty = false; paint(); }
  // a short highlight each time the small model is retrained
  ui.retrain.classList.toggle('flash', state.retrainFlashAt > 0 && now - state.retrainFlashAt < 450);
  chart.draw();
  requestAnimationFrame(frame);
}

// ---- go ----------------------------------------------------------------------------------------
ui.fakeTag.hidden = !FAKE;
syncControls();
boot();
requestAnimationFrame(frame);
