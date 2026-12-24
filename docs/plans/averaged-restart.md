# Restarting a solve from an averaged field (T3)

## Why

- On T4 (`width-field-views.md`, stage C), the mean of four 16-view runs' fields (M16) scored 0.82 of its members on T, and a mean of two 0.91–0.94. But a joint solve on the same views did better than the mean (M16 is 1.135 of P64a), and nothing was ever solved from a mean.
- So: does a solve that starts from a mean keep the averaging gain and add the joint solve's gain? Or does it fall back into the members' kind of field?

## Step 0: is there an averaging gain on T3? (scoring only)

- **M16:** the mean of T3's four P16 chosen fields (P16a b2, P16b r1, P16c r1, P16d r1), read from the views-t3 store. Each member's `chosen` name and M16's digest are logged.
- Score M16 and its four members on T, and M16 on P16a's and P64a's solve views, all at today's code. The members' stored T scores were made before the three outline fixes, so they are not reused.
- **Gate:** M16 must be valid on every view of P16a's and P64a's solve sets. (`bandSolve` would otherwise drop views invalid at the start, and the solve would run on fewer views than its comparison.) If not, A16 or A64 doesn't run, and that is recorded.
- Reported: M16 against its members on T (T3's averaging ratio), and against S0–S3 and the P64a rerun.
- Cost: about 6 × 128 + 80 views at about 9 s per view, roughly 2 h.

## Runs (other machine, src identical to 14a497e)

- **A16:** starts from M16 and solves on P16a's views. Compared with S0–S3 (`view-sets.md`, stage 2): P16a's set from the paint at the same code.
- **A64:** starts from M16 and solves on P64a's views. Compared with the P64a rerun from the paint (`WF_OUT=out/width-field/views-t3-fix3`, 14a497e).
- Their own WF_OUT (`out/width-field/avg-restart`) and arm (`A`). Env `VIEWS_SCENE=T3`, `VIEWS_QUICK` unset; the run checks both and throws on a missing member.

### Legs

- The mean lies in the b3 band (bounds are per sample, so the band is convex) but need not lie in b2's. So A16 and A64 skip b2: a b3 leg, then restarts as in every fixed-view run.
- **Leg budget:** A64 gets up to three restarts instead of two, so both it and the P64a rerun are capped at 80 steps. A16 likewise. The schedule still differs (no b2), and that is stated beside every comparison.
- If the first b3 leg doesn't run, the run reports "no leg ran" and has no result.

### Choice

- **Primary:** the pick among leg ends only, on V, as in the study. All predictions are judged on it.
- **Secondary:** the pick with M16 as a candidate too, reported beside it. M16 is added first, so "last end" stays the last leg's end.

## What decides

- **A16 against S0–S3.** Their sd in log, floored at 0.078 (stage D's run scatter of 16-view runs on T3, 7.8%), since four runs from one start can scatter less than runs from different starts.
  - "Better" if log(A16 / mean of S) < −2 sd; "worse" if > +2 sd; else "no different".
  - If A16 scatters like the S runs and the floor holds, a false "better" or "worse" comes about 1 time in 27 each, by a normal approximation (the difference from a mean of four has sd √1.25 times one run's). A true gain of 2 sd is found about half the time. If S0–S3 come back nearly identical, the floor carries the rule, and that is stated.
- **A64 against the P64a rerun:** one run each, so a paired ratio over T views with its interval, as a description only.
- **Against M16:** A16's and A64's ratio to M16 on T. Below 1 means the solve adds to the averaging gain.
- **Stall or result:** per leg, accepted steps, lost trials and gain. An end within 1% of M16 on T with fewer than 3 accepted steps is reported as a stall, not as "kept the gain".
- **Where the ends go:** width-space RMS distance (as in stage C's `spread`) from each A end to M16 and to each member. Nearer the members than M16 means it fell back into the members' kind of field.
- Validity: each field's invalid T views beside every number; means over the views valid in all compared fields.

## Predictions to falsify

- T3 has an averaging gain: M16 is at most 0.95 of its members on T.
- A16 (leg ends only) is below M16 on T, and "better" against S0–S3.
- A64 (leg ends only) is below both M16 and the P64a rerun on T.
- A16 keeps most of the averaging gain: at most 1.05 of M16 on T.

## Code

- `Arm` gets `"A"`. `Spec` gets `start?: { means: string[]; src: string }` and `extraRestarts?: number`; `fixedRun` takes the spec. With `start`, it reads the members' summaries from `src` (throws on a miss, checks the scene and quick flag), skips b2, and allows the extra restarts.
- `RunSummary` gets `chosenLegs` (the pick among leg ends only) beside `chosen`.
- `scoreViews` gets an optional store to read from with a read-only mode; the analysis never reads score keys from views-t3 (they are old-code scores) and names every store it reads explicitly.
- An analysis test (`WF_STUDY=avg-restart`) for step 0 and the comparisons.

## Cost and order

- Step 0 about 2 h, A16 about 3 h, A64 6–10 h (P64b took 9.6 h). After stage 2 of `view-sets.md`, since the comparisons need S0–S3.

## Pressure test (2026-12-22)

A fresh subagent got the first version and the code. It couldn't read the stored fields (on the other machine). It simulated the decision rule (200k draws).

| Claim in the first version                           | Verdict               | Change                                                                                  |
| ---------------------------------------------------- | --------------------- | --------------------------------------------------------------------------------------- |
| The mean is in the b3 band; a b2 end is inside b3    | Survived              | Per-sample bounds; band convex                                                          |
| A b3 leg can start from any field in the band        | Survived, with a trap | Views invalid at the start are dropped; added the validity gate                         |
| M16 as a candidate                                   | Broke the predictions | If M16 wins on V, the ratio is 1 by construction; primary pick is now among leg ends    |
| A64 against the P64a rerun differs only in the start | Broke                 | No b2 and 60 steps against 80; added a restart, and the schedule difference is stated   |
| "Below all four S runs and by 2 sd"                  | Broke                 | 9% false "better" (up to 23% with tied S runs), no "worse"; replaced, with a floored sd |
| The analysis can read scores from several stores     | Broke                 | Not built; added a read store, and old-code keys in views-t3 are never read             |
| An averaging gain on T3 is given                     | At risk               | Never measured; step 0 measures it                                                      |
| A stall reads as "kept the gain"                     | At risk               | Stall rule added                                                                        |
| "Falls back into the members' field" is measured     | Broke                 | Not by any number; added width-space distances                                          |
| Cost 3 h + 6 h                                       | At risk               | Scoring added; A64 6–10 h                                                               |

## Step 0 results (9671950, other machine, `out/width-field/avg-restart-analysis`)

- M16 is the mean of P16a b2, P16b r1, P16c r1, P16d r1 (digest 83485a4c-288). 94 min.
- **Valid everywhere:** M16 and its four members are valid on all 128 T views, and M16 on every view of A16's and A64's solve sets. The gate passes.
- **T3 has an averaging gain:** M16 is **0.880** [0.830, 0.923] of its members' per-view mean on T (5.897 → 5.190), 0.912 without views 38 and 25. The first prediction (at most 0.95) holds.
- **M16 beats every single-start run at today's code:**
  - against the P64a rerun 0.917 [0.844, 0.974] (5.660 → 5.190);
  - against S0–S3 0.823–0.831, each interval below 0.91.
- The S runs' sd in log is 0.0028, so the 0.078 floor carries A16's rule.
- The chain held after step 0 because of a false match in the other machine's gate: a case-insensitive search for "INVALID" matched the line "invalid on T". The A runs wait for the user's go.

## A16 (4551aac, other machine, `out/width-field/avg-restart-2`)

- The first chain failed in its trial: the averaged start read the members' store by a relative path, which the other machine's worktree doesn't have. `AR_MEMBERS` now sets it (4551aac). The failed trial's folder `avg-restart` is left as it was.
- **Result:** chosen b3, mean E on T **5.896** (on its solve views 4.206). Last end r1, the same. 130 min.
  - With M16 as a candidate too, `choose` picks M16 itself (V: b3 5.681, r1 5.681).
- **Legs:** b3 16 steps, E on the solve views 4.819 → 4.206 (−12.7%), 37 topology changes. r1 3 steps, no gain.
- **Lost trials:** 4, all at b3 step 0 (μ 1e-3 to 6.4e-2). They lost 7, 4, 4 and 2 views, mostly "generator refinement failed (surface 0, σ = ±1)". After μ rose, no more were lost.
- **Against the predictions (rough ratios of means; the analysis gives paired ratios):**
  - Against M16: 5.896 / 5.190 = 1.14. The solve loses most of the averaging gain, so "A16 below M16" and "at most 1.05 of M16" both fail.
  - Against S0–S3 (mean 6.268): log ratio −0.061, inside ±2 × 0.078, so **no different**. The floor carries this rule.
  - The solve lowered E on its own 16 views by 12.7% and raised it on T by 14%. This is the same mismatch between solve views and T that `choose` showed in stage 2 of `view-sets.md`.
- Figure (other machine): `out/width-field/avg-restart-2/fig/T3-p8-views-A16-history.png/.svg`.

## A64 (4551aac, other machine, `out/width-field/avg-restart-2`)

- The first attempt was stopped for low memory at 14:48 UTC (free RAM 1.31 GB; the worker peaked at 2.13 GB, as in earlier runs). After the user's go it resumed from the step-5 checkpoint: fixed-view legs save one every 5 steps (`SOLVE_DEFAULTS.checkEvery`). Steps 6–9 repeated the first attempt exactly, trial by trial, to 8 digits.
- **Result:** chosen r2, mean E on T **5.306** (on its solve views 5.241). 261 min in the resumed invocation.
  - With M16 as a candidate too, `choose` picks M16 (V: M16 5.152, b3 5.636, r1 5.623, r2 5.623), as in A16.
- **Legs:** b3 12 steps, 5.909 → 5.266 (−10.9%), 95 topology changes. r1 9 steps → 5.242. r2 3 steps, no gain.
- **Lost trials:** 2, both in r1 on view 46 ("refinement failed while trimming").
- **Against the predictions (rough ratios of means):**
  - Against the P64a rerun (5.660): 0.937. Starting from M16 beats starting from the paint on the same views.
  - Against M16 (5.190): 1.022. The solve gives back a little of the averaging gain, so "A64 below M16" fails, narrowly.
- Figure (other machine): `out/width-field/avg-restart-2/fig/T3-p8-views-A64-history.png/.svg`.

## Analysis (4551aac, other machine, `out/width-field/avg-restart-analysis-2`)

Paired ratios over T views, with intervals. Every field is valid on all 128 T views except S3, which is invalid on one.

| Comparison                     | Ratio on T  | Interval       | Without the two largest views |
| ------------------------------ | ----------- | -------------- | ----------------------------- |
| M16 / its members' mean        | 0.880       | [0.830, 0.923] | 0.912                         |
| M16 / P64a rerun               | 0.917       | [0.844, 0.974] | 0.940                         |
| M16 / S0–S3                    | 0.823–0.831 | upper ≤ 0.906  | 0.869–0.877                   |
| A16 / M16                      | **1.136**   | [1.032, 1.262] | 1.067                         |
| A64 / M16                      | 1.022       | [0.938, 1.132] | 0.953                         |
| A64 / P64a rerun (description) | 0.937       | [0.875, 1.017] | 0.897                         |

- **A16 against S0–S3:** log ratio to their mean −0.062. Their sd is 0.0034, so the 0.078 floor was used, and the verdict is **no different**.
- **Stall rule:** neither run stalled. A16 took 19 accepted steps and A64 24, and both ends are more than 1% from M16.
- **Where the ends go (width RMS):** both stay nearer M16 than any member. A16 is 1.02 px from M16 and 1.15–1.91 px from the members; A64 is 1.11 px from M16 and 1.55–1.74 px from the members. M16 itself is 0.97–1.29 px from the members. So neither run falls back into a member's field. Each moves about as far from M16 as M16 is from the members, and T gets worse, not better.

### Predictions

| Prediction                                       | Outcome                                                                                              |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| T3 has an averaging gain (M16 ≤ 0.95 of members) | **Holds:** 0.880                                                                                     |
| A16 below M16, and "better" against S0–S3        | **Fails:** 1.136 of M16, interval above 1; no different from S                                       |
| A64 below M16 and the P64a rerun                 | **Fails on M16:** 1.022, interval spans 1. Below the rerun at 0.937, but that interval reaches 1.017 |
| A16 keeps most of the gain (≤ 1.05 of M16)       | **Fails:** 1.136                                                                                     |

### Reading

- Averaging four 16-view fields is the best T3 field so far (5.190 on T). Solving from it lowers E on the solve views (A16 by 12.7%, A64 by 11.3%) and raises it on T: by 14% with 16 views, and by about 2% with 64.
- In both runs, `choose` on V prefers the start to every leg end. So V sees the loss too: it is not a T-only effect.
- This is the same mismatch as in `view-sets.md` stage 2: b3 gains on the solve views never reached V or T. The solve fits its own views at the expense of the others, and less so with more views.
- Not tested here: whether more views, stopping on V, or a smoothness term would keep the gain.
