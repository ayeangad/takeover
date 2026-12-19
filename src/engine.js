// takeover: the simulation. Pure ES module: no DOM, no fetch, no timers. Runs in a Worker and in Node.
//
// A port of the pilot simulator (takeover_sim.py), primary configuration: calibrated gate with the
// safety margin (z = 1), 5% audits, monitor on. See METHOD.md for the plain-language description.
//
// Differences from the pilot, all deliberate:
//   - drift starts when setDrift() is called instead of at request 5,000;
//   - the random number generator is a seeded JS generator, not numpy's, so a seed here is not the
//     same stream order as the pilot's seed (tests/fixed_order.mjs feeds the pilot's exact order in);
//   - the refit can be done in slices (refitBegin / refitStep) and trains a copy of the weights, so
//     the model that routes requests never changes in the middle of a block;
//   - the small model's arithmetic is float32 throughout (as numpy's is in the pilot), with the inner
//     loops in kernels.js (WebAssembly SIMD, or plain JS with identical results).
//
// Author: Angad Sankhla

import { makeKernels, expNeg, logPos } from './kernels.js';

export const K = 77;            // intents
export const D = 384;           // embedding size
export const BLOCK = 100;       // refit and recalibrate every BLOCK requests
export const NEW_SHARE = 0.30;  // share of traffic from the held-out intents once drift is on
export const WINDOW = 2000;     // calibration records come from the last WINDOW requests
export const TARGET = 0.95;     // agreement the gate aims for
export const MIN_NEFF = 30.0;   // smallest effective sample a threshold may rest on
export const CUSUM_H = 8.0;     // monitor alarm level
export const REF_LEN = 1000, REF_GAP = 100, REF_MIN = 200;
export const BATCH = 64;
export const WEIGHTS = K * D + K;

const f32 = Math.fround;
const TARGET32 = f32(TARGET);

// ---------------------------------------------------------------- random numbers

function mix32(x) {
  x = (x + 0x9e3779b9) | 0;
  x ^= x >>> 16; x = Math.imul(x, 0x21f0aaad);
  x ^= x >>> 15; x = Math.imul(x, 0x735a2d97);
  x ^= x >>> 15;
  return x >>> 0;
}

/** sfc32, seeded from (seed, stream). Same seed and stream always give the same numbers. */
export class Rng {
  constructor(seed, stream = 0) {
    const s = Number(seed) || 0;
    const lo = s >>> 0, hi = Math.floor(Math.abs(s) / 4294967296) >>> 0;
    this.a = mix32(lo);
    this.b = mix32(this.a ^ mix32(hi + 0x51ed270b));
    this.c = mix32(this.b ^ mix32((stream >>> 0) + 0x2545f491));
    this.d = 1;
    for (let i = 0; i < 20; i++) this.u32();
  }
  u32() {
    const t = (((this.a + this.b) | 0) + this.d) | 0;
    this.d = (this.d + 1) | 0;
    this.a = this.b ^ (this.b >>> 9);
    this.b = (this.c + (this.c << 3)) | 0;
    this.c = (this.c << 21) | (this.c >>> 11);
    this.c = (this.c + t) | 0;
    return t >>> 0;
  }
  random() { return this.u32() / 4294967296; }
  below(n) {                        // unbiased integer in [0, n)
    const lim = 4294967296 - (4294967296 % n);
    let x = this.u32();
    while (x >= lim) x = this.u32();
    return x % n;
  }
  shuffle(arr, n = arr.length) {    // Fisher-Yates, in place
    for (let i = n - 1; i > 0; i--) {
      const j = this.below(i + 1);
      const v = arr[i]; arr[i] = arr[j]; arr[j] = v;
    }
    return arr;
  }
  getState() { return [this.a, this.b, this.c, this.d]; }
  setState(s) { this.a = s[0]; this.b = s[1]; this.c = s[2]; this.d = s[3]; }
}

// ---------------------------------------------------------------- data

/** int8 embeddings -> float32, the same arithmetic as numpy `q.astype(float32) * float32(scale)`. */
export function dequantise(i8, scale) {
  const s = f32(scale);
  const out = new Float32Array(i8.length);
  for (let i = 0; i < i8.length; i++) out[i] = i8[i] * s;
  return out;
}

/**
 * Bundle the arrays the engine needs.
 *   emb      Float32Array [n * D] (or pass embI8 + embScale)
 *   gold     Uint8Array [n]   dataset label
 *   teacher  array-like [n]   the big model's recorded answer for every message
 *   heldOut  [int]            intents kept back until drift
 *   exclude  [int]            rows that never appear in any stream (the examples shown to the big model in its prompt)
 *   texts    [string]         optional, used for neighbours and records
 * Everything is checked as given: a missing, fractional or out-of-range intent is an error, never a silent 0.
 */
