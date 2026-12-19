// Protocol test: drives the logic of src/worker.js (the same createTakeover() the Worker wires up) through
// init, start, speed, drift, classify, pause, resume, reset and a run to its end, and checks every message
// it posts against PROTOCOL.md. It also replays each run in a plain engine and requires identical numbers,
// which covers the look-ahead and the mid-block drift replay end to end.
// Run: node tests/protocol.mjs        Author: Angad Sankhla
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTakeover } from '../src/worker.js';
import { Engine } from '../src/engine.js';
import { demoRunOptions } from '../src/run_options.js';
import { ROOT, loadData } from './lib.mjs';

let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { data, meta } = loadData();

// ---------------------------------------------------------------- message validators (PROTOCOL.md)
const isInt = Number.isInteger;
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const frac = (x) => isNum(x) && x >= 0 && x <= 1.0000001;
const keys = (o, list) => { const a = Object.keys(o).sort().join(','), b = [...list].sort().join(','); return a === b ? null : `keys are [${a}], expected [${b}]`; };
const KINDS = ['gate-open', 'gate-shut', 'alarm', 'drift-start', 'recovered'];
const validators = {
  ready(m) {
    const k = keys(m, ['type', 'meta']) || keys(m.meta, ['nStream', 'intents', 'heldOut', 'weights', 'teacher', 'target', 'audit', 'auditRates']); if (k) return k;
    const t = m.meta;
    if (!isInt(t.nStream) || t.nStream <= 0) return 'nStream';
    if (!Array.isArray(t.intents) || t.intents.length !== 77 || !t.intents.every((s) => typeof s === 'string' && s)) return 'intents';
    if (!Array.isArray(t.heldOut) || !t.heldOut.every((i) => isInt(i) && i >= 0 && i < 77) || new Set(t.heldOut).size !== t.heldOut.length) return 'heldOut';
    if (t.weights !== 77 * 384 + 77) return 'weights';
    if (keys(t.teacher, ['kind', 'name', 'note']) || !['stand-in', 'model'].includes(t.teacher.kind) || typeof t.teacher.name !== 'string' || typeof t.teacher.note !== 'string') return 'teacher';
    if (t.target !== 0.95) return 'target';
    if (t.audit !== 0.1 || JSON.stringify(t.auditRates) !== '[0.1,0.05]') return 'audit / auditRates';
    return null;
  },
  tick(m) {
    const k = keys(m, ['type', 'run', 'seen', 'nStream', 'events', 'totals', 'window', 'gate', 'monitor', 'drift', 'audit', 'refit']); if (k) return k;
    if (m.audit !== 0.05 && m.audit !== 0.1) return 'audit must be 0.05 or 0.1';
    const rf = m.refit, floor = m.seen - (m.seen % 100);
    if (rf === null) { if (m.totals.labels > 0) return 'refit is null although something has been learned'; }
    else {
      if (keys(rf, ['n', 'labels', 'added', 'ms'])) return 'refit keys';
      if (!isInt(rf.n) || rf.n < 1 || rf.n > m.seen || !(rf.n === floor || rf.n === floor - 100 || rf.n === m.nStream)) return `refit.n ${rf.n} at seen ${m.seen}`;
      if (!isInt(rf.labels) || !isInt(rf.added) || rf.added < 0 || rf.added > rf.labels || rf.added > 100 || !isNum(rf.ms) || rf.ms < 0) return 'refit values';
      if (rf.labels !== m.totals.labels) return 'refit.labels differs from totals.labels';
    }
    if (!isInt(m.run) || m.run < 1) return 'run';
    if (!isInt(m.seen) || m.seen < 0 || !isInt(m.nStream) || m.seen > m.nStream) return 'seen/nStream';
    if (!Array.isArray(m.events) || m.events.length > 40) return 'events length';
    for (let i = 0; i < m.events.length; i++) {
      const e = m.events[i];
      const ke = keys(e, ['n', 'text', 'route', 'audited', 'conf', 'smallIntent', 'bigIntent', 'agree', 'isNew']); if (ke) return 'event ' + ke;
      if (!isInt(e.n) || e.n < 1 || e.n > m.seen) return 'event n';
      if (i && e.n !== m.events[i - 1].n + 1) return 'events not consecutive, newest last';
      if (typeof e.text !== 'string' || !e.text) return 'event text';
      if (!['big', 'small'].includes(e.route) || typeof e.audited !== 'boolean' || typeof e.agree !== 'boolean' || typeof e.isNew !== 'boolean') return 'event flags';
      if (!frac(e.conf)) return 'event conf';
      if (!(e.smallIntent === null || (isInt(e.smallIntent) && e.smallIntent >= 0 && e.smallIntent < 77))) return 'smallIntent';
      if (e.smallIntent === null && (e.n > 100 || e.conf !== 0)) return 'smallIntent null outside the first 100 requests';
      const called = e.route === 'big' || e.audited;
      if (called ? !(isInt(e.bigIntent) && e.bigIntent >= 0 && e.bigIntent < 77) : e.bigIntent !== null) return 'bigIntent must be set exactly when the big model was called';
      if (e.audited && e.route !== 'small') return 'audited but not served by the small model';
      if (called && e.agree !== (e.smallIntent === e.bigIntent)) return 'agree does not match the two answers';
    }
    if (m.events.length && m.events[m.events.length - 1].n !== m.seen) return 'newest event is not request `seen`';
    const t = m.totals;
    const kt = keys(t, ['bigCalls', 'smallServed', 'audits', 'wrongServed', 'auditedWrong', 'labels']); if (kt) return 'totals ' + kt;
    if (!Object.values(t).every((v) => isInt(v) && v >= 0)) return 'totals not whole numbers';
    if (t.bigCalls + t.smallServed - t.audits !== m.seen) return 'bigCalls + smallServed - audits != seen';
    if (t.audits > t.smallServed || t.wrongServed > t.smallServed || t.auditedWrong > t.audits || t.auditedWrong > t.wrongServed || t.labels > t.bigCalls) return 'totals inconsistent';
    const w = m.window;
    if (keys(w, ['n', 'share', 'agreement']) || w.n !== Math.min(m.seen, 500) || !frac(w.share) || !(w.agreement === null || frac(w.agreement))) return 'window';
    if ((w.share === 0) !== (w.agreement === null)) return 'window.agreement must be null exactly when nothing was served';
    const g = m.gate;
    if (keys(g, ['open', 'threshold', 'claimed', 'lower', 'basis']) || typeof g.open !== 'boolean' || !isInt(g.basis)) return 'gate';
    if (g.open ? !(frac(g.threshold) && frac(g.claimed) && frac(g.lower) && g.lower >= 0.95 - 1e-6 && g.lower <= g.claimed && g.basis >= 30)
      : !(g.threshold === null && g.claimed === null && g.lower === null && g.basis === 0)) return 'gate values';
    if (keys(m.monitor, ['on', 'state']) || typeof m.monitor.on !== 'boolean' || !['ok', 'alarm'].includes(m.monitor.state)) return 'monitor';
    if (m.monitor.state === 'alarm' && g.open) return 'alarm state with the gate open';
    const d = m.drift;
    if (keys(d, ['active', 'since']) || typeof d.active !== 'boolean' || (d.active ? !(isInt(d.since) && d.since <= m.seen) : d.since !== null)) return 'drift';
    return null;
  },
  point(m) {
    const k = keys(m, ['type', 'run', 'n', 'share', 'agreement', 'claimed', 'bigCalls', 'saved']); if (k) return k;
    if (!isInt(m.run) || !isInt(m.n) || m.n < 1 || !frac(m.share) || !(m.agreement === null || frac(m.agreement)) || !(m.claimed === null || frac(m.claimed))) return 'values';
    if (!isInt(m.bigCalls) || !isInt(m.saved) || m.bigCalls + m.saved !== m.n) return 'bigCalls + saved != n';
    if ((m.share === 0) !== (m.agreement === null) || (m.share === 0) !== (m.claimed === null)) return 'agreement/claimed must be null exactly when nothing was served';
    return null;
  },
  event(m) {
    const k = keys(m, ['type', 'run', 'kind', 'n', 'detail', 'info']); if (k) return k;
    if (!isInt(m.run) || !KINDS.includes(m.kind) || !isInt(m.n) || m.n < 0 || typeof m.detail !== 'string' || !m.detail || m.detail.length > 95) return `values (detail ${m.detail && m.detail.length} chars)`;
    const i = m.info;
    if (!i || typeof i !== 'object') return 'info missing';
    if (m.kind === 'drift-start') {
      if (keys(i, ['cause', 'heldOutKinds', 'newShare', 'nStream']) || i.cause !== 'button' || i.heldOutKinds !== 15 || i.newShare !== 0.3 || !isInt(i.nStream)) return 'drift-start info';
    } else if (m.kind === 'alarm') {
      if (keys(i, ['cause', 'gateWasOpen', 'recentRate', 'alarmLevel', 'records', 'basis', 'threshold', 'claimed', 'lower']) || i.cause !== 'monitor' || typeof i.gateWasOpen !== 'boolean'
        || !frac(i.recentRate) || i.alarmLevel !== 8 || i.threshold !== null || i.lower !== null) return 'alarm info';
    } else {
      if (keys(i, ['cause', 'records', 'basis', 'threshold', 'claimed', 'lower']) || i.cause !== 'recalibration' || !isInt(i.records) || !isInt(i.basis) || i.basis > i.records) return 'gate info';
      if (m.kind === 'gate-shut' ? !(i.threshold === null && i.claimed === null && (i.lower === null ? i.basis === 0 : (frac(i.lower) && i.lower < 0.95 && i.basis >= 30)))
        : !(frac(i.threshold) && frac(i.claimed) && frac(i.lower) && i.lower >= 0.95 - 1e-6 && i.lower <= i.claimed && i.basis >= 30)) return `${m.kind} info values`;
    }
    return null;
  },
  classified(m) {
    const k = keys(m, ['type', 'id', 'route', 'reason', 'conf', 'threshold', 'gateOpen', 'nearestSim', 'simThreshold', 'top', 'neighbours', 'seen', 'labels']); if (k) return k;
    if (!isInt(m.seen) || m.seen < 0 || !isInt(m.labels) || m.labels < 0 || m.labels > m.seen) return 'seen/labels';
    if (m.labels === 0 && !(m.route === 'big' && m.reason === 'gate-shut' && m.conf === 0 && m.top.length === 0 && m.neighbours.length === 0 && m.nearestSim === null)) return 'labels 0 but something was learned';
    if (m.labels > 0 && !(m.top.length > 0 && m.neighbours.length > 0 && m.nearestSim !== null)) return 'labels > 0 but nothing to show';
    if (!['small', 'big'].includes(m.route) || !frac(m.conf) || typeof m.gateOpen !== 'boolean' || !(m.threshold === null || frac(m.threshold))) return 'values';
    if (!['confident', 'not-confident', 'gate-shut', 'unfamiliar'].includes(m.reason)) return 'reason';
    if (!(m.nearestSim === null || (isNum(m.nearestSim) && m.nearestSim <= 1.000001 && m.nearestSim >= -1)) || !(m.simThreshold === null || (isNum(m.simThreshold) && m.simThreshold <= 1.000001))) return 'nearestSim/simThreshold';
    if (m.gateOpen !== (m.threshold !== null)) return 'threshold must be null exactly when the gate is shut';
    if ((m.route === 'small') !== (m.reason === 'confident')) return 'route must be small exactly when reason is confident';
    const want = !m.gateOpen ? 'gate-shut' : m.conf < m.threshold ? 'not-confident' : (m.simThreshold === null || m.nearestSim === null || m.nearestSim < m.simThreshold) ? 'unfamiliar' : 'confident';
    if (m.reason !== want) return `reason is ${m.reason}, the numbers say ${want}`;
    if (!m.gateOpen && m.simThreshold !== null) return 'simThreshold must be null when the gate is shut';
    if (m.neighbours.length && m.nearestSim !== null && Math.abs(m.neighbours[0].sim - m.nearestSim) > 1e-5) return 'nearestSim differs from the first neighbour';
    if (!Array.isArray(m.top) || m.top.length > 3 || !m.top.every((t, i, a) => !keys(t, ['intent', 'p']) && isInt(t.intent) && t.intent >= 0 && t.intent < 77 && frac(t.p) && (i === 0 || a[i - 1].p >= t.p))) return 'top';
    if (m.top.length && Math.abs(m.top[0].p - m.conf) > 1e-6) return 'conf is not the best probability';
    if (!Array.isArray(m.neighbours) || m.neighbours.length > 5 || !m.neighbours.every((t, i, a) => !keys(t, ['text', 'intent', 'sim']) && typeof t.text === 'string' && t.text && isInt(t.intent) && isNum(t.sim) && t.sim <= 1.000001 && (i === 0 || a[i - 1].sim >= t.sim))) return 'neighbours';
    return null;
  },
  done(m) {
    const k = keys(m, ['type', 'run', 'summary']) || keys(m.summary, ['seen', 'bigCalls', 'saved', 'smallServed', 'wrongServed']); if (k) return k;
    const s = m.summary;
    if (!Object.values(s).every((v) => isInt(v) && v >= 0) || s.bigCalls + s.saved !== s.seen || s.wrongServed > s.smallServed) return 'summary';
    return null;
  },
  error(m) {
    const extra = Object.keys(m).filter((x) => !['type', 'message', 'id', 'run'].includes(x));
    if (extra.length || typeof m.message !== 'string' || !m.message) return 'error shape';
    return null;
  },
  stats() { return null; },
};

