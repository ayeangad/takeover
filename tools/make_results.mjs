// 20-seed results for the demo's own setting, with the shipped big model and with the stand-in.
// Writes results/results.json (machine-readable, every per-seed number) and results/RESULTS.md (tables).
//
// Run: node tools/make_results.mjs [--seeds 20] [--jobs 3]
//      node tools/make_results.mjs --render-only     (rewrite RESULTS.md from the saved results.json, no runs)
//
// What is run, for seeds 0..19, for each of two big models:
//   'model'     the answers in data/teacher.json (kind "model")
//   'stand-in'  the dataset's own labels as the big model, on the same pools of messages
// plus, for the shipped big model, the same four runs per seed with 5% audits: section 7. Everything else is at
// the page's default, 10% audits.
// four runs each: no drift / drift at request 5,000, monitor on / off, set up as the page's worker sets a run
// up (src/run_options.js), so seed 7 here is the page's default run. Same seed = same stream order,
// audit draws and minibatch shuffles in all eight, so differences between arms are paired by seed.
// The held-out intents are the fixed set in data/meta.json for every seed: the seeds vary the order only.
//
// Author: Angad Sankhla
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, runPool, summarise, median, clean, loadData } from '../tests/lib.mjs';
import { makeKernels } from '../src/kernels.js';
import { demoRunOptions } from '../src/run_options.js';

const arg = (name, def) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : def; };
const S = Number(arg('--seeds', 20)), JOBS = Number(arg('--jobs', 3));
const DRIFT = 5000;
const seeds = Array.from({ length: S }, (_, i) => i);
const CHECK = [1000, 2000, 3000, 5000, 10000];
const TEACHERS = [['model', 'shipped'], ['stand-in', 'stand-in-same-pools']];
const CONFIGS = [
  ['nodrift_mon', { monitor: true }], ['nodrift_nomon', { monitor: false }],
  ['drift_mon', { monitor: true, driftAt: DRIFT }], ['drift_nomon', { monitor: false, driftAt: DRIFT }],
];

// the same four runs with the Audits switch at 5% (shipped big model only); everything else is at the page's default, 10%
const AUDIT5 = [['nodrift_mon_audit5', { monitor: true, audit: 0.05 }], ['nodrift_nomon_audit5', { monitor: false, audit: 0.05 }],
  ['drift_mon_audit5', { monitor: true, driftAt: DRIFT, audit: 0.05 }], ['drift_nomon_audit5', { monitor: false, driftAt: DRIFT, audit: 0.05 }]];

const { meta, teacher } = loadData();
if (teacher.kind !== 'model') console.error(`note: data/teacher.json is kind '${teacher.kind}', so 'model' and 'stand-in' are the same answers`);