export function makeData({ emb, embI8, embScale, gold, teacher, heldOut = [], exclude = [], texts = null }) {
  if (emb) {
    if (!(emb instanceof Float32Array)) throw new Error('embeddings: emb must be a Float32Array');
  } else {
    if (!(embI8 instanceof Int8Array)) throw new Error('embeddings: embI8 must be an Int8Array');
    if (!(typeof embScale === 'number' && embScale > 0 && Number.isFinite(embScale))) throw new Error('embeddings: embScale must be a positive number');
  }
  const E = emb || dequantise(embI8, embScale);
  if (!gold || typeof gold.length !== 'number') throw new Error('dataset labels missing');
  const n = gold.length;
  if (E.length !== n * D) throw new Error(`embeddings: expected ${n * D} numbers, got ${E.length}`);
  if (!teacher || typeof teacher.length !== 'number' || teacher.length !== n) {
    throw new Error(`big-model answers: expected ${n}, got ${teacher && typeof teacher.length === 'number' ? teacher.length : 'none'}`);
  }
  const isIntent = (v) => Number.isInteger(v) && v >= 0 && v < K;
  const tch = new Uint8Array(n), gld = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!isIntent(teacher[i])) throw new Error(`big-model answers: row ${i} is ${String(teacher[i])}, not an intent id 0-${K - 1}`);
    if (!isIntent(gold[i])) throw new Error(`dataset labels: row ${i} is ${String(gold[i])}, not an intent id 0-${K - 1}`);
    tch[i] = teacher[i]; gld[i] = gold[i];
  }
  for (const k of heldOut) if (!isIntent(k)) throw new Error(`held-out intent ${String(k)} is not an intent id`);
  const excluded = new Uint8Array(n);
  for (const i of exclude) {
    if (!(Number.isInteger(i) && i >= 0 && i < n)) throw new Error(`excluded row ${String(i)} is not a row number`);
    excluded[i] = 1;
  }
  if (texts && texts.length !== n) throw new Error(`texts: expected ${n}, got ${texts.length}`);
  const norm = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let d = i * D, e = d + D; d < e; d++) s += E[d] * E[d];
    norm[i] = Math.sqrt(s);
  }
  return { n, emb: E, norm, gold: gld, teacher: tch, heldOut: Array.from(heldOut), excluded, texts };
}

/**
 * Which messages a demo stream may use, for a set of held-out intents:
 *   before drift ("old"): dataset label not held out AND big-model answer not held out, so the small model
 *                         never sees a held-out intent as a label before the button is pressed;
 *   after drift ("new"):  dataset label held out.
 * Rows in data.excluded are in neither.
 */
export function pools(data, heldOut) {
  const isHeld = new Uint8Array(K);
  for (const k of heldOut) isHeld[k] = 1;
  const oldP = [], newP = [];
  let bigSaysHeld = 0, excluded = 0;
  for (let i = 0; i < data.n; i++) {
    if (data.excluded[i]) { excluded++; continue; }
    if (isHeld[data.gold[i]]) newP.push(i);
    else if (isHeld[data.teacher[i]]) bigSaysHeld++;
    else oldP.push(i);
  }
  return { old: oldP, new: newP, removed: { promptExamples: excluded, bigModelAnswerHeldOut: bigSaysHeld } };
}

// ---------------------------------------------------------------- the gate's threshold

/**
 * Lowest confidence cut whose weighted agreement above the cut has a Wilson lower bound >= TARGET.
 * Records lo..hi-1 of (conf, agree, weight). Arithmetic is done in float32, step for step as numpy
 * does it in the pilot, so the same records give the same cut.
 * Returns {tau, est, lower, basis, neff, records}; tau = Infinity when no cut qualifies.
 */
export function chooseThreshold(rC, rA, rW, lo, hi, z = 1.0) {
  const m = hi - lo;
  // when no cut qualifies: `best*` describe the cut that came closest (highest lower bound with enough records)
  const none = { tau: Infinity, est: NaN, lower: NaN, basis: 0, neff: 0, records: Math.max(0, m), bestLower: null, bestBasis: 0, bestTau: null };
  if (m <= 0) return none;
  const o = new Array(m);
  for (let i = 0; i < m; i++) o[i] = lo + i;
  o.sort((a, b) => (rC[b] - rC[a]) || (a - b));          // confidence, high to low; ties keep arrival order
  const zf = f32(z), z2 = f32(z * z);
  let cw = 0, ca = 0, cw2 = 0, best = null;
  for (let i = 0; i < m; i++) {
    const j = o[i], w = rW[j];
    cw = f32(cw + w);
    ca = f32(ca + f32(w * rA[j]));
    cw2 = f32(cw2 + f32(w * w));
    const p = f32(ca / cw);
    const n = f32(f32(cw * cw) / cw2);
    let lcb = p;
    if (z > 0) {
      const a = f32(z2 / f32(2 * n));
      const v = f32(f32(Math.max(f32(p * f32(1 - p)), 0) / n) + f32(z2 / f32(f32(4 * n) * n)));
      const s = f32(zf * f32(Math.sqrt(v)));
      lcb = f32(f32(f32(p + a) - s) / f32(1 + f32(z2 / n)));
    }
    if (n >= MIN_NEFF && (i === m - 1 || rC[j] !== rC[o[i + 1]])) {
      if (lcb >= TARGET32) best = { tau: rC[j], est: p, lower: lcb, basis: i + 1, neff: n, records: m };
      if (none.bestLower === null || lcb > none.bestLower) { none.bestLower = lcb; none.bestBasis = i + 1; none.bestTau = rC[j]; }
    }
  }
  return best || none;
}

/**
 * The nearest-message threshold for typed messages (never used by the stream). Records lo..hi-1; rS is each
 * record's similarity to the nearest learned message when it arrived. Among the records where the small
 * model agreed with the big one: sorted by similarity, lowest first, the similarity at which the running
 * weight reaches 5% of the total. Infinity if there are fewer than 30 such records.
 */
export function familiarityThreshold(rS, rA, rW, lo, hi) {
  const o = [];
  let total = 0;
  for (let i = lo; i < hi; i++) if (rA[i]) { o.push(i); total += rW[i]; }
  if (o.length < 30) return Infinity;
  o.sort((a, b) => (rS[a] - rS[b]) || (a - b));
  let run = 0;
  for (const i of o) { run += rW[i]; if (run >= 0.05 * total) return rS[i]; }
  return rS[o[o.length - 1]];
}

