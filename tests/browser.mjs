// Browser check: serves the folder on 127.0.0.1, opens tests/browser.html in headless Chromium (Playwright),
// and reports timings, every host contacted, whether a repeated run is identical, and whether the browser
// run equals the same run in Node.
// Only one browser at a time on this machine: takes /tmp/takeover-browser.lock and waits for memory.
// Run: node tests/browser.mjs        Author: Angad Sankhla
import { spawn, execSync } from 'node:child_process';
import { mkdirSync, rmdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { chromium } from 'playwright';
import { Engine } from '../src/engine.js';
import { demoRunOptions } from '../src/run_options.js';
import { ROOT, loadData } from './lib.mjs';

const LOCK = '/tmp/takeover-browser.lock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePct = () => { try { return Number(/(\d+)%/.exec(execSync('memory_pressure | tail -1').toString())[1]); } catch { return 100; } };
const freePort = () => new Promise((res) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });

let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failed++; };

for (let i = 0; freePct() < 25; i++) { if (i > 30) throw new Error('memory stayed under 25% free for 30 minutes'); console.error('memory under 25% free, waiting a minute'); await sleep(60000); }
for (let i = 0; ; i++) { try { mkdirSync(LOCK); break; } catch { if (i > 120) throw new Error('browser lock held for 20 minutes'); if (i % 6 === 0) console.error('another browser check is running, waiting'); await sleep(10000); } }

let server = null, browser = null, R = null;
const requests = [], consoleErrors = [];
try {
  const port = await freePort();
  server = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
  await sleep(1200);
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  context.on('request', (r) => requests.push({ url: r.url(), type: r.resourceType() }));
  context.on('requestfailed', (r) => consoleErrors.push(`request failed: ${r.url()} (${r.failure() && r.failure().errorText})`));
  const sizes = {};
  context.on('response', (r) => { const len = Number(r.headers()['content-length'] || 0); if (len) sizes[new URL(r.url()).pathname] = len; });
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => consoleErrors.push(String(e)));
  const t0 = Date.now();
  await page.goto(`http://127.0.0.1:${port}/tests/browser.html`);
  await page.waitForFunction(() => window.__result !== null, null, { timeout: 540000 });
  R = await page.evaluate(() => window.__result);
  R.wallS = (Date.now() - t0) / 1000;
  R.userAgent = await page.evaluate(() => navigator.userAgent);
  R.sizes = sizes;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) server.kill();
  try { rmdirSync(LOCK); } catch { /* already gone */ }
}