// ---------------------------------------------------------------- harness
function makeHarness(mutate = null) {
  const log = [];
  const bad = [];
  const loadFile = async (name, kind) => {
    const buf = readFileSync(join(ROOT, 'data', name));
    if (kind === 'json') { const j = JSON.parse(buf.toString('utf8')); return mutate ? mutate(name, j) : j; }
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
  };
  const tk = createTakeover({
    post: (m) => {
      const copy = structuredClone(m);
      copy._at = performance.now();
      log.push(copy);
      const v = validators[m.type];
      const why = v ? v(m) : `unknown message type ${m.type}`;
      if (why) bad.push(`${m.type}: ${why}`);
    },
    loadFile,
  });
  const of = (type, run) => log.filter((m) => m.type === type && (run === undefined || m.run === run));
  const last = (type) => { for (let i = log.length - 1; i >= 0; i--) if (log[i].type === type) return log[i]; return null; };
  const until = async (pred, ms = 120000) => { const t0 = performance.now(); while (!pred()) { if (performance.now() - t0 > ms) throw new Error('timed out waiting'); await sleep(5); } };
  return { tk, log, bad, of, last, until, send: (m) => tk.handle(m) };
}

function replay(h, run, seed, monitor) {
  // the same run in a plain engine, with drift preset where the worker's drift-start event says it began
  const ds = h.of('event', run).find((x) => x.kind === 'drift-start');
  const audit = (h.of('tick', run)[0] || {}).audit;                  // the rate the worker says the run uses
  const e = new Engine(data, demoRunOptions({ seed, monitor, nStream: meta.nStream, driftAt: ds ? ds.n : null, audit }));
  const seen = Math.max(0, ...h.of('tick', run).map((m) => m.seen));
  e.run(seen);
  return { e, seen, ds };
}

