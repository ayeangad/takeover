// Typed messages: how often would the small model answer something that is not a banking question, and how
// often does the extra nearest-message check refuse an ordinary banking message?
//
//   off-topic   the 200 sentences written for the separate novelty test (tests/fixtures/offtopic.json: small talk,
//               other industries, gibberish, other languages, prompt-injection strings, ...)
//   ordinary    200 dataset messages with intents the stream uses, kept out of every stream here so the small
//               model has never trained on them
// Both sets are embedded one at a time with src/embedder.js, exactly as a typed message is in the browser.
// The small model's state is taken at 3,000 requests and at the end of a run with drift at 5,000, for 10 seeds,
// with the shipped big model. Numbers from the novelty test (Python, dataset labels as the big model, 20 orders)
// are printed next to ours.
//
// Run: node tests/typed_messages.mjs [--seeds 10]        Author: Angad Sankhla
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Engine, Rng, makeData, pools } from '../src/engine.js';
import { embed, preload } from '../src/embedder.js';
import { demoRunOptions } from '../src/run_options.js';
import { ROOT, loadData, mean, sd } from './lib.mjs';

const arg = (name, def) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : def; };
const S = Number(arg('--seeds', 10));
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failed++; };

const base = loadData();
const offtopic = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'offtopic.json'), 'utf8'));

// 200 ordinary messages, fixed, taken from the messages a stream may use before drift, then kept out of all streams
const pick = new Rng(20261219, 7).shuffle(Int32Array.from(pools(base.data, base.meta.heldOut).old)).subarray(0, 200);
const data = makeData({
  emb: base.data.emb, gold: base.data.gold, teacher: Array.from(base.data.teacher), heldOut: base.meta.heldOut,
  exclude: [...(base.teacher.promptExampleIds || []), ...pick], texts: base.data.texts,
});

await preload();
const t0 = Date.now();
const offEmb = [], ordEmb = [];
for (const o of offtopic) offEmb.push(await embed(o.text));
for (const r of pick) ordEmb.push(await embed(data.texts[r]));
const nStream = pools(data, base.meta.heldOut).old.length;   // as the worker sets it: every query the stream can use before drift (200 fewer here)
console.log(`     embedded ${offEmb.length} off-topic and ${ordEmb.length} ordinary messages one at a time in ${((Date.now() - t0) / 1000).toFixed(0)} s`);

const states = ['3000', 'end'];
const acc = {};
for (const st of states) acc[st] = { offConf: [], offBoth: [], ordConf: [], ordBoth: [], ordRefused: [], ordDsConf: [], ordDsBoth: [], gateOpen: [], nu: [], tau: [], through: new Map(), throughConf: new Map() };
for (let seed = 0; seed < S; seed++) {
  const e = new Engine(data, demoRunOptions({ seed, monitor: true, nStream, driftAt: 5000 }));
  for (const st of states) {
    e.run(st === 'end' ? e.end : 3000);
    const A = acc[st], g = e.gateAt(e.t);
    A.gateOpen.push(g.open ? 1 : 0); if (g.open) { A.nu.push(g.nu); A.tau.push(g.tau); }
    let oc = 0, ob = 0;
    offEmb.forEach((v, i) => {
      const c = e.classify(v);
      const conf = c.gateOpen && c.conf >= c.threshold;
      if (conf) { oc++; A.throughConf.set(i, (A.throughConf.get(i) || 0) + 1); }
      if (c.route === 'small') { ob++; A.through.set(i, (A.through.get(i) || 0) + 1); }
    });
    A.offConf.push(oc / offEmb.length); A.offBoth.push(ob / offEmb.length);
    let pc = 0, pb = 0, right = 0, refusedRight = 0, dc = 0, db = 0;
    ordEmb.forEach((v, i) => {
      const c = e.classify(v);
      const conf = c.gateOpen && c.conf >= c.threshold;
      if (conf) pc++;
      if (c.route === 'small') pb++;
      if (conf && c.top[0].intent === data.teacher[pick[i]]) { right++; if (c.route !== 'small') refusedRight++; }
      const d = e.classify(data.emb.subarray(pick[i] * 384, (pick[i] + 1) * 384));   // the same message with its dataset embedding
      if (d.gateOpen && d.conf >= d.threshold) dc++;
      if (d.route === 'small') db++;
    });
    A.ordConf.push(pc / ordEmb.length); A.ordBoth.push(pb / ordEmb.length); A.ordRefused.push(right ? refusedRight / right : null);
    A.ordDsConf.push(dc / ordEmb.length); A.ordDsBoth.push(db / ordEmb.length);
  }
  process.stderr.write(`seed ${seed} done\n`);
}

