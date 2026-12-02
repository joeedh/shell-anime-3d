# Plan: a screen-resolution outline metric, a width band, and a solver that respects bounds

Follows the coupling plan's pressure test (`docs/plans/width-field-coupling.md`), which found the coupling question can't be answered with the current E. Revised 2026-12-02 after its own pressure test (at the end); the revision is not yet pressure-tested.

## Why

- **TV(κ′) is unbounded near a swallowtail's birth.** On T4 at a constant 6 px, held-out view 5 of the acceptance study has TV ≈ 28,000, converged under refinement; typical views have 0.03–27. Sweeping w across the birth, it peaks at 1.6e13 (w = 5.9725). The feature is a swallowtail about 1e-3 px across, invisible when rendered.
- That one property explains most of the coupling pressure test:
  - per-view held-out noise of about 5% between nearby fields: whether a view lands near such an event is luck;
  - one held-out view (TV ≈ 540) carrying 85% of summed E;
  - overfitting: 16 solve views, and the solve spends its steps removing spikes that are sharp in view direction as well.
- **E jumps when topology changes.** A near-cusp carries huge TV; once it becomes a swallowtail, the trimmed corner carries none. The solve counts these changes and drops views after 3.
- **The paint is not a constraint.** At λ₀ the data term is under 0.03% of E; widths roam over 1–10 px around a 6 px paint, held only by wMin = 1.
- **The solver can't hold a bound.** `activeSetStep` pins every sample a step would push below wMin to wMin + 0.01 as an equality. In the h = 30 trials that is 25–44% of samples; no step, including δ = 0, satisfies the pins, and every trial's own model predicts E rising. h = 60 does the same. Any band would hit it.

## Order of work

Each step is tested before the next starts.

1. The inequality active set (§4). Then rerun the h = 30 descent test.
2. The model's rejected states near a swallowtail's birth (§5).
3. The blurred metric with the corner policy (§1–2).
4. The band sweep (§3).
5. Then the coupling plan again, revised against this one.

## 1. The metric: TV of κ′ of the outline blurred at σ

- **Outlines as loops.** The arcs of a view are chained through their corners (`matchCorners` already pairs them) into closed loops. Along a loop the normal angle θ(s) is continuous on arcs and jumps by the turning angle α at each corner.
- **Blur.** κ is treated as a measure: dθ/ds on the arcs plus α·δ at each corner. κ′_σ = g′_σ ∗ κ, around the closed loop.
- **σ = 0.5 px** by default (about the antialiasing scale). Results are also reported at 0.25 and 1 px.
- **The grid.** TV(κ′_σ) on a uniform grid at σ/16 (the pressure test: σ/8 has 0.14–0.27% phase noise, σ/16 0.03–0.08%). Alternatively the corner terms analytically, if the grid cost is too high.
- **What it does to features:**
  - Features much wider than σ: unchanged to O(σ²/ℓ²) for a feature of width ℓ (0.3% on an ellipse at σ = 0.5).
  - A near-cusp of radius r ≪ σ that turns by Δθ costs about 0.97 Δθ/σ², however small r is. TV is bounded.
  - **Near-cusps of radius comparable to σ are changed**, by about 3× at σ = 0.5 (T4 view 0, r ≈ 1.8 px). That is intended: they are below the scale the outline is drawn at.

### The corner policy

Corners come in two kinds, and the pressure test showed they need opposite treatment.

- **Occlusion corners**, where one part's outline passes behind another's. They are born at a finite angle (at a contact, near ±π) and persist over wide ranges of w (1.5–8 px on T3). Pricing them:
  - makes E jump at every contact (two spheres: 24 → 0 across 0.002 px);
  - makes up about 90% of E on T3 and T4;
  - pushes widths up 20–100× harder than the smooth term;
  - rewards two corners about σ apart that cancel each other's lobes.