const embOf = (row) => Float32Array.from(data.emb.subarray(row * 384, (row + 1) * 384));

// ---------------------------------------------------------------- scenario 1: a whole session
const h = makeHarness();
await h.send({ type: 'classify', id: 'early', text: 'x', embedding: embOf(5) });
check(h.last('error') && h.last('error').id === 'early' || h.last('classified'), 'classify before init is answered (classified or an error with its id), not ignored');
await h.send({ type: 'start', seed: 1, speed: 100, monitor: true });
check(h.last('error') && /init/.test(h.last('error').message), 'start before init gives an error message');
h.log.length = 0;

await h.send({ type: 'init' });
const ready = h.last('ready');
check(!!ready && ready.meta.nStream === meta.nStream && ready.meta.teacher.kind === meta.teacher.kind, `init -> ready (nStream ${ready && ready.meta.nStream}, big model: ${ready && ready.meta.teacher.kind}, "${ready && ready.meta.teacher.name}")`);
check(JSON.stringify(ready.meta.heldOut) === JSON.stringify(meta.heldOut), 'ready.meta.heldOut is the fixed set from data/meta.json');
const promptExamples = new Set(JSON.parse(readFileSync(join(ROOT, 'data', 'teacher.json'), 'utf8')).promptExampleIds || []);
const textOfExample = new Set([...promptExamples].map((i) => data.texts[i]));
await h.send({ type: 'classify', id: 'pre', text: 'x', embedding: embOf(5) });
const pre = h.last('classified');
check(pre && pre.id === 'pre' && pre.route === 'big' && pre.reason === 'gate-shut' && pre.conf === 0 && !pre.gateOpen && pre.top.length === 0 && pre.neighbours.length === 0 && pre.nearestSim === null && pre.seen === 0 && pre.labels === 0,
  'classify before start -> classified: route big, reason gate-shut, nothing learned (seen 0, labels 0)');

