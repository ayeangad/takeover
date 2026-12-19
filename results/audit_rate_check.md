> Copy of a measurement of the audit rate, 5% against 10% (made in `/tmp/takeover-audit10/` on 2026-12-19, which is not kept); unchanged below this line. It used the page's own settings (`src/run_options.js`) with the traffic change at request 3,000; `results/RESULTS.md` section 7 repeats the comparison with the change at 5,000. Paths such as `out/` refer to that folder. It was written while 5% was the page's default: "the default run" in it is seed 7 at 5% (fingerprint `f19f7096`); the page now starts on 10%.

# Audit rate 5% against 10% (and 15% for the demo's default run)

Author: Angad Sankhla. Made 2026-12-19 in `/tmp/takeover-audit10/`; nothing in the project folder was touched.

## Answer in short

- **Default run (seed 7).** At 5%: five early shuts (600 to 1,800), open for good from 1,900, and the dip at 8,100 to 8,800 (87% down to 55 to 71%, threshold 0.9554 -> 0.9995 after one audit miss at confidence 0.9997), 6,886 calls saved. At 10%: two early shuts (600, 900), open for good from 1,000, no dip: the same miss at request 8,097 is audited again, the threshold goes 0.665 -> 0.962 for one block and the share 96% -> 86%, then back; 7,408 calls saved. At 15%: one early shut (600), open for good from 800, no dip, 6,961 calls saved (the extra audits eat the gain). Agreement on served is 97.25%, 96.06%, 96.16%; mixed-system accuracy 89.95%, 89.74%, 89.75%.
- **Seed 7 flatters 10%.** Its +522 calls saved is the third largest gain of the 20 seeds; the mean over seeds 0 to 19 is +35 [-117, 187], no difference.
- **Over 20 seeds, 10% is better on steadiness**: over-cautious stretches 15 -> 2 (outside noise), full shuts 59 -> 41 (borderline without a traffic change, clear with one), small model's share +4.6 points (outside noise).
- **10% is the same on**: calls saved, false alarms, reaction time to a traffic change, wrong answers on new kinds.
- **10% is slightly worse on**: agreement on served, 96.57% -> 96.09% (-0.48 points, outside noise; every 10% run stays at or above the 95% target, one 5% run is under it), and mixed-system accuracy against the dataset's labels, 89.66% -> 89.54% (-0.12 points, outside noise at the 95% level, not after allowing for 15 comparisons).
- 15% was run for seed 7 only.

## How it was run

- A copy of `src/`, `data/`, `tests/lib.mjs` and `tests/sim_worker.mjs` taken at the start (checksums in `SHAS.txt`), Node 26.15, WebAssembly kernels.
- Engine options: `demoRunOptions({ seed, monitor: true, nStream: 9996 })` from `src/run_options.js`, which is what `src/worker.js` passes: `{"seed":7,"monitor":true,"T":9996,"familiarity":true}`. The stream length is worked out as the worker does (`min(meta.nStream, messages available before drift)` = 9,996). For 10% and 15% the only addition is `audit: 0.1` or `audit: 0.15` (the engine then weighs an audited answer 10 or 6.67 instead of 20). The traffic change is `driftAt: 3000` through the same function.
- **Check first: the default run (seed 7, 5%) ends with 6,886 big-model calls saved** (3,110 calls, 7,244 served by the small model, 199 of them disagreeing), gate opens at 500, shuts at 600, 900, 1,200, 1,500 and 1,800, open from 1,900, threshold 0.9554 -> 0.9995 at 8,100. As expected.
- One process per run, each started only when 25% or more memory was free (`queue.sh`, `queue.log`; several ran side by side when memory allowed).

## Definitions

- **Full shut**: the gate goes from open to shut, by a recalibration that finds no threshold or by a monitor alarm while it is open. A shut at the very last request of a run is not counted (no request follows it; it happened in 2 of the 81 runs).
- **Over-cautious stretch**: starts at a block of 100 requests whose share is 20 points or more under the share of the 500 requests before it, with the gate open at the start of the block and no alarm in it. That 500-request share is then held fixed, and the stretch runs until a block is back within 10 points of it (or the gate shuts, an alarm fires, or the run ends). Without the fixed reference and the 10-point return, the default run's dip would be cut in two by one block at 71%.
- **Calls saved**: requests minus big-model calls; audits count as calls.
- **Agreement on served**: small model's answer equals the big model's recorded answer, over everything the small model served in the run.
- **Mixed-system accuracy**: the answer the user got (small model's where it served, big model's elsewhere) equals the dataset's label, over all requests. The big model alone is shown beside it.
- **Reaction time**: requests from the traffic change to the first monitor alarm. **Wrong on new kinds**: answers the small model served on held-out kinds that disagree with the big model, in the 1,000 requests after the change.

