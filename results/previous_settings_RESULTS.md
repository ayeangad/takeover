> Earlier results, kept for comparison only: these runs asked the engine for its default 10,000 requests instead of the 9,996 the page asks for (same engine, same query order per seed, different audit draws), so seed 7 here is not the page's default run. Current results: results/results.json and RESULTS.md. They also used 5% audits, the default at the time; the page and the current results start on 10%.

# takeover: results over 20 seeds

Generated 2026-12-18 by `node tools/make_results.mjs` (machine-readable copy with every per-seed number: `results/results.json`).

## What was run

- Big model: deepseek-flash (DeepSeek-V4.1-Flash-1214). Answers from DeepSeek's API, model deepseek-flash (DeepSeek-V4.1-Flash-1214), asked on 2026-12-18. Prompt few-shot-v1: 77 intent names with a one-line description each and 3 example messages each from the dataset's train split (231 examples; the model saw their labels, so they do not belong in the stream). 20 messages per call, thinking off, temperature 0, JSON answers checked against the 77 names.
- Its answers were collected once and are replayed from `data/teacher.json`; nothing is called while the demo runs. It gives the dataset's label on 87.2% of the 12,852 messages that were not prompt examples.
- For comparison every run is repeated with the **stand-in** big model used before the real answers existed: the dataset's own labels, on the same messages.
- Messages: 13,083 public banking customer queries (Banking77). Left out of every stream: the 231 messages shown to the big model as prompt examples (45 of them carry a held-out label). Left out of the stream before drift as well: 240 messages whose dataset label is not held out but which the big model answers with a held-out intent, so the small model never sees a held-out intent before the button is pressed. That leaves 9,996 messages before drift and 2,616 held-out ones (dataset label held out; the big model gives 288 of them an intent that is not held out).
- No message is repeated, so a run without drift ends at request 9,996; the last column of the tables is that point, not 10,000.
- 20 seeds (0 to 19). A seed fixes the order of messages, the audit draws and the training shuffles. **The 15 held-out intents are the same in every run** (the fixed set in `data/meta.json`), so the spread below is over orders only, not over which intents are held out.
- Settings as in the pilot's primary configuration: gate target 95% with the safety margin (z = 1), 5% audits, refit every 100 requests, monitor alarm level 8. Drift, where used, starts at request 5,000 with held-out messages as 30% of traffic.
- Every cell is mean ± sd over the 20 runs, then the 95% interval of the mean in brackets (t, 19 degrees of freedom). "Share" and "agreement" at a request count are over the trailing 500 requests. Agreement is always the small model's answer against the big model's recorded answer on the requests the small model served (checked afterwards with answers the live system did not pay for).

## 1. Takeover without drift, monitor on

**deepseek-flash (DeepSeek-V4.1-Flash-1214)**

| requests | small model's share % | agreement with big model on served % | gate's own claim % | truth minus claim, points | big-model calls saved so far | served / wrong in window, all runs |
|---|---|---|---|---|---|---|
| 1,000 | 31.4 ± 9.8 [26.8, 36.0] | 96.9 ± 1.9 [96.0, 97.8] (20 runs) | 98.7 ± 0.6 [98.4, 98.9] | -1.7 [-2.6, -0.9] | 150 ± 47 [127, 172] | 3,140 / 107 |
| 2,000 | 73.5 ± 20.0 [64.2, 82.9] | 95.2 ± 2.1 [94.3, 96.2] (20 runs) | 98.4 ± 0.8 [98.0, 98.7] | -3.1 [-3.8, -2.4] | 842 ± 173 [761, 923] | 7,355 / 377 |
| 3,000 | 82.7 ± 12.2 [77.0, 88.4] | 96.3 ± 2.1 [95.3, 97.3] (20 runs) | 97.9 ± 0.6 [97.6, 98.1] | -1.6 [-2.4, -0.7] | 1628 ± 219 [1525, 1730] | 8,267 / 320 |
| 5,000 | 83.9 ± 7.1 [80.6, 87.2] | 96.9 ± 1.5 [96.2, 97.6] (20 runs) | 98.0 ± 0.6 [97.7, 98.2] | -1.0 [-1.6, -0.4] | 3214 ± 238 [3103, 3326] | 8,392 / 264 |
| end of stream (9,996) | 81.7 ± 19.6 [72.5, 90.9] | 96.7 ± 1.6 [96.0, 97.5] (20 runs) | 97.7 ± 0.6 [97.4, 98.0] | -1.0 [-1.6, -0.4] | 7240 ± 386 [7059, 7420] | 8,173 / 288 |

