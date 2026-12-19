// Statistical parity: 20 seeds of the JS engine against the pilot's 20 stream orders
// (tests/fixtures/pilot_reference.json, taken from the pilot's saved runs by tools/export_parity.py).
// Run in the pilot's setting: the dataset's labels as the big model, no messages left out, 10,000 requests.
// The JS random number generator is not numpy's, so the two sets of 20 are independent samples:
// every line shows mean ± sd for both, the 95% interval of each mean, and the 95% interval of the
// difference (Welch). "ok" = the difference interval contains zero.
//   A. no drift, all 77 intents from the start            vs pilot main_lcb_a05_mon
//   B. drift at 5,000, monitor on and off (paired by seed) vs pilot drift_lcb_a05_mon / drift_lcb_a05_nomon
//      In B each seed draws its own 15 held-out intents, as each pilot order did. (The demo itself keeps one
//      fixed held-out set; results/RESULTS.md has the numbers for that.)
//
// Run: node tests/statistical.mjs [--seeds 20] [--jobs 3]      Author: Angad Sankhla
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, mean, sd, clean, runPool, tq, median } from './lib.mjs';
import { PILOT_REQUESTS } from '../src/run_options.js';

const arg = (name, def) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : def; };
const S = Number(arg('--seeds', 20)), JOBS = Number(arg('--jobs', 3));
const ref = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'pilot_reference.json'), 'utf8'));
const CHECK = ref.checkpoints, DRIFT = ref.driftAt;
const seeds = Array.from({ length: S }, (_, i) => i);

const tasks = [];
// The pilot's setting on purpose, not the page's (src/run_options.js demoRunOptions): 10,000 requests, stated here
// rather than left to the engine's default.
const T = PILOT_REQUESTS;
for (const seed of seeds) tasks.push({ teacher: 'stand-in', opts: { seed, T, stream: 'main', monitor: true } });
for (const seed of seeds) tasks.push({ teacher: 'stand-in', opts: { seed, T, heldOut: 'random', driftAt: DRIFT, monitor: true } });
for (const seed of seeds) tasks.push({ teacher: 'stand-in', opts: { seed, T, heldOut: 'random', driftAt: DRIFT, monitor: false } });
const t0 = Date.now();
const res = await runPool(tasks, JOBS, (d, n) => { if (d % 10 === 0) console.error(`${d}/${n} runs, ${(Date.now() - t0) / 1000 | 0}s`); });
const A = res.slice(0, S), Bon = res.slice(S, 2 * S), Boff = res.slice(2 * S, 3 * S);

const rows = [];
let flagged = 0, severe = 0, compared = 0;
function line(label, js, py, { pct = true, nd = 1 } = {}) {
  const a = clean(js), b = clean(py);
  const k = pct ? 100 : 1;
  const fmt = (x) => (x * k).toFixed(nd);
  const ma = mean(a), mb = mean(b), sa = sd(a), sb = sd(b);
  const ha = tq(a.length - 1) * sa / Math.sqrt(a.length), hb = tq(b.length - 1) * sb / Math.sqrt(b.length);
  const va = sa * sa / a.length, vb = sb * sb / b.length;
  const se = Math.sqrt(va + vb);
  const df = se > 0 ? (va + vb) ** 2 / ((va * va) / (a.length - 1) + (vb * vb) / (b.length - 1)) : a.length - 1;
  const h = tq(df) * se, d = ma - mb;
  const inside = Math.abs(d) <= h || (se === 0 && d === 0);
  const z = se > 0 ? Math.abs(d) / se : (d === 0 ? 0 : Infinity);
  compared++;
  if (!inside) flagged++;
  if (z > 3.5) severe++;
  rows.push(`  ${label.padEnd(44)} JS ${fmt(ma)} ± ${fmt(sa)} [${fmt(ma - ha)}, ${fmt(ma + ha)}] (n=${a.length})   ` +
    `pilot ${fmt(mb)} ± ${fmt(sb)} [${fmt(mb - hb)}, ${fmt(mb + hb)}] (n=${b.length})   ` +
    `difference ${d * k >= 0 ? '+' : ''}${fmt(d)} [${fmt(d - h)}, ${fmt(d + h)}]  ${inside ? 'ok' : (z > 3.5 ? 'OUTSIDE (far)' : 'outside')}`);
}
const col = (list, f) => list.map(f);
const range = (x) => { const a = clean(x); return `${Math.min(...a)}-${Math.max(...a)}`; };

