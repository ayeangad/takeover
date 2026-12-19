// takeover: the module Worker. Loads data/, runs the engine at the requested speed, speaks PROTOCOL.md.
//
// How it stays smooth: the engine works one 100-request block ahead of what the page has been shown.
// A block is routed in a few milliseconds; its requests are then released to the page at the requested
// speed while the refit for that block runs in short slices in between. The refitted model and the
// recalibrated gate go live only when the display reaches the end of the block, so what the page sees
// is exactly the pilot's order of events. If the drift button is pressed in the middle of a block, the
// engine replays that block from its start with drift on from the next request to be shown.
//
// The logic lives in createTakeover() so that tests/protocol.mjs can drive it in Node without a Worker.
// Author: Angad Sankhla

import { Engine, makeData, pools, BLOCK, WEIGHTS, TARGET, D } from './engine.js';
import { demoRunOptions, AUDIT_RATES, DEFAULT_AUDIT } from './run_options.js';

const TICK_MS = 50;        // at most about 20 ticks a second
const SLICE_MS = 8;        // longest stretch of refit work before yielding to messages and ticks
const LOOP_MS = 8;         // pacing interval when there is nothing to compute
const MAX_EVENTS = 40;     // requests carried by one tick

const yieldSoon = typeof setImmediate === 'function'
  ? (fn) => setImmediate(fn)
  : (() => {
    const ch = new MessageChannel();
    let cb = null;
    ch.port1.onmessage = () => { const f = cb; cb = null; if (f) f(); };
    return (fn) => { cb = fn; ch.port2.postMessage(0); };
  })();

/**
 * post(message)                 sends one protocol message to the page
 * loadFile(name, 'json'|'bin')  resolves to parsed JSON or an ArrayBuffer for a file in data/
 */
