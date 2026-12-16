# Plan: making the width-field solve hold up on views it wasn't solved on

Follows the coupling study (`docs/plans/width-field-coupling.md`, "Basin control: conclusion for T4"). Second version, 2026-12-16, revised after a pressure test (at the end).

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

- **Learning curves.** On T and the 16 solve views: the paint fit, `b3-cont`, B60, old Q60, Y60 and X60. On every second view of T: four checkpoints along R60-1 and four along Y60-1 (every accepted step was saved).
- **Distance test.** The paint, B60 and Y60 at 2, 4, 7, 10 and 14° from each of the 16 solve views, each in its own random direction (80 views per field). The paint shows what distance alone does.
- **No gate.** It sets expectations for stage B: if most of the gap is already there at 7°, 64 views will still overfit.
- About 2,000 views, 2–3 h at 4–5 s per view. Smoke-tested on this machine with stand-in fields. Reads the band store (`b3-cont`), coupling-open (old Q60), coupling-fresh (R60) and coupling-basin (Y60, X60).

## Stage B: solves from the paint

Every arm starts from the paint fit and runs b = 2 to its stop, then b = 3, then restarts at b = 3 until one gains under 0.5% (at most 4 rounds).

| Arm  | Solve views                                               | λ      | About  |
| ---- | --------------------------------------------------------- | ------ | ------ |
| P16a | `hemisphereViews(16)`                                     | as now | 2.5 h  |
| P16b | `rotatedViews(16, 31)`                                    | as now | 2.5 h  |
| Pλ   | `hemisphereViews(16)`                                     | × 300  | 2.5 h  |
| PR   | 16 new views (`rotatedViews(16, 1000 + k)`) every 5 steps | as now | 3–4 h  |
| P64  | `hemisphereViews(64)`                                     | as now | 8–12 h |

- **Why new V = 16 solves:** the stored path from the paint ran on outline code with the validity walls in it. P16a and P16b, with B60, Y60 and X60, also show how much V = 16 ends differ from each other.
- **Pλ:** at λ × 300 the data term is about 4% of E at the stored ends. At × 10 or × 100 it would be under 1.5% and too weak to matter. × 1000 runs only if × 300 helps.
- **PR** has no fixed objective, so it doesn't converge. It runs b = 2 for 4 sets and b = 3 for 12 (80 steps), each set starting LM afresh. Its result is the mean of the coefficients at the ends of the last 4 sets, which stays inside the band because the bounds are linear. The last set's own end is scored too.
- **Order:** P16a, P16b, Pλ, PR, P64. Each is scored on T as it finishes.

### Rules, fixed in advance

- **Baseline:** the mean over the five V = 16 ends (P16a, P16b, B60, Y60, X60) of their mean E on T.
- For Pλ, PR and P64, with r the arm's mean E on T over the baseline:

  | Outcome                                                                                          | Reading                                                                                                                                              |
  | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
  | r ≤ 0.95, below every V = 16 end, and the bootstrap interval against the best of them is below 1 | It helps                                                                                                                                             |
  | r ≤ 0.95 otherwise                                                                               | It may help: run it again on a second view set (P64: `rotatedViews(64, 31)`; PR: other seeds; Pλ: P16b's views). It helps if both runs have r ≤ 0.95 |
  | 0.95 < r                                                                                         | No material help                                                                                                                                     |

- **The choice:** among arms that help, the one with the lowest cost whose mean E on T is within 5% of the best arm's. It is confirmed on T2 against the best V = 16 end: the interval must be below 1.
- **If nothing helps:** 64 views, changing views and a stronger pull to the paint all leave E where 16 views do. The next suspect is the solver, whose ends already differ by 12% on other views and whose model is poor where it stalls.
- **A run that left views out** at the start of its last round is void. One that hits 4 rounds unsettled can count as helping, but not as "no material help".
- **Also reported:** each arm's own solve-view E against T (the gap left), data term, share of the surface over 2 px from the paint, lost trials by view, rollbacks, and minutes.

### After stage B

- T3 with the chosen method against P16a, before it becomes the default.

## Figures

- E on the solve views and on T against step, for R60-1, Y60-1 and each arm;
- E against distance from the solve views;
- per-view E over the hemisphere (a disc plot), solve views marked;
- width maps of every arm on one scale;
- outlines for the T views with the largest gain and loss.

## Code changes

- Stage A: `tests/width_field_views_score.test.ts` (`WF_STUDY=views-score`).
- Stage B: `tests/width_field_views_study.test.ts` (`WF_STUDY=views`). `bandSolve` takes λ; its `.from` digest covers only the start, so the key names the view set and λ.
- `tests/harness/views.ts`: the view sets, scoring with digests of coefficients and views, and the paired ratio of means.
- `src/` is unchanged.

## Claims stage B depends on

1. LM from the paint at b = 2, then b = 3, works at V = 64: a lost view refuses the trial, so four times the views can mean four times the refusals.
2. A solve from the paint on current code reaches ends like B60 and Y60 at V = 16.
3. The five V = 16 ends show the scatter between solves. (B60, Y60 and X60 don't start from the paint.)
4. 5 steps per view set is long enough to make progress with a fresh LM state, and the averaged field is better than the last one.
5. λ × 300 is strong enough to matter and weak enough not to undo the solve.
6. Step counts at V = 64 are like those at V = 16, so the cost is about four times as high.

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