- **Swallowtail corners**, where one generator curve crosses itself after a pair of cusps. They are born at zero angle, and the angle grows like √(w − w₀) (ear view 5: α² linear in w, w₀ ≈ 5.972). If they are not priced, the near-cusp's curvature leaves the smooth term as fast as the angle grows: the smooth-only E drops 2.51 → 2.19 over 0.01 px of w. E is continuous but its slope is unbounded, and the solve steers by the slope. Priced at full weight, E is smooth through the birth (3.97 → 4.04 over 0.1 px).

**The policy:** a corner enters κ as β·α·δ instead of α·δ, with β depending on the corner's kind through a continuous weight.

- **ℓ**, a corner's hidden length: the length, on screen, of the trimmed stretch of candidate curve between the two pieces the corner joins, when both pieces lie on the same generator loop and that stretch is the only hidden stretch between them; ∞ otherwise.
- β(ℓ) = 1 for ℓ ≤ ℓ₀, falling smoothly to 0 at ℓ₁ (a cubic step). A swallowtail is born with ℓ = 0 and α = 0, so its cost starts at 0 and grows continuously, without the √ slope. An occlusion corner has ℓ = ∞ (two loops, or a long hidden stretch) and costs nothing, so contacts don't jump.
- **ℓ₀ and ℓ₁ are chosen from data:** the distribution of ℓ over every corner of T3 and T4 (held-out views, w = 2, 4, 6, 8). The plan assumes the two kinds separate cleanly; if they don't, the policy is β = 0 everywhere and births are handled by the line search alone.
- Scaling the δ, rather than adding β × a separate corner TV, keeps the corner's lobes combined with the smooth κ′ around it: a swallowtail's corner and its neighbouring curvature are one feature.
- Corner counts, angles, kinds and ℓ are reported per view whatever β is.
- Where an occlusion corner's lobes overlap a priced feature, its own κ′ contribution is simply absent; nothing is subtracted.

## 2. The linearization

- κ′_σ at grid point s_j: the smooth part Σ_i k_i [g_σ(s_j − a_i) − g_σ(s_j − b_i)] over sample segments, plus β_c α_c g′_σ(s_j − s_c) per corner.
- Under a field change: δθ_i = −ε′_i at material points (as now); δs_i from the chord lengths (as now); each corner's position s_c and angle α_c move with the corner rows (`cornerRows`, as now); β_c moves through ℓ_c (its derivative from the two cut points' motion).
- IRLS rows on |Δκ′_σ| over the grid, as now, so `ViewRows` and the solve are unchanged.
- **Test:** rows against central differences on T1–T4, 3 views each, including ear view 5, one view per scene with an occlusion corner, and a swallowtail with ℓ between ℓ₀ and ℓ₁; per-view TV slope within 2%.

## 3. The width band

