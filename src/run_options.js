// The one place that says how the engine is set up for a run of the demo.
//
// src/worker.js (the page), tools/make_results.mjs and tests/typed_messages.mjs (the measured runs) and the
// tests that replay the page's run all build their Engine options here, so a measured run with seed s is
// the run the page shows for ?seed=s, request for request. tests/results_match_page.mjs fails if they ever
// differ.
//
// Why it matters: the engine draws one random number per requested request before it draws the audits.
// Asking for 10,000 requests (the engine's own default, of which 9,996 exist) instead of the 9,996 the
// page asks for keeps the order of queries but changes every audit draw: a different run.
//
// Author: Angad Sankhla

/**
 * The page's Audits switch: the share of the small model's answers that is also sent to the big model.
 * The demo starts on 10%. The design was first tested at 5% (the engine's own default, fixed before any
 * results); 10% was chosen for the demo after a sweep of rates had been seen (METHOD.md, "The audit rate").
 */
export const DEFAULT_AUDIT = 0.1;
export const AUDIT_RATES = [DEFAULT_AUDIT, 0.05];
const ENGINE_AUDIT = 0.05;      // what src/engine.js uses when it is not told

/**
 * Engine options for a run of the demo.
 *   seed     order of queries, audit draws, training shuffles
 *   monitor  the page's Monitor switch
 *   audit    the page's Audits switch: 0.1 (default) or 0.05. The draws are the same at both rates, so every
 *            answer audited at 5% is also audited at 10% for as long as the two runs route alike
 *   nStream  requests in a run without a traffic change: `nStream` in data/meta.json (9,996 with the shipped data)
 *   driftAt  optional: the traffic changes when exactly this many requests have been shown (on the page the
 *            button does this through engine.setDrift, which gives the same run)
 */
export function demoRunOptions({ seed = 0, monitor = true, nStream, driftAt = null, audit = DEFAULT_AUDIT } = {}) {
  if (!Number.isInteger(nStream) || nStream <= 0) throw new Error('demoRunOptions needs nStream, the stream length in data/meta.json');
  if (!AUDIT_RATES.includes(audit)) throw new Error(`audit rate must be one of ${AUDIT_RATES.join(', ')}; got ${audit}`);
  const opts = { seed, monitor, T: nStream, familiarity: true };
  if (audit !== ENGINE_AUDIT) opts.audit = audit;        // at 5% the options are exactly what they were before the switch existed
  if (driftAt !== null && driftAt !== undefined) opts.driftAt = driftAt;
  return opts;
}

/** Requests in a run of the Python pilot. Only the pilot-parity tests ask the engine for this many. */
export const PILOT_REQUESTS = 10000;
