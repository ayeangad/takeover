# takeover: how the page and the simulation talk

Static site, no build step, no framework. Everything runs in the browser tab.

```
index.html
src/engine.js     pure simulation (no DOM, no fetch). Runs in a Worker and in Node tests.
src/worker.js     module Worker: loads data/, runs engine.js, speaks the protocol below.
src/run_options.js  how the engine is set up for a run; shared by the worker and the tools that measure results, so both make the same runs.
src/embedder.js   main thread: `export async function embed(text): Promise<Float32Array>` (384 numbers, L2-normalised),
                  using the vendored onnxruntime-web (wasm) and tokenizers.js in vendor/ and the model files in model/.
                  Loaded lazily; `preload()` starts the 38 MB download early. One thread, no worker, no CDN.
src/ui/           everything visual.
src/dev/fakeWorker.js   stand-in worker with the same protocol and made-up data, used with `?fake=1` for work on the page and by the page check.
data/             built by tools/build_data.py: messages, embeddings, gold labels, big-model answers.
model/            all-MiniLM-L6-v2 quantised ONNX (as parts of at most 8 MB) + tokenizer (same files the embeddings were made with).
```

The Worker is created with `new Worker('src/worker.js', { type: 'module' })`.

Words: the **big model** is the teacher, the **small model** is the student. An **audit** is a request the small
model answered that was also sent to the big model to check on it.

## Page -> Worker

| message | meaning |
|---|---|
| `{type:'init'}` | load data; answer with `ready` |
| `{type:'start', seed:int, speed:number, monitor:boolean, audit?:0.1\|0.05}` | start a fresh run. `speed` = requests per second. `audit` = the share of the small model's answers also sent to the big model: 0.1 if left out, 0.05 allowed; any other value is answered with `error` and nothing else changes (a run under way carries on) |
| `{type:'pause'}` / `{type:'resume'}` | |
| `{type:'speed', speed:number}` | change speed while running |
| `{type:'drift', at?:int}` | from the next request on, the held-out kinds of message arrive as 30% of traffic. Ignored if already pressed or no run is going. With `at` (optional, for a scripted or repeatable demo): drift starts when exactly `at` requests have been shown |
| `{type:'classify', id, text, embedding:Float32Array}` | route one typed message with the small model as it is right now; answer with `classified` (or `error` with the same `id`). Never trains on it |
| `{type:'reset'}` | stop and clear |

## Worker -> Page

`ready`
```js
{type:'ready', meta:{
  nStream,                       // requests a run has if drift is never pressed (9,996 with the shipped data); see `tick.nStream`
  intents:[string],              // 77 names, index = intent id
  heldOut:[int],                 // intent ids kept back for the drift button (the same 15 for every seed)
  weights:int,                   // number of weights in the small model
  teacher:{kind:'stand-in'|'model', name:string, note:string},  // 'stand-in' = dataset labels, no real model was called
  target:0.95,                   // agreement the gate aims for
  audit:0.1,                     // the audit rate a run uses unless `start` says otherwise
  auditRates:[0.1, 0.05]         // the rates `start` accepts
}}
```

