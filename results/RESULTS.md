# takeover: results over 20 seeds

Generated 2026-12-18 by `node tools/make_results.mjs` (machine-readable copy with every per-seed number: `results/results.json`).

## What was run

- Big model: deepseek-flash (DeepSeek-V4.1-Flash-1214). Answers from DeepSeek's API, model deepseek-flash (DeepSeek-V4.1-Flash-1214), asked on 2026-12-18. Prompt few-shot-v1: 77 intent names with a one-line description each and 3 example messages each from the dataset's train split (231 examples; the model saw their labels, so they do not belong in the stream). 20 messages per call, thinking off, temperature 0, JSON answers checked against the 77 names.
- Its answers were collected once and are replayed from `data/teacher.json`; nothing is called while the demo runs. It gives the dataset's label on 87.2% of the 12,852 messages that were not prompt examples.
- For comparison every run is repeated with the **stand-in** big model used before the real answers existed: the dataset's own labels, on the same messages.
- Messages: 13,083 public banking customer queries (Banking77). Left out of every stream: the 231 messages shown to the big model as prompt examples (45 of them carry a held-out label). Left out of the stream before drift as well: 240 messages whose dataset label is not held out but which the big model answers with a held-out intent, so the small model never sees a held-out intent before the button is pressed. That leaves 9,996 messages before drift and 2,616 held-out ones (dataset label held out; the big model gives 288 of them an intent that is not held out).
- No message is repeated, so a run without drift ends at request 9,996; the last column of the tables is that point, not 10,000.
- Every run is set up exactly as the page's worker sets it up (`src/run_options.js`): the run with seed 7, the monitor on and 10% audits is the run the page shows by default, request for request (`tests/results_match_page.mjs`). Each run's fingerprint is in `results/results.json` (`perSeed[].digest`).
- 20 seeds (0 to 19). A seed fixes the order of messages, the audit draws and the training shuffles. **The 15 held-out intents are the same in every run** (the fixed set in `data/meta.json`), so the spread below is over orders only, not over which intents are held out.
- Settings: the page's defaults. Gate target 95% with the safety margin (z = 1), **10% audits**, refit every 100 requests, monitor alarm level 8; apart from the audit rate these are the pilot's primary configuration. The pilot and the first results used 5% audits; 10% was chosen for the demo after results at several rates had been seen (section 7, which puts the 5% figures beside these). Drift, where used, starts at request 5,000 with held-out messages as 30% of traffic.
- Every cell is mean ± sd over the 20 runs, then the 95% interval of the mean in brackets (t, 19 degrees of freedom). "Share" and "agreement" at a request count are over the trailing 500 requests. Agreement is always the small model's answer against the big model's recorded answer on the requests the small model served (checked afterwards with answers the live system did not pay for).

## 1. Takeover without drift, monitor on

**deepseek-flash (DeepSeek-V4.1-Flash-1214)**

| requests | small model's share % | agreement with big model on served % | gate's own claim % | truth minus claim, points | big-model calls saved so far | served / wrong in window, all runs |
|---|---|---|---|---|---|---|
| 1,000 | 43.5 ± 15.7 [36.2, 50.9] | 96.2 ± 1.9 [95.3, 97.1] (20 runs) | 98.5 ± 0.4 [98.3, 98.6] | -2.3 [-3.2, -1.4] | 196 ± 69 [164, 228] | 4,353 / 177 |
| 2,000 | 83.4 ± 12.4 [77.6, 89.2] | 95.8 ± 1.6 [95.0, 96.5] (20 runs) | 97.6 ± 0.5 [97.4, 97.8] | -1.8 [-2.5, -1.2] | 904 ± 125 [845, 962] | 8,340 / 362 |
| 3,000 | 87.7 ± 6.9 [84.4, 90.9] | 95.9 ± 1.6 [95.1, 96.6] (20 runs) | 96.9 ± 0.3 [96.8, 97.1] | -1.1 [-1.8, -0.4] | 1689 ± 166 [1611, 1766] | 8,765 / 369 |
| 5,000 | 88.3 ± 7.9 [84.6, 92.0] | 95.9 ± 1.3 [95.3, 96.6] (20 runs) | 97.0 ± 0.6 [96.7, 97.3] | -1.0 [-1.6, -0.5] | 3266 ± 179 [3182, 3349] | 8,833 / 365 |
| end of stream (9,996) | 88.6 ± 7.4 [85.1, 92.0] | 96.4 ± 1.6 [95.7, 97.2] (20 runs) | 96.9 ± 0.4 [96.7, 97.0] | -0.4 [-1.1, 0.2] (interval includes 0) | 7318 ± 223 [7213, 7423] | 8,857 / 324 |

