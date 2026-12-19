// Fixed-order parity: the JS engine is fed the pilot's exact stream order, audit draws and minibatch
// shuffles for one stream order (exported by tools/export_parity.py from the pilot's own run() on the
// int8 embeddings the demo ships) and its trajectory is compared with the pilot's, request by request.
//
// Run: node tests/fixed_order.mjs [--js]     (--js uses the plain-JS kernels; results are identical)
// Author: Angad Sankhla
import { Engine, BLOCK, WINDOW, chooseThreshold } from '../src/engine.js';
import { makeKernels } from '../src/kernels.js';
import { loadData, loadFixture } from './lib.mjs';

const forceJs = process.argv.includes('--js');
const { data } = loadData({ teacher: 'stand-in' });   // the pilot's setting: dataset labels as the big model
const CHECK = [500, 1000, 2000, 3000, 5000, 10000];
let failed = 0;
const results = [];
const pc = (x) => (x === null ? 'n/a' : (x * 100).toFixed(1) + '%');

for (const base of ['fixed_main_lcb_a05_mon_seed0', 'fixed_drift_lcb_a05_mon_seed0']) {
  const { man, arr } = loadFixture(base);
  const perms = [];
  let o = 0;
  for (const len of arr.permLens) { perms.push(arr.perms.subarray(o, o + len)); o += len; }
  const e = new Engine(data, {
    seed: man.seed, monitor: true, kernels: makeKernels({ forceJs }),
    order: { idx: arr.idx, isNew: arr.isNew, uAudit: arr.uAudit, fitPerms: perms },
  });
  e.run(10000);
  const T = e.t;

  console.log(`\n${man.config}, pilot stream order ${man.seed} (${e.kern.kind} kernels)`);

  // per-request comparison
  let firstRoute = -1, nRoute = 0, nPred = 0, nAud = 0, maxConfBefore = 0, maxConfAll = 0, sumConf = 0;
  for (let t = 0; t < T; t++) {
    const d = Math.abs(e.conf[t] - arr.conf[t]);
    if (firstRoute < 0) maxConfBefore = Math.max(maxConfBefore, d);
    maxConfAll = Math.max(maxConfAll, d); sumConf += d;
    if (e.pred[t] !== arr.pred[t]) nPred++;
    if (e.audited[t] !== arr.audited[t]) nAud++;
    if (e.served[t] !== arr.served[t]) { nRoute++; if (firstRoute < 0) firstRoute = t; }
  }
  let nTau = 0, maxTau = 0;
  for (let b = 0; b < Math.floor(T / BLOCK); b++) {
    const g = e.gateAt(b * BLOCK), py = arr.tau[b];
    const js = g.open ? g.tau : Infinity;
    if (js !== py) { nTau++; if (Number.isFinite(js) && Number.isFinite(py)) maxTau = Math.max(maxTau, Math.abs(js - py)); else maxTau = Infinity; }
  }
  console.log(`  requests compared: ${T}`);
  console.log(`  routed differently (small vs big): ${nRoute}${firstRoute >= 0 ? `, first at request ${firstRoute + 1}` : ''}`);
  console.log(`  small model's answer differs: ${nPred};  audit flag differs: ${nAud}`);
  console.log(`  confidence |JS - pilot|: largest ${maxConfAll.toExponential(2)}, mean ${(sumConf / T).toExponential(2)}` +
    (firstRoute >= 0 ? `, largest before the first routing difference ${maxConfBefore.toExponential(2)}` : ''));
  console.log(`  gate threshold at the start of each 100-request block: ${nTau} of ${Math.floor(T / BLOCK)} blocks differ` +
    (nTau ? `, largest difference ${maxTau === Infinity ? 'open vs shut' : maxTau.toExponential(2)}` : ' (float32-exact)'));
  const pyAl = Array.from(arr.alarms), jsAl = e.alarms.slice();
  console.log(`  monitor alarms at requests: JS [${jsAl.join(', ')}]  pilot [${pyAl.join(', ')}]`);

  let explained = false;
  if (firstRoute >= 0) {
    const t = firstRoute, blk = Math.floor(t / BLOCK) * BLOCK, g = e.gateAt(blk);
    console.log(`  first routing difference, request ${t + 1}: JS confidence ${e.conf[t]}, pilot ${arr.conf[t]}; ` +
      `threshold set at request ${blk}: JS ${g.open ? g.tau : 'shut'}, pilot ${arr.tau[blk / BLOCK]}`);
    // Is it the gate logic or float noise? Redo that one recalibration with the pilot's own confidences
    // in place of ours (same requests, same agreement flags, same weights) and see whether the pilot's
    // threshold comes out.
    const lastAlarm = e.alarms.filter((a) => a < blk).pop();
    const loT = Math.max(lastAlarm === undefined ? 0 : lastAlarm + 1, blk - WINDOW);
    let hi = 0;
    while (hi < e.nrec && e.rT[hi] < blk) hi++;
    let lo = hi;
    while (lo > 0 && e.rT[lo - 1] >= loT) lo--;
    const pc32 = new Float32Array(hi);
    let swaps = 0, maxd = 0;
    for (let i = 0; i < hi; i++) pc32[i] = arr.conf[e.rT[i]];
    for (let i = lo; i < hi; i++) {
      maxd = Math.max(maxd, Math.abs(pc32[i] - e.rC[i]));
      for (let j = i + 1; j < hi; j++) if (Math.sign(pc32[i] - pc32[j]) !== Math.sign(e.rC[i] - e.rC[j])) swaps++;
    }
    const withPilot = chooseThreshold(pc32, e.rA, e.rW, lo, hi, 1.0);
    const withOurs = chooseThreshold(e.rC, e.rA, e.rW, lo, hi, 1.0);
    const pyTau = arr.tau[blk / BLOCK];
    explained = withPilot.tau === pyTau;
    console.log(`    that recalibration used ${hi - lo} records; our confidences differ from the pilot's by at most ${maxd.toExponential(2)}, ` +
      `which changes the order of ${swaps} pairs of records`);
    console.log(`    JS gate rule on our confidences: ${Number.isFinite(withOurs.tau) ? withOurs.tau : 'shut'}; ` +
      `JS gate rule on the pilot's confidences: ${Number.isFinite(withPilot.tau) ? withPilot.tau : 'shut'}; pilot: ${Number.isFinite(pyTau) ? pyTau : 'shut'}`);
    console.log(explained
      ? '    -> same rule, same answer on the same numbers: the split is float noise deciding a near-tie, not a porting difference'
      : '    -> NOT explained by float noise in the confidences');
    if (e.permMismatch) console.log(`    from request ${e.permMismatch.at} the label counts differ, so the pilot's shuffles no longer fit and the JS run continues on its own`);
  }

  console.log('  requests | share (trailing 500) JS / pilot | agreement JS / pilot | threshold JS / pilot | big-model calls JS / pilot');
  for (const c of man.checkpoints) {
    const after = firstRoute >= 0 && c.n > firstRoute;
    const s = e.statsAt(c.n), g = e.gateAt(c.n - BLOCK);
    const tauJs = g.open ? g.tau : null;
    const dShare = Math.abs(s.window.share - c.share), dCalls = Math.abs(s.totals.bigCalls - c.bigCalls);
    const dAg = s.window.agreement === null || c.agreement === null ? (s.window.agreement === c.agreement ? 0 : 1) : Math.abs(s.window.agreement - c.agreement);
    const dTau = tauJs === null || c.tau === null ? (tauJs === c.tau ? 0 : 1) : Math.abs(tauJs - c.tau);
    const exact = dShare === 0 && dCalls === 0 && dAg === 0 && dTau < 1e-4;
    if (!exact && !after) failed++;
    console.log(`  ${String(c.n).padStart(8)} | ${pc(s.window.share)} / ${pc(c.share)} | ${pc(s.window.agreement)} / ${pc(c.agreement)} | ` +
      `${tauJs === null ? 'shut' : tauJs.toFixed(6)} / ${c.tau === null ? 'shut' : c.tau.toFixed(6)} | ${s.totals.bigCalls} / ${c.bigCalls}  ${exact ? 'same' : (after ? 'after the split' : 'DIFFERENT')}`);
  }
  if (firstRoute >= 0 && !explained) failed++;
  results.push({ config: man.config, identicalUpTo: firstRoute < 0 ? T : firstRoute, explained });
}

console.log('');
for (const r of results) {
  console.log(`${r.config}: ${r.identicalUpTo === 10000 ? 'all 10,000 requests routed exactly as in the pilot'
    : `first ${r.identicalUpTo} requests routed exactly as in the pilot, then a near-tie in the gate falls the other way (${r.explained ? 'float noise, shown above' : 'UNEXPLAINED'})`}`);
}
console.log(failed ? `fixed-order parity: ${failed} unexplained difference(s)` : 'fixed-order parity: passed');
process.exit(failed ? 1 : 0);