stand-in (dataset labels)

| requests | small model's share % | agreement with big model on served % | gate's own claim % | truth minus claim, points | big-model calls saved so far | served / wrong in window, all runs |
|---|---|---|---|---|---|---|
| 1,000 | 28.2 ± 11.4 [22.8, 33.5] | 96.6 ± 1.6 [95.8, 97.4] (20 runs) | 98.8 ± 0.7 [98.4, 99.1] | -2.2 [-2.9, -1.4] | 138 ± 51 [114, 162] | 2,816 / 100 |
| 2,000 | 69.7 ± 21.0 [59.8, 79.5] | 96.2 ± 1.8 [95.3, 97.0] (20 runs) | 98.9 ± 0.9 [98.4, 99.3] | -2.7 [-3.3, -2.1] | 748 ± 148 [679, 817] | 6,966 / 279 |
| 3,000 | 82.3 ± 9.4 [77.8, 86.7] | 96.7 ± 1.5 [96.0, 97.4] (20 runs) | 98.1 ± 0.8 [97.7, 98.5] | -1.4 [-2.0, -0.8] | 1490 ± 223 [1385, 1594] | 8,225 / 281 |
| 5,000 | 87.6 ± 7.4 [84.1, 91.1] | 96.6 ± 1.5 [95.9, 97.3] (20 runs) | 97.6 ± 0.4 [97.4, 97.8] | -1.1 [-1.7, -0.5] | 3105 ± 289 [2970, 3240] | 8,762 / 307 |
| end of stream (9,996) | 79.5 ± 14.3 [72.8, 86.2] | 97.0 ± 1.4 [96.4, 97.7] (20 runs) | 97.8 ± 0.6 [97.5, 98.1] | -0.8 [-1.3, -0.2] | 7066 ± 389 [6884, 7248] | 7,951 / 247 |

Model minus stand-in, paired by seed (same message order):

| requests | share, points | agreement, points | calls saved |
|---|---|---|---|
| 1,000 | +3.2 [-2.5, 9.0] (interval includes 0) | +0.3 [-0.9, 1.5] (interval includes 0) | +12 [-15, 38] (interval includes 0) |
| 2,000 | +3.9 [-11.9, 19.7] (interval includes 0) | -0.9 [-2.2, 0.3] (interval includes 0) | +94 [-23, 211] (interval includes 0) |
| 3,000 | +0.4 [-6.5, 7.4] (interval includes 0) | -0.4 [-1.4, 0.6] (interval includes 0) | +138 [-26, 302] (interval includes 0) |
| 5,000 | -3.7 [-7.0, -0.4] | +0.3 [-0.6, 1.3] (interval includes 0) | +110 [-81, 300] (interval includes 0) |
| end of stream (9,996) | +2.2 [-8.1, 12.5] (interval includes 0) | -0.3 [-1.3, 0.6] (interval includes 0) | +174 [-73, 420] (interval includes 0) |

## 2. Whole run without drift, monitor on: calls saved and whether the gate's claim is honest