stand-in (dataset labels)

| requests | small model's share % | agreement with big model on served % | gate's own claim % | truth minus claim, points | big-model calls saved so far | served / wrong in window, all runs |
|---|---|---|---|---|---|---|
| 1,000 | 40.6 ± 11.8 [35.1, 46.1] | 95.6 ± 1.9 [94.7, 96.5] (20 runs) | 98.3 ± 0.5 [98.1, 98.5] | -2.7 [-3.6, -1.8] | 185 ± 48 [163, 208] | 4,057 / 183 |
| 2,000 | 78.4 ± 12.7 [72.4, 84.3] | 96.0 ± 1.8 [95.1, 96.8] (20 runs) | 97.8 ± 0.6 [97.5, 98.1] | -1.8 [-2.5, -1.1] | 833 ± 148 [763, 902] | 7,836 / 331 |
| 3,000 | 86.6 ± 5.6 [84.0, 89.2] | 96.1 ± 1.5 [95.4, 96.8] (20 runs) | 96.9 ± 0.2 [96.8, 97.0] | -0.7 [-1.4, -0.1] | 1602 ± 171 [1522, 1682] | 8,660 / 340 |
| 5,000 | 88.8 ± 4.5 [86.7, 91.0] | 96.4 ± 1.2 [95.9, 97.0] (20 runs) | 96.8 ± 0.2 [96.7, 96.9] | -0.4 [-0.9, 0.1] (interval includes 0) | 3177 ± 178 [3094, 3260] | 8,884 / 322 |
| end of stream (9,996) | 86.4 ± 9.5 [82.0, 90.8] | 96.3 ± 1.4 [95.7, 97.0] (20 runs) | 96.9 ± 0.2 [96.8, 97.0] | -0.5 [-1.2, 0.1] (interval includes 0) | 7163 ± 202 [7069, 7257] | 8,639 / 326 |

Model minus stand-in, paired by seed (same message order):

| requests | share, points | agreement, points | calls saved |
|---|---|---|---|
| 1,000 | +3.0 [-2.4, 8.3] (interval includes 0) | +0.6 [-0.9, 2.0] (interval includes 0) | +11 [-12, 34] (interval includes 0) |
| 2,000 | +5.0 [-2.2, 12.3] (interval includes 0) | -0.2 [-0.9, 0.5] (interval includes 0) | +71 [8, 134] |
| 3,000 | +1.1 [-3.4, 5.5] (interval includes 0) | -0.3 [-1.2, 0.7] (interval includes 0) | +87 [3, 171] |
| 5,000 | -0.5 [-4.6, 3.6] (interval includes 0) | -0.5 [-1.3, 0.4] (interval includes 0) | +89 [-16, 193] (interval includes 0) |
| end of stream (9,996) | +2.2 [-1.9, 6.2] (interval includes 0) | +0.1 [-0.8, 1.0] (interval includes 0) | +155 [24, 286] |

## 2. Whole run without drift, monitor on: calls saved and whether the gate's claim is honest