`tick` — at most about 20 a second, however fast the stream runs
```js
{type:'tick',
 run:int,                                    // counts runs since the worker started: 1 for the first `start`, 2 for the next, ...
 seen:int,                                   // requests processed so far
 nStream:int,                                // requests this run will have in all. Equals ready.nStream until drift is pressed;
                                             // pressing drift early can bring it forward once (held-out messages run out, none is repeated)
 events:[{                                   // the most recent requests since the last tick, newest last, at most 40
   n:int, text:string,
   route:'big'|'small', audited:boolean,
   conf:number,                              // small model's confidence in its own answer, 0..1
   smallIntent:int|null,                     // what the small model would say; null in the first 100 requests (nothing learned yet, conf 0)
   bigIntent:int|null,                       // big model's answer if it was called (route 'big' or audited), else null
   agree:boolean,                            // HIDDEN TRUTH: small model's answer equals the big model's recorded answer
   isNew:boolean                             // message is one of the held-out kinds
 }],
 totals:{bigCalls:int, smallServed:int, audits:int, wrongServed:int, auditedWrong:int, labels:int},
     // bigCalls includes audits. wrongServed = small model served it and disagreed with the recorded big-model answer (hidden truth)
     // auditedWrong = audited answers that disagreed: with `audits`, the error rate the live system itself saw
     // labels = big-model answers the small model has been trained on (changes every 100 requests)
 window:{n:int, share:number, agreement:number|null},   // trailing 500 requests; agreement is the hidden truth on what the small model served
 gate:{open:boolean, threshold:number|null,
       claimed:number|null,                  // the gate's own estimate of agreement above the threshold
       lower:number|null,                    // the lower confidence bound the gate actually requires to be >= target (always below `claimed`)
       basis:int},                           // how many big-model-labelled messages (confidence >= threshold, last 2,000 requests
                                             // or since the last alarm) the threshold, `claimed` and `lower` rest on; 0 when shut
 monitor:{on:boolean, state:'ok'|'alarm'},
 drift:{active:boolean, since:int|null},
 audit:0.1|0.05,                             // the audit rate of this run; an audited answer weighs 1/audit in the gate (10 or 20)
 refit:{n:int, labels:int, added:int, ms:number}|null
     // the latest training round whose model is now answering: it ran on the requests up to n, on `labels` big-model
     // answers in all (`added` of them new), and took `ms` milliseconds of work in this browser. null in the first 100 requests.
     // `ms` is a stopwatch reading: the only number in the protocol that differs from run to run.
}
```

`point` — one per 100 requests, for the charts, plus one for the last, shorter block when a run ends off a multiple of 100
```js
{type:'point', run:int, n:int, share:number, agreement:number|null, claimed:number|null, bigCalls:int, saved:int}
// share/agreement over the last 100 requests (fewer for the final point); claimed = mean of the gate's estimate over the
// requests the small model answered in them; bigCalls and saved are running totals (saved = n - bigCalls)
```

`event` — things worth marking on the timeline
```js
{type:'event', run:int, kind:'gate-open'|'gate-shut'|'alarm'|'drift-start'|'recovered', n:int, detail:string, info:object}
// n = requests processed when it happened. One event per change: 'alarm' also shuts the gate (no separate 'gate-shut'),
// 'recovered' is the gate reopening after an alarm (no separate 'gate-open'). detail is one short sentence.
// info = the numbers behind it:
//   gate-open, recovered: {cause:'recalibration', records, basis, threshold, claimed, lower}
//       records = big-model-labelled requests in the calibration window (last 2,000 requests, or since the last alarm);
//       basis = how many of them have confidence >= threshold; claimed/lower = agreement estimate and its lower bound on those
//   gate-shut:            {cause:'recalibration', records, basis, threshold:null, claimed:null, lower}
//       no threshold reached the target; lower = the best lower bound any threshold got (under 0.95), on `basis` records;
//       lower is null and basis 0 when there were too few records to try
//   alarm:                {cause:'monitor', gateWasOpen:boolean, recentRate, alarmLevel, records:0, basis:0, threshold:null, claimed:null, lower:null}
//       recentRate = the disagreement rate the monitor was comparing against; calibration records before the alarm are dropped
//   drift-start:          {cause:'button', heldOutKinds:int, newShare:0.3, nStream:int}
```

`classified`
```js
{type:'classified', id,
 route:'small'|'big',                        // 'small' only when reason is 'confident'
 reason:'confident'|'not-confident'|'gate-shut'|'unfamiliar',
     // 'gate-shut': the gate is shut (or nothing is learned yet); 'not-confident': conf < threshold (also when the message is
     // unfamiliar as well); 'unfamiliar': confident enough, but nearestSim < simThreshold, or that threshold cannot be set yet
 conf:number, threshold:number|null, gateOpen:boolean,
 nearestSim:number|null,                     // cosine similarity to the nearest message the small model has learned from; null if none yet
 simThreshold:number|null,                   // what nearestSim must reach; null before it can be set (fewer than 30 agreeing checks) or when the gate is shut.
                                             // Typed messages only: the stream's routing never uses nearestSim (see METHOD.md)
 top:[{intent:int, p:number}],               // best 3
 neighbours:[{text:string, intent:int, sim:number}],  // 5 most similar messages the small model has learned from
 seen:int,                                   // requests of the current run shown when this answer was made (0 when there is no run)
 labels:int                                  // big-model answers the small model had learned from at that moment; 0 = it knows nothing yet
}
```

