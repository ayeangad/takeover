// Engine behaviour checks that are not about parity with the pilot: input validation, the drift switch,
// where a run ends, which messages may appear, and that asking about a typed message changes nothing.
// Run: node tests/engine_checks.mjs        Author: Angad Sankhla
import { Engine, makeData, pools, K, D } from '../src/engine.js';
import { loadData } from './lib.mjs';

let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failed++; };
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(String(e.message)); } };

const { data, meta, teacher } = loadData();                       // as shipped
const standIn = loadData({ teacher: 'stand-in' }).data;

// ---- 1. inputs are validated as given
{
  const n = 4, embI8 = new Int8Array(n * D).fill(1), gold = new Uint8Array([0, 1, 2, 3]);
  const mk = (over) => makeData({ embI8, embScale: 0.01, gold, teacher: [0, 1, 2, 3], ...over });
  check(mk({}).teacher[3] === 3, 'a well-formed data set loads');
  for (const [bad, name] of [[null, 'null'], [undefined, 'undefined'], [NaN, 'NaN'], [256, '256'], [77, '77'], [-1, '-1'], [2.7, '2.7'], ['3', 'the string "3"']]) {
    check(throws(() => mk({ teacher: [0, 1, bad, 3] }), /big-model answers: row 2/), `a big-model answer of ${name} is refused, naming the row`);
  }
  check(throws(() => mk({ teacher: [0, 1, 2] }), /expected 4/), 'a big-model answer list of the wrong length is refused');
  check(throws(() => mk({ embI8: Array.from(embI8) }), /Int8Array/), 'embeddings that are not an Int8Array are refused');
  check(throws(() => mk({ embI8: new Uint8Array(n * D) }), /Int8Array/), 'embeddings as Uint8Array are refused');
  check(throws(() => mk({ embScale: NaN }), /embScale/), 'a scale that is not a number is refused');
  check(throws(() => mk({ exclude: [9] }), /excluded row/), 'an excluded row that does not exist is refused');
  check(throws(() => mk({ heldOut: [80] }), /held-out intent/), 'a held-out intent that does not exist is refused');
}

// ---- 2. which messages may appear
{
  const pl = pools(data, meta.heldOut);
  const held = new Set(meta.heldOut), ex = new Set(teacher.promptExampleIds || []);
  check(pl.old.length === meta.pools.beforeDrift && pl.new.length === meta.pools.heldOut,
    `pools match data/meta.json: ${pl.old.length} before drift, ${pl.new.length} held out`);
  check(pl.old.every((i) => !held.has(data.gold[i]) && !held.has(data.teacher[i]) && !ex.has(i)),
    'before drift: no message whose dataset label or big-model answer is a held-out intent, and no prompt example');
  check(pl.new.every((i) => held.has(data.gold[i]) && !ex.has(i)), 'held-out pool: dataset label held out, no prompt example');
  const e = new Engine(data, { seed: 11, driftAt: 3000 });
  e.run();
  let exSeen = 0, heldBefore = 0, dup = 0; const seen = new Set();
  for (let t = 0; t < e.t; t++) {
    const r = e.row[t];
    if (ex.has(r)) exSeen++;
    if (seen.has(r)) dup++; seen.add(r);
    if (t < 3000 && (held.has(data.gold[r]) || held.has(data.teacher[r]))) heldBefore++;
  }
  check(exSeen === 0 && dup === 0, `a full run with drift (${e.t} requests): no prompt example shown, no message shown twice`);
  check(heldBefore === 0, 'no held-out intent, by label or by big-model answer, before the drift point');
  const m = new Engine(data, { seed: 11, stream: 'main' }); m.run(2000);
  let exMain = 0; for (let t = 0; t < 2000; t++) if (ex.has(m.row[t])) exMain++;
  check(ex.size === 0 || exMain === 0, "the all-intents stream leaves the prompt examples out too");
}