| | **deepseek-flash (DeepSeek-V4.1-Flash-1214)** | stand-in (dataset labels) | model minus stand-in (paired) |
|---|---|---|---|
| big-model calls saved of 9,996 (audits count as calls) | 7318 ± 223 [7213, 7423] | 7163 ± 202 [7069, 7257] | +155 [24, 286] |
| small model's share of all requests % | 81.3 ± 2.5 [80.2, 82.5] | 79.7 ± 2.4 [78.5, 80.8] | +1.7 [0.3, 3.1] |
| agreement with big model on served % | 96.1 ± 0.6 [95.8, 96.3] | 96.3 ± 0.5 [96.1, 96.6] | -0.2 [-0.6, 0.1] (interval includes 0) |
| gate's own claim on served % | 97.0 ± 0.1 [97.0, 97.1] | 97.0 ± 0.1 [97.0, 97.1] | +0.0 [-0.1, 0.1] (interval includes 0) |
| truth minus claim, points | -0.9 [-1.2, -0.7] | -0.7 [-0.9, -0.5] |  |
| truth minus claim after the first 1,000 requests, points | -0.9 [-1.1, -0.6] | -0.6 [-0.9, -0.4] |  |
| agreement on audited requests % (what the live system sees) | 96.1 ± 0.3 [96.0, 96.3] | 96.1 ± 0.3 [95.9, 96.2] |  |
| served / wrong, all runs pooled | 162,612 / 6,380 (96.08%) | 159,237 / 5,863 (96.32%) |  |
| audits / audited wrong, all runs pooled | 16,252 / 627 (96.14%) | 15,974 / 630 (96.06%) |  |
| monitor alarms per run (all false: nothing changed) | 0.40 ± 0.68 [0.08, 0.72] | 0.15 ± 0.37 [-0.02, 0.32] | +0.25 [-0.09, 0.59] (interval includes 0) |
| times the gate shut per run (open to shut: a recalibration with no threshold, or an alarm while open; nothing changes in these runs) | 2.05 ± 1.32 [1.43, 2.67]; 41 in all, 28 of them by request 2,200, 8 by an alarm; runs with none: 1 | 1.75 ± 1.16 [1.21, 2.29]; 35 in all, 30 of them by request 2,200, 3 by an alarm; runs with none: 2 | +0.30 [-0.45, 1.05] (interval includes 0) |
| over-cautious stretches per run (gate open, share 20 points or more under the 500 requests before; definition in section 7) | 0.10 ± 0.31 [-0.04, 0.24]; 2 in all, in 2 of 20 runs; 200 requests inside them | 0.45 ± 0.69 [0.13, 0.77]; 9 in all, in 7 of 20 runs; 1,492 requests inside them | -0.35 [-0.66, -0.04] |

## 3. Against the dataset's labels (no drift, monitor on)

With the stand-in the big model is the dataset label, so the first rows are 100% by construction and nothing can be copied.

| | **deepseek-flash (DeepSeek-V4.1-Flash-1214)** | stand-in (dataset labels) |
|---|---|---|
| big model alone: answers matching the dataset label, all requests % | 90.0 ± 0.0 [90.0, 90.0] | 100.0 ± 0.0 [100.0, 100.0] |
| mixed system (small model where it served, big model elsewhere) % | 89.5 ± 0.2 [89.4, 89.7] | 97.1 ± 0.5 [96.8, 97.3] |
| mixed minus big model alone, points (paired within run) | -0.4 [-0.6, -0.3] | -2.9 [-3.2, -2.7] |
| on the requests the small model served: small model matches the dataset label % | 91.8 ± 0.6 [91.6, 92.1] | 96.3 ± 0.5 [96.1, 96.6] |
| on those same requests: the big model would have matched it % | 92.4 ± 0.4 [92.2, 92.6] | 100.0 ± 0.0 [100.0, 100.0] |
| small minus big on served, points (paired within run) | -0.5 [-0.7, -0.4] | -3.7 [-3.9, -3.4] |
| served requests where the big model differs from the dataset label, all runs | 12,424 | 0 |
| ... small model gave the big model's answer (copied it) | 9,213 (74.2%); per run 74.3 ± 2.3 [73.2, 75.4] | none |
| ... small model gave the dataset label instead | 2,281 (18.4%) | none |
| ... small model gave a third answer | 930 (7.5%) | none |

## 4. Drift at request 5,000: held-out kinds become 30% of traffic

**deepseek-flash (DeepSeek-V4.1-Flash-1214)**

