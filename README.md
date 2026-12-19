# takeover

A browser demo: a small model (29,645 weights) learns, inside the tab, to sort public banking customer queries into 77 intents from a big model's recorded answers, then takes over the queries it is sure about. The queries are the public Banking77 dataset, replayed as a stream. The big model is DeepSeek V4.1 Flash; its answers were recorded once and nothing is called while the page runs.

Teaching a small model from a big one behind a confidence gate is a well-known idea. This is a demonstration with measured results and limits, not a discovery.

## Run locally

No build step:

```sh
python3 -m http.server 8000
```

Open http://localhost:8000/ (`?fake=1` runs a stand-in worker with made-up data, for work on the page itself; `?seed=N` picks another order of queries).

## How it works

1. Queries arrive one at a time. At first all go to the big model, whose recorded answers are replayed.
2. Each answer trains the small model (logistic regression on sentence embeddings) in a Web Worker.
3. A confidence gate sets the threshold above which the small model answers alone, aiming for 95% agreement with the big model, with a safety margin.
4. The big model audits 10% of the small model's answers (5% with the page's Audits switch).
5. "Change the traffic" brings in 15 held-out intents; a monitor hands work back to the big model until the small model has relearned.
6. A typed message is embedded in the tab (all-MiniLM-L6-v2) and routed by the current small model, which never trains on it. Typed messages get one extra check: is this close to anything the small model has learned from?

## What was measured

20 runs (seeds 0 to 19) of 9,996 requests each with the page's own engine and default settings (10% audits) and the recorded answers of DeepSeek V4.1 Flash, run offline in Node. Mean over the runs, then the 95% interval of that mean; the last column is the same seeds with the Audits switch at 5%. The run the page starts with (seed 7) is one of the 20, request for request (`tests/results_match_page.mjs`). Full tables: `results/RESULTS.md`; how each number is defined: `METHOD.md`.

Being right, judged by the dataset's labels (no traffic change, monitor on):

| measure | 10% audits (default) | 5% audits |
|---|---|---|
| Big model alone | 90.0% of the 9,996 requests | 90.0% |
| Small and big model together (small model where it served, big model elsewhere) | 89.5% [89.4, 89.7] | 89.7% [89.6, 89.8] |
| Difference, points | −0.4 [−0.6, −0.3] | −0.3 [−0.4, −0.2] |
| Big-model calls saved of 9,996 (audits count as calls) | 7,318 [7,213, 7,423], 73% | 7,283 [7,158, 7,408], 73% |

Agreement with the big model, which is not accuracy:

| measure | 10% audits (default) | 5% audits |
|---|---|---|
| Small model's share of requests at 3,000 (over the 500 before) | 87.7% [84.4, 90.9] | 85.6% [82.1, 89.1] |
| Its answers that agree with the big model's, at 3,000 (same 500) | 95.9% [95.1, 96.6] | 96.3% [95.6, 97.0] |
| The same over whole runs | 96.1% [95.8, 96.3] (162,612 answers) | 96.6% [96.3, 96.8] (153,349 answers) |
| Gate's own claim minus the agreement it delivered, points | 0.9 too high [0.7, 1.2] | 1.3 too high [1.0, 1.6] |
| Big-model mistakes the small model repeats: share of the answers it served where the big model differs from the dataset's label | 74.2% of 12,424 (it gave the dataset's label on 18.4%) | 75.6% of 11,109 (17.4%) |

After a traffic change at request 5,000 (the 15 new kinds are the same in all 20 runs, so the intervals reflect the order of requests, not the choice of kinds):

| measure | 10% audits (default) | 5% audits |
|---|---|---|
| Requests until the monitor's alarm | 83 [65, 100]; median 71.5; it fired in 20 of 20 runs | 95 [72, 118]; median 80; 20 of 20 |
| Answers differing from the big model's on the new kinds, first 1,000 requests, monitor on | 14.5 [10.2, 18.8] | 14.6 [9.4, 19.7] |
| The same, monitor off | 43.5 [34.5, 52.4] | 37.5 [26.1, 48.9] |
| Difference, paired by run | −28.9 [−35.5, −22.4]; fewer with the monitor in 20 of 20 runs | −22.9 [−30.7, −15.2]; 19 of 20 |

The big model itself gives the dataset's label on 87.2% of the 12,852 queries that were not examples in its prompt (95% interval 86.6 to 87.8), and on 90.0% of the 9,996 queries in the stream, which leaves out the kinds held back for the traffic change.

Typed messages (10 runs at 10% audits, at the end of each; 200 off-topic sentences and 200 ordinary banking messages the small model had not learned from): on confidence alone the small model would answer 21.5% of the off-topic sentences (14.0% to 40.0% across the runs), with the extra check 0.9% (0.5% to 1.5%); the check refuses 2.4% of the ordinary messages the small model had right. Two off-topic messages that still get through: "How do I activate my new SIM card?" (10 of 10 runs) and "refund" (8 of 10).

## Known weakness

