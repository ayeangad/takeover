// Determinism: the same seed, with drift at the same request, must give the same run request for request,
// whatever the playback speed, however often it is paused, whatever is typed in between, and whenever the
// page is restarted. Driven through the worker logic (createTakeover), compared with a plain engine run.
// Run: node tests/determinism.mjs        Author: Angad Sankhla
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
const SEED = 5, DRIFT = 2345, M = 3400;
const emb = (row) => Float32Array.from(data.emb.subarray(row * 384, (row + 1) * 384));

function harness() {
  const log = [];
  const tk = createTakeover({
    post: (m) => log.push(structuredClone(m)),
    loadFile: async (name, kind) => { const b = readFileSync(join(ROOT, 'data', name)); return kind === 'json' ? JSON.parse(b.toString('utf8')) : b.buffer.slice(b.byteOffset, b.byteOffset + b.length); },
  });
  const seen = () => { for (let i = log.length - 1; i >= 0; i--) if (log[i].type === 'tick') return log[i].seen; return 0; };
  const until = async (n) => { const t0 = Date.now(); while (seen() < n) { if (Date.now() - t0 > 300000) throw new Error('timed out'); await sleep(4); } };
  return { tk, log, seen, until, send: (m) => tk.handle(m) };
}

/** What a finished variant looked like up to request M, from what the page was sent and from the engine behind it. */
async function fingerprint(h, upto = M) {
  await h.send({ type: 'pause' });
  await sleep(80);
  const r = h.tk.run, run = r.no, e = r.engine;
  if (r.shown < upto) throw new Error(`only ${r.shown} shown`);
  const st = e.statsAt(upto);
  return {
    digest: e.digest(upto),
    stats: JSON.stringify({ totals: st.totals, gate: st.gate, window: st.window, monitor: st.monitor, drift: st.drift, nStream: st.nStream }),
    points: JSON.stringify(h.log.filter((m) => m.type === 'point' && m.run === run && m.n <= upto).map(({ run: _r, ...p }) => p)),
    events: JSON.stringify(h.log.filter((m) => m.type === 'event' && m.run === run && m.n <= upto).map((x) => `${String(x.n).padStart(6, '0')} ${x.kind} ${JSON.stringify(x.info)}`).sort()),
    shownRequests: h.log.filter((m) => m.type === 'tick' && m.run === run).flatMap((m) => m.events).filter((x) => x.n <= upto),
  };
}

// reference: a plain engine, no worker, no timers
const ref = new Engine(data, demoRunOptions({ seed: SEED, monitor: true, nStream: meta.nStream, driftAt: DRIFT }));
ref.run(M + 100);
const refFp = {
  digest: ref.digest(M),
  stats: (() => { const st = ref.statsAt(M); return JSON.stringify({ totals: st.totals, gate: st.gate, window: st.window, monitor: st.monitor, drift: st.drift, nStream: st.nStream }); })(),
  points: JSON.stringify(Array.from({ length: M / 100 }, (_, i) => ({ type: 'point', ...ref.pointAt((i + 1) * 100) }))),
  events: JSON.stringify(ref.events.filter((x) => x.n <= M).map((x) => `${String(x.n).padStart(6, '0')} ${x.kind} ${JSON.stringify(x.info)}`).sort()),
};
console.log(`     reference: seed ${SEED}, drift at ${DRIFT}, compared up to request ${M}; fingerprint of all ${M} requests ${refFp.digest}`);
const sameAsRef = (fp) => fp.digest === refFp.digest && fp.stats === refFp.stats && fp.points === refFp.points && fp.events === refFp.events;
const requestsMatch = (fp) => fp.shownRequests.length > 300 && fp.shownRequests.every((x) => JSON.stringify(x) === JSON.stringify(ref.record(x.n - 1)));

