# Plan: how many solve views does the width-field solve need?

Follows the coupling study (`docs/plans/width-field-coupling.md`, "Basin control: conclusion for T4"). First draft, 2026-12-16; not yet pressure-tested.

## Why

- **The goal** is a width field whose outline has low blurred TV from every view. The solve minimizes the mean over 16 fixed views (`hemisphereViews(16)`) and is judged on others.
- **On T4 the 16 views are a poor guide** (h = 60 unless noted):

  | Field         | Mean TV, 16 solve views | Mean E, 97 fresh views |
  | ------------- | ----------------------- | ---------------------- |
  | Y60           | 1.050                   | 2.261                  |
  | X30p (h = 30) | 1.010                   | 2.270                  |
  | X60           | 1.024                   | 2.281                  |
  | B60           | 1.021                   | 2.533                  |
  - The solve views rank B60 above Y60. Fresh views put it 12% behind.
  - X30p went on to gain 0.5% on the solve views, and Y60 17.6%. Whether either gained anything on other views was never measured.

- **A count suggests why.** The blurred metric has one row per extremum of κ′_σ, 4–24 per view, so 16 views give about 60–400 rows. h = 60 has 456 coefficients on T4. The solve probably has many directions that its views don't see, or see only through one spike.
- **It has happened before.** On the convex shapes, atlas solves on 32 views lost 8–57% to spectral L = 8 on held-out views (`docs/plans/width-field-generalization.md`). There, most of the loss turned out to be a weak consistency term, not the number of views. So the cause here has to be tested too, not assumed.

## Questions

1. **Is it overfitting at all?** The 16 solve views may simply be easier than the rest. Compare how much each set's E falls from the paint field.
2. **Does a solve stop helping other views partway through?**
3. **Does solving on more views lower E elsewhere?** And is that the number of views, or just the kick of changing them when LM has stalled?
4. **How many views are enough?**

## Setup

- T4, paint 8, h = 60, b = 3, σ = 0.5, LM settings as in the basin control. Every solve starts inside the band from a stored field.
- **Test views:** T = `rotatedViews(128, 23)`, the same for every field, never solved on, and never filtered by angle.
  - The goal is the mean over all directions, so the test set has to cover all of them evenly, those near solve views included. With 64 solve views almost no direction is 10° from all of them, so the coupling study's filter can't be used.
- **Primary statistic:** the ratio of mean E over T between two fields, paired, with a bootstrap 95% interval over views.
  - This is the quantity the solve minimizes, and it needs no exclusions for changed topology. The mean log gain used before is dominated by views with E near 0: it read 14% where the ratio of means read 6%.
  - Views invalid in either field are left out and listed. All fields were valid on all 97 fresh views, so few are expected.
- **The bar is 5%,** as before. It has to pay for solves that cost V/16 times as much per step.

## Stage 0: score what we already have (no solves)

- **Fields**, all in the two stored runs on the test machine:
  - the paint fit (constant 8 px);
  - the R60 path: its start (`b3-cont`), the saved checkpoints, B60;
  - the Y60 path: its start (old Q60), the saved checkpoints, Y60;
  - X60 and X30p.
- **View sets:** T, the 16 solve views, and `hemisphereViews(32)` and `(64)`. No solve has seen the last two.
- **Reports:**
  - **Overfit share.** For each end f: the fall in log mean E from the paint field on the 16 solve views, and on T. The share of the first that shows up in the second is the transfer.
  - **Learning curves:** E on the solve views and on T against step, for both paths.
  - **Selection:** would 32 or 64 views have ranked the fields as T does?
  - **Rows:** the number of rows per view and in total at B60, for V = 16, 32 and 64, against 456 coefficients.
- **Gate:** if at least 80% of the solve-view fall transfers to T for both B60 and Y60, the solve isn't overfitting materially. Stop and rethink, because more views would then mostly buy a better choice between ends, not better solves.

## Stage 1: the same starts with more views