{
  const P = ref.configs.main_lcb_a05_mon.checkpoints;
  rows.push('', `A. No drift, all intents from the start: JS stream 'main' vs pilot main_lcb_a05_mon (trailing 500 requests)`);
  for (const c of CHECK) {
    line(`share at ${c}`, col(A, (r) => r.checkpoints[c].share), P[c].share);
    if (c > 500) line(`agreement on served at ${c}`, col(A, (r) => r.checkpoints[c].agreement), P[c].agreement);
    if (c > 500) line(`gate's own estimate at ${c}`, col(A, (r) => r.checkpoints[c].claimed), P[c].claimed);
  }
  line('big-model calls saved over 10,000', col(A, (r) => r.checkpoints[10000].saved), P[10000].bigCalls.map((x) => 10000 - x), { pct: false, nd: 0 });
}
{
  const Pm = ref.configs.drift_lcb_a05_mon, Pn = ref.configs.drift_lcb_a05_nomon;
  rows.push('', 'B. Drift at 5,000, 15 held-out intents drawn per seed (as the pilot): JS vs pilot drift_lcb_a05_mon / _nomon');
  for (const c of CHECK) {
    line(`share at ${c}`, col(Bon, (r) => r.checkpoints[c].share), Pm.checkpoints[c].share);
    if (c > 500) line(`agreement on served at ${c}`, col(Bon, (r) => r.checkpoints[c].agreement), Pm.checkpoints[c].agreement);
  }
  line('requests from drift to the alarm', col(Bon, (r) => r.drift.reaction), Pm.reaction, { pct: false, nd: 0 });
  rows.push(`  ${'runs where the monitor fired after drift'.padEnd(44)} JS ${clean(col(Bon, (r) => r.drift.reaction)).length}/${S}   pilot ${clean(Pm.reaction).length}/${Pm.reaction.length}`);
  rows.push(`  ${'reaction median (min-max)'.padEnd(44)} JS ${median(col(Bon, (r) => r.drift.reaction))} (${range(col(Bon, (r) => r.drift.reaction))})   pilot ${median(Pm.reaction)} (${range(Pm.reaction)})`);
  line('false alarms before drift, per run', col(Bon, (r) => r.drift.falseAlarmsBefore), Pm.falseAlarmsBeforeDrift, { pct: false, nd: 2 });
  line('wrong on new kinds, first 1,000, monitor on', col(Bon, (r) => r.drift.wrongNew1000), Pm.wrongNewFirst1000, { pct: false });
  line('wrong on all kinds, first 1,000, monitor on', col(Bon, (r) => r.drift.wrongAll1000), Pm.wrongAllFirst1000, { pct: false });
  line('share 5,000-5,500, monitor on', col(Bon, (r) => r.drift.share_0_500), Pm.share_5000_5500);
  line('agreement 5,500-6,000, monitor on', col(Bon, (r) => r.drift.agreement_500_1000), Pm.agreement_5500_6000);
  line('wrong on new kinds, first 1,000, no monitor', col(Boff, (r) => r.drift.wrongNew1000), Pn.wrongNewFirst1000, { pct: false });
  line('wrong on all kinds, first 1,000, no monitor', col(Boff, (r) => r.drift.wrongAll1000), Pn.wrongAllFirst1000, { pct: false });
  line('monitor on minus off, wrong on new (paired)', Bon.map((r, i) => r.drift.wrongNew1000 - Boff[i].drift.wrongNew1000),
    Pm.wrongNewFirst1000.map((x, i) => x - Pn.wrongNewFirst1000[i]), { pct: false });
  const fewer = Bon.filter((r, i) => r.drift.wrongNew1000 < Boff[i].drift.wrongNew1000).length;
  rows.push(`  ${'runs where the monitor meant fewer wrong'.padEnd(44)} JS ${fewer}/${S}   pilot ${Pm.wrongNewFirst1000.filter((x, i) => x < Pn.wrongNewFirst1000[i]).length}/${Pm.wrongNewFirst1000.length}`);
}

console.log(`Statistical parity, ${S} JS seeds vs the pilot's ${ref.seeds.length} stream orders, dataset labels as the big model.`);
console.log('mean ± sd [95% interval of the mean]; percentages unless a count.');
console.log(rows.join('\n'));
const expected = (0.05 * compared).toFixed(1);
console.log(`\nVerdict: ${compared} comparisons, ${flagged} with a difference interval that excludes zero ` +
  `(about ${expected} expected by chance at 95%), ${severe} further than 3.5 standard errors.`);
const ok = severe === 0 && flagged <= Math.max(3, Math.ceil(0.15 * compared));
console.log(ok ? 'statistical parity: passed' : 'statistical parity: FAILED');
console.error(`total ${(Date.now() - t0) / 1000 | 0}s`);
process.exit(ok ? 0 : 1);