const renderOnly = process.argv.includes('--render-only');
let out;
const t0 = Date.now();
if (renderOnly) {
  out = JSON.parse(readFileSync(join(ROOT, 'results', 'results.json'), 'utf8'));
} else {
const tasks = [], where = [];
for (const [tname, tmode] of TEACHERS) for (const [cname, copts] of CONFIGS) for (const seed of seeds) {
  tasks.push({ teacher: tmode, opts: demoRunOptions({ seed, nStream: meta.nStream, ...copts }) });   // the page's own settings
  where.push([tname, cname]);
}
// the page's Audits switch at 5%: shipped big model, same seeds (paired with the 10% runs above)
for (const [cname, copts] of AUDIT5) for (const seed of seeds) {
  tasks.push({ teacher: 'shipped', opts: demoRunOptions({ seed, nStream: meta.nStream, ...copts }) });
  where.push(['model', cname]);
}
const res = await runPool(tasks, JOBS, (d, n) => { if (d % 10 === 0) console.error(`${d}/${n} runs, ${(Date.now() - t0) / 1000 | 0}s`); });
const runs = {};
res.forEach((r, i) => { const [t, c] = where[i]; ((runs[t] ||= {})[c] ||= []).push(r); });

// ---------------------------------------------------------------- summaries
const col = (list, f) => list.map(f);
const sum = (list, f) => list.reduce((a, r) => a + (f(r) || 0), 0);
const quart = (x, q) => { const a = clean(x).sort((p, r) => p - r); if (!a.length) return null; const i = (a.length - 1) * q, lo = Math.floor(i); return a[lo] + (a[Math.min(lo + 1, a.length - 1)] - a[lo]) * (i - lo); };
const paired = (a, b) => summarise(a.map((v, i) => (v === null || b[i] === null || v === undefined || b[i] === undefined ? null : v - b[i])));

function configSummary(list, hasDrift) {
  const out = { runs: list.length, streamEnd: summarise(col(list, (r) => r.end)), checkpoints: {}, whole: {}, perSeed: list };
  for (const c of CHECK) {
    out.checkpoints[c] = {
      at: list[0].checkpoints[c].at,
      share: summarise(col(list, (r) => r.checkpoints[c].share)),
      agreement: summarise(col(list, (r) => r.checkpoints[c].agreement)),
      claimed: summarise(col(list, (r) => r.checkpoints[c].claimed)),
      truthMinusClaimed: summarise(col(list, (r) => (r.checkpoints[c].agreement === null || r.checkpoints[c].claimed === null ? null : r.checkpoints[c].agreement - r.checkpoints[c].claimed))),
      saved: summarise(col(list, (r) => r.checkpoints[c].saved)),
      cumShare: summarise(col(list, (r) => r.checkpoints[c].cumShare)),
      cumAgreement: summarise(col(list, (r) => r.checkpoints[c].cumAgreement)),
      servedInWindowPooled: sum(list, (r) => r.checkpoints[c].served), wrongInWindowPooled: sum(list, (r) => r.checkpoints[c].wrong),
    };
  }
  for (const k of ['share', 'agreement', 'claimed', 'auditedAgreement', 'saved', 'bigCalls', 'audits', 'alarms', 'gateShuts', 'gateShutsBy2200', 'gateShutsByAlarm', 'gateShutsNotReal',
    'overCautious', 'overCautiousRequests', 'labels', 'accBigAlone', 'accMixed',
    'accSmallOnServed', 'accBigOnServed', 'copyRate', 'goldRate']) out.whole[k] = summarise(col(list, (r) => r.whole[k]));
  out.whole.truthMinusClaimed = summarise(col(list, (r) => (r.whole.agreement === null || r.whole.claimed === null ? null : r.whole.agreement - r.whole.claimed)));
  out.whole.mixedMinusBigAlone = summarise(col(list, (r) => r.whole.accMixed - r.whole.accBigAlone));
  out.whole.smallMinusBigOnServed = summarise(col(list, (r) => (r.whole.served ? r.whole.accSmallOnServed - r.whole.accBigOnServed : null)));
  const P = (k) => sum(list, (r) => r.whole[k]);
  out.whole.pooled = {
    requests: P('requests'), served: P('served'), wrongServed: P('wrongServed'), audits: P('audits'), auditedWrong: P('auditedWrong'),
    agreement: P('served') ? 1 - P('wrongServed') / P('served') : null, auditedAgreement: P('audits') ? 1 - P('auditedWrong') / P('audits') : null,
    bigWrongServed: P('bigWrongServed'), copied: P('copied'), smallGaveDatasetLabel: P('smallGold'), smallGaveSomethingElse: P('otherWrong'),
    copyRate: P('bigWrongServed') ? P('copied') / P('bigWrongServed') : null,
    gateShuts: P('gateShuts'), gateShutsBy2200: P('gateShutsBy2200'), gateShutsByAlarm: P('gateShutsByAlarm'), gateShutsNotReal: P('gateShutsNotReal'),
    overCautious: P('overCautious'), overCautiousRequests: P('overCautiousRequests'),
    runsWithOverCautious: list.filter((r) => r.whole.overCautious > 0).length, runsUnderTarget: list.filter((r) => r.whole.agreement !== null && r.whole.agreement < 0.95).length,
  };
  out.after1000 = {
    agreement: summarise(col(list, (r) => r.after1000.agreement)), claimed: summarise(col(list, (r) => r.after1000.claimed)),
    truthMinusClaimed: summarise(col(list, (r) => (r.after1000.agreement === null || r.after1000.claimed === null ? null : r.after1000.agreement - r.after1000.claimed))),
    servedPooled: sum(list, (r) => r.after1000.served), wrongPooled: sum(list, (r) => r.after1000.wrong),
  };
  if (hasDrift) {
    const d = (k) => col(list, (r) => r.drift[k]);
    out.drift = { at: DRIFT, firedAfterDrift: clean(d('reaction')).length };
    for (const k of ['reaction', 'falseAlarmsBefore', 'alarmsAfter', 'wrongNew1000', 'wrongAll1000', 'newRequests1000', 'newServed1000', 'shareBefore',
      'share_0_500', 'share_500_1000', 'share_1000_2000', 'agreement_0_500', 'agreement_500_1000', 'dip', 'recovery', 'newLast1000ServedShare', 'newLast1000Agree']) out.drift[k] = summarise(d(k));
    out.drift.reactionMedian = median(d('reaction'));
    out.drift.recoveryMedian = median(d('recovery')); out.drift.recoveryQuartiles = [quart(d('recovery'), 0.25), quart(d('recovery'), 0.75)];
    out.drift.recovered = clean(d('recovery')).length;
    out.drift.pooled = { wrongNew1000: sum(list, (r) => r.drift.wrongNew1000), newRequests1000: sum(list, (r) => r.drift.newRequests1000), newServed1000: sum(list, (r) => r.drift.newServed1000),
      served_0_500: sum(list, (r) => r.drift.served_0_500), served_500_1000: sum(list, (r) => r.drift.served_500_1000) };
  }
  return out;
}

out = {
  generated: new Date().toISOString(),
  what: 'takeover demo, 20-seed results; see results/RESULTS.md',
  engine: { kernels: makeKernels().kind, node: process.version, target: 0.95, audit: 0.1, auditInAudit5Runs: 0.05, z: 1, window: 2000, block: 100, lr: 0.03, epochs: 2, cusumH: 8, newShare: 0.3, driftAt: DRIFT,
    requestsAskedFor: meta.nStream, options: 'src/run_options.js demoRunOptions, as the page\'s worker: a run here with seed s is the page\'s run for ?seed=s' },
  seeds, seedsVary: 'stream order, audit draws and minibatch shuffles only; the 15 held-out intents are the fixed set in data/meta.json for every seed',
  heldOut: meta.heldOut, pools: meta.pools, nStream: meta.nStream,
  bigModels: {
    model: { kind: teacher.kind, name: teacher.name, note: teacher.note, promptExamplesKeptOut: (teacher.promptExampleIds || []).length, agreesWithDatasetLabels: meta.teacher.agreesWithDatasetLabels },
    'stand-in': { kind: 'stand-in', name: 'Banking77 labels', note: 'the dataset\'s own labels as the big model; same pools of messages as the model runs' },
  },
  results: {}, paired: {},
};
for (const [t] of TEACHERS) {
  out.results[t] = {};
  for (const [c, o] of CONFIGS) out.results[t][c] = configSummary(runs[t][c], o.driftAt !== undefined);
}
for (const [c, o] of AUDIT5) out.results.model[c] = configSummary(runs.model[c], o.driftAt !== undefined);
{
  // 10% audits minus 5% audits, paired by seed (same order of queries; the 5% audits are a subset of the 10% draws)
  const R = runs.model, pa = (a, b, f) => paired(col(R[a], f), col(R[b], f));
  const N = (f) => pa('nodrift_mon', 'nodrift_mon_audit5', f), D = (f) => pa('drift_mon', 'drift_mon_audit5', f);
  const better = (a, b, f, lowerIsBetter) => {
    let w = 0, s = 0, l = 0;
    R[a].forEach((r, i) => { const x = f(r), y = f(R[b][i]); if (x === y) s++; else if ((x < y) === lowerIsBetter) w++; else l++; });
    return { better: w, same: s, worse: l };
  };
  out.paired.audit10MinusAudit5 = {
    nodrift: {
      saved: N((r) => r.whole.saved), share: N((r) => r.whole.share), agreement: N((r) => r.whole.agreement), claimed: N((r) => r.whole.claimed),
      claimMinusTruth: N((r) => r.whole.claimed - r.whole.agreement), accMixed: N((r) => r.whole.accMixed), audits: N((r) => r.whole.audits),
      alarms: N((r) => r.whole.alarms), gateShuts: N((r) => r.whole.gateShuts), gateShutsBy2200: N((r) => r.whole.gateShutsBy2200),
      overCautious: N((r) => r.whole.overCautious), overCautiousRequests: N((r) => r.whole.overCautiousRequests),
      share_3000: N((r) => r.checkpoints[3000].share), agreement_3000: N((r) => r.checkpoints[3000].agreement),
      seeds: { saved: better('nodrift_mon', 'nodrift_mon_audit5', (r) => r.whole.saved, false), gateShuts: better('nodrift_mon', 'nodrift_mon_audit5', (r) => r.whole.gateShuts, true),
        overCautious: better('nodrift_mon', 'nodrift_mon_audit5', (r) => r.whole.overCautious, true), agreement: better('nodrift_mon', 'nodrift_mon_audit5', (r) => r.whole.agreement, false) },
      savedPerSeed: R.nodrift_mon.map((r, i) => r.whole.saved - R.nodrift_mon_audit5[i].whole.saved),      // gain at 10% over 5%, per seed
    },
    drift: {
      reaction: D((r) => r.drift.reaction), wrongNew1000: D((r) => r.drift.wrongNew1000), wrongAll1000: D((r) => r.drift.wrongAll1000),
      saved: D((r) => r.whole.saved), gateShuts: D((r) => r.whole.gateShuts), gateShutsNotReal: D((r) => r.whole.gateShutsNotReal),
      agreement: D((r) => r.whole.agreement), falseAlarmsBefore: D((r) => r.drift.falseAlarmsBefore),
    },
  };
}
for (const [t] of TEACHERS) {
  const R = runs[t];
  out.paired[t] = {
    monitorOnMinusOff_wrongNew1000: paired(col(R.drift_mon, (r) => r.drift.wrongNew1000), col(R.drift_nomon, (r) => r.drift.wrongNew1000)),
    monitorOnMinusOff_wrongAll1000: paired(col(R.drift_mon, (r) => r.drift.wrongAll1000), col(R.drift_nomon, (r) => r.drift.wrongAll1000)),
    runsWhereMonitorMeantFewerWrongOnNew: R.drift_mon.filter((r, i) => r.drift.wrongNew1000 < R.drift_nomon[i].drift.wrongNew1000).length,
    runsWhereMonitorMeantMoreWrongOnNew: R.drift_mon.filter((r, i) => r.drift.wrongNew1000 > R.drift_nomon[i].drift.wrongNew1000).length,
    monitorOnMinusOff_savedNoDrift: paired(col(R.nodrift_mon, (r) => r.whole.saved), col(R.nodrift_nomon, (r) => r.whole.saved)),
    monitorOnMinusOff_savedDrift: paired(col(R.drift_mon, (r) => r.whole.saved), col(R.drift_nomon, (r) => r.whole.saved)),
    monitorOnMinusOff_agreementNoDrift: paired(col(R.nodrift_mon, (r) => r.whole.agreement), col(R.nodrift_nomon, (r) => r.whole.agreement)),
  };
}
{
  // the monitor's effect at 5% audits (out.paired.model is the same at the default 10%)
  const R = runs.model;
  out.paired.model_audit5 = {
    monitorOnMinusOff_wrongNew1000: paired(col(R.drift_mon_audit5, (r) => r.drift.wrongNew1000), col(R.drift_nomon_audit5, (r) => r.drift.wrongNew1000)),
    monitorOnMinusOff_wrongAll1000: paired(col(R.drift_mon_audit5, (r) => r.drift.wrongAll1000), col(R.drift_nomon_audit5, (r) => r.drift.wrongAll1000)),
    runsWhereMonitorMeantFewerWrongOnNew: R.drift_mon_audit5.filter((r, i) => r.drift.wrongNew1000 < R.drift_nomon_audit5[i].drift.wrongNew1000).length,
    runsWhereMonitorMeantMoreWrongOnNew: R.drift_mon_audit5.filter((r, i) => r.drift.wrongNew1000 > R.drift_nomon_audit5[i].drift.wrongNew1000).length,
    monitorOnMinusOff_savedNoDrift: paired(col(R.nodrift_mon_audit5, (r) => r.whole.saved), col(R.nodrift_nomon_audit5, (r) => r.whole.saved)),
    monitorOnMinusOff_savedDrift: paired(col(R.drift_mon_audit5, (r) => r.whole.saved), col(R.drift_nomon_audit5, (r) => r.whole.saved)),
  };
}
{
  const M = runs.model, G = runs['stand-in'];
  const pm = (cfg, f) => paired(col(M[cfg], f), col(G[cfg], f));
  out.paired.modelMinusStandIn = { nodrift_mon: {}, drift_mon: {} };
  for (const c of CHECK) {
    out.paired.modelMinusStandIn.nodrift_mon[`share_${c}`] = pm('nodrift_mon', (r) => r.checkpoints[c].share);
    out.paired.modelMinusStandIn.nodrift_mon[`agreement_${c}`] = pm('nodrift_mon', (r) => r.checkpoints[c].agreement);
    out.paired.modelMinusStandIn.nodrift_mon[`saved_${c}`] = pm('nodrift_mon', (r) => r.checkpoints[c].saved);
  }
  for (const k of ['share', 'agreement', 'claimed', 'saved', 'alarms', 'gateShuts', 'overCautious', 'accMixed', 'accSmallOnServed']) out.paired.modelMinusStandIn.nodrift_mon[`whole_${k}`] = pm('nodrift_mon', (r) => r.whole[k]);
  for (const k of ['reaction', 'wrongNew1000', 'wrongAll1000', 'share_0_500', 'share_500_1000', 'agreement_500_1000', 'recovery', 'falseAlarmsBefore']) out.paired.modelMinusStandIn.drift_mon[k] = pm('drift_mon', (r) => r.drift[k]);
}
mkdirSync(join(ROOT, 'results'), { recursive: true });
writeFileSync(join(ROOT, 'results', 'results.json'), JSON.stringify(out));
}
const S_RUN = out.seeds.length;

