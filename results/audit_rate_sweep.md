> Copy of a sweep of audit rates, 5% to 40% (made in `/tmp/takeover-auditsweep/` on 2026-12-19, which is not kept); unchanged below this line. It used the page worker's exact engine options (`src/run_options.js`) on seeds 0 to 19; its traffic-change runs at 15% to 40% stop at request 4,000, and the change is at request 3,000. Paths such as `out/` refer to that folder. It was written while 5% was the page's default: "the default run" in it is seed 7 at 5% (fingerprint `f19f7096`); the page now starts on 10%.

# Audit rate sweep: 5%, 10%, 15%, 20%, 30%, 40%

Author: Angad Sankhla. Made 2026-12-19 in `/tmp/takeover-auditsweep/`; nothing in the project folder was touched. Seeds 0 to 19.

## Table for a chart

Means over seeds 0 to 19, no traffic change, 9,996 requests per run.

| audit rate | calls saved | shuts per run | stretches per run |
|---|---|---|---|
| 5% | 7,283 | 2.95 | 0.75 |
| 10% | 7,318 | 2.05 | 0.10 |
| 15% | 7,070 | 1.10 | 0.05 |
| 20% | 6,707 | 0.70 | 0.05 |
| 30% | 5,971 | 0.15 | 0.05 |
| 40% | 5,163 | 0.25 | 0.00 |

## Answer in short

- **10% is not too low. It saves the most big-model calls**: 7,318 of 9,996 on average, level with 5% (7,283; difference 35 [-117, 187], inside noise; each wins 10 of the 20 seeds). Every rate above 10% saves fewer, outside noise, in 18 to 20 of 20 seeds.
- **What 30% and 40% cost against 10%**: 30% saves 1,348 fewer calls per run [1,242 to 1,453] (5,971; the saving falls from 73% of requests to 60%). 40% saves 2,155 fewer [2,039 to 2,271] (5,163; 52%). The reason is arithmetic: audits go from 813 per run to 2,562 and 3,452, and the small model's share only rises from 81.3% to 85.4% and 86.2%, which gives back about 400 and 480 calls. 15% costs 249 calls [156 to 341], 20% costs 611 [505 to 717].
- **Where the gate stops being jumpy**, two answers:
  - *Dips with the gate open* (over-cautious stretches) are gone from 10% up: 15 in 20 runs at 5%, then 2, 1, 1, 1, 0. No rate above 10% differs from 10% on this.
  - *Full shuts* keep falling up to 30% and then stop: 2.95 per run at 5%, 2.05 at 10%, 1.10 at 15%, 0.70 at 20%, 0.15 at 30%, 0.25 at 40%. At 30% and 40%, 17 and 16 of the 20 runs have no shut at all. Against 10%: 15% is about one shut fewer per run (-0.95 [-1.60, -0.30], a leaning: it does not survive the allowance for 55 comparisons); 20%, 30% and 40% are clearly fewer. 40% is no better than 30%.
  - Most of the shuts left at 10% are early: 28 of 41 by request 2,200.
- **Quality drifts down a little as the rate goes up.** Agreement with the big model on what the small model served: 96.09% at 10%, 95.94% at 15% (same within noise), 95.86% at 20% (borderline: the interval ends at zero), 95.66% at 30% and 95.50% at 40% (both lower, outside noise; one 30% run ends at 94.93%, under the 95% target). Mixed-system accuracy: 89.54% at 10%, 89.36% at 30% and 89.30% at 40% (lower, outside noise), 15% and 20% the same.
- **Traffic change at request 3,000**: reaction time is the same at every rate (72 to 83 requests, all intervals include zero). Wrong answers on new kinds in the first 1,000 requests rise from 11.7 at 10% to 13.5, 14.4, 15.3 and 16.6; only 40% is outside noise (+5.0 [1.3, 8.6]), and that one does not survive the allowance for 55 comparisons.
- **The demo's default run (seed 7)**: shuts 5, 2, 1, 1, 0, 0; stretches 1, 0, 0, 0, 0, 0; calls saved 6,886, 7,408, 6,961, 6,697, 5,908, 5,164 (at 5%, 10%, 15%, 20%, 30%, 40%).
- **Reading**: stay at 10%. If the early shuts matter more than calls, 15% is the next step (249 calls, 3% of the saving, for about one shut fewer per run). 30% to 40% buys an almost shut-free gate for 18% to 29% of the saving and slightly lower agreement.

