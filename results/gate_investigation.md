> Copy of the gate investigation report (made in `/tmp/takeover-gate/` on 2026-12-19, which is not kept); unchanged below this note. Its plan is `results/gate_investigation_plan.md`; paths such as `lab/` and `out/` refer to that folder.
>
> **Its runs used an earlier setting.** They asked the engine for its default 10,000 requests, as the results did at the time, instead of the 9,996 the page asks for: the same engine and the same order of queries per seed, but different audit draws. Its counts therefore describe the same behaviour on the same kind of run, not the identical runs now in `results/results.json` (which use the page's setting, `src/run_options.js`). The "baseline" it matched to the last digit is `results/previous_settings_RESULTS.md`, and its "seed 7" is not the page's default run: that is why it could not reproduce what was seen on the page (its section 4). Under the page's setting the gate shuts are counted again, without the cause analysis, in `results/RESULTS.md` sections 2 and 7. It ran at 5% audits, the page's default at the time; the page now starts on 10% (`METHOD.md`, "The audit rate"), so "the page's default run" below means seed 7 at 5%.

# Why the gate shuts, why the share sometimes collapses, and whether to change the gate

Author: Angad Sankhla. Made 2026-12-19 in `/tmp/takeover-gate/`; nothing in the project folder was touched.

## Answer in short

- **Recommendation by the fixed rule: leave the gate as it is.** No candidate passes every part of the rule.
  Auditing 10% instead of 5% comes closest: it passes five of the six parts and misses the first (full shuts fall
  by 45%, the rule asks for 50%).
- One more candidate, put together after the first results were in (hold the threshold while evidence is thin,
  plus 10% audits), passed on seeds 0 to 19 and was then run on seeds 20 to 39, which no rule had seen. There it
  failed: agreement at 3,000 requests 0.96 points lower (interval -1.71 to -0.21). It is not recommended.
- **The shuts are false alarms.** With no drift the gate shuts 3.0 times per run (60 in 20 runs), 42 of the 60 in
  the first 2,200 requests. While it was shut the small model agreed with the big model on 96.2% of the requests it
  would have answered, the same as in the 500 requests before each shut (96.1%).
- **The main cause is not a bad audit. It is a good one.** 34 of the 60 shuts (and 57 and 58 of the shuts in the two
  drift scenarios) happen in a block with no audit miss at all: the gate has just opened on a few dozen weight-1
  answers, the first audits arrive with weight 20, and the "effective sample" formula drops from about 55 to about
  12, under the minimum of 30. The estimate is still 99%, but the bound falls 2 to 5 points under 95%.
- **The collapse (share falls from about 85% to about 50% with the gate open) is one audit miss at very high
  confidence.** Late in a run the gate rests on only 65 to 85 audits; one more miss puts the bound a fraction of a
  point under 95% at the old threshold, and the only threshold that still passes is just above the missed
  answer's confidence (0.98 to 0.9994). 4 such collapses in 20 runs without drift, 300 to 1,000 requests long.

## 1. What was run

- The instrumented engine is a copy of `src/engine.js` (as it was at the start, sha `677e0c7c`) with a pluggable gate
  rule and logging added by `lab/make_engine_x.mjs`. With the default rule it is the project's engine request for
  request: checked against the engine as it was at the start (`lab/parity.mjs`) and against the engine as it is
  now, sha `3f01fbb7` (`lab/parity2.mjs`). Its 20-seed baseline matches `results/RESULTS.md` to the last digit
  shown (share at 3,000 82.7 ± 12.2, calls saved 7,240 ± 386, drift to alarm 83 ± 47, wrong on new kinds 10.8 ± 9.2).
- Seeds 0 to 19, the shipped big-model answers (`data/teacher.json`, deepseek-flash), the demo's stream, monitor
  on. Three scenarios per seed: **N** no drift (9,996 requests), **D3** drift at request 3,000, **D5** drift at
  request 5,000. D3 and D5 are the same run as N up to their drift point, so shuts before it repeat in all three.
- How every measure is defined, and the candidate list, were written down before any candidate was run:
  `PREREG.md` (three additions are marked there with the time and what had been seen).
- One process, one run at a time (`lab/queue.sh` waits for 25% free memory before each job).

## 2. Every full shut, by cause (current gate, 20 seeds)

A full shut = the gate goes from open to shut. Classified by recomputing the threshold search on the same records
with one thing changed: without this block's audits; with this block's audit misses turned into agreements;
without the window having moved on.

| cause | N (no drift) | D3 | D5 |
|---|---|---|---|
| agreeing audits (weight 20) shrank the effective sample: no audit miss in the block, and without the block's audits a threshold would still have qualified | 34 | 57 | 58 |
| the same, with one miss among those audits | 2 | 3 | 3 |
| an audit miss in the last 100 requests (as agreements, a threshold would still have qualified) | 17 | 16 | 20 |
| older checks left the 2,000-request window | 1 | 0 | 1 |
| monitor alarm with no drift, or before it (false alarm) | 6 | 1 | 3 |
| monitor alarm after drift (real) | 0 | 22 | 19 |
| **all full shuts** | **60** | **99** | **104** |
| not caused by a real alarm | 60 | 77 | 85 |
| per run | 3.00 | 4.95 | 5.20 |
| of them by request 2,200 (identical in all three) | 42 | 42 | 42 |
| blocks of 100 with nothing served, after the gate first opened | 89 of 1,871 (4.8%) | 151 (8.1%) | 164 (8.8%) |
| monitor alarms while the gate was already shut (not counted above) | 0 | 1 | 2 |

Every run has at least one shut. After drift the pattern repeats: the alarm drops the old records, the gate
reopens on about 100 fresh weight-1 answers, the first audits shrink the effective sample and it shuts again
(26 and 27 recalibration shuts within 1,000 requests of drift in D3 and D5). That is the "again after a drift
recovery" seen on the page.

**(b) is already what the engine does.** `chooseThreshold` scans every confidence cut and returns the lowest
one whose bound is at least 95% on an effective sample of at least 30; it shuts only when no cut qualifies. This
was checked at every recalibration of every run (an independent scan of all cuts must agree with it, or the run
stops). In 17 of the 54 recalibration shuts in N some higher cut did meet the bound, but on fewer than 30
effective checks.

### The numbers at the moment of a recalibration shut (N, 54 shuts)

| | median | quartiles | range |
|---|---|---|---|
| records in the calibration window | 655 | 534 to 846 | 80 to 1,129 |
| records at or above the threshold in use | 76 | 57 to 173 | 33 to 467 |
| ... of which audits (weight 20) | 5 | 3 to 21 | 1 to 80 |
| effective sample at that threshold, one check earlier | 57 | 40 to 70 | 30 to 120 |
| effective sample at that threshold, now | 17 | 11 to 41 | 6 to 91 |
| bound at that threshold, points under 95% | 3.7 | 2.2 to 5.3 | -0.1 to 23.8 |
| best bound at any threshold with 30 effective checks, points under 95% | 4.9 | 1.4 to 8.9 | 0.02 to 24.2 |
| bound one check earlier, points above 95% | 0.6 | 0.2 to 1.4 | 0.01 to 3.6 |

So the bound was not "just under" target: in 41 of the 54 it was more than 2 points under at the old threshold
(4 within half a point, 2 between half and one, 7 between one and two). One check earlier it had been only 0.6
points above, because the gate always takes the lowest threshold that passes.

By cause:

| | agreeing audits shrank the sample (34) | audit miss (17) |
|---|---|---|
| records at or above the threshold in use | 63 (47 to 83) | 214 (196 to 362) |
| ... of which audits | 3 (2 to 5), no miss among them | 35 (21 to 41), 1 or 2 misses |
| effective sample one check earlier -> now | 54 -> 11.8 | 58 -> 61 |
| estimate at that threshold | 99.3% | 95.6% |
| bound, points under 95% | 4.2 (2.4 to 5.3) | 3.5 (1.9 to 4.4) |
| audit misses in the last 100 requests | 0 in all 34 | 1 in 12, 2 in 5 |

**Why an agreeing audit shuts the gate.** The effective sample is (sum of weights)² / (sum of squared weights).
Seed 7, request 600: the gate had opened at 500 on 41 weight-1 answers, all agreeing (bound 97.6%). In the next
100 requests one answer was audited and agreed. Now the confident region holds weight-1 answers plus one
weight-20 answer: the effective sample there is 8.4 instead of 41, under the minimum of 30; the lower thresholds
that do have 30 fail the bound; and the gate shuts with not one new disagreement seen. Shut, it buys 100 answers at weight 1, the sample recovers, it reopens, the next audits
shrink it again. It stops only when about 30 audits have accumulated. A refit does not enter into it: a record
keeps the confidence it had when the request arrived.

**Why one audit miss shuts it.** With 20 to 40 audits in the confident region, one miss moves the weighted
estimate by 2 to 4 points; the bound needs the estimate near 97 to 98%.

## 3. Was the small model worse while the gate was shut?

For each shut: the requests that arrived while it was shut with confidence at or above the threshold in force
just before, and the small model's agreement on them with the recorded answers (while shut the system bought all
of these answers, so nothing hidden is used). 95% intervals are Wilson intervals over the pooled requests.

