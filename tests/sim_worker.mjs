// One simulated run per message, in a worker thread, so 20-seed jobs can use a few cores.
// Used by tests/statistical.mjs and tools/make_results.mjs through runPool() in tests/lib.mjs.
// Author: Angad Sankhla
import { parentPort } from 'node:worker_threads';
import { Engine, BLOCK } from '../src/engine.js';
import { loadData } from './lib.mjs';

const cache = new Map();
const dataFor = (teacher) => { if (!cache.has(teacher)) cache.set(teacher, loadData({ teacher }).data); return cache.get(teacher); };
export const CHECK = [500, 1000, 2000, 3000, 5000, 10000];

/**
 * Over-cautious stretches: the gate stays open but the small model's share drops a long way.
 * A stretch starts at a block of 100 requests whose share is 20 points or more under the share of the 500
 * requests before it, with the gate open at the start of the block and no alarm in it. That 500-request share
 * is then held fixed, and the stretch runs until a block is back within 10 points of it (or the gate shuts, an
 * alarm fires, or the run ends). Same definition as results/audit_rate_check.md.
 */
export function overCautious(e) {
  const T = e.t, DROP = 0.20, BACK = 0.10, REF = 500, B = [];
  for (let lo = 0; lo < T; lo += BLOCK) {
    const hi = Math.min(T, lo + BLOCK), g = e.gateAt(lo);           // the gate in force at the start of the block
    B.push({ lo, hi, served: e.cServed[hi] - e.cServed[lo], ok: g.open && !g.alarm && !e.alarms.some((a) => a >= lo && a < hi) });
  }
  const share = (b) => b.served / (b.hi - b.lo);
  const out = [];
  let cur = null;
  for (let i = 0; i < B.length; i++) {
    const b = B[i];
    if (cur) {
      if (!b.ok || share(b) > cur.ref - BACK) { out.push(cur); cur = null; }
      else { cur.end = b.hi; cur.low = Math.min(cur.low, share(b)); }
    }
    if (!cur && b.ok && b.lo >= REF) {
      let s = 0;
      for (let j = i - REF / BLOCK; j < i; j++) s += B[j].served;
      const ref = s / REF;
      if (share(b) <= ref - DROP + 1e-12) cur = { start: b.lo, end: b.hi, ref, low: share(b) };
    }
  }
  if (cur) out.push(cur);
  return out;
}