const pc = (x) => (mean(x) * 100).toFixed(1) + '%';
const rng = (x) => `${(Math.min(...x) * 100).toFixed(1)}-${(Math.max(...x) * 100).toFixed(1)}%`;
const NOV = { 3000: { offConf: 7.4, offBoth: 0.8, refused: 2.9 }, end: { offConf: 11.6, offBoth: 0.7, refused: 3.6 } };
const out = { seeds: S, driftAt: 5000, offTopicSentences: offEmb.length, ordinaryMessages: ordEmb.length, states: {} };
console.log(`\nShare the small model would answer, mean over ${S} seeds (range); a shut gate counts as nothing answered`);
for (const st of states) {
  const A = acc[st], ref = NOV[st];
  const refd = A.ordRefused.filter((v) => v !== null);
  console.log(`\n  state at ${st === 'end' ? 'the end of the run (9,996 requests; the novelty test used 10,000)' : '3,000 requests'}: gate open in ${A.gateOpen.reduce((a, b) => a + b, 0)} of ${S} runs; ` +
    `confidence threshold ${mean(A.tau).toFixed(3)}, nearest-message threshold ${mean(A.nu).toFixed(3)} ± ${sd(A.nu).toFixed(3)} (novelty test: ${st === 'end' ? '0.74' : '0.69'} ± 0.01)`);
  console.log(`    off-topic, confidence gate alone          ${pc(A.offConf)} (${rng(A.offConf)})     novelty test: ${ref.offConf}%`);
  console.log(`    off-topic, with the nearest-message check ${pc(A.offBoth)} (${rng(A.offBoth)})     novelty test: ${ref.offBoth}%`);
  console.log(`    ordinary, confidence gate alone           ${pc(A.ordConf)} (${rng(A.ordConf)})     with the dataset's own embeddings: ${pc(A.ordDsConf)}`);
  console.log(`    ordinary, with the check                  ${pc(A.ordBoth)} (${rng(A.ordBoth)})     with the dataset's own embeddings: ${pc(A.ordDsBoth)}`);
  console.log(`    ordinary and right, refused by the check  ${pc(refd)} (${rng(refd)})     novelty test: ${ref.refused}%`);
  const list = [...A.through.entries()].sort((a, b) => b[1] - a[1]);
  console.log(`    off-topic sentences still answered with the check, in at least one run: ${list.length} of ${offEmb.length}` +
    (list.length ? ': ' + list.slice(0, 6).map(([i, n]) => `"${offtopic[i].text}" (${n}/${S} runs)`).join('; ') : ''));
  out.states[st] = {
    gateOpenRuns: A.gateOpen.reduce((a, b) => a + b, 0), confThresholdMean: mean(A.tau), simThresholdMean: mean(A.nu), simThresholdSd: sd(A.nu),
    offTopicAnsweredConfidenceOnly: { mean: mean(A.offConf), min: Math.min(...A.offConf), max: Math.max(...A.offConf), perSeed: A.offConf },
    offTopicAnsweredWithCheck: { mean: mean(A.offBoth), min: Math.min(...A.offBoth), max: Math.max(...A.offBoth), perSeed: A.offBoth },
    ordinaryAnsweredConfidenceOnly: { mean: mean(A.ordConf), perSeed: A.ordConf }, ordinaryAnsweredWithCheck: { mean: mean(A.ordBoth), perSeed: A.ordBoth },
    ordinaryRightRefusedByCheck: { mean: mean(refd), min: Math.min(...refd), max: Math.max(...refd), perSeed: A.ordRefused },
    ordinaryWithDatasetEmbeddings: { confidenceOnly: mean(A.ordDsConf), withCheck: mean(A.ordDsBoth) },
    stillAnswered: list.map(([i, n]) => ({ text: offtopic[i].text, category: offtopic[i].category, runs: n })),
    answeredByConfidenceOnlyInAnyRun: A.throughConf.size,
    noveltyTest: ref,
  };
}
mkdirSync(join(ROOT, 'results'), { recursive: true });
writeFileSync(join(ROOT, 'results', 'typed_messages.json'), JSON.stringify(out, null, 1));

console.log('');
for (const st of states) {
  const A = acc[st];
  check(mean(A.offBoth) <= 0.03, `at ${st}: with the check under 3% of off-topic sentences are answered by the small model (${pc(A.offBoth)})`);
  check(mean(A.offBoth) <= mean(A.offConf) && A.offBoth.every((v, i) => v <= A.offConf[i]), `at ${st}: the check never lets through more than the confidence gate alone (${pc(A.offConf)} without it)`);
  check(mean(A.ordRefused.filter((v) => v !== null)) <= 0.10, `at ${st}: it refuses under 10% of ordinary messages the small model would have answered correctly (${pc(A.ordRefused.filter((v) => v !== null))})`);
}
console.log(failed ? `\n${failed} check(s) failed` : '\ntyped-message test passed (numbers saved to results/typed_messages.json)');
process.exit(failed ? 1 : 0);
