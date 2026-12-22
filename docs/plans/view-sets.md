# Why some view sets solve better than others (T3)

## Question

- The six T3 runs of the views study (`width-field-views-t3.md`) score 4.998–6.289 on the 128 T views: P16a 6.289, P16b 5.994, P16c 5.905, P64a 5.870, P16d 5.389, P64b 4.998.
- The four P16 sets differ only by a rotation of the same 16-point pattern, yet span 0.154 in log (17%) on chosen fields, 13.7% on last ends. Why?
- Two readings, not exclusive:
  - **Coverage:** a set wins when its views lie near the T views where the paint is worst, because a solve lowers E most near its own views.
  - **Path:** the score depends on where the solve goes (lost trials, stalls, which corners go early), not on the set. A small change to the same set or start then moves the score about as much as changing the set.
- Where the gain sits (corner or smooth part, how many views) is described, not tested: corners carry about 90% of E on T3, so any gap is mostly corner.

## Stage 1: analysis of stored scores (no solves)

- Reads the T3 store (`out/width-field/views-t3`) and writes to its own WF_OUT. Env: `VIEWS_SCENE=T3`, `VIEWS_QUICK` unset.
- **Scores are read, never recomputed.** The stored per-view `ViewParts` of the paint, each chosen field and each last end on T were made by the outline code at c6b337c, before the three outline fixes. A missing score is an error, not a rescore at today's code.
- All per-run means use the 126 T views valid in every chosen field (P16d is invalid on T99, P64b on T73).

### 1a. Where the gap sits (description)

- Per run: mean tv, smooth part, corner part, residual tv − smooth − corner (the parts are separate TVs, so they don't add exactly), and mean corners per view.
- For the pairs P16a/P64b and P16a/P16d: Δtv split into Δsmooth, Δcorner and Δresidual.
- 1b: per-view differences for the same pairs, sorted; how many views carry half and 90% of Δtv, and whether those views gain or lose corners.
- The P16 spread on chosen fields and on last ends, to show how much `choose` (on V) adds.

### 1c. Coverage test (paired, with a permutation null)

- For each T view j and P16 run k: θ_jk, the angle from j to the nearest view of k's set (antipodes are the same view), and E_jk.
- Statistic: the mean over T views of the Spearman correlation, across the four P16 runs, between θ_jk and E_jk. Comparing runs within each view removes the view's own difficulty (its paint E).
- Null: replace the four sets with random rotations of the same 16-point pattern (`rotatedViews(16, seed)`), keep the E values, recompute; 2000 draws. One-sided p from where the observed statistic falls.
- **Coverage holds** if p < 0.05 and the statistic is positive (nearer set, lower E).
- Reported beside it: each run's mean E against a coverage score of its set (mean over T views of paint E × exp(−θ²/2(10°)²)), for all six runs; and the within-run correlation of relative gain (1 − E/paint E) with θ. Both are descriptions: six points, and the second is overfitting within a run.

### 1d. The path (description)

- From the store (`RunResult`, `.lost<it>.<trial>`, `.c<n>`): per leg, steps, gain, stop reason, lost trials and their reasons; whether the chosen field is the last end.

### Output

- Tables in the log and in this file.
- Figures (SVG+PNG): per-view E of each run on a hemisphere map, solve views marked; the cumulative Δtv curve of 1b; the null distribution of 1c with the observed value.

### Code

- The harness's `store` is bound to WF_OUT. `scoreViews`, the summary lookups and `storedLeg` get an optional store to read from; stage 1 passes `readStore("out/width-field/views-t3")` and writes only to its own WF_OUT. `scoreViews` gets a "read only" mode that throws on a miss.
- A new test file, `tests/width_field_view_sets.test.ts` (`WF_STUDY=view-sets`).

## Stage 2: the same set, small changes (solves, other machine, about 3 h each)

- Runs whatever stage 1 shows, since stage 1 can't rule the path reading out.
- Four P16a runs, all at one commit (14a497e or later), in their own WF_OUT, with their own arm tag (`S`) so they never join the study's P16 arm:
  - S0: P16a as it is (also shows what the outline fixes do to a P16 run);
  - S1: views rotated by 2° about a fixed random axis;
  - S2: start = paint × (1 + 1e-3·noise), fixed seed;
  - S3: views rotated by 5°.
- Code: a rotation helper, and a `start` (or perturbation seed) in `Spec` passed through to `fixedRun`, which today always starts from the paint.
- Compared with S0 at the same commit, never with the old P16a. The stored step fields (`.c<n>`) show where each path first parts from S0's.
- **Path holds** if S1–S3 span at least half of the P16 spread in log (0.077). If all of the P16 spread were path noise, three runs would reach that about 2 times in 3, so a miss is weak evidence against it. LM is deterministic: if S0–S2 agree, the solver is stable to tiny changes, which doesn't rule the path reading out.

## Not in scope

- No change to the solver or the outline code. No new view sets beyond stage 2's runs.

## Pressure test (2026-12-22)

A fresh subagent got the first version and the code; it couldn't read the store (on the other machine). It checked the geometry and scored the paint on 8 T views.

| Claim in the first version                      | Verdict               | Change                                                                                    |
| ----------------------------------------------- | --------------------- | ----------------------------------------------------------------------------------------- |
| Chosen fields' T scores are cached and readable | Survived, with limits | Only chosen fields and last ends are on T; other candidates only on V                     |
| A new WF_OUT can read the T3 store              | Broke                 | Every lookup uses the WF_OUT store; added a read store                                    |
| "Anything missing is scored"                    | Broke                 | Outline code changed since c6b337c; a miss is now an error                                |
| tv = smooth + corner                            | At risk               | Separate TVs; residual up to 2.4% of a view's tv at the paint; reported as its own term   |
| Antipodes are the same view                     | Survived              | tv identical to 4 decimals on 8 views; 104 of 128 T views have z < 0                      |
| Logs hold the path                              | Survived              | Read from the store instead                                                               |
| H1 (corner share ≥ 70%) separates the readings  | Broke                 | Corners carry about 90% of E; now a description                                           |
| H2 near/far ratio in four of six                | Broke                 | P64 runs have no T view beyond 20° (max 18.0°, 13.2°); replaced by the paired test        |
| H2 Spearman within each run                     | At risk               | Measures overfitting, not coverage; kept as a description                                 |
| Gain = paint E − run E                          | At risk               | Mixes headroom with coverage; the paired test compares runs within a view                 |
| 2° and 1e-3 move the path                       | At risk               | 1e-3 moves the paint's E by 0.04%; added a 5° run, and the reading of agreement is stated |
| H3 threshold, half of 17%                       | At risk               | Stated in log (0.077) with its miss rate                                                  |
| Stage 2 fits existing SPECS                     | Broke                 | Needs a start in `Spec`, a rotation helper, its own arm tag and WF_OUT                    |