// ---------------------------------------------------------------- the engine

const ROWB = D * 4;             // bytes per row of weights

function paramSet(kern) {
  const F = new Float32Array(kern.buffer);
  const view = (n) => { const p = kern.alloc(n * 4); return [p, F.subarray(p >> 2, (p >> 2) + n)]; };
  const P = { step: 0, pw1: 1, pw2: 1, seen: new Uint8Array(K), n: 0, na: 0 };
  [P.Wp, P.W] = view(K * D); [P.bp, P.b] = view(K);
  [P.mWp, P.mW] = view(K * D); [P.vWp, P.vW] = view(K * D);
  [P.mbp, P.mb] = view(K); [P.vbp, P.vb] = view(K);
  P.actp = kern.alloc(K * 4);
  P.act = new Int32Array(kern.buffer, P.actp, K);   // ids of the intents seen so far, ascending
  return P;
}

function copyParams(dst, src) {
  dst.W.set(src.W); dst.b.set(src.b);
  dst.mW.set(src.mW); dst.vW.set(src.vW); dst.mb.set(src.mb); dst.vb.set(src.vb);
  dst.step = src.step; dst.pw1 = src.pw1; dst.pw2 = src.pw2;
  dst.seen.set(src.seen); dst.n = src.n; dst.na = src.na; dst.act.set(src.act);
}

const pct = (x) => (x * 100).toFixed(1) + '%';

export class Engine {
  /**
   * opts:
   *   seed      int
   *   monitor   boolean (default true)
   *   stream    'demo' (held-out intents absent until setDrift) | 'main' (all intents from the start, as the
   *             pilot's no-drift runs)
   *   heldOut   [int] | 'random' (15 drawn from the seed, as the pilot does). Default: data.heldOut
   *   driftAt   int | null: start with drift scheduled at that request
   *   order     {idx, isNew, uAudit, fitPerms?}: play back an exact stream (tests only)
   *   T, audit, z, lr, epochs: pilot values by default
   *   kernels   from makeKernels() (default: WebAssembly SIMD if available, else plain JS; same results)
   *   familiarity  boolean (default false): also keep, for typed messages only, how similar each checked request
   *             was to the nearest message already learned, and a threshold from it. Costs about 15 MB and a
   *             little time; changes nothing in the stream (tests/engine_checks.mjs)
   */
  constructor(data, opts = {}) {
    this.data = data;
    this.seed = opts.seed ?? 0;
    this.monitorOn = opts.monitor ?? true;
    this.T = opts.T ?? 10000;
    this.audit = opts.audit ?? 0.05;
    this.z = opts.z ?? 1.0;
    this.lr = opts.lr ?? 0.03;
    this.epochs = opts.epochs ?? 2;
    this.streamKind = opts.order ? 'order' : (opts.stream ?? 'demo');
    this.order = opts.order ?? null;
    const T = this.T, N = data.n;

    const rs = new Rng(this.seed, 1);          // order, held-out intents, audit draws
    this.fitRng = new Rng(this.seed, 3);       // minibatch shuffles
    this.heldOut = [];
    if (this.streamKind === 'order') {
      this.idx = this.order.idx; this.uAudit = this.order.uAudit;
      if (this.idx.length < T) this.T = this.idx.length;
      const s = new Set();
      for (let t = 0; t < this.T; t++) if (this.order.isNew[t]) s.add(data.gold[this.idx[t]]);
      this.heldOut = [...s].sort((a, b) => a - b);
    } else if (this.streamKind === 'main') {
      const rowsOk = [];
      for (let i = 0; i < N; i++) if (!data.excluded[i]) rowsOk.push(i);
      const perm = rs.shuffle(Int32Array.from(rowsOk));
      this.idx = perm.subarray(0, Math.min(T, perm.length));
      if (perm.length < T) this.T = perm.length;
    } else {
      let held = opts.heldOut ?? data.heldOut;
      if (held === 'random') {
        const ks = new Int32Array(K);
        for (let i = 0; i < K; i++) ks[i] = i;
        rs.shuffle(ks);
        held = Array.from(ks.subarray(0, 15));
      }
      this.heldOut = Array.from(held).sort((a, b) => a - b);
      const pl = pools(data, this.heldOut);
      this.oldPool = rs.shuffle(Int32Array.from(pl.old));
      this.newPool = rs.shuffle(Int32Array.from(pl.new));
      if (this.oldPool.length < T) this.T = this.oldPool.length;   // no message is ever repeated
      this.uNew = new Float64Array(T);
      for (let t = 0; t < T; t++) this.uNew[t] = rs.random();
    }
    if (this.streamKind !== 'order') {
      this.uAudit = new Float64Array(this.T);
      for (let t = 0; t < this.T; t++) this.uAudit[t] = rs.random();
    }
    this.isHeld = new Uint8Array(K);
    for (const k of this.heldOut) this.isHeld[k] = 1;
    const TT = this.T;

    // the small model: `serve` routes requests, `work` is the copy a refit trains
    this.fam = opts.familiarity ?? false;
    const kern = this.kern = opts.kernels ?? makeKernels({ pages: 20 + (this.fam ? Math.ceil(TT * D * 4 / 65536) + 2 : 0) });
    this.F = new Float32Array(kern.buffer);
    this.serve = paramSet(kern);
    this.work = paramSet(kern);
    this.xp = kern.alloc(BATCH * ROWB);        // a minibatch of embeddings (row 0 doubles as the single request)
    this.zp = kern.alloc(K * 4);               // scores
    this.gp = kern.alloc(ROWB);                // one row of the gradient
    this.Gp = kern.alloc(BATCH * K * 4);       // (probability - answer) / batch size
    this.qp = kern.alloc(ROWB);                // a unit-length embedding to compare with the learned messages
    this.storeP = this.fam ? kern.alloc(TT * ROWB) : 0;   // unit-length embeddings of the learned messages, in buffer order
    this.bufRow = new Int32Array(TT);          // dataset rows the small model has big-model answers for
    this.bufY = new Uint8Array(TT);            // ... and those answers
    this.bufT = new Int32Array(TT);            // ... and the request each came from

    // per request
    this.row = new Int32Array(TT);
    this.pred = new Int16Array(TT);
    this.conf = new Float32Array(TT);
    this.served = new Uint8Array(TT);
    this.audited = new Uint8Array(TT);
    this.agree = new Uint8Array(TT);           // small model's answer == big model's recorded answer
    this.agreeGold = new Uint8Array(TT);
    this.isNew = new Uint8Array(TT);
    this.est = new Float32Array(TT).fill(NaN); // gate's estimate when it let the request through
    this.failCum = new Int32Array(TT + 1);
    this.cBig = new Int32Array(TT + 1);
    this.cServed = new Int32Array(TT + 1);
    this.cAud = new Int32Array(TT + 1);
    this.cWrong = new Int32Array(TT + 1);
    this.cAudWrong = new Int32Array(TT + 1);

    // calibration records
    this.rT = new Int32Array(TT);
    this.rC = new Float32Array(TT);
    this.rA = new Uint8Array(TT);
    this.rW = new Float32Array(TT);
    this.rS = new Float32Array(TT).fill(-1);   // similarity to the nearest learned message (familiarity only)
    this.nrec = 0;

    this.t = 0;
    this.nOld = 0; this.nNew = 0;
    this.driftAt = this.streamKind === 'demo' && Number.isInteger(opts.driftAt) ? Math.max(0, opts.driftAt) : null;
    this.driftLogged = false;
    this.end = this.T;                         // requests this run will have; drift can bring it forward once
    this.tau = Infinity; this.est_ = NaN; this.lower = NaN; this.basis = 0;
    this.nu = Infinity;                        // nearest-message threshold, typed messages only
    this.winStart = 0; this.refStart = 0; this.cusum = 0;
    this.alarmState = false;
    this.alarms = [];                          // request index (0-based) of each monitor alarm
    this.gateLog = [{ n: 0, open: false, tau: Infinity, est: NaN, lower: NaN, basis: 0, labels: 0, alarm: false, nu: Infinity }];
    this.events = [];                          // timeline: {kind, n, detail}, n = requests processed when it happened
    this.lab = [];                             // requests in the current block that got a big-model answer
    this.refitDue = false;
    this.fit = null;                           // refit in progress
    this.pending = null;                       // finished refit waiting for commit()
    this.done = false;
    this.endReason = null;
    this.permPtr = 0;
    this.permMismatch = null;
    this.refitMs = [];                         // filled by callers that time refits
    this._probs = new Float32Array(K);
    if (this.driftAt !== null) this.end = this._streamEnd(0, 0, 0);
    this._markBlockStart();
  }

