# Plan: does the ambient spacing follow shape detail?

Follows the spacing rung (`docs/plans/width-field-spacing.md`, "Decision").

## Where we are

- M3's reference discrete solve is the ambient spline at h ≈ 1.25ρ (h = 125 px at ρ = 100).
- That rule was found on smooth convex radial shapes only:
  - three L = 2 shapes at ε = 0.2, and one L = 3 shape at ε = 0.1;
  - all with radius 100 px and one length scale.
- On those shapes the h curve is flat over 60–125 px to within about 1%. At h = 125 the support (5h = 625 px) spans the whole shape, and the field is close to one global smooth function (effective rank 60).
- **Two things could break the rule on real characters:**
  - **Finer detail.** To cancel geometric curvature variation, the field needs content at the geometry's frequency. A rank-60 space may not hold it. The L = 3 shape already moved the width further from the paint (data 2.4–3.6 px², against 0.4–0.7 on L = 2), and there h = 60 beat h = 125 on held-out E by 0.5% ± 0.10%.
  - **Several length scales.** "1.25ρ" needs one radius. An elongated or flattened shape has a global size and a much smaller local radius of curvature (tips, rims).
- **What this rung cannot test:** non-radial shapes, close sheets (limbs, fingers) and meshes. The outline brute force, the validity filter and the shapes all assume star-shaped surfaces. That is the next rung.

## The question

Does h = 1.25 × (mean radius) stay within 0.5% of the best h, on held-out E, when the shape has finer detail or more than one length scale? If not, which length should h follow?

- **Mean radius** generalizes ρ: the mean of R(x̂) over the sphere. For the existing SH shapes it is ρ, because g has no degree-0 term.
- By the spacing rung's equivariance check, every shape here is scaled to a mean radius of 100 px. λ stays at λ₀ = 4.6e-5.

## Shapes

All are convex star-shaped graphs, so the existing machinery applies. Convexity is checked with `minScaledCurvature` before solving.

- **D1, a frequency ladder.** Pure-band shapes, R = 100(1 + ε g_l) with g_l a random combination of degree-l harmonics only. Degrees 1..l−1 are zeroed, so the geometry has one frequency.
  - l ∈ {4, 6}, seeds 1 and 2: 4 shapes.
  - ε per shape is 0.8 × its convexity bound, found by bisection on `minScaledCurvature` to 1% relative.
  - The relative variation of surface curvature is then about the same on every rung of the ladder (about 0.4, like L = 2 at ε = 0.2), and only the frequency changes. The earlier L = 2 and L = 3 shapes (spacing rung, S2) are the bottom of the ladder.
- **D2, two length scales.** Ellipsoids with small bumps, R(x̂) = s(1 + ε g(x̂)) / √(Σᵢ x̂ᵢ²/aᵢ²), with s chosen so the mean radius is 100 px:
  - **prolate:** axes a ∝ (2, 1, 1), with L = 3 bumps at ε = 0.03 (seed 1). Global size about 100 px, tip radius of curvature about a third of that.
  - **oblate:** axes a ∝ (1.6, 1.6, 0.8), same bumps. Its rim has a small radius of curvature, and its two faces are about 1.3 mean radii apart, closer than 5h at h = 125. This is a mild case of sheet coupling.
  - The bumps break the ellipsoid's symmetries, so the views are not all alike.
  - Aspect is capped at 2. The outline search's angular span (0.8 rad) covers a gap between screen angle and normal angle of up to atan((k − 1/k)/2), which is 0.64 rad at aspect k = 2.
- **Paint:** 6 px only. Both paints gave the same conclusions on every spacing-rung shape, and dropping M0 halves the cost.

## Fields per shape

- spectral L = 8 (81 functions) and spectral L = 12 (169), the second because L = 8 may lack the degree that l = 6 detail needs;
- ambient h ∈ {45, 60, 125};
- ambient h = 33, only on a shape where h = 45 beats h = 60 on held-out E by more than 0.5% (the curve is still falling at the small end).

Solve settings are the spacing rung's: 32 solve views, `tolE` 1e-6, a 100-step cap, ridge 1e-8, damping 1e-10, `minN` from the mean radius.

## Scoring