- Each data sample s gets bounds wLo_s = max(wMin, paint_s − b) and wHi_s = paint_s + b, held by the active set of §4.
- The ridge and λ stay as now. λ can then be small: the band, not λ, keeps the field near the paint.
- **Choosing b** (this plan's study):
  - Solve T3 and T4 with b ∈ {0.5, 1, 2, 3, 4} px and unbounded (wMin = 1 only), at σ = 0.5, from `A.fit(paint)`.
  - Report each band's share of the unbounded E reduction, split into the smooth term and the priced corners, and the fraction of samples at each bound.
  - Pick the smallest b reaching 80% of the unbounded reduction on both shapes. **If there is no knee** (the pressure test found reduction convex in b on a view where shrinking w removes a corner), report the curve and choose by eye from the figures, saying so.
  - Run two paints, 4 and 8 px. At paint 4, wLo clips at wMin for b ≥ 3: those bands are reported as one-sided. If the knee scales with the paint, the band is relative (b = r·paint); otherwise absolute.
  - Figures: widths on the surface and two views' outlines per band, for review.

## 4. The active set

Replaces `activeSetStep`'s equality pins with a proper inequality active set on the data samples' bounds (wLo_s ≤ w_s ≤ wHi_s; until §3 lands, wLo = wMin and wHi = ∞).

- **The working set** holds only samples at a bound (within 1e-9 px). The step solves the LM system with those samples' widths fixed (δw_s = 0), by the same penalty rows as now but with target 0.
- **Ratio test:** along the step, t is cut at the first sample not in the working set to reach its bound, and that sample joins the set. The line search runs within [0, t].
- **Release:** after each solve, a sample in the set whose multiplier has the wrong sign (the model would move it back inside) leaves the set.
- The start point must be feasible; `A.fit(paint)` is clipped to the band first (and checked).
- The Marquardt damping stays as diag(M); the pressure test showed the floor was not the cause of the stall. A floor is added only if §4's test still fails.
- **Test:** from the pressure test's T3 trunk end (h = 60, 8 steps), refined to h = 30: the first accepted step lowers E at h = 30 at least as much as at h = 60. The step 3 short solves still pass.
- solve.ts is about 30 KB; the active set goes into `src/widthfield/solve/active_set.ts`.

## 5. Model validity near a swallowtail's birth

The outline model rejects states next to the birth (ear view 5, constant w):

- **w 5.975–5.985: 248–412 resampled points hidden.** The swallowtail exists but its corners have not been found: the kept arc runs through the hidden part.
- **w 6.005–6.04 and 6.05: one arc end without a matching start.** `closeCorners` does not re-cut the end: the cut is not within 1e-6 of the cover generator, or the partner corner is not the nearest start.

Each gets a diagnosis entry in `docs/debugging.md` and a fix. **Test:** the 41-width sweep of `birth-T4-view5` (w 5.95–6.05) is valid at every width, and the same sweep on two more views with a birth (found by scanning held-out views over w = 2–8).

## Validation

1. **Corner and near-cusp properties** (unit tests on analytic curves): a circle has TV 0; corners α_k ≫ σ apart at β = 1 give Σ 0.97 α_k/σ² to 1%; an ellipse with feature size ≫ σ is within 1% of unblurred.
2. **Births:** the §5 sweeps, with E and its slope dE/dw (central differences) continuous: the largest slope change between neighbouring widths no more than 3× the median.
3. **Contacts:** two spheres touching (x₀ = 64–68 at 0.125 px, plus 65.99 and 66.01), and T3 at w where the fingers' outlines touch: E changes by less than 1% across the contact.
4. **Equivalence:** the support model's curve, blurred the same way, against the general model on the convex radial shapes (24 views); per-view TV within 0.1%.
5. **The Jacobian** as in §2.
6. **Smoothness in view direction:** on T3 and T4 at w = 6, E over a great circle of 64 views; the largest ratio between neighbouring views, blurred against unblurred. The φ = 48–51° T3 case (corner cancellation) is reported explicitly.
7. **Short solves** on T3 and T4 with the band at b = 2: E falls at least 5% in 20 steps, no more than 10% of views dropped.
8. **Held-out noise:** the per-view log ratio SD between fields 1 and 3 steps apart (unblurred: 0.8% and 5.0%).

## Cost

- The blur: grid points at σ/16 (32 per px) × segments within 7σ. Measured on T3/T4 views before the Jacobian work.
- The Jacobian: each grid row couples the samples within 7σ, each with 125 basis ids. The pressure test estimates 0.4–0.7 s per view at σ/8 against the 0.3 s limit. If it exceeds 0.3 s, rows are taken on a coarser grid (σ/4) with the analytic corner terms, and the grid only for E.

## Code changes

- `src/widthfield/solve/active_set.ts`: the inequality active set; `src/widthfield/solve.ts` uses it.
- `src/widthfield/general/arcs.ts`, `model.ts`: the §5 fixes; corners carry their kind and ℓ.
- `src/widthfield/general/blur.ts`: loops from arcs and corners, β(ℓ), the blurred κ′ and TV.
- `src/widthfield/general/jacobian.ts`: rows for the blurred κ′.
- `src/widthfield/general/solve_model.ts`: σ option; the view's TV becomes the blurred TV.
- The support model gets the same blur for the equivalence test.
- Tests: `tests/width_field_active_set.test.ts`, `tests/width_field_blur.test.ts` (validation 1–6), band study `tests/width_field_band_study.test.ts` (`WF_STUDY=band`), solve tests updated.

## Claims the revised plan depends on

1. The inequality active set lets the h = 30 solve descend from the refined trunk end without a damping floor.
2. The §5 failures have local fixes, and after them the model is valid through every birth found.
3. Corner kinds separate by ℓ: swallowtail corners have ℓ below some ℓ₀ and occlusion corners above some ℓ₁ > ℓ₀, on T3 and T4 at w = 2–8.
4. With swallowtail corners priced by β(ℓ) and occlusion corners not, E and dE/dw are continuous through births and E through contacts.
5. Occlusion corners left unpriced don't leave the solve a way to lower E that makes the outline worse (for example by hiding curvature in an unpriced corner's neighbourhood).
6. The linearization, including β's dependence on ℓ, is within 2%.
7. The σ/16 grid computes TV to 1e-3 relative.
8. The band sweep gives a usable b, by knee or by eye.
9. The Jacobian cost stays within 0.3 s per view, or the coarser-row fallback holds the 2% linearization test.