const SEED = 7;
await h.send({ type: 'start', seed: SEED, speed: 3000, monitor: true });
const t0 = h.last('tick');
check(t0 && t0.seen === 0 && t0.run === 1 && t0.nStream === meta.nStream, 'start -> an immediate tick with seen 0, run 1');
await h.until(() => h.last('tick').seen >= 700);
await h.send({ type: 'speed', speed: 1200 });
await h.until(() => h.last('tick').seen >= 1450 && h.last('tick').seen % 100 > 20 && h.last('tick').seen % 100 < 80);

// drift in the middle of a block
const nBefore = h.log.length;
await h.send({ type: 'drift' });
const ds = h.log.slice(nBefore).find((m) => m.type === 'event' && m.kind === 'drift-start');
const tAfter = h.log.slice(nBefore).find((m) => m.type === 'tick');
check(ds && tAfter && tAfter.drift.active && tAfter.drift.since === ds.n && tAfter.seen === ds.n, `drift -> drift-start event and a tick at once (drift from request ${ds && ds.n + 1})`);
check(ds.n % 100 !== 0, `the button was pressed in the middle of a block (at ${ds.n}), so the engine had to replay it`);
await h.send({ type: 'drift' });
await h.until(() => h.last('tick').seen >= ds.n + 600);
check(h.of('event').filter((m) => m.kind === 'drift-start').length === 1, 'a second drift message is ignored');

