// Is the run the page shows by default one of the measured runs in results/results.json? And the run with
// its Audits switch at 5%?
//
// It fails if they ever differ: if the worker and tools/make_results.mjs stop setting the engine up the
// same way (both must go through src/run_options.js), if the page's default seed or monitor setting
// changes, or if the engine, the data or the results file changes without the other.
//
//   1. the page's default: seed and monitor, read from its source (src/ui/backend.js, src/ui/main.js)
//   2. the worker's own logic (createTakeover in src/worker.js, the code the page's Worker runs) is sent
//      the Start message the page sends, and runs to the end with nothing else pressed
//   3. that run is compared with the run stored for the same seed in results/results.json (shipped big
//      model, no traffic change, monitor on, 10% audits): the fingerprint of every request, and every
//      number the results keep for a run
//   4. the same with the page's Audits switch at 5%, against the results' 5% run for that seed. That is
//      the run the page showed before the rate could be chosen (fingerprint f19f7096, 6,886 calls saved
//      for seed 7), which the documents describe where they explain the gate's weakness
//
// Run: node tests/results_match_page.mjs        Author: Angad Sankhla
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTakeover } from '../src/worker.js';
import { Engine } from '../src/engine.js';
import { demoRunOptions } from '../src/run_options.js';
import { metrics } from './sim_worker.mjs';
import { ROOT, loadData } from './lib.mjs';

let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failed++; };
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8');

// 1. what the page sends when Start is pressed and nothing has been changed
const seedLine = /export const SEED = Number\.parseInt\(params\.get\('seed'\) \|\| '', 10\) \|\| (\d+);/.exec(read('src', 'ui', 'backend.js'));
check(!!seedLine, 'src/ui/backend.js sets the default seed the way this test reads it');
const pageSeed = seedLine ? Number(seedLine[1]) : NaN;
const uiMain = read('src', 'ui', 'main.js');
const monitorOn = /\n {2}monitorOn: true,/.test(uiMain);
check(monitorOn, 'the page starts with the monitor on');
check(/post\(\{ type: 'start', seed: SEED, speed: state\.speed, monitor: state\.monitorOn, audit: state\.auditRate \}\)/.test(uiMain), 'the page\'s Start message carries that seed, the monitor setting and the audit rate, and nothing else that reaches the engine');
check(/\n {2}auditRate: 0\.1,/.test(uiMain), 'the page starts with the audit rate at 10%');