// ---------------------------------------------------------------- RESULTS.md
const p1 = (s, k = 100, nd = 1) => (s.mean === null ? 'n/a' : `${(s.mean * k).toFixed(nd)} ± ${(s.sd * k).toFixed(nd)} [${(s.ci95[0] * k).toFixed(nd)}, ${(s.ci95[1] * k).toFixed(nd)}]`);
const cnt = (s, nd = 0) => p1(s, 1, nd);
const dif = (s, k = 100, nd = 1) => (s.mean === null ? 'n/a' : `${s.mean * k >= 0 ? '+' : ''}${(s.mean * k).toFixed(nd)} [${(s.ci95[0] * k).toFixed(nd)}, ${(s.ci95[1] * k).toFixed(nd)}]${s.ci95[0] > 0 || s.ci95[1] < 0 ? '' : ' (interval includes 0)'}`);
const num = (x) => x.toLocaleString('en-US');
const summariseNeg = (s) => ({ ...s, mean: s.mean === null ? null : -s.mean, ci95: s.ci95[0] === null ? s.ci95 : [-s.ci95[1], -s.ci95[0]] });
const R = out.results, L = [];
const names = { model: `**${teacher.name}**`, 'stand-in': 'stand-in (dataset labels)' };
const end = R.model.nodrift_mon.checkpoints[10000].at;
const cpName = (c) => (c === 10000 ? `end of stream (${num(R.model.nodrift_mon.checkpoints[c].at)})` : num(c));