## 1. The demo's default run (seed 7) at 5%, 10% and 15%

| | 5% | 10% | 15% |
|---|---|---|---|
| gate first opens at | 500 | 500 | 500 |
| full shuts (request) | 600, 900, 1,200, 1,500, 1,800 — 5 | 600, 900 — 2 | 600 — 1 |
| open for good from | 1,900 | 1,000 | 800 |
| over-cautious stretches | 1 (700 requests) | 0 | 0 |
| largest fall of one block under the 500 requests before it (gate open before and during) | 31 points at 8,100 (87% -> 56%, threshold 0.9554 -> 0.9995) | 10 points at 8,100 (96% -> 86%, threshold 0.6648 -> 0.9619) | 9 points at 4,400 (93% -> 84%, threshold 0.7084 -> 0.7693) |
| big-model calls saved | 6,886 | 7,408 | 6,961 |
| audits (they count as calls) | 358 | 813 | 1,226 |
| small model's share of all requests | 72.5% | 82.2% | 81.9% |
| agreement with the big model on served | 97.25% (199 of 7,244 disagree) | 96.06% (324 of 8,221 disagree) | 96.16% (314 of 8,187 disagree) |
| mixed-system accuracy against the dataset's labels | 89.95% | 89.74% | 89.75% |
| big model alone, same messages | 89.99% | 89.99% | 89.99% |
| monitor alarms | 0 | 0 | 0 |

Over-cautious stretches at 5%:
- 8,100 to 8,800 (lowest block 55%, previous 500 at 87%; threshold 0.9554 -> 0.9995; agreement on what was still served 99.3%; audit miss in the 100 requests before: request 8,097 at confidence 0.9997; ended: share back within 10 points)

Over-cautious stretches at 10%: none.

Over-cautious stretches at 15%: none.

Blocks 7,800 to 9,000, share of the small model and threshold in force:

| requests | 5% | 10% | 15% |
|---|---|---|---|
| 7,800 to 7,900 | 87% at 0.9554 | 94% at 0.6667 | 91% at 0.8760 |
| 7,900 to 8,000 | 85% at 0.9554 | 94% at 0.6667 | 89% at 0.8983 (1 audit miss) |
| 8,000 to 8,100 | 85% at 0.9554 (1 audit miss) | 96% at 0.6648 (2 audit miss) | 85% at 0.9083 (2 audit miss) |
| 8,100 to 8,200 | 56% at 0.9995 | 86% at 0.9619 | 89% at 0.9150 |
| 8,200 to 8,300 | 71% at 0.9995 | 93% at 0.7782 | 92% at 0.9150 (2 audit miss) |
| 8,300 to 8,400 | 61% at 0.9995 | 94% at 0.7782 | 89% at 0.9571 |
| 8,400 to 8,500 | 55% at 0.9995 | 84% at 0.9619 | 83% at 0.9571 (1 audit miss) |
| 8,500 to 8,600 | 59% at 0.9995 | 88% at 0.9619 (1 audit miss) | 87% at 0.9620 (1 audit miss) |
| 8,600 to 8,700 | 62% at 0.9995 | 85% at 0.9632 | 83% at 0.9715 |
| 8,700 to 8,800 | 61% at 0.9995 | 86% at 0.9632 | 86% at 0.9707 |
| 8,800 to 8,900 | 87% at 0.9552 | 96% at 0.7702 (1 audit miss) | 90% at 0.9533 (1 audit miss) |
| 8,900 to 9,000 | 89% at 0.9552 | 93% at 0.9077 | 93% at 0.9172 |

Audit misses between 7,900 and 8,200: 5%: request 8,097 (confidence 0.9997); 10%: request 8,073 (confidence 0.9581), request 8,097 (confidence 0.9720); 15%: request 7,907 (confidence 0.9522), request 8,073 (confidence 0.9603), request 8,097 (confidence 0.9881).

