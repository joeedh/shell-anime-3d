# Plan: making the width-field solve hold up on views it wasn't solved on

Follows the coupling study (`docs/plans/width-field-coupling.md`, "Basin control: conclusion for T4"). Third version, 2026-12-16, after two pressure tests (at the end). Stage A is done; stage B was made final from its results and changed after a third pressure test.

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
- **Test views:** T = `rotatedViews(128, 23)`, the same for every field, never solved on and not filtered by angle, since the goal is the mean over all directions. A second set, T2 = `rotatedViews(128, 47)`, confirms helping arms; it is never used to choose.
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

Made final after stage A and changed after its pressure test (below), 2026-12-16.

### Every run

- **Start:** the paint fit; T4, paint 8, h = 60, σ = 0.5.
- **Route:** a b = 2 leg, a b = 3 leg, then b = 3 restarts until a restart lowers solve-view E by less than g (at most 2 restarts). This is the route of B60. The 12% it gained on V over going straight to b = 3 comes from runs solved before the outline fixes of 2026-12-15, so P16 re-tests it rather than relying on it.
- **Stop test:** under LM the solver stops after 3 accepted steps in a row that each lower E by less than `tolE` of itself (`solve.ts:716`); refused trials neither count nor reset the run. At most 20 steps per leg.
  - **`tolE` = 1e-3**, chosen by replaying the stop on runs solved after the outline fixes (from their stored histories):

    | Run    | Steps | Stops at (1e-3) | E there against the end | Stops at (3e-4) |
    | ------ | ----- | --------------- | ----------------------- | --------------- |
    | R60-1  | 16    | 9               | +0.034%                 | 12, +0.001%     |
    | R60-2  | 6     | 5               | 0                       | 5               |
    | Y60-1  | 14    | 14              | 0                       | 14              |
    | Y60-2  | 3     | 3               | 0                       | 3               |
    | X60-1  | 29    | 3               | +0.12%                  | 3               |
    | X30p-1 | 26    | 3               | +0.53%                  | 3               |

  - Legs that start well away from a minimum (R60-1, Y60-1) lose nothing. Y60-1's slow steps 3–5 each fell by more than 1e-3.
  - Restarts from a settled field (X60-1, X30p-1) start with tiny steps and speed up later, so any `tolE` above about 1e-6 stops them at step 3. X30p-1 would miss a 0.53% descent at steps 9–14. This is accepted: stage A found that late descent on the solve views doesn't help other views (and twice made them slightly worse), and such a restart then counts as gaining under g, which ends the route.
  - **Scaled by view count:** `tolE` and the restart gate g = 0.5% apply at 16 views and are multiplied by 16/n at n views. A step that fixes one view moves the mean over n views by 1/n of its effect, so without scaling P32 and P64 would stop earlier by construction.
- **Candidates and the chosen field.** Every leg end is a candidate; the paint start is not. Each is scored on V, and the run's "chosen" field is the candidate with the lowest mean E over the V views valid for all of that run's candidates. A candidate invalid on more than one V view is excluded. On stage A's paths, this choice would have cost 1.3% against the best step on path 1 and 2.7% on path 3 (where the best was the start).
- **Leg-end E** comes from scoring the leg end afresh on its solve views, never from `history.at(-1)`, which after a rollback on the last step is a discarded iterate.
- The chosen field and the last end are both scored on T.

### Arms

The P32 and P64 sets are unions of P16 sets, so every comparison with P16 can be paired by view set.

| Arm      | Solve views                                                                             | Runs | Order | About                         |
| -------- | --------------------------------------------------------------------------------------- | ---- | ----- | ----------------------------- |
| P16      | a: `hemisphereViews(16)`; b, c, d: `rotatedViews(16, s)`, s = 61, 67, 71                | 4    | 1st   | 2–2.5 h each                  |
| Changing | 16 new views per leg: `rotatedViews(16, 100 + 8(r − 1) + k)`, run r = 1, 2, leg k = 0–7 | 2    | 1st   | 2.5–3 h each                  |
| P32      | a: P16a ∪ P16b; b: P16c ∪ P16d                                                          | 2    | 1st   | 4–5 h each                    |
| P64      | a: all four P16 sets; b: `rotatedViews(64, 37)`                                         | 2    | 2nd   | only if P32 helps, 6–7 h each |
| Pλ       | P16a's and P16b's sets, λ × 300                                                         | 2    | last  | only if nothing else helps    |

