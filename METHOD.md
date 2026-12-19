# takeover: method

Author: Angad Sankhla. Numbers in this file come from the tests and result files named next to them;
`results/RESULTS.md` has the full tables.

## What the demo shows

Public banking customer queries (the Banking77 dataset) arrive one at a time. At first a big model answers
all of them. A small model (29,645 weights) learns from those answers inside the browser tab, and a gate lets
it answer the queries it is sure about. One in ten of its answers is still sent to the big model as a
check. A button changes the traffic: kinds of query the small model has never seen start to arrive. A monitor
notices the small model slipping and hands the work back to the big model until the small one has caught up.
A visitor can also type a message and see where it would go and why.

Teaching a small model from a big one behind a confidence gate is a well-known idea. This project is a
demonstration of it with measured results and limits, not a discovery.

## Where the big model's answers come from

Nothing is called while the demo runs. The big model's answer to every one of the 13,083 queries was
collected once and saved in `data/teacher.json`; the page replays that file.

- The shipped file holds the answers of **deepseek-flash (DeepSeek-V4.1-Flash-1214)**, asked on 2026-12-18
  through DeepSeek's API: 77 intent names with a one-line description each, 3 example queries per intent from
  the dataset's train split (231 examples), 20 queries per call, thinking off, temperature 0, every answer
  checked against the 77 names.
- How often it gives the dataset's own label depends on which queries are counted, so each figure names its
  set: **87.2% of the 12,852 queries that were not prompt examples** (11,205; 95% interval 86.6 to 87.8); **90.0% of the 9,996 queries in the stream before a traffic change** (8,995;
  `results/RESULTS.md` section 3), which is higher because the stream leaves out the held-out kinds and the
  240 queries the big model puts into one of them. Counting the 231 prompt examples as well, all of which
  it gives the label it was shown, it is 87.4% of all 13,083 (11,436); that figure flatters it and is not
  used anywhere else.
- Where the big model differs from the dataset, the demo still treats its answer as the answer:
  **"agreement" always means agreement with the big model, not with the dataset, and is not accuracy.**
  Accuracy against the dataset's labels is reported separately (Results in brief, and limit 4).
- Before those answers existed, the dataset's own labels stood in for the big model (the "stand-in"). The
  Python pilot and the parity tests below use the stand-in; `results/RESULTS.md` shows both side by side.
- Swapping the big model is one file: `data/teacher.json` =
  `{kind: "model" | "stand-in", name, note, answers: [13,083 intent ids], promptExampleIds: [rows]}`.
  `python tools/build_data.py --teacher <file> --prompt-examples <file with "ids">` imports one and refreshes
  the counts in `data/meta.json`. A file with any other `kind`, or an answer that is not a whole number
  from 0 to 76, is refused with an error rather than guessed at.
- **The small model never trains on a query before deciding on it.** A query is routed with the model as it
  stood at the start of its block of 100; its big-model answer (if one was bought) joins the training set only
  when that block is over. Answers the system did not buy are never used for training, for the gate or for
  the monitor; they are used only for the "checked afterwards" numbers on the page.
  `tests/engine_checks.mjs` and an independent review (flipping every unbought answer changed no route)
  cover this.

## The data

- **Queries:** Banking77, `PolyAI/banking77` at revision `1846984189f2bc0ac51c6fc3a600fa9e1714e0c6`, train
  (10,003) and test (3,080) pooled: 13,083 queries, 77 intents, licence CC BY 4.0. These are public banking
  customer queries. Where they came from is not stated: the paper says only that the dataset "comprises
  13,083 customer service queries labeled with 77 intents" (Casanueva et al., "Efficient Intent Detection
  with Dual Sentence Encoders", NLP for ConvAI workshop, ACL 2020, arXiv:2003.04807, section 3), and the
  "Source Data" fields of the dataset card are empty.
- **Embeddings:** `Xenova/all-MiniLM-L6-v2` at revision `751bff37182d3f1213fa05d7196b954e230abad9`,
  `onnx/model_quantized.onnx` (Apache-2.0), mean over tokens, L2-normalised, 384 numbers per query. They were
  made once in Python for the pilot and are shipped as int8 (`data/emb.i8`, value × 0.00247560511). The same
  model file is in `model/` for typed messages, cut into parts of at most 8 MB.
- **Download:** `data/` is 5.9 MB before compression (embeddings 5.0 MB, texts 0.8 MB).
- **Left out of every stream:** the 231 queries shown to the big model as prompt examples (it saw their
  labels). 45 of them carry a held-out label.
