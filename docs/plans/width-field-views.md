# Plan: making the width-field solve hold up on views it wasn't solved on

Follows the coupling study (`docs/plans/width-field-coupling.md`, "Basin control: conclusion for T4"). Third version, 2026-12-16, after two pressure tests (at the end). Stage A is done; stage B was made final from its results and awaits its pressure test.

## Why

- **The goal** is a width field whose outline has low blurred TV from every view. The solve minimizes the mean over 16 fixed views (`hemisphereViews(16)`) and is judged on others.
- **On T4 the 16 views are a poor guide** (h = 60 unless noted):

  | Field         | Mean TV, 16 solve views | Mean E, 97 fresh views |
  | ------------- | ----------------------- | ---------------------- |
  | Y60           | 1.050                   | 2.261                  |
  | X30p (h = 30) | 1.010                   | 2.270                  |
  | X60           | 1.024                   | 2.281                  |
  | B60           | 1.021                   | 2.533                  |

- **It is overfitting, not easier solve views** (measured in the pressure test). The paint field scores 4.49 on the 16 solve views and 4.31 on 32 test views. Against those, only about 36% of B60's fall in log E on the solve views shows up elsewhere, and 44% of Y60's.
- **A solve view's benefit doesn't reach far.** For `b3-cont`, the field B60 was solved from, mean E is 1.35 at the solve views, 1.52 at 2° away, 1.78 at 6° (one direction each) and about 2.45 over all views. With 16 views, half of all directions are more than 14.8° from any solve view; with 64, more than 7.6°.
- **Little holds the widths where the views don't see.** The data term is about 1.4e-4 in E, against a TV of about 1.
- On the convex shapes a similar gap turned out to be mostly a weak regularization term, not too few views (`docs/plans/width-field-generalization.md`). Both are tested here.

## Questions

1. How far from a solve view does its benefit reach, and does a solve stop helping other views partway through?
2. From the paint, does any of these give a field that is better on other views than 16 fixed views do, by more than the scatter between solves?
   - more views (64);
   - views that change during the solve;
   - a stronger pull toward the paint.

## Setup

- T4, paint 8, h = 60, σ = 0.5, LM settings as in the basin control.
- **Test views:** T = `rotatedViews(128, 23)`, the same for every field, never solved on and not filtered by angle, since the goal is the mean over all directions. A second set, T2 = `rotatedViews(128, 47)`, is used once, to confirm the winner.
- **Statistic:** the ratio of mean E over T between two fields, with a paired bootstrap 95% interval. The mean log gain used before is swayed by views with E near 0 (it read 14% where the ratio read 6%).
  - Also given without the two most influential views. If that changes a verdict, the verdict is "undecided": one contact between parts of the outline is worth about 24, and T's E sums to about 290.
  - Views invalid in either field are left out and listed.

## Stage A: scoring only

- **Ends,** on T and the 16 solve views: the paint fit, `b2-long`, `b3-long`, `b3-cont`, B60, old Q60, Y60 and X60.
- **Learning curves,** on the solve views and on a validation set V = `rotatedViews(64, 53)`, so that a step can be chosen without looking at T. Every accepted step was saved.
  - the whole path from the paint to B60: `b2-long`, `b3-cont`, R60-1, R60-2 (47 steps);
  - the paint straight to b = 3 (`b3-long`, 26 steps);
  - old Q60 to Y60.
  - If E on V bottoms out early, stopping early is the cheapest remedy, and it is tested before any new solve. If b = 2 does better on T than b = 3, a tighter hold on the widths is worth an arm.
- **Distance test.** The paint, B60 and Y60 at 2, 4, 7, 10 and 14° from each of the 16 solve views, each in its own random direction (80 views per field). The paint shows what distance alone does.
- **No gate.** It sets expectations for stage B: if most of the gap is already there at 7°, 64 views will still overfit.
- About 3,300 views, 4–5 h at 4–5 s per view. Smoke-tested on this machine with stand-in fields.
- Reads the band store (`b2-long`, `b3-long`, `b3-cont`), coupling-open (old Q60), coupling-fresh (R60) and coupling-basin (Y60, X60).

### Stage A results: the eight ends (9d5f15e, 2026-12-16)