const variants = {};
{ // A. flat out
  const h = harness(); await h.send({ type: 'init' });
  await h.send({ type: 'start', seed: SEED, speed: 1e6, monitor: true });
  await h.send({ type: 'drift', at: DRIFT });
  await h.until(M + 60);
  variants['A unlimited speed'] = await fingerprint(h);
}
{ // B. changing speeds, pauses, typed messages all the way through
  const h = harness(); await h.send({ type: 'init' });
  await h.send({ type: 'start', seed: SEED, speed: 2500, monitor: true });
  await h.send({ type: 'drift', at: DRIFT });
  let typed = 0;
  const type = async (k) => { for (let i = 0; i < k; i++) await h.send({ type: 'classify', id: `t${typed}`, text: '', embedding: emb((typed++ * 131) % data.n) }); };
  await h.until(450); await type(8); await h.send({ type: 'pause' }); await sleep(180); await type(5); await h.send({ type: 'resume' });
  await h.until(1000); await h.send({ type: 'speed', speed: 600 }); await type(8);
  await h.until(1320); await h.send({ type: 'pause' }); await sleep(120); await h.send({ type: 'resume' }); await h.send({ type: 'speed', speed: 9000 });
  await h.until(2300); await h.send({ type: 'speed', speed: 300 }); await type(6);
  await h.until(2400); await h.send({ type: 'speed', speed: 4000 }); await type(8);
  await h.until(3000); await h.send({ type: 'pause' }); await sleep(100); await type(5); await h.send({ type: 'resume' });
  await h.until(M + 60);
  const answered = h.log.filter((m) => m.type === 'classified').length;
  variants[`B speeds 300 to 9,000 a second, 4 pauses, ${answered} typed messages`] = await fingerprint(h);
}
{ // C. restarted twice part-way, the second time straight on top of the first
  const h = harness(); await h.send({ type: 'init' });
  await h.send({ type: 'start', seed: SEED, speed: 3000, monitor: true });
  await h.until(730);
  await h.send({ type: 'reset' });
  await h.send({ type: 'start', seed: SEED + 1, speed: 3000, monitor: true });      // another seed in between
  await h.until(260);
  await h.send({ type: 'start', seed: SEED, speed: 1e6, monitor: true });           // no reset: a new start on top
  await h.send({ type: 'drift', at: DRIFT });
  await h.until(M + 60);
  variants['C after a reset, a run on another seed, and a restart on top of it'] = await fingerprint(h);
}
{ // D. drift pressed by hand (no `at`) the moment exactly DRIFT requests have been shown
  const h = harness(); await h.send({ type: 'init' });
  await h.send({ type: 'start', seed: SEED, speed: 400, monitor: true });   // at most 100 requests in one step (see below)
  await h.until(DRIFT - 150);
  await h.send({ type: 'speed', speed: 60 });                 // slow down, then crawl, so as to stop on the exact request
  // The worker moves at most speed x 0.25 s in one step, so at 3 a second it can never skip a request, however
  // busy this machine is (at 60 a second a stall of 70 ms used to carry it past the mark).
  for (let crawl = false; ;) {
    const r = h.tk.run;
    if (!crawl && r.shown >= DRIFT - 20) { crawl = true; await h.send({ type: 'speed', speed: 3 }); }
    if (r.shown >= DRIFT) { if (r.shown !== DRIFT) throw new Error(`overshot to ${r.shown}`); break; }
    await new Promise((res) => setImmediate(res));
  }
  await h.send({ type: 'drift' });
  await h.send({ type: 'speed', speed: 1e6 });
  await h.until(M + 60);
  variants['D drift pressed by hand at the same request, mid-block'] = await fingerprint(h);
}
for (const [name, fp] of Object.entries(variants)) {
  check(sameAsRef(fp), `${name}: all ${M} requests, every point, event and the gate equal the plain run (fingerprint ${fp.digest})`);
  check(requestsMatch(fp), `   ... and each of the ${fp.shownRequests.length} requests sent to the page equals the plain run`);
}

// other kernels, same numbers
{
  const { makeKernels } = await import('../src/kernels.js');
  // (familiarity off: these hand-made kernels have the default amount of memory, and the nearest-message record needs more; it does not touch the stream)
  const e = new Engine(data, { ...demoRunOptions({ seed: SEED, monitor: true, nStream: meta.nStream, driftAt: DRIFT }), familiarity: false, kernels: makeKernels({ forceJs: true }) });
  e.run(M + 100);
  check(e.digest(M) === refFp.digest, `plain-JS kernels (a browser without WebAssembly SIMD): same fingerprint ${e.digest(M)}`);
}
// and the things that must change it do
{
  const a = new Engine(data, demoRunOptions({ seed: SEED, monitor: true, nStream: meta.nStream, driftAt: DRIFT + 40 })); a.run(M + 100);
  const b = new Engine(data, demoRunOptions({ seed: SEED + 1, monitor: true, nStream: meta.nStream, driftAt: DRIFT })); b.run(M + 100);
  check(a.digest(DRIFT) === ref.digest(DRIFT) && a.digest(M) !== refFp.digest, 'drift 40 requests later: identical up to the drift point, different after it');
  check(b.digest(M) !== refFp.digest, 'another seed: a different run');
  const c = new Engine(data, demoRunOptions({ seed: SEED, monitor: true, nStream: meta.nStream, driftAt: DRIFT, audit: 0.05 })); c.run(M + 100);
  check(c.digest(M) !== refFp.digest && c.statsAt(M).totals.audits < ref.statsAt(M).totals.audits, `5% audits: a different run from the same seed (${c.statsAt(M).totals.audits} audits against ${ref.statsAt(M).totals.audits} at the default 10%)`);
  check(c.digest(M) === '4580ce78', `   ... and still the run it was before the audit rate could be chosen (fingerprint ${c.digest(M)})`);
  const d = new Engine(data, demoRunOptions({ seed: SEED, monitor: true, nStream: meta.nStream, driftAt: DRIFT, audit: 0.1 })); d.run(M + 100);
  check(ref.audit === 0.1 && d.digest(M) === refFp.digest, 'the audit rate 0.1 spelled out: the default run, same fingerprint');
}
// the audit rate through the worker: 5% is repeatable at any speed, and 10% asked for by name is the reference run
{
  const ref10 = new Engine(data, demoRunOptions({ seed: SEED, monitor: true, nStream: meta.nStream, driftAt: DRIFT, audit: 0.05 })); ref10.run(M + 100);
  const digests = [];
  for (const speed of [1e6, 2600]) {
    const h = harness(); await h.send({ type: 'init' });
    await h.send({ type: 'start', seed: SEED, speed, monitor: true, audit: 0.05 });
    await h.send({ type: 'drift', at: DRIFT });
    await h.until(M + 60);
    digests.push((await fingerprint(h)).digest);
  }
  check(digests.every((x) => x === ref10.digest(M)), `5% audits in the worker at two speeds: both equal the plain engine at 5% (${digests.join(', ')})`);
  const h = harness(); await h.send({ type: 'init' });
  await h.send({ type: 'start', seed: SEED, speed: 1e6, monitor: true, audit: 0.1 });
  await h.send({ type: 'drift', at: DRIFT });
  await h.until(M + 60);
  check(sameAsRef(await fingerprint(h)), 'audit 0.1 sent by name to the worker: identical to the reference run');
}
console.log(failed ? `\n${failed} check(s) failed` : '\ndeterminism test passed');
process.exit(failed ? 1 : 0);