- Runs go P16a, C1, P32a, P16b, C2, P32b, P16c, P16d, so a first read of every arm comes early. About 20–24 h for the first eight, budgeting 4–6 min for each step that ends a leg and 15–18 min for a restart that gains nothing.
- **Changing views:** 8 legs of at most 3 steps, each on a new set of 16 rotated views, 4 at b = 2 and 4 at b = 3. Each leg starts fresh, like a restart (μ 1e-3, step limit 1).
  - `checkEvery` = 1, so a failed grid check loses one step, not the leg. With the default 5, a 3-step leg is checked only at its end, and a failure returns the leg's start while its history still shows 3 falling steps.
  - Views invalid at a leg's start are dropped by the solver and logged; that doesn't void the run (about 63% of runs will drop at least one of their 128 views). A leg with more than 4 of 16 invalid ends with an empty history; it is logged and skipped, not passed to `logRun`.
  - Candidates: the 8 leg ends and the mean of the last 3. The mean is inside the band (the bounds are linear and all 3 are at b = 3) but may be invalid on some views; the V rule above handles that.
- **Growing sets** (16 → 32 → 64 within one run) are dropped: P32 and P64 test the number of views directly.
- **Pλ** is last. Stage A's support for it is weak (b = 2 beat b = 3 by 2.5% as a single leg, in pre-fix runs), and the second pressure test found its pull changed E on 14 test views by −2.2%, all from one view. Its runs share P16a's and P16b's views, so its ratios are paired.
- Seeds avoid T (23), T2 (47), V (53) and the old sets (7, 11). Every set has a view or two within 1° of a T view; each is worth about 0.4% of T's sum, slightly in favour of larger sets. This is unavoidable at random and is stated, not corrected.

### Predictions to falsify

- Applying B60's ratio to the paint, by distance to the nearest solve view, to each arm's view sets predicts on T, against P16: changing views about 0.87, P32 about 0.88, P64 about 0.77–0.85, if fit quality per view holds.
- An arm well above its prediction (P32 at 0.96, say) means fit quality per view fell as views were added.

### Rules

- **Baseline: the four P16 chosen fields.** B60, Y60 and X60 are reported but not used in any rule.
- **Statistic:** for each run, log of its chosen field's mean E on T, over the views valid for every field in the comparison. An arm's effect is the difference of run means against P16, with a 95% t interval from the within-arm scatter pooled over every arm run so far.
  - With the scatter of the four stored h = 60 ends (sd about 5.5%), two runs against four give an interval of about ±10%. A method has to be about 10% better to pass with two runs.
  - The paired view-set ratios (P32 against its two P16 halves, Pλ against P16a and b) are reported beside it.
- **Verdicts:**
  - **helps** if the point estimate is at most 0.95 and the interval's upper end is below 1;
  - **doesn't help** if the point estimate is above 0.95;
  - **undecided** otherwise: one more run of that arm, up to 4; still undecided at 4 is reported as undecided, with the numbers.
- **Confirmation on T2:** a helping arm and P16 are scored on T2, and the arm's ratio there must be at most 0.97. This only checks the choice of test views, not scatter between runs.
- **Two arms helping:** the lower point estimate is preferred if its interval against the other arm excludes 1; otherwise the cheaper arm.
- **P64** is compared with P16; its ratio to P32 is reported.
- **"More views are used up":** if a P arm's solve-view E and its E on T are within 5% of each other but T did not improve, the limit is the band, the basis or the solver. Not applied to the changing arm, which has no single solve set.
- The last ends are compared the same way, as a check that choosing on V doesn't hide a difference.

### After stage B

- T3 with the chosen method against its P16, before it becomes the default. Moved to after stage C.

### Stage B results (ca1fb98, first eight runs)

| Run  | Chosen field                  | V (valid views) | T     | Last end on T | Time    |
| ---- | ----------------------------- | --------------- | ----- | ------------- | ------- |
| P16a | r1 (b2 16 steps, b3 7, r1 7)  | 2.314 (64)      | 2.298 | 2.298 (r2)    | 143 min |
| C1   | mean of legs 5–7              | 1.755 (62)      | 1.756 | 2.207 (leg 7) | 153 min |
| P32a | b3 (b2 11 steps, b3 11)       | 1.681 (64)      | 1.684 | 1.684 (r1)    | 164 min |
| P16b | r2 (b2 17, b3 13, r1 6, r2 3) | 1.906 (64)      | 1.972 | 1.972 (r2)    | 148 min |
| C2   | mean of legs 5–7              | 1.835 (63)      | 1.786 | 1.993 (leg 7) | 156 min |
| P32b | r2 (b2 20, b3 19, r1 5, r2 3) | 1.707 (64)      | 1.655 | 1.655 (r2)    | 276 min |
| P16c | r1 (b2 13, b3 14, r1 3)       | 2.161 (64)      | 2.130 | 2.130 (r1)    | 132 min |
| P16d | b3 (b2 12, b3 10, r1 3)       | 2.040 (63)      | 2.105 | 2.105 (r1)    | 127 min |

