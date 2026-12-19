> Copy of the gate investigation plan (definitions and candidate list, written before the candidates were run, in `/tmp/takeover-gate/` on 2026-12-19); unchanged below this note. Its runs used an earlier setting (10,000 requests asked for instead of 9,996: same query orders, different audit draws); see the note at the top of the report. The report is `results/gate_investigation.md`.

# Gate shuts: how the decision rule is read

Part 1 written before any candidate rule was run (only the current gate had been started). Part 2 (the candidate
list) written after the diagnosis of the current gate, still before any candidate was run.

## Part 1. Runs and measures

- Seeds 0 to 19, the shipped big-model answers (`data/teacher.json`), the demo's stream (fixed 15 held-out kinds),
  monitor on, everything else as shipped. Three scenarios per seed: **N** no drift, **D3** drift at request 3,000,
  **D5** drift at request 5,000. A stream without drift has 9,996 requests; "10,000" below means its end.
- A **full shut** is the gate going from open to shut: either a recalibration that finds no threshold, or a monitor
  alarm while the gate is open. An alarm while the gate is already shut is counted separately, not as a full shut.
- A **real alarm** is a monitor alarm at or after the drift point (the same definition `tests/sim_worker.mjs` uses
  for the reaction time). Everything else is "not caused by a real alarm": every recalibration shut (wherever it
  happens) and every alarm with no drift or before the drift point.
- Rule part 1: full shuts not caused by a real alarm, **summed over the 60 runs** (3 scenarios x 20 seeds), must be
  at most half of the current gate's. Per-scenario counts are reported too; N alone is also shown because D3 and D5
  repeat N's requests up to their drift point.
- Rule part 2: true agreement on served requests over the trailing 500 requests at request 3,000 and at the end of
  the stream, scenario N, mean over seeds: at least 95.0%, and not more than 0.5 points under the current gate's
  mean. (Whole-run pooled agreement is reported as well.)
- Rule part 3: gap = gate's claim minus true agreement, over all requests the small model served in a run
  (scenario N), mean over seeds. The candidate's mean gap must not be larger than the current gate's. The paired
  difference and its 95% interval are shown.
- Rule part 4: big-model calls saved over the whole run, scenario N, mean over seeds, must not be lower than the
  current gate's (point estimate; paired interval shown). D3 and D5 are reported as well.
- Rule part 5: in D3 and in D5, wrong answers served on held-out kinds in the 1,000 requests after drift, and
  requests from drift to the first alarm: the paired difference (candidate minus current) must not be worse beyond
  noise, i.e. its 95% interval (t, 19 degrees of freedom) must not lie wholly above zero.
- Intervals: paired by seed, t with 19 degrees of freedom, as `tests/lib.mjs` does.
- If several candidates pass, the simplest is recommended: fewest changed lines and no new state; between two
  settings of the same rule, the one nearer the current gate.
- "Was it a false alarm": for each full shut, the requests that arrived while it was shut and had confidence at
  or above the threshold in force just before the shut; the small model's agreement on them against the recorded
  answers. Pooled over shuts and compared with 95% and with the 500 requests served before the shut.

## Part 1b. Added on the coordinator's request, before any candidate was run: over-cautious stretches ("collapses")

Reported from a run on the page: the gate stays open but its threshold jumps and the small model's share drops by
tens of points for a long time while its answers are still fine.

- Work in blocks of 100 requests. A block is **open** if the gate was open at its start and no alarm fired in it.
- **Reference share** of a block = mean share of the 10 most recent earlier open blocks (at least 5 needed).
- A **collapse** = 3 or more open blocks in a row (shut blocks in between are skipped, they are counted as full
  shuts) whose share is more than 20 points under the reference share of the first of them (frozen there).
- It is **unnecessary** ("no drop in true agreement") if, in those blocks, the small model's true agreement on the
  most confident requests, as many per block as the reference share, was at least 95%: the gate could have kept
  the old share. After drift this test fails by itself while the new kinds are still unlearned.
- Rule part 6 (new): unnecessary collapses, summed over the 60 runs, must be at most half of the current gate's.
  All collapses, and the requests in them, are reported too.

## Part 2. Candidates (fixed after the diagnosis of the current gate, before any candidate was run)

What the diagnosis showed (current gate, 20 seeds): most full shuts happen with no audit miss at all. When the
gate has just opened, the checks above the threshold are a few dozen weight-1 answers; the first audits arrive
with weight 20, the effective sample (sum w)^2 / sum w^2 drops from about 40-70 to about 8-13, under the minimum
of 30, and the bound falls 2 to 6 points under target although the estimate is 99%. The gate shuts, buys 100
answers, reopens, and repeats until some 30 audits exist. The rest are single audit misses (weight 20 among few
audits) and monitor false alarms.