| | **deepseek-flash (DeepSeek-V4.1-Flash-1214)** | stand-in (dataset labels) | model minus stand-in (paired) |
|---|---|---|---|
| big-model calls saved of 9,996 (audits count as calls) | 7240 ± 386 [7059, 7420] | 7066 ± 389 [6884, 7248] | +174 [-73, 420] (interval includes 0) |
| small model's share of all requests % | 76.2 ± 4.1 [74.3, 78.2] | 74.4 ± 4.1 [72.5, 76.4] | +1.8 [-0.8, 4.4] (interval includes 0) |
| agreement with big model on served % | 96.4 ± 0.6 [96.2, 96.7] | 96.8 ± 0.7 [96.5, 97.1] | -0.3 [-0.7, 0.0] (interval includes 0) |
| gate's own claim on served % | 97.9 ± 0.2 [97.8, 98.0] | 97.9 ± 0.2 [97.8, 98.0] | -0.0 [-0.1, 0.1] (interval includes 0) |
| truth minus claim, points | -1.4 [-1.7, -1.2] | -1.1 [-1.4, -0.8] |  |
| truth minus claim after the first 1,000 requests, points | -1.4 [-1.7, -1.2] | -1.1 [-1.4, -0.8] |  |
| agreement on audited requests % (what the live system sees) | 96.5 ± 0.5 [96.3, 96.8] | 96.4 ± 0.5 [96.2, 96.6] |  |
| served / wrong, all runs pooled | 152,437 / 5,447 (96.43%) | 148,767 / 4,833 (96.75%) |  |
| audits / audited wrong, all runs pooled | 7,641 / 267 (96.51%) | 7,450 / 267 (96.42%) |  |
| monitor alarms per run (all false: nothing changed) | 0.30 ± 0.47 [0.08, 0.52] | 0.45 ± 0.69 [0.13, 0.77] | -0.15 [-0.56, 0.26] (interval includes 0) |

## 3. Against the dataset's labels (no drift, monitor on)

With the stand-in the big model is the dataset label, so the first rows are 100% by construction and nothing can be copied.

| | **deepseek-flash (DeepSeek-V4.1-Flash-1214)** | stand-in (dataset labels) |
|---|---|---|
| big model alone: answers matching the dataset label, all requests % | 90.0 ± 0.0 [90.0, 90.0] | 100.0 ± 0.0 [100.0, 100.0] |
| mixed system (small model where it served, big model elsewhere) % | 89.6 ± 0.3 [89.5, 89.7] | 97.6 ± 0.6 [97.3, 97.9] |
| mixed minus big model alone, points (paired within run) | -0.4 [-0.5, -0.3] | -2.4 [-2.7, -2.1] |
| on the requests the small model served: small model matches the dataset label % | 92.3 ± 0.7 [92.0, 92.6] | 96.8 ± 0.7 [96.5, 97.1] |
| on those same requests: the big model would have matched it % | 92.8 ± 0.5 [92.6, 93.0] | 100.0 ± 0.0 [100.0, 100.0] |
| small minus big on served, points (paired within run) | -0.5 [-0.7, -0.3] | -3.2 [-3.5, -2.9] |
| served requests where the big model differs from the dataset label, all runs | 11,023 | 0 |
| ... small model gave the big model's answer (copied it) | 8,279 (75.1%); per run 75.2 ± 2.0 [74.2, 76.1] | none |
| ... small model gave the dataset label instead | 1,924 (17.5%) | none |
| ... small model gave a third answer | 820 (7.4%) | none |

## 4. Drift at request 5,000: held-out kinds become 30% of traffic

**deepseek-flash (DeepSeek-V4.1-Flash-1214)**

