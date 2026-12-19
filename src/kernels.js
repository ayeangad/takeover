// takeover: the three inner loops of the small model (scores, gradient row, Adam step) on float32 rows.
//
// Two implementations with identical results, bit for bit:
//   'wasm-simd'  WebAssembly SIMD (tools/kernels.wat, assembled into kernels.wasm.js); about 10x faster
//   'js'         plain JS doing the same float32 operations in the same order (used if SIMD is missing)
// tests/kernels.mjs checks that they agree exactly. Pure module: no DOM, no fetch.
//
// Both work on one block of memory; alloc() hands out byte offsets into it.
// Author: Angad Sankhla

import { KERNELS_WASM_BASE64 } from './kernels.wasm.js';

const ROW = 384;
const f = Math.fround;
let compiled;                       // undefined = not tried yet, null = not available

function wasmModule() {
  if (compiled !== undefined) return compiled;
  try {
    const bin = typeof atob === 'function'
      ? Uint8Array.from(atob(KERNELS_WASM_BASE64), (c) => c.charCodeAt(0))
      : Uint8Array.from(Buffer.from(KERNELS_WASM_BASE64, 'base64'));
    compiled = new WebAssembly.Module(bin);
  } catch (e) {
    compiled = null;
  }
  return compiled;
}

function jsKernels(buffer) {
  const F = new Float32Array(buffer), I = new Int32Array(buffer);
  function dot(a, b) {
    let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, s5 = 0, s6 = 0, s7 = 0;
    let s8 = 0, s9 = 0, s10 = 0, s11 = 0, s12 = 0, s13 = 0, s14 = 0, s15 = 0;
    for (let e = a + ROW; a < e; a += 16, b += 16) {
      s0 = f(s0 + f(F[a] * F[b])); s1 = f(s1 + f(F[a + 1] * F[b + 1]));
      s2 = f(s2 + f(F[a + 2] * F[b + 2])); s3 = f(s3 + f(F[a + 3] * F[b + 3]));
      s4 = f(s4 + f(F[a + 4] * F[b + 4])); s5 = f(s5 + f(F[a + 5] * F[b + 5]));
      s6 = f(s6 + f(F[a + 6] * F[b + 6])); s7 = f(s7 + f(F[a + 7] * F[b + 7]));
      s8 = f(s8 + f(F[a + 8] * F[b + 8])); s9 = f(s9 + f(F[a + 9] * F[b + 9]));
      s10 = f(s10 + f(F[a + 10] * F[b + 10])); s11 = f(s11 + f(F[a + 11] * F[b + 11]));
      s12 = f(s12 + f(F[a + 12] * F[b + 12])); s13 = f(s13 + f(F[a + 13] * F[b + 13]));
      s14 = f(s14 + f(F[a + 14] * F[b + 14])); s15 = f(s15 + f(F[a + 15] * F[b + 15]));
    }
    const t0 = f(f(s0 + s4) + f(s8 + s12)), t1 = f(f(s1 + s5) + f(s9 + s13));
    const t2 = f(f(s2 + s6) + f(s10 + s14)), t3 = f(f(s3 + s7) + f(s11 + s15));
    return f(f(t0 + t1) + f(t2 + t3));
  }
  return {
    logits(W, b, x, z, act, na) {
      W >>= 2; b >>= 2; x >>= 2; z >>= 2; act >>= 2;
      for (let q = 0; q < na; q++) {
        const k = I[act + q];
        F[z + k] = f(dot(W + k * ROW, x) + F[b + k]);
      }
    },
    gradRow(g, G, stride, X, B) {
      g >>= 2; G >>= 2; X >>= 2;
      for (let d = 0; d < ROW; d++) F[g + d] = 0;
      for (let i = 0; i < B; i++, G += stride, X += ROW) {
        const c = F[G];
        if (c === 0) continue;
        for (let d = 0; d < ROW; d++) F[g + d] = f(F[g + d] + f(c * F[X + d]));
      }
    },
    maxDot(x, store, n) {
      x >>= 2; store >>= 2;
      let best = -1;
      for (let i = 0; i < n; i++, store += ROW) { const d = dot(store, x); if (d > best) best = d; }
      return best;
    },
    adamRow(w, m, v, g, a, c1, c2, eps) {
      w >>= 2; m >>= 2; v >>= 2; g >>= 2;
      a = f(a); c1 = f(c1); c2 = f(c2); eps = f(eps);
      for (let d = 0; d < ROW; d++) {
        const gd = F[g + d];
        const md = f(F[m + d] + f(c1 * f(gd - F[m + d])));
        F[m + d] = md;
        const vd = f(F[v + d] + f(c2 * f(f(gd * gd) - F[v + d])));
        F[v + d] = vd;
        F[w + d] = f(F[w + d] - f(f(a * md) / f(f(Math.sqrt(vd)) + eps)));
      }
    },
  };
}