// both sides must build their engine options in the one shared place
check(/new Engine\(data, demoRunOptions\(/.test(read('src', 'worker.js')), 'src/worker.js builds its engine options with demoRunOptions (src/run_options.js)');
check(/opts: demoRunOptions\(/.test(read('tools', 'make_results.mjs')), 'tools/make_results.mjs builds its engine options with demoRunOptions (src/run_options.js)');

// 2. the worker's run for a Start message, to the end
async function workerRun(start) {
  const msgs = [];
  let finish = null;
  const finished = new Promise((res) => { finish = res; });
  const takeover = createTakeover({
    post: (x) => { msgs.push(x); if (x.type === 'done' || (x.type === 'error' && x.id === undefined)) finish(); },
    loadFile: async (name, kind) => {
      const b = readFileSync(join(ROOT, 'data', name));
      return kind === 'json' ? JSON.parse(b.toString('utf8')) : b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    },
  });
  await takeover.handle({ type: 'init' });
  const ready = msgs.find((x) => x.type === 'ready');
  await takeover.handle(start);
  await finished;
  const err = msgs.find((x) => x.type === 'error');
  const run = err ? null : JSON.parse(JSON.stringify(metrics(takeover.run.engine, null)));   // as the results file stores a run (NaN -> null and so on)
  return { ready, err, run, done: msgs.find((x) => x.type === 'done') };
}
const { ready, err, run: page, done } = await workerRun({ type: 'start', seed: pageSeed, speed: 1e6, monitor: monitorOn });   // no audit rate: the default, 10%
check(ready.meta.audit === 0.1, `the worker's default audit rate is 10% (it says ${ready.meta.audit})`);
check(!err, 'the worker ran its default run to the end' + (err ? ': ' + err.message : ''));

// 3. the same seed in the results
const results = JSON.parse(read('results', 'results.json'));
const at = results.seeds.indexOf(pageSeed);
check(at >= 0, `seed ${pageSeed}, the page's default, is one of the ${results.seeds.length} measured seeds`);
check(results.engine.requestsAskedFor === ready.meta.nStream, `the results asked the engine for the page's stream length (${ready.meta.nStream} requests; results: ${results.engine.requestsAskedFor})`);
const stored = at >= 0 ? results.results.model.nodrift_mon.perSeed[at] : null;
if (stored) {
  check(stored.digest === page.digest, `every request is the same: fingerprint ${page.digest} on the page, ${stored.digest} in the results`);
  const w = page.whole, s = stored.whole;
  check(s.requests === w.requests && s.saved === w.saved && s.bigCalls === w.bigCalls && s.served === w.served && s.wrongServed === w.wrongServed && s.audits === w.audits && s.alarms === w.alarms,
    `same totals: ${w.requests} requests, ${w.bigCalls} big-model calls, ${w.saved} saved, ${w.served} served, ${w.wrongServed} differing, ${w.audits} audits, ${w.alarms} alarms` +
    (s.saved === w.saved ? '' : ` (results: ${s.requests}, ${s.bigCalls}, ${s.saved}, ${s.served}, ${s.wrongServed}, ${s.audits}, ${s.alarms})`));
  check(JSON.stringify(stored) === JSON.stringify(page), 'every number the results keep for this run (checkpoints, whole run, after 1,000) equals the page\'s run');
  check(done && done.summary.saved === s.saved && done.summary.seen === s.requests, `the worker's own closing message says the same (${done && done.summary.saved} calls saved of ${done && done.summary.seen})`);
}

// 4. the page's other setting: the Audits switch at 5%, same seed
{
  const five = await workerRun({ type: 'start', seed: pageSeed, speed: 1e6, monitor: monitorOn, audit: 0.05 });
  const stored5 = at >= 0 && results.results.model.nodrift_mon_audit5 ? results.results.model.nodrift_mon_audit5.perSeed[at] : null;
  check(!five.err && !!stored5, 'the worker ran the same seed with 5% audits, and the results hold that run');
  if (!five.err && stored5) {
    check(stored5.digest === five.run.digest && JSON.stringify(stored5) === JSON.stringify(five.run),
      `with the Audits switch at 5% the page's run is the results' 5% run for seed ${pageSeed} (fingerprint ${five.run.digest}; ${five.run.whole.saved} calls saved, ${five.run.whole.audits} audits)` +
      (stored5.digest === five.run.digest ? '' : `; results: ${stored5.digest}`));
    check(five.run.digest !== page.digest, 'and that is a different run from the 10% one');
    if (pageSeed === 7) check(five.run.digest === 'f19f7096' && five.run.whole.saved === 6886, `seed 7 at 5% is still the run the page showed before the audit rate could be chosen (f19f7096, 6,886 calls saved; now ${five.run.digest}, ${five.run.whole.saved})`);
  }
}

// a plain engine with the shared options is that run too (what make_results does for this seed)
const { data, meta } = loadData();
const plain = new Engine(data, demoRunOptions({ seed: pageSeed, monitor: true, nStream: meta.nStream }));
plain.run();
check(plain.digest(plain.t) === page.digest, `a plain engine set up with demoRunOptions gives the same run (${plain.digest(plain.t)})`);
// and the trap this test exists for: asking for the engine's default 10,000 requests is a different run
const other = new Engine(data, { seed: pageSeed, monitor: true, audit: 0.1 });
other.run();
check(other.digest(other.t) !== page.digest, `asking for the engine's default number of requests instead gives a different run (${other.digest(other.t)}), so the shared options matter`);

console.log(failed ? `\nresults match page: ${failed} check(s) FAILED` : '\nresults match page: passed');
process.exit(failed ? 1 : 0);