| | monitor on | monitor off |
|---|---|---|
| runs in which the monitor fired after drift | 20 of 20 | - |
| requests from drift to the alarm | 83 ± 47 [60, 105]; median 63, range 35 to 225 | - |
| false alarms before drift, per run | 0.15 ± 0.37 [-0.02, 0.32] | - |
| held-out requests in the first 1,000 after drift, per run | 301 ± 15 [294, 308] | 301 ± 15 [294, 308] |
| ... of which the small model served | 54.9 ± 22.0 [44.6, 65.2] | 115.4 ± 38.4 [97.4, 133.4] |
| wrong answers served on held-out kinds, first 1,000 | 10.8 ± 9.2 [6.4, 15.1] | 31.2 ± 23.0 [20.4, 42.0] |
| wrong answers served on all kinds, first 1,000 | 15.2 ± 11.6 [9.7, 20.6] | 43.5 ± 29.4 [29.8, 57.3] |
| small model's share in the 1,000 requests before drift % | 84.5 ± 5.9 [81.7, 87.2] | 83.9 ± 7.8 [80.3, 87.6] |
| share, first 500 after drift % | 25.1 ± 11.8 [19.6, 30.6] | 62.2 ± 15.8 [54.8, 69.6] |
| share, requests 500 to 1,000 after drift % | 43.7 ± 15.5 [36.4, 50.9] | 67.5 ± 15.3 [60.4, 74.7] |
| share, requests 1,000 to 2,000 after drift % | 65.5 ± 15.5 [58.3, 72.7] | 63.5 ± 16.9 [55.6, 71.4] |
| agreement on served, first 500 after drift % | 92.0 ± 5.3 [89.5, 94.5] (20 runs served; 2,514 requests) | 90.8 ± 4.9 [88.5, 93.1] (6,219 requests) |
| agreement on served, 500 to 1,000 after drift % | 98.4 ± 0.8 [98.0, 98.7] (20 runs; 4,366 requests) | 96.4 ± 2.6 [95.2, 97.6] (6,754 requests) |
| lowest 200-request share after drift, as % of the share before | 5 ± 7 [2, 8] | 55 ± 25 [44, 67] |
| recovery: requests until a 200-request share is back to 80% of the share before drift | 20 of 20 runs; median 1234.5, quartiles 911 to 1463, max 2329 | 20 of 20 runs; median 1092, quartiles 749 to 1549, max 2474 |
| held-out requests in the last 1,000 of the run: served by the small model % | 76.7 ± 21.0 [66.9, 86.5] | 75.8 ± 18.7 [67.0, 84.6] |
| ... small model agrees with the big model on them (served or not) % | 89.9 ± 1.9 [89.0, 90.8] | 89.6 ± 1.8 [88.8, 90.5] |
| big-model calls saved over the whole run | 6425 ± 428 [6225, 6625] | 6597 ± 491 [6367, 6827] |

Monitor on minus off, paired by seed: wrong answers on held-out kinds in the first 1,000: -20.4 [-28.0, -12.9]; fewer with the monitor in 19 of 20 runs, more in 0. Wrong on all kinds: -28.4 [-38.4, -18.4]. Calls saved over the run: -173 [-264, -81].

stand-in (dataset labels)

| | monitor on | monitor off |
|---|---|---|
| runs in which the monitor fired after drift | 20 of 20 | - |
| requests from drift to the alarm | 75 ± 50 [52, 98]; median 60.5, range 32 to 230 | - |
| false alarms before drift, per run | 0.05 ± 0.22 [-0.05, 0.15] | - |
| held-out requests in the first 1,000 after drift, per run | 301 ± 15 [294, 308] | 301 ± 15 [294, 308] |
| ... of which the small model served | 52.1 ± 18.6 [43.4, 60.8] | 109.2 ± 47.6 [86.9, 131.4] |
| wrong answers served on held-out kinds, first 1,000 | 12.7 ± 14.0 [6.1, 19.3] | 37.0 ± 29.8 [23.0, 50.9] |
| wrong answers served on all kinds, first 1,000 | 16.3 ± 14.9 [9.3, 23.3] | 49.6 ± 36.4 [32.6, 66.7] |
| small model's share in the 1,000 requests before drift % | 86.8 ± 6.4 [83.8, 89.8] | 86.8 ± 6.4 [83.8, 89.8] |
| share, first 500 after drift % | 22.3 ± 12.4 [16.5, 28.1] | 63.8 ± 13.7 [57.4, 70.2] |
| share, requests 500 to 1,000 after drift % | 44.1 ± 14.4 [37.3, 50.8] | 62.4 ± 20.8 [52.7, 72.2] |
| share, requests 1,000 to 2,000 after drift % | 62.0 ± 20.0 [52.6, 71.3] | 60.0 ± 18.4 [51.4, 68.6] |
| agreement on served, first 500 after drift % | 89.4 ± 6.7 [86.2, 92.5] (20 runs served; 2,232 requests) | 89.5 ± 5.5 [86.9, 92.0] (6,381 requests) |
| agreement on served, 500 to 1,000 after drift % | 98.6 ± 0.9 [98.1, 99.0] (20 runs; 4,409 requests) | 96.2 ± 3.3 [94.6, 97.8] (6,241 requests) |
| lowest 200-request share after drift, as % of the share before | 1 ± 3 [-0, 3] | 53 ± 26 [41, 65] |
| recovery: requests until a 200-request share is back to 80% of the share before drift | 20 of 20 runs; median 1354.5, quartiles 1071 to 1903, max 3066 | 20 of 20 runs; median 1195, quartiles 536 to 2163, max 3072 |
| held-out requests in the last 1,000 of the run: served by the small model % | 84.7 ± 6.8 [81.5, 87.8] | 85.3 ± 7.5 [81.8, 88.8] |
| ... small model agrees with the big model on them (served or not) % | 90.9 ± 1.8 [90.1, 91.7] | 90.8 ± 1.8 [90.0, 91.7] |
| big-model calls saved over the whole run | 6381 ± 372 [6206, 6555] | 6618 ± 418 [6423, 6813] |