## How it was run

- Scripts copied from `/tmp/takeover-audit10/` (`run1.mjs`, `queue.sh`, `analyse.mjs`), with the same copy of `src/`, `data/`, `tests/lib.mjs` and `tests/sim_worker.mjs` (checksums in `SHAS.txt`). `src/engine.js`, `src/kernels.js` and the data in the project folder had the same checksums as that copy when this was run; `src/run_options.js` and `src/worker.js` in the project had since gained the 5%/10% switch, which this run does not use. Node 26.15, WebAssembly kernels.
- Engine options: `demoRunOptions({ seed, monitor: true, nStream: 9996 })`, which gives `{"seed":7,"monitor":true,"T":9996,"familiarity":true}`; for any rate but 5% the only addition is `audit: <rate>`. The traffic change is `driftAt: 3000` through the same function.
- **Check first: the default run (seed 7, 5%) was run again here and ends with 6,886 big-model calls saved** (3,110 calls, 7,244 served by the small model, 199 disagreeing). Its fingerprint of every request (`f19f7096`) and its list of gate events are identical to the run stored in `/tmp/takeover-audit10/out/`.
- **Runs taken over, not repeated**: since that check shows the same code gives the same run, the 81 finished runs in `/tmp/takeover-audit10/out/` (5% and 10%, seeds 0 to 19, with and without the traffic change; seed 7 at 15%) were copied in. New here: 15%, 20%, 30% and 40%, 159 runs, plus one repeated in full (see section 1).
- **Traffic-change runs at 15% to 40% stop at request 4,000**, with the same options (`T: 9996`), so they are the first 4,000 requests of the full run; reaction time and wrong answers in the first 1,000 requests after the change need no more. Checked on seed 0 at 10%: the stopped run and the stored full run give the same reaction time (91), wrong on new kinds (19) and wrong on all kinds (24).
- One process per run, up to five at a time, each started only when 25% or more memory was free (`queue.sh`, `queue.log`). The 159 new runs took 11 minutes (03:17 to 03:28).

## Definitions (as in `/tmp/takeover-audit10/RESULTS.md`)

- **Full shut**: the gate goes from open to shut, by a recalibration that finds no threshold or by a monitor alarm while it is open. A shut at the very last request of a run is not counted.
- **Over-cautious stretch**: starts at a block of 100 requests whose share is 20 points or more under the share of the 500 requests before it, with the gate open at the start of the block and no alarm in it. That 500-request share is then held fixed, and the stretch runs until a block is back within 10 points of it (or the gate shuts, an alarm fires, or the run ends).
- **Calls saved**: requests minus big-model calls; audits count as calls.
- **Agreement on served**: small model's answer equals the big model's recorded answer, over everything the small model served in the run.
- **Mixed-system accuracy**: the answer the user got (small model's where it served, big model's elsewhere) equals the dataset's label, over all requests. The big model alone scores 89.99% on the same messages at every rate.
- **Reaction time**: requests from the traffic change to the first monitor alarm. **Wrong on new kinds**: answers the small model served on held-out kinds that disagree with the big model, in the 1,000 requests after the change.

## 1. Each rate, seeds 0 to 19

Cells: mean ± sd over the runs (lowest to highest). Rows up to the false alarms: no traffic change. The last three: traffic change at request 3,000.