| | monitor on | monitor off |
|---|---|---|
| runs in which the monitor fired after drift | 20 of 20 | - |
| requests from drift to the alarm | 83 ± 37 [65, 100]; median 71.5, range 37 to 163 | - |
| false alarms before drift, per run | 0.15 ± 0.37 [-0.02, 0.32] | - |
| held-out requests in the first 1,000 after drift, per run | 301 ± 15 [294, 308] | 301 ± 15 [294, 308] |
| ... of which the small model served | 73.2 ± 18.1 [64.7, 81.6] | 136.6 ± 26.8 [124.0, 149.1] |
| wrong answers served on held-out kinds, first 1,000 | 14.5 ± 9.3 [10.2, 18.8] | 43.5 ± 19.2 [34.5, 52.4] |
| wrong answers served on all kinds, first 1,000 | 20.4 ± 10.1 [15.6, 25.1] | 59.9 ± 24.1 [48.6, 71.2] |
| small model's share in the 1,000 requests before drift % | 87.3 ± 6.7 [84.1, 90.4] | 89.2 ± 3.8 [87.4, 91.0] |
| share, first 500 after drift % | 28.2 ± 7.6 [24.7, 31.8] | 72.2 ± 6.7 [69.1, 75.3] |
| share, requests 500 to 1,000 after drift % | 57.3 ± 10.3 [52.4, 62.1] | 72.2 ± 5.8 [69.5, 74.9] |
| share, requests 1,000 to 2,000 after drift % | 72.7 ± 6.0 [69.8, 75.5] | 74.4 ± 5.4 [71.9, 77.0] |
| agreement on served, first 500 after drift % | 89.6 ± 6.6 [86.5, 92.7] (20 runs served; 2,821 requests) | 87.8 ± 4.3 [85.8, 89.8] (7,219 requests) |
| agreement on served, 500 to 1,000 after drift % | 98.1 ± 0.9 [97.7, 98.6] (20 runs; 5,726 requests) | 96.0 ± 1.7 [95.3, 96.8] (7,222 requests) |
| lowest 200-request share after drift, as % of the share before | 9 ± 6 [6, 12] | 70 ± 8 [66, 74] |
| recovery: requests until a 200-request share is back to 80% of the share before drift | 20 of 20 runs; median 1124.5, quartiles 918 to 1510, max 1928 | 20 of 20 runs; median 682.5, quartiles 434 to 1364, max 2377 |
| held-out requests in the last 1,000 of the run: served by the small model % | 85.2 ± 6.5 [82.2, 88.3] | 84.4 ± 5.5 [81.8, 87.0] |
| ... small model agrees with the big model on them (served or not) % | 89.6 ± 1.7 [88.8, 90.5] | 89.5 ± 1.8 [88.7, 90.3] |
| big-model calls saved over the whole run | 6617 ± 229 [6510, 6725] | 6904 ± 218 [6801, 7006] |

Monitor on minus off, paired by seed: wrong answers on held-out kinds in the first 1,000: -28.9 [-35.5, -22.4]; fewer with the monitor in 20 of 20 runs, more in 0. Wrong on all kinds: -39.5 [-48.3, -30.8]. Calls saved over the run: -286 [-330, -242].

stand-in (dataset labels)