/** Everything the reports need from one finished run. D = drift point or null. */
export function metrics(e, D) {
  const data = e.data, T = e.t;
  const bigRight = new Uint8Array(T);
  for (let t = 0; t < T; t++) bigRight[t] = data.teacher[e.row[t]] === data.gold[e.row[t]] ? 1 : 0;
  const win = (lo, hi) => {
    lo = Math.max(0, Math.min(lo, T)); hi = Math.max(lo, Math.min(hi, T));
    const served = e.cServed[hi] - e.cServed[lo], wrong = e.cWrong[hi] - e.cWrong[lo];
    let es = 0, en = 0;
    for (let t = lo; t < hi; t++) if (e.served[t] && !Number.isNaN(e.est[t])) { es += e.est[t]; en++; }
    return { n: hi - lo, served, wrong, share: hi > lo ? served / (hi - lo) : null, agreement: served ? 1 - wrong / served : null, claimed: en ? es / en : null };
  };
  const out = { end: T, digest: e.digest(T), checkpoints: {} };   // digest: fingerprint of every request of the run
  for (const c of CHECK) {
    const at = Math.min(c, T);
    out.checkpoints[c] = { at, ...win(at - 500, at), bigCalls: e.cBig[at], saved: at - e.cBig[at], cumShare: e.cServed[at] / at,
      cumAgreement: e.cServed[at] ? 1 - e.cWrong[at] / e.cServed[at] : null };
  }
  // whole run
  let served = 0, smallRightServed = 0, bigRightServed = 0, bigRightAll = 0, mixedRight = 0;
  let bigWrongServed = 0, copied = 0, smallGold = 0, other = 0, estSum = 0, estN = 0;
  for (let t = 0; t < T; t++) {
    bigRightAll += bigRight[t];
    if (e.served[t]) {
      served++; smallRightServed += e.agreeGold[t]; bigRightServed += bigRight[t]; mixedRight += e.agreeGold[t];
      if (!Number.isNaN(e.est[t])) { estSum += e.est[t]; estN++; }
      if (!bigRight[t]) { bigWrongServed++; if (e.agree[t]) copied++; else if (e.agreeGold[t]) smallGold++; else other++; }
    } else mixedRight += bigRight[t];
  }
  // The gate going from open to shut: a recalibration that finds no threshold, or a monitor alarm while it was
  // open. A shut at the very last request is not counted (no request follows it). "Real" = an alarm after drift.
  const shuts = e.events.filter((x) => (x.kind === 'gate-shut' || (x.kind === 'alarm' && x.info && x.info.gateWasOpen)) && x.n < T);
  const realShut = (x) => x.kind === 'alarm' && D !== null && D !== undefined && x.n > D;
  const cautious = overCautious(e);
  out.whole = {
    requests: T, served, wrongServed: e.cWrong[T], bigCalls: e.cBig[T], saved: T - e.cBig[T], audits: e.cAud[T], auditedWrong: e.cAudWrong[T],
    share: served / T, agreement: served ? 1 - e.cWrong[T] / served : null, claimed: estN ? estSum / estN : null,
    auditedAgreement: e.cAud[T] ? 1 - e.cAudWrong[T] / e.cAud[T] : null,
    alarms: e.alarms.length, labels: e.serve.n,
    gateShuts: shuts.length, gateShutsBy2200: shuts.filter((x) => x.n <= 2200).length, gateShutsByAlarm: shuts.filter((x) => x.kind === 'alarm').length,
    gateShutsNotReal: shuts.filter((x) => !realShut(x)).length,
    overCautious: cautious.length, overCautiousRequests: cautious.reduce((a, s) => a + (s.end - s.start), 0),
    accBigAlone: bigRightAll / T, accMixed: mixedRight / T,
    accSmallOnServed: served ? smallRightServed / served : null, accBigOnServed: served ? bigRightServed / served : null,
    bigWrongServed, copied, smallGold, otherWrong: other,
    copyRate: bigWrongServed ? copied / bigWrongServed : null, goldRate: bigWrongServed ? smallGold / bigWrongServed : null,
  };
  out.after1000 = win(1000, T);
  if (D !== null && D !== undefined) {
    let wrongNew = 0, wrongAll = 0, newReq = 0, newServed = 0;
    for (let t = D; t < Math.min(T, D + 1000); t++) {
      if (e.isNew[t]) { newReq++; if (e.served[t]) newServed++; }
      if (e.served[t] && !e.agree[t]) { wrongAll++; if (e.isNew[t]) wrongNew++; }
    }
    const after = e.alarms.filter((a) => a >= D);
    const pre = win(D - 1000, D).share;
    // share recovery, as the pilot defines it: tr(k) = share over [k, k+200); find the trough in the 1,000 requests
    // after drift; recovery = end of the first window at or after the trough whose share is >= 80% of the
    // run's own share over the 1,000 requests before drift, counted from drift
    const tr = (k) => (e.cServed[k + 200] - e.cServed[k]) / 200;
    let trough = D, minShare200 = Infinity;
    for (let k = D; k < D + 1000 && k + 200 <= T; k++) if (tr(k) < minShare200) { minShare200 = tr(k); trough = k; }
    let recovery = null;
    if (pre > 0) for (let k = trough; k + 200 <= T; k++) if (tr(k) >= 0.8 * pre) { recovery = k + 200 - D; break; }
    let newLate = 0, newLateServed = 0, newLateAgree = 0;
    for (let t = Math.max(D, T - 1000); t < T; t++) if (e.isNew[t]) { newLate++; if (e.served[t]) newLateServed++; if (e.agree[t]) newLateAgree++; }
    out.drift = {
      at: D, reaction: after.length ? after[0] - D : null, alarmsAfter: after.length, falseAlarmsBefore: e.alarms.filter((a) => a < D).length,
      wrongNew1000: wrongNew, wrongAll1000: wrongAll, newRequests1000: newReq, newServed1000: newServed,
      shareBefore: pre, share_0_500: win(D, D + 500).share, share_500_1000: win(D + 500, D + 1000).share, share_1000_2000: win(D + 1000, D + 2000).share,
      agreement_0_500: win(D, D + 500).agreement, agreement_500_1000: win(D + 500, D + 1000).agreement,
      served_0_500: win(D, D + 500).served, served_500_1000: win(D + 500, D + 1000).served,
      dip: pre > 0 ? minShare200 / pre : null, recovery,
      newLast1000: newLate, newLast1000ServedShare: newLate ? newLateServed / newLate : null, newLast1000Agree: newLate ? newLateAgree / newLate : null,
    };
  }
  return out;
}

if (parentPort) {
  parentPort.on('message', (task) => {
    try {
      const e = new Engine(dataFor(task.teacher), task.opts);
      e.run();
      parentPort.postMessage({ id: task.id, result: metrics(e, task.opts.driftAt ?? null) });
    } catch (err) {
      parentPort.postMessage({ id: task.id, error: String(err && err.stack || err) });
    }
  });
}