| measure | 5% | 10% | 15% | 20% | 30% | 40% |
|---|---|---|---|---|---|---|
| big-model calls saved (of 9,996) | 7283 ± 267 (6706 to 7857) | 7318 ± 223 (6681 to 7673) | 7070 ± 115 (6875 to 7409) | 6707 ± 101 (6501 to 6902) | 5971 ± 66 (5851 to 6085) | 5163 ± 65 (5019 to 5281) |
| audits per run (each is one big-model call) | 384 ± 28 (329 to 434) | 813 ± 39 (739 to 878) | 1246 ± 37 (1164 to 1318) | 1674 ± 35 (1603 to 1732) | 2562 ± 47 (2502 to 2666) | 3452 ± 66 (3339 to 3551) |
| small model's share of all requests, % | 76.7 ± 2.9 (70.8 to 82.8) | 81.3 ± 2.5 (74.4 to 85.2) | 83.2 ± 1.4 (80.4 to 86.9) | 83.8 ± 1.2 (81.5 to 86.2) | 85.4 ± 0.9 (83.7 to 87.2) | 86.2 ± 1.0 (84.3 to 87.9) |
| full shuts per run | 2.95 ± 1.47 (1.00 to 7.00) | 2.05 ± 1.32 (0.00 to 5.00) | 1.10 ± 1.07 (0.00 to 4.00) | 0.70 ± 0.66 (0.00 to 2.00) | 0.15 ± 0.37 (0.00 to 1.00) | 0.25 ± 0.55 (0.00 to 2.00) |
| over-cautious stretches per run | 0.75 ± 0.79 (0.00 to 2.00) | 0.10 ± 0.31 (0.00 to 1.00) | 0.05 ± 0.22 (0.00 to 1.00) | 0.05 ± 0.22 (0.00 to 1.00) | 0.05 ± 0.22 (0.00 to 1.00) | 0.00 ± 0.00 (0.00 to 0.00) |
| requests inside over-cautious stretches per run | 370 ± 568 (0 to 1800) | 10 ± 31 (0 to 100) | 20 ± 89 (0 to 400) | 5 ± 22 (0 to 100) | 10 ± 45 (0 to 200) | 0 ± 0 (0 to 0) |
| agreement with the big model on served, % | 96.57 ± 0.60 (94.93 to 97.51) | 96.09 ± 0.55 (95.02 to 97.00) | 95.94 ± 0.37 (95.03 to 96.65) | 95.86 ± 0.33 (95.09 to 96.22) | 95.66 ± 0.30 (94.93 to 96.13) | 95.50 ± 0.22 (95.07 to 95.91) |
| mixed-system accuracy against the dataset's labels, % | 89.66 ± 0.23 (89.06 to 90.06) | 89.54 ± 0.25 (89.12 to 89.88) | 89.52 ± 0.22 (89.10 to 89.96) | 89.49 ± 0.17 (89.18 to 89.86) | 89.36 ± 0.20 (89.06 to 89.82) | 89.30 ± 0.19 (88.96 to 89.65) |
| monitor alarms with no traffic change (false alarms) | 0.40 ± 0.60 (0.00 to 2.00) | 0.40 ± 0.68 (0.00 to 2.00) | 0.15 ± 0.37 (0.00 to 1.00) | 0.20 ± 0.41 (0.00 to 1.00) | 0.00 ± 0.00 (0.00 to 0.00) | 0.10 ± 0.31 (0.00 to 1.00) |
| change at 3,000: requests to the first alarm | 83 ± 41 (16 to 173) | 72 ± 29 (18 to 137) | 83 ± 30 (22 to 122) | 81 ± 30 (42 to 166) | 78 ± 25 (37 to 137) | 79 ± 22 (43 to 120) |
| change at 3,000: wrong on new kinds, first 1,000 | 12.2 ± 10.2 (2.0 to 40.0) | 11.7 ± 7.0 (3.0 to 28.0) | 13.5 ± 7.0 (1.0 to 24.0) | 14.4 ± 7.3 (4.0 to 33.0) | 15.3 ± 6.4 (4.0 to 27.0) | 16.6 ± 5.1 (8.0 to 27.0) |
| change at 3,000: wrong on all kinds, first 1,000 | 16.8 ± 13.6 (3.0 to 57.0) | 17.0 ± 8.2 (3.0 to 36.0) | 19.8 ± 8.9 (7.0 to 40.0) | 22.1 ± 9.0 (8.0 to 41.0) | 23.4 ± 8.4 (9.0 to 40.0) | 24.3 ± 6.3 (12.0 to 38.0) |

Traffic-change runs in which no alarm fired after the change: 5%: 0, 10%: 0, 15%: 1, 20%: 0, 30%: 0, 40%: 0. The one at 15% is seed 12: a false alarm at request 2,865 had just shut the gate and dropped the old checks, the gate was shut again at 3,000 for lack of checks and reopened at 3,200 with a threshold of 0.974; in the 1,000 requests after the change the small model served 116 of the 300 new-kind requests and got 1 wrong. That run was repeated in full (9,996 requests): no alarm after the change at all. Its reaction time is left out of the mean (19 runs).

Totals over the 20 runs without a traffic change:

| | 5% | 10% | 15% | 20% | 30% | 40% |
|---|---|---|---|---|---|---|
| full shuts | 59 | 41 | 22 | 14 | 3 | 5 |
| of them by request 2,200 | 39 | 28 | 17 | 10 | 3 | 3 |
| later, by recalibration | 14 | 5 | 2 | 0 | 0 | 0 |
| later, by a monitor alarm (false: there is no change) | 6 | 8 | 3 | 4 | 0 | 2 |
| runs with no shut at all | 0 | 1 | 6 | 8 | 17 | 16 |
| over-cautious stretches | 15 | 2 | 1 | 1 | 1 | 0 |
| runs with at least one stretch | 11 | 2 | 1 | 1 | 1 | 0 |
| runs under the 95% agreement target | 1 | 0 | 0 | 0 | 1 | 0 |
| pooled agreement on served | 96.55% | 96.08% | 95.94% | 95.85% | 95.66% | 95.50% |

## 2. Paired differences against 10%

Each cell: that rate minus 10%, paired by seed, mean with the 95% interval of the mean (t, 19 degrees of freedom), then the verdict. "same" = the interval includes zero. "better" / "worse" = it excludes zero. A star means it would still stand if each of the 55 comparisons were held to 0.05 / 55 = 0.00091.

| measure | 5% | 15% | 20% | 30% | 40% |
|---|---|---|---|---|---|
| big-model calls saved (of 9,996) | -35 [-187, 117] same | -249 [-341, -156] worse* | -611 [-717, -505] worse* | -1348 [-1453, -1242] worse* | -2155 [-2271, -2039] worse* |
| small model's share of all requests, % | -4.6 [-6.3, -3.0] worse* | +1.9 [0.8, 2.9] better | +2.5 [1.3, 3.7] better* | +4.0 [2.8, 5.2] better* | +4.8 [3.5, 6.2] better* |
| full shuts per run | +0.90 [0.02, 1.78] worse | -0.95 [-1.60, -0.30] better | -1.35 [-2.00, -0.70] better* | -1.90 [-2.54, -1.26] better* | -1.80 [-2.44, -1.16] better* |
| over-cautious stretches per run | +0.65 [0.27, 1.03] worse | -0.05 [-0.23, 0.13] same | -0.05 [-0.23, 0.13] same | -0.05 [-0.23, 0.13] same | -0.10 [-0.24, 0.04] same |
| requests inside over-cautious stretches per run | +360 [92, 628] worse | +10 [-35, 55] same | -5 [-23, 13] same | +0 [-26, 26] same | -10 [-24, 4] same |
| agreement with the big model on served, % | +0.48 [0.14, 0.81] better | -0.15 [-0.39, 0.09] same | -0.23 [-0.46, -0.00] worse | -0.43 [-0.67, -0.19] worse | -0.59 [-0.89, -0.29] worse* |
| mixed-system accuracy against the dataset's labels, % | +0.12 [0.03, 0.22] better | -0.03 [-0.12, 0.07] same | -0.05 [-0.16, 0.06] same | -0.18 [-0.28, -0.07] worse | -0.24 [-0.37, -0.12] worse* |
| monitor alarms with no traffic change (false alarms) | +0.00 [-0.40, 0.40] same | -0.25 [-0.59, 0.09] same | -0.20 [-0.53, 0.13] same | -0.40 [-0.72, -0.08] better | -0.30 [-0.61, 0.01] same |
| change at 3,000: requests to the first alarm | +11 [-8, 29] same | +9 [-5, 22] same (19 pairs) | +9 [-5, 23] same | +5 [-13, 23] same | +7 [-10, 23] same |
| change at 3,000: wrong on new kinds, first 1,000 | +0.5 [-4.2, 5.2] same | +1.8 [-1.1, 4.7] same | +2.7 [-0.7, 6.1] same | +3.6 [-0.8, 8.0] same | +5.0 [1.3, 8.6] worse |
| change at 3,000: wrong on all kinds, first 1,000 | -0.3 [-6.1, 5.6] same | +2.8 [-0.9, 6.4] same | +5.1 [0.9, 9.3] worse | +6.3 [1.1, 11.6] worse | +7.3 [2.9, 11.7] worse |

With 55 comparisons, two or three intervals excluding zero by chance alone would not be surprising; read unstarred "better" / "worse" as leanings.

p values and seeds better / same / worse than 10%:

| measure | 5% | 15% | 20% | 30% | 40% |
|---|---|---|---|---|---|
| big-model calls saved (of 9,996) | p 0.638; 10 / 0 / 10 | p <0.001; 2 / 0 / 18 | p <0.001; 1 / 0 / 19 | p <0.001; 0 / 0 / 20 | p <0.001; 0 / 0 / 20 |
| small model's share of all requests, % | p <0.001; 1 / 0 / 19 | p 0.002; 16 / 0 / 4 | p <0.001; 18 / 0 / 2 | p <0.001; 20 / 0 / 0 | p <0.001; 19 / 0 / 1 |
| full shuts per run | p 0.046; 5 / 4 / 11 | p 0.007; 11 / 7 / 2 | p <0.001; 15 / 3 / 2 | p <0.001; 17 / 3 / 0 | p <0.001; 17 / 2 / 1 |
| over-cautious stretches per run | p 0.002; 0 / 11 / 9 | p 0.577; 2 / 17 / 1 | p 0.577; 2 / 17 / 1 | p 0.577; 2 / 17 / 1 | p 0.163; 2 / 18 / 0 |
| requests inside over-cautious stretches per run | p 0.011; 0 / 11 / 9 | p 0.649; 2 / 17 / 1 | p 0.577; 2 / 17 / 1 | p 1.000; 2 / 17 / 1 | p 0.163; 2 / 18 / 0 |
| agreement with the big model on served, % | p 0.008; 13 / 0 / 7 | p 0.205; 7 / 0 / 13 | p 0.048; 7 / 0 / 13 | p 0.001; 4 / 0 / 16 | p <0.001; 3 / 0 / 17 |
| mixed-system accuracy against the dataset's labels, % | p 0.015; 14 / 0 / 6 | p 0.605; 11 / 0 / 9 | p 0.327; 9 / 0 / 11 | p 0.002; 6 / 0 / 14 | p <0.001; 3 / 1 / 16 |
| monitor alarms with no traffic change (false alarms) | p 1.000; 4 / 12 / 4 | p 0.135; 6 / 12 / 2 | p 0.214; 5 / 13 / 2 | p 0.017; 6 / 14 / 0 | p 0.055; 6 / 13 / 1 |
| change at 3,000: requests to the first alarm | p 0.239; 8 / 1 / 11 | p 0.191; 7 / 3 / 9 | p 0.202; 8 / 1 / 11 | p 0.555; 9 / 1 / 10 | p 0.405; 7 / 2 / 11 |
| change at 3,000: wrong on new kinds, first 1,000 | p 0.827; 13 / 1 / 6 | p 0.208; 6 / 3 / 11 | p 0.109; 7 / 1 / 12 | p 0.103; 8 / 0 / 12 | p 0.011; 6 / 0 / 14 |
| change at 3,000: wrong on all kinds, first 1,000 | p 0.930; 14 / 1 / 5 | p 0.134; 6 / 1 / 13 | p 0.020; 4 / 2 / 14 | p 0.021; 5 / 1 / 14 | p 0.003; 4 / 0 / 16 |

## 3. The demo's default run (seed 7)

| audit rate | full shuts | at request | over-cautious stretches | calls saved | audits | small model's share | agreement on served | mixed-system accuracy |
|---|---|---|---|---|---|---|---|---|
| 5% | 5 | 600, 900, 1,200, 1,500, 1,800 | 1 (8,100 to 8,800, low 55%) | 6,886 | 358 | 72.5% | 97.25% | 89.95% |
| 10% | 2 | 600, 900 | 0 | 7,408 | 813 | 82.2% | 96.06% | 89.74% |
| 15% | 1 | 600 | 0 | 6,961 | 1,226 | 81.9% | 96.16% | 89.75% |
| 20% | 1 | 600 | 0 | 6,697 | 1,667 | 83.7% | 95.91% | 89.62% |
| 30% | 0 | - | 0 | 5,908 | 2,515 | 84.3% | 96.13% | 89.82% |
| 40% | 0 | - | 0 | 5,164 | 3,366 | 85.3% | 95.91% | 89.65% |

Seed 7 against the 20-seed mean, calls saved: 5% 6,886 (mean 7,283); 10% 7,408 (mean 7,318); 15% 6,961 (mean 7,070); 20% 6,697 (mean 6,707); 30% 5,908 (mean 5,971); 40% 5,164 (mean 5,163).