- **Held-out E** per view = TV_v + λ·data, with data the field's mean squared deviation from the paint over the 4000 data directions (`sphereDirections(2000)`). Held-out views are `rotatedViews(24, 7)` at N = 4096, as before.
- **Built into the harness:** a `heldOutE` helper in `tests/harness/study.ts` computes data from the field itself and returns per-view E next to per-view TV. The rules no longer depend on the scratch re-scoring script.
- **Comparisons** are paired per-view ratios ± SE. Held-out TV is reported next to E.
- **The generalization gap** (held-out against 16 solve views) is reported for every field, as an overfitting check on the small-h fields.

## Decision rule

Let h_g = 125 (1.25 × mean radius) and h* the field with the lowest mean paired held-out E on a shape.

- **The global rule holds** if, on every D1 and D2 shape, h_g's paired held-out E against h* is ≤ +0.5%. M3 then keeps h = 1.25 × mean radius.
- **Otherwise it fails**, and the report says on which shapes and by how much. It also says which length scale explains h* across the shapes where it fails:
  - the band wavelength 2π · 100 / l (D1);
  - the smallest radius of curvature (D2);
  - the face separation (oblate).
  - This rung does not pick a fix. The options are a smaller uniform h, which the overfitting check must allow, or a spacing that varies over the surface, which a uniform grid cannot do. The next plan chooses.
- **The reference holds** if, on every shape, the ambient spline at h* has a paired held-out E against the better spectral field (L = 8 or 12) of ≤ +0.5%.
  - Otherwise the ambient spline's advantage does not survive detail, and the comparison with surface-intrinsic bases is reopened.
- **Overfitting flag:** if h* is the smallest h tried on a shape and its gap exceeds spectral L = 12's by more than 2 points, 32 solve views may be what limits h. The report says so; this rung does not add views.

## Cost

- Per D1 shape (estimates from the spacing and tied rungs): spectral L8 about 2 min, L12 about 10 min, h125 about 5 min, h60 about 17 min, h45 about 30 min, and about 40 min of comparisons. About 1.75 h per shape, so about 7 h for D1.
- D2: an elongated shape has a larger bounding box, so more active coefficients at small h. About 2 h per shape, so about 4 h.
- h = 33, if triggered: about 1 h more per shape.
- Total about 11–13 h. The order is l = 6, then D2, then l = 4, so a partial run still answers the sharpest question.
- Logging and checkpoints under `WF_OUT` as before; keys name the shape. Trial run of 5 min first.

## Code changes

- `src/widthfield/shapes.ts`:
  - `bandShapeCoeffs(l, seed)`: random coefficients of degree l only;
  - `ellipsoidSH(axes, eps, coeffs, meanRadius)`: the bumped ellipsoid, scaled to the mean radius;
  - `convexityBound(make, lo, hi)`: bisection on `minScaledCurvature`.
- `tests/harness/study.ts`: `heldOutE`.
- `tests/width_field_detail_study.test.ts`: the study, run with `WF_STUDY=detail`.
- Unit tests for the new shapes: mean radius, convexity at the chosen ε, and a pure band (the shape's SH projection has no energy outside degree l).

## Claims the plan depends on

1. Pure-band shapes at 0.8 of the convexity bound pass the validity filter on all views, for every field.
2. The outline search (span 0.8, `betaMax` 1.3, grid 25 × 41) finds the true maximizer on aspect-2 ellipsoids and on l = 6 bumps, so validity failures and TV are not artefacts of a missed maximum.
3. The ambient basis covers the ellipsoids: no evaluation falls outside the active set, and fits are well conditioned at h = 45 on the larger bounding boxes.
4. Spectral L = 12 solves converge within the step cap, and the spectral basis code supports L = 12.
5. The cost estimates hold, in particular h = 45 on the ellipsoids.
6. Matched curvature amplitude: at 0.8 of each shape's convexity bound, the l = 4 and l = 6 shapes have about the same relative curvature variation as L = 2 at ε = 0.2.
7. 24 held-out views resolve 0.5% differences between h values on one shape (paired SEs on the spacing rung were 0.1–0.6%).
8. The held-out E computed by `heldOutE` matches the scratch re-scoring on the spacing rung's checkpoints (which used the data term from each solve's last check).

## Pressure test

A fresh subagent got the plan and the code. Its scripts are in the session scratchpad (`pt-detail/`). Its timings ran under contention; the per-step numbers below are its uncontended estimates.