// classify a dataset message with its own embedding
const st0 = h.tk.run.engine.serve.n;
await h.send({ type: 'classify', id: 42, text: data.texts[900], embedding: embOf(900) });
const cl = h.last('classified');
check(cl && cl.id === 42 && cl.top.length === 3 && cl.neighbours.length === 5, `classify -> classified with 3 intents and 5 neighbours (route ${cl && cl.route}, reason ${cl && cl.reason}, confidence ${cl && cl.conf.toFixed(3)}, nearest ${cl && cl.nearestSim.toFixed(3)} against ${cl && cl.simThreshold})`);
check(h.tk.run.engine.serve.n === st0, 'classify did not add to what the small model has learned');
check(cl.labels === st0 && cl.seen === h.tk.run.shown && cl.labels > 300, `classify during a run reports the state it used (seen ${cl.seen}, labels ${cl.labels})`);
const errsBefore = h.of('error').length;
const badEmb = embOf(900); badEmb[3] = NaN;
await h.send({ type: 'classify', id: 'nan', text: 'x', embedding: badEmb });
await h.send({ type: 'classify', id: 'short', text: 'x', embedding: new Float32Array(12) });
await h.send({ type: 'classify', id: 'zero', text: 'x', embedding: new Float32Array(384) });
const errs = h.of('error').slice(errsBefore);
check(errs.length === 3 && errs.map((e) => e.id).join() === 'nan,short,zero' && errs.every((e) => e.run === undefined), 'bad embeddings (NaN, wrong length, all zeros) -> error carrying the classify id, and no NaN reaches the page');
const seenAtErr = h.last('tick').seen;
await h.until(() => h.last('tick').seen > seenAtErr);
check(true, 'the run carries on after those errors');

// pause / resume
const idle = () => { const r = h.tk.run, e = r.engine; return !(e.refitDue && r.shown >= e.t); };   // no refit left to finish at a block end
await h.send({ type: 'pause' });
const pausedAt = h.last('tick').seen;
await h.until(idle);
await sleep(60);
const ticksAtPause = h.of('tick').length;
await sleep(400);
check(h.last('tick').seen === pausedAt && h.of('tick').length === ticksAtPause, `pause: the stream stops and nothing more is posted (held at ${pausedAt} for 400 ms)`);
await h.send({ type: 'classify', id: 'paused', text: 'x', embedding: embOf(901) });
{
  const cp = h.last('classified'), e = h.tk.run.engine, want = e.classify(embOf(901), pausedAt);
  check(cp.id === 'paused' && cp.seen === pausedAt && cp.labels === e.serve.n && cp.conf === want.conf && cp.route === want.route && cp.reason === want.reason && cp.neighbours.length === 5,
    `classify while paused -> the model and gate at the paused request (seen ${cp.seen}, labels ${cp.labels}, ${cp.reason})`);
}
await h.send({ type: 'resume' });
await h.until(() => h.last('tick').seen >= pausedAt + 300);
check(true, 'resume: the stream moves again');

// everything shown so far must equal a plain engine run with drift preset at the same request
{
  await h.send({ type: 'pause' });
  await h.until(idle);
  await sleep(60);
  const { e, seen } = replay(h, 1, SEED, true);
  const lastTick = h.last('tick');
  const s = e.statsAt(seen);
  check(JSON.stringify(lastTick.totals) === JSON.stringify(s.totals) && JSON.stringify(lastTick.gate) === JSON.stringify(s.gate) && JSON.stringify(lastTick.window) === JSON.stringify(s.window),
    `at request ${seen} the worker's totals, window and gate equal a plain engine run with drift preset at ${ds.n}`);
  const pts = h.of('point', 1);
  check(pts.length === Math.floor(seen / 100) && pts.every((p, i) => p.n === (i + 1) * 100), `${pts.length} points, one per 100 requests, in order`);
  check(pts.every((p) => { const q = e.pointAt(p.n); return q.share === p.share && q.agreement === p.agreement && q.claimed === p.claimed && q.bigCalls === p.bigCalls; }), 'every point equals the plain run');
  // (two events at the same n may come in either order: a drift press at a block end is logged before that block's gate change)
  const evKey = (x) => `${String(x.n).padStart(6, '0')}:${x.kind}:${x.detail}`;
  const evW = h.of('event', 1).map(evKey).sort(), evE = e.events.filter((x) => x.n <= seen).map(evKey).sort();
  check(JSON.stringify(evW) === JSON.stringify(evE), `timeline events equal the plain run (${evW.length}: ${h.of('event', 1).map((x) => x.kind).join(', ')})`);
  let okEv = true, nEv = 0, exShown = 0;
  for (const t of h.of('tick', 1)) for (const ev of t.events) { nEv++; const r = e.record(ev.n - 1); if (JSON.stringify(r) !== JSON.stringify(ev)) okEv = false; if (textOfExample.has(ev.text)) exShown++; }
  check(exShown === 0, `none of the ${promptExamples.size} prompt examples appears among the requests shown`);
  check(okEv && nEv > 500, `all ${nEv} requests carried by ticks equal the plain run (text, route, confidence, answers)`);
  const newAfter = [], newBefore = [];
  for (const t of h.of('tick', 1)) for (const ev of t.events) (ev.n > ds.n ? newAfter : newBefore).push(ev.isNew);
  const shareNew = newAfter.filter(Boolean).length / newAfter.length;
  check(!newBefore.some(Boolean) && shareNew > 0.2 && shareNew < 0.4, `held-out kinds: none before drift, ${(shareNew * 100).toFixed(0)}% of requests after it`);
  await h.send({ type: 'resume' });
}