## 2. Seeds 0 to 19, 5% against 10%

Same settings as the worker apart from the seed. Rows up to the monitor alarms: no traffic change (9,996 requests). The rest: traffic change at request 3,000 (the same run as the first up to that request). Cells: mean ± sd over the 20 runs (lowest to highest). Difference: 10% minus 5%, paired by seed, with the 95% interval of the mean (t, 19 degrees of freedom); "outside noise" means that interval excludes zero. The last column counts the seeds where 10% was better / the same / worse.

| measure | 5% | 10% | 10% minus 5% | p | outside noise? | better / same / worse at 10% |
|---|---|---|---|---|---|---|
| full shuts per run | 2.95 ± 1.47 (1.00 to 7.00) | 2.05 ± 1.32 (0.00 to 5.00) | -0.90 [-1.78, -0.02] | 0.046 | yes: 10% better | 11 / 4 / 5 |
| over-cautious stretches per run | 0.75 ± 0.79 (0.00 to 2.00) | 0.10 ± 0.31 (0.00 to 1.00) | -0.65 [-1.03, -0.27] | 0.002 | yes: 10% better | 9 / 11 / 0 |
| requests inside over-cautious stretches per run | 370 ± 568 (0 to 1800) | 10 ± 31 (0 to 100) | -360 [-628, -92] | 0.011 | yes: 10% better | 9 / 11 / 0 |
| big-model calls saved | 7283 ± 267 (6706 to 7857) | 7318 ± 223 (6681 to 7673) | +35 [-117, 187] | 0.638 | no (same within noise) | 10 / 0 / 10 |
| small model's share of all requests, % | 76.7 ± 2.9 (70.8 to 82.8) | 81.3 ± 2.5 (74.4 to 85.2) | +4.6 [3.0, 6.3] | <0.001 | yes: 10% better | 19 / 0 / 1 |
| agreement with the big model on served, % | 96.57 ± 0.60 (94.93 to 97.51) | 96.09 ± 0.55 (95.02 to 97.00) | -0.48 [-0.81, -0.14] | 0.008 | yes: 10% worse | 7 / 0 / 13 |
| mixed-system accuracy against the dataset's labels, % | 89.66 ± 0.23 (89.06 to 90.06) | 89.54 ± 0.25 (89.12 to 89.88) | -0.12 [-0.22, -0.03] | 0.015 | yes: 10% worse | 6 / 0 / 14 |
| big model alone against the dataset's labels, % (same messages in both arms) | 89.99 ± 0.00 (89.99 to 89.99) | 89.99 ± 0.00 (89.99 to 89.99) | +0.00 [0.00, 0.00] | 1.000 | no (same within noise) | 0 / 20 / 0 |
| monitor alarms with no traffic change | 0.40 ± 0.60 (0.00 to 2.00) | 0.40 ± 0.68 (0.00 to 2.00) | +0.00 [-0.40, 0.40] | 1.000 | no (same within noise) | 4 / 12 / 4 |
| change at 3,000: requests to the first alarm | 83 ± 41 (16 to 173) | 72 ± 29 (18 to 137) | -11 [-29, 8] | 0.239 | no (same within noise) | 11 / 1 / 8 |
| change at 3,000: wrong on new kinds, first 1,000 | 12.2 ± 10.2 (2.0 to 40.0) | 11.7 ± 7.0 (3.0 to 28.0) | -0.5 [-5.2, 4.2] | 0.827 | no (same within noise) | 6 / 1 / 13 |
| change at 3,000: wrong on all kinds, first 1,000 | 16.8 ± 13.6 (3.0 to 57.0) | 17.0 ± 8.2 (3.0 to 36.0) | +0.3 [-5.6, 6.1] | 0.930 | no (same within noise) | 5 / 1 / 14 |
| change at 3,000: full shuts per run (whole run) | 5.20 ± 1.70 (3.00 to 8.00) | 3.95 ± 1.28 (2.00 to 7.00) | -1.25 [-2.04, -0.46] | 0.004 | yes: 10% better | 13 / 4 / 3 |
| change at 3,000: full shuts not caused by an alarm after the change | 3.90 ± 1.52 (2.00 to 7.00) | 2.75 ± 1.02 (1.00 to 5.00) | -1.15 [-1.82, -0.48] | 0.002 | yes: 10% better | 13 / 4 / 3 |
| change at 3,000: big-model calls saved (whole run) | 6427 ± 353 (5786 to 6935) | 6507 ± 260 (6024 to 6899) | +80 [-71, 230] | 0.281 | no (same within noise) | 10 / 0 / 10 |