- **P16a repeats the old route faster.** Its first steps match `b2-long`'s exactly; it ends level with B60 on T (2.298 against 2.316) in a third of the time. r2 gained 0.06% and ended the run.
- **C1 is 0.764 of P16a on T,** with every T view valid in both. Most of it is the averaging: C1's last leg alone is 0.961 of P16a.
- C1's legs all ran their 3 steps with no rollback. Three leg ends were invalid on 1–3 V views (leg 0 was excluded); the mean was valid on all of them.
- **P32a is 0.733 of P16a on T,** against a predicted 0.88, and 0.959 of C1, with no averaging. Its r1 restart gained 0.00% (r1 and b3 score the same), so the gate ended the run. Three trials were lost: two "refinement failed while trimming" in b2, one "arc ends without a matching start" in b3.
- If more solve views alone match changing views plus averaging, averaging on fixed views is worth testing later. That needs its own plan change and pressure test.
- **P16b is 0.858 of P16a on T.** The log gap between the two P16 runs is 0.153, so one run's scatter is about 0.11 in log E. Against the geometric mean of the P16 runs (2.129), P32a is 0.79 and C1 0.82.
- P16b's r1 gained 1.35%, so r2 ran and gained 0.01%. It lost 18 trials, none causing a rollback:
  - "refinement failed while trimming": 9 on view 12 (b2) and 6 on view 8 (b3);
  - "3 arc ends without a matching start": 1 on view 0 (b3);
  - "refinement failed while resampling": 2 on view 13 (r1), a reason not seen before. It joins the outline follow-ups.
- **C2 lands within 2% of C1 on T** (1.786 against 1.756). The geometric mean of the two C runs is 1.771, 0.83 of the P16 runs'.
  - The averaging does the work again: the last legs alone have a geometric mean of 2.097, 0.985 of the P16 runs'. On V the mean (1.835) beats each leg in it (1.957, 2.383, 2.066).
  - All legs ran 3 steps with no rollback. Leg 6 left view 13 out at the start, so it solved on 15 views. One trial was lost (leg 6, view 15, "1 arc ends without a matching start").
- **P32b lands within 2% of P32a on T** (1.655 against 1.684). The geometric mean of the two P32 runs is 1.669, 0.78 of the P16 runs'.
  - Fitting the solve views harder did not carry over. P32b ends at 0.577 on its solve views, half of P32a's 1.166, yet the two score alike on V and T.
  - Its legs ran long: b2 20 steps (84.5 min) and b3 19 (82.9 min). r1 gained 0.59%, above the scaled gate of 0.25%, so r2 ran and gained 0.00%. There were no rollbacks, no views left out and one lost trial (b2, view 2, "1 arc ends without a matching start").
  - b2 logged `converged-E` at exactly 20 steps, its cap. That is not a mislabel: `solve.ts:718` names the stop test when it fires on the last step.
- **P16c scores 2.130 on T,** between P16a and P16b. It reached 0.435 on its solve views, the lowest of any run, yet only P16a is worse on V. No rollbacks, no views left out, one lost trial (b3, view 13, "refinement failed while trimming"); r1 gained 0.00%.
- **P16d scores 2.105 on T.** Its b2 end was invalid on V view 62, so V was compared over 63 views. Three trials were lost, all in b2 (views 15 and 14, "refinement failed while trimming"; view 8, "2 arc ends without a matching start").
- The study passed in 84,144 s (23.4 h). The lowest free RAM was 3.52 GB; nothing was killed and no leg rolled back. Figures: `fig/T4-p8-views-runs`, `-hemisphere-T`, `-widths` and one history per run, in `out/width-field/views-study` on the test machine.

### Stage B analysis

Two runs of each arm against four of P16, scatter pooled over all eight runs (df 5). T2 is over 127 views: one view is invalid in some field.

| Comparison                      | Ratio  | 95% interval  | Verdict      |
| ------------------------------- | ------ | ------------- | ------------ |
| C against P16, chosen, T        | 0.8342 | 0.7477–0.9307 | helps        |
| C against P16, last ends, T     | 0.9879 | 0.8671–1.1256 | doesn't help |
| C against P16, chosen, T2       | 0.8437 | 0.7692–0.9254 | confirmed    |
| P32 against P16, chosen, T      | 0.7864 | 0.7048–0.8773 | helps        |
| P32 against P16, last ends, T   | 0.7864 | 0.6902–0.8959 | helps        |
| P32 against P16, chosen, T2     | 0.7968 | 0.7264–0.8739 | confirmed    |
| P32 against C, chosen, T        | 0.9427 | 0.8308–1.0697 | not resolved |
| P16a and P16b → P32a, paired, T | 0.7888 | 0.7329–0.8376 |              |
| P16c and P16d → P32b, paired, T | 0.7817 | 0.7299–0.8281 |              |