## 4. Per seed, no traffic change (full shuts / stretches / calls saved)

| seed | 5% | 10% | 15% | 20% | 30% | 40% |
|---|---|---|---|---|---|---|
| 0 | 2 / 1 / 7,391 | 1 / 0 / 7,380 | 0 / 0 / 7,067 | 0 / 0 / 6,688 | 0 / 0 / 5,949 | 0 / 0 / 5,150 |
| 1 | 2 / 0 / 7,221 | 1 / 0 / 7,440 | 0 / 0 / 7,051 | 0 / 0 / 6,671 | 0 / 0 / 6,001 | 0 / 0 / 5,150 |
| 2 | 2 / 0 / 7,500 | 1 / 0 / 7,641 | 1 / 0 / 7,125 | 2 / 0 / 6,686 | 0 / 0 / 6,054 | 0 / 0 / 5,187 |
| 3 | 3 / 0 / 7,497 | 5 / 0 / 7,055 | 1 / 0 / 7,014 | 1 / 0 / 6,501 | 0 / 0 / 5,893 | 1 / 0 / 5,073 |
| 4 | 1 / 2 / 7,271 | 2 / 0 / 7,188 | 2 / 0 / 6,875 | 1 / 0 / 6,694 | 0 / 0 / 5,963 | 0 / 0 / 5,186 |
| 5 | 7 / 1 / 7,241 | 2 / 0 / 7,252 | 3 / 0 / 6,905 | 1 / 0 / 6,760 | 0 / 0 / 5,957 | 0 / 0 / 5,223 |
| 6 | 3 / 0 / 7,857 | 2 / 0 / 7,531 | 0 / 0 / 7,137 | 0 / 0 / 6,817 | 0 / 0 / 5,989 | 0 / 0 / 5,124 |
| 7 | 5 / 1 / 6,886 | 2 / 0 / 7,408 | 1 / 0 / 6,961 | 1 / 0 / 6,697 | 0 / 0 / 5,908 | 0 / 0 / 5,164 |
| 8 | 3 / 2 / 7,074 | 4 / 0 / 7,277 | 4 / 0 / 7,117 | 1 / 0 / 6,902 | 0 / 0 / 6,085 | 0 / 0 / 5,204 |
| 9 | 3 / 0 / 7,445 | 4 / 0 / 7,227 | 2 / 0 / 7,078 | 1 / 0 / 6,710 | 1 / 0 / 5,983 | 1 / 0 / 5,164 |
| 10 | 3 / 1 / 7,437 | 2 / 0 / 7,673 | 1 / 0 / 7,409 | 1 / 0 / 6,836 | 0 / 0 / 6,059 | 0 / 0 / 5,201 |
| 11 | 3 / 0 / 7,367 | 4 / 0 / 7,154 | 0 / 0 / 7,236 | 1 / 0 / 6,544 | 0 / 0 / 6,007 | 0 / 0 / 5,153 |
| 12 | 3 / 1 / 7,578 | 1 / 1 / 7,280 | 2 / 0 / 6,973 | 1 / 0 / 6,575 | 1 / 0 / 5,851 | 1 / 0 / 5,105 |
| 13 | 1 / 2 / 7,421 | 1 / 0 / 7,153 | 1 / 0 / 7,066 | 0 / 0 / 6,828 | 0 / 0 / 6,008 | 0 / 0 / 5,259 |
| 14 | 4 / 1 / 7,230 | 2 / 1 / 7,324 | 1 / 0 / 7,089 | 0 / 0 / 6,758 | 0 / 0 / 5,896 | 0 / 0 / 5,133 |
| 15 | 1 / 2 / 6,987 | 1 / 0 / 7,596 | 1 / 0 / 7,090 | 1 / 0 / 6,756 | 1 / 0 / 5,997 | 2 / 0 / 5,088 |
| 16 | 3 / 1 / 6,706 | 1 / 0 / 7,369 | 1 / 0 / 7,082 | 2 / 1 / 6,685 | 0 / 1 / 6,003 | 0 / 0 / 5,281 |
| 17 | 3 / 0 / 7,028 | 3 / 0 / 6,681 | 1 / 1 / 6,975 | 0 / 0 / 6,760 | 0 / 0 / 6,022 | 0 / 0 / 5,255 |
| 18 | 2 / 0 / 7,442 | 2 / 0 / 7,361 | 0 / 0 / 7,078 | 0 / 0 / 6,599 | 0 / 0 / 5,856 | 0 / 0 / 5,019 |
| 19 | 5 / 0 / 7,086 | 0 / 0 / 7,370 | 0 / 0 / 7,062 | 0 / 0 / 6,678 | 0 / 0 / 5,929 | 0 / 0 / 5,138 |