`done` `{type:'done', run:int, summary:{seen, bigCalls, saved, smallServed, wrongServed}}`

`error` `{type:'error', message, id?, run?}` — `id` is present when the error is about one `classify` (the run carries on);
`run` is present when a run has failed and stopped; neither means the worker could not load or was sent a bad message.

## Honesty rules for what is shown
- "Hidden truth" numbers use recorded big-model answers the live system did not pay for. Label them as checked afterwards.
- Show big-model **calls**, not money: the answers are recorded, so no live price is being paid or measured.
- While `teacher.kind` is `'stand-in'`, the page says plainly that the big model's answers are the dataset's labels.
- The agreement figures are agreement with the big model, never accuracy. The page labels them so.

## Requests from the page

Kept as a record of what the page asked for while it was being built. Requests 1 to 5 and 7 are done as asked
and 6 is done through `event.info` on `gate-shut` (`records`, `basis`, `lower`) instead of new tick fields; see
the notes from the engine below. Requests 8 and 9 were not taken up: the page works the short name out from
`teacher.name` and counts the wrong answers on new kinds itself, as described there. The page works with the
protocol as written above.

1. **Say which `error`s are about a typed message.** `error` has no `id`, so the page cannot tell "this one typed
   message could not be routed" from "the run has failed". Request: when an error is caused by a `classify`, include
   its `id` (`{type:'error', id, message}`). Until then the page shows every error in the bar at the top and
   releases the typed-message form.
2. **Nothing from an old run after `reset`.** The page drops `tick`/`point`/`event`/`done` while it is idle, which
   covers messages already in flight. Request: confirm the worker posts nothing from the old run once it has handled
   `reset` (or add a run counter to those messages), so a quick Restart then Start can never mix two runs.
3. **Write down the fields the page already reads but the tables above do not list:** `gate.basis`, `gate.lower`,
   `totals.auditedWrong`. The page treats all three as optional and leaves the matching words out when absent.
4. **`classify` before `start`.** The page allows a typed message as soon as `ready` arrives. Please answer with
   `classified` (route `'big'`, `gateOpen:false`, empty `neighbours`) rather than an `error` when no run exists yet.
5. **`event.detail` length.** The page shows `detail` in the chart's hover readout and, for `alarm`, in the monitor
   line (two lines of about 45 characters, the rest only in the hover title). Short details read best there.

Second round (after a review of the page on the real worker). The page already reads these fields when they are
present and says less when they are not:

6. **Why the gate shut, in numbers.** `gate-shut` says only "No threshold reaches the 95% lower bound". Request, on
   ticks while the gate is shut for that reason: `gate.bestLower` (the highest lower bound any threshold reached) and
   `gate.bestBasis` (how many big-model answers that rested on). The page then says "Gate shut at 1,200: its last 180
   big-model answers could only promise 94.6%; target 95%"; without them it says no confidence level could promise 95%.
7. **The last retraining.** Request on `tick`: `refit:{at:int, labels:int, ms:number}` (request count when the retrained
   model went into service, answers it was trained on, time the training took). The page shows "Small model retrained
   on N answers in X ms"; without `refit` it shows the count only, taken from `totals.labels` when that changes.
8. **A short name for the big model.** Request in `ready.meta.teacher`: `display` (e.g. "DeepSeek V4.1 Flash"). Without
   it the page works one out from `name` (text in brackets, trailing build number dropped, hyphens to spaces).