// refit notices
{
  const ticks = h.of('tick', 1).filter((m) => m.refit);
  const ns = [...new Set(ticks.map((m) => m.refit.n))];
  check(ns.length >= 20 && ticks.every((m) => m.refit.ms > 0 && m.refit.labels > 0), `ticks carry the latest refit: ${ns.length} different ones seen, e.g. ${JSON.stringify(ticks[ticks.length - 1].refit)}`);
  const evs = h.of('event', 1);
  const g = evs.find((x) => x.kind === 'gate-open'), sh = evs.find((x) => x.kind === 'gate-shut'), al = evs.find((x) => x.kind === 'alarm');
  check(g && g.info.cause === 'recalibration' && g.info.basis >= 30, `gate-open carries its numbers: ${g && JSON.stringify(g.info)}`);
  if (sh) check(sh.info.cause === 'recalibration' && sh.info.threshold === null, `gate-shut carries its numbers: ${JSON.stringify(sh.info)} ("${sh.detail}")`);
  if (al) check(al.info.cause === 'monitor', `alarm carries its cause: ${JSON.stringify(al.info)}`);
}

// tick rate
{
  const ticks = h.of('tick', 1);
  let fastest = Infinity;
  for (let i = 30; i < ticks.length; i++) fastest = Math.min(fastest, ticks[i]._at - ticks[i - 20]._at);
  check(fastest >= 20 * 50 * 0.6, `ticks are batched: the fastest 20 in a row took ${fastest.toFixed(0)} ms (at most about 20 a second)`);
}

// reset
await h.send({ type: 'reset' });
const nReset = h.log.length;
await sleep(300);
check(h.log.length === nReset, 'reset: nothing is posted afterwards');
await h.send({ type: 'classify', id: 'after-reset', text: 'x', embedding: embOf(5) });
{
  const cr = h.last('classified');
  check(cr.id === 'after-reset' && cr.route === 'big' && cr.reason === 'gate-shut' && cr.neighbours.length === 0 && cr.top.length === 0 && cr.seen === 0 && cr.labels === 0,
    'classify after reset -> classified with nothing learned (seen 0, labels 0): reset is what clears a run');
}

// ---------------------------------------------------------------- scenario 2: quick restarts leave one timer chain and no old messages
for (let i = 0; i < 6; i++) { await h.send({ type: 'start', seed: 20 + i, speed: 40, monitor: true }); await sleep(3); }
const lastRun = h.last('tick').run;
const mark = h.log.length;
await sleep(1500);
await h.send({ type: 'stats' });
const st = h.last('stats');
const later = h.log.slice(mark).filter((m) => m.run !== undefined);
check(later.length > 0 && later.every((m) => m.run === lastRun), `after 6 quick restarts every later message belongs to the newest run (run ${lastRun})`);
check(st.loops / (st.elapsedMs / 1000) < 170, `one timer chain only: ${(st.loops / (st.elapsedMs / 1000)).toFixed(0)} loop turns a second (two chains would be about 250)`);
const seenSlow = h.last('tick').seen;
check(Math.abs(seenSlow - 40 * st.elapsedMs / 1000) <= 12, `speed 40 a second is kept: ${seenSlow} requests in ${(st.elapsedMs / 1000).toFixed(2)} s`);
await h.send({ type: 'reset' });

