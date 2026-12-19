// THE SWITCH between the real simulation and the stand-in lives in this file and nowhere else.
//
//   page.html            -> src/worker.js (real engine) and embed() from src/embedder.js
//   page.html?fake=1     -> src/dev/fakeWorker.js and a made-up embedding for typed messages
//
// Everything else in src/ui/ talks to whatever this module hands back, through PROTOCOL.md.

const params = new URLSearchParams(location.search);

export const FAKE = params.has('fake') && params.get('fake') !== '0';
export const SEED = Number.parseInt(params.get('seed') || '', 10) || 7;

export function createWorker() {
  let url;
  if (FAKE) {
    url = new URL('../dev/fakeWorker.js', import.meta.url);
    if (params.has('fakeError')) url.searchParams.set('error', '1');   // lets the error display be checked
    if (params.has('fakeTeacher')) url.searchParams.set('teacher', 'model');   // lets the "real big model" wording be checked
    if (params.has('fakeLegacy')) url.searchParams.set('legacy', '1');         // an older worker: no reason fields on typed messages
  } else {
    url = new URL('../worker.js', import.meta.url);
  }
  return new Worker(url, { type: 'module' });
}

let embedderLoading = null;

// Turns typed text into the 384 numbers the small model reads. Slow the first time (model download).
export async function embedText(text) {
  if (FAKE) return fakeEmbed(text);
  if (!embedderLoading) {
    embedderLoading = import('../embedder.js').catch((err) => {
      embedderLoading = null;          // allow another try after a failed load
      console.warn('src/embedder.js did not load:', err);
      throw new Error('the language model for typed text could not be loaded');
    });
  }
  const { embed } = await embedderLoading;
  const vector = await embed(text);
  if (!(vector instanceof Float32Array) || vector.length !== 384) {
    throw new Error('the language model returned an unexpected result for this text');
  }
  return vector;
}

let fakeWarm = false;
async function fakeEmbed(text) {
  // pretend the language model takes a moment the first time, so the loading state can be seen
  await new Promise((r) => setTimeout(r, fakeWarm ? 60 : 1400));
  fakeWarm = true;
  const v = new Float32Array(384);
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  let norm = 0;
  for (let i = 0; i < 384; i++) {
    h = Math.imul(h ^ (h >>> 13), 1274126177) + i;
    v[i] = ((h >>> 0) / 4294967296) - 0.5;
    norm += v[i] * v[i];
  }
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < 384; i++) v[i] /= norm;
  return v;
}