| shuts | requests it would have answered | agreement | agreement on what it served in the 500 requests before |
|---|---|---|---|
| N, all 60 | 7,032 | **96.2%** [95.7, 96.6] | 96.1% [95.8, 96.4] |
| N, agreeing audits shrank the sample (34) | 3,452 | 96.0% [95.3, 96.6] | 96.9% |
| N, audit miss (17) | 2,769 | 96.5% [95.7, 97.1] | 96.0% |
| N, monitor false alarm (6) | 479 | 97.5% [95.7, 98.6] | 94.9% |
| N, by request 2,200 (42) | 5,141 | 95.5% [94.9, 96.0] | 95.9% |
| N, after request 2,200 (18) | 1,891 | 98.2% [97.4, 98.7] | 96.4% |
| D3 + D5, recalibration shuts after drift (69) | 6,041 | 98.3% | 95.5% |
| D3 + D5, real alarms after drift (41) | 4,563 | **88.8%** | 94.0% |

The recalibration shuts and the false alarms are false alarms: the small model was as good as before, and as
good as over the whole run (96.4% on everything served in N). In N no single shut had agreement under 90%. Only the
monitor's alarms after drift caught a real drop (88.8%). The early shuts sit closest to the line (95.5% against
a 95% target), so the caution there is costly rather than absurd. The median shut lasts 100 requests (quartiles
100 to 200, longest 600).

## 4. The collapse: gate open, share down by a third

Definition (fixed before any candidate was run): three or more open blocks of 100 in a row with a share more
than 20 points under the mean share of the 10 open blocks before; **unnecessary** if the small model's true
agreement on the most confident requests of those blocks, as many as the old share, was at least 95%.

| current gate | N | D3 | D5 |
|---|---|---|---|
| collapses (runs affected) | 5 (5) | 18 (14) | 18 (17) |
| ... unnecessary | 4 | 5 | 3 |
| ... gate open throughout, one audit miss pushed the threshold above it | 4 (4 unnecessary) | 1 (1) | 1 (0) |
| ... reopening on few checks after a recalibration shut | 1 (0) | 3 (2) | 3 (1) |
| ... reopening on few checks after a real alarm (expected: the new kinds are not learned yet) | 0 | 12 (1) | 14 (2) |
| ... other | 0 | 2 (1) | 0 |
| length, requests, median (range) | 500 (300 to 1,000) | 600 (300 to 800) | 650 (300 to 1,600) |
| share before -> during | 89% -> 54% | 88% -> 48% | 88% -> 49% |
| true agreement on what was still served | 99.3% | 98.8% | 98.7% |
| true agreement at the old share | 97.1% | 91.8% | 92.6% |

The four in N, all with the gate open and no alarm:

| seed | requests | share | threshold | audits at or above the old threshold (misses) | bound at the old threshold | the new threshold rests on | agreement at the old share |
|---|---|---|---|---|---|---|---|
| 1 | 5,800 to 7,400 (10 open blocks) | 77% -> 45% | 0.966 -> 0.9994 | 74 (2) | 94.76% | 30 checks | 98.7% |
| 8 | 7,500 to 7,800 | 91% -> 56% | 0.953 -> 0.9991 | 84 (3) | 93.80% | 47 checks | 97.1% |
| 14 | 6,200 to 6,700 | 80% -> 51% | 0.967 -> 0.9988 | 73 (2) | 94.55% | 34 checks | 98.0% |
| 17 | 4,900 to 5,300 | 90% -> 54% | 0.902 -> 0.9862 | 79 (3) | 93.41% | 64 checks | 95.9% |