Rate that saved the most calls, by seed: 5%: 10, 10%: 10, 15%: 0, 20%: 0, 30%: 0, 40%: 0.

Stretches, no traffic change, 5% (15): seed 0 5,600-6,200 low 64% thr 0.9679->0.9854; seed 4 4,900-5,200 low 67% thr 0.9517->0.9841; seed 4 5,700-6,900 low 39% thr 0.9499->0.9986; seed 5 8,900-9,000 low 36% thr 0.9369->0.9999; seed 7 8,100-8,800 low 55% thr 0.9554->0.9995; seed 8 8,500-8,600 low 69% thr 0.9930->0.9923; seed 8 9,300-9,600 low 40% thr 0.9208->0.9999; seed 10 4,100-4,200 low 25% thr 0.8004->0.9980; seed 12 8,500-8,600 low 61% thr 0.5462->0.9970; seed 13 1,500-2,200 low 70% thr 0.5631->0.8482; seed 13 5,700-6,400 low 63% thr 0.8520->0.9931; seed 14 2,000-2,100 low 69% thr 0.8876->0.8876; seed 15 1,900-2,000 low 71% thr 0.5302->0.7813; seed 15 2,900-4,600 low 37% thr 0.8430->0.9900; seed 16 7,500-8,100 low 45% thr 0.9968->0.9996.

Stretches, no traffic change, 10% (2): seed 12 9,700-9,800 low 65% thr 0.9368->0.9985; seed 14 1,400-1,500 low 53% thr 0.9079->0.9079.

Stretches, no traffic change, 15% (1): seed 17 2,800-3,200 low 61% thr 0.9619->0.9543.

Stretches, no traffic change, 20% (1): seed 16 6,000-6,100 low 60% thr 0.9404->0.9955.

Stretches, no traffic change, 30% (1): seed 16 1,300-1,500 low 66% thr 0.5985->0.8003.

Stretches, no traffic change, 40% (0): none.

Shut at, no traffic change ("a" = monitor alarm with the gate open):

| seed | 5% | 10% | 15% | 20% | 30% | 40% |
|---|---|---|---|---|---|---|
| 0 | 700 1000 | 700 | - | - | - | - |
| 1 | 800 1700 | 700 | - | - | - | - |
| 2 | 700 1000 | 700 | 900 | 900 6694a | - | - |
| 3 | 700 9745a 9900 | 700 5430a 5600 9113a 9300 | 700 | 9068a | - | 9116a |
| 4 | 800 | 700 900 | 700 900 | 900 | - | - |
| 5 | 600 800 5522a 5700 5900 8690a 9100 | 600 800 | 600 1000 8755a | 700 | - | - |
| 6 | 600 3876a 4100 | 600 4481a | - | - | - | - |
| 7 | 600 900 1200 1500 1800 | 600 900 | 600 | 600 | - | - |
| 8 | 600 1000 9600 | 600 1100 5854a 9837a | 600 1100 9757a 9900 | 600 | - | - |
| 9 | 600 900 1100 | 600 800 7665a 7800 | 600 800 | 800 | 600 | 600 |
| 10 | 600 800 3876a | 600 1200 | 600 | 600 | - | - |
| 11 | 800 7500 7900 | 700 900 4405a 4600 | - | 7650a | - | - |
| 12 | 700 8600 8800 | 700 | 2865a 3000 | 700 | 700 | 700 |
| 13 | 600 | 600 | 600 | - | - | - |
| 14 | 600 8600 8800 9200 | 600 800 | 700 | - | - | - |
| 15 | 600 | 600 | 600 | 600 | 600 | 600 7772a |
| 16 | 600 900 1800 | 600 | 600 | 600 5225a | - | - |
| 17 | 600 1000 1200 | 600 1200 1600 | 1600 | - | - | - |
| 18 | 700 900 | 3847a 4000 | - | - | - | - |
| 19 | 700 1000 1700 8830a 9000 | - | - | - | - | - |

