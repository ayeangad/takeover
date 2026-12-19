// Shared helpers for the Node tests. Author: Angad Sankhla
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { makeData } from '../src/engine.js';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Load data/ as the engine wants it.
 *   teacher 'shipped'   (default) the big model's answers in data/teacher.json, its prompt examples excluded
 *           'stand-in'  the dataset's labels as the big model, nothing excluded: the pilot's setting, used by the
 *                       parity tests whatever data/teacher.json holds
 *           'stand-in-same-pools'  the dataset's labels as the big model, but the same messages left out as with
 *                       the shipped big model (its prompt examples, and the rows it gives a held-out intent)
 */
export function loadData({ teacher: which = 'shipped' } = {}) {
  const dir = join(ROOT, 'data');
  const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'));
  const teacher = JSON.parse(readFileSync(join(dir, meta.files.teacher), 'utf8'));
  const texts = JSON.parse(readFileSync(join(dir, meta.files.texts), 'utf8'));
  const emb = readFileSync(join(dir, meta.files.emb));
  const goldBuf = readFileSync(join(dir, meta.files.gold));
  const gold = new Uint8Array(goldBuf.buffer, goldBuf.byteOffset, goldBuf.length);
  let answers = teacher.answers, exclude = teacher.promptExampleIds || [];
  if (which === 'stand-in') { answers = gold; exclude = []; }
  if (which === 'stand-in-same-pools') {
    const held = new Set(meta.heldOut);
    exclude = [...exclude];
    for (let i = 0; i < gold.length; i++) if (!held.has(gold[i]) && held.has(teacher.answers[i])) exclude.push(i);
    answers = gold;
  }
  const data = makeData({
    embI8: new Int8Array(emb.buffer, emb.byteOffset, emb.length), embScale: meta.embScale,
    gold, teacher: answers, heldOut: meta.heldOut, exclude, texts,
  });
  return { data, meta, teacher };
}

const TYPES = { int32: Int32Array, uint8: Uint8Array, float64: Float64Array, float32: Float32Array, int16: Int16Array };

/** Read a fixture written by tools/export_parity.py: manifest .json + arrays in .bin */
export function loadFixture(base) {
  const man = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', base + '.json'), 'utf8'));
  const buf = readFileSync(join(ROOT, 'tests', 'fixtures', base + '.bin'));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
  const arr = {};
  for (const [name, a] of Object.entries(man.arrays)) arr[name] = new TYPES[a.dtype](ab, a.offset, a.length);
  return { man, arr };
}

export const mean = (x) => x.reduce((a, b) => a + b, 0) / x.length;
export const sd = (x) => { const m = mean(x); return x.length > 1 ? Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / (x.length - 1)) : 0; };
export const clean = (x) => x.filter((v) => v !== null && v !== undefined && !Number.isNaN(v));

/** Run tasks ({teacher, opts}) on a few worker threads; resolves to their metrics in task order. */
export async function runPool(tasks, jobs = 3, onDone = null) {
  const { Worker } = await import('node:worker_threads');
  const results = new Array(tasks.length);
  let next = 0, finished = 0;
  await new Promise((resolve, reject) => {
    const workers = [];
    const give = (w) => {
      if (next >= tasks.length) { w.terminate(); return; }
      const id = next++;
      w.postMessage({ id, ...tasks[id] });
    };
    for (let j = 0; j < Math.min(jobs, tasks.length); j++) {
      const w = new Worker(new URL('./sim_worker.mjs', import.meta.url));
      workers.push(w);
      w.on('message', (m) => {
        if (m.error) { workers.forEach((x) => x.terminate()); reject(new Error(m.error)); return; }
        results[m.id] = m.result; finished++;
        if (onDone) onDone(finished, tasks.length);
        if (finished === tasks.length) { workers.forEach((x) => x.terminate()); resolve(); } else give(w);
      });
      w.on('error', reject);
      give(w);
    }
  });
  return results;
}

// two-sided 97.5% t quantiles
const TQ = [NaN, 12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.160, 2.145, 2.131, 2.120, 2.110,
  2.101, 2.093, 2.086, 2.080, 2.074, 2.069, 2.064, 2.060, 2.056, 2.052, 2.048, 2.045, 2.042];
export const tq = (df) => (df < 1 ? NaN : df <= 30 ? TQ[Math.round(df)] : df <= 60 ? 2.02 : 1.98);

/** mean, sd, 95% interval of the mean (t), count, min, max of the values that are numbers. */
export function summarise(values) {
  const a = clean(values);
  if (!a.length) return { mean: null, sd: null, ci95: [null, null], n: 0, min: null, max: null };
  const m = mean(a), s = sd(a), h = a.length > 1 ? tq(a.length - 1) * s / Math.sqrt(a.length) : NaN;
  return { mean: m, sd: s, ci95: a.length > 1 ? [m - h, m + h] : [null, null], n: a.length, min: Math.min(...a), max: Math.max(...a) };
}
export function median(x) { const a = clean(x).sort((p, q) => p - q); return a.length ? (a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2) : null; }