  _event(kind, n, detail, info) { this.events.push({ kind, n, detail, info }); }
  _driftDetail() {
    return `${this.heldOut.length} held-out kinds now ${Math.round(NEW_SHARE * 100)}% of traffic` +
      (this.end < this.T ? `; stream ends at ${this.end}` : '');
  }

  _driftInfo() { return { cause: 'button', heldOutKinds: this.heldOut.length, newShare: NEW_SHARE, nStream: this.end }; }

  /** Where the stream ends given the drift point: the first request for which a pool has no message left, or T. */
  _streamEnd(t0, nOld, nNew) {
    if (this.streamKind !== 'demo') return this.T;
    const no = this.oldPool.length, nn = this.newPool.length;
    for (let t = t0; t < this.T; t++) {
      if (this.driftAt !== null && t >= this.driftAt && this.uNew[t] < NEW_SHARE) { if (nNew >= nn) return t; nNew++; }
      else { if (nOld >= no) return t; nOld++; }
    }
    return this.T;
  }

  _markBlockStart() {
    this.bs = {
      t: this.t, nrec: this.nrec, nOld: this.nOld, nNew: this.nNew,
      tau: this.tau, est: this.est_, lower: this.lower, basis: this.basis, nu: this.nu,
      winStart: this.winStart, refStart: this.refStart, cusum: this.cusum, alarmState: this.alarmState,
      nAlarms: this.alarms.length, nGate: this.gateLog.length, nEvents: this.events.length,
      rng: this.fitRng.getState(), permPtr: this.permPtr, driftAt: this.driftAt,
      driftLogged: this.driftLogged, end: this.end, permMismatch: this.permMismatch,
    };
  }