- **Held-out kinds:** 15 intents are kept back for the drift button. They are the same 15 in every run: the
  set the pilot drew for its stream order 0 (`numpy default_rng([0, 1]).choice(77, 15, replace=False)`),
  listed in `data/meta.json`. The pilot drew a new set for each order; the demo does not, so a seed changes
  the order of queries, not which kinds are held back.
- **Which queries can appear when.** Before drift: queries whose dataset label *and* big-model answer are
  both outside the held-out intents, so the small model never sees a held-out intent as a label before the
  button is pressed. That removes 240 further queries (label not held out, big model answers a held-out
  intent) and leaves **9,996**. After drift, 30% of requests are drawn from the **2,616** queries whose
  dataset label is held out (the big model gives 288 of them an intent that is not held out; they stay in,
  because "new kind" is defined by the dataset). By dataset label alone the split would have been
  10,422 / 2,661.
- **No query is shown twice.** A run without drift therefore ends at 9,996 requests. If drift is pressed
  before about request 1,300 the held-out queries run out first; the engine works out the exact end the
  moment the button is pressed and tells the page.

## The algorithm

It is a port of the Python pilot (`takeover_sim.py`, primary configuration: calibrated gate with the safety
margin, 5% audits, monitor on). `src/engine.js` is the whole of it. The page runs it with 10% audits
by default; that is the one setting that differs from the pilot's ("The audit rate" below).

**Stream.** A seed fixes the order of queries, the audit draws and the training shuffles. Requests are
handled in blocks of 100. The page and the tools that measure results set the engine up in one shared
place, `src/run_options.js`, so a measured run with seed s is the run the page shows for `?seed=s`: the
page's default run (seed 7, monitor on) is run 7 of the 20 in `results/results.json`, request for request,
and `tests/results_match_page.mjs` fails if that ever stops being true. It matters because the engine
draws one random number per requested request before it draws the audits: an earlier version of the
results asked for the engine's default 10,000 requests instead of the 9,996 that exist, which kept the
order of queries but changed every audit draw (those files are kept as `results/previous_settings_*`).

**Small model.** Multinomial logistic regression on the 384-number embedding: 77 × 384 weights and 77
offsets. Intents it has never been given as a label are masked out. After every block it adds the block's
bought answers to its training set and runs two passes of Adam (learning rate 0.03, batches of 64) over
everything it has, starting from its current weights. Its confidence is the probability it gives its top
intent.

**Gate.** Every request with a bought answer leaves a record: the small model's confidence, whether its
answer agreed, and a weight (1 if the big model answered the request; 10 if it was a 10% audit, since audited
requests stand for 10 served ones; 20 at 5% audits). After every block the gate looks at the records from the last 2,000
requests (or since the last monitor alarm) and picks the lowest confidence threshold for which agreement
above the threshold is, with a safety margin, at least 95%: a Wilson lower bound with z = 1 on the weighted
agreement, with an effective sample of at least 30. If no threshold qualifies the gate is shut and the big
model answers everything. The page shows the threshold, the agreement the gate claims, the lower bound it
actually required, and how many records they rest on.