// ---------------------------------------------------------------- scenario 3: early drift, run to the end, monitor off
await h.send({ type: 'start', seed: 3, speed: 1e6, monitor: false });
const run3 = h.last('tick').run;
await h.until(() => h.last('tick').seen >= 250);
await h.send({ type: 'drift' });
const ds3 = h.of('event', run3).find((m) => m.kind === 'drift-start');
const tick3 = h.of('tick', run3).filter((m) => m.drift.active)[0];
check(tick3.nStream < ready.meta.nStream && /stream ends at/.test(ds3.detail), `drift at ${ds3.n}: the tick sent at once announces the new end, ${tick3.nStream} instead of ${ready.meta.nStream}`);
const tStart = performance.now();
await h.until(() => !!h.of('done', run3).length, 600000);
const done = h.of('done', run3)[0];
const secs = (performance.now() - tStart) / 1000;
check(done.summary.seen === tick3.nStream, `done arrives at exactly the announced end (${done.summary.seen})`);
const pts3 = h.of('point', run3);
check(pts3.length === Math.ceil(done.summary.seen / 100) && pts3[pts3.length - 1].n === done.summary.seen, `${pts3.length} points; the last one covers the final ${done.summary.seen % 100 || 100} requests`);
check(h.of('tick', run3).every((m) => m.monitor.on === false && m.monitor.state === 'ok') && !h.of('event', run3).some((m) => m.kind === 'alarm' || m.kind === 'recovered'), 'monitor off: no alarm, monitor.on false throughout');
{
  const { e } = replay(h, run3, 3, false);
  e.run();
  const sum = e.summary(e.t);
  check(JSON.stringify(sum) === JSON.stringify(done.summary), `done.summary equals the plain run: ${JSON.stringify(done.summary)}`);
  check(pts3.every((p) => { const q = e.pointAt(p.n); return q.share === p.share && q.agreement === p.agreement && q.bigCalls === p.bigCalls; }), 'every point of the full run equals the plain run');
}
// after done the finished run stays in place: a typed message is read by the model as it finished
{
  const e = h.tk.run.engine;
  let okAll = true, small = 0;
  for (let i = 0; i < 40; i++) {
    const row = 300 + i * 97;
    await h.send({ type: 'classify', id: `done${i}`, text: data.texts[row], embedding: embOf(row) });
    const c = h.last('classified'), want = e.classify(embOf(row), done.summary.seen);
    if (c.id !== `done${i}` || c.seen !== done.summary.seen || c.labels !== e.serve.n || c.labels < 1000 || c.conf !== want.conf || c.route !== want.route || c.reason !== want.reason
      || c.gateOpen !== want.gateOpen || c.top.length !== 3 || c.neighbours.length !== 5 || c.conf <= 0) okAll = false;
    if (c.route === 'small') small++;
  }
  const g = e.gateAt(done.summary.seen);
  check(okAll, `classify after done -> the final model and gate of that run (40 messages: seen ${done.summary.seen}, labels ${e.serve.n}, gate ${g.open ? 'open' : 'shut'}, ${small} answered by the small model)`);
  await sleep(300);
  await h.send({ type: 'classify', id: 'done-later', text: '', embedding: embOf(900) });
  check(h.last('classified').id === 'done-later' && h.last('classified').labels === e.serve.n, '   ... and still does a moment later (nothing clears the run but reset or a new start)');
}
const nDone = h.log.length;
await h.send({ type: 'drift' }); await h.send({ type: 'pause' }); await h.send({ type: 'resume' });
await sleep(100);
check(h.log.length === nDone, 'drift, pause and resume after done post nothing');
await h.send({ type: 'classify', id: 'done-after-buttons', text: '', embedding: embOf(900) });
check(h.last('classified').labels === h.tk.run.engine.serve.n && h.last('classified').top.length === 3, '   ... and classify still uses the finished run after them');
await h.send({ type: 'stats' });
const st3 = h.last('stats');
console.log(`     full run at unlimited speed in Node: ${done.summary.seen} requests in ${secs.toFixed(1)} s = ${(done.summary.seen / secs).toFixed(0)} a second; ` +
  `refit mean ${st3.refitMeanMs.toFixed(1)} ms, longest ${st3.refitMaxMs.toFixed(1)} ms (${st3.kernels} kernels, ${st3.refitLast.labels} labels at the end)`);
await h.send({ type: 'frobnicate' });
check(/unknown message type/.test(h.last('error').message), 'an unknown message type -> error');