The gate shuts when nothing is wrong. Soon after it first opens it shuts and reopens (41 shuts in the 20 runs, 28 of them in the first 2,200 requests), and later in a run it can turn over-cautious, the small model's share dropping by 20 points or more for a while (2 times in the 20 runs). With the Audits switch at 5% both happen more often: 59 shuts and 15 over-cautious stretches, in 11 of the 20 runs. An earlier investigation at 5% audits (20 runs with other audit draws) found these were false alarms: the small model agreed with the big model on 96.2% of what it would have answered while shut, against 96.1% just before, so they cost big-model calls, not accuracy. Ten changes to the gate were tested there against a rule fixed in advance and none passed, so the gate's rule is shipped as it is. The causes and every candidate: `METHOD.md` and `results/gate_investigation.md`.

## Why the demo starts on 10% audits

The design was first tested at 5% audits, a setting fixed before any results. A sweep from 5% to 40% on the same 20 seeds (`results/audit_rate_sweep.md`) then showed that 10% saves as many calls with fewer gate shuts and far fewer over-cautious stretches, at about half a point lower agreement. The demo therefore starts on 10%, a setting chosen after seeing those results; the page's Audits switch goes back to 5%. This is not a fix that passed a pre-set test: in the gate investigation, auditing 10% instead of 5% was the nearest miss (shuts fell 45% where the rule required 50%). 10% against 5% on the same seeds (`results/RESULTS.md` section 7):

| measure | 10% (default) | 5% | 10% minus 5%, paired |
|---|---|---|---|
| Gate shuts in 20 runs | 41 | 59 | −0.90 per run [−1.78, −0.02] |
| Over-cautious stretches in 20 runs | 2 | 15 | −0.65 per run [−1.03, −0.27] |
| Big-model calls saved of 9,996 | 7,318 | 7,283 | +35 [−117, 187] |
| Agreement with the big model on what it served | 96.09% | 96.57% | −0.48 points [−0.81, −0.14] |
| Small and big model together, right by the dataset's labels | 89.54% | 89.66% | −0.12 points [−0.22, −0.03] |
| After a traffic change: requests until the alarm | 83 | 95 | −12 [−36, 12] |
| After a traffic change: wrong answers on new kinds, first 1,000 | 14.5 | 14.6 | −0.1 [−4.7, 4.6] |

The page's default run flatters 10%: 7,408 calls saved against 6,886 for the same seed at 5%, the third largest gain of the 20 seeds, where the mean gain is +35. Every rate above 10% saves fewer calls, because each audit is a big-model call.

## Other limits

- The gate's own claim reads 0.9 points high (it claims 97.0% agreement and delivers 96.1%).
- The small model copies the big model's patterned mistakes, and agreement counts them as matches.
- The monitor acts after the fact: some wrong answers on new kinds are served before its alarm.
- The browser embeds a typed message slightly differently from the dataset's embeddings (same small-model answer on 197 to 198 of 200 test messages).
- One big model, one prompt, one public dataset, one fixed set of 15 held-out intents.

## Tests and data

```sh
source ~/.nvm/nvm.sh         # Node 26
npm install                  # dev only: Playwright for the browser checks, wabt to rebuild the kernels
npm run test:engine          # kernels, engine checks, protocol, determinism, parity with the pilot, embedder, page run = results run
npm run test:statistical     # 20 seeds against the pilot's tables (about 12 minutes)
npm run test:typed           # off-topic and ordinary typed messages (about 5 minutes)
npm run test:browser         # headless Chromium: timings, hosts contacted, browser = Node
npm run check:page           # headless Chromium: every state of the page, screenshots in tests/screens/
bash tests/run_page_check.sh phone   # the same on touch screens (three phones, one on its side, a tablet, dark): screenshots in tests/screens/phone/
npm run results              # results/results.json and results/RESULTS.md (about 15 minutes)
npm run build:kernels        # tools/kernels.wat -> src/kernels.wasm.js
```

Regenerate data with [uv](https://docs.astral.sh/uv/) (needs the pilot's files; see `METHOD.md`):

```sh
uv run --no-project --with numpy python -I tools/build_data.py
uv run --no-project --with numpy python -I tools/export_parity.py
```

The big model's recorded answers are in `data/teacher.json`.

`model/` holds the tokenizer files of `Xenova/all-MiniLM-L6-v2` (revision `751bff37182d3f1213fa05d7196b954e230abad9`) and its `onnx/model_quantized.onnx` cut into three parts of at most 8 MB (`model/parts/`). `vendor/` holds onnxruntime-web 1.31.1 and @huggingface/tokenizers 0.2.0, copied unchanged from their npm packages, with the runtime's `.wasm` cut into two parts the same way. `model/manifest.json` lists the parts with the size and SHA-256 of each whole file, and the page checks both after joining them. Sources, licences and checksums: `vendor/README.md`. Nothing is fetched from another host.

## Credits

- Banking77 (Casanueva et al., 2020), CC BY 4.0.
- all-MiniLM-L6-v2 (sentence-transformers), Apache-2.0.
- onnxruntime-web (MIT) and tokenizers.js (Apache-2.0).

Author: Angad Sankhla