L.push('# takeover: results over 20 seeds', '',
  `Generated ${out.generated.slice(0, 10)} by \`node tools/make_results.mjs\` (machine-readable copy with every per-seed number: \`results/results.json\`).`, '',
  '## What was run', '',
  `- Big model: ${teacher.name}. ${teacher.note}`,
  `- Its answers were collected once and are replayed from \`data/teacher.json\`; nothing is called while the demo runs. It gives the dataset's label on ${(meta.teacher.agreesWithDatasetLabels * 100).toFixed(1)}% of the ${num(meta.n - meta.pools.removed.promptExamples)} messages that were not prompt examples.`,
  `- For comparison every run is repeated with the **stand-in** big model used before the real answers existed: the dataset's own labels, on the same messages.`,
  `- Messages: ${num(meta.n)} public banking customer queries (Banking77). Left out of every stream: the ${meta.pools.removed.promptExamples} messages shown to the big model as prompt examples (${meta.pools.removed.promptExamplesWithHeldOutLabel} of them carry a held-out label). Left out of the stream before drift as well: ${meta.pools.removed.notHeldOutByLabelButBigModelAnswersHeldOut} messages whose dataset label is not held out but which the big model answers with a held-out intent, so the small model never sees a held-out intent before the button is pressed. That leaves ${num(meta.pools.beforeDrift)} messages before drift and ${num(meta.pools.heldOut)} held-out ones (dataset label held out; the big model gives ${meta.pools.heldOutByLabelButBigModelAnswersOtherwise} of them an intent that is not held out).`,
  `- No message is repeated, so a run without drift ends at request ${num(end)}; the last column of the tables is that point, not 10,000.`,
  `- Every run is set up exactly as the page's worker sets it up (\`src/run_options.js\`): the run with seed 7, the monitor on and 10% audits is the run the page shows by default, request for request (\`tests/results_match_page.mjs\`). Each run's fingerprint is in \`results/results.json\` (\`perSeed[].digest\`).`,
  `- ${S_RUN} seeds (0 to ${S_RUN - 1}). A seed fixes the order of messages, the audit draws and the training shuffles. **The 15 held-out intents are the same in every run** (the fixed set in \`data/meta.json\`), so the spread below is over orders only, not over which intents are held out.`,
  `- Settings: the page's defaults. Gate target 95% with the safety margin (z = 1), **10% audits**, refit every 100 requests, monitor alarm level 8; apart from the audit rate these are the pilot's primary configuration. The pilot and the first results used 5% audits; 10% was chosen for the demo after results at several rates had been seen (section 7, which puts the 5% figures beside these). Drift, where used, starts at request ${num(DRIFT)} with held-out messages as 30% of traffic.`,
  `- Every cell is mean ± sd over the ${S_RUN} runs, then the 95% interval of the mean in brackets (t, ${S_RUN - 1} degrees of freedom). "Share" and "agreement" at a request count are over the trailing 500 requests. Agreement is always the small model's answer against the big model's recorded answer on the requests the small model served (checked afterwards with answers the live system did not pay for).`, '');

L.push('## 1. Takeover without drift, monitor on', '');
for (const t of ['model', 'stand-in']) {
  L.push(`${names[t]}`, '', '| requests | small model\'s share % | agreement with big model on served % | gate\'s own claim % | truth minus claim, points | big-model calls saved so far | served / wrong in window, all runs |', '|---|---|---|---|---|---|---|');
  for (const c of CHECK) {
    const k = R[t].nodrift_mon.checkpoints[c];
    L.push(`| ${cpName(c)} | ${p1(k.share)} | ${p1(k.agreement)} (${k.agreement.n} runs) | ${p1(k.claimed)} | ${dif(k.truthMinusClaimed)} | ${cnt(k.saved)} | ${num(k.servedInWindowPooled)} / ${num(k.wrongInWindowPooled)} |`);
  }
  L.push('');
}
L.push('Model minus stand-in, paired by seed (same message order):', '');
{
  const P = out.paired.modelMinusStandIn.nodrift_mon;
  L.push('| requests | share, points | agreement, points | calls saved |', '|---|---|---|---|');
  for (const c of CHECK) L.push(`| ${cpName(c)} | ${dif(P[`share_${c}`])} | ${dif(P[`agreement_${c}`])} | ${dif(P[`saved_${c}`], 1, 0)} |`);
  L.push('');
}

