// takeover: turn a typed message into the same 384 numbers the dataset messages were given.
//
//   import { embed } from './src/embedder.js';
//   const v = await embed('my card has not arrived');     // Float32Array(384), L2-normalised
//
// Everything is loaded from this project's own folders, nothing from a CDN:
//   model/     tokenizer.json, tokenizer_config.json, and model_quantized.onnx as parts (all-MiniLM-L6-v2, the pilot's exact files)
//   vendor/    onnxruntime-web 1.31.1 (wasm backend only) and @huggingface/tokenizers 0.2.0
// model/manifest.json lists the 8 MB parts the two large files are fetched as (tools/split_files.py); the whole
// files are not shipped, because no file in the site may be over 10 MB.
//
// One thread, no worker, no SharedArrayBuffer: no cross-origin isolation headers are needed.
// The first call loads about 38 MB (model 23 MB, runtime 15 MB); call preload() early to hide that.
// Same recipe as the pilot's takeover_embed.py: no padding, at most 128 tokens, token types all zero,
// mean over tokens of the last hidden state, L2 normalise.
//
// Author: Angad Sankhla

import * as ort from '../vendor/ort/ort.wasm.min.mjs';
import { Tokenizer } from '../vendor/tokenizers/tokenizers.min.mjs';

const ROOT = new URL('../', import.meta.url);
const MAX_TOKENS = 128;
const DIM = 384;

/** Filled in as things load: {loadMs, modelBytes, wasmBytes, source, verified} */
export const info = {};

let loading = null;
let queue = Promise.resolve();

async function read(rel, kind) {
  const url = new URL(rel, ROOT);
  if (url.protocol === 'file:') {                       // Node (tests only)
    const { readFile } = await import('node:fs/promises');
    const buf = await readFile(url);
    return kind === 'json' ? JSON.parse(buf.toString('utf8')) : new Uint8Array(buf.buffer, buf.byteOffset, buf.length);
  }
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt++) {          // a dropped connection should not cost the visitor the feature
    if (attempt) await new Promise((r) => setTimeout(r, 400 * attempt));
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`could not load ${rel} (${res.status})`);
      return kind === 'json' ? await res.json() : new Uint8Array(await res.arrayBuffer());
    } catch (err) { lastError = err; }
  }
  throw new Error(`could not load ${rel}: ${(lastError && lastError.message) || lastError}`);
}

async function readLarge(entry, use) {
  let bytes;
  if (use === 'parts') {
    const parts = [];
    for (const p of entry.parts) parts.push(await read(p, 'bin'));   // one after another: few connections at a time
    bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) { bytes.set(p, o); o += p.length; }
  } else {
    bytes = await read(entry.path, 'bin');
  }
  if (bytes.length !== entry.bytes) throw new Error(`${entry.path}: expected ${entry.bytes} bytes, got ${bytes.length}`);
  let verified = false;
  if (globalThis.crypto && globalThis.crypto.subtle) {  // only on https or localhost
    const h = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
    const hex = Array.from(h, (b) => b.toString(16).padStart(2, '0')).join('');
    if (hex !== entry.sha256) throw new Error(`${entry.path}: checksum mismatch`);
    verified = true;
  }
  return { bytes, verified };
}

async function load() {
  const t0 = performance.now();
  const manifest = await read('model/manifest.json', 'json');
  const tokJson = await read('model/tokenizer.json', 'json');
  const tokCfg = await read('model/tokenizer_config.json', 'json');
  const [model, wasm] = await Promise.all([readLarge(manifest.files.model, manifest.use), readLarge(manifest.files.wasm, manifest.use)]);
  ort.env.wasm.numThreads = 1;                           // no threads: works without cross-origin isolation
  ort.env.wasm.proxy = false;                            // no worker
  ort.env.wasm.wasmPaths = { mjs: new URL('vendor/ort/ort-wasm-simd-threaded.mjs', ROOT).href };
  ort.env.wasm.wasmBinary = wasm.bytes;                  // the runtime we fetched ourselves; nothing is looked up elsewhere
  ort.env.logLevel = 'error';
  const session = await ort.InferenceSession.create(model.bytes, { executionProviders: ['wasm'] });
  const tokenizer = new Tokenizer(tokJson, tokCfg);
  const ids = (name) => tokJson.added_tokens.find((t) => t.content === name).id;
  Object.assign(info, {
    loadMs: performance.now() - t0, modelBytes: model.bytes.length, wasmBytes: wasm.bytes.length,
    source: manifest.use, verified: model.verified && wasm.verified, inputs: session.inputNames,
  });
  return { session, tokenizer, sep: ids('[SEP]'), pad: ids('[PAD]') };
}

/** Start loading the model now (optional). Resolves when embed() will be fast. */
export function preload() {
  if (!loading) loading = load().catch((e) => { loading = null; throw e; });
  return loading;
}

/** Token ids exactly as the pilot's tokenizer call gives them: no padding, at most 128 with [SEP] kept last. */
export async function tokenIds(text) {
  const { tokenizer, sep, pad } = await preload();
  const enc = tokenizer.encode(String(text));
  let ids = Array.from(enc.ids);
  if (enc.attention_mask && enc.attention_mask.length === ids.length) ids = ids.filter((_, i) => enc.attention_mask[i]);
  else while (ids.length && ids[ids.length - 1] === pad) ids.pop();
  if (ids.length > MAX_TOKENS) ids = [...ids.slice(0, MAX_TOKENS - 1), sep];
  return ids;
}

async function run(text) {
  const { session } = await preload();
  const ids = await tokenIds(text);
  const L = ids.length;
  const feeds = {
    input_ids: new ort.Tensor('int64', BigInt64Array.from(ids, (v) => BigInt(v)), [1, L]),
    attention_mask: new ort.Tensor('int64', new BigInt64Array(L).fill(1n), [1, L]),
  };
  if (session.inputNames.includes('token_type_ids')) feeds.token_type_ids = new ort.Tensor('int64', new BigInt64Array(L), [1, L]);
  const out = await session.run(feeds);
  const h = out[session.outputNames[0]].data;            // [1, L, 384]
  const v = new Float32Array(DIM);
  for (let t = 0; t < L; t++) for (let d = 0; d < DIM; d++) v[d] += h[t * DIM + d];
  let n = 0;
  for (let d = 0; d < DIM; d++) { v[d] /= L; n += v[d] * v[d]; }
  n = Math.sqrt(n) || 1;
  for (let d = 0; d < DIM; d++) v[d] /= n;
  return v;
}

/** The embedding of one message: Float32Array of 384 numbers, L2-normalised. Calls are run one after another. */
export function embed(text) {
  const p = queue.then(() => run(text));
  queue = p.catch(() => {});
  return p;
}
