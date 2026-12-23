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

## Stage 1 results (f9cacbf, other machine, `out/width-field/view-sets-1b`)

- The first attempt at 56f9128 crashed in 1a: P16a's last end is invalid on 2 of the 126 views. Last-end means now use the 124 views valid in every last end. The stored scores in views-t3 were unchanged.
- Figures (on the other machine): `view-sets-map`, `view-sets-gap`, `view-sets-coverage-null` (`.png`/`.svg`) in `out/width-field/view-sets-1b/fig/`.

### 1a/1b: the gap is corners, and between P16 sets it is a few views

| Run   | tv    | smooth | corner | residual | corners/view | last end's tv |
| ----- | ----- | ------ | ------ | -------- | ------------ | ------------- |
| paint | 7.864 | 0.489  | 7.436  | −0.061   | 1.468        | 7.815         |
| P16a  | 6.233 | 0.478  | 5.831  | −0.076   | 1.437        | 6.058         |
| P16b  | 5.958 | 0.471  | 5.581  | −0.095   | 1.794        | 5.887         |
| P16c  | 5.812 | 0.572  | 5.332  | −0.092   | 1.603        | 5.756         |
| P16d  | 5.367 | 0.436  | 5.016  | −0.085   | 1.190        | 5.343         |
| P64a  | 5.825 | 0.417  | 5.469  | −0.061   | 1.246        | 5.807         |
| P64b  | 4.970 | 0.411  | 4.629  | −0.070   | 0.913        | 4.949         |

- **The gap is corners.** For P16a − P64b, Δtv 1.263 is Δcorner 1.202 + Δsmooth 0.067 + Δresidual −0.007. For P16a − P16d, Δtv 0.866 is Δcorner 0.815 + Δsmooth 0.042 + Δresidual 0.008.
- **P16a against P16d is a handful of views.** Half of Δtv comes from 3 views and 90% from 7. Only 61 of the 126 views are better in P16d. The top three (T25, T100, T38, each about 23) go from 3–4 corners to 1.
- **P16a against P64b is broad.** Half comes from 10 views, 90% from 46, and 102 views are better in P64b.
- **`choose` adds spread.** The P16 spread in log is 0.150 on chosen fields and 0.126 on last ends. P16a's chosen field is its b2 end (picked on V), and its last end is lower on T (6.058 against 6.233).

### 1c: coverage holds by the plan's rule, but explains little of the spread

- **Paired test:** the mean per-view Spearman of (angle to the nearest solve view, E) over the P16 runs is 0.227. The null has mean −0.001 and sd 0.049, so one-sided p = 0.0005. By the rule above, coverage holds: on a given T view, the P16 set with a nearer view tends to leave lower E.
- **The descriptions don't back it as the main cause:**
  - The coverage score ranks the six runs no better than chance (Spearman −0.086). The four P16 scores are 3.215–3.236, almost equal, while their E spans 5.37–6.23.
  - Within each run, relative gain falls only weakly with angle (Spearman −0.08 to −0.21 for P16, about 0 for P64).
- **Reading:** E is lower near a set's views on average, but the large differences between P16 sets come from a few views where one run lost 2–3 corners and another didn't. Stage 2 tests whether that is path.

### 1d: the path (original views-t3 runs, made before the outline fixes)

| Run (chosen) | b2: steps, E start → end, lost | b3           | r1           | r2          |
| ------------ | ------------------------------ | ------------ | ------------ | ----------- |
| P16a (b2)    | 10, 7.529 → 4.559, 1           | 7, 4.078, 4  | 8, 4.021, 2  | 3, 4.021, 0 |
| P16b (r1)    | 15, 8.343 → 4.452, 1           | 7, 4.126, 0  | 4, 4.116, 0  | —           |
| P16c (r1)    | 15, 7.995 → 6.401, 1           | 8, 5.659, 3  | 3, 5.658, 2  | —           |
| P16d (r1)    | 9, 7.970 → 5.329, 2            | 14, 4.307, 3 | 3, 4.307, 0  | —           |
| P64a (r1)    | 9, 7.959 → 5.308, 5            | 3, 5.306, 5  | 3, 5.306, 5  | —           |
| P64b (r1)    | 12, 7.770 → 4.989, 2           | 13, 4.567, 1 | 12, 4.474, 1 | 3, 4.474, 0 |

- E is on the solve views; later legs show steps, end E and lost trials. Every leg stopped on converged-E.
- Every P16 run still gains 7–19% in b3. **P64a is the only run that stalls after b2,** and it has the most lost trials (15). Its rerun after the fixes stalls the same way (`outline-failures.md`).
- The lost-trial reasons count invalid views, not trials: one trial can lose several views. The label was fixed in d51b655.

## Stage 2 results (9671950, other machine, `out/width-field/view-sets-2b`)

- **S0 (P16a at today's code):** chosen b2, mean E on T **6.289**, the same as the old P16a. Last end (r1) 6.265 on T. 139 min.
  - b2 is the old P16a's b2 to 4 digits: 10 steps, 7.529 → 4.559. So the outline fixes don't change this leg.
  - b3 then goes further than before: 10 steps to 3.866 (the old b3 reached 4.078). r1 adds 0.14%.
  - `choose` still picks b2: it has the lowest V score (b2 6.500, b3 6.552, r1 6.539), and b3 and r1 are also invalid on V view 33. So b3's lower E on the solve views doesn't carry to V or T.
  - Lost trials: 2, both in b3 (trials 1.0 and 1.1), each on views 11, 13, 14 and 15 with "generator refinement failed (surface 0, σ = ±1)". That failure is not among the outline-failure cases so far.

- **S1 (rotated 2°):** chosen b2, **6.247** on T; last end (r1) 6.296. b2 13 steps, 7.543 → 4.563; b3 11 steps → 3.950; r1 7 steps → 3.934. 9 lost trials, all in r1, all on view 9 ("refinement failed while trimming"; trial 3.0 also lost view 6, an unmatched arc end). 204 min.
- **S2 (start perturbed by 1e-3):** chosen b2, **6.263**; last end (r1) 6.205. b2 12 steps, 7.529 → 4.570; b3 11 steps → 3.903; r1 no gain. No lost trials. 153 min.
- **S3 (rotated 5°):** chosen b2, **6.274**; last end (r2) 6.194. b2 13 steps, 7.548 → 4.484; b3 8 steps → 4.073; r1 9 steps → 4.013; r2 no gain. No lost trials. 208 min. Invalid on one T view.
- In all four, `choose` picks the b2 end on V, although b3 lowers E on the solve views by 9–15% every time.

### Verdict: the path reading fails

- S1–S3 span 0.0043 in log on chosen fields (0.0067 with S0), against the 0.077 the plan asked for. The P16 spread is 0.150. On last ends S0–S3 span 0.016, against 0.126 for P16.
- So small changes to the set or the start hardly move the score: path noise of this kind is about 1/20 of the gap between P16 sets. A miss was called weak evidence in the plan, but a span this far below the threshold is strong.
- Together with 1c: the P16 sets differ by much more than path noise, yet the coverage score doesn't rank them. What decides the score is probably where a set's views fall relative to the few T views that carry the gap (T25, T100, T38; see 1b), at rotations larger than 5°. That is a reading, not tested here.
- Figures (other machine): `out/width-field/view-sets-2b/fig/T3-p8-views-S{0..3}-history.png/.svg`.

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