9. **Wrong answers on the new kinds before the alarm.** The page counts these itself from `tick.events` (`isNew`,
   route `small`, `agree` false, up to the alarm) and says "at least" if a tick ever skipped requests. A worker-side
   count (`drift.wrongNewServed`, frozen at the alarm) would make the line exact at any speed.

## Notes from the engine (how the worker behaves; answers to the requests above)

1. **Errors about a typed message carry its `id`** (done). A bad embedding (wrong length, NaN, all zeros) is answered with
   `{type:'error', id, message}` and the run is not touched.
2. **Nothing from an old run after `reset` or a new `start`.** The worker posts only from inside its own message handler
   and from one timer chain that is tied to the current run; `reset` and `start` cut that chain before returning. Every
   `tick`, `point`, `event` and `done` also carries `run`, so a page can drop anything that is not the current run.
3. **`gate.basis`, `gate.lower`, `totals.auditedWrong`** are documented above and always present.
4. **When `classify` is answered with what.** It never changes the run and is always answered.

   | moment | answer |
   |---|---|
   | before `init` has finished, before the first `start`, after `reset` | no run, so nothing is learned: route `'big'`, reason `'gate-shut'`, `conf` 0, `threshold`, `nearestSim`, `simThreshold` null, `gateOpen` false, `top` and `neighbours` empty, `seen` 0, `labels` 0 |
   | first 100 requests of a run | the same, with `seen` set (the small model has not been trained yet) |
   | while running | the model and gate in force at the request count in `seen` |
   | while paused | the same; the state does not move while paused |
   | after `done` | the model and gate as the run finished (`seen` = the run's last request). The finished run stays in place until `reset` or the next `start` |

   `labels` 0 is how to tell "nothing learned yet" from "the gate happens to be shut".
5. **`event.detail`** is one sentence of at most about 90 characters.
6. **Numbering.** `n` in a request is its position in the run, starting at 1; after a tick whose newest event has `n`,
   `seen` equals that `n`. A `drift-start` event has `n` = the number of requests already shown; the first affected
   request is `n + 1`, and `drift.since` equals that `n`.
7. **Ticks.** One tick is sent straight after `start` (`seen` 0), after `pause` and after `drift`; otherwise at most one
   every 50 ms, and none while paused. Gate values change only at multiples of 100 requests and at alarms.
   `monitor.state` is `'alarm'` from an alarm until the gate next opens.
8. **Where the end of a run is.** No message is ever shown twice. Without drift a run has `ready.nStream` requests. Once drift
   is on, 30% of requests need a held-out message and there are 2,616 of those, so pressing drift before about request
   1,300 ends the run early. The worker works out the exact end at the moment drift is pressed and reports it as
   `tick.nStream` from the next tick on (the `drift-start` detail says so too); `done` arrives at exactly that count and the
   last, shorter block gets its `point`.
9. **The big model's name and kind** in `ready.meta.teacher` are read from `data/teacher.json`. A file whose `kind` is neither
   `'model'` nor `'stand-in'`, or whose answers are not all whole numbers 0 to 76, makes `init` answer with `error`.
10. **Diagnostics, not for the page:** `{type:'stats'}` is answered with `{type:'stats', ...}` (load time, refit times, kernel kind).
11. **Same seed, same run.** For a given seed and a given request at which drift is pressed, every number except `refit.ms`
    is the same on every run, at any speed, with any pauses, restarts and typed messages in between, in Node and in the
    browser (tests/determinism.mjs, tests/browser.mjs). Nothing depends on when a refit happens to finish: a refitted model
    and its gate go into service at a fixed request number, never at a moment in time. The arithmetic avoids `Math.exp` and
    friends, which can differ between JS engines. `{type:'drift', at}` makes the drift point repeatable too. The audit rate is part of
    what defines a run: the same seed at 0.1 and at 0.05 are two different runs, each repeatable. Left out, it is 0.1. At 0.05 it is
    the run the page showed before the rate could be chosen (`src/run_options.js` leaves the engine options untouched at 0.05).
12. **`refit` and `event.info`** carry what the page needs to show that training is happening and why the gate moved.