| #   | Claim                                                    | Verdict                                    | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --- | -------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| U1  | D1 tests "finer detail"                                  | **Broke**                                  | On any star-shaped surface, w = c − R(x̂) makes every outline exactly a circle of radius c, because H(n) = c + max R(x̂)(x̂·n − 1) = c. On the l = 6 shapes the bumps are ±2 px, so w = 6 − (R − 100) stays above `wMin`: TV 1.35e-9, data 1.27 px². E is then about 95% λ·data, and the ranking measures only whether a basis can hold g₆ (fit error: h125 5.3%, h60 0.1%, spectral 0). On l = 4 the cancelling field would need widths of 0.26 and −0.83 px, below `wMin`. |
| 1   | Shapes at 0.8 of the bound pass validity for every field | Survived for the paint, broke in the solve | Constant 6 px passes every view on all six shapes. On both ellipsoids h125 rolls back twice in 8 steps (`spectrum` at the fixed N = 256) and ends at its start.                                                                                                                                                                                                                                                                                                           |
| U2  | N fixed at the start is enough                           | **Broke on D2**                            | The outline sharpens as the field moves, so the spectrum check fails at N = 256.                                                                                                                                                                                                                                                                                                                                                                                          |
| U3  | `wMin` is inactive                                       | **Broke**                                  | Width reaches 1.00 on l4 h125 and on prolate h60 within 10 steps; the line-search step falls to 5e-4.                                                                                                                                                                                                                                                                                                                                                                     |
| 2   | The outline search finds the maximizer                   | Survived, thin margin                      | 0 misses in 1280 against a dense grid with span 1.45. On the ellipsoids \|ψ − φ\| reaches 0.66–0.70 of the 0.8 span.                                                                                                                                                                                                                                                                                                                                                      |
| 3   | Ambient coverage and conditioning on the ellipsoids      | Survived; premise wrong                    | No misses in 40k points; fits work at ridge 1e-13 and 1e-15. P at h = 45 is 760 and 936, close to the l6 sphere's 874, not larger.                                                                                                                                                                                                                                                                                                                                        |
| 4   | Spectral L = 12 works                                    | Survived; convergence uncertain            | L12 fits degree 12 exactly. With the code defaults (cap 60, `tolStep` 1e-3) every spacing-rung spectral solve stopped early, at ΔE/E 5e-4–3.5e-3 over the last 10 steps.                                                                                                                                                                                                                                                                                                  |
| U4  | All bases are solved to the same tolerance               | **Broke**                                  | Spectral solves used the defaults and spectral derivatives, and were scored with the local estimator.                                                                                                                                                                                                                                                                                                                                                                     |
| 5   | Costs                                                    | Ambient survived; spectral underestimated  | h45 about 14–18 s per step. Spectral L8 about 5–8 min and L12 about 20–25 min at 100 steps. Stalled solves use the whole cap.                                                                                                                                                                                                                                                                                                                                             |
| 6   | Curvature amplitude matched to L = 2                     | **Broke**                                  | ρ²K sd/mean is 0.30–0.35 for L2 and 0.45–0.52 for l4 and l6. L3 at ε = 0.1 sits at 0.51 of its bound, L2 at 0.81–0.86.                                                                                                                                                                                                                                                                                                                                                    |
| 7   | 24 views resolve 0.5%                                    | **Broke for this rule**                    | With a truly flat h curve, the point-estimate rule fails at least one of six shapes 43% of the time at SE 0.3%, and 83% at SE 0.5%.                                                                                                                                                                                                                                                                                                                                       |
| U6  | The bottom of the ladder passes                          | **Broke**                                  | Spacing-rung L3: h125 against h60 on E is +0.55% ± 0.12% with final-field data, already over the bar.                                                                                                                                                                                                                                                                                                                                                                     |
| U7  | Length-scale attribution is decidable                    | Broke                                      | Three or four values of h against five candidate lengths (33–157 px): any monotone story fits.                                                                                                                                                                                                                                                                                                                                                                            |
| U5  | The 2-point overfitting flag means something             | Broke                                      | On L3 the three fields' gaps already differ by 1.9 points.                                                                                                                                                                                                                                                                                                                                                                                                                |
| 8   | `heldOutE` matches the scratch re-scoring                | Broke (small)                              | The re-scoring took data from the last check, 3–5 steps before the end of spectral solves. With final-field data the L3 M0 ratio h125/spectral moves from −1.46% to −1.80%; h-vs-h ratios move ≤ 0.02 points.                                                                                                                                                                                                                                                             |
| U8  | λ₀ means the same on the ellipsoids                      | Uncertain                                  | Data directions are uniform in direction, not area, so prolate tips get about 4× fewer samples per unit area.                                                                                                                                                                                                                                                                                                                                                             |