- Run scatter is 4.9% on T for chosen fields, close to the 5.5% the plan assumed.
- The paired ratios without their two most influential views are 0.7915 and 0.7973, so no verdict depends on single views.

**What the rules say:**

- **Both C and P32 help, and both are confirmed on T2.**
- **Two arms helping:** P32 has the lower estimate, but its interval against C includes 1, so the rule picks the cheaper arm. That is C, at about 155 min per run against 164 and 276 min for P32.
- **C's gain is all averaging.** Its last leg ends alone don't help (0.988), while the mean of the last 3 does. Changing the views gives a set of fields worth averaging, not better fields.
- **P32's gain is the views.** Its chosen fields and last ends score the same, with no averaging.
- **Against the predictions:** C 0.83 against about 0.87; P32 0.79 against about 0.88. Adding views lost no fit quality per view, so P64 (predicted 0.77–0.85) may land at the low end.
- **P64 runs next,** because P32 helps. Pλ does not run, because other arms help. "Used up" does not apply, since P32 helped.

### Next

- **P64a and P64b** (`VIEWS_RUNS=P64a,P64b`), on the test machine, running since 2026-12-18 04:28Z. The 5-minute trial bottomed at 3.54 GB free; the first step came 9.5 min in.

### P64 results

| Run  | Chosen field            | V (valid views) | T     | Last end on T | Time    |
| ---- | ----------------------- | --------------- | ----- | ------------- | ------- |
| P64a | r1 (b2 11, b3 12, r1 3) | 1.570 (63)      | 1.532 | 1.532 (r1)    | 331 min |
| P64b | r1 (b2 20, b3 15, r1 3) | 1.364 (64)      | 1.434 | 1.434 (r1)    | 326 min |

- **P64a is 0.72 of the four P16 runs on T** (geometric mean 2.123) and 0.92 of the two P32 runs. The second doubling of views gains less than the first (0.79).
- Steps took 4–15 min, so the run took 5.5 h, not the 8–10 h guessed. b2's end was invalid on V view 53. No rollbacks, no views left out. Eleven trials were lost: 9 on view 38 ("refinement failed while trimming") and 2 on view 11 ("1/2 arc ends without a matching start").
- **P64b scores 1.434 on T,** the best of any run, though it ends higher on its solve views than P64a (1.245 against 0.888). Its b2 leg hit the 20-step cap at 1.825 without converging; b3 converged after 15 steps; r1 gained 0.00%. No rollbacks, no views left out, three trials lost (views 33 and 1). The lowest free RAM was 3.48 GB. P64a and P64b passed in 40,962 s (11.4 h).

### Analysis with all ten runs

Pooled scatter over all ten runs (df 6): 4.9% on T for chosen fields. C's and P32's lines against P16 are unchanged apart from slightly narrower intervals.

| Comparison                          | Ratio  | 95% interval  | Verdict      |
| ----------------------------------- | ------ | ------------- | ------------ |
| P64 against P16, chosen, T          | 0.6981 | 0.6296–0.7741 | helps        |
| P64 against P16, last ends, T       | 0.6981 | 0.6190–0.7874 | helps        |
| P64 against P16, chosen, T2         | 0.7179 | 0.6588–0.7823 | confirmed    |
| P64 against P32, chosen, T          | 0.8878 | 0.7879–1.0002 | not resolved |
| P64 against C, chosen, T            | 0.8369 | 0.7428–0.9429 | P64 better   |
| P32 against C, chosen, T            | 0.9427 | 0.8367–1.0621 | not resolved |
| All four P16 sets → P64a, paired, T | 0.7204 | 0.6648–0.7716 |              |

- P64b has no paired line: its views are a fresh set, not a union of P16 sets.
- The P64-against-P32 line is logged twice, once as "P64 against P32" and once in the comparison of helping arms. Cosmetic.
- **Against the prediction:** P64 0.70 against 0.77–0.85. Each doubling of views helps, but less each time: 0.79 from 16 to 32, 0.89 from 32 to 64.
- **The gap between solve views and other views closes as views are added.** T over solve-view E is 1.9–4.9 at 16 views, 1.4–2.9 at 32 and 1.15–1.7 at 64.

**What the rules say:**