L.push('## 2. Whole run without drift, monitor on: calls saved and whether the gate\'s claim is honest', '',
  '| | ' + ['model', 'stand-in'].map((t) => names[t]).join(' | ') + ' | model minus stand-in (paired) |', '|---|---|---|---|');
{
  const P = out.paired.modelMinusStandIn.nodrift_mon, W = (t) => R[t].nodrift_mon.whole, A = (t) => R[t].nodrift_mon.after1000;
  const row = (label, f, d) => L.push(`| ${label} | ${f('model')} | ${f('stand-in')} | ${d || ''} |`);
  row(`big-model calls saved of ${num(end)} (audits count as calls)`, (t) => cnt(W(t).saved), dif(P.whole_saved, 1, 0));
  row('small model\'s share of all requests %', (t) => p1(W(t).share), dif(P.whole_share));
  row('agreement with big model on served %', (t) => p1(W(t).agreement), dif(P.whole_agreement));
  row('gate\'s own claim on served %', (t) => p1(W(t).claimed), dif(P.whole_claimed));
  row('truth minus claim, points', (t) => dif(W(t).truthMinusClaimed));
  row('truth minus claim after the first 1,000 requests, points', (t) => dif(A(t).truthMinusClaimed));
  row('agreement on audited requests % (what the live system sees)', (t) => p1(W(t).auditedAgreement));
  row('served / wrong, all runs pooled', (t) => `${num(W(t).pooled.served)} / ${num(W(t).pooled.wrongServed)} (${(W(t).pooled.agreement * 100).toFixed(2)}%)`);
  row('audits / audited wrong, all runs pooled', (t) => `${num(W(t).pooled.audits)} / ${num(W(t).pooled.auditedWrong)} (${(W(t).pooled.auditedAgreement * 100).toFixed(2)}%)`);
  row('monitor alarms per run (all false: nothing changed)', (t) => cnt(W(t).alarms, 2), dif(P.whole_alarms, 1, 2));
  row('times the gate shut per run (open to shut: a recalibration with no threshold, or an alarm while open; nothing changes in these runs)', (t) => `${cnt(W(t).gateShuts, 2)}; ${num(W(t).pooled.gateShuts)} in all, ${num(W(t).pooled.gateShutsBy2200)} of them by request 2,200, ${num(W(t).pooled.gateShutsByAlarm)} by an alarm; runs with none: ${R[t].nodrift_mon.perSeed.filter((r) => r.whole.gateShuts === 0).length}`, dif(P.whole_gateShuts, 1, 2));
  row('over-cautious stretches per run (gate open, share 20 points or more under the 500 requests before; definition in section 7)', (t) => `${cnt(W(t).overCautious, 2)}; ${num(W(t).pooled.overCautious)} in all, in ${W(t).pooled.runsWithOverCautious} of ${S_RUN} runs; ${num(W(t).pooled.overCautiousRequests)} requests inside them`, dif(P.whole_overCautious, 1, 2));
  L.push('');
}

L.push('## 3. Against the dataset\'s labels (no drift, monitor on)', '',
  'With the stand-in the big model is the dataset label, so the first rows are 100% by construction and nothing can be copied.', '',
  '| | ' + ['model', 'stand-in'].map((t) => names[t]).join(' | ') + ' |', '|---|---|---|');
{
  const W = (t) => R[t].nodrift_mon.whole;
  const row = (label, f) => L.push(`| ${label} | ${f('model')} | ${f('stand-in')} |`);
  row('big model alone: answers matching the dataset label, all requests %', (t) => p1(W(t).accBigAlone));
  row('mixed system (small model where it served, big model elsewhere) %', (t) => p1(W(t).accMixed));
  row('mixed minus big model alone, points (paired within run)', (t) => dif(W(t).mixedMinusBigAlone));
  row('on the requests the small model served: small model matches the dataset label %', (t) => p1(W(t).accSmallOnServed));
  row('on those same requests: the big model would have matched it %', (t) => p1(W(t).accBigOnServed));
  row('small minus big on served, points (paired within run)', (t) => dif(W(t).smallMinusBigOnServed));
  row('served requests where the big model differs from the dataset label, all runs', (t) => num(W(t).pooled.bigWrongServed));
  row('... small model gave the big model\'s answer (copied it)', (t) => (W(t).pooled.bigWrongServed ? `${num(W(t).pooled.copied)} (${(W(t).pooled.copyRate * 100).toFixed(1)}%); per run ${p1(W(t).copyRate)}` : 'none'));
  row('... small model gave the dataset label instead', (t) => (W(t).pooled.bigWrongServed ? `${num(W(t).pooled.smallGaveDatasetLabel)} (${(W(t).pooled.smallGaveDatasetLabel / W(t).pooled.bigWrongServed * 100).toFixed(1)}%)` : 'none'));
  row('... small model gave a third answer', (t) => (W(t).pooled.bigWrongServed ? `${num(W(t).pooled.smallGaveSomethingElse)} (${(W(t).pooled.smallGaveSomethingElse / W(t).pooled.bigWrongServed * 100).toFixed(1)}%)` : 'none'));
  L.push('');
}