  /** Forget everything since the start of the block being processed (the small model is untouched: refits train a copy). */
  rewindBlock() {
    const s = this.bs;
    this.t = s.t; this.nrec = s.nrec; this.nOld = s.nOld; this.nNew = s.nNew;
    this.tau = s.tau; this.est_ = s.est; this.lower = s.lower; this.basis = s.basis; this.nu = s.nu;
    this.winStart = s.winStart; this.refStart = s.refStart; this.cusum = s.cusum; this.alarmState = s.alarmState;
    this.alarms.length = s.nAlarms; this.gateLog.length = s.nGate; this.events.length = s.nEvents;
    this.fitRng.setState(s.rng); this.permPtr = s.permPtr; this.driftAt = s.driftAt;
    this.driftLogged = s.driftLogged; this.end = s.end; this.permMismatch = s.permMismatch;
    this.lab.length = 0; this.refitDue = false; this.fit = null; this.pending = null;
    this.done = false; this.endReason = null;
  }

  /**
   * From request `at` on (0-based index of the first affected request = number of requests already shown),
   * the held-out intents arrive as NEW_SHARE of traffic. `at` may lie inside the block the engine has already
   * processed ahead of the display: the block is replayed, and requests before `at` come out identical.
   */
  setDrift(at = this.t) {
    if (this.streamKind !== 'demo' || this.driftAt !== null) return false;
    if (at > this.t) at = this.t;
    if (at < this.bs.t) throw new Error(`drift at ${at} is before the current block (${this.bs.t})`);
    const upto = this.t;
    if (at < upto) {
      this.rewindBlock();
      while (this.t < at && this.step() >= 0) { /* replay */ }
    }
    this.driftAt = at;
    this.end = this._streamEnd(at, this.nOld, this.nNew);
    this.driftLogged = true;
    this._event('drift-start', at, this._driftDetail(), this._driftInfo());
    if (this.t >= this.end && !this.refitDue && !this.done) this.refitDue = true;   // the stream now ends right here
    while (this.t < upto && this.step() >= 0) { /* replay with drift */ }
    return true;
  }

  // ---- the small model

  /**
   * Softmax over the intents the model has seen, for the embedding at byte offset xp in kernel memory.
   * Fills probs (float32); returns the best intent or -1 if nothing has been learned yet.
   */
  _predict(P, xp, probs) {
    const na = P.na, act = P.act, F = this.F, z = this.zp >> 2;
    if (na === 0) { probs.fill(0); return -1; }
    this.kern.logits(P.Wp, P.bp, xp, this.zp, P.actp, na);
    let best = act[0], zmax = F[z + best];
    for (let q = 1; q < na; q++) {
      const k = act[q];
      if (F[z + k] > zmax) { zmax = F[z + k]; best = k; }
    }
    probs.fill(0);
    let sum = 0;
    for (let q = 0; q < na; q++) {
      const k = act[q];
      const e = f32(expNeg(f32(F[z + k] - zmax)));
      probs[k] = e; sum = f32(sum + e);
    }
    for (let q = 0; q < na; q++) { const k = act[q]; probs[k] = probs[k] / sum; }
    return best;
  }

  _loadRow(row, slot = 0) {
    const o = row * D;
    this.F.set(this.data.emb.subarray(o, o + D), (this.xp >> 2) + slot * D);
  }

  // ---- one request

  /** Process the next request. Returns its 0-based index, or -1 if a refit is due first or the stream has ended. */
  step() {
    if (this.done) return -1;
    if (this.refitDue) {
      if (!this.pending) return -1;
      this.commit();
      if (this.done) return -1;
    }
    const t = this.t, data = this.data;
    if (t >= this.end) return -1;
    if (this.driftAt !== null && !this.driftLogged && t >= this.driftAt) {     // a drift point set in advance
      this.driftLogged = true;
      this._event('drift-start', this.driftAt, this._driftDetail(), this._driftInfo());
    }
    let row, isNew = 0;
    if (this.streamKind === 'order') {
      row = this.idx[t]; isNew = this.order.isNew[t] ? 1 : 0;
    } else if (this.streamKind === 'main') {
      row = this.idx[t];
    } else {
      isNew = (this.driftAt !== null && t >= this.driftAt && this.uNew[t] < NEW_SHARE) ? 1 : 0;
      if (isNew) {
        if (this.nNew >= this.newPool.length) throw new Error('held-out pool ran out before the computed end of the stream');
        row = this.newPool[this.nNew++];
      } else {
        if (this.nOld >= this.oldPool.length) throw new Error('message pool ran out before the computed end of the stream');
        row = this.oldPool[this.nOld++];
      }
    }
    const probs = this._probs;
    this._loadRow(row);
    const pred = this._predict(this.serve, this.xp, probs);
    const c = pred < 0 ? 0 : probs[pred];
    const yT = data.teacher[row];
    const ag = pred === yT ? 1 : 0;
    this.row[t] = row; this.pred[t] = pred; this.conf[t] = c; this.isNew[t] = isNew;
    this.agree[t] = ag; this.agreeGold[t] = pred === data.gold[row] ? 1 : 0;
    const serve = c >= this.tau;
    let f = 0, aud = 0, big = 0;
    if (serve) {
      this.est[t] = this.est_;
      if (this.uAudit[t] < this.audit) {
        aud = 1; big = 1;
        this._record(t, c, ag, f32(1 / this.audit));
        f = ag ? 0 : 1;
      }
    } else {
      this.est[t] = NaN;
      big = 1;
      this._record(t, c, ag, 1);
      f = ag ? 0 : 1;
    }
    this.served[t] = serve ? 1 : 0; this.audited[t] = aud;
    this.failCum[t + 1] = this.failCum[t] + f;
    this.cBig[t + 1] = this.cBig[t] + big;
    this.cServed[t + 1] = this.cServed[t] + (serve ? 1 : 0);
    this.cAud[t + 1] = this.cAud[t] + aud;
    this.cWrong[t + 1] = this.cWrong[t] + (serve && !ag ? 1 : 0);
    this.cAudWrong[t + 1] = this.cAudWrong[t] + (aud && !ag ? 1 : 0);

    if (this.monitorOn) {
      const lo = Math.max(this.refStart, t - REF_GAP - REF_LEN), hi = t - REF_GAP;
      if (hi - lo >= REF_MIN) {
        let p0 = (this.failCum[hi] - this.failCum[lo]) / (hi - lo);
        p0 = Math.min(0.9, Math.max(0.02, p0));
        const p1 = Math.min(0.95, Math.max(2 * p0, p0 + 0.05));
        this.cusum = Math.max(0, this.cusum + (f ? logPos(p1 / p0) : logPos((1 - p1) / (1 - p0))));
        if (this.cusum >= CUSUM_H) {
          this.alarms.push(t);
          this.cusum = 0;
          const wasOpen = this.tau !== Infinity;
          this.tau = Infinity; this.est_ = NaN; this.lower = NaN; this.basis = 0; this.nu = Infinity;
          this.winStart = t + 1; this.refStart = t + 1;
          this.alarmState = true;
          this.gateLog.push({ n: t + 1, open: false, tau: Infinity, est: NaN, lower: NaN, basis: 0, labels: this.serve.n, alarm: true, nu: Infinity });
          this._event('alarm', t + 1, `Disagreements rose above their recent ${pct(p0)}; gate shut, old checks dropped`,
            { cause: 'monitor', gateWasOpen: wasOpen, recentRate: p0, alarmLevel: CUSUM_H, records: 0, basis: 0, threshold: null, claimed: null, lower: null });
        }
      }
    }
    this.t = t + 1;
    if (this.t % BLOCK === 0 || this.t >= this.end) this.refitDue = true;
    return t;
  }