/**
 * A fresh block of memory plus the kernels that work on it.
 * pages: memory size in 64 KiB pages (20 is enough for the small model; the engine asks for more when it
 * also keeps the learned messages there for the nearest-message check).
 * Returns {kind, buffer, alloc(bytes) -> byte offset, logits, gradRow, adamRow, maxDot}.
 */
export function makeKernels({ forceJs = false, pages = 20 } = {}) {
  const mod = forceJs ? null : wasmModule();
  let buffer, fns, kind;
  if (mod) {
    const memory = new WebAssembly.Memory({ initial: Math.max(20, pages) });
    const inst = new WebAssembly.Instance(mod, { env: { memory } });
    buffer = memory.buffer;
    fns = inst.exports;
    kind = 'wasm-simd';
  } else {
    buffer = new ArrayBuffer(Math.max(20, pages) * 65536);
    fns = jsKernels(buffer);
    kind = 'js';
  }
  let top = 64;
  return {
    kind, buffer, forceJs,
    alloc(bytes) {
      const p = top;
      top = (top + bytes + 63) & ~63;
      if (top > buffer.byteLength) throw new Error('kernel memory is full');
      return p;
    },
    logits: fns.logits, gradRow: fns.gradRow, adamRow: fns.adamRow, maxDot: fns.maxDot,
  };
}

// exp(x) for x <= 0 from +, -, * only, so every JS engine gives the same bits (Math.exp may differ in
// the last place between engines, which would let two browsers drift apart on the same seed).
const LN2_HI = 6.93147180369123816490e-01, LN2_LO = 1.90821492927058770002e-10, INV_LN2 = 1.44269504088896338700;
const POW2 = new Float64Array(1100);
POW2[0] = 1;
for (let i = 1; i < POW2.length; i++) POW2[i] = POW2[i - 1] * 0.5;
const C2 = 1 / 2, C3 = 1 / 6, C4 = 1 / 24, C5 = 1 / 120, C6 = 1 / 720, C7 = 1 / 5040, C8 = 1 / 40320,
  C9 = 1 / 362880, C10 = 1 / 3628800, C11 = 1 / 39916800, C12 = 1 / 479001600, C13 = 1 / 6227020800;

export function expNeg(x) {
  if (!(x > -700)) return 0;
  const k = Math.round(x * INV_LN2);
  const r = (x - k * LN2_HI) - k * LN2_LO;
  const p = 1 + r * (1 + r * (C2 + r * (C3 + r * (C4 + r * (C5 + r * (C6 + r * (C7 + r * (C8 + r * (C9 + r * (C10 + r * (C11 + r * (C12 + r * C13))))))))))));
  return p * POW2[-k];
}

// log(x) for x > 0, again from +, -, *, / only (same reason). x = m * 2^k with m in [sqrt(1/2), sqrt(2)),
// log(m) = 2 atanh((m - 1) / (m + 1)) by its series.
const LN2 = 0.6931471805599453;
export function logPos(x) {
  if (!(x > 0) || x === Infinity) return NaN;
  let k = 0;
  while (x >= 1.4142135623730951) { x *= 0.5; k++; }
  while (x < 0.7071067811865476) { x *= 2; k--; }
  const z = (x - 1) / (x + 1), w = z * z;
  const series = 1 + w * (1 / 3 + w * (1 / 5 + w * (1 / 7 + w * (1 / 9 + w * (1 / 11 + w * (1 / 13 + w * (1 / 15 + w * (1 / 17 + w * (1 / 19 + w / 21)))))))));
  return 2 * z * series + k * LN2;
}