L.push(`## 4. Drift at request ${num(DRIFT)}: held-out kinds become 30% of traffic`, '');
for (const t of ['model', 'stand-in']) {
  const on = R[t].drift_mon.drift, off = R[t].drift_nomon.drift, P = out.paired[t];
  L.push(`${names[t]}`, '', '| | monitor on | monitor off |', '|---|---|---|');
  L.push(`| runs in which the monitor fired after drift | ${on.firedAfterDrift} of ${S_RUN} | - |`);
  L.push(`| requests from drift to the alarm | ${cnt(on.reaction)}; median ${on.reactionMedian}, range ${on.reaction.min} to ${on.reaction.max} | - |`);
  L.push(`| false alarms before drift, per run | ${cnt(on.falseAlarmsBefore, 2)} | - |`);
  L.push(`| held-out requests in the first 1,000 after drift, per run | ${cnt(on.newRequests1000)} | ${cnt(off.newRequests1000)} |`);
  L.push(`| ... of which the small model served | ${cnt(on.newServed1000, 1)} | ${cnt(off.newServed1000, 1)} |`);
  L.push(`| wrong answers served on held-out kinds, first 1,000 | ${cnt(on.wrongNew1000, 1)} | ${cnt(off.wrongNew1000, 1)} |`);
  L.push(`| wrong answers served on all kinds, first 1,000 | ${cnt(on.wrongAll1000, 1)} | ${cnt(off.wrongAll1000, 1)} |`);
  L.push(`| small model's share in the 1,000 requests before drift % | ${p1(on.shareBefore)} | ${p1(off.shareBefore)} |`);
  L.push(`| share, first 500 after drift % | ${p1(on.share_0_500)} | ${p1(off.share_0_500)} |`);
  L.push(`| share, requests 500 to 1,000 after drift % | ${p1(on.share_500_1000)} | ${p1(off.share_500_1000)} |`);
  L.push(`| share, requests 1,000 to 2,000 after drift % | ${p1(on.share_1000_2000)} | ${p1(off.share_1000_2000)} |`);
  L.push(`| agreement on served, first 500 after drift % | ${p1(on.agreement_0_500)} (${on.agreement_0_500.n} runs served; ${num(on.pooled.served_0_500)} requests) | ${p1(off.agreement_0_500)} (${num(off.pooled.served_0_500)} requests) |`);
  L.push(`| agreement on served, 500 to 1,000 after drift % | ${p1(on.agreement_500_1000)} (${on.agreement_500_1000.n} runs; ${num(on.pooled.served_500_1000)} requests) | ${p1(off.agreement_500_1000)} (${num(off.pooled.served_500_1000)} requests) |`);
  L.push(`| lowest 200-request share after drift, as % of the share before | ${p1(on.dip, 100, 0)} | ${p1(off.dip, 100, 0)} |`);
  L.push(`| recovery: requests until a 200-request share is back to 80% of the share before drift | ${on.recovered} of ${S_RUN} runs; median ${on.recoveryMedian}, quartiles ${Math.round(on.recoveryQuartiles[0])} to ${Math.round(on.recoveryQuartiles[1])}, max ${on.recovery.max} | ${off.recovered} of ${S_RUN} runs; median ${off.recoveryMedian}, quartiles ${Math.round(off.recoveryQuartiles[0])} to ${Math.round(off.recoveryQuartiles[1])}, max ${off.recovery.max} |`);
  L.push(`| held-out requests in the last 1,000 of the run: served by the small model % | ${p1(on.newLast1000ServedShare)} | ${p1(off.newLast1000ServedShare)} |`);
  L.push(`| ... small model agrees with the big model on them (served or not) % | ${p1(on.newLast1000Agree)} | ${p1(off.newLast1000Agree)} |`);
  L.push(`| big-model calls saved over the whole run | ${cnt(R[t].drift_mon.whole.saved)} | ${cnt(R[t].drift_nomon.whole.saved)} |`, '');
  L.push(`Monitor on minus off, paired by seed: wrong answers on held-out kinds in the first 1,000: ${dif(P.monitorOnMinusOff_wrongNew1000, 1, 1)}; fewer with the monitor in ${P.runsWhereMonitorMeantFewerWrongOnNew} of ${S_RUN} runs, more in ${P.runsWhereMonitorMeantMoreWrongOnNew}. ` +
    `Wrong on all kinds: ${dif(P.monitorOnMinusOff_wrongAll1000, 1, 1)}. Calls saved over the run: ${dif(P.monitorOnMinusOff_savedDrift, 1, 0)}.`, '');
}
{
  const P = out.paired.modelMinusStandIn.drift_mon;
  L.push('Model minus stand-in with the monitor on, paired by seed: ' +
    `reaction ${dif(P.reaction, 1, 0)} requests; wrong on held-out kinds ${dif(P.wrongNew1000, 1, 1)}; wrong on all kinds ${dif(P.wrongAll1000, 1, 1)}; ` +
    `share in the first 500 ${dif(P.share_0_500)} points; recovery ${dif(P.recovery, 1, 0)} requests; false alarms before drift ${dif(P.falseAlarmsBefore, 1, 2)}.`, '');
}

L.push('## 5. What the monitor costs when nothing changes (no drift, on against off, paired by seed)', '',
  '| | ' + ['model', 'stand-in'].map((t) => names[t]).join(' | ') + ' |', '|---|---|---|');
L.push(`| calls saved, monitor on | ${['model', 'stand-in'].map((t) => cnt(R[t].nodrift_mon.whole.saved)).join(' | ')} |`);
L.push(`| calls saved, monitor off | ${['model', 'stand-in'].map((t) => cnt(R[t].nodrift_nomon.whole.saved)).join(' | ')} |`);
L.push(`| on minus off, calls saved | ${['model', 'stand-in'].map((t) => dif(out.paired[t].monitorOnMinusOff_savedNoDrift, 1, 0)).join(' | ')} |`);
L.push(`| on minus off, agreement on served, points | ${['model', 'stand-in'].map((t) => dif(out.paired[t].monitorOnMinusOff_agreementNoDrift)).join(' | ')} |`);
L.push(`| agreement on served, monitor off % | ${['model', 'stand-in'].map((t) => p1(R[t].nodrift_nomon.whole.agreement)).join(' | ')} |`, '');