// ---------------------------------------------------------------- scenario 5: the audit rate
check(h.of('tick').every((m) => m.audit === 0.1), 'every run started without an audit rate uses 10%, the default, and says so on each tick');
{
  const h5 = makeHarness();
  await h5.send({ type: 'init' });
  check(h5.last('ready').meta.audit === 0.1 && JSON.stringify(h5.last('ready').meta.auditRates) === '[0.1,0.05]', 'ready names the default audit rate (0.1) and the rates a run may use (0.1, 0.05)');
  for (const bad of [0.2, 0, 1, '0.05', null, 0.15]) {
    const n = h5.log.length;
    await h5.send({ type: 'start', seed: 4, speed: 1e6, monitor: true, audit: bad });
    const got = h5.log.slice(n);
    check(got.length === 1 && got[0].type === 'error' && /audit must be one of/.test(got[0].message) && got[0].run === undefined, `start with audit ${JSON.stringify(bad)} -> an error and no run`);
  }
  check(!h5.tk.run, 'no run exists after the refused starts');
  await h5.send({ type: 'start', seed: 4, speed: 1e6, monitor: true, audit: 0.05 });
  await h5.until(() => h5.last('tick').seen >= 2300);
  await h5.send({ type: 'pause' });
  await h5.until(() => { const r = h5.tk.run, e = r.engine; return !(e.refitDue && r.shown >= e.t); });   // no refit left to finish at a block end
  await sleep(200);
  const run10 = h5.last('tick').run, ticks10 = h5.of('tick', run10);
  check(ticks10.length > 3 && ticks10.every((m) => m.audit === 0.05), `start with audit 0.05 -> every tick of the run reports 0.05 (${ticks10.length} ticks)`);
  const { e: e10, seen: seen10 } = replay(h5, run10, 4, true);
  const s10 = e10.statsAt(seen10), lt = h5.last('tick');
  check(e10.audit === 0.05 && JSON.stringify(lt.totals) === JSON.stringify(s10.totals) && JSON.stringify(lt.gate) === JSON.stringify(s10.gate),
    `   ... and at request ${seen10} its totals and gate equal a plain engine run at 5% (${lt.totals.audits} audits of ${lt.totals.smallServed} answers)`);
  const e5 = new Engine(data, demoRunOptions({ seed: 4, monitor: true, nStream: meta.nStream })); e5.run(seen10);        // the default: 10%
  check(e5.audit === 0.1 && e5.statsAt(seen10).totals.audits > lt.totals.audits && e5.digest(seen10) !== e10.digest(seen10), `   ... which is a different run from the same seed at the default 10% (${e5.statsAt(seen10).totals.audits} audits there)`);
  // a refused start while a run is under way leaves it alone
  const before = h5.log.length;
  await h5.send({ type: 'start', seed: 4, speed: 1e6, monitor: true, audit: 0.3 });
  check(h5.log.length === before + 1 && h5.last('error') && h5.tk.run && h5.tk.run.no === run10, 'a start with a bad audit rate during a run is refused and the run under way is kept');
  await h5.send({ type: 'reset' });
  await h5.send({ type: 'start', seed: 4, speed: 1e6, monitor: true, audit: 0.1 });
  await h5.until(() => h5.last('tick').seen >= 1200);
  await h5.send({ type: 'pause' });
  await sleep(200);
  const runB = h5.last('tick').run, seenB = h5.last('tick').seen;
  e5.run(seenB);
  check(h5.of('tick', runB).every((m) => m.audit === 0.1) && h5.tk.run.engine.digest(seenB) === e5.digest(seenB), 'start with audit 0.1 spelled out is the default run, request for request');
  check(h5.bad.length === 0, `every message of this scenario matches PROTOCOL.md` + (h5.bad.length ? `; e.g. ${[...new Set(h5.bad)].slice(0, 3).join(' | ')}` : ''));
}

// ---------------------------------------------------------------- scenario 4: a bad big-model file fails loudly
for (const [what, mut, re] of [
  ['an unknown teacher.kind', (t) => ({ ...t, kind: 'gpt' }), /kind must be/],
  ['a missing teacher.kind', (t) => { const c = { ...t }; delete c.kind; return c; }, /kind must be/],
  ['a null answer', (t) => ({ ...t, answers: t.answers.map((v, i) => (i === 10 ? null : v)) }), /row 10/],
  ['an answer of 2.7', (t) => ({ ...t, answers: t.answers.map((v, i) => (i === 11 ? 2.7 : v)) }), /row 11/],
  ['an answer of 256', (t) => ({ ...t, answers: t.answers.map((v, i) => (i === 12 ? 256 : v)) }), /row 12/],
  ['a short answer list', (t) => ({ ...t, answers: t.answers.slice(0, 100) }), /expected 13083/],
]) {
  const hb = makeHarness((name, j) => (name === 'teacher.json' ? mut(j) : j));
  await hb.send({ type: 'init' });
  check(!hb.last('ready') && hb.last('error') && re.test(hb.last('error').message), `${what} in data/teacher.json: init -> error ("${hb.last('error') && hb.last('error').message.slice(0, 70)}"), no ready`);
}

check(h.bad.length === 0, `every one of the ${h.log.length} messages posted matches PROTOCOL.md` + (h.bad.length ? `; ${h.bad.length} did not, e.g. ${[...new Set(h.bad)].slice(0, 5).join(' | ')}` : ''));
const counts = {}; for (const m of h.log) counts[m.type] = (counts[m.type] || 0) + 1;
console.log('     messages by type:', JSON.stringify(counts));
console.log(failed ? `\n${failed} check(s) failed` : '\nprotocol test passed');
process.exit(failed ? 1 : 0);