export function createTakeover({ post, loadFile, now = () => performance.now() }) {
  let data = null, readyMeta = null, loading = null, loadMs = null, nStream = 10000;
  let run = null;
  let gen = 0;               // bumps on start/reset so stale timers do nothing
  let scheduled = false;
  let runNo = 0;             // counts runs; every tick, point, event and done carries it

  async function load() {
    const t0 = now();
    const meta = await loadFile('meta.json', 'json');
    const [texts, emb, gold, teacher] = await Promise.all([
      loadFile(meta.files.texts, 'json'), loadFile(meta.files.emb, 'bin'),
      loadFile(meta.files.gold, 'bin'), loadFile(meta.files.teacher, 'json'),
    ]);
    if (!teacher || !Array.isArray(teacher.answers)) throw new Error('data/teacher.json has no answers');
    data = makeData({
      embI8: new Int8Array(emb), embScale: meta.embScale, gold: new Uint8Array(gold),
      teacher: teacher.answers, heldOut: meta.heldOut, exclude: teacher.promptExampleIds || [], texts,
    });
    // a run without drift ends when the messages that may appear before drift run out (none is ever repeated)
    nStream = Math.min(meta.nStream || 10000, pools(data, meta.heldOut).old.length);
    if (teacher.kind !== 'model' && teacher.kind !== 'stand-in') {
      throw new Error(`data/teacher.json: kind must be 'model' or 'stand-in', got ${JSON.stringify(teacher.kind)}`);
    }
    readyMeta = {
      nStream,
      intents: meta.intents,
      heldOut: meta.heldOut,
      weights: WEIGHTS,
      teacher: { kind: teacher.kind, name: String(teacher.name || ''), note: String(teacher.note || '') },
      target: TARGET,
      audit: DEFAULT_AUDIT, auditRates: AUDIT_RATES.slice(),       // 0.1 unless `start` says 0.05
    };
    loadMs = now() - t0;
  }

  function tick(r, t) {
    const e = r.engine, p = r.shown;
    const from = Math.max(r.tickPos, p - MAX_EVENTS);
    const events = [];
    for (let i = from; i < p; i++) events.push(e.record(i));
    const s = e.statsAt(p);
    let refit = null;                             // the latest refit whose model is in service at request p
    for (let i = r.refits.length - 1; i >= 0 && !refit; i--) if (r.refits[i].n <= p && r.refits[i].live) refit = r.refits[i];
    post({
      type: 'tick', run: r.no, seen: p, nStream: s.nStream, events, totals: s.totals, window: s.window, gate: s.gate,
      monitor: s.monitor, drift: s.drift, audit: r.audit,
      refit: refit ? { n: refit.n, labels: refit.labels, added: refit.added, ms: refit.ms } : null,
    });
    r.tickPos = p; r.lastTick = t; r.dirty = false;
  }

  function flush(r, t, force) {
    const e = r.engine;
    while (r.pointN + BLOCK <= r.shown) { r.pointN += BLOCK; post({ type: 'point', run: r.no, ...e.pointAt(r.pointN) }); }
    while (r.evPtr < e.events.length && e.events[r.evPtr].n <= r.shown) { post({ type: 'event', run: r.no, ...e.events[r.evPtr++] }); r.dirty = true; }
    if (force || (t - r.lastTick >= TICK_MS && (r.shown > r.tickPos || r.dirty))) tick(r, t);
  }

  function schedule(soon) {
    if (scheduled || !run || run.finished) return;
    scheduled = true;
    const g = gen;
    const fn = () => { if (g !== gen) return; scheduled = false; loop(); };   // a timer from an earlier run does nothing
    if (soon) yieldSoon(fn); else setTimeout(fn, LOOP_MS);
  }

  function loop() {
    const r = run;
    if (!r || r.finished) return;
    r.loops++;
    const e = r.engine;
    try {
      let t = now();
      // 1. release requests to the page at the requested speed (never faster than the engine can sustain)
      if (!r.paused) {
        const dt = Math.min(t - r.last, 250) / 1000;
        let speed = r.speed;
        if (r.blockMs > 0) speed = Math.min(speed, BLOCK * 1000 / (r.blockMs * 1.2));
        r.pos = Math.min(e.t, r.pos + speed * dt);
        if (r.driftPlan !== null && r.pos >= r.driftPlan) r.pos = r.driftPlan;       // stop exactly where drift was asked for
        r.shown = Math.max(r.shown, Math.floor(r.pos + 1e-9));
        if (r.driftPlan !== null && r.shown >= r.driftPlan) { r.driftPlan = null; e.setDrift(r.shown); r.dirty = true; }
      }
      r.last = t;
      // 2. engine work
      let busy = false;
      if (r.shown >= e.t && !e.done) {
        if (e.refitDue && e.pending) {                                   // the refitted model and gate go live
          const n = e.t;
          e.commit(); r.dirty = true;
          for (const x of r.refits) if (x.n === n) x.live = true;
        }
        if (!e.refitDue && !e.done && !r.paused) {
          const t0 = now();
          while (e.step() >= 0) { /* route the next block */ }
          if (e.refitDue) e.refitBegin();
          r.work += now() - t0;
          busy = true;
        }
      }
      if (e.refitDue && !e.pending) {
        if (!e.fit) e.refitBegin();
        const t0 = now(), end = t0 + SLICE_MS;
        let fin = false, t1 = t0;
        do { fin = e.refitStep(2); t1 = now(); } while (!fin && t1 < end);
        r.work += t1 - t0; r.refitWork += t1 - t0;
        if (fin) {
          r.blockMs = r.blockMs ? 0.6 * r.blockMs + 0.4 * r.work : r.work;
          r.refits = r.refits.filter((x) => x.n !== e.t);          // a block replayed after a drift press is refitted again
          r.refits.push({ n: e.t, labels: e.work.n, added: e.work.n - e.serve.n, ms: Math.round(r.refitWork * 10) / 10, live: false });
          r.work = 0; r.refitWork = 0;
        }
        busy = !fin || r.shown >= e.t;
      }
      // 3. tell the page
      t = now();
      flush(r, t, false);
      if (e.done && r.shown >= e.t) {
        if (r.shown > r.pointN) { r.pointN = r.shown; post({ type: 'point', run: r.no, ...e.pointAt(r.shown) }); }   // last, short block
        tick(r, t);
        r.finished = true;
        post({ type: 'done', run: r.no, summary: e.summary(r.shown) });
        return;
      }
      // paused: carry on only to finish a refit, or to put a finished one into service if its block has been shown
      if (r.paused && !(e.refitDue && (!e.pending || r.shown >= e.t))) {
        if (r.dirty) tick(r, t);                                // ... after showing a gate that changed at the block end
        return;
      }
      schedule(busy);
    } catch (err) {
      r.finished = true;
      post({ type: 'error', run: r.no, message: String((err && err.message) || err) });
    }
  }

  const emptyClassified = (id) => ({
    type: 'classified', id, route: 'big', reason: 'gate-shut', conf: 0, threshold: null, gateOpen: false,
    nearestSim: null, simThreshold: null, top: [], neighbours: [], seen: 0, labels: 0,
  });

  async function handle(msg) {
    try {
      if (!msg || typeof msg.type !== 'string') throw new Error('message without a type');
      switch (msg.type) {
        case 'init': {
          if (!readyMeta) { loading = loading || load(); await loading; }
          post({ type: 'ready', meta: readyMeta });
          break;
        }
        case 'start': {
          if (!readyMeta) throw new Error('start before init has finished');
          const audit = msg.audit === undefined ? DEFAULT_AUDIT : msg.audit;
          if (!AUDIT_RATES.includes(audit)) throw new Error(`start: audit must be one of ${AUDIT_RATES.join(', ')}; got ${JSON.stringify(msg.audit)}`);   // nothing is touched: a run under way carries on
          gen++; scheduled = false;
          const speed = Number(msg.speed);
          const engine = new Engine(data, demoRunOptions({ seed: Number(msg.seed) || 0, monitor: msg.monitor !== false, nStream, audit }));
          const t = now();
          run = {
            no: ++runNo, engine, audit, speed: speed > 0 ? speed : 50, paused: false, finished: false,
            pos: 0, shown: 0, last: t, lastTick: 0, tickPos: 0, evPtr: 0, pointN: 0, dirty: false,
            work: 0, refitWork: 0, blockMs: 0, refits: [], startedAt: t, loops: 0, driftPlan: null,
          };
          tick(run, t);
          schedule(true);
          break;
        }
        case 'pause': {
          if (run && !run.finished && !run.paused) { run.paused = true; flush(run, now(), true); }
          break;
        }
        case 'resume': {
          if (run && !run.finished && run.paused) { run.paused = false; run.last = now(); schedule(true); }
          break;
        }
        case 'speed': {
          const s = Number(msg.speed);
          if (run && s > 0) run.speed = s;
          break;
        }
        case 'drift': {
          const r = run;
          if (r && !r.finished && r.engine.driftAt === null) {
            const at = Number.isInteger(msg.at) && msg.at > r.shown ? msg.at : null;
            if (at !== null) { r.driftPlan = at; break; }      // drift when exactly `at` requests have been shown
            r.driftPlan = null;
            r.engine.setDrift(r.shown);          // replays the current block if the engine is ahead of the display
            flush(r, now(), true);
            if (!r.paused) schedule(true);
          }
          break;
        }
        case 'classify': {
          const emb = msg.embedding;
          let c;
          try {
            if (!emb || emb.length !== D) throw new Error(`classify needs an embedding of ${D} numbers`);
            for (let d = 0; d < D; d++) if (!Number.isFinite(emb[d])) throw new Error(`embedding value ${d} is not a finite number`);
              // The state of the last run stays in place after `done`, so a message typed then is read by the model as
            // it finished. Only `reset` (or a new `start`) clears it; with no run there is nothing learned to go on.
            if (!run) { post(emptyClassified(msg.id)); break; }
            c = run.engine.classify(emb, run.shown);
          } catch (err) {                        // about this one typed message, not about the run
            post({ type: 'error', id: msg.id, message: String((err && err.message) || err) });
            break;
          }
          post({
            type: 'classified', id: msg.id, route: c.route, reason: c.reason, conf: c.conf, threshold: c.threshold, gateOpen: c.gateOpen,
            nearestSim: c.nearestSim, simThreshold: c.simThreshold,
            top: c.top, neighbours: c.neighbours.map((n) => ({ text: n.text, intent: n.intent, sim: n.sim })),
            seen: run.shown, labels: run.engine.serve.n,
          });
          break;
        }
        case 'reset': {
          gen++; scheduled = false; run = null;
          break;
        }
        case 'stats': {           // diagnostics, not used by the page
          const r = run, ms = r ? r.refits.map((x) => x.ms) : [];
          post({
            type: 'stats', loadMs, kernels: r ? r.engine.kern.kind : null,
            seen: r ? r.shown : 0, processed: r ? r.engine.t : 0,
            elapsedMs: r ? now() - r.startedAt : 0, loops: r ? r.loops : 0, run: r ? r.no : 0,
            refits: ms.length, refitMeanMs: ms.length ? ms.reduce((a, b) => a + b, 0) / ms.length : null,
            refitMaxMs: ms.length ? Math.max(...ms) : null,
            refitLast: r && r.refits.length ? r.refits[r.refits.length - 1] : null,
            refitAll: r ? r.refits : [],
            digestAt: r ? Math.min(r.shown, Number.isInteger(msg.at) ? msg.at : r.shown) : 0,
            digest: r ? r.engine.digest(Math.min(r.shown, Number.isInteger(msg.at) ? msg.at : r.shown)) : null,
          });
          break;
        }
        default:
          throw new Error(`unknown message type '${msg.type}'`);
      }
    } catch (err) {
      post({ type: 'error', message: String((err && err.message) || err) });
    }
  }

  return { handle, get run() { return run; } };
}

// ---- wiring when this file is loaded as a Worker
if (typeof WorkerGlobalScope !== 'undefined' && typeof self !== 'undefined' && self instanceof WorkerGlobalScope) {
  const base = new URL('../data/', import.meta.url);
  const takeover = createTakeover({
    post: (m) => self.postMessage(m),
    loadFile: async (name, kind) => {
      const res = await fetch(new URL(name, base));
      if (!res.ok) throw new Error(`could not load data/${name} (${res.status})`);
      return kind === 'json' ? res.json() : res.arrayBuffer();
    },
  });
  self.onmessage = (ev) => { takeover.handle(ev.data); };
}