| Field   | Solve views | T     | Fall in log E that carries over | Y60's E ÷ this field's, on T (95% interval) |
| ------- | ----------- | ----- | ------------------------------- | ------------------------------------------- |
| paint   | 4.486       | 4.606 | n/a                             | 0.453 [0.392, 0.513]                        |
| b2-long | 1.586       | 2.679 | 52%                             | 0.784 [0.740, 0.824]                        |
| b3-long | 1.553       | 2.747 | 49%                             | 0.759 [0.703, 0.813]                        |
| b3-cont | 1.352       | 2.383 | 55%                             | 0.873 [0.830, 0.912]                        |
| B60     | 1.021       | 2.316 | 46%                             | 0.900 [0.859, 0.938]                        |
| old Q60 | 1.274       | 2.052 | 64%                             | 1.016 [0.981, 1.058]                        |
| Y60     | 1.050       | 2.084 | 55%                             | 1                                           |
| X60     | 1.024       | 2.113 | 53%                             | 0.993 [0.981, 1.005]                        |

- B60, Y60 and X60 match their earlier solve-view numbers. Every solve view is valid; on T, view 9 is invalid for b2-long, 118 for b3-cont and 101 for X60. No ratio changes its verdict without its two most influential views.
- **The paint field finds the two sets about equally hard** (T is 2.7% higher), so the gap after solving is overfitting. About half of each field's fall in log E carries over, more than the 36% and 44% estimated from 32 views.
- **Late solving gains little elsewhere.** Both of these solves ran to a stop on the 16 views:
  - b3-cont to B60: 24% lower on the solve views, 3% lower on T;
  - old Q60 to Y60: 18% lower on the solve views, no measurable change on T (1.016).
- **E on the solve views doesn't rank the good fields.** Old Q60 is the worst of the four h = 60 ends there (1.274) and the lowest on T, though not measurably better than Y60 or X60.
- Open until the learning curves are in: whether E on V bottoms out early, and whether b = 2 beats b = 3. b2-long and b3-long are 2.5% apart on T, with no paired interval yet.

### Stage A results: distance from the solve views (9d5f15e, 2026-12-16)

Each distance has 16 views, one per solve view in a random direction. The paint's own E varies between these sets (3.79 to 4.63), so each field is also shown divided by the paint's E on the same views.

| Distance | Paint | B60   | B60 ÷ paint | Y60   | Y60 ÷ paint |
| -------- | ----- | ----- | ----------- | ----- | ----------- |
| 0°       | 4.486 | 1.021 | 0.23        | 1.050 | 0.23        |
| 2°       | 4.532 | 1.352 | 0.30        | 1.267 | 0.28        |
| 4°       | 4.633 | 1.680 | 0.36        | 1.658 | 0.36        |
| 7°       | 4.511 | 1.926 | 0.43        | 2.020 | 0.45        |
| 10°      | 3.789 | 1.708 | 0.45        | 1.343 | 0.35        |
| 14°      | 4.346 | 2.241 | 0.52        | 1.868 | 0.43        |
| T        | 4.606 | 2.316 | 0.50        | 2.084 | 0.45        |

E on T by angle to the nearest solve view, divided by the paint's E in the same bin:

| Bin (views) | Paint E | b2-long | b3-long | b3-cont | B60  | old Q60 | Y60  | X60  |
| ----------- | ------- | ------- | ------- | ------- | ---- | ------- | ---- | ---- |
| 0–5° (10)   | 4.826   | 0.42    | 0.42    | 0.38    | 0.31 | 0.28    | 0.30 | 0.31 |
| 5–10° (19)  | 3.714   | 0.52    | 0.58    | 0.44    | 0.46 | 0.43    | 0.40 | 0.40 |
| 10–15° (39) | 5.096   | 0.54    | 0.55    | 0.47    | 0.46 | 0.39    | 0.41 | 0.41 |
| 15–20° (45) | 4.286   | 0.67    | 0.67    | 0.62    | 0.59 | 0.52    | 0.52 | 0.53 |
| 20–90° (15) | 5.278   | 0.64    | 0.64    | 0.56    | 0.56 | 0.51    | 0.54 | 0.54 |

- **The benefit of a solve view fades over about 5–10°.** Against the paint, B60 keeps 77% of the drop at its solve views, 64% at 4°, 57% at 7° and about 50% over all of T. Y60 is similar, with a noisy row at 10°.
- **Almost all of B60's late gain is near the solve views.** From b3-cont to B60 the ratio falls 0.38 → 0.31 within 5° of a solve view and changes by at most 0.03 elsewhere.
- **For stage B:** with 64 views, half of all directions are more than 7.6° from a solve view, where B60 keeps only about 57% of the drop. 64 views help only if more views also lift that floor, not just move directions closer to a solve view. That makes the changing-views arm, which never lets the field settle on one set, more promising than the outline rated it.

### Stage A results: learning curves (9d5f15e, 2026-12-16)

Paint to B60, 47 accepted steps (V = `rotatedViews(64, 53)`):