- All three arms help on T and are confirmed on T2.
- **The two-arm rule does not settle three arms.** P64 beats C outright. P64 against P32 just fails to exclude 1 (upper end 1.0002), so the rule picks the cheaper P32. P32 against C is not resolved either, which picks the cheaper C. The pairwise choices go round in a circle: P32 over P64, C over P32, P64 over C.
- **Cost per run on T4:** P16 about 2.3 h, C about 2.6 h, P32 2.7–4.6 h, P64 5.5 h.
- **Decision (user, 2026-12-18): P64, picked on the estimates.** It is lowest on T and T2, beats C outright, and misses P32's bar by 0.0002. No more P32 or P64 runs.
- The user also asked for an averaging arm for fixed views, planned and pressure-tested before it runs: stage C.

## Stage C: averaging fixed-view runs

C's gain was all averaging: its last leg alone scored 0.99 of P16, the mean of its last three 0.83. Stage C asks whether averaging also helps fixed-view runs, starting with the eight fixed-view chosen fields stage B stored. Second version, after a pressure test (at the end of this section).

### Part 1: scoring only

- **Means** of stored chosen fields. Every chosen field is a b = 3 leg end (P16a r1, P16b r2, P16c r1, P16d b3, P32a b3, P32b r2, P64a r1, P64b r1). The band is per-sample bounds and the field is linear in the coefficients, so each mean is inside the b = 3 band. Validity on views is not convex, so a mean can still be invalid where its members are not.

  | Field | Of                    | Views covered | Same views as | Cost (runs) |
  | ----- | --------------------- | ------------- | ------------- | ----------- |
  | M16ab | P16a, P16b            | 32            | P32a          | 2 × P16     |
  | M16cd | P16c, P16d            | 32            | P32b          | 2 × P16     |
  | M16   | P16a–d                | 64            | P64a          | 4 × P16     |
  | M32   | P32a, P32b            | 64            | P64a          | 2 × P32     |
  | M64   | P64a, P64b            | 128           | none          | 2 × P64     |
  | W64a  | P64a's b2 and r1      | 64            | P64a          | 1 × P64     |
  | W64b  | P64b's b2 and r1      | 64            | P64b          | 1 × P64     |
  | I25   | P64a + ¼(P64b − P64a) | —             | —             | —           |
  | I75   | P64a + ¾(P64b − P64a) | —             | —             | —           |
  - W64a and W64b are a within-run control at no extra solve cost: b2's band lies inside b3's, so the means are in band. Leg ends come from the stored leg results, read from the store without solving.
  - I25 and I75, with M64 at ½, show whether E is convex along the segment between the two P64 fields.

- **Spread, in width space:** for each pair of members, the area-weighted RMS of w_a − w_b over the samples in px, its maximum, and the share of samples where the members sit at opposite bounds. Coefficient distance is useless here: the paint alone has coefficients from −3.5 to 12.4, and 238 of 456 coefficients barely move the width. Calibrated against the same measure for C1's and C2's last three legs, whose stored results hold their coefficients.
- **Scoring:**
  - all nine fields on T;
  - the five means also on V and T2;
  - M64 on its 128 solve views (the union of P64a's and P64b's), for the gap between T and solve-view E.

  Members' scores on T, T2 and V are already in the store (keys are digests of the coefficients and views). About 2.5 h on the test machine at 4 s per view.

- **Validity:** each field's invalid T views are listed beside every ratio. A mean invalid on more T views than its worst member plus 1 gets no verdict; ratios over the views valid in both would hide where it fails.
- **Comparisons,** each a paired ratio of means over views valid in both, with its bootstrap interval over views:
  - **Averaging ratio:** M16ab, M16cd, M32 and M64 against their members' per-view mean E. These four pairs are independent, and their scatter is the first estimate of how noisy an averaging ratio is. M16 against the per-view mean of M16ab and M16cd shows whether a second doubling of members helps.
  - **Equal-cost alternatives to M64:**
    - best of 2 on V: P64b, the member lower on V, which is 0.967 of the members' mean on T;
    - a joint solve on the union of views: M32 against P64a, the only joint line at 64 views, made from members of equal cost.
  - **Joint against averaged at equal views:** M16ab against P32a, M16cd against P32b, M16 and M32 against P64a.
  - **Within-run control:** W64a against P64a, W64b against P64b.
  - **Gain by distance:** the M64 and M32 averaging ratios over T views binned by angle to the nearest member solve view (0–5°, 5–10°, 10–15°, over 15°). A gain only near the solve views would mean averaging blends half-strength fits; a uniform gain would mean it cancels view-specific overfitting.
- **The view interval leaves out run scatter.** Stage B measured 4.9% per run. If a mean behaves like one more independent run, its log ratio to its two members' mean has sd about 4.9% × √1.5 = 6%.

### Rule for part 1

Averaging fixed-view runs goes to part 2 only if all of these hold:

- M64 passes the validity cap;
- M64 against its members is at most 0.93 on T with its interval below 1, and at most 0.95 on T2;
- M64 beats P64b on T, which is the best-of-2 pick at the same cost;
- the averaging ratios of M16ab, M16cd and M32 are all below 1;
- M32 against P64a is at most 1.05. Otherwise a joint solve on the same views does better than averaging at equal views, and a 128-view joint solve is the cheaper way to use two runs' worth of views.

Why 0.93: going from 32 to 64 views gained 0.89 for 1.5–2× the cost. A mean of two runs costs 2× and should do about as well. 0.93 is also 1.2 sd of the scatter above, so one pair alone would pass by chance about 1 time in 9; the cross-pair condition guards against that.

- **Part 2,** if the rule passes, is planned and pressure-tested then: new P64 runs on fresh views, averaged in pairs and judged at run level against single P64 runs and against a 128-view joint solve.
- **If W64a and W64b both gain at least 5%,** averaging within one run is planned as part 2 instead, at 1× cost.
- Otherwise averaging fixed-view runs is dropped and P64 stands. Every line is recorded either way.

### Predictions to falsify

- Independent runs end far apart: the width RMS between members is at least 3 times that between C's consecutive legs.
- Averaging ratios against members are 0.85–1.0.
- Joint beats averaged at equal views. For M16ab to tie P32a it would need 0.79 of its members, and M16cd 0.78, so M16ab and M16cd score 1.05–1.20 of P32a and P32b. M32 scores 1.0–1.1 of P64a.
- M64 is 0.90–0.97 of its members; the bar of 0.93 sits in the middle, so the outcome is open.
- W64a and W64b gain less than 3%.

### Part 1 code and figures

- `tests/width_field_views_average.test.ts` (`WF_STUDY=views-avg`), run with the same `WF_OUT` as stage B. It reads the stored run results and leg results and solves nothing; a missing result is an error.
- The run specs, view sets and store keys move from the stage B test to `tests/harness/views_runs.ts`, so both tests build the same keys.
- Figures:
  - mean E on T of every field, with members and means side by side;
  - width maps of P64a, P64b and M64 on one scale, and P64a − P64b;
  - E per view over the hemisphere for P64a, P64b and M64;
  - E on T along the segment from P64a to P64b (t = 0, ¼, ½, ¾, 1).

### Part 1 results (385bf11, 2026-12-18)

Passed in 12,868 s (3.6 h, about 6 s per view). The lowest free RAM was 5.11 GB.

**Verdict: averaging fixed-view runs is dropped, and P64 stands.** M64 is 0.943 of its members on T, short of the 0.93 bar. Every other condition held. Averaging within a run makes things worse.

| Field | Mean E on T | Invalid T views | Against its members (T) | T2    | V     |
| ----- | ----------- | --------------- | ----------------------- | ----- | ----- |
| M16ab | 1.940       | 1 (28)          | 0.913 [0.873, 0.950]    | 0.899 | 0.918 |
| M16cd | 1.934       | 1 (117)         | 0.911 [0.882, 0.938]    | 0.919 | 0.915 |
| M16   | 1.739       | 0               | 0.818 [0.771, 0.858]    | 0.831 | 0.837 |
| M32   | 1.528       | 0               | 0.915 [0.873, 0.950]    | 0.913 | 0.925 |
| M64   | 1.398       | 0               | 0.943 [0.910, 0.970]    | 0.933 | 0.978 |

| Comparison on T                        | Ratio  | 95% interval  |
| -------------------------------------- | ------ | ------------- |
| M16 against M16ab and M16cd's mean     | 0.8978 | 0.8587–0.9305 |
| M64 against P64b (best of 2 on V)      | 0.9748 | 0.9166–1.0372 |
| M16ab against P32a (joint, same views) | 1.1611 | 1.0997–1.2351 |
| M16cd against P32b (joint, same views) | 1.1665 | 1.1046–1.2400 |
| M16 against P64a (joint, same views)   | 1.1353 | 1.0702–1.2069 |
| M32 against P64a (joint, same views)   | 0.9975 | 0.9321–1.0615 |
| W64a against P64a (within one run)     | 1.1686 | 1.1169–1.2313 |
| W64b against P64b (within one run)     | 1.1598 | 1.1059–1.2231 |