  _record(t, c, ag, w) {
    const i = this.nrec++;
    this.rT[i] = t; this.rC[i] = c; this.rA[i] = ag; this.rW[i] = w;
    if (this.fam) this.rS[i] = this._nearest(this.data.emb, this.row[t] * D, this.data.norm[this.row[t]]);
    this.lab.push(t);
  }

  /** Cosine similarity of an embedding to the nearest message the serving model has learned from; -1 if none. */
  _nearest(src, off, norm) {
    const F = this.F, q = this.qp >> 2, inv = 1 / (norm || 1);
    for (let d = 0; d < D; d++) F[q + d] = src[off + d] * inv;
    return this.serve.n ? this.kern.maxDot(this.qp, this.storeP, this.serve.n) : -1;
  }

  // ---- refit: learn from the big-model answers paid for in this block, then recalibrate the gate

  refitBegin() {
    if (!this.refitDue || this.fit || this.pending) return;
    const P = this.work;
    copyParams(P, this.serve);
    for (const t of this.lab) {
      const row = this.row[t], y = this.data.teacher[row];
      this.bufRow[P.n] = row; this.bufY[P.n] = y; this.bufT[P.n] = t;
      if (this.fam) {                          // its unit-length embedding joins the learned messages
        const F = this.F, o = (this.storeP >> 2) + P.n * D, ro = row * D, inv = 1 / (this.data.norm[row] || 1), emb = this.data.emb;
        for (let d = 0; d < D; d++) F[o + d] = emb[ro + d] * inv;
      }
      P.n++;
      P.seen[y] = 1;
    }
    P.na = 0;
    for (let k = 0; k < K; k++) if (P.seen[k]) P.act[P.na++] = k;
    this.fit = { epoch: 0, pos: 0, perm: null, n: P.n };
    if (P.n === 0) this._refitEnd();
  }

  _nextPerm(n) {
    if (this.order && this.order.fitPerms) {
      const p = this.order.fitPerms[this.permPtr++];
      if (p && p.length === n && this.permMismatch === null) return p;
      // the played-back shuffles no longer fit (the label count has parted from the recording): note where, use our own
      if (this.permMismatch === null) this.permMismatch = { at: this.t, expected: n, got: p ? p.length : null };
    }
    const perm = new Int32Array(n);
    for (let i = 0; i < n; i++) perm[i] = i;
    return this.fitRng.shuffle(perm);
  }

  /** Run up to maxBatches minibatches of the refit. Returns true when the refit has finished. */
  refitStep(maxBatches = Infinity) {
    const fit = this.fit;
    if (!fit) return !!this.pending || !this.refitDue;
    const n = fit.n;
    let done = 0;
    while (fit.epoch < this.epochs && done < maxBatches) {
      if (fit.perm === null) { fit.perm = this._nextPerm(n); fit.pos = 0; }
      const end = Math.min(n, fit.pos + BATCH);
      this._batch(fit.perm, fit.pos, end);
      fit.pos = end; done++;
      if (fit.pos >= n) { fit.epoch++; fit.perm = null; }
    }
    if (fit.epoch >= this.epochs) { this._refitEnd(); return true; }
    return false;
  }