| Step | Where           | Solve views | V         |
| ---- | --------------- | ----------- | --------- |
| 0    | paint           | 4.486       | 4.647     |
| 1    | b2-long step 1  | 2.637       | 3.362     |
| 2    | b2-long step 2  | 2.433       | 3.185     |
| 4    | b2-long step 4  | 1.891       | 2.886     |
| 7    | b2-long step 7  | 1.647       | 2.711     |
| 10   | b2-long step 10 | 1.586       | 2.691     |
| 14   | b2-long end     | 1.586       | 2.691     |
| 16   | b3-cont step 2  | 1.352       | 2.427     |
| 19   | b3-cont step 5  | 1.352       | 2.427     |
| 25   | b3-cont end     | 1.352       | 2.427     |
| 27   | R60-1 step 2    | 1.204       | **2.329** |
| 30   | R60-1 step 5    | 1.079       | 2.334     |
| 34   | R60-1 step 9    | 1.029       | 2.362     |
| 41   | R60-1 end       | 1.029       | 2.362     |
| 47   | R60-2 end (B60) | 1.021       | 2.359     |

- **Stopping early gains little on this path.** E on V is lowest at step 27, 1.3% below the end. After it the solve views fall another 15% and V doesn't move.
- **Each leg does its work in a few steps, then crawls.** Rows that print the same are different fields that differ below 4 figures (checked from each run's history and coefficients):
  - b3-cont's first step takes E from 1.586 to 1.353 (step RMS 0.91 px); its other 10 steps lower it by 1.3e-3, with step RMS down to 4e-6 px;
  - b2-long moves 2.6e-4 over its last 4 steps, R60-1 3.5e-4 over its last 7.
  - So `tolE` = 1e-6 lets a leg run 5–10 steps after it has stopped mattering. Stage B should stop a leg when E falls by less than 1e-4 of itself over 3 steps; at about 2.5 min a step, that saves 10–25 min per leg.

Paint straight to b = 3 (`b3-long`, 26 steps) and old Q60 to Y60 (Y60-1, 14 steps):

| Path         | Step | Solve views | V         |
| ------------ | ---- | ----------- | --------- |
| b3-long      | 0    | 4.486       | 4.647     |
|              | 1    | 2.698       | 3.472     |
|              | 2    | 1.958       | 2.842     |
|              | 4    | 1.553       | 2.770     |
|              | 26   | 1.553       | 2.770     |
| old Q60, Y60 | 0    | 1.274       | **2.062** |
|              | 2    | 1.091       | 2.129     |
|              | 5    | 1.087       | 2.126     |
|              | 9    | 1.063       | 2.120     |
|              | 14   | 1.050       | 2.119     |

- **b3-long settles by step 4,** and its last 22 steps change nothing at 4 figures.
- **Solving on from old Q60 made V worse,** by 2.7% at the end; most of it came in the first 2 steps. On T the same pair reads 1.016 [0.981, 1.058], so the two sets agree on the direction but T can't resolve it.
- **The route matters more than the band.** `b3-long` and `b3-cont` both end at b = 3, but going through b = 2 first ends 12% lower on V (2.427 against 2.770) and 13% lower on T. Ending at b = 2 instead (`b2-long`) is 3% better than `b3-long` on V and 2.5% on T.

### What stage A says

- **Overfitting is real and local.** The paint scores alike on both sets; about half of each fall in log E carries over; a solve view's benefit fades over 5–10°.
- **Late solving buys nothing elsewhere.** On all three paths E on V stops falling within a few steps of a leg's start, and on two of them it rises slightly afterwards (1.3% on path 1, 2.7% on path 3). Stopping early is worth little in E but a lot in time.
- **Legs stall long before `tolE` stops them.** That is a cost problem for stage B, fixed by a looser stop.
- **Runs from the paint differ a lot by route.** The 12% between `b3-long` and `b3-cont` is larger than the 6% scatter stage B's rules assumed, so every arm uses the same route and replication matters.
- **b = 2 beats b = 3 on T only as a single leg,** by 2.5%, without an interval, and the b = 2 → b = 3 route beats both. That is weak support for the λ arm.
- Run: 16,645 s, lowest free memory 5.55 GB. Figures `T4-p8-views-distance`, `-hemisphere` and `-learning` are on the test machine in `out/width-field/views-score/fig/`.

## Stage B: solves from the paint

Made final after stage A, 2026-12-16; to be pressure-tested before any code is written.

### Every run

- **Start:** the paint fit; T4, paint 8, h = 60, σ = 0.5.
- **Route:** b = 2 leg, then a b = 3 leg, then b = 3 restarts until a restart lowers solve-view E by under 0.5% (at most 2). This is the route of `b3-cont` and B60, 12% better on V than going straight to b = 3.
- **Stop test:** `tolE` = 1e-3 instead of 1e-6, at most 20 steps per leg. Under LM the solver stops after 3 steps in a row that each lower E by less than `tolE` of itself (`solve.ts:716`).
  - On stored histories this stops `b3-cont` at step 4 instead of 11 (E 1.35174 against 1.35172) and `b2-long` at 11 instead of 14.
- **The run's field is chosen on V.** V is scored at every leg end, and the leg end with the lowest E on V is the run's "chosen" field. The last end is also scored on T and reported. On stage A's paths, choosing this way would have cost at most 1.3% against the best step.

### Arms

| Arm      | Solve views                                                  | Runs | Order | About                         |
| -------- | ------------------------------------------------------------ | ---- | ----- | ----------------------------- |
| P16      | `hemisphereViews(16)`; `rotatedViews(16, s)`, s = 61, 67, 71 | 4    | 1st   | 1.5–2 h each                  |
| Changing | 16 new views per leg, `rotatedViews(16, 100 + k)`            | 2    | 1st   | about 2.5 h each              |
| P32      | `hemisphereViews(32)`, `rotatedViews(32, 31)`                | 2    | 1st   | 3–4 h each                    |
| P64      | `hemisphereViews(64)`, `rotatedViews(64, 37)`                | 2    | 2nd   | only if P32 helps, 5–6 h each |
| Pλ       | as P16 (hemisphere and s = 61), λ × 300                      | 2    | last  | only if nothing else helps    |

- Runs go P16a, C1, P32a, P16b, C2, P32b, P16c, P16d, so a first read of every arm comes early. About 18–21 h for the first eight.
- **Changing views:** 8 legs of at most 3 steps, each on a new set of 16 rotated views, 4 at b = 2 and 4 at b = 3. Each leg starts fresh, like a restart. The candidates for the chosen field are the 8 leg ends and the mean of the last 3 (stage A's distance test says the benefit stays near the views a leg saw; averaging spreads it).
- **Growing sets** (16 → 32 → 64) are dropped: stage A says closeness to a solve view isn't enough, and P32 and P64 test the number of views directly.
- **Pλ** is last: stage A's support for it is weak (b = 2 beats b = 3 by 2.5% as a single leg, without an interval, and the b = 2 → b = 3 route beats both), and the second pressure test found its pull changed E on 14 test views by −2.2%, all from one view.
- Seeds avoid those of T (23), T2 (47), V (53) and the old held-out and fresh sets (7, 11).

### Rules

- **Baseline: the four P16 chosen fields.** B60, Y60 and X60 are reported but not used in any rule.
- **An arm helps** if the mean of its two chosen fields on T is at most 0.95 of P16's mean, and T2 confirms it. A narrow pass (0.93–0.95) needs a third run.
- **If the four P16 runs spread by more than 20% on T** (largest over smallest), two runs can't resolve 5%, and every arm gets a third run before a verdict.
- **If an arm's own solve-view E and its E on T are within 5% but T did not improve,** more views are used up: the limit is the band, the basis or the solver.
- The chosen fields' ends are also compared, so that choosing on V doesn't hide a difference between methods.

### After stage B

- T3 with the chosen method against its P16, before it becomes the default.

## Figures

- E on the solve views and on T against step, for R60-1, Y60-1 and each arm;
- E against distance from the solve views;
- per-view E over the hemisphere (a disc plot), solve views marked;
- width maps of every arm on one scale;
- outlines for the T views with the largest gain and loss.

## Code changes

- Stage A: `tests/width_field_views_score.test.ts` (`WF_STUDY=views-score`).
- Stage B: `tests/width_field_views_study.test.ts` (`WF_STUDY=views`), resumable run by run.
- `SolveSettings` gains optional `tolE` and `lambda`, defaulting to today's 1e-6 and `LAMBDA`, so stored keys are unchanged. `bandSolve`'s `.from` digest covers only the start, so stage B's keys name the arm, run, view set, λ and `tolE`.
- `tests/harness/views.ts`: the view sets, scoring with digests of coefficients and views, and the paired ratio of means.
- `src/` is unchanged.

## Pressure test of the first version (2026-12-16)

A fresh subagent got the plan and the code, and ran single-view probes on `b3-cont` and the paint field. It ran no solves.

| Claim in the first version                             | Verdict         | Evidence                                                                                                                                                                     |
| ------------------------------------------------------ | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The gap is partly overfitting                          | Survived        | Paint: 4.49 on the solve views, 4.31 on 32 of T's. `b3-cont`: 1.35 and 2.45                                                                                                  |
| 16 views give fewer rows than the 456 coefficients     | **Broke**       | 28–48 rows per view at `b3-cont`, 578 in all; the 4–24 was the paint field's count. Most of the 456 hardly move the width (110 eigenvalues of BᵀB above 1e-8 of the largest) |
| 128 views resolve 5%                                   | At risk         | ±1.8% for closely related fields, perhaps ±4–5% across basins                                                                                                                |
| One or two contacts don't decide the ratio             | Survived so far | Largest E seen 7.5; a contact would be 8% of the sum                                                                                                                         |
| Lost views don't block at V = 64                       | Untested        | Any lost view refuses a trial; a failed grid check halves the step limit for the rest of that run                                                                            |
| 16 different views separate "more views" from "a kick" | **Broke**       | Going on from a field fitted to 16 views, 16 new ones amount to training on 32                                                                                               |
| Memory fits at V = 64                                  | Survived        | 16 views' states take 30 MB                                                                                                                                                  |
| Starting from 16-view fields doesn't hide the benefit  | At risk         | If LM stayed stuck at B60, the rules would have blamed the basis, which Y60 already rules out                                                                                |
| The stage 0 gate (80% transfer) can go either way      | **Broke**       | Already decided by stored numbers: 36–44%                                                                                                                                    |
| The bootstrap covers the uncertainty                   | **Broke**       | It covers the choice of test views only. Solves at V = 16 differ by up to 12%                                                                                                |

**How the plan changed:**

- The gate is gone, and question 1 is answered from existing numbers. The distance test is new.
- Stage B starts from the paint, which is the real use. The B60 and Y60 starts and V = 32 are dropped.
- The "16 other views" control is replaced by changing views as a method of its own, and a λ arm is new.
- The rules compare ends with the spread of V = 16 ends, cover every outcome, and void runs that leave views out.
- The test suggested λ × 10 and × 100. By the data term's size (1.4e-4 in E) those are too weak, so the arm is × 300.
- The test also suggested a small random kick at V = 16, to measure scatter. Two view sets from the paint, plus the three stored ends, do that here.

## Pressure test of the second version's stage B (2026-12-16)

Another fresh subagent, with probes on `b3-cont` and a simulation of the rules. It ran no solves.

| Claim in the second version                          | Verdict                       | Evidence                                                                                                                                                                            |
| ---------------------------------------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The five V = 16 ends show the scatter between solves | **Broke**                     | B60, Y60 and X60 all descend from `b3-cont`; Y60 and X60 differ by 0.9%                                                                                                             |
| They are a fair baseline for solves from the paint   | **Broke**                     | Only P16a and P16b had the arms' treatment                                                                                                                                          |
| One run per arm can support a verdict                | **Broke**                     | Simulated with 6% scatter: a method truly 10% better is rejected 51% of the time if ends from the paint average 2.5; one with no effect passes 19% of the time if they average 2.26 |
| λ × 10 and × 100 are too weak to matter              | **Broke**                     | What counts is curvature, not the share of E. The pull is stiffer than the TV model in 7, 23 and 33 of 129 width directions at × 10, × 100 and × 300                                |
| λ × 300 could close much of the gap                  | At risk                       | Applying its pull to `b3-cont` changes E on 14 test views by −2.2%, all from one view (+3.2% without it)                                                                            |
| The averaged field stays in the band and valid       | Survived                      | The bounds are linear; the midpoint of two fields 1.13 px apart is valid on 14 of 14 views                                                                                          |
| 5 steps per view set is safe                         | At risk                       | The only grid check falls on step 5, and a failure loses all 5                                                                                                                      |
| If nothing helps, the solver is the suspect          | **Broke**                     | It could be the lowest E the band allows                                                                                                                                            |
| 20–25 h                                              | **Broke** if a rerun triggers | Reruns add 2.5–12 h each                                                                                                                                                            |

**How the plan changed:**

- Stage A now scores the whole stored path from the paint. Its curves started at `b3-cont`, after the main descent (4.49 → 1.35), and could have missed the best step.
- Stage B is replicated, compares only like with like, goes to 32 views before 64, and runs the λ arm only if stage A gives a reason.
- Checkpoints are chosen on V, not on T.
- Both tests' test-view numbers (4.31, 2.45, and the 14 views here) came from every 4th or 8th view of T. Every 8th view clusters (it leaves directions 49° from any view), so only paired ratios from those are safe. Stage A measures them all again.