- **Averaging helps, but views help more inside one solve.** At 32 views, averaging two 16-view runs is 0.91 of the runs, and one joint solve is about 0.79; the joint solve is 14–17% better than the mean. At 64 views, M32 ties P64a (0.998) but costs 2 × P32 (5.4–9.2 h) against 5.5 h.
- **Doubling the members gains 9–10% at 16 views per run** (0.91 for two runs, 0.90 again from two means to four), **and 6% at 64** (0.94).
- **Averaging within a run hurts** (1.16–1.17). The b2 ends are worse fields, and mixing them in makes the mean worse.
- **Along the segment from P64a to P64b**, E on T is 1.532, 1.432, 1.398, 1.391 and 1.434 at t = 0, ¼, ½, ¾ and 1. The whole segment lies below the chord, with the lowest point near t = ¾, 0.97 of P64b.
- **By angle to the nearest solve view:**
  - M64's gain is 0.96 within 5° and 0.95 at 5–10° (only 8 T views lie further out).
  - M32's gain is 0.90 within 10° and 0.94 beyond.

  The gain is fairly uniform, slightly larger near the solve views.

- **M64 on its 128 solve views** scores 1.275, against 1.398 on T (ratio 1.10). The gap between solve views and other views keeps closing as more views are used.

**Against the predictions:**

| Prediction                                            | Outcome                                                                                    |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Members end at least 3 times as far apart as C's legs | **Broke:** 1.1–1.2 times. C's legs were 1.62–1.67 px RMS apart, separate runs 1.87–2.06 px |
| Averaging ratios 0.85–1.0                             | Held for pairs (0.91–0.94); M16, a mean of four, reached 0.82                              |
| Joint beats averaged at 32 views by 5–20%             | Held: 1.16 and 1.17                                                                        |
| M32 1.0–1.1 of P64a                                   | Held at the edge: 0.998                                                                    |
| M64 0.90–0.97 of its members                          | Held: 0.943                                                                                |
| W64 gains less than 3%                                | Held: it loses 16–17%                                                                      |

- No field is at opposite band limits from another anywhere.
- The figures are `fig/T4-p8-avg-fields`, `-widths`, `-difference`, `-hemisphere-T` and `-segment`, in `out/width-field/views-study` on the test machine.

### After stage C

- T3 with P64 against its P16, before it becomes the default: stage D, in `docs/plans/width-field-views-t3.md`. Finished undecided: 0.922 [0.765, 1.113], so P64 is not the default.

### Pressure test of stage C (2026-12-18)

A fresh subagent got the plan and the code. It ran one probe: the T4 scene and basis, the paint and 3 T views; no solves.

| Claim in the first version                       | Verdict   | Evidence                                                                                                               |
| ------------------------------------------------ | --------- | ---------------------------------------------------------------------------------------------------------------------- |
| Every mean is inside the b = 3 band              | Survived  | The field is linear in c and the band is per-sample bounds (`solve.ts:367–371`), a convex set                          |
| The means are valid on most views                | At risk   | Validity comes from outline extraction, not a convex constraint; the plan had no cap on invalid views                  |
| Members' scores are already stored               | Survived  | Score keys digest the coefficients and views; JSON round-trips doubles exactly; `analyse` scored all eight on T and T2 |
| Spread as RMS coefficient distance               | **Broke** | 238 of 456 coefficients have sample-space weight below 1e-8 of the largest; the paint's coefficients span −3.5 to 12.4 |
| The predictions agree with each other            | **Broke** | M16ab within 5% of P32a needs 0.75–0.83 of its members, outside the predicted 0.85–0.95                                |
| 0.93 separates a real effect from scatter        | At risk   | sd about 6% for one pair, so 0.93 is 1.2 sd; at the predicted midpoint the rule is a coin flip                         |
| The comparisons answer "is it worth 2× the cost" | At risk   | Best of 2 on V (P64b, 0.967) and the joint solve were left out of the rule                                             |
| T2 adds protection                               | At risk   | Same fields on different views; it guards only the choice of test views                                                |
| Runtime 1–1.5 h                                  | Survived  | 4 s per view measured; the additions bring it to about 2.5 h                                                           |
| Code and figures listed                          | Missing   | None were given for stage C                                                                                            |

**How the plan changed:**

- Spread is measured in width space and calibrated against C's legs.
- The predictions were made consistent: joint beats averaged at 32 views.
- A validity cap was added.
- The rule now needs every independent pair to point the same way, M64 to beat the best-of-2 pick, and joint at equal views not to win by more than 5%. The 0.93 bar is justified by cost.
- Added at little cost: V and T2 for all five means; M64 on its solve views; the within-run control; the interpolants; the gain by angle; M16 against M16ab and M16cd.
- Code and figures are listed. "Ten fields" became eight; the Setup line on T2 was updated.

## Figures

- E on the solve views and on T against step, for R60-1, Y60-1 and each arm;
- E against distance from the solve views;
- per-view E over the hemisphere (a disc plot), solve views marked;
- width maps of every arm on one scale;
- outlines for the T views with the largest gain and loss.