  _batch(perm, s, e) {
    const P = this.work, F = this.F, probs = this._probs, kern = this.kern;
    const na = P.na, act = P.act, B = e - s, G = this.Gp >> 2;
    for (let i = 0; i < B; i++) {
      const j = perm[s + i];
      this._loadRow(this.bufRow[j], i);
      this._predict(P, this.xp + i * ROWB, probs);
      const go = G + i * K, y = this.bufY[j];
      for (let q = 0; q < na; q++) {
        const k = act[q];
        F[go + k] = f32((k === y ? f32(probs[k] - 1) : probs[k]) / B);
      }
    }
    // Adam, as in the pilot. Intents never seen in a big-model answer have zero gradient and never move.
    P.step++;
    P.pw1 *= 0.9; P.pw2 *= 0.999;
    const a = this.lr * Math.sqrt(1 - P.pw2) / (1 - P.pw1);
    const c1 = f32(1 - 0.9), c2 = f32(1 - 0.999), eps = f32(1e-8), a32 = f32(a);
    const mb = P.mb, vb = P.vb, b = P.b;
    for (let q = 0; q < na; q++) {
      const k = act[q];
      kern.gradRow(this.gp, this.Gp + k * 4, K, this.xp, B);
      kern.adamRow(P.Wp + k * ROWB, P.mWp + k * ROWB, P.vWp + k * ROWB, this.gp, a32, c1, c2, eps);
      let gb = 0;
      for (let i = 0; i < B; i++) gb = f32(gb + F[G + i * K + k]);
      const m = f32(mb[k] + f32(c1 * f32(gb - mb[k])));
      const v = f32(vb[k] + f32(c2 * f32(f32(gb * gb) - vb[k])));
      mb[k] = m; vb[k] = v;
      b[k] = f32(b[k] - f32(f32(a32 * m) / f32(f32(Math.sqrt(v)) + eps)));
    }
  }

  _refitEnd() {
    this.fit = null;
    const end = this.t;
    const loT = Math.max(this.winStart, end - WINDOW);
    let lo = this.nrec;
    while (lo > 0 && this.rT[lo - 1] >= loT) lo--;
    this.pending = chooseThreshold(this.rC, this.rA, this.rW, lo, this.nrec, this.z);
    this.pending.nu = this.fam ? familiarityThreshold(this.rS, this.rA, this.rW, lo, this.nrec) : Infinity;
  }

  /** Whole refit in one go (tests, or when nothing needs to stay responsive). */
  refit() {
    this.refitBegin();
    this.refitStep(Infinity);
  }

  /** Put the refitted model and the recalibrated gate into service. Call once the display has reached the block end. */
  commit() {
    if (!this.refitDue || !this.pending) return false;
    const g = this.pending;
    const tmp = this.serve; this.serve = this.work; this.work = tmp;
    const wasOpen = this.tau !== Infinity, wasAlarm = this.alarmState;
    this.tau = g.tau; this.est_ = g.est; this.lower = g.lower; this.basis = g.basis; this.nu = g.nu;
    const open = g.tau !== Infinity;
    if (open) this.alarmState = false;
    const n = this.t;
    this.gateLog.push({ n, open, tau: g.tau, est: g.est, lower: g.lower, basis: g.basis, labels: this.serve.n, alarm: this.alarmState, nu: g.nu });
    if (open && !wasOpen) {
      const why = `threshold ${g.tau.toFixed(3)}; ${pct(g.est)} agreement on ${g.basis} checks (lower bound ${pct(g.lower)})`;
      this._event(wasAlarm ? 'recovered' : 'gate-open', n, (wasAlarm ? 'Gate reopened: ' : 'Gate opened: ') + why,
        { cause: 'recalibration', records: g.records, basis: g.basis, threshold: g.tau, claimed: g.est, lower: g.lower });
    } else if (!open && wasOpen) {
      this._event('gate-shut', n, g.bestLower === null
        ? `Too few recent checks (${g.records}) to set a threshold; big model answers all`
        : `Best lower bound ${pct(g.bestLower)} on ${g.bestBasis} of ${g.records} checks is under 95%; big model answers all`,
      { cause: 'recalibration', records: g.records, basis: g.bestBasis, threshold: null, claimed: null, lower: g.bestLower });
    }
    this.pending = null; this.refitDue = false; this.lab.length = 0;
    if (this.t >= this.end) {
      this.done = true;
      this.endReason = this.end < this.T ? 'the held-out messages are used up (none is ever repeated)' : 'end of stream';
    }
    this._markBlockStart();
    return true;
  }

  /** Run synchronously until `upto` requests have been processed (or the stream ends). */
  run(upto = this.end) {
    while (!this.done && this.t < upto) {
      if (this.refitDue) { if (!this.pending) this.refit(); this.commit(); continue; }
      if (this.step() < 0 && !this.refitDue) break;
    }
    if (this.refitDue && this.t <= upto) { if (!this.pending) this.refit(); this.commit(); }
    return this.t;
  }

  // ---- reading the state, as of display position p (requests shown so far)

  gateAt(p = this.t) {
    const L = this.gateLog;
    let i = L.length - 1;
    while (i > 0 && L[i].n > p) i--;
    return L[i];
  }

  record(t) {
    const row = this.row[t], served = !!this.served[t], audited = !!this.audited[t];
    return {
      n: t + 1,
      text: this.data.texts ? this.data.texts[row] : '',
      route: served ? 'small' : 'big',
      audited,
      conf: this.conf[t],
      smallIntent: this.pred[t] < 0 ? null : this.pred[t],
      bigIntent: (!served || audited) ? this.data.teacher[row] : null,
      agree: !!this.agree[t],
      isNew: !!this.isNew[t],
    };
  }