| | monitor on | monitor off |
|---|---|---|
| runs in which the monitor fired after drift | 20 of 20 | - |
| requests from drift to the alarm | 71 ± 27 [58, 83]; median 67.5, range 35 to 144 | - |
| false alarms before drift, per run | 0.00 ± 0.00 [0.00, 0.00] | - |
| held-out requests in the first 1,000 after drift, per run | 301 ± 15 [294, 308] | 301 ± 15 [294, 308] |
| ... of which the small model served | 65.5 ± 21.4 [55.5, 75.5] | 121.7 ± 41.8 [102.1, 141.2] |
| wrong answers served on held-out kinds, first 1,000 | 13.2 ± 7.1 [9.9, 16.5] | 40.5 ± 21.5 [30.4, 50.5] |
| wrong answers served on all kinds, first 1,000 | 18.4 ± 9.3 [14.0, 22.7] | 55.0 ± 29.0 [41.5, 68.6] |
| small model's share in the 1,000 requests before drift % | 87.9 ± 4.6 [85.8, 90.0] | 87.9 ± 4.6 [85.8, 90.0] |
| share, first 500 after drift % | 25.3 ± 9.6 [20.8, 29.7] | 66.2 ± 15.1 [59.2, 73.3] |
| share, requests 500 to 1,000 after drift % | 52.6 ± 12.3 [46.8, 58.3] | 66.3 ± 18.7 [57.6, 75.1] |
| share, requests 1,000 to 2,000 after drift % | 70.3 ± 10.2 [65.5, 75.1] | 71.4 ± 9.7 [66.8, 75.9] |
| agreement on served, first 500 after drift % | 89.1 ± 6.1 [86.2, 91.9] (20 runs served; 2,527 requests) | 88.0 ± 4.4 [85.9, 90.1] (6,622 requests) |
| agreement on served, 500 to 1,000 after drift % | 98.2 ± 1.0 [97.7, 98.7] (20 runs; 5,255 requests) | 96.1 ± 2.5 [94.8, 97.3] (6,632 requests) |
| lowest 200-request share after drift, as % of the share before | 8 ± 10 [3, 13] | 63 ± 19 [54, 72] |
| recovery: requests until a 200-request share is back to 80% of the share before drift | 20 of 20 runs; median 1268, quartiles 1070 to 1524, max 2378 | 20 of 20 runs; median 987.5, quartiles 670 to 1697, max 3307 |
| held-out requests in the last 1,000 of the run: served by the small model % | 87.1 ± 5.0 [84.7, 89.4] | 86.7 ± 5.4 [84.2, 89.2] |
| ... small model agrees with the big model on them (served or not) % | 90.8 ± 1.7 [90.0, 91.6] | 90.6 ± 1.7 [89.8, 91.4] |
| big-model calls saved over the whole run | 6501 ± 188 [6413, 6589] | 6717 ± 249 [6601, 6834] |

Monitor on minus off, paired by seed: wrong answers on held-out kinds in the first 1,000: -27.3 [-36.3, -18.2]; fewer with the monitor in 20 of 20 runs, more in 0. Wrong on all kinds: -36.7 [-49.2, -24.2]. Calls saved over the run: -216 [-297, -134].

Model minus stand-in with the monitor on, paired by seed: reaction +12 [-6, 30] (interval includes 0) requests; wrong on held-out kinds +1.3 [-3.5, 6.1] (interval includes 0); wrong on all kinds +2.0 [-3.7, 7.7] (interval includes 0); share in the first 500 +2.9 [-2.1, 8.0] (interval includes 0) points; recovery -89 [-341, 162] (interval includes 0) requests; false alarms before drift +0.15 [-0.02, 0.32] (interval includes 0).

## 5. What the monitor costs when nothing changes (no drift, on against off, paired by seed)

| | **deepseek-flash (DeepSeek-V4.1-Flash-1214)** | stand-in (dataset labels) |
|---|---|---|
| calls saved, monitor on | 7318 ± 223 [7213, 7423] | 7163 ± 202 [7069, 7257] |
| calls saved, monitor off | 7351 ± 220 [7248, 7454] | 7174 ± 210 [7075, 7272] |
| on minus off, calls saved | -33 [-61, -5] | -11 [-44, 22] (interval includes 0) |
| on minus off, agreement on served, points | -0.0 [-0.1, 0.0] (interval includes 0) | -0.0 [-0.1, 0.0] (interval includes 0) |
| agreement on served, monitor off % | 96.1 ± 0.6 [95.8, 96.4] | 96.4 ± 0.5 [96.1, 96.6] |

## 6. Typed messages: the extra nearest-message check (not part of the stream)

From `node tests/typed_messages.mjs` (10 seeds, drift at 5,000, the shipped big model; 200 off-topic sentences and 200 ordinary banking messages the small model never trained on, each embedded on its own as in the browser). Mean over seeds, lowest and highest seed in brackets. The stream never uses this check; every number in sections 1 to 5 is the confidence gate alone.