const typedPath = join(ROOT, 'results', 'typed_messages.json');
if (existsSync(typedPath)) {
  const T = JSON.parse(readFileSync(typedPath, 'utf8'));
  const pc = (x) => (x * 100).toFixed(1) + '%';
  L.push('## 6. Typed messages: the extra nearest-message check (not part of the stream)', '',
    `From \`node tests/typed_messages.mjs\` (${T.seeds} seeds, drift at ${num(T.driftAt)}, the shipped big model; ${T.offTopicSentences} off-topic sentences and ${T.ordinaryMessages} ordinary banking messages the small model never trained on, each embedded on its own as in the browser). ` +
    'Mean over seeds, lowest and highest seed in brackets. The stream never uses this check; every number in sections 1 to 5 is the confidence gate alone.', '',
    '| small model\'s state | off-topic it would answer, confidence gate alone | with the check | ordinary messages it would answer, confidence alone | with the check | ordinary and right, refused by the check | novelty test (Python, stand-in): off-topic alone / with check / refused |',
    '|---|---|---|---|---|---|---|');
  for (const [k, name] of [['3000', 'after 3,000 requests'], ['end', 'at the end of the run']]) {
    const A = T.states[k];
    const r = (o) => `${pc(o.mean)}${o.min !== undefined ? ` (${pc(o.min)} to ${pc(o.max)})` : ''}`;
    L.push(`| ${name} | ${r(A.offTopicAnsweredConfidenceOnly)} | ${r(A.offTopicAnsweredWithCheck)} | ${pc(A.ordinaryAnsweredConfidenceOnly.mean)} | ${pc(A.ordinaryAnsweredWithCheck.mean)} | ${r(A.ordinaryRightRefusedByCheck)} | ${A.noveltyTest.offConf}% / ${A.noveltyTest.offBoth}% / ${A.noveltyTest.refused}% |`);
  }
  const still = T.states.end.stillAnswered;
  L.push('', `Off-topic sentences still answered with the check at the end of a run, in at least one of ${T.seeds} runs: ` + still.map((x) => `"${x.text}" (${x.runs} of ${T.seeds})`).join('; ') + '.', '');
}