// ---- 3. drift: preset point, button during look-ahead, early press
{
  const a = new Engine(standIn, { seed: 5, driftAt: 1234 });
  a.run(2000);
  const ev = a.events.filter((x) => x.kind === 'drift-start');
  check(ev.length === 1 && ev[0].n === 1234, `a drift point set in advance (1,234) gives exactly one drift-start event, at n = ${ev[0] && ev[0].n}`);
  check(a.statsAt(1234).drift.active === true && a.statsAt(1233).drift.active === false && a.statsAt(1500).drift.since === 1234, 'drift.active and drift.since follow it');
  const z = new Engine(standIn, { seed: 5, driftAt: 0 }); z.run(300);
  check(z.events.filter((x) => x.kind === 'drift-start' && x.n === 0).length === 1, 'a drift point of 0 gives its event at n = 0');

  // the worker's way: the engine has already routed the whole block and begun the refit when the button is pressed
  const b = new Engine(standIn, { seed: 5 });
  b.run(1200);
  while (b.step() >= 0) { /* route block 1200-1299 ahead of the display */ }
  b.refitBegin(); b.refitStep(3);                                    // refit under way
  const before = b.events.length;
  b.setDrift(1234);                                                   // display is at 1,234
  b.run(2000);
  let same = a.t === b.t && JSON.stringify(a.events) === JSON.stringify(b.events) && JSON.stringify(a.gateLog) === JSON.stringify(b.gateLog);
  for (let t = 0; t < 2000 && same; t++) same = a.row[t] === b.row[t] && a.conf[t] === b.conf[t] && a.served[t] === b.served[t] && a.audited[t] === b.audited[t] && a.isNew[t] === b.isNew[t];
  check(same, 'pressing drift at 1,234 after the engine has run ahead to 1,300 gives exactly the run with drift preset at 1,234');
  check(b.setDrift(1500) === false, 'a second press does nothing');
  check(throws(() => { const c = new Engine(standIn, { seed: 5 }); c.run(500); c.setDrift(300); }, /before the current block/), 'drift cannot be placed before the block being shown');
  void before;
}
{
  const e = new Engine(data, { seed: 2 });
  check(e.end === meta.nStream && e.statsAt(0).nStream === meta.nStream, `without drift the run is announced as ${e.end} requests`);
  e.run(300);
  e.setDrift(300);
  const announced = e.end;
  check(announced < meta.nStream, `drift at 300: the end is brought forward to ${announced} at once (held-out pool is ${meta.pools.heldOut})`);
  check(/stream ends at/.test(e.events.find((x) => x.kind === 'drift-start').detail), 'the drift-start detail says so');
  e.run();
  check(e.done && e.t === announced && e.statsAt(e.t).nStream === announced, `the run ends exactly there (${e.t}), with done set`);
  check(e.gateLog[e.gateLog.length - 1].n === e.t, 'the last, short block is refitted and its gate state recorded');
  const p = e.pointAt(e.t), lo = e.t - (e.t % 100);
  check(e.t % 100 !== 0 && p.n === e.t && Math.abs(p.share - (e.cServed[e.t] - e.cServed[lo]) / (e.t - lo)) < 1e-12, `the final point covers the last ${e.t - lo} requests only`);
  const f = new Engine(data, { seed: 2, driftAt: 5000 }); f.run();
  check(f.t === meta.nStream, `drift at 5,000 leaves the run at its full ${f.t} requests`);
}

// ---- 4. a typed message: answers, bad input, and no side effects
{
  const run = (ask) => {
    const e = new Engine(data, { seed: 9 });
    e.run(1500);
    const answers = [];
    if (ask) for (let i = 0; i < 60; i++) answers.push(e.classify(data.emb.subarray(i * 37 * D, (i * 37 + 1) * D)));
    e.run(2500);
    return { e, answers };
  };
  const plain = run(false), asked = run(true);
  let same = JSON.stringify(plain.e.gateLog) === JSON.stringify(asked.e.gateLog) && plain.e.serve.n === asked.e.serve.n;
  for (let t = 0; t < 2500 && same; t++) same = plain.e.conf[t] === asked.e.conf[t] && plain.e.served[t] === asked.e.served[t] && plain.e.pred[t] === asked.e.pred[t];
  check(same, '60 typed messages in the middle of a run change nothing: same labels, same confidences, same routes, same gate');
  const c = asked.answers[0], e = asked.e;
  check(c.top.length === 3 && c.top[0].p >= c.top[1].p && c.top[1].p >= c.top[2].p && Math.abs(c.conf - c.top[0].p) < 1e-7, 'top 3 intents, best first, confidence = the best one\'s probability');
  check(c.neighbours.length === 5 && c.neighbours.every((n, i, a) => (i === 0 || a[i - 1].sim >= n.sim) && n.sim <= 1.000001 && typeof n.text === 'string' && n.text.length > 0),
    '5 neighbours, most similar first, each with its text');
  const learned = new Set(Array.from(e.bufRow.subarray(0, e.serve.n)));
  const at1500 = new Engine(data, { seed: 9 }); at1500.run(1500);
  const learned1500 = new Set(Array.from(at1500.bufRow.subarray(0, at1500.serve.n)));
  check(c.neighbours.every((n) => learned1500.has(n.row)) && learned.size >= learned1500.size, 'every neighbour is a message the small model had a big-model answer for at that moment');
  check(asked.answers.every((a) => a.route === (a.gateOpen && a.conf >= a.threshold ? 'small' : 'big')), 'route is "small" exactly when the gate is open and confidence reaches the threshold');
  const x = Float32Array.from(data.emb.subarray(0, D));
  const bad = (f) => { const y = Float32Array.from(x); f(y); return y; };
  check(throws(() => e.classify(bad((y) => { y[7] = NaN; })), /not a finite number/), 'an embedding containing NaN is refused');
  check(throws(() => e.classify(bad((y) => { y[0] = Infinity; })), /not a finite number/), 'an embedding containing Infinity is refused');
  check(throws(() => e.classify(new Float32Array(D)), /all zeros/), 'an all-zero embedding is refused');
  check(throws(() => e.classify(new Float32Array(10)), /384/), 'an embedding of the wrong length is refused');
  const fresh = new Engine(data, { seed: 9 });
  const c0 = fresh.classify(x);
  check(c0.route === 'big' && c0.conf === 0 && c0.top.length === 0 && c0.neighbours.length === 0 && c0.gateOpen === false && c0.threshold === null,
    'before anything is learned: route big, confidence 0, no intents, no neighbours');
}