| small model's state | off-topic it would answer, confidence gate alone | with the check | ordinary messages it would answer, confidence alone | with the check | ordinary and right, refused by the check | novelty test (Python, stand-in): off-topic alone / with check / refused |
|---|---|---|---|---|---|---|
| after 3,000 requests | 14.4% (6.5% to 23.5%) | 1.0% (0.5% to 1.5%) | 91.7% | 89.3% | 2.6% (1.1% to 6.0%) | 7.4% / 0.8% / 2.9% |
| at the end of the run | 21.5% (14.0% to 40.0%) | 0.9% (0.5% to 1.5%) | 87.8% | 85.5% | 2.4% (0.6% to 5.3%) | 11.6% / 0.7% / 3.6% |

Off-topic sentences still answered with the check at the end of a run, in at least one of 10 runs: "How do I activate my new SIM card?" (10 of 10); "refund" (8 of 10); "What was the exchange rate between the pound and the dollar in 1985?" (1 of 10).

## 7. The Audits switch: 10% (the default) against 5%

**deepseek-flash (DeepSeek-V4.1-Flash-1214)**, the same 20 seeds and settings; the only change is the audit rate (an audited answer weighs 10 in the gate at 10% and 20 at 5%). The 10% column repeats the figures of sections 1 to 5. Difference: 10% minus 5%, paired by seed, with the 95% interval of the mean.