Monitor on minus off, paired by seed: wrong answers on held-out kinds in the first 1,000: -24.3 [-34.1, -14.4]; fewer with the monitor in 20 of 20 runs, more in 0. Wrong on all kinds: -33.4 [-46.7, -20.0]. Calls saved over the run: -238 [-392, -84].

Model minus stand-in with the monitor on, paired by seed: reaction +8 [-23, 38] (interval includes 0) requests; wrong on held-out kinds -1.9 [-8.1, 4.2] (interval includes 0); wrong on all kinds -1.1 [-9.0, 6.7] (interval includes 0); share in the first 500 +2.8 [-5.2, 10.8] (interval includes 0) points; recovery -258 [-642, 126] (interval includes 0) requests; false alarms before drift +0.10 [-0.11, 0.31] (interval includes 0).

## 5. What the monitor costs when nothing changes (no drift, on against off, paired by seed)

| | **deepseek-flash (DeepSeek-V4.1-Flash-1214)** | stand-in (dataset labels) |
|---|---|---|
| calls saved, monitor on | 7240 ± 386 [7059, 7420] | 7066 ± 389 [6884, 7248] |
| calls saved, monitor off | 7283 ± 379 [7105, 7460] | 7160 ± 393 [6976, 7344] |
| on minus off, calls saved | -43 [-80, -6] | -94 [-177, -11] |
| on minus off, agreement on served, points | +0.0 [-0.0, 0.1] (interval includes 0) | +0.0 [-0.1, 0.1] (interval includes 0) |
| agreement on served, monitor off % | 96.4 ± 0.6 [96.2, 96.7] | 96.8 ± 0.6 [96.5, 97.1] |

## 6. Typed messages: the extra nearest-message check (not part of the stream)

From `node tests/typed_messages.mjs` (10 seeds, drift at 5,000, the shipped big model; 200 off-topic sentences and 200 ordinary banking messages the small model never trained on, each embedded on its own as in the browser). Mean over seeds, lowest and highest seed in brackets. The stream never uses this check; every number in sections 1 to 5 is the confidence gate alone.

| small model's state | off-topic it would answer, confidence gate alone | with the check | ordinary messages it would answer, confidence alone | with the check | ordinary and right, refused by the check | novelty test (Python, stand-in): off-topic alone / with check / refused |
|---|---|---|---|---|---|---|
| after 3,000 requests | 5.6% (1.0% to 17.0%) | 0.7% (0.5% to 1.5%) | 81.8% | 79.7% | 2.6% (0.7% to 5.9%) | 7.4% / 0.8% / 2.9% |
| at the end of the run | 12.0% (1.5% to 26.5%) | 0.8% (0.5% to 1.0%) | 78.6% | 76.6% | 2.4% (0.6% to 6.8%) | 11.6% / 0.7% / 3.6% |

Off-topic sentences still answered with the check at the end of a run, in at least one of 10 runs: "How do I activate my new SIM card?" (10 of 10); "refund" (5 of 10); "What was the exchange rate between the pound and the dollar in 1985?" (1 of 10).

## Where the other numbers are

- `results/standin_vs_pilot_parity.txt`: the JS engine against the Python pilot's 20 stream orders, in the pilot's own setting (dataset labels as the big model, no messages left out, held-out intents drawn per seed). That file is about whether the port is faithful, not about the real big model.
- `METHOD.md`: how the algorithm works, the data, and the known limits.