  statsAt(p = this.t) {
    const g = this.gateAt(p);
    const w = Math.min(p, 500);
    const sv = this.cServed[p] - this.cServed[p - w], wr = this.cWrong[p] - this.cWrong[p - w];
    return {
      seen: p,
      nStream: this.end,
      totals: {
        bigCalls: this.cBig[p], smallServed: this.cServed[p], audits: this.cAud[p],
        wrongServed: this.cWrong[p], auditedWrong: this.cAudWrong[p], labels: g.labels,
      },
      window: { n: w, share: w ? sv / w : 0, agreement: sv ? 1 - wr / sv : null },
      gate: {
        open: g.open, threshold: g.open ? g.tau : null, claimed: g.open ? g.est : null,
        lower: g.open ? g.lower : null, basis: g.open ? g.basis : 0,
      },
      monitor: { on: this.monitorOn, state: g.alarm ? 'alarm' : 'ok' },
      drift: { active: this.driftAt !== null && p >= this.driftAt, since: this.driftAt !== null && p >= this.driftAt ? this.driftAt : null },
    };
  }

  /** Chart point for the block of requests ending at n (BLOCK of them, fewer for the last block of a stream). */
  pointAt(n) {
    const lo = n % BLOCK === 0 ? Math.max(0, n - BLOCK) : n - (n % BLOCK), w = n - lo;   // the last block may be short
    const sv = this.cServed[n] - this.cServed[lo], wr = this.cWrong[n] - this.cWrong[lo];
    let es = 0, en = 0;
    for (let t = lo; t < n; t++) if (this.served[t] && !Number.isNaN(this.est[t])) { es += this.est[t]; en++; }
    return {
      n, share: w ? sv / w : 0, agreement: sv ? 1 - wr / sv : null, claimed: en ? es / en : null,
      bigCalls: this.cBig[n], saved: n - this.cBig[n],
    };
  }

  /** A fingerprint of every request up to p: which message, route, audit, answer, confidence (FNV-1a, hex). */
  digest(p = this.t) {
    let h = 0x811c9dc5;
    const mix = (v) => { for (let k = 0; k < 4; k++) { h ^= (v >>> (8 * k)) & 0xff; h = Math.imul(h, 0x01000193); } };
    const bits = new Uint32Array(this.conf.buffer, this.conf.byteOffset, this.conf.length);
    for (let t = 0; t < p; t++) { mix(this.row[t]); mix((this.served[t] << 2) | (this.audited[t] << 1) | this.isNew[t]); mix(this.pred[t] & 0xffff); mix(bits[t]); }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  summary(p = this.t) {
    return { seen: p, bigCalls: this.cBig[p], saved: p - this.cBig[p], smallServed: this.cServed[p], wrongServed: this.cWrong[p] };
  }

  /**
   * Route one typed message with the model that is serving right now. Never trains on it.
   * embedding: 384 numbers (normalised here). p: display position, for the gate state.
   */
  classify(embedding, p = this.t) {
    if (!embedding || embedding.length !== D) throw new Error(`embedding must have ${D} numbers`);
    const x = new Float32Array(D);
    let nn = 0;
    for (let d = 0; d < D; d++) {
      if (!Number.isFinite(embedding[d])) throw new Error(`embedding value ${d} is not a finite number`);
      nn += embedding[d] * embedding[d];
    }
    nn = Math.sqrt(nn);
    if (!(nn > 0) || !Number.isFinite(nn)) throw new Error('embedding is all zeros or too large');
    for (let d = 0; d < D; d++) x[d] = embedding[d] / nn;
    const g = this.gateAt(p), P = this.serve;
    const probs = new Float32Array(K);
    this.F.set(x, this.xp >> 2);
    const best = this._predict(P, this.xp, probs);
    const top = [];
    if (best >= 0) {
      const ks = [];
      for (let k = 0; k < K; k++) if (P.seen[k]) ks.push(k);
      ks.sort((a, b) => (probs[b] - probs[a]) || (a - b));
      for (const k of ks.slice(0, 3)) top.push({ intent: k, p: probs[k] });
    }
    const conf = best < 0 ? 0 : probs[best];
    const nearestSim = P.n && this.fam ? this._nearest(x, 0, 1) : null;
    // nearest messages among those the serving model has learned from
    const emb = this.data.emb, norm = this.data.norm, nb = [];
    for (let i = 0; i < P.n; i++) {
      const o = this.bufRow[i] * D;
      let s = 0;
      for (let d = 0; d < D; d++) s += x[d] * emb[o + d];
      s /= norm[this.bufRow[i]] || 1;
      if (nb.length < 5 || s > nb[nb.length - 1].sim) {
        nb.push({ i, sim: s });
        nb.sort((a, b) => (b.sim - a.sim) || (a.i - b.i));
        if (nb.length > 5) nb.pop();
      }
    }
    const neighbours = nb.map(({ i, sim }) => ({
      text: this.data.texts ? this.data.texts[this.bufRow[i]] : '', intent: this.bufY[i], sim, row: this.bufRow[i],
    }));
    // The stream's rule is the confidence gate alone. For a typed message one more thing is asked: is it at least
    // as close to something learned as (nearly all of) the checked requests the small model got right?
    const simThreshold = this.fam && g.open && Number.isFinite(g.nu) ? g.nu : null;
    let reason = 'confident';
    if (!g.open) reason = 'gate-shut';
    else if (!(conf >= g.tau)) reason = 'not-confident';
    else if (this.fam && !(nearestSim !== null && nearestSim >= g.nu)) reason = 'unfamiliar';
    return {
      route: reason === 'confident' ? 'small' : 'big', reason, conf, threshold: g.open ? g.tau : null, gateOpen: g.open,
      nearestSim: this.fam ? nearestSim : (neighbours.length ? neighbours[0].sim : null), simThreshold, top, neighbours,
    };
  }
}