// ---- 4b. the nearest-message check exists for typed messages only
{
  const a = new Engine(data, { seed: 6, driftAt: 1500 }); a.run(2600);
  const b = new Engine(data, { seed: 6, driftAt: 1500, familiarity: true }); b.run(2600);
  let same = a.t === b.t && a.digest() === b.digest() && JSON.stringify(a.events) === JSON.stringify(b.events);
  const strip = (L) => JSON.stringify(L.map(({ nu, ...rest }) => rest));
  same = same && strip(a.gateLog) === strip(b.gateLog);
  check(same, 'switching the nearest-message bookkeeping on changes nothing in the stream: same requests, routes, confidences, gate, events');
  const g = b.gateAt(b.t);
  check(g.open && Number.isFinite(g.nu) && g.nu > 0.3 && g.nu < 0.95, `a nearest-message threshold is set once the gate is open (${g.nu.toFixed(3)} at request ${b.t})`);
  let nConf = 0, nUnf = 0, nNot = 0, ok = true;
  for (let i = 0; i < 300; i++) {
    const c = b.classify(data.emb.subarray(i * 41 * D, (i * 41 + 1) * D));
    const want = !c.gateOpen ? 'gate-shut' : c.conf < c.threshold ? 'not-confident' : (c.simThreshold === null || c.nearestSim < c.simThreshold) ? 'unfamiliar' : 'confident';
    if (c.reason !== want || (c.route === 'small') !== (c.reason === 'confident')) ok = false;
    if (c.reason === 'confident') nConf++; else if (c.reason === 'unfamiliar') nUnf++; else nNot++;
  }
  check(ok && nConf > 100, `reason and route follow the numbers on 300 dataset messages (${nConf} confident, ${nNot} not confident, ${nUnf} unfamiliar)`);
  const noise = new Float32Array(D); const rr = { s: 12345 };
  for (let d = 0; d < D; d++) { rr.s = (Math.imul(rr.s, 1103515245) + 12345) | 0; noise[d] = ((rr.s >>> 8) & 0xffff) / 65535 - 0.5; }
  const cn = b.classify(noise);
  check(cn.route === 'big' && cn.nearestSim < 0.4, `a random vector is not answered by the small model (reason ${cn.reason}, nearest similarity ${cn.nearestSim.toFixed(3)})`);
  const ca = a.classify(data.emb.subarray(0, D));
  check(ca.simThreshold === null && ['confident', 'not-confident', 'gate-shut'].includes(ca.reason), 'with the bookkeeping off, classify uses the confidence gate alone');
  const al = b.events.find((x) => x.kind === 'alarm');
  if (al) { const ga = b.gateAt(al.n); check(ga.nu === Infinity && !ga.open, 'a monitor alarm clears the nearest-message threshold along with the gate'); }
  const go = b.events.find((x) => x.kind === 'gate-open');
  check(go && go.info && go.info.cause === 'recalibration' && go.info.records >= go.info.basis && go.info.basis >= 30 && go.info.lower >= 0.95 - 1e-6, `gate-open carries its numbers: ${JSON.stringify(go && go.info)}`);
}

// ---- 5. same seed, same run; different seed, different run
{
  const r = (seed) => { const e = new Engine(data, { seed, driftAt: 1000 }); e.run(1600); return Array.from(e.conf.subarray(0, 1600)).join(',') + JSON.stringify(e.events); };
  check(r(4) === r(4), 'the same seed twice gives the same run');
  check(r(4) !== r(5), 'a different seed gives a different run');
}

console.log(failed ? `\n${failed} check(s) failed` : '\nall engine checks passed');
process.exit(failed ? 1 : 0);