console.log(R.steps.map((s) => '     ' + s).join('\n'));
check(R.ok, 'the page ran to the end' + (R.ok ? '' : ': ' + R.failure));
if (!R.ok && consoleErrors.length) console.log('     ' + consoleErrors.slice(0, 6).join('\n     '));
if (R.ok) {
  const f1 = (x) => (x === null ? 'n/a' : x.toFixed(1));
  console.log(`\nTimings in ${/HeadlessChrome\/[\d.]+/.exec(R.userAgent) || 'Chromium'} (whole check ${R.wallS.toFixed(0)} s)`);
  console.log(`  data load (init -> ready)        ${R.dataLoadMs.toFixed(0)} ms (inside the worker: ${R.refit.workerLoadMs.toFixed(0)} ms)`);
  console.log(`  requests a second, unlimited     ${R.fast.perSecond.toFixed(0)} (first ${R.fast.requests} requests in ${(R.fast.ms / 1000).toFixed(2)} s)`);
  console.log(`  at 150 a second                  got ${R.steady.got.toFixed(1)}; ${R.steady.ticksPerSecond.toFixed(1)} ticks a second; longest gap ${R.steady.gapMaxMs.toFixed(0)} ms; largest jump ${R.steady.stepMax} requests; ${R.steady.blocksCrossed} refits meanwhile`);
  console.log(`  refit (${R.refit.kernels})            mean ${R.refit.meanMs.toFixed(1)} ms over ${R.refit.count}; longest ${R.refit.maxMs.toFixed(1)} ms; under 1,000 labels ${f1(R.refit.under1000)} ms, 1,000-2,000 ${f1(R.refit.from1000to2000)} ms, over 2,000 ${f1(R.refit.from2000)} ms`);
  console.log(`  model load (embedder)            ${R.modelLoadMs.toFixed(0)} ms (${(R.embedInfo.modelBytes / 1e6).toFixed(1)} MB model + ${(R.embedInfo.wasmBytes / 1e6).toFixed(1)} MB runtime, fetched as ${R.embedInfo.source}, checksum verified: ${R.embedInfo.verified})`);
  console.log(`  first embed after load           ${R.firstEmbedMs.toFixed(1)} ms`);
  console.log(`  later embeds                     mean ${R.parity.embedMeanMs.toFixed(1)} ms, median ${R.parity.embedMedianMs.toFixed(1)} ms, longest ${R.parity.embedMaxMs.toFixed(1)} ms (${R.parity.n} dataset messages)`);

  console.log('\nTyped messages');
  for (const T of [R.typed, R.offTopic]) {
    console.log(`  "${T.text}" -> ${T.route} model, reason ${T.reason}; ${T.top.map(([n, p]) => `${n} ${(p * 100).toFixed(1)}%`).join(', ')}; ` +
      `confidence threshold ${T.threshold === null ? 'none' : T.threshold.toFixed(3)}; nearest similarity ${T.nearestSim === null ? 'n/a' : T.nearestSim.toFixed(3)} against ${T.simThreshold === null ? 'no threshold' : T.simThreshold.toFixed(3)}`);
    for (const [text, intent, sim] of T.neighbours.slice(0, 3)) console.log(`    ${sim.toFixed(3)}  ${intent}: ${text.slice(0, 90)}`);
  }

  console.log('\nChecks');
  check(R.steady.got > 140 && R.steady.got < 160, `the asked speed is kept (150 a second asked, ${R.steady.got.toFixed(1)} got)`);
  check(R.steady.ticksPerSecond <= 21 && R.steady.gapMaxMs < 250, `ticks are batched and none is late by much (longest gap ${R.steady.gapMaxMs.toFixed(0)} ms, ${R.steady.ticksPerSecond.toFixed(1)} a second)`);
  check(R.steady.stepMax <= 25, `no jump in the stream while refits run (largest step between ticks ${R.steady.stepMax} requests; 7 to 8 is even)`);
  check(R.drift.reaction !== null, `the monitor reacted to drift (${R.drift.reaction} requests after it was pressed at ${R.drift.at}; ${JSON.stringify(R.drift.alarmInfo)})`);
  check(R.refit.tickRefit && R.refit.tickRefit.labels > 0 && R.refit.tickRefit.ms > 0, `ticks carry the latest refit: ${JSON.stringify(R.refit.tickRefit)}`);
  // python's http.server drops a connection now and then when this machine is busy; the embedder fetches again
  const dropped = consoleErrors.filter((x) => /ERR_CONNECTION_RESET|ERR_EMPTY_RESPONSE|ERR_CONNECTION_REFUSED/.test(x));
  const other = consoleErrors.filter((x) => !dropped.includes(x));
  if (dropped.length) console.log(`     note: ${dropped.filter((x) => /^request failed/.test(x)).length} request(s) were dropped by the test server and fetched again: ${dropped.filter((x) => /^request failed/.test(x)).map((x) => x.replace(/^request failed: http:\/\/[^/]+/, '')).join(', ')}`);
  check(R.errors.length === 0 && other.length === 0, `no error messages, no console errors${other.length ? ': ' + other.slice(0, 3).join(' | ') : ''}${R.errors.length ? ': ' + R.errors.slice(0, 3).join(' | ') : ''}`);
  check(R.parity.cosMin >= 0.98 && R.parity.cosMean >= 0.99, `embeddings close to the pilot's: cosine min ${R.parity.cosMin.toFixed(4)}, mean ${R.parity.cosMean.toFixed(4)} (${R.parity.below099} of ${R.parity.n} under 0.99)`);
  check(R.parity.sameTop / R.parity.n >= 0.95, `same small-model answer from the browser's embedding and the pilot's: ${R.parity.sameTop} of ${R.parity.n}; same route ${R.parity.sameRoute} of ${R.parity.n}; largest confidence difference ${R.parity.maxConfDiff.toFixed(3)}`);
  check(R.typed.top[0][0] === 'lost_or_stolen_card', `the typed banking message is read as lost_or_stolen_card (got ${R.typed.top[0][0]})`);
  check(R.offTopic.route === 'big', `the off-topic message goes to the big model (reason: ${R.offTopic.reason})`);

  // the same seed twice in the browser
  const rp = R.repeat;
  check(rp.digest1 === rp.digest2 && rp.at1 === rp.upTo && rp.at2 === rp.upTo, `same seed and drift point twice in the browser, at different speeds, with pauses and typed messages: all ${rp.upTo} requests identical (fingerprints ${rp.digest1} and ${rp.digest2})`);
  check(rp.samePoints && rp.sameEvents && rp.sameRequests.ok && rp.sameRequests.compared > 100, `   ... and so are all ${rp.points} chart points, ${rp.events} timeline events with their numbers, and the ${rp.sameRequests.compared} requests both runs sent to the page`);

  // the same run in Node
  const { data, meta } = loadData();
  const e = new Engine(data, demoRunOptions({ seed: R.seed, monitor: true, nStream: meta.nStream, driftAt: R.drift.at }));
  e.run(R.end.seen);
  check(e.digest(rp.upTo) === rp.digest1, `the same run in Node has the same fingerprint (${e.digest(rp.upTo)})`);
  const s = e.statsAt(R.end.seen);
  const same = JSON.stringify(s.totals) === JSON.stringify(R.end.totals) && JSON.stringify(s.gate) === JSON.stringify(R.end.gate) && JSON.stringify(s.window) === JSON.stringify(R.end.window);
  const pts = R.points.every(([n, share, agreement, claimed, bigCalls]) => { const p = e.pointAt(n); return p.share === share && p.agreement === agreement && p.claimed === claimed && p.bigCalls === bigCalls; });
  const evs = JSON.stringify(R.events.map(([n, k]) => `${n}:${k}`).sort()) === JSON.stringify(e.events.filter((x) => x.n <= R.end.seen).map((x) => `${x.n}:${x.kind}`).sort());
  check(same && pts && evs, `   ... and the same totals, gate, ${R.points.length} points and ${R.events.length} timeline events (seed ${R.seed}, drift at ${R.drift.at}, ${R.end.seen} requests)`);
  const c = e.classify(Float32Array.from(R.embedOfTyped), R.end.seen);
  check(c.route === R.typed.route && c.conf === R.typed.conf && c.reason === R.typed.reason && c.nearestSim === R.typed.nearestSim && c.simThreshold === R.typed.simThreshold,
    '   ... and the typed message gets the same route, reason, confidence and similarity numbers from the same embedding');

  // after the run has finished
  const ad = R.afterDone;
  e.run();
  const cEnd = e.classify(Float32Array.from(R.embedOfTyped), e.t);
  check(ad.seen === e.t && ad.seenAtAnswer === e.t && ad.labels === e.serve.n && ad.labels > 1000 && ad.conf > 0.5 && ad.neighbours.length === 5 && ad.top[0][0] === 'lost_or_stolen_card',
    `after done (${ad.seen} requests) a typed message is read with the finished run's model: ${ad.top[0][0]} ${(ad.conf * 100).toFixed(1)}%, ${ad.labels} answers learned, gate ${ad.gateOpen ? 'open' : 'shut'}, route ${ad.route} (${ad.reason})`);
  check(cEnd.conf === ad.conf && cEnd.route === ad.route && cEnd.reason === ad.reason && JSON.stringify(e.summary(e.t)) === JSON.stringify(ad.summary),
    '   ... with the same numbers as the finished run in Node, and the same done summary');

  // network
  const hosts = [...new Set(requests.map((r) => { const u = new URL(r.url); return u.protocol === 'http:' || u.protocol === 'https:' ? u.host : u.protocol; }))];
  const ours = hosts.filter((h) => /^127\.0\.0\.1:\d+$/.test(h));
  console.log(`\nNetwork: ${requests.length} requests; hosts contacted: ${hosts.join(', ')}`);
  check(hosts.length === 1 && ours.length === 1, 'every request went to our own server (no CDN, no huggingface.co, no blob: or data: fetches)');
  const paths = [...new Set(requests.map((r) => new URL(r.url).pathname))].sort();
  console.log('  files fetched: ' + paths.map((p) => `${p}${R.sizes[p] ? ` (${(R.sizes[p] / 1e6).toFixed(2)} MB)` : ''}`).join(', '));
  const big = Object.entries(R.sizes).filter(([, v]) => v > 10e6);
  check(big.length === 0, `no single file over 10 MB was fetched${big.length ? ': ' + big.map(([k, v]) => `${k} ${(v / 1e6).toFixed(1)} MB`).join(', ') : ''}`);
  check(R.workersCreated.length === 1 && /worker\.js/.test(R.workersCreated[0]) && R.blobUrls === 0, `one Worker (src/worker.js) and no blob: URLs created (workers: ${R.workersCreated.length}, blob URLs: ${R.blobUrls})`);
  check(R.crossOriginIsolated === false, `works without cross-origin isolation (crossOriginIsolated = ${R.crossOriginIsolated}; the plain http.server sends no COOP/COEP headers)`);
}
console.log(failed ? `\nbrowser check: ${failed} check(s) FAILED` : '\nbrowser check: passed');
process.exit(failed ? 1 : 0);