15 comparisons are shown, so one or two intervals excluding zero by chance alone would not be surprising at the 95% level. Those that would still stand if each were held to 0.05 / 15 = 0.0033: over-cautious stretches per run; small model's share of all requests, %; change at 3,000: full shuts not caused by an alarm after the change.

Full shuts without a traffic change are borderline: the interval above excludes zero by 0.02. Counting the one shut at the last request of a 10% run (seed 8) as well, it is -0.85 [-1.76, 0.06], which includes zero. Read it as "fewer, probably": 59 against 41 in 20 runs (31% fewer), and with the traffic change, shuts not caused by an alarm after it: 78 against 55 (29% fewer; these runs repeat the first 3,000 requests of the runs without a change, so they are not separate evidence for the early shuts). The earlier investigation (stream length not passed to the engine) had 222 against 122 over 60 runs, 45% fewer; with the worker's settings the cut is smaller.

Where the shuts are, no traffic change: by request 2,200, 39 at 5% and 28 at 10%; later, by recalibration 14 and 5; later, by a monitor alarm (false, there is no change) 6 and 8.

Runs whose whole-run agreement on served was under the 95% target: 1 of 20 at 5%, 0 of 20 at 10%.

Totals over the 20 runs without a traffic change: full shuts 59 at 5% and 41 at 10%; over-cautious stretches 15 and 2 (in 11 and 2 runs); audits 7,684 and 16,252; pooled agreement on served 96.55% and 96.08%.

Stretches, no traffic change, 5% (15): seed 0 5,600-6,200 low 64% thr 0.9679->0.9854; seed 4 4,900-5,200 low 67% thr 0.9517->0.9841; seed 4 5,700-6,900 low 39% thr 0.9499->0.9986; seed 5 8,900-9,000 low 36% thr 0.9369->0.9999; seed 7 8,100-8,800 low 55% thr 0.9554->0.9995; seed 8 8,500-8,600 low 69% thr 0.9930->0.9923; seed 8 9,300-9,600 low 40% thr 0.9208->0.9999; seed 10 4,100-4,200 low 25% thr 0.8004->0.9980; seed 12 8,500-8,600 low 61% thr 0.5462->0.9970; seed 13 1,500-2,200 low 70% thr 0.5631->0.8482; seed 13 5,700-6,400 low 63% thr 0.8520->0.9931; seed 14 2,000-2,100 low 69% thr 0.8876->0.8876; seed 15 1,900-2,000 low 71% thr 0.5302->0.7813; seed 15 2,900-4,600 low 37% thr 0.8430->0.9900; seed 16 7,500-8,100 low 45% thr 0.9968->0.9996.

Stretches, no traffic change, 10% (2): seed 12 9,700-9,800 low 65% thr 0.9368->0.9985; seed 14 1,400-1,500 low 53% thr 0.9079->0.9079.

Stretches, change at 3,000, 5% (17): those that start from "shut" are the gate reopening on few checks after the alarm, which is expected caution: seed 0 3,300-3,600 low 19% thr shut->0.9956; seed 3 7,900-8,700 low 40% thr 0.9923->0.9997; seed 4 3,200-3,400 low 24% thr shut->0.9951; seed 5 3,300-3,400 low 25% thr shut->0.9951; seed 9 9,500-9,600 low 61% thr 0.9861->0.9979; seed 10 3,300-3,700 low 27% thr shut->0.9707; seed 10 7,100-8,800 low 29% thr 0.9883->0.9998; seed 12 8,600-8,700 low 63% thr 0.9061->0.9978; seed 13 1,500-2,200 low 70% thr 0.5631->0.8482; seed 14 2,000-2,100 low 69% thr 0.8876->0.8876; seed 14 3,200-3,400 low 29% thr shut->0.9894; seed 15 1,900-2,000 low 71% thr 0.5302->0.7813; seed 15 2,900-3,000 low 47% thr 0.8430->0.9900; seed 15 4,400-4,800 low 52% thr 0.9049->0.9902; seed 15 9,300-9,996 low 57% thr 0.9720->0.9989; seed 16 3,300-3,500 low 31% thr shut->0.9887; seed 16 7,000-7,200 low 64% thr 0.9220->0.9951.