{
  // ---- section 7: the Audits switch
  const A10 = R.model.nodrift_mon, A5 = R.model.nodrift_mon_audit5, D10 = R.model.drift_mon, D5 = R.model.drift_mon_audit5, P = out.paired.audit10MinusAudit5;
  const Dn10 = R.model.drift_nomon, Dn5 = R.model.drift_nomon_audit5, PM10 = out.paired.model, PM5 = out.paired.model_audit5;
  const sd7 = out.seeds.indexOf(7);
  const ws = (b) => `${b.better} / ${b.same} / ${b.worse}`;
  L.push('## 7. The Audits switch: 10% (the default) against 5%', '',
    `${names.model}, the same ${S_RUN} seeds and settings; the only change is the audit rate (an audited answer weighs 10 in the gate at 10% and 20 at 5%). The 10% column repeats the figures of sections 1 to 5. Difference: 10% minus 5%, paired by seed, with the 95% interval of the mean.`, '',
    'How the default came about: the design was first tested at 5%, the rate fixed before any results (the pilot\'s). A sweep of rates on these seeds (`results/audit_rate_sweep.md`) then showed that 10% saves as many calls with fewer shuts and far fewer over-cautious stretches, at about half a point lower agreement, and the demo was set to start on 10%: a setting chosen after seeing those results, not a pre-set test that was passed. In the earlier gate investigation (`results/gate_investigation.md`) 10% audits did not meet the rule fixed in advance: shuts fell 45% where 50% was required.', '',
    'Definitions. A full shut is the gate going from open to shut (a recalibration that finds no threshold, or a monitor alarm while it is open); a shut at the very last request is not counted. An over-cautious stretch starts at a block of 100 requests whose share is 20 points or more under the share of the 500 requests before it, with the gate open at the start of the block and no alarm in it; that 500-request share is then held fixed and the stretch runs until a block is back within 10 points of it, or the gate shuts, an alarm fires or the run ends.', '',
    '| | 10% audits (default) | 5% audits | 10% minus 5% (paired) |', '|---|---|---|---|');
  const row = (label, a, b, d) => L.push(`| ${label} | ${b} | ${a} | ${d} |`);       // called with (label, 5%, 10%, difference)
  row('**no drift:** full shuts per run', `${cnt(A5.whole.gateShuts, 2)} (${num(A5.whole.pooled.gateShuts)} in all)`, `${cnt(A10.whole.gateShuts, 2)} (${num(A10.whole.pooled.gateShuts)} in all)`, `${dif(P.nodrift.gateShuts, 1, 2)}; seeds where 10% is better / same / worse: ${ws(P.nodrift.seeds.gateShuts)}`);
  row('... of them by request 2,200, all runs', num(A5.whole.pooled.gateShutsBy2200), num(A10.whole.pooled.gateShutsBy2200), dif(P.nodrift.gateShutsBy2200, 1, 2) + ' per run');
  row('over-cautious stretches per run', `${cnt(A5.whole.overCautious, 2)} (${num(A5.whole.pooled.overCautious)} in all, in ${A5.whole.pooled.runsWithOverCautious} of ${S_RUN} runs)`, `${cnt(A10.whole.overCautious, 2)} (${num(A10.whole.pooled.overCautious)} in all, in ${A10.whole.pooled.runsWithOverCautious} of ${S_RUN} runs)`, `${dif(P.nodrift.overCautious, 1, 2)}; seeds ${ws(P.nodrift.seeds.overCautious)}`);
  row('requests inside over-cautious stretches per run', cnt(A5.whole.overCautiousRequests), cnt(A10.whole.overCautiousRequests), dif(P.nodrift.overCautiousRequests, 1, 0));
  row(`big-model calls saved of ${num(end)} (audits count as calls)`, cnt(A5.whole.saved), cnt(A10.whole.saved), `${dif(P.nodrift.saved, 1, 0)}; seeds ${ws(P.nodrift.seeds.saved)}`);
  row('audits per run', cnt(A5.whole.audits), cnt(A10.whole.audits), dif(P.nodrift.audits, 1, 0));
  row('small model\'s share of all requests %', p1(A5.whole.share), p1(A10.whole.share), dif(P.nodrift.share) + ' points');
  row('share at 3,000 (trailing 500) %', p1(A5.checkpoints[3000].share), p1(A10.checkpoints[3000].share), dif(P.nodrift.share_3000) + ' points');
  row('agreement with big model on served %', `${p1(A5.whole.agreement, 100, 2)}; runs under 95%: ${A5.whole.pooled.runsUnderTarget}`, `${p1(A10.whole.agreement, 100, 2)}; runs under 95%: ${A10.whole.pooled.runsUnderTarget}`, `${dif(P.nodrift.agreement, 100, 2)} points; seeds ${ws(P.nodrift.seeds.agreement)}`);
  row('agreement at 3,000 (trailing 500) %', p1(A5.checkpoints[3000].agreement), p1(A10.checkpoints[3000].agreement), dif(P.nodrift.agreement_3000) + ' points');
  row('gate\'s claim minus the agreement delivered, points', dif(summariseNeg(A5.whole.truthMinusClaimed), 100, 2), dif(summariseNeg(A10.whole.truthMinusClaimed), 100, 2), dif(P.nodrift.claimMinusTruth, 100, 2));
  row('mixed system matching the dataset label, all requests %', p1(A5.whole.accMixed, 100, 2), p1(A10.whole.accMixed, 100, 2), dif(P.nodrift.accMixed, 100, 2) + ' points');
  row('big model alone matching the dataset label %', p1(A5.whole.accBigAlone, 100, 2), p1(A10.whole.accBigAlone, 100, 2), 'same requests');
  row('monitor alarms per run (all false: nothing changed)', cnt(A5.whole.alarms, 2), cnt(A10.whole.alarms, 2), dif(P.nodrift.alarms, 1, 2));
  row(`**drift at ${num(DRIFT)}:** requests from drift to the alarm`, `${cnt(D5.drift.reaction)} (${D5.drift.firedAfterDrift} of ${S_RUN} runs)`, `${cnt(D10.drift.reaction)} (${D10.drift.firedAfterDrift} of ${S_RUN} runs)`, dif(P.drift.reaction, 1, 0));
  row('wrong answers served on held-out kinds, first 1,000', cnt(D5.drift.wrongNew1000, 1), cnt(D10.drift.wrongNew1000, 1), dif(P.drift.wrongNew1000, 1, 1));
  row('wrong answers served on all kinds, first 1,000', cnt(D5.drift.wrongAll1000, 1), cnt(D10.drift.wrongAll1000, 1), dif(P.drift.wrongAll1000, 1, 1));
  row('full shuts per run not caused by an alarm after drift', cnt(D5.whole.gateShutsNotReal, 2), cnt(D10.whole.gateShutsNotReal, 2), dif(P.drift.gateShutsNotReal, 1, 2));
  row('wrong answers served on held-out kinds, first 1,000, monitor off', cnt(Dn5.drift.wrongNew1000, 1), cnt(Dn10.drift.wrongNew1000, 1), '');
  row('... monitor on minus off, paired by seed', `${dif(PM5.monitorOnMinusOff_wrongNew1000, 1, 1)}; fewer with the monitor in ${PM5.runsWhereMonitorMeantFewerWrongOnNew} of ${S_RUN} runs`, `${dif(PM10.monitorOnMinusOff_wrongNew1000, 1, 1)}; fewer with the monitor in ${PM10.runsWhereMonitorMeantFewerWrongOnNew} of ${S_RUN} runs`, '');
  row('big-model calls saved over the whole run', cnt(D5.whole.saved), cnt(D10.whole.saved), dif(P.drift.saved, 1, 0));
  row('agreement with big model on served, whole run %', p1(D5.whole.agreement, 100, 2), p1(D10.whole.agreement, 100, 2), dif(P.drift.agreement, 100, 2) + ' points');
  L.push('');
  if (sd7 >= 0) {
    const a = A5.perSeed[sd7].whole, b = A10.perSeed[sd7].whole, gains = P.nodrift.savedPerSeed, rank = gains.filter((g) => g > gains[sd7]).length + 1;
    const st = (n) => `${n} over-cautious ${n === 1 ? 'stretch' : 'stretches'}`;
    L.push(`The page's default run (seed 7, 10% audits, no drift; fingerprint ${A10.perSeed[sd7].digest}): the gate shuts ${b.gateShuts} times, has ${st(b.overCautious)} and saves ${num(b.saved)} calls at ${(b.agreement * 100).toFixed(2)}% agreement. ` +
      `The same seed with the switch at 5% (fingerprint ${A5.perSeed[sd7].digest}): it shuts ${a.gateShuts} times, has ${st(a.overCautious)} (${num(a.overCautiousRequests)} requests) and saves ${num(a.saved)} calls at ${(a.agreement * 100).toFixed(2)}% agreement. ` +
      `This seed flatters 10%: its gain of ${num(b.saved - a.saved)} calls is number ${rank} of the ${S_RUN} seeds, where the mean is ${dif(P.nodrift.saved, 1, 0)}.`, '');
  }
  L.push('An earlier check of the same two rates with drift at request 3,000 and per-seed detail: `results/audit_rate_check.md`. Rates up to 40%: `results/audit_rate_sweep.md`.', '');
}

L.push('## Where the other numbers are', '',
  '- `results/standin_vs_pilot_parity.txt`: the JS engine against the Python pilot\'s 20 stream orders, in the pilot\'s own setting (dataset labels as the big model, no messages left out, held-out intents drawn per seed). That file is about whether the port is faithful, not about the real big model.',
  '- `METHOD.md`: how the algorithm works, the data, and the known limits.', '');
writeFileSync(join(ROOT, 'results', 'RESULTS.md'), L.join('\n'));
console.error(`wrote ${renderOnly ? '' : 'results/results.json and '}results/RESULTS.md in ${(Date.now() - t0) / 1000 | 0}s`);
