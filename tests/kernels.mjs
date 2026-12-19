// The WebAssembly kernels and the plain-JS kernels must give identical bits, and so must whole runs.
// Run: node tests/kernels.mjs      Author: Angad Sankhla
import { makeKernels, expNeg, logPos } from '../src/kernels.js';
import { Engine, Rng } from '../src/engine.js';
import { loadData } from './lib.mjs';

let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failed++; };

const kw = makeKernels(), kj = makeKernels({ forceJs: true });
check(kw.kind === 'wasm-simd', `WebAssembly SIMD kernels available here (kind = ${kw.kind})`);
check(kj.kind === 'js', 'plain-JS kernels available');

// 1. kernels on random numbers
const rng = new Rng(7, 9);
const K = 77, D = 384, B = 64;
const fill = (kern) => {
  const F = new Float32Array(kern.buffer), I = new Int32Array(kern.buffer);
  const p = { W: kern.alloc(K * D * 4), m: kern.alloc(K * D * 4), v: kern.alloc(K * D * 4), b: kern.alloc(K * 4),
    x: kern.alloc(B * D * 4), z: kern.alloc(K * 4), g: kern.alloc(D * 4), G: kern.alloc(B * K * 4), act: kern.alloc(K * 4) };
  return { F, I, p };
};
const A = fill(kw), J = fill(kj);
const sameBits = (a, b, n) => { const x = new Uint32Array(A.F.buffer, a, n), y = new Uint32Array(J.F.buffer, b, n); for (let i = 0; i < n; i++) if (x[i] !== y[i]) return false; return true; };
for (const name of ['W', 'm', 'b', 'x', 'G']) {
  const n = { W: K * D, m: K * D, b: K, x: B * D, G: B * K }[name];
  for (let i = 0; i < n; i++) { const val = (rng.random() - 0.5) * (name === 'G' ? 0.02 : 1); A.F[(A.p[name] >> 2) + i] = val; J.F[(J.p[name] >> 2) + i] = val; }
}
for (let i = 0; i < K * D; i++) { const val = rng.random() * 1e-4; A.F[(A.p.v >> 2) + i] = val; J.F[(J.p.v >> 2) + i] = val; }
for (let i = 0; i < 5; i++) { A.F[(A.p.G >> 2) + i * K + 3] = 0; J.F[(J.p.G >> 2) + i * K + 3] = 0; }   // some exact zeros
let na = 0;
for (let k = 0; k < K; k++) if (k % 5 !== 2) { A.I[(A.p.act >> 2) + na] = k; J.I[(J.p.act >> 2) + na] = k; na++; }
let okL = true, okG = true, okA = true;
for (let i = 0; i < B; i++) {
  kw.logits(A.p.W, A.p.b, A.p.x + i * D * 4, A.p.z, A.p.act, na);
  kj.logits(J.p.W, J.p.b, J.p.x + i * D * 4, J.p.z, J.p.act, na);
  okL = okL && sameBits(A.p.z, J.p.z, K);
}
for (let k = 0; k < K; k++) {
  kw.gradRow(A.p.g, A.p.G + k * 4, K, A.p.x, B - (k % 3));
  kj.gradRow(J.p.g, J.p.G + k * 4, K, J.p.x, B - (k % 3));
  okG = okG && sameBits(A.p.g, J.p.g, D);
  const a = Math.fround(0.03 * (1 + k / 50)), c1 = Math.fround(0.1), c2 = Math.fround(0.001), eps = Math.fround(1e-8);
  kw.adamRow(A.p.W + k * D * 4, A.p.m + k * D * 4, A.p.v + k * D * 4, A.p.g, a, c1, c2, eps);
  kj.adamRow(J.p.W + k * D * 4, J.p.m + k * D * 4, J.p.v + k * D * 4, J.p.g, a, c1, c2, eps);
}
okA = sameBits(A.p.W, J.p.W, K * D) && sameBits(A.p.m, J.p.m, K * D) && sameBits(A.p.v, J.p.v, K * D);
const mw = new Float32Array([kw.maxDot(A.p.x, A.p.W, K), kw.maxDot(A.p.x + 384 * 4, A.p.W, 40), kw.maxDot(A.p.x, A.p.W, 0)]);
const mj = new Float32Array([kj.maxDot(J.p.x, J.p.W, K), kj.maxDot(J.p.x + 384 * 4, J.p.W, 40), kj.maxDot(J.p.x, J.p.W, 0)]);
check(mw[0] === mj[0] && mw[1] === mj[1] && mw[2] === -1 && mj[2] === -1 && mw[0] > -1, 'nearest-row search: identical bits, and -1 for an empty store');
check(okL, 'scores: identical bits (64 rows x 62 intents)');
check(okG, 'gradient rows: identical bits (77 rows, with zero coefficients and short batches)');
check(okA, 'Adam step: identical bits (weights and both moment arrays)');

// 2. exp
let worst = 0;
for (let i = 0; i < 200000; i++) { const x = -rng.random() * (i % 2 ? 40 : 2); const e = expNeg(x), m = Math.exp(x); worst = Math.max(worst, Math.abs(e - m) / m); }
check(worst < 4e-16, `own exp against Math.exp on 200,000 values in [-40, 0]: largest relative difference ${worst.toExponential(2)}`);
check(expNeg(0) === 1 && expNeg(-800) === 0, 'exp(0) = 1 and exp(-800) = 0');
let worstLog = 0;
for (let i = 0; i < 200000; i++) { const x = Math.exp((rng.random() - 0.5) * 40); const d = Math.abs(logPos(x) - Math.log(x)); worstLog = Math.max(worstLog, d / Math.max(1e-300, Math.abs(Math.log(x)) || 1)); }
check(worstLog < 1e-13 && logPos(1) === 0, `own log against Math.log on 200,000 values: largest relative difference ${worstLog.toExponential(2)}`);

// 3. whole runs
const { data } = loadData({ teacher: 'stand-in' });   // the pilot's setting: dataset labels as the big model
const N = 1500;
const run = (kernels) => { const e = new Engine(data, { seed: 3, kernels, familiarity: true }); e.run(700); e.setDrift(700); e.run(N); return e; };
const PAGES = 20 + Math.ceil(10000 * 384 * 4 / 65536) + 2;
const ew = run(makeKernels({ pages: PAGES })), ej = run(makeKernels({ forceJs: true, pages: PAGES }));
let same = ew.t === ej.t;
const cw = new Uint32Array(ew.conf.buffer, 0, N), cj = new Uint32Array(ej.conf.buffer, 0, N);
for (let t = 0; t < N; t++) if (cw[t] !== cj[t] || ew.pred[t] !== ej.pred[t] || ew.served[t] !== ej.served[t] || ew.row[t] !== ej.row[t]) { same = false; break; }
same = same && JSON.stringify(ew.gateLog) === JSON.stringify(ej.gateLog) && JSON.stringify(ew.events) === JSON.stringify(ej.events);
check(same, `a ${N}-request run with drift at 700: every confidence, answer, route and gate value identical between the two`);
check(ew.cServed[N] > 100, `that run did serve requests from the small model (${ew.cServed[N]})`);

console.log(failed ? `\n${failed} check(s) failed` : '\nall kernel checks passed');
process.exit(failed ? 1 : 0);