## How the plan changed after the pressure test

- **Corners:** no longer all blurred into E. Occlusion corners are unpriced; swallowtail corners are priced through β(ℓ). The figures in `out/width-field/metric/` (2026-12-02: `corners-T3-view14`, `corners-T3-view18`, `corners-T4-view5`, `contact-spheres`, `birth-T4-view5`) show why: with every corner priced, E jumps at a contact and is 99% corners on T3 view 18; with none priced, E's slope is unbounded at a birth.
- **The stall:** the damping floor (old §4) is dropped; an inequality active set replaces the equality pins, and it comes first.
- **Model validity** near births is a step of its own (§5), before the metric.
- **The grid** is σ/16, not σ/8.
- **The band sweep** reports per term, allows for no knee, and treats clipped bands as one-sided.
- **Near-cusps** of radius about σ are expected to change; claim 2 of the first draft is withdrawn.

## Pressure test (2026-12-01)

A fresh subagent got the first draft and the code; claim numbers refer to that draft. Its prototype and experiments are in the session scratchpad (`pt-metric/`). The prototype treats κ as a measure (piecewise constant on segments, plus α·δ at each corner) and evaluates g′_σ ∗ κ exactly on a σ/8 grid. All at constant w = 6 unless stated.

| #   | Claim                                     | Verdict                           | Evidence                                                                                                                                                                                                                                                                                                                                                                                             |
| --- | ----------------------------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1a  | Blurred TV is bounded                     | Survived                          | T4 view 5: 28,103 unblurred; 14.0 / 4.00 / 1.16 at σ = 0.25 / 0.5 / 1. T3 held-out views 0 and 5: 203 and 315 → 4.4 and 4.2. The bound is 0.97/σ² × the total absolute turn.                                                                                                                                                                                                                         |
| 1b  | Continuous through a swallowtail birth    | Survived where the model is valid | View 5, w = 6 + t: neighbouring changes under 0.5% (unblurred 1e5–5e7). But 12 of 21 family points are invalid: hidden resampled points at w 5.975–5.985, an unmatched arc end at 6.005–6.04 and 6.05.                                                                                                                                                                                               |
| 1c  | Continuous through other topology events  | **Broke**                         | Two spheres touching at x₀ = 66: blurred TV 24.19 at 65.999 (two corners of −3.13), 0.000 at 66.001.                                                                                                                                                                                                                                                                                                 |
| 1d  | Smooth in view direction                  | **Broke**                         | T3, φ = 48°, 49.5°, 51°: 10.71, 6.59, 11.62. Two corners about σ apart cancel each other's g′ lobes; the metric rewards that.                                                                                                                                                                                                                                                                        |
| 2   | Corner constant 0.97α/σ²                  | Survived                          | A square: equal to 4 digits at σ = 0.25, 0.5, 1.                                                                                                                                                                                                                                                                                                                                                     |
| 3   | σ = 0.5 leaves 1–10 px features unchanged | **Broke for near-cusps**          | T4 view 0 (near-cusp radius about 1.8 px): 5.02 unblurred, 2.95 / 1.67 / 0.77. Large features: 0.08% / 0.3% / 1.1% on an ellipse.                                                                                                                                                                                                                                                                    |
| 4   | Corners don't dominate E                  | **Broke**                         | Corner-only TV is 88% of summed E on T4 (20 views) and 90% on T3 (24 views). T4 view 6: 0.005 → 5.03, all corner.                                                                                                                                                                                                                                                                                    |
| 5   | The corner term doesn't distort the solve | **Broke**                         | Occlusion corners persist from w = 1.5 to 8; their dE/dw (−0.065 to −0.17 per px) is 20–100× the unblurred, pushing widths up. Swallowtail corners push the other way (view 1: 8.34 → 3.28 from w = 6 to 2).                                                                                                                                                                                         |
| 6   | Blurring removes the per-view noise       | At risk                           | Corner offsets dilute it: T4 view 6, 1 px of width changes E_blur by 2%, unblurred TV by 11%.                                                                                                                                                                                                                                                                                                        |
| 7   | Loops close on every valid view           | Survived                          | 44 T3/T4 views and two spheres.                                                                                                                                                                                                                                                                                                                                                                      |
| 8   | σ/8 quadrature accurate to 1e-3           | **Broke**                         | Phase spread 0.14–0.27% (0.01–0.02 absolute); σ/16 gives 0.03–0.08%.                                                                                                                                                                                                                                                                                                                                 |
| 9   | The band holds between samples            | Survived (wMin)                   | 4× denser points: the minimum matches the samples' to 0.001 px.                                                                                                                                                                                                                                                                                                                                      |
| 10  | The h = 30 stall is damping               | **Broke**                         | The solver's exact LM trial: `activeSetStep` pins every newly violating sample to wMin + 0.01 as an equality, 25–44% of 430k samples. δ = 0 is infeasible under the pins, and every trial's own model predicts E rising (1.04 → 1.5–11). A damping floor shrinks steps (thousands of px → 34–338) but they still ascend; h = 60 behaves the same. (exp5 used `dampedStep`, which has no active set.) |
| 11  | The band sweep has a knee                 | At risk                           | Uniform-w proxy: view 1's reduction is convex in b (corner removal at w ≲ 4.5); view 0's concave. At paint 4, wLo clips at wMin for b ≥ 3.                                                                                                                                                                                                                                                           |
| 12  | Linearization within 2%                   | Untested, at risk                 | Grid phase and corner cancellation are invisible to rows.                                                                                                                                                                                                                                                                                                                                            |
| 13  | Jacobian ≤ 0.3 s per view                 | At risk                           | Already 0.195–0.323 s; a σ/8 grid doubles the rows and couples ≥ 32 samples each. Estimate 0.4–0.7 s.                                                                                                                                                                                                                                                                                                |
| 14  | Short solves fall ≥ 5%                    | At risk                           | With corners in E, the width reaches only about 10% of it.                                                                                                                                                                                                                                                                                                                                           |
| 15  | Equivalence 0.1%                          | Untested, low risk                | No corners on convex shapes; phase noise could exceed 0.1%.                                                                                                                                                                                                                                                                                                                                          |

**What this means:**

- **Blurring the smooth part works; blurring corners doesn't.** Corners make up about 90% of blurred E, jump at contact events, cancel when σ apart, and push widths in directions unrelated to outline smoothness.
- **The solver stall is the active set, not damping.** `activeSetStep` treats bounds as equalities at the bound rather than inequalities. Any band would hit the same problem.
- **The model is still invalid in states near a swallowtail birth.** The blur can't help the line search cross an event the model rejects.

Revised 2026-12-02: see "How the plan changed after the pressure test".
