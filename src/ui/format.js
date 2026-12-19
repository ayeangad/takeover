// Number and name formatting. Every function returns a readable string for any input,
// so the page can never show NaN, undefined or an empty value.

const DASH = '\u2014';

export function isNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

export function num(v) {
  return isNum(v) ? Math.round(v).toLocaleString('en-US') : DASH;
}

export function pct(v, digits = 0) {
  if (!isNum(v)) return DASH;
  const clamped = Math.min(1, Math.max(0, v));
  return (clamped * 100).toFixed(digits) + '%';
}

// A percentage that is never rounded up: 99.96% reads "99.9%", not "100%".
// Whole numbers up to 99%, one decimal above that (more only when asked for).
export function sure(v, digits) {
  if (!isNum(v)) return DASH;
  const c = Math.min(1, Math.max(0, v));
  if (c >= 0.99995) return '>99.9%';                 // as sure as the arithmetic can say; never a flat 100%
  const d = digits != null ? digits : (c > 0.99 ? 1 : 0);
  if (d === 0) return (c > 0.99 && c < 1 ? 99 : Math.round(c * 100)) + '%';
  const f = 10 ** d;
  return (Math.floor(c * 100 * f + 1e-7) / f).toFixed(d) + '%';
}

// Two percentages that are being compared ("only 98.8% sure, it answers at 99.1% or more"):
// printed with enough decimals that different numbers never read the same.
export function surePair(a, b) {
  if (!isNum(a) || !isNum(b)) return [sure(a), sure(b)];
  let d = Math.max(a, b) > 0.99 ? 1 : 0;
  let sa = sure(a, d), sb = sure(b, d);
  while (sa === sb && a !== b && d < 3) { d += 1; sa = sure(a, d); sb = sure(b, d); }
  return [sa, sb];
}

// a probability for one answer: no flat 100% or 0% for values that are only close
export function chance(v) {
  if (!isNum(v)) return DASH;
  if (v > 0.99) return sure(v, 1);
  if (v > 0 && v < 0.0005) return '<0.1%';
  if (v > 0 && v < 0.01) return (v * 100).toFixed(1) + '%';
  return pct(v);
}

export function ratio(part, whole, digits = 0) {
  return isNum(part) && isNum(whole) && whole > 0 ? pct(part / whole, digits) : DASH;
}

export function intentLabel(intents, id) {
  const name = intents && Number.isInteger(id) ? intents[id] : null;
  if (typeof name !== 'string' || !name) return 'unknown category';
  return name.replace(/_/g, ' ').toLowerCase();
}

export function plural(n, one, many) {
  return n === 1 ? one : many;
}