How the default came about: the design was first tested at 5%, the rate fixed before any results (the pilot's). A sweep of rates on these seeds (`results/audit_rate_sweep.md`) then showed that 10% saves as many calls with fewer shuts and far fewer over-cautious stretches, at about half a point lower agreement, and the demo was set to start on 10%: a setting chosen after seeing those results, not a pre-set test that was passed. In the earlier gate investigation (`results/gate_investigation.md`) 10% audits did not meet the rule fixed in advance: shuts fell 45% where 50% was required.

Definitions. A full shut is the gate going from open to shut (a recalibration that finds no threshold, or a monitor alarm while it is open); a shut at the very last request is not counted. An over-cautious stretch starts at a block of 100 requests whose share is 20 points or more under the share of the 500 requests before it, with the gate open at the start of the block and no alarm in it; that 500-request share is then held fixed and the stretch runs until a block is back within 10 points of it, or the gate shuts, an alarm fires or the run ends.

| | 10% audits (default) | 5% audits | 10% minus 5% (paired) |
|---|---|---|---|
| **no drift:** full shuts per run | 2.05 ± 1.32 [1.43, 2.67] (41 in all) | 2.95 ± 1.47 [2.26, 3.64] (59 in all) | -0.90 [-1.78, -0.02]; seeds where 10% is better / same / worse: 11 / 4 / 5 |
| ... of them by request 2,200, all runs | 28 | 39 | -0.55 [-1.11, 0.01] (interval includes 0) per run |
| over-cautious stretches per run | 0.10 ± 0.31 [-0.04, 0.24] (2 in all, in 2 of 20 runs) | 0.75 ± 0.79 [0.38, 1.12] (15 in all, in 11 of 20 runs) | -0.65 [-1.03, -0.27]; seeds 9 / 11 / 0 |
| requests inside over-cautious stretches per run | 10 ± 31 [-4, 24] | 370 ± 568 [104, 636] | -360 [-628, -92] |
| big-model calls saved of 9,996 (audits count as calls) | 7318 ± 223 [7213, 7423] | 7283 ± 267 [7158, 7408] | +35 [-117, 187] (interval includes 0); seeds 10 / 0 / 10 |
| audits per run | 813 ± 39 [794, 831] | 384 ± 28 [371, 397] | +428 [413, 444] |
| small model's share of all requests % | 81.3 ± 2.5 [80.2, 82.5] | 76.7 ± 2.9 [75.4, 78.0] | +4.6 [3.0, 6.3] points |
| share at 3,000 (trailing 500) % | 87.7 ± 6.9 [84.4, 90.9] | 85.6 ± 7.5 [82.1, 89.1] | +2.1 [-1.0, 5.1] (interval includes 0) points |
| agreement with big model on served % | 96.09 ± 0.55 [95.83, 96.35]; runs under 95%: 0 | 96.57 ± 0.60 [96.29, 96.85]; runs under 95%: 1 | -0.48 [-0.81, -0.14] points; seeds 7 / 0 / 13 |
| agreement at 3,000 (trailing 500) % | 95.9 ± 1.6 [95.1, 96.6] | 96.3 ± 1.4 [95.6, 97.0] | -0.4 [-1.2, 0.4] (interval includes 0) points |
| gate's claim minus the agreement delivered, points | +0.93 [0.69, 1.17] | +1.31 [1.03, 1.59] | -0.38 [-0.67, -0.08] |
| mixed system matching the dataset label, all requests % | 89.54 ± 0.25 [89.43, 89.66] | 89.66 ± 0.23 [89.55, 89.77] | -0.12 [-0.22, -0.03] points |
| big model alone matching the dataset label % | 89.99 ± 0.00 [89.99, 89.99] | 89.99 ± 0.00 [89.99, 89.99] | same requests |
| monitor alarms per run (all false: nothing changed) | 0.40 ± 0.68 [0.08, 0.72] | 0.40 ± 0.60 [0.12, 0.68] | +0.00 [-0.40, 0.40] (interval includes 0) |
| **drift at 5,000:** requests from drift to the alarm | 83 ± 37 [65, 100] (20 of 20 runs) | 95 ± 50 [72, 118] (20 of 20 runs) | -12 [-36, 12] (interval includes 0) |
| wrong answers served on held-out kinds, first 1,000 | 14.5 ± 9.3 [10.2, 18.8] | 14.6 ± 10.9 [9.4, 19.7] | -0.1 [-4.7, 4.6] (interval includes 0) |
| wrong answers served on all kinds, first 1,000 | 20.4 ± 10.1 [15.6, 25.1] | 19.4 ± 12.7 [13.5, 25.3] | +0.9 [-4.4, 6.3] (interval includes 0) |
| full shuts per run not caused by an alarm after drift | 2.60 ± 0.99 [2.13, 3.07] | 3.55 ± 1.39 [2.90, 4.20] | -0.95 [-1.75, -0.15] |
| wrong answers served on held-out kinds, first 1,000, monitor off | 43.5 ± 19.2 [34.5, 52.4] | 37.5 ± 24.4 [26.1, 48.9] |  |
| ... monitor on minus off, paired by seed | -28.9 [-35.5, -22.4]; fewer with the monitor in 20 of 20 runs | -22.9 [-30.7, -15.2]; fewer with the monitor in 19 of 20 runs |  |
| big-model calls saved over the whole run | 6617 ± 229 [6510, 6725] | 6570 ± 268 [6444, 6695] | +48 [-65, 160] (interval includes 0) |
| agreement with big model on served, whole run % | 96.30 ± 0.56 [96.04, 96.57] | 96.64 ± 0.63 [96.34, 96.94] | -0.34 [-0.59, -0.09] points |

The page's default run (seed 7, 10% audits, no drift; fingerprint 927f875a): the gate shuts 2 times, has 0 over-cautious stretches and saves 7,408 calls at 96.06% agreement. The same seed with the switch at 5% (fingerprint f19f7096): it shuts 5 times, has 1 over-cautious stretch (700 requests) and saves 6,886 calls at 97.25% agreement. This seed flatters 10%: its gain of 522 calls is number 3 of the 20 seeds, where the mean is +35 [-117, 187] (interval includes 0).

An earlier check of the same two rates with drift at request 3,000 and per-seed detail: `results/audit_rate_check.md`. Rates up to 40%: `results/audit_rate_sweep.md`.

## Where the other numbers are

- `results/standin_vs_pilot_parity.txt`: the JS engine against the Python pilot's 20 stream orders, in the pilot's own setting (dataset labels as the big model, no messages left out, held-out intents drawn per seed). That file is about whether the port is faithful, not about the real big model.
- `METHOD.md`: how the algorithm works, the data, and the known limits.
