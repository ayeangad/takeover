// The arriving messages, shown two ways:
//   - a two-lane flow: each message is a dot that slides into the small model's lane or the big model's
//   - a short list of the messages themselves, at a pace a person can read (a new row every 180 ms at
//     most); at high speed the list is a sample
// Rows carry few words: an S or B tag in the lane's colour, the message, the category, and the small
// model's confidence as a thin bar.

import { sure, intentLabel, isNum } from './format.js';
import { colors } from './theme.js';
import { compact } from './layout.js';

const ROW_HEIGHT = 46;
const MIN_INTERVAL = 180;      // ms between new rows
const QUEUE_MAX = 3;

const FLOW_TIME = 1500;        // ms for a dot to cross
const FLOW_MAX_PER_TICK = 2;   // dots added per tick at most, so the dots stay apart at any speed
const FLOW_MAX = 240;
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

export function createStream({ list, note, flow }) {
  let intents = [];
  let queue = [];
  let lastShown = 0;
  let skipped = false;          // true while messages are being left out of the list
  let skippedAt = 0;
  let maxRows = 6;
  let started = false;
  let noteText = null;

  // ---- flow ----
  const ctx = flow.getContext('2d');
  let dots = [];                // { t0, small, audited }
  let fw = 0, fh = 0, dpr = 1;
  let flowIdle = true;          // nothing moving: no need to redraw
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const observer = new ResizeObserver(fit);
  observer.observe(list);
  observer.observe(flow);
  fit();
  showEmpty();

  function fit() {
    const h = list.clientHeight;
    maxRows = Math.max(2, Math.floor(h / ROW_HEIGHT));
    trim();
    const rect = flow.getBoundingClientRect();
    const w = Math.max(10, Math.floor(rect.width)), hh = Math.max(10, Math.floor(rect.height));
    const ratio = Math.min(3, window.devicePixelRatio || 1);
    if (w !== fw || hh !== fh || ratio !== dpr) {
      fw = w; fh = hh; dpr = ratio;
      flow.width = Math.round(fw * dpr);
      flow.height = Math.round(fh * dpr);
      flowIdle = false;
      if (compact()) drawFlow(performance.now());      // a turned phone: drawn at once, so the lanes never flash empty
    }
  }

  function trim() {
    const rows = list.querySelectorAll('.row');
    for (let i = maxRows; i < rows.length; i++) rows[i].remove();
  }

  function showEmpty() {
    list.replaceChildren();
    const p = document.createElement('li');
    p.className = 'rows-empty';
    p.textContent = 'Press Start';
    list.append(p);
  }

  function setMeta(meta) {
    intents = meta && Array.isArray(meta.intents) ? meta.intents : [];
  }

  function reset() {
    queue = [];
    dots = [];
    skipped = false;
    started = false;
    flowIdle = false;
    showEmpty();
    setNote('');
  }

  function setNote(text) {
    if (text !== noteText) { noteText = text; note.textContent = text; }
  }

  // called for every tick with the tick's events (newest last)
  function push(events, now) {
    if (!Array.isArray(events) || !events.length) return;
    for (const ev of events) queue.push(ev);
    if (queue.length > QUEUE_MAX) {
      queue = queue.slice(-QUEUE_MAX);
      skipped = true;
      skippedAt = now;
    }
    // dots: all of them at low speed, an even sample at high speed
    const take = Math.min(events.length, FLOW_MAX_PER_TICK);
    for (let i = 0; i < take; i++) {
      const ev = events[Math.floor((i * events.length) / take)];
      if (!ev) continue;
      dots.push({ t0: now + i * 25, small: ev.route === 'small', audited: !!ev.audited });
    }
    if (dots.length > FLOW_MAX) dots = dots.slice(-FLOW_MAX);
    flowIdle = false;
  }

  // called once per display frame
  function frame(now) {
    drawFlow(now);
    if (skipped && now - skippedAt > 2500) skipped = false;
    if (started) setNote(skipped ? 'sample' : '');
    if (!queue.length || now - lastShown < MIN_INTERVAL) return;
    lastShown = now;
    addRow(queue.shift());
  }

  function drawFlow(now) {
    if (flowIdle || fw < 40) return;
    const C = colors();          // the theme in force (styles.css through theme.js)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, fw, fh);
    const labelW = 62;
    const x0 = 6, x1 = fw - labelW - 10;
    const mid = fh / 2;
    const yS = Math.round(fh * 0.27), yB = Math.round(fh * 0.73);
    const fork = x0 + (x1 - x0) * 0.22;

    // the two lanes: one line in, forking into two
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.strokeStyle = C.laneLine;
    for (const y of [yS, yB]) {
      ctx.beginPath();
      ctx.moveTo(x0, mid);
      ctx.bezierCurveTo(fork * 0.6, mid, fork * 0.6, y, fork, y);
      ctx.lineTo(x1, y);
      ctx.stroke();
    }
    // lane names, each with its tag
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    for (const [y, color, letter, name, ink] of [[yS, C.small, 'S', 'small', C.onSmall], [yB, C.big, 'B', 'big', C.onBig]]) {
      ctx.fillStyle = color;
      roundRect(x1 + 8, y - 10, 20, 20, 6);
      ctx.fill();
      ctx.fillStyle = ink;
      ctx.font = `800 14px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText(letter, x1 + 18, y + 0.5);
      ctx.fillStyle = C.ink;
      ctx.font = `600 14px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.fillText(name, x1 + 33, y + 0.5);
    }

    let alive = 0;
    const kept = [];
    for (const d of dots) {
      const t = (now - d.t0) / FLOW_TIME;
      if (t >= 1) continue;
      kept.push(d);
      if (t < 0) { alive += 1; continue; }
      alive += 1;
      const p = reduced ? 0.6 : t;
      const x = x0 + (x1 - x0) * p;
      const y = laneY(x, d.small ? yS : yB, mid, x0, fork);
      ctx.globalAlpha = p > 0.85 ? Math.max(0, (1 - p) / 0.15) : 1;
      ctx.beginPath();
      ctx.arc(x, y, d.audited ? 5 : 4, 0, Math.PI * 2);
      ctx.fillStyle = d.small ? C.small : C.big;
      ctx.fill();
      if (d.audited) {            // an audited answer: a ring around the dot
        ctx.lineWidth = 2;
        ctx.strokeStyle = C.ink;
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    dots = kept;
    if (!alive) flowIdle = true;
  }

  // a dot rides the same curve as the lane line
  function laneY(x, y, mid, x0, fork) {
    if (x >= fork) return y;
    const u = Math.max(0, (x - x0) / (fork - x0));
    const e = u * u * (3 - 2 * u);
    return mid + (y - mid) * e;
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function addRow(ev) {
    if (!ev || typeof ev !== 'object') return;
    if (!started) { started = true; list.replaceChildren(); }
    const small = ev.route === 'small';
    const row = document.createElement('li');
    row.className = 'row enter';

    const lane = el('span', `lane ${small ? 'small' : 'big'}`, small ? 'S' : 'B');
    lane.title = small ? 'Answered by the small model' : 'Answered by the big model';

    const text = el('div', 'row-text', typeof ev.text === 'string' && ev.text ? ev.text : '(empty message)');
    text.title = text.textContent;

    // right of the message: small marks for an audit and for a new kind of message
    const marks = el('div', 'row-marks');
    if (ev.isNew) {
      const m = el('span', 'mark new', 'new');
      m.title = 'One of the new kinds of message';
      marks.append(m);
    }
    if (small && ev.audited) {
      // an audit is a real big-model call, so the live system does know whether they matched
      const matched = Number.isInteger(ev.bigIntent) ? ev.bigIntent === ev.smallIntent : !!ev.agree;
      const m = el('span', `mark ${matched ? 'ok' : 'bad'}`, matched ? '\u2713' : '\u2717');
      m.title = matched ? 'Audited: the big model gave the same answer' : 'Audited: the big model gave a different answer';
      m.setAttribute('aria-label', m.title);
      marks.append(m);
    }

    const answer = small ? ev.smallIntent : (Number.isInteger(ev.bigIntent) ? ev.bigIntent : ev.smallIntent);
    const intent = el('div', 'row-intent', intentLabel(intents, answer));
    intent.title = intent.textContent;

    // how sure the small model was, as a bar (the reason the message went where it did)
    const conf = el('span', `conf ${small ? 'small' : ''}`);
    if (isNum(ev.conf)) {
      const fill = document.createElement('i');
      fill.style.width = `${(Math.min(1, Math.max(0, ev.conf)) * 100).toFixed(0)}%`;
      conf.append(fill);
      conf.title = `The small model was ${sure(ev.conf)} sure`;
      conf.setAttribute('role', 'img');
      conf.setAttribute('aria-label', conf.title);
    }

    const body = el('div', 'row-body');
    const line1 = el('div', 'row-line');
    line1.append(text, marks, conf);
    const line2 = el('div', 'row-line');
    line2.append(intent);
    body.append(line1, line2);
    row.append(lane, body);
    list.prepend(row);
    trim();
  }

  // the theme changed: draw the lanes again in the new colours
  function repaint() {
    flowIdle = false;
  }

  return { setMeta, reset, push, frame, repaint };
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}