## Code changes

- Stage A: `tests/width_field_views_score.test.ts` (`WF_STUDY=views-score`).
- Stage B: `tests/width_field_views_study.test.ts` (`WF_STUDY=views`), resumable run by run.
- Stage C, part 1: `tests/width_field_views_average.test.ts` (`WF_STUDY=views-avg`), reading stage B's store. Run specs and keys are in `tests/harness/views_runs.ts`.
- Stage D: the stage B test with `VIEWS_SCENE=T3` (`docs/plans/width-field-views-t3.md`); `tests/views_runs_keys.test.ts` pins T4's keys.
- `SolveSettings` gains optional `tolE`, `lambda` and `checkEvery`, defaulting to today's 1e-6, `LAMBDA` and 5, so stored keys are unchanged.
- `bandSolve`'s `.from` digest covers only the start. Stage B's keys name the arm, run and leg, and include a digest of the view directions and of `tolE`, λ, the step cap and `checkEvery`, so a changed setting can't resume an old checkpoint.
- `tests/harness/views.ts` gains the run-level statistic (t interval on log mean E over runs, pooled scatter).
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

## Pressure test of the final stage B (2026-12-16)

A third fresh subagent got the plan and the code. It measured view-set geometry, simulated the rules, and ran no solves.

| Claim                                                       | Verdict                 | Evidence                                                                                                                                 |
| ----------------------------------------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| The stop test works as described (`solve.ts:716`)           | Survived                | Refused trials neither count nor reset; a failed grid check at the stop rolls back, halves the step limit and goes on                    |
| Replays on b2-long and b3-cont show what `tolE` does        | At risk                 | Both were solved before the outline fixes, when b3-cont's crawl had μ 4.3e5. Replaced by the replay on later runs                        |
| One `tolE` treats every arm alike                           | At risk                 | E is a mean over n views, so one view's gain shows as 1/n. P64 would stop 4 times sooner in effect                                       |
| 3-step legs behave like restarts                            | **Broke** in part       | With `checkEvery` 5, a failed check at a leg's end returns its start, with a history of 3 falling steps                                  |
| Changing-view runs leave no views out                       | At risk                 | Views invalid at a leg's start are dropped; about 63% of runs drop one; over 4 of 16 ends the leg with an empty history                  |
| C1 and C2 use different views                               | **Broke** as written    | `100 + k` in both runs gives the same deterministic run twice                                                                            |
| Choosing on V costs at most 1.3%                            | **Broke**, minor        | 2.7% on path 3, where the best field was the start                                                                                       |
| Choosing on V and judging on T is sound                     | Survived, small leak    | 32 of T's views are within 5° of a V view, so choosing on V partly fits T's directions; more candidates favour the changing arm slightly |
| The route is 12% better on V                                | At risk                 | From pre-fix runs                                                                                                                        |
| 0.95 with two runs, a third if narrow                       | At risk                 | Simulated at 6% scatter: a null arm passes 10%, one of two null arms 18%; a 10% gain passes 79%                                          |
| A 20% spread among P16 runs shows two runs can't resolve 5% | **Broke**               | Two runs resolve 5% only below about 3% scatter (a range of about 6%). At 6% scatter the trigger fires 14% of the time                   |
| The rules always reach a verdict                            | **Broke**               | Undefined: after a third run, T2 disagreeing, two arms passing, P64's baseline, the "used up" rule for the changing arm                  |
| Run times                                                   | At risk, low            | Steps that end a leg take 4–6 min, and a restart that gains nothing 15–18 min                                                            |
| Store keys don't collide                                    | Survived, with a caveat | `.from` covers only the start, so a changed view set under an old key would resume the wrong run                                         |
| The listed code changes suffice                             | **Broke**, minor        | Also `checkEvery`, a fresh leg-end E (after a rollback `history.at(-1)` is discarded), and a run-level statistic                         |
| More views help only if they lift the floor                 | At risk                 | B60's ratio to the paint by distance, applied to each set, predicts gains from closeness alone (see "Predictions to falsify")            |

**How the plan changed:**

- `tolE` is now chosen from a replay on runs solved after the fixes, and it and the restart gate are scaled by 16/n.
- The changing arm uses `checkEvery` 1, distinct seeds per run, and says how dropped views and empty legs are handled.
- Candidates are compared on V views valid for all of them; the start is not a candidate; leg-end E is scored afresh.
- The rules use a t interval on run means with pooled scatter, define every outcome, and drop the 20% trigger.
- P32 and P64 are unions of P16 sets, so they pair with P16; Pλ already does.
- Keys include digests of the views and settings. Times and predictions were added; the route's 12% is marked as pre-fix.