- **Starts:** B60 and Y60. Both are stalled at V = 16, and T should put them about 12% apart.
- **Solve sets:**
  - V = 64: `hemisphereViews(64)`;
  - V = 32: `hemisphereViews(32)`;
  - **the control, V = 16r:** `rotatedViews(16, 31)`, 16 different views. If it helps as much as V = 64, the gain came from the kick, not from the number of views.
- **Each solve** uses the basin control's rounds: restart until a round gains under 0.5%, at most 4.
- **Order, with stops:**
  1. V = 64 from B60. If T's E falls by under 2%, go straight to the reading below.
  2. V = 16r from B60.
  3. V = 64 and V = 16r from Y60.
  4. V = 32 from both, only if V = 64 helped.
- **More views help** if, from both starts, V = 64's end has a T ratio to its start whose upper bound is under 0.95, and its T ratio to the V = 16r end has an upper bound under 1.
- **The V to use** is the smallest whose end is within 2% of V = 64's on T, from both starts.
- **If they don't help,** the gap that is left says why:

  | V = 64's own mean E against T's        | Reading                                             | Next                                               |
  | -------------------------------------- | --------------------------------------------------- | -------------------------------------------------- |
  | About the same, but T's E did not fall | The solver or the basis is the limit, not the views | Solver: its model is poor where it stalls          |
  | Still far below T's                    | 64 views still overfit                              | Resampled views, or a term on what views don't see |

- **Also reported:** whether the two starts end closer together on T (a smaller basin effect), data term, share of the surface over 2 px from paint, lost trials by view, and views left out at a start.

## Stage 2: from the paint (a separate go-ahead)

- Only if stage 1 picks a V above 16: the standard pipeline (b = 2, then b = 3, from the paint) at that V and at 16, scored on T. Stage 1 starts from fields already fitted to 16 views, so it can't give the final value of a fresh solve. Then T3.

## Cost

- A trial at V = 16 takes about 70 s on the test machine (Y60-1's log), or 4.4 s per view. Y60-1 took 36 min for 14 steps and X60-1 68 min for 29.
- **Stage 0:** about 11 fields × 240 views at up to 4.4 s: at most 3.2 h.
- **Stage 1,** if the step counts stay the same: V = 16r about 1–1.5 h per start, V = 32 about 2–3 h, V = 64 about 4–6 h. The first stop comes after about 5 h; everything takes 14–21 h.
- Memory: 2.4 GB at V = 16, about 1.2 GB of it the data rows. The outlines of every view are kept, so V = 64 adds to that; the 5 min trial measures it before the full run.

## Figures

- E on the solve views and on T against step, for every path;
- per-view E over the hemisphere (a disc plot) for B60, Y60 and the V = 64 ends, with the solve views marked;
- width maps of each start and its ends, on one scale;
- outlines for the T views with the largest gain and loss.

## Code changes

- `tests/width_field_views_study.test.ts` (`WF_STUDY=views`, `WF_OUT` required, `WF_STAGE=score` stops after stage 0). Reads the coupling and basin stores, writes only to its own.
- `tests/harness/coupling.ts`: the restart rounds move here from the basin control, and take the solve views; a paired ratio of means with its bootstrap.
- Cached solves and scores carry digests of their coefficients and their view set. `bandSolve`'s `.from` digest covers only the start, so the view set goes in the key.
- `src/` is unchanged.

## Claims the plan depends on

1. Fresh E above solve-view E is overfitting, at least in part, not only easier solve views. (Stage 0 tests it.)
2. 16 views give fewer rows than the basis has coefficients that matter.
3. 128 evenly spread test views resolve a 5% change in mean E between two related fields.
4. The ratio of means isn't decided by one or two contact views (a contact is worth about 24 in E, against a sum of about 290 over T).
5. LM from B60 or Y60 moves when the views change, rather than stalling at once.
6. With 64 views, lost views don't block LM: one lost view refuses a trial, so four times the views can mean four times the refusals.
7. V = 16r separates the number of views from the kick of changing them.
8. Cost grows in proportion to V, and memory fits at V = 64.
9. The stored checkpoints needed for the learning curves exist.
10. Starting from fields fitted to 16 views doesn't hide the benefit of more views.