Stretches, change at 3,000, 10% (12): those that start from "shut" are the gate reopening on few checks after the alarm, which is expected caution: seed 0 3,300-3,400 low 18% thr shut->0.9977; seed 2 3,200-3,300 low 31% thr shut->0.9862; seed 6 4,800-5,100 low 49% thr 0.9083->0.9935; seed 6 5,800-5,900 low 49% thr 0.9243->0.9979; seed 8 3,200-3,300 low 23% thr shut->0.9966; seed 10 3,200-3,300 low 23% thr shut->0.9928; seed 11 3,200-3,300 low 31% thr 0.7471->0.9952; seed 13 6,400-6,500 low 62% thr 0.9715->0.9843; seed 14 1,400-1,500 low 53% thr 0.9079->0.9079; seed 14 3,200-3,400 low 25% thr shut->0.9822; seed 15 3,200-3,300 low 29% thr shut->0.9885; seed 16 3,200-3,300 low 39% thr shut->0.9779.

Where a stretch shows the same threshold before and after, the threshold had jumped one block earlier and that block fell less than 20 points.

Per seed, no traffic change (full shuts / stretches / calls saved):

| seed | 5% | 10% | shut at, 5% | shut at, 10% |
|---|---|---|---|---|
| 0 | 2 / 1 / 7,391 | 1 / 0 / 7,380 | 700 1000 | 700 |
| 1 | 2 / 0 / 7,221 | 1 / 0 / 7,440 | 800 1700 | 700 |
| 2 | 2 / 0 / 7,500 | 1 / 0 / 7,641 | 700 1000 | 700 |
| 3 | 3 / 0 / 7,497 | 5 / 0 / 7,055 | 700 9745a 9900 | 700 5430a 5600 9113a 9300 |
| 4 | 1 / 2 / 7,271 | 2 / 0 / 7,188 | 800 | 700 900 |
| 5 | 7 / 1 / 7,241 | 2 / 0 / 7,252 | 600 800 5522a 5700 5900 8690a 9100 | 600 800 |
| 6 | 3 / 0 / 7,857 | 2 / 0 / 7,531 | 600 3876a 4100 | 600 4481a |
| 7 | 5 / 1 / 6,886 | 2 / 0 / 7,408 | 600 900 1200 1500 1800 | 600 900 |
| 8 | 3 / 2 / 7,074 | 4 / 0 / 7,277 | 600 1000 9600 | 600 1100 5854a 9837a |
| 9 | 3 / 0 / 7,445 | 4 / 0 / 7,227 | 600 900 1100 | 600 800 7665a 7800 |
| 10 | 3 / 1 / 7,437 | 2 / 0 / 7,673 | 600 800 3876a | 600 1200 |
| 11 | 3 / 0 / 7,367 | 4 / 0 / 7,154 | 800 7500 7900 | 700 900 4405a 4600 |
| 12 | 3 / 1 / 7,578 | 1 / 1 / 7,280 | 700 8600 8800 | 700 |
| 13 | 1 / 2 / 7,421 | 1 / 0 / 7,153 | 600 | 600 |
| 14 | 4 / 1 / 7,230 | 2 / 1 / 7,324 | 600 8600 8800 9200 | 600 800 |
| 15 | 1 / 2 / 6,987 | 1 / 0 / 7,596 | 600 | 600 |
| 16 | 3 / 1 / 6,706 | 1 / 0 / 7,369 | 600 900 1800 | 600 |
| 17 | 3 / 0 / 7,028 | 3 / 0 / 6,681 | 600 1000 1200 | 600 1200 1600 |
| 18 | 2 / 0 / 7,442 | 2 / 0 / 7,361 | 700 900 | 3847a 4000 |
| 19 | 5 / 0 / 7,086 | 0 / 0 / 7,370 | 700 1000 1700 8830a 9000 | - |

("a" after a request number = monitor alarm with the gate open.)