| name | rule | why it is in the list |
|---|---|---|
| current | as shipped | baseline |
| two | (a) once open, if no threshold qualifies, keep the old threshold for one more check; shut at the second failure in a row | asked for |
| margin2 | (a) once open, if no threshold qualifies, take the lowest threshold whose bound is within 2 points of target; shut if none | asked for; 2 points = about one audit miss among 50 audits |
| (b) | raise the threshold instead of shutting | already what the engine does (chooseThreshold scans every cut, shuts only if none qualifies): verified, nothing to run |
| win4000 | (c) calibration window 4,000 requests | asked for |
| winall | (c) calibration window = everything since the start or the last alarm | asked for |
| fixed09 | (d) fixed threshold 0.9, no calibration, no monitor (the pilot's baseline) | reference only; it makes no claim, so it cannot be recommended |
| sticky | keep the threshold in use while the checked answers at or above it still average at least 95%; lower it only on proof (bound >= 95%); when the average drops under 95%, go to the lowest proven threshold or shut | hysteresis in its plainest form: proof to open or lower, evidence against to raise or shut; addresses the effective-sample artefact and jumps on one miss |
| unitw | every checked answer has weight 1 (audits no longer weigh 20) | "weighting": removes the artefact at the source; expected to be too cautious about lowering the threshold |
| audit10 | audit 10% instead of 5% | more evidence where the gate needs it; the pilot found fewer shuts and more calls saved |

Order of work: scenario N for every candidate first; D3 and D5 for every candidate that has not already failed
parts 2 to 4 on N (and for the asked-for ones as time allows). A candidate that fails on N cannot pass.
Tie-break between passing candidates: fewest changed lines, no new state; then nearest to the current gate.

### Added at 00:52, after seeing only `sticky` on scenario N (no other candidate, no drift run yet)

`sticky` removed the shuts that follow agreeing audits but not the late ones, and not the collapses: late in a run
the confident region holds only 80 to 100 audits, the estimate at the threshold in use dips just under 95% after
4 or 5 misses, and the rule falls back to the strict search, which then jumps to an extreme threshold. The
diagnosis therefore points at two separate causes (the weight artefact early, too few audits late), so one
combination is added: **sticky_winall** = `sticky` with the calibration window of `winall`. It is marked as
added after the first candidate result, and is judged by the same rule.

### Added at 01:25, after the first-round results on N (and audit10 on D3, D5) were seen

- **minhold** (in the list for completeness: the coordinator's "a minimum sample size before the threshold may
  move"): once open, if the strict rule would raise the threshold or shut, but the checks at or above the
  threshold in use have an effective sample under 30, keep the threshold; otherwise the strict rule. Scenario N.
- **minhold_audit10**: the same with 10% audits. **Exploratory only**: it was thought of after seeing that
  audit10 misses rule part 1 narrowly and that its remaining shuts are mostly the weight artefact. It is not
  eligible for a recommendation from these 20 seeds; if it looks good it needs the full rule on seeds it has not
  seen (for example 20 to 39).

### Added at 01:45, after `minhold` and `minhold_audit10` were seen on scenario N only

`minhold_audit10` passed the N-stage parts on seeds 0 to 19. Because it was put together after other results
had been seen, it becomes eligible for a recommendation only if **both** hold, each judged by the unchanged
six-part rule against the current gate on the same seeds:
1. it passes on seeds 0 to 19 with D3 and D5 added (not yet run), and
2. it passes on seeds 20 to 39, which no rule in this study has been run on (current gate and candidate both
   run fresh, N, D3, D5).
If either fails, the answer stays "no candidate passes". Nothing else will be added.

### Added at 01:56, after seeing `minhold_audit10` on seeds 0 to 19 with drift, before any result on seeds 20 to 39

Part 5 as written above compares the reaction time where the monitor fired. In one D5 run of the candidate
(seed 11) it never fired after drift: a false alarm at request 4,878 had reset its reference 122 requests before
the drift point, so it was blind when the new kinds arrived. The comparison script, written before any candidate
was run, also flags "monitor fired in fewer runs" as a failure of part 5; the text above does not say so. Both
readings are reported from here on, for both seed sets:
- **strict**: any scenario in which the monitor fired in fewer runs than under the current gate fails part 5;
- **by noise** (the rule's own words, "not worse beyond noise"): a run without an alarm counts as a reaction
  time of 1,000 requests (the length of the window in which wrong answers are counted), and the paired interval
  must not lie wholly above zero.
