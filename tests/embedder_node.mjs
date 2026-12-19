// Embedder parity in Node (the same src/embedder.js and vendored files the page uses; tests/browser.mjs
// repeats the embedding part in a real browser).
//   1. token ids for all 13,083 messages against the pilot's python tokenizer
//   2. embeddings for 200 sample messages against the pilot's float32 embeddings (cosine)
//   3. the small model (after 3,000 requests of a demo run) gives the same answer from either embedding
// Run: node tests/embedder_node.mjs        Author: Angad Sankhla
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { embed, tokenIds, preload, info } from '../src/embedder.js';
import { Engine } from '../src/engine.js';
import { loadFixture, loadData, ROOT } from './lib.mjs';

const texts = JSON.parse(readFileSync(join(ROOT, 'data', 'texts.json'), 'utf8'));
const { man, arr } = loadFixture('embed_parity');
let failed = 0;
const t0 = performance.now();
await preload();
console.log(`model loaded in ${(performance.now() - t0).toFixed(0)} ms (${info.source}, checksum verified: ${info.verified}); inputs ${info.inputs.join(', ')}`);

let o = 0, bad = 0, firstBad = -1;
for (let i = 0; i < texts.length; i++) {
  const ids = await tokenIds(texts[i]);
  const len = arr.tokLens[i];
  let same = ids.length === len;
  for (let j = 0; same && j < len; j++) same = ids[j] === arr.tokIds[o + j];
  if (!same) { bad++; if (firstBad < 0) firstBad = i; }
  o += len;
}
console.log(`token ids: ${texts.length - bad} of ${texts.length} messages identical to the pilot's tokenizer (python tokenizers ${man.tokenizers_version})` +
  (bad ? `; first difference at row ${firstBad}: ${JSON.stringify(texts[firstBad])}` : ''));
if (bad) failed++;

const long = 'my card ' + 'was declined at the shop and I do not know why '.repeat(40);
const lid = await tokenIds(long);
console.log(`a 1,900-character message gives ${lid.length} token ids, last one ${lid[lid.length - 1]} ([SEP] is 102)`);
if (lid.length !== 128 || lid[127] !== 102) failed++;

const { data } = loadData({ teacher: 'stand-in' });   // the pilot's setting: dataset labels as the big model
const engine = new Engine(data, { seed: 1 });
engine.run(3000);
let min = 1, sum = 0, tEmb = 0, sameTop = 0, sameRoute = 0, maxConfDiff = 0, rightA = 0, rightB = 0, learned = 0;
const below = [];
for (let i = 0; i < arr.rows.length; i++) {
  const row = arr.rows[i];
  const a = performance.now();
  const v = await embed(texts[row]);
  tEmb += performance.now() - a;
  const ref = arr.emb.subarray(i * 384, (i + 1) * 384);
  let dot = 0, n = 0;
  for (let d = 0; d < 384; d++) { dot += v[d] * ref[d]; n += v[d] * v[d]; }
  if (Math.abs(n - 1) > 1e-5) failed++;
  min = Math.min(min, dot); sum += dot;
  if (dot < 0.99) below.push(dot);
  const ca = engine.classify(v), cb = engine.classify(ref);
  const ta = ca.top[0].intent, tb = cb.top[0].intent;
  if (ta === tb) sameTop++;
  if (ca.route === cb.route) sameRoute++;
  maxConfDiff = Math.max(maxConfDiff, Math.abs(ca.conf - cb.conf));
  if (!engine.isHeld[data.gold[row]]) { learned++; if (ta === data.gold[row]) rightA++; if (tb === data.gold[row]) rightB++; }
}
const N = arr.rows.length;
console.log(`embeddings: cosine to the pilot's, ${N} messages: min ${min.toFixed(6)}, mean ${(sum / N).toFixed(6)}, ${below.length} below 0.99; ${(tEmb / N).toFixed(1)} ms each`);
console.log(`small model after 3,000 requests (seed 1): same top answer from our embedding and the pilot's for ${sameTop} of ${N} messages (${(sameTop / N * 100).toFixed(1)}%); ` +
  `same route for ${sameRoute} of ${N}; largest confidence difference ${maxConfDiff.toFixed(3)}`);
console.log(`  of the ${learned} sample messages whose intent is in the stream: right against the dataset label from our embedding ${rightA}, from the pilot's ${rightB}`);
if (min < 0.98 || sum / N < 0.99) failed++;
if (sameTop / N < 0.95) failed++;
console.log(failed ? 'embedder parity (Node): FAILED' : 'embedder parity (Node): passed (cosine min >= 0.98, mean >= 0.99, same answer >= 95%)');
process.exit(failed ? 1 : 0);