## Revisions after the pressure test

These override the sections above.

- **What U1 means.** On a star-shaped surface the TV-optimal field is c − R, as far as `wMin` and the data term allow. A solve is therefore a trade between approaching c − R and staying near the paint.
  - Detail whose amplitude in px is below paint − `wMin` can be cancelled outright. Then the basis only has to represent the detail.
  - Larger deviations (an ellipsoid's 100 px, or L = 2 at ε = 0.2, ±20 px) can only be compensated part of the way before `wMin` clips.
  - Real characters have both: a large form the width cannot cancel, and small detail it can. The revised shapes have both.
- **R1, a fit test (no solves, minutes).** For each shape, the relative RMS fit error of its detail field R − R_base by:
  - ambient h ∈ {33, 45, 60, 80, 100, 125};
  - spectral L = 8 and L = 12.

  This predicts which h can cancel the detail, and gives the attribution a dense h axis cheaply.

- **R2, shapes:** an ellipsoid base with band detail, R = R_ell(x̂)(1 + ε g_l(x̂)), scaled to a mean radius of 100 px:
  - prolate (2, 1, 1) with l = 4;
  - prolate with l = 6;
  - oblate (1.6, 1.6, 0.8) with l = 6.

  ε is 0.8 of the composite shape's convexity bound. "Matched curvature amplitude" is dropped; each shape's ρ²K sd/mean and peak detail amplitude in px are reported instead. Seed 1 only.

- **R2, fields:**
  - ambient h ∈ {45, 60, 80, 125};
  - spectral L = 8 and L = 12;
  - a closed-form row, w = 6 − (R − R_ell), that cancels the detail and leaves the base alone. It is not solved, and is scored like the others.
  - The conditional h = 33 is dropped.
- **Solve settings, the same for every basis:**
  - `tolE` 1e-6, `tolStep` 0, a 100-step cap, local derivatives;
  - `minN` = max(1024, the spacing rung's rule);
  - the 5 min trial must run h125 on the prolate and show no rollbacks.
- **Constraint activity, reported for every solve:**
  - the fraction of data samples within 0.01 px of `wMin`;
  - rollbacks, the stop reason, and ΔE/E over the last 10 steps.

  A solve that stops on `check-failed`, or still has ΔE/E above 1e-4, is reported as stalled and kept out of the rule.

- **`heldOutE`** takes data from the final coefficients. Claim 8 is replaced by a check that it reproduces the re-scoring's h-vs-h ratios within 0.05 points.
- **Decision rule, revised.** h* is the ambient field with the lowest mean paired held-out E on a shape, with the comparison taken against h*.
  - **The global rule fails on a shape** if h_g = 125's paired E against h* has its lower 1-SE bound above +0.5%.
  - **It holds** if the mean is ≤ +0.5%.
  - **Otherwise the shape is undecided.**
  - The spacing rung's L = 3 shape already fails the old point-estimate version (+0.55% ± 0.12%), and its lower bound sits at +0.43%: undecided under this rule.
  - **The reference** holds if the ambient spline at h* is no worse than the better spectral field by more than +0.5% (lower 1-SE bound).
  - **Attribution** is limited to R1: which detail wavelength each h can represent to a given fit error, compared with R2's h*. No claim is made from R2 alone.
- **Overfitting:** the paired per-view difference of the held-out-minus-solve gap between h* and spectral L = 12, with its SE, is reported. No fixed threshold.
- **Known limit (U8):** data directions are uniform in direction, not area, so the paint is weighted less on the prolate tips. This is kept as is and stated in the results.
- **Cost:** R1 a few minutes. R2 three shapes × (4 ambient solves of about 5–30 min, 2 spectral of about 8 and 25 min, about 45 min of comparisons) ≈ 2.5 h per shape, about 7.5 h in all, with the full cap budgeted for stalls. Order: prolate l6, oblate l6, prolate l4.