The coordinator's guess is right. Once the small model answers 85% of traffic, a 2,000-request window holds about
85 audits and nothing else in the confident region. The bound needs the estimate at about 97.5%, the truth is
96.4%, so the threshold in use is always within a miss of failing. When a miss lands at confidence 0.999, every
threshold under 0.999 contains it and fails; the gate jumps above it and stays there until the miss leaves the
window or enough audits dilute it. The share then rests on 30 to 64 checks.

### Seed 7 (the page's default), no drift, monitor on

With the engine as it is now, in Node, the events are: opened 500, shut 600, opened 800, shut 900, opened 1,000,
shut 1,800, opened 1,900; share above 90% from request 4,900 on; **false monitor alarm at 9,013** ("disagreements rose
above their recent 3.3%"); reopened 9,100 at threshold 0.996 on 64 checks; shut 9,200 ("too few recent checks
(117)": the weight artefact again); opened 9,300 at 0.984; shut 9,700; opened 9,800 at 0.999. End of run:
threshold 0.9993, claim 99.8%, bound 97.4%, 193 checks, 3 wrong of 303 served in the last 500, share over the
last 500 requests 61%. So on this seed the late drop is a false alarm followed by two more shuts and reopenings
at an extreme threshold, not a threshold jump with the gate open. The numbers quoted from the page (drop at about
8,700, "48 checked messages", "lower bound 97.8%", 0 wrong of 243) are not what Node gives for seed 7 with the
current data and engine; I could not reproduce that exact run and do not know which build it came from. The
mechanism it shows is the one in the table above.

## 5. Candidates

All use only answers the system paid for. Names as in `PREREG.md`.

| name | rule |
|---|---|
| current | as shipped |
| two | (a) once open, if no threshold qualifies, keep the old threshold for one more check; shut at the second failure in a row |
| margin2 | (a) once open, if no threshold qualifies, take the lowest threshold whose bound is within 2 points of target; shut if none |
| (b) | raise the threshold instead of shutting: already what the engine does (section 2), nothing to run |
| win4000, winall | (c) calibration window of 4,000 requests; of everything since the start or the last alarm |
| fixed09 | (d) fixed threshold 0.9, no calibration, no monitor (the pilot's baseline). Reference only: it makes no claim |
| sticky | keep the threshold in use while the checked answers at or above it still average at least 95%; otherwise the current rule |
| unitw | every checked answer has weight 1 (an audit no longer counts as 20) |
| audit10 | audit 10% of the small model's answers instead of 5% |
| sticky_winall | sticky with winall's window (added after `sticky` was seen on N) |
| minhold | once open, raise the threshold or shut only if the checks at or above the threshold in use have an effective sample of 30; with fewer, keep it (the coordinator's "minimum sample before the threshold may move") |
| minhold_audit10 | minhold with 10% audits. **Put together after other results had been seen**, so it was only eligible if it also passed on seeds no rule had been run on (20 to 39) |

Every cell is mean ± sd over the 20 runs unless it is a count; "minus current" is the paired difference by seed
with its 95% interval (t, 19 degrees of freedom). Agreement at a request count is over the trailing 500 requests.
In the verdict rows under each table: "open" = cannot be settled without the drift runs; "wrongNew" = wrong
answers on new kinds in the 1,000 requests after drift; "reaction" = requests from drift to the alarm; the limits
for parts 1 and 6 are half of the current gate's 222 shuts and 12 unnecessary collapses.

### 5a. Candidates run on all three scenarios, seeds 0 to 19

| measure | current | audit10 | margin2 | minhold_audit10 | fixed09 |
|---|---|---|---|---|---|
| **1. full shuts not caused by a real alarm, 60 runs** | **222** | **122** | **150** | **61** | **0** |
| ... N / D3 / D5 (20 runs each) | 60 / 77 / 85 | 33 / 43 / 46 | 45 / 49 / 56 | 19 / 21 / 21 | 0 / 0 / 0 |
| ... of which recalibration shuts, N / D3 / D5 | 54 / 76 / 82 | 28 / 42 / 43 | 38 / 48 / 53 | 15 / 20 / 19 | 0 / 0 / 0 |
| ... of which monitor alarms with no drift yet, N / D3 / D5 | 6 / 1 / 3 | 5 / 1 / 3 | 7 / 1 / 3 | 4 / 1 / 2 | 0 / 0 / 0 |
| ... per run, minus current, N (paired) |  | -1.35 [-2.19, -0.51] | -0.75 [-1.32, -0.18] | -2.05 [-2.82, -1.28] | -3.00 [-3.71, -2.29] |
| full shuts by a real alarm, D3 / D5 | 22 / 19 | 20 / 21 | 21 / 19 | 24 / 20 | 0 / 0 |
| alarms while already shut, N / D3 / D5 | 0 / 1 / 2 | 0 / 0 / 0 | 0 / 1 / 1 | 0 / 0 / 0 | 0 / 0 / 0 |
| blocks of 100 with nothing served after first opening, N / D3 / D5 | 89 / 151 / 164 | 36 / 75 / 75 | 67 / 117 / 124 | 21 / 55 / 52 | 68 / 68 / 68 |
| **6. unnecessary collapses, 60 runs** | **12** | **3** | **14** | **4** | **0** |
| ... N / D3 / D5 | 4 / 5 / 3 | 0 / 2 / 1 | 4 / 7 / 3 | 1 / 2 / 1 | 0 / 0 / 0 |
| all collapses, N / D3 / D5 | 5 / 18 / 18 | 0 / 18 / 17 | 5 / 22 / 17 | 2 / 18 / 19 | 0 / 0 / 1 |
| requests inside collapses (unnecessary ones), N / D3 / D5 | 2700 (2100) / 10100 (2600) / 13400 (3400) | 0 (0) / 9600 (700) / 12400 (300) | 2900 (2300) / 10600 (2600) / 14100 (3000) | 1100 (500) / 10000 (800) / 15700 (500) | 0 (0) / 0 (0) / 300 (0) |
| **2. agreement on served at 3,000, N, %** | 96.31 ± 2.14 | 96.07 ± 1.64 | 96.30 ± 1.93 | 95.85 ± 1.63 | 97.96 ± 0.72 |
| ... minus current, points |  | -0.24 [-1.20, 0.72] | -0.01 [-0.32, 0.31] | -0.46 [-1.38, 0.46] | +1.65 [0.57, 2.73] |
| **2. agreement on served at end of stream, N, %** | 96.70 ± 1.61 | 96.51 ± 1.38 | 96.60 ± 1.65 | 96.52 ± 1.31 | 96.26 ± 1.00 |
| ... minus current, points |  | -0.20 [-0.86, 0.46] | -0.10 [-0.43, 0.23] | -0.18 [-0.88, 0.51] | -0.45 [-1.16, 0.26] |
| not in the rule: agreement on served at 1,000 / 2,000 / 5,000, N, % | 96.9 ± 1.9 / 95.2 ± 2.1 / 96.9 ± 1.5 | 95.7 ± 2.3 / 95.8 ± 1.7 / 96.3 ± 1.5 | 97.0 ± 1.9 / 95.4 ± 2.0 / 96.7 ± 1.7 | 95.7 ± 2.0 / 95.5 ± 1.7 / 96.4 ± 1.7 | 99.5 ± 0.5 / 98.9 ± 0.5 / 97.5 ± 0.9 |
| not in the rule: agreement on everything served in the first 3,000, N, % | 96.00 ± 1.34 | 95.99 ± 1.24 | 95.96 ± 1.14 | 95.82 ± 1.25 | 98.62 ± 0.30 |
| ... minus current, points |  | -0.01 [-0.59, 0.56] | -0.04 [-0.24, 0.17] | -0.18 [-0.79, 0.42] | +2.61 [1.97, 3.26] |
| share at 1,000 / 2,000, N, % | 31.4 ± 9.8 / 73.5 ± 20.0 | 45.7 ± 12.9 / 84.6 ± 6.1 | 33.1 ± 9.5 / 82.1 ± 14.8 | 56.4 ± 11.6 / 82.6 ± 13.8 | 25.6 ± 2.1 / 70.1 ± 2.2 |
| agreement on all served, N, pooled % (served / wrong) | 96.43 (152437 / 5447) | 96.24 (162048 / 6096) | 96.41 (154635 / 5549) | 96.18 (162873 / 6222) | 97.37 (154670 / 4062) |
| share at 3,000 / end, N, % | 82.7 ± 12.2 / 81.7 ± 19.6 | 85.5 ± 12.1 / 89.0 ± 6.8 | 82.5 ± 12.7 / 85.2 ± 10.6 | 86.5 ± 7.5 / 89.5 ± 4.9 | 80.0 ± 1.7 / 91.9 ± 0.9 |
| **3. claim minus truth, all served, N, points** | 1.43 ± 0.51 | 0.79 ± 0.55 | 1.43 ± 0.52 | 0.86 ± 0.57 | - |
| ... minus current, points |  | -0.64 [-0.85, -0.43] | -0.00 [-0.17, 0.16] | -0.57 [-0.78, -0.37] | - |
| **4. calls saved, N** | 7240 ± 386 | 7295 ± 201 | 7343 ± 358 | 7332 ± 202 | 7347 ± 35 |
| ... minus current |  | +55 [-112, 222] | +103 [24, 183] | +92 [-75, 260] | +107 [-80, 295] |
| calls saved, D3 / D5 | 6509 ± 414 / 6425 ± 428 | 6623 ± 333 / 6618 ± 172 | 6631 ± 380 / 6590 ± 303 | 6687 ± 332 / 6643 ± 211 | 7042 ± 23 / 7078 ± 32 |
| ... minus current, D3 / D5 |  | +114 [-40, 269] / +193 [11, 375] | +122 [-4, 248] / +166 [28, 303] | +178 [-7, 363] / +218 [6, 430] | +533 [339, 728] / +653 [450, 856] |
| **5. wrong on new kinds, first 1,000 after drift, D3** | 14.9 ± 16.8 | 15.9 ± 8.1 | 14.5 ± 13.2 | 16.1 ± 9.5 | 23.3 ± 6.1 |
| ... minus current |  | +1.0 [-6.9, 8.9] | -0.5 [-3.4, 2.5] | +1.1 [-5.5, 7.8] | +8.3 [0.2, 16.5] |
| **5. requests from drift to alarm, D3** (runs fired) | 95 ± 68 (20/20) | 89 ± 29 (20/20) | 94 ± 67 (20/20) | 87 ± 33 (20/20) | - (0/20) |
| ... minus current |  | -5 [-35, 25] | -0 [-8, 8] | -7 [-36, 22] | - |
| ... minus current, a run with no alarm counted as 1,000 |  | -5 [-35, 25] | -0 [-8, 8] | -7 [-36, 22] | +906 [874, 937] |
| wrong on all kinds, first 1,000 after drift, D3 | 21.0 ± 22.5 | 22.3 ± 10.6 | 21.4 ± 18.0 | 23.4 ± 12.1 | 36.4 ± 7.0 |
| **5. wrong on new kinds, first 1,000 after drift, D5** | 10.8 ± 9.2 | 10.9 ± 4.3 | 8.6 ± 6.5 | 10.8 ± 7.1 | 39.0 ± 7.1 |
| ... minus current |  | +0.1 [-4.1, 4.4] | -2.1 [-5.1, 0.8] | +0.0 [-4.1, 4.1] | +28.3 [24.9, 31.6] |
| **5. requests from drift to alarm, D5** (runs fired) | 83 ± 47 (20/20) | 69 ± 26 (20/20) | 76 ± 32 (20/20) | 70 ± 37 (19/20) | - (0/20) |
| ... minus current |  | -14 [-32, 4] | -7 [-23, 9] | -10 [-28, 7] | - |
| ... minus current, a run with no alarm counted as 1,000 |  | -14 [-32, 4] | -7 [-23, 9] | +34 [-60, 127] | +917 [895, 940] |
| wrong on all kinds, first 1,000 after drift, D5 | 15.2 ± 11.6 | 15.8 ± 4.7 | 12.3 ± 6.4 | 15.1 ± 8.4 | 56.1 ± 9.2 |
| blocks served on a relaxed or held threshold: blocks, served / wrong, agreement % | - | - | 186, 14206 / 453, 96.8 | 191, 11289 / 358, 96.8 | - |

| candidate | 1 shuts halved | 2 agreement 3,000 / end | 3 gap not larger | 4 calls saved not lower | 5 drift not worse | 6 collapses halved | by the rule |
|---|---|---|---|---|---|---|---|
| audit10 | **no**: 122 vs 222 (45% fewer) | yes: 96.07% / 96.51% (current 96.31% / 96.70%) | yes: 0.79 vs 1.43 points | yes: 7295 vs 7240 (paired +55 [-112, 222]) | yes: no difference beyond noise | yes: 3 vs 12 | fail |
| margin2 | **no**: 150 vs 222 (32% fewer) | yes: 96.30% / 96.60% (current 96.31% / 96.70%) | yes: 1.43 vs 1.43 points | yes: 7343 vs 7240 (paired +103 [24, 183]) | yes: no difference beyond noise | **no**: 14 vs 12 | fail |
| minhold_audit10 | yes: 61 vs 222 (73% fewer) | yes: 95.85% / 96.52% (current 96.31% / 96.70%) | yes: 0.86 vs 1.43 points | yes: 7332 vs 7240 (paired +92 [-75, 260]) | yes: no difference beyond noise; but the monitor fired in fewer runs in D5 (strict reading: fail) | yes: 4 vs 12 | passes only if part 5 is read by noise |
| fixed09 | yes: 0 vs 222 (100% fewer) | yes: 97.96% / 96.26% (current 96.31% / 96.70%) | **no**: makes no claim | yes: 7347 vs 7240 (paired +107 [-80, 295]) | **no**: worse: wrongNew D3, wrongNew D5, reaction D3, reaction D5; but the monitor fired in fewer runs in D3, D5 (strict reading: fail) | yes: 0 vs 12 | fail |

### 5b. Candidates settled by scenario N alone, seeds 0 to 19

D3 and D5 are the same run as N up to request 3,000 and 5,000. So a candidate's shuts and collapses in N before
those points are already fixed in D3 and D5, which gives a floor for its 60-run total ("at least"); and parts 2
to 4 are measured on N only. Each candidate below fails at least one part on that basis, so its drift scenarios
were not run.

| measure | current | sticky | two | minhold | unitw | win4000 | winall | sticky_winall |
|---|---|---|---|---|---|---|---|---|
| **1. full shuts not caused by a real alarm**, N / D3 / D5 | 60 / 77 / 85 | 31 / - / - | 50 / - / - | 39 / - / - | 21 / - / - | 50 / - / - | 47 / - / - | 20 / - / - |
| ... of which recalibration shuts, N / D3 / D5 | 54 / 76 / 82 | 23 / - / - | 41 / - / - | 32 / - / - | 11 / - / - | 46 / - / - | 45 / - / - | 18 / - / - |
| ... of which monitor alarms with no drift yet, N / D3 / D5 | 6 / 1 / 3 | 8 / - / - | 9 / - / - | 7 / - / - | 10 / - / - | 4 / - / - | 2 / - / - | 2 / - / - |
| ... per run, minus current, N (paired) |  | -1.45 [-2.29, -0.61] | -0.50 [-1.27, 0.27] | -1.05 [-1.77, -0.33] | -1.95 [-2.67, -1.23] | -0.50 [-1.10, 0.10] | -0.65 [-1.16, -0.14] | -2.00 [-2.71, -1.29] |
| alarms while already shut, N / D3 / D5 | 0 / 1 / 2 | 0 / - / - | 0 / - / - | 0 / - / - | 0 / - / - | 0 / - / - | 0 / - / - | 0 / - / - |
| blocks of 100 with nothing served after first opening, N / D3 / D5 | 89 / 151 / 164 | 49 / - / - | 74 / - / - | 56 / - / - | 14 / - / - | 74 / - / - | 73 / - / - | 34 / - / - |
| **6. unnecessary collapses**, N / D3 / D5 | 4 / 5 / 3 | 5 / - / - | 6 / - / - | 6 / - / - | 2 / - / - | 1 / - / - | 0 / - / - | 3 / - / - |
| all collapses, N / D3 / D5 | 5 / 18 / 18 | 7 / - / - | 6 / - / - | 7 / - / - | 3 / - / - | 2 / - / - | 1 / - / - | 3 / - / - |
| requests inside collapses (unnecessary ones), N / D3 / D5 | 2700 (2100) / 10100 (2600) / 13400 (3400) | 3700 (3000) / - / - | 3500 (3500) / - / - | 2200 (1900) / - / - | 1300 (900) / - / - | 1000 (400) / - / - | 600 (0) / - / - | 900 (900) / - / - |
| **2. agreement on served at 3,000, N, %** | 96.31 ± 2.14 | 95.98 ± 1.72 | 96.33 ± 1.57 | 96.96 ± 1.24 | 95.75 ± 1.33 | 96.06 ± 2.05 | 96.06 ± 2.05 | 95.91 ± 1.76 |
| ... minus current, points |  | -0.33 [-1.39, 0.73] | +0.02 [-0.58, 0.61] | +0.65 [-0.18, 1.47] | -0.56 [-1.27, 0.15] | -0.25 [-0.42, -0.07] | -0.25 [-0.42, -0.07] | -0.40 [-1.43, 0.63] |
| **2. agreement on served at end of stream, N, %** | 96.70 ± 1.61 | 96.35 ± 2.06 | 97.12 ± 1.45 | 96.90 ± 1.66 | 97.28 ± 0.98 | 95.70 ± 1.79 | 95.13 ± 1.86 | 94.82 ± 1.43 |
| ... minus current, points |  | -0.35 [-1.02, 0.31] | +0.42 [-0.24, 1.08] | +0.20 [-0.53, 0.93] | +0.58 [-0.07, 1.23] | -1.01 [-1.80, -0.21] | -1.58 [-2.41, -0.74] | -1.88 [-2.54, -1.22] |
| not in the rule: agreement on served at 1,000 / 2,000 / 5,000, N, % | 96.9 ± 1.9 / 95.2 ± 2.1 / 96.9 ± 1.5 | 95.5 ± 2.3 / 96.1 ± 1.9 / 95.9 ± 2.2 | 96.3 ± 2.0 / 95.7 ± 1.9 / 96.6 ± 1.8 | 95.1 ± 2.3 / 96.6 ± 2.1 / 97.3 ± 1.5 | 95.3 ± 2.2 / 94.3 ± 2.3 / 97.1 ± 1.3 | 96.9 ± 1.9 / 95.2 ± 2.1 / 96.1 ± 1.6 | 96.9 ± 1.9 / 95.2 ± 2.1 / 95.9 ± 1.7 | 95.5 ± 2.3 / 96.1 ± 1.9 / 95.2 ± 1.7 |
| not in the rule: agreement on everything served in the first 3,000, N, % | 96.00 ± 1.34 | 95.93 ± 1.17 | 96.21 ± 1.06 | 96.30 ± 1.35 | 94.94 ± 1.54 | 95.94 ± 1.33 | 95.94 ± 1.33 | 95.91 ± 1.18 |
| ... minus current, points |  | -0.07 [-0.68, 0.53] | +0.21 [-0.21, 0.63] | +0.30 [-0.25, 0.85] | -1.06 [-1.50, -0.62] | -0.06 [-0.10, -0.01] | -0.06 [-0.10, -0.01] | -0.09 [-0.68, 0.51] |
| share at 1,000 / 2,000, N, % | 31.4 ± 9.8 / 73.5 ± 20.0 | 52.8 ± 14.3 / 75.9 ± 20.4 | 34.1 ± 7.7 / 80.5 ± 11.9 | 66.0 ± 13.6 / 70.9 ± 18.8 | 64.3 ± 12.6 / 85.4 ± 8.8 | 31.4 ± 9.8 / 73.5 ± 20.0 | 31.4 ± 9.8 / 73.5 ± 20.0 | 52.8 ± 14.3 / 75.9 ± 20.4 |
| agreement on all served, N, pooled % (served / wrong) | 96.43 (152437 / 5447) | 95.87 (159496 / 6592) | 96.52 (153491 / 5339) | 96.58 (154393 / 5279) | 96.56 (158509 / 5447) | 95.91 (159845 / 6544) | 95.57 (162182 / 7183) | 95.39 (166380 / 7662) |
| share at 3,000 / end, N, % | 82.7 ± 12.2 / 81.7 ± 19.6 | 85.1 ± 9.8 / 84.2 ± 21.0 | 84.7 ± 9.0 / 84.0 ± 15.5 | 82.4 ± 5.4 / 83.5 ± 15.6 | 84.7 ± 7.8 / 85.5 ± 7.0 | 83.8 ± 12.1 / 90.4 ± 8.5 | 83.8 ± 12.1 / 91.9 ± 9.6 | 85.6 ± 9.9 / 94.9 ± 2.7 |
| **3. claim minus truth, all served, N, points** | 1.43 ± 0.51 | 1.35 ± 0.85 | 1.34 ± 0.62 | 1.21 ± 0.63 | 1.02 ± 0.49 | 1.27 ± 0.68 | 1.31 ± 0.77 | 1.18 ± 0.78 |
| ... minus current, points |  | -0.08 [-0.39, 0.24] | -0.09 [-0.35, 0.17] | -0.22 [-0.55, 0.10] | -0.41 [-0.68, -0.14] | -0.17 [-0.38, 0.05] | -0.12 [-0.38, 0.13] | -0.25 [-0.56, 0.05] |
| **4. calls saved, N** | 7240 ± 386 | 7575 ± 381 | 7289 ± 362 | 7332 ± 359 | 7528 ± 194 | 7592 ± 247 | 7704 ± 299 | 7901 ± 228 |
| ... minus current |  | +336 [218, 453] | +50 [-53, 152] | +92 [-7, 191] | +289 [120, 458] | +353 [205, 500] | +465 [271, 658] | +661 [488, 834] |
| blocks served on a relaxed or held threshold: blocks, served / wrong, agreement % | - | 981, 86264 / 3972, 95.4 | 44, 3197 / 114, 96.4 | 124, 9667 / 452, 95.3 | - | - | - | 1069, 95924 / 4642, 95.2 |

| candidate | 1 shuts halved | 2 agreement 3,000 / end | 3 gap not larger | 4 calls saved not lower | 5 drift not worse | 6 collapses halved | by the rule |
|---|---|---|---|---|---|---|---|
| sticky | open: N: 31 vs 60 (48% fewer); over 60 runs at least 71, limit 111 | yes: 95.98% / 96.35% (current 96.31% / 96.70%) | yes: 1.35 vs 1.43 points | yes: 7575 vs 7240 (paired +336 [218, 453]) | open: drift not run | **no**: N: 5 vs 4; over 60 runs at least 10, limit 6 | fail (settled by N) |
| two | **no**: N: 50 vs 60 (17% fewer); over 60 runs at least 114, limit 111 | yes: 96.33% / 97.12% (current 96.31% / 96.70%) | yes: 1.34 vs 1.43 points | yes: 7289 vs 7240 (paired +50 [-53, 152]) | open: drift not run | **no**: N: 6 vs 4; over 60 runs at least 11, limit 6 | fail (settled by N) |
| minhold | open: N: 39 vs 60 (35% fewer); over 60 runs at least 95, limit 111 | yes: 96.96% / 96.90% (current 96.31% / 96.70%) | yes: 1.21 vs 1.43 points | yes: 7332 vs 7240 (paired +92 [-7, 191]) | open: drift not run | **no**: N: 6 vs 4; over 60 runs at least 12, limit 6 | fail (settled by N) |
| unitw | open: N: 21 vs 60 (65% fewer); over 60 runs at least 42, limit 111 | **no**: 95.75% / 97.28% (current 96.31% / 96.70%) | yes: 1.02 vs 1.43 points | yes: 7528 vs 7240 (paired +289 [120, 458]) | open: drift not run | open: N: 2 vs 4; over 60 runs at least 3, limit 6 | fail (settled by N) |
| win4000 | **no**: N: 50 vs 60 (17% fewer); over 60 runs at least 138, limit 111 | **no**: 96.06% / 95.70% (current 96.31% / 96.70%) | yes: 1.27 vs 1.43 points | yes: 7592 vs 7240 (paired +353 [205, 500]) | open: drift not run | open: N: 1 vs 4; over 60 runs at least 1, limit 6 | fail (settled by N) |
| winall | **no**: N: 47 vs 60 (22% fewer); over 60 runs at least 135, limit 111 | **no**: 96.06% / 95.13% (current 96.31% / 96.70%) | yes: 1.31 vs 1.43 points | yes: 7704 vs 7240 (paired +465 [271, 658]) | open: drift not run | open: N: 0 vs 4; over 60 runs at least 0, limit 6 | fail (settled by N) |
| sticky_winall | open: N: 20 vs 60 (67% fewer); over 60 runs at least 59, limit 111 | **no**: 95.91% / 94.82% (current 96.31% / 96.70%) | yes: 1.18 vs 1.43 points | yes: 7901 vs 7240 (paired +661 [488, 834]) | open: drift not run | **no**: N: 3 vs 4; over 60 runs at least 8, limit 6 | fail (settled by N) |

### 5c. minhold_audit10 on seeds it had not seen (20 to 39), against the current gate on the same seeds

| measure | current_s2 | minhold_audit10_s2 |
|---|---|---|
| **1. full shuts not caused by a real alarm, 60 runs** | **213** | **62** |
| ... N / D3 / D5 (20 runs each) | 59 / 78 / 76 | 17 / 20 / 25 |
| ... of which recalibration shuts, N / D3 / D5 | 52 / 78 / 75 | 13 / 19 / 23 |
| ... of which monitor alarms with no drift yet, N / D3 / D5 | 7 / 0 / 1 | 4 / 1 / 2 |
| ... per run, minus current, N (paired) |  | -2.10 [-2.93, -1.27] |
| full shuts by a real alarm, D3 / D5 | 24 / 21 | 20 / 21 |
| alarms while already shut, N / D3 / D5 | 2 / 3 / 2 | 0 / 0 / 0 |
| blocks of 100 with nothing served after first opening, N / D3 / D5 | 86 / 153 / 145 | 15 / 49 / 56 |
| **6. unnecessary collapses, 60 runs** | **13** | **6** |
| ... N / D3 / D5 | 4 / 7 / 2 | 1 / 3 / 2 |
| all collapses, N / D3 / D5 | 4 / 20 / 18 | 1 / 20 / 20 |
| requests inside collapses (unnecessary ones), N / D3 / D5 | 3600 (3600) / 10600 (3200) / 13100 (1000) | 400 (400) / 13000 (2200) / 18500 (1600) |
| **2. agreement on served at 3,000, N, %** | 96.45 ± 1.66 | 95.49 ± 1.22 |
| ... minus current, points |  | -0.96 [-1.71, -0.21] |
| **2. agreement on served at end of stream, N, %** | 96.21 ± 1.62 | 96.11 ± 1.14 |
| ... minus current, points |  | -0.10 [-0.84, 0.65] |
| not in the rule: agreement on served at 1,000 / 2,000 / 5,000, N, % | 96.6 ± 2.2 / 95.5 ± 1.6 / 96.5 ± 1.5 | 95.1 ± 2.3 / 95.8 ± 1.3 / 96.4 ± 1.8 |
| not in the rule: agreement on everything served in the first 3,000, N, % | 95.88 ± 1.16 | 95.49 ± 1.20 |
| ... minus current, points |  | -0.39 [-1.04, 0.25] |
| share at 1,000 / 2,000, N, % | 29.7 ± 8.6 / 81.6 ± 17.6 | 61.2 ± 13.0 / 84.7 ± 6.4 |
| agreement on all served, N, pooled % (served / wrong) | 96.42 (154790 / 5549) | 96.17 (163414 / 6255) |
| share at 3,000 / end, N, % | 84.2 ± 7.8 / 86.3 ± 12.6 | 87.5 ± 5.3 / 91.6 ± 4.0 |
| **3. claim minus truth, all served, N, points** | 1.43 ± 0.49 | 0.85 ± 0.53 |
| ... minus current, points |  | -0.59 [-0.88, -0.29] |
| **4. calls saved, N** | 7352 ± 354 | 7356 ± 181 |
| ... minus current |  | +4 [-152, 159] |
| calls saved, D3 / D5 | 6457 ± 393 / 6581 ± 341 | 6661 ± 309 / 6598 ± 282 |
| ... minus current, D3 / D5 |  | +205 [34, 376] / +17 [-124, 158] |
| **5. wrong on new kinds, first 1,000 after drift, D3** | 7.8 ± 5.8 | 9.4 ± 5.3 |
| ... minus current |  | +1.6 [-1.2, 4.5] |
| **5. requests from drift to alarm, D3** (runs fired) | 62 ± 37 (20/20) | 56 ± 24 (19/20) |
| ... minus current |  | -8 [-27, 11] |
| ... minus current, a run with no alarm counted as 1,000 |  | +41 [-64, 146] |
| wrong on all kinds, first 1,000 after drift, D3 | 11.7 ± 6.4 | 14.6 ± 6.6 |
| **5. wrong on new kinds, first 1,000 after drift, D5** | 11.6 ± 7.5 | 14.3 ± 14.5 |
| ... minus current |  | +2.7 [-3.3, 8.7] |
| **5. requests from drift to alarm, D5** (runs fired) | 78 ± 35 (20/20) | 85 ± 53 (20/20) |
| ... minus current |  | +7 [-17, 30] |
| ... minus current, a run with no alarm counted as 1,000 |  | +7 [-17, 30] |
| wrong on all kinds, first 1,000 after drift, D5 | 16.9 ± 9.8 | 20.1 ± 17.0 |
| blocks served on a relaxed or held threshold: blocks, served / wrong, agreement % | - | 205, 12701 / 541, 95.7 |

| candidate | 1 shuts halved | 2 agreement 3,000 / end | 3 gap not larger | 4 calls saved not lower | 5 drift not worse | 6 collapses halved | by the rule |
|---|---|---|---|---|---|---|---|
| minhold_audit10_s2 | yes: 62 vs 213 (71% fewer) | **no**: 95.49% / 96.11% (current 96.45% / 96.21%) | yes: 0.85 vs 1.43 points | yes: 7356 vs 7352 (paired +4 [-152, 159]) | yes: no difference beyond noise; but the monitor fired in fewer runs in D3 (strict reading: fail) | yes: 6 vs 13 | fail |

## 6. Recommendation

**By the rule: none of the candidates passes. Leave the gate as it is, and say on the page why it shuts.**

| candidate | why it fails |
|---|---|
| two | removes 17% of shuts in N; at least 114 over the 60 runs (limit 111); collapses not reduced |
| margin2 | 150 shuts against 222 (32% fewer); collapses 14 against 12. A 2-point margin is too small: the bound is more than 2 points under target in 41 of 54 shuts |
| (b) | already in the engine |
| win4000, winall | the old records make the gate too sure late in the run: agreement at the end of the stream 95.7% and 95.1% against 96.7% (1.0 and 1.6 points lower, intervals exclude zero). They also leave the early shuts untouched (the window is not what limits the sample in the first 2,000 requests) |
| fixed09 | reference. No shuts, no collapses, 97.4% agreement on everything served in N and as many calls saved (+107 [-80, 295]). But it makes no claim, has no monitor, and after drift serves 39 wrong answers on new kinds in the first 1,000 requests against 10.8 (D5; 23 against 15 in D3) |
| sticky | shuts in N 31 against 60; collapses not reduced (5 against 4 in N, at least 10 over 60 runs, limit 6); agreement on everything served 95.9% against 96.4% |
| unitw | few shuts (21 in N) and more calls saved, but too sure early: agreement at 3,000 is 95.75% against 96.31% (allowed: 95.81%), and on everything served in the first 3,000 requests 94.9% against 96.0% (interval -1.5 to -0.6) |
| sticky_winall | agreement at the end 94.8% |
| minhold | collapses not reduced (6 against 4 in N) |
| audit10 | **the near miss.** 122 shuts against 222: 45% fewer, the rule asks for 50%. Everything else passes: collapses 3 against 12; agreement 96.07% / 96.51% (current 96.31% / 96.70%); claim minus truth 0.79 points against 1.43; calls saved +55 [-112, 222] in N, +114 and +193 with drift; wrong answers on new kinds +1.0 and +0.1 (within noise); alarm no slower |
| minhold_audit10 | on seeds 0 to 19 it passes every measured part (61 shuts against 222, collapses 4 against 12) except that in one D5 run the monitor never fired. On seeds 20 to 39, which it had not seen, it **fails part 2**: agreement at 3,000 is 95.49% against 96.45%, 0.96 points lower (interval -1.71 to -0.21), and again one run without an alarm. On seeds 0 to 19 it had cleared the same limit by 0.04 points. Not eligible |

What the comparison says, beyond pass and fail:

- Every rule that removes the flicker by trusting the thin evidence sooner pays for it in agreement somewhere:
  sticky over the whole run, unitw and minhold_audit10 in the first 3,000 requests, the longer windows at the end.
  The shuts are the visible price of a gate that refuses to promise 95% on a dozen effective checks.
- The one lever that does not trade the promise away is buying more evidence. Auditing 10% changes nothing in
  the rule, removes the collapses, halves the gap between claim and truth, and costs no calls on balance (fewer
  shuts pay for the extra audits). It stops short of the rule's 50% because the weight artefact is still there
  with weight 10 (16 of its 33 shuts in N).
- If the owner of the rule is willing to accept 45% in place of 50%, audit10 is the change to make, after one
  more check: it has only been run on seeds 0 to 19, and the last candidate shows why a second set of seeds is
  worth 15 minutes. In the engine it is one number (`this.audit = opts.audit ?? 0.05`); the two pilot-parity
  tests (`tests/fixed_order.mjs`, `tests/statistical.mjs`) would have to pin `audit: 0.05`, and "one in twenty"
  and "weight 20" in METHOD.md, README.md and `tools/make_results.mjs` would change. None of that was done or
  tested here.
- No patch is delivered, because no change is recommended. The diff and test written for minhold_audit10 before
  it failed its confirmation are kept in `rejected/` for the record only: the engine diff reproduces the measured
  rule request for request (`lab/parity3.mjs`) and its test fails before and passes after, but the project's own
  tests and `tools/make_results.mjs` were not run on it. Do not apply it.

## 7. Sentences for the page when the gate shuts

The engine's `gate-shut` event already carries the numbers (`info.basis`, `info.records`, `info.lower`). With seed
7's shut at request 1,800 they read:

> Gate shut at request 1,800: on 262 of its 1,068 recent checked answers the most it could promise was 94.4%,
> under the 95% target. This is caution on a small sample, not a fault it has found: over 20 test runs the small
> model's answers during such shuts agreed with the big model 96.2% of the time, against 96.1% just before.

When no threshold has enough checks at all (`info.lower` is null; seed 7 at 9,200):

> Gate shut at request 9,200: it has only 117 checked answers since the last alarm, too few for any threshold
> to rest on the 30 it needs.

Two more that would need numbers the engine does not send yet (the audits among the checks and the effective
sample at the old threshold; and, for a jump, the old threshold and the confidence of the missed audit):

> Gate shut at request 600: nothing went wrong. One audit agreed, but an audit counts for 20 answers, so the 42
> checked answers above its threshold now weigh like 8, and it needs 30.

> Threshold raised from 0.97 to 0.999 at request 5,800: one audited answer at confidence 0.999 was wrong, and
> with 74 audits to go on the gate now trusts only answers above it. The small model answers about 45% of
> requests instead of 77% for the next several hundred; its answers have not got worse (98.7% agreement on the
> requests it would have taken).

## 8. Not checked

- The exact run reported from the page (drop at about 8,700, "48 checked messages", "lower bound 97.8%"). Node,
  seed 7, current engine and data, gives the run in section 4 instead.
- Anything in a browser. The project's tests and `tools/make_results.mjs` on a changed engine (no change is
  recommended, so none was run).
- audit10, and every candidate other than minhold_audit10, on seeds other than 0 to 19.
- The stand-in big model, runs with the monitor off, drift at points other than 3,000 and 5,000, a margin other
  than 2 points, a hold longer than one check, windows other than 4,000 and unlimited, audit rates other than 10%.
- A weakness of the monitor that showed up on the way and belongs to it, not to any gate rule: after an alarm it
  needs about 300 requests before it can fire again, so drift that starts just after a false alarm goes
  unnoticed. It happened in 2 of the 80 drift runs of minhold_audit10 (false alarms 122 and 88 requests before
  the drift point) and in none of the 80 of the current gate, where 3 runs had a false alarm in the 300 requests
  before drift and still fired.
- The collapse definition is mine (`PREREG.md`); with 12 unnecessary collapses in 60 runs for the current gate,
  "halved" is a comparison of small counts (the same rule on seeds 20 to 39 gives 13).

## 9. Files

- `RESULTS.md` this file; `PREREG.md` definitions and candidate list with the times they were fixed.
- `lab/make_engine_x.mjs` builds the instrumented engine (`proj/src/engine_x.js`) from the engine copy
  `engine.orig.js`; `lab/run.mjs` runs one rule over seeds and scenarios; `lab/queue.txt` the jobs in the order
  they ran; `lab/diagnose.mjs <name> [--list]` the cause tables and every shut and collapse;
  `lab/compare.mjs current <names>` the tables in section 5; `lab/parity.mjs`, `lab/parity2.mjs`,
  `lab/parity3.mjs` the identity checks.
- `out/<name>.json` every per-seed number (`<name>_D.json` holds D3 and D5 where they were run later;
  `*_s2.json` are seeds 20 to 39); `out/diagnose_current.txt` the full diagnosis listing.
- `rejected/` the diff and test of the candidate that failed its confirmation. Not for use.