**Audits.** Each request the small model answers is also sent to the big model with probability 10% (5% with
the page's Audits switch; the pilot and the first results used 5%, see "The audit rate" below). Audits count
as big-model calls.

**Monitor.** For every request, failure = it had a bought answer and the small model's answer differed. A
running sum (Bernoulli CUSUM) compares the recent failure rate with the rate over requests 100 to 1,100
back; when it reaches 8 the monitor alarms: the gate shuts at once, calibration records from before the
alarm are thrown away, and the gate reopens only when the rule above is met on records made since.

**Drift.** From the request after the button is pressed, each request is a held-out query with probability
30%.

**In the browser.** `src/worker.js` runs the engine one block ahead of what the page has shown, releases
the block's requests at the chosen speed, and refits in slices of a few milliseconds in between. A refitted
model and its gate go into service at a fixed request number, not at a moment in time, so nothing depends
on how fast the machine is. If drift is pressed in the middle of a block, that block is replayed with drift
on from the next request shown. The small model's arithmetic is float32 in WebAssembly SIMD
(`tools/kernels.wat`), with a plain-JS version that gives identical bits.

## Typed messages

`src/embedder.js` turns typed text into an embedding with the same model file, in the browser:
onnxruntime-web 1.31.1 (wasm, one thread, no worker) and tokenizers.js 0.2.0, both in `vendor/`, no CDN.
The message is then routed by the small model as it stands at that moment and is never trained on.

**One check exists for typed messages only.** A separate test (the pilot's `novelty_results.md`, run after the
pilot in Python, with the dataset's labels standing in for the big model) found that the confidence gate alone lets the small model answer 7 to 12% of sentences that have
nothing to do with banking, and that also asking "is this close to anything I have learned from?" cuts that
to under 1% while refusing about 3% of ordinary banking messages. By the rule fixed before that test the
check did **not** qualify for the stream's gate (it did not halve the share of new-kind requests served after
drift), so **the stream and every stream result in this project use the confidence gate alone**. For a typed
message the page applies it:

- similarity = cosine between the message and the nearest query the small model has a bought answer for;
- threshold = recomputed every 100 requests from the same records as the gate: among records where the
  small model agreed with the big one, the similarity below which 5% of the weight lies (needs 30 records);
- the small model answers a typed message only if it is confident enough *and* at least that similar.
  Otherwise the big model would, and the page says which of the two failed.

Measured here with the shipped big model (`tests/typed_messages.mjs`, 10 seeds at the page's default
settings, every sentence embedded on its own as in the browser; `results/typed_messages.json`), mean over
the 10 runs, with the novelty test's figures (Python, dataset labels as the stand-in, 5% audits) in
brackets:

| small model's state | off-topic sentences it would answer, confidence only | with the check | ordinary banking messages it had right that the check refuses |
|---|---|---|---|
| after 3,000 requests | 14.4%, runs from 6.5% to 23.5% (7.4%) | 1.0%, runs from 0.5% to 1.5% (0.8%) | 2.6% (2.9%) |
| at the end of a run | 21.5%, runs from 14.0% to 40.0% (11.6%) | 0.9%, runs from 0.5% to 1.5% (0.7%) | 2.4% (3.6%) |

The off-topic set is 200 sentences written by one person for that test (small talk, other industries,
gibberish, other languages, prompt-injection strings); 0.9% of them is about two
sentences. Still answered with the check at the end of a run, in at least one run: How do I activate my new SIM card? (10 of 10); refund (8 of 10); What was the exchange rate between the pound and the dollar in 1985? (1 of 10). The first is
one word from a banking question and the second is a single word; a check based on similarity to banking
queries cannot stop these. How much the confidence gate alone lets through varies a great deal from run to
run (14.0% to 40.0% at the end), because it depends on where the gate's threshold
happens to sit. The ordinary messages are 200 dataset queries kept out of the stream so the small model had
never seen them. With the engine at 5% audits the same test gave 17.1% (2.0% to 50.0%) and 1.0% at the end
of a run, and refused 2.8% (`results/typed_messages_audit5.json`).

## Results in brief

`results/RESULTS.md` (20 seeds, intervals, counts; `results/results.json` has every per-seed number).
Everything here is with the shipped big model and the page's own default settings (**10% audits**): 20 runs
of 9,996 requests, mean over the runs, then the 95% interval of that mean in brackets (± is the standard
deviation over runs). The figure for the same 20 seeds at 5% audits follows in round brackets as "(5%: ...)";
why the default is 10% and what that choice is worth as evidence is in "The audit rate" below. Two different
yardsticks are used and they must not be mixed: **being right** is measured against the dataset's labels;
**agreement** is the small model giving the big model's answer, whatever the dataset says.

Being right (no traffic change, monitor on):

- Judged by the dataset's labels, the big model alone is right on 90.0% of the 9,996 requests. The
  mixed system (the small model where it served, the big model elsewhere) is right on 89.5% [89.4, 89.7]:
  −0.4 points [−0.6, −0.3], paired within each run. (5%: 89.7% [89.6, 89.8],
  −0.3 points [−0.4, −0.2].)
- It gets there while saving 7,318 ± 223 [7,213, 7,423] of 9,996 big-model calls (73%),
  audits counted as calls. (5%: 7,283 ± 267 [7,158, 7,408], 73%.)

Agreement with the big model (same runs):

- Small model's share of requests over the trailing 500: 44% at 1,000, 83% at 2,000,
  87.7% ± 6.9 [84.4, 90.9] at 3,000, 88% at 5,000. (5%: 31%,
  74%, 85.6% ± 7.5 [82.1, 89.1], 87%.)
- Agreement on what it served: 95.9% ± 1.6 [95.1, 96.6] over the 500 requests
  before 3,000; 96.1% [95.8, 96.3] over whole runs (162,612 answers served in the 20 runs,
  6,380 differing). (5%: 96.3% ± 1.4 [95.6, 97.0]; 96.6%
  [96.3, 96.8], 153,349 served, 5,289 differing.)
- Why agreement is not accuracy: on the 12,424 served answers where the big model differs from the
  dataset's label, the small model gave the big model's answer 74.2% of the time (9,213), the
  dataset's label 18.4% (2,281) and a third answer 7.5% (930). On what it
  served, the small model matches the dataset's label 91.8% of the time; the big model
  would have matched it 92.4% of the time. (5%: 75.6% of 11,109.)

After a traffic change at request 5,000 (held-out kinds become 30% of traffic). **The 15 new kinds are the
same in all 20 runs, so these intervals reflect the order of requests, not the choice of kinds:**

- The monitor fired in 20 of 20 runs, 83 ± 37 [65, 100] requests after
  the change (median 71.5, range 37 to 163). (5%: 20 of
  20, 95 ± 50 [72, 118], median 80.)
- Wrong answers (differing from the big model's) served on the new kinds in the first 1,000 requests:
  14.5 [10.2, 18.8] with the monitor, 43.5 [34.5, 52.4] without. Paired by seed the
  difference is −28.9 [−35.5, −22.4]; fewer with the monitor in 20 of 20 runs, more in
  0. (5%: 14.6 [9.4, 19.7] and 37.5 [26.1, 48.9]; difference
  −22.9 [−30.7, −15.2]; fewer in 19, more in 0.) That is all the
  monitor is credited with. Over the same runs it costs 286 big-model calls
  [242, 330], and 33 [5, 61] when nothing changes.
- Share is back to 80% of its earlier level after a median of 1,124.5 requests with the monitor
  (682.5 without).

Real big model against the stand-in (the dataset's labels as the big model) on the same queries and seeds:
no difference outside noise in share, agreement, reaction time or wrong answers after drift. The real big
model saves somewhat more calls: +155 [24, 286] over a run. Of the 15 paired comparisons of share, agreement
and calls saved at five checkpoints, three have an interval that excludes zero, all of them calls saved (by
request 2,000, by 3,000 and at the end).

## What the parity tests showed

| question | test | result |
|---|---|---|
| Does the JS engine do what the Python pilot does, given the same order, audit draws and shuffles? | `tests/fixed_order.mjs` | No-drift order 0: all 10,000 requests routed identically; confidence differs by 5e-7 on average (float32 summation order). Drift order 0: identical for the first 6,600 requests including the alarm at request 5,036, then one recalibration falls the other way on a near-tie; rerunning that recalibration in JS on the pilot's own confidences gives the pilot's threshold, so it is float noise, not a porting difference. |
| Same statistics over 20 seeds? | `tests/statistical.mjs`, `results/standin_vs_pilot_parity.txt` | In the pilot's own setting (dataset labels as the big model): 37 comparisons with the pilot's 20 orders (share, agreement, gate estimate at six checkpoints, calls saved, reaction time, wrong answers after drift with and without the monitor): 2 intervals exclude zero, about what chance gives at 95%; none further than 3.5 standard errors. One thing to know: the monitor meant fewer wrong new-kind answers in 15 of 20 JS runs, against 20 of 20 in the pilot (mean difference −23.9 against −20.2). |
| Do int8 embeddings change the small model? | `tools/build_data.py` | Cosine to float32: min 0.99988. Test accuracy of the pilot's own student after 500 / 2,000 / 10,000 labels: 69.29 / 88.66 / 91.68% with float32, 69.23 / 88.59 / 91.70% with int8; paired differences at most 0.07 points against 0.3 to 1.5 points between shuffles. One order rerun in the pilot's code with int8 does not stay request-for-request identical (319 of 10,000 routes differ): the gate amplifies tiny differences, which is why the statistics are compared rather than single runs. |
| Does the browser embed like Python? | `tests/embedder_node.mjs`, `tests/browser.mjs` | Token ids identical for all 13,083 queries. Embeddings of 200 queries against the pilot's: cosine min 0.9877, mean 0.9941 (6 under 0.99). The small model gave the same top answer for 197 to 198 of 200 and the same route for 193 to 200 of 200, depending on the state it was in. Close, not identical; see the limits. |
| Same seed, same run? | `tests/determinism.mjs`, `tests/browser.mjs` | Yes: identical request for request at any speed, with pauses, typed messages, restarts, drift pressed by hand or scheduled at the same request, with either set of kernels, in Node and in Chromium. The one field that varies is `refit.ms`, a stopwatch reading. |
| Does the worker speak the protocol? | `tests/protocol.mjs` | Every message checked against `PROTOCOL.md`; each run replayed in a plain engine with identical numbers. |

Speed, measured in headless Chromium 160 on the development machine while other jobs were loading it
(load average 25 to 250 across three runs): data ready in 0.1 to 0.4 s; 1,700 to 2,200 requests a second
flat out over the first 3,000; a refit takes 22 to 26 ms under 1,000 labels, 49 to 67 ms at 1,000 to 2,000
and 91 to 105 ms above 2,000 (longest 113 to 135 ms), and runs in slices, so at 150 requests a second the
page still gets 18 ticks a second with no gap over 121 ms and no jump over 15 requests. In Node on the same
machine refits averaged 57 to 120 ms (longest 113 to 362 ms) and whole runs went at 540 to 1,280 requests a
second, depending on the load at the time. The embedding model loads in 0.9 to 1.4 s from local files
(38 MB, fetched as five parts of at most 8.4 MB); the first typed message then takes 70 to 105 ms and later
ones about 30 ms.

## Known weakness: the gate shuts when nothing is wrong

**How often, in the 20 measured runs** (page settings, no traffic change; `results/RESULTS.md` sections 2
and 7). At the default 10% audits the gate went from open to shut 41 times (2.05 per run,
between 0 and 5; 1 run without one), 28 of them in the first
2,200 requests and 8 by a false monitor alarm. It turned over-cautious without shutting
2 times, in 2 of the 20 runs: the small model's share fell 20 points or more under
the 500 requests before, with the gate open. At 5% audits, the setting the design was first tested with,
both happen more: 59 shuts (2.95 per run, 39 by request 2,200) and
15 over-cautious stretches in 11 of the 20 runs, 370 requests
per run inside them on average. In the page's default run (seed 7 at 10%) the gate shuts 2 times
early on (requests 600 and 900) and has no over-cautious stretch; the same seed at 5% shuts 5 times
before request 1,900 and has one long stretch late in the run (requests 8,100 to 8,800), which is the run
the explanation of this weakness was first written about.

**Why, and whether anything was wrong: a separate investigation at 5% audits.** The causes below were worked
out on 20 runs of the same engine at 5% audits with the same orders of queries but other audit draws (they
asked the engine for 10,000 requests instead of 9,996; see "Stream" above), plus the same seeds with a
traffic change at request 3,000 or 5,000: `results/gate_investigation.md`, with the plan written before the
candidates were run in `results/gate_investigation_plan.md`. Its counts describe the same behaviour, not
the identical runs: it saw 60 shuts where the measured runs at 5% have 59, 42 of them in the first
2,200 requests, a median shut of 100 requests (quartiles 100 to 200, longest 600), and four over-cautious
stretches by a stricter definition (three blocks in a row, 20 points down, with agreement still at 95% or
more), in which the share fell from about 85% to about 50% (77 to 45, 91 to 56, 80 to 51, 90 to 54) for 300
to 1,000 requests.

**Why.** At 5% audits a checked answer counts with weight 1 if the big model answered the request and
weight 20 if it was an audit (10 at the default 10%), and the gate requires an effective sample, (sum of weights)² / (sum of squared weights), of
at least 30.

- *Agreeing audits shrink the sample: 34 of the 60 shuts.* The gate has just opened on a few dozen weight-1
  answers. The first audits arrive with weight 20, and the effective sample at the threshold in use drops
  from about 54 to about 12, under the minimum, while the estimate is still 99%. No audit failed in the
  block before any of these 34 shuts. Shut, the gate buys 100 answers at weight 1, reopens, and the next
  audits shrink the sample again, until about 30 audits have accumulated. After a traffic change the same
  thing repeats, because the alarm drops the old records (57 and 58 such shuts in the two drift scenarios).
- *One or two failed audits among few audits: 17 of the 60.* With 20 to 40 audits above the threshold, one
  failed audit moves the weighted estimate by 2 to 4 points (1 failed audit in the last 100 requests in 12
  of these, 2 in 5).
- The other 9: 6 false monitor alarms, 2 where the sample shrank and one of the audits had failed, 1 where
  older checks left the 2,000-request window.
- *The over-cautious stretches* are one failed audit at very high confidence. Late in a run the gate rests on
  only 65 to 85 audits; one more failed audit puts the bound a fraction of a point under 95% at the old
  threshold, and the only threshold that still passes is just above that answer's confidence (0.98 to
  0.9994).

**These were false alarms.** For every shut, take the requests that arrived while it was shut and had
confidence at or above the threshold in force just before. The small model agreed with the big model on
96.2% of them (7,032 requests, 95% interval 95.7 to 96.6), against 96.1% on what it served in the 500
requests before each shut, and 96.4% over those whole runs. No single shut had agreement under 90%. During the
four over-cautious stretches agreement at the old share would have been 95.9% to 98.7%. So the shuts cost
big-model calls, not accuracy. Only the monitor's alarms after a real traffic change caught a real drop
(88.8%).

**Fixes tested.** Ten changes to the gate, and a fixed threshold as a reference, were judged by a six-part
rule fixed in advance: shuts not caused by a real alarm at least halved over 60 runs; agreement at 3,000 and
at the end at least 95% and not more than 0.5 points lower; the gap between claim and truth not larger;
calls saved not lower; nothing worse after drift beyond noise; unnecessary over-cautious stretches at least
halved. **None passed, so the gate is shipped unchanged.**

| change | result |
|---|---|
| audit 10% instead of 5% | **the nearest miss**: 122 shuts against 222 (45% fewer; the rule asks for 50%). Everything else passed: over-cautious stretches 3 against 12, claim minus truth 0.79 points against 1.43, calls saved +55 [−112, 222]. Run on seeds 0 to 19 only |
| keep the old threshold for one more check | 17% fewer shuts; over-cautious stretches not reduced |
| accept a bound within 2 points of target | 32% fewer shuts; over-cautious stretches 14 against 12 |
| calibration window of 4,000 requests, or unlimited | agreement at the end of the stream 95.7% and 95.1% against 96.7% |
| keep the threshold while the checked answers above it average 95% | over-cautious stretches not reduced; with the unlimited window, agreement at the end 94.8% |
| every checked answer at weight 1 | few shuts (21 against 60 without a traffic change) but too sure early: agreement at 3,000 is 95.75% against 96.31% |
| hold the threshold while its sample is under 30 | over-cautious stretches not reduced |
| the same with 10% audits | passed on seeds 0 to 19, then failed on seeds 20 to 39, which it had not been tuned on: agreement at 3,000 was 0.96 points lower (interval −1.71 to −0.21) |
| fixed threshold 0.9, no calibration, no monitor (reference) | never shuts and saves as many calls without a traffic change (+107 [−80, 295]) at 97.4% agreement on everything served, but it makes no claim and has no monitor: after a traffic change at 5,000 it served 39.0 wrong answers on the new kinds in the first 1,000 requests against the gate's 10.8 in those runs (+28.3 [24.9, 31.6]); at 3,000, 23.3 against 14.9 |

Every rule that removed the flicker by trusting thin evidence sooner paid for it in agreement somewhere.
The page says why the gate shut each time, with the live numbers, and whether any audit had failed since it
opened.

## The audit rate: why the demo starts on 10%

**What was fixed in advance, and what was not.** The design was first tested at 5% audits: that rate comes
from the pilot and was fixed before any results. The gate investigation above then tested ten changes
against a rule fixed in advance, and auditing 10% instead of 5% was the nearest miss: shuts fell 45% where
the rule required 50%. So 10% audits is **not** a fix that passed a pre-set test. After that, a sweep of
audit rates from 5% to 40% on the same 20 seeds, with the page's settings, showed that 10% saves as many
big-model calls as 5% with fewer false-alarm shuts and far fewer over-cautious stretches, at about half a
point lower agreement. The demo therefore starts on 10%: **a setting chosen after seeing those results.**
Every headline number in this file is for 10%, the 5% figure is given beside it, and the page's Audits
switch runs either.

At 10% an audited answer weighs 10 in the gate instead of 20, and the audit draws are the same numbers, so
every answer audited at 5% is also audited at 10% for as long as the two runs route alike.

10% against 5% on the same 20 seeds (`results/RESULTS.md` section 7; differences are 10% minus 5%, paired
by seed, with the 95% interval of the mean):

| | 10% (default) | 5% | 10% minus 5% |
|---|---|---|---|
| gate shuts in 20 runs, no traffic change | 41 (2.05 per run) | 59 (2.95 per run) | −0.90 per run [−1.78, −0.02] |
| over-cautious stretches in 20 runs | 2, in 2 runs | 15, in 11 runs | −0.65 per run [−1.03, −0.27] |
| big-model calls saved of 9,996 | 7,318 ± 223 | 7,283 ± 267 | +35 [−117, 187]; 10% saves more in 10 seeds, fewer in 10 |
| audits per run (each is a big-model call) | 813 | 384 | |
| small model's share of all requests | 81.3% | 76.7% | +4.6 points [3.0, 6.3] |
| agreement with the big model on served | 96.09% | 96.57% | −0.48 points [−0.81, −0.14] |
| runs with whole-run agreement under 95% | 0 | 1 | |
| mixed system right by the dataset's labels | 89.54% | 89.66% | −0.12 points [−0.22, −0.03] |
| traffic change at 5,000: requests until the alarm | 83 | 95 | −12 [−36, 12] |
| traffic change at 5,000: wrong answers on new kinds, first 1,000 | 14.5 | 14.6 | −0.1 [−4.7, 4.6] |

In words: at 10% the gate is steadier (clearly fewer over-cautious stretches; fewer shuts, though that
difference is at the edge of noise without a traffic change), it saves as many big-model calls (the extra
audits are paid for by the larger share), agreement with the big model is about half a point lower, and the
mixed system is about a tenth of a point less often right by the dataset's labels. Reaction to a traffic
change and wrong answers on new kinds are the same within noise.

**The page's default run flatters 10%.** Seed 7 at 10% (fingerprint `927f875a`): 2 shuts,
no over-cautious stretch, 7,408 calls saved (2,588 big-model calls,
8,221 answers served by the small model, 324 of them differing), 96.06% agreement.
Seed 7 at 5% (fingerprint `f19f7096`): 5 shuts, 1 over-cautious stretch,
6,886 calls saved (3,110 calls, 7,244 served, 199 differing),
97.25% agreement. The gain of 522 calls is the third largest of the 20 seeds, where the mean
gain is +35. `tests/results_match_page.mjs` checks that the page's run at either setting is the run
stored in the results.

**Why not more than 10%.** The sweep on the same seeds and settings without a traffic change
(`results/audit_rate_sweep.md`; means over 20 runs):

| audit rate | 5% | 10% | 15% | 20% | 30% | 40% |
|---|---|---|---|---|---|---|
| big-model calls saved of 9,996 | 7,283 | 7,318 | 7,070 | 6,707 | 5,971 | 5,163 |
| gate shuts per run | 2.95 | 2.05 | 1.10 | 0.70 | 0.15 | 0.25 |
| over-cautious stretches per run | 0.75 | 0.10 | 0.05 | 0.05 | 0.05 | 0.00 |

10% saves as many calls as 5% and removes almost all the over-cautious stretches. Every higher rate saves
fewer calls, outside noise, because each audit is a big-model call; the shuts keep falling up to 30%.
Agreement on what the small model served slips slightly as the rate rises (96.57% at 5%, 96.09% at 10%,
95.50% at 40%). An earlier comparison of 5% and 10% with the traffic change at request 3,000 and per-seed
detail is in `results/audit_rate_check.md`.

## Other known limits

Found in the pilot (dataset labels as a stand-in for the big model) where it says so, and not rerun with
the real big model unless a figure for it is given:

1. **The gate's confidence reads high.** With the real big model it claims 97.0% and delivers 96.1%:
   truth minus claim is −0.9 points [−1.2, −0.7] (−1.3 at 5% audits); −1.6 in the pilot. It picks the lowest threshold that
   passes on a small sample, which favours lucky samples. The page shows the claim, the lower bound and the
   checked-afterwards agreement side by side for this reason.
2. **The 95% target is met only because of the safety margin.** Pilot only, with dataset labels as the
   stand-in, not rerun with the real big model: the same gate without the margin served more (84% at 3,000)
   at 93.7% agreement, under target in 14 of 20 orders.
3. **A fixed confidence threshold of 0.9 does as well when traffic does not change.** With the real big
   model (gate investigation, 20 runs) it saved as many calls (+107 [−80, 295]) with no shuts. The
   calibrated gate and its monitor earn their keep after a traffic change, not during takeover (see the
   table above).
4. **The small model copies the big model's patterned mistakes.** On the requests it served where the big
   model's answer differs from the dataset label (12,424 over 20 runs), the small model gave the big model's
   answer 74.2% of the time and the dataset label 18.4% of the time. Agreement with the big model cannot show
   this; the comparison with dataset labels in `results/RESULTS.md` section 3 does.
5. **One big model, one prompt, one pass.** Its answers were collected once at temperature 0. A different
   model or prompt would differ from the dataset on a different 13%. Pilot only: a stand-in whose mistakes
   were unpredictable (15% random flips to neighbouring intents) kept the gate shut for good; this big
   model's differences from the dataset are patterned enough that the small model learns them.
6. **The gate is not protection against new kinds of query.** After a traffic change some new-kind requests
   clear the gate and are answered wrongly until the monitor fires (14.5 per run in the first 1,000
   requests). The monitor is the protection, and it reacts after the fact. It also needs about 300 requests
   after an alarm before it can fire again, so a change that starts just after a false alarm can go
   unnoticed (seen in 2 of 80 runs of a rejected gate candidate, in none of the shipped gate's).
7. **Typed messages are embedded slightly differently from the stream.** The stream's embeddings were made
   by onnxruntime in Python, which rewrites the quantised model's graph before running it; onnxruntime-web
   does not, and the two differ at cosine 0.994 (Python with those rewrites switched off differs from Python
   with them by the same amount; batch size adds another 0.001 to 0.002). The model file is the same, byte
   for byte. On 200 test queries the small model gave the same top answer from either embedding for 197 to
   198. This stays as it is: re-embedding the 13,083 queries with the browser's own runtime would make a
   typed copy of a stream query match exactly, at the price of no longer using the pilot's embeddings.
8. **One fixed held-out set.** Every number for the demo's own setting varies the order of requests, not
   which 15 intents are held back. The pilot-parity runs do vary it.
9. **Banking77 only**, English, short public queries; 20 seeds; no cost or latency of a live big model.

## How to run things

```sh
source ~/.nvm/nvm.sh                       # Node 26; nothing below needs a build step
node tests/kernels.mjs                     # WebAssembly and plain-JS kernels give identical bits
node tests/engine_checks.mjs               # input validation, drift, end of run, typed messages, no side effects
node tests/protocol.mjs                    # worker logic against PROTOCOL.md, replayed in a plain engine
node tests/determinism.mjs                 # same seed, same run, whatever the pacing
node tests/fixed_order.mjs                 # request-for-request parity with the pilot
node tests/embedder_node.mjs               # tokenizer and embedding parity
node tests/results_match_page.mjs          # the page's default run is run 7 of the results, request for request
node tests/statistical.mjs                 # 20 seeds against the pilot's tables (about 12 minutes)
node tests/typed_messages.mjs              # off-topic and ordinary typed messages (about 5 minutes)
node tests/browser.mjs                     # headless Chromium: timings, hosts contacted, browser = Node
node tools/make_results.mjs                # results/results.json and results/RESULTS.md (about 15 minutes)
bash tests/run_page_check.sh               # headless Chromium: every state of the page, screenshots

UV="/opt/homebrew/bin/uv run --no-project"
$UV --with numpy python -I tools/build_data.py            # data/ from the pilot's files; keeps data/teacher.json
$UV --with numpy python -I tools/export_parity.py         # tests/fixtures for the parity tests
$UV --with numpy --with tokenizers python -I tools/export_embed_parity.py
python3 -I tools/split_files.py                           # model and runtime as 8 MB parts; needs the two whole files, see vendor/README.md
node tools/build_kernels.mjs                              # tools/kernels.wat -> src/kernels.wasm.js
```

## Files

| path | what |
|---|---|
| `src/engine.js` | the simulation: stream, small model, gate, audits, monitor, drift, typed-message routing |
| `src/kernels.js`, `src/kernels.wasm.js` | the small model's inner loops (WebAssembly SIMD and identical plain JS) |
| `src/worker.js` | runs the engine at the chosen speed and speaks `PROTOCOL.md` |
| `src/run_options.js` | how the engine is set up for a run, shared by the page's worker and the result tools |
| `src/embedder.js` | typed text to embedding, from `model/` and `vendor/` only |
| `data/` | texts, int8 embeddings, dataset labels, the big model's answers, `meta.json` |
| `model/` | the pilot's exact MiniLM tokenizer files, its model file cut into three parts of at most 8 MB (`parts/`), and `manifest.json` with the whole file's size and SHA-256 |
| `vendor/` | onnxruntime-web (its `.wasm` cut into two parts) and tokenizers.js, see `vendor/README.md` |
| `tools/` | data build, parity exports, results, file splitting, kernel build |
| `tests/` | the tests above and their fixtures |
| `results/` | 20-seed results, pilot parity, typed-message numbers, the gate investigation and its plan; `previous_settings_*` are the earlier results, kept for comparison |
