# Plan: width field M1, the solve

Solve for a width field whose outline has the least total variation of κ_q' over many views,
while staying close to the painted width. M0 (`docs/plans/width-field.md`, "M0 progress") built
the brute-force outline and measured the ingredients; the math is in `docs/width-field-math.md`.
Everything here is CPU-only, orthographic, on analytic radial shapes, with a spherical-harmonic
field. Status: not started. Pressure-tested 2026-11-21; "Revisions after the pressure test" at
the end overrides the sections above it.

## Problem

- **Unknowns:** coefficients c of `w(p) = Σ_j c_j Y_j(p̂)`, the real spherical harmonics up to
  degree L (`src/widthfield/sh.ts`); (L + 1)² unknowns, L ≤ 16.
- **Shapes:** `radialSH` (`src/widthfield/shapes.ts`): the sphere, then ε = 0.1 and 0.2 with a
  degree-2 g (convex up to ε ≈ 0.245).
- **Paint:** a target field `w_paint`, given as a function. Test cases are a constant plus
  spherical-harmonic detail, and the M0 analytic test field.
- **Objective:**

  `E(c) = (1/V) Σ_v TV_v(c) + λ · mean_s (w(s) − w_paint(s))²`

  - `TV_v = Σ_i |κ'_{i+1} − κ'_i|` over the N outline samples of view v, with
    `κ' = −(H' + H''')/(H + H'')³` from the support function H in the normal angle
    (`supportCurvature` in `outline.ts`).
  - Views: `hemisphereViews(V)`, V = 32 for the solve. A separate held-out set (different
    count, so the spiral does not repeat) measures the result.
  - The data term's mean is over `hemisphereViews(S)` directions on both hemispheres, with
    equal weights (solid angle, not surface area; exact on the sphere, an approximation for
    ε > 0).

- **Constraints:** `w ≥ w_min` (1 px) at the data samples. Every solve view passes the M0
  validity filter (`checkView` in `validity.ts`) at every accepted iterate.

## Method: Gauss–Newton with IRLS

Per outer iteration, for each view v:

1. **Support function** H_v(φ_i) and generating points p*_v(φ_i) at the current c, by
   `unionSupportCurve`. N comes from the validity filter (256, doubling to resolve the
   spectrum).
2. **Jacobian of H** by Danskin: `∂H_v(φ_i)/∂c_j = Y_j(p*_v(φ_i))`. Verified to first order
   in M0 step 4 and on ε = 0.2 in step 5.
3. **Derivatives:** H', H'', H''' and the same derivatives of every Jacobian column, by FFT
   (real, radix 2, truncated at K = 0.4 N to match `checkView`). A dense N × N
   differentiation matrix is too slow at N = 1024 with 289 columns.
4. **Linearize κ':** with ρ = H + H'' and g = H' + H''',
   `δκ' = −(δH' + δH''')/ρ³ + 3g/ρ⁴ · (δH + δH'')`.
5. **IRLS weights** on the TV differences: `u_i = 1/(|Δκ'_i| + ε_tv)`, ε_tv = 1e-3 × the
   median |Δκ'_i| of the view. The TV term becomes `Σ_i u_i (Δκ'_i + Δ(δκ')_i)² / 2`, which
   matches TV and its gradient at the current iterate.

Then:

6. **Normal equations:** `(Σ_v J_vᵀ U_v J_v / V + λ BᵀB / S) δc = −(…)`. J_v is the
   linearized Δκ' of view v (N × P), U_v the IRLS weights, and B the (S × P) harmonic values
   at the data samples. Dense P × P with P ≤ 289: Cholesky, not CG.
7. **Line search on the true E:** halve the step until E decreases, `w ≥ w_min` holds, and
   every solve view stays valid. During the line search the support function is recomputed
   with Newton started from the previous p* (no grid). The grid search runs once per outer
   iteration, inside the validity check.
8. Stop when E drops by less than 1e-5 relative, or after 30 iterations.

**λ** is set through the shrink it predicts (next section), not by hand.

## Prediction to test against: soft thresholding on the sphere

- To first order, a degree-l field of a px RMS costs `a·C_l` in view-averaged TV(κ_q'), with
  C_l from M0 step 4 (4.61e-5 for l = 2 and 2.50e-4 for l = 3, at ρ0 = 106 px).
- For `w_paint = w0 + a·f`, f a unit-RMS degree-l field, and a solution `w0 + s·a·f`:
  `E(s) = s·a·C_l + λ·a²(1 − s)²`, minimized at `s = 1 − C_l/(2λa)`, and at s = 0 when
  `a ≤ C_l/(2λ)`.
  - **The shrink `a(1 − s) = C_l/(2λ)` px does not depend on a.** Small details are flattened
    completely and larger ones lose a fixed amount. This is the L1 signature, unlike the
    proportional shrink of a quadratic energy.
- Tests:
  - l = 2 and 3, a from 0.25 to 2 px RMS, λ chosen for a 0.5 px shrink at l = 2.
  - The solved field's projection onto f gives s; compare it with the formula.
  - The energy of the solution outside f measures how far the finite view set breaks the
    rotation invariance.
  - A degree-0 or degree-1 paint is reproduced exactly to first order (null space). The
    residual is second order.

## Then on ε > 0

- ε = 0.1 and 0.2, with paint = the M0 analytic field and paint = constant 6 px.
- Report on the solve views and on held-out views:
  - TV before and after;
  - TV against the constant-width baseline;
  - the data residual (RMS px);
  - the fraction of valid views.
- **The M1 question:** can one surface field make TV(κ_q') smaller than the constant-width
  baseline on held-out views, by compensating the geometry (`ρ0 + W + W''` more even)?
  - If yes, the field compensates the geometry.
  - If it helps on the solve views only, it is overfitting the view set, and V or the basis
    degree must change.

## Code

- `src/widthfield/fft.ts`: real radix-2 FFT and spectral derivatives of sampled columns.
- `src/widthfield/solve.ts`: the objective, the per-view linearization, the IRLS normal
  equations, the line search, and the result report.
- `tests/width_field_solve.test.ts`: the FFT against `Periodic`, the linearized κ' against
  finite differences of the brute force, the soft-threshold cases, and one ε = 0.1 solve.
  `WF_REPORT=1` adds the ε > 0 tables.

## Claims the plan depends on

1. The Danskin Jacobian is accurate enough for Gauss–Newton steps of useful size on valid
   views.
2. The κ' linearization (step 4) gives descent directions, and with the line search the outer
   loop decreases E monotonically.
3. IRLS inside Gauss–Newton converges to a stationary point of the (nonconvex) objective; the
   ε_tv rule does not stall it.
4. The FFT derivatives of the Jacobian match the derivatives of `Periodic` (same truncation),
   so model and objective agree.
5. On the sphere the solution follows the soft-threshold formula for small a. The finite view
   set and second-order effects only perturb it.
6. The positivity bound is rarely active for the test paints; the line search can enforce it.
7. Performance: warm-started support recomputation makes an outer iteration take seconds,
   not minutes, at V = 32, P = 289.
8. 32 solve views are enough that held-out TV improves as much as solve-view TV.
9. On ε > 0, the solved field reduces held-out TV below the constant-width baseline.
10. Views stay valid along the path; high-degree content (convexity limit about 1 px RMS at
    l = 7) does not push views into concavity before the data term stops it.

## Pressure test

Run 2026-11-21 by a fresh subagent with this plan and the code, not the math docs or my
reasoning. Results are marked M (measured) or R (reasoned). Its scripts are in the session
scratchpad (`m1pt/`); I have not re-run them.

The agent built two models:

- an exact first-order sphere model, solved both by a dual proximal method (duality gap
  ≤ 3e-8) and by this plan's IRLS;
- a minimal brute-force Gauss–Newton + IRLS. N is fixed at 256 and derivatives use a DFT
  truncated at 0.4 N. The line search is warm, and it checks only concavity and positivity.

| #   | Claim                                          | Result                                                                                                                                                                                                                                                                                                                  | Plan change                                           |
| --- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| 1   | Danskin Jacobian good for useful steps         | **Survived, step size limited by degree (M).** δκ' error against the predicted δκ': degree 2, 12% at 1 px and 2.4% at 0.2 px; degree 8, 12% at 0.1 px and 78% at 0.5 px. At 1 px of degree 8 the outline folds. Full steps were accepted in all 6 brute-force runs (L ≤ 8, low-degree paint).                           | None for L ≤ 8; the line search handles high degrees. |
| 2   | Descent, monotone E                            | **Survived (M).** E fell every iteration and no step was halved. But the linear model's predicted TV change can have the wrong sign (+5.4e-6 predicted, −1.5e-6 true).                                                                                                                                                  | Never use the model's predicted decrease.             |
| 3   | IRLS inside Gauss–Newton converges             | **Survived, slow (M).** Linear at rate ≈ 1 − s*, sublinear near the threshold. At a = 0.5, l = 2: s = 0.035 after 30 iterations against an optimum of about 0.01. The ε = 0.2 run hit the cap at 1.1e-5 per iteration. The ε_tv bias is negligible.                                                                     | Step-size stop; amplitudes away from the threshold.   |
| 4   | FFT derivatives match `Periodic`               | **Survived (R).** A truncated DFT is linear, so the model and the objective agree term by term. Not run.                                                                                                                                                                                                                | Keep the planned test.                                |
| 5   | Soft threshold on the sphere                   | **Survived for l = 2 (M).** First order: shrink 0.496–0.497 px for a = 0.75–4 (predicted 0.5). Brute force: s = 0.4997 at a = 1 (predicted 0.5) and 0.7437 at a = 2 (predicted 0.75, a 2.6% second-order excess). **Broke for l = 3:** with λ set at l = 2 the l = 3 shrink is 2.7 px, so every l = 3 case gives s = 0. | λ per degree; predict with N(f), not C_l.             |
| 6   | Positivity rarely active                       | **Survived for the test paints (R).** Halving cannot slide along an active bound, and the check covers only the data samples.                                                                                                                                                                                           | Limitation recorded.                                  |
| 7   | Seconds per iteration at V = 32, P = 289       | **Broke at L = 16 (M).** `shEval` costs 3.1 µs at L = 16. Per view: grid + Newton 1.0–1.6 s, warm Newton 0.11–0.14 s, `checkView` 1.5–20 s when valid and 23–27 s when invalid. An outer iteration takes 4 s at L = 4 and 12.5 s at L = 8; L = 16 extrapolates to 0.5–2 h per solve.                                    | L = 4 on the sphere, L ≤ 8 for ε > 0.                 |
| 8   | Held-out views improve like solve views        | **Survived (M).** First order, L = 16: ×0.848 solve, ×0.855 held-out. Brute force, ε = 0.2, L = 8: −36% solve, −37% held-out. But `hemisphereViews(n)` reuses one azimuth sequence, so held-out views near the pole sit 1.6–4° from solve views.                                                                        | Rotate the held-out set.                              |
| 9   | Field beats constant width, held-out, at ε > 0 | **Survived for one setup (M).** ε = 0.2, seed 1, L = 8, paint = 6 px: held-out TV 4.45e-4 → 2.78e-4 (−37%) at a data RMS of 0.60 px, mostly degrees 2–4. At 100·λ: −16% at 0.055 px.                                                                                                                                    | Repeat over shapes, seeds and paints.                 |
| 10  | Views stay valid                               | **Survived for low-degree paint (M).** At ε = 0.2, ρ_q stayed ≥ 79.5 throughout. A random L = 16 field at 0.3 px per degree is invalid on both shapes (it is valid at 0.02–0.1 px).                                                                                                                                     | The start must be valid.                              |

Unstated dependencies it found:

- **Starting iterate:** unspecified, and it must itself be valid in every solve view.
- **A grid check that fails after an accepted step:** not handled.
  - Warm Newton cannot see the maximizer jump to another branch. Running `checkView` in the
    line search would cost a grid search per trial.
  - In practice the grid agreed with warm Newton to ≤ 1.6e-13 px in every iteration of every
    run.
- **N per view:** not fixed.
  - TV at N = 256 against 512 differs by 4e-5 to 1.7e-3 relative, 4–170× the stop tolerance.
  - The filter does pick mixed N (ε = 0.2, M0 field: 22 views at 256, 7 at 512, 3 at 1024).
    A view that switches N makes E jump between iterations.
- **The noise floor rises with N:** constant-width TV per view is 5e-12, 8e-11 and 1.5e-9 at
  N = 256, 512 and 1024. Harmless at 256.
- **The IRLS model value is TV/2:** only the gradient matches TV. Harmless unless the value
  is used.
- **The paint on ε > 0:** the M0 field depends on |p|.
  - It must be evaluated at the surface point.
  - Harmonics cannot represent it exactly there.
- **The constant-width baseline** is undefined for the M0-field paint.
- **The data matrix B must have full column rank,** since degrees 0–1 are pinned only by the
  data term.

## Revisions after the pressure test

These override the sections above.

- **Degrees:** L = 4 for the sphere soft-threshold tests (82 s per solve, measured) and L = 8
  for ε > 0.
  - L = 16 waits for a faster support recomputation, for example a coarser grid, a grid pass
    only every few iterations, or skipping it where warm Newton and the grid have agreed.
- **Starting iterate:** the paint's least-squares projection onto the basis.
  - Views that fail `checkView` there are dropped from the solve set and reported.
  - A run that drops more than a quarter of its views is reported as failed.
- **N per view is fixed for the whole solve,** chosen by `checkView` at the start. TV_v is
  always evaluated at that N.
- **Line search and grid checks:**
  - The line search uses warm Newton and checks only `ρ_q > 0` and `w ≥ w_min`.
  - A full `checkView` at the fixed N runs on every view after every 5 accepted steps and
    after the last.
  - A failed view, or a grid H more than 1e-9 px from the warm H, sends the solve back to the
    last checked iterate with the step limit halved.
- **Stopping:** any of an E drop below 1e-5 relative, a step RMS below 1e-3 px, or 60
  iterations.
- **Soft-threshold tests:**
  - λ per degree, set for a 0.5 px shrink at that degree.
  - The prediction uses N(f), the specific field's first-order view-averaged TV per px, not
    the degree average C_l.
  - Amplitudes a ∈ {0.25, 1, 2} px RMS, at least 20% away from the 0.5 px threshold.
  - Tolerances:
    - s within 1e-2 at a = 1;
    - within 4% at a = 2 (the second-order excess measured 2.6%);
    - s < 0.02 below the threshold.
- **Held-out views:** `hemisphereViews(24)` under a fixed random rotation.
- **The paint on ε > 0** is evaluated at the surface point.
  - The baseline for any paint is the constant equal to the paint's mean over the data
    samples.
  - The data residual is reported against the paint and against its projection.
- **Data samples:** 400 directions per hemisphere. The solve checks the conditioning of BᵀB.
- **Positivity:** enforced by halving only. A stall against the bound is reported; a projected
  step is future work.
- **Scope of the ε > 0 result:** ε = 0.1 and 0.2, shape seeds 1 and 2, paints constant 6 px
  and the M0 field, two λ each. The M1 question is answered from all of these runs together.

## Results

Implemented 2026-11-21: `src/widthfield/fft.ts`, `src/widthfield/solve.ts`,
`unionSupportCurveWarm` in `outline.ts`, and `sphereDirections` and `rotatedViews` in
`views.ts`.

- Tests: `tests/width_field_solve.test.ts`. `WF_REPORT=1` adds the sphere table.
- Study: `tests/width_field_study.test.ts`, with `WF_STUDY=1`. It takes 36 min.

Building blocks:

- The FFT derivatives match `Periodic` at the sample points.
- The κ' Jacobian matches finite differences of the brute force to 5e-3 (relative, t = 1e-3).

### Soft thresholding on the sphere

L = 4, 32 views, λ per degree for a 0.5 px shrink, prediction from N(f):

| l   | a px | s solved | s predicted | outside f (px RMS) | steps | time s |
| --- | ---- | -------- | ----------- | ------------------ | ----- | ------ |
| 2   | 0.25 | 0.0020   | 0           | 2.0e-4             | 8     | 12     |
| 2   | 1    | 0.5040   | 0.5         | 2.5e-2             | 9     | 13     |
| 2   | 2    | 0.7510   | 0.75        | 5.0e-2             | 12    | 17     |
| 3   | 0.25 | 0.0023   | 0           | 2.4e-4             | 8     | 13     |
| 3   | 1    | 0.5009   | 0.5         | 5.5e-2             | 12    | 17     |
| 3   | 2    | 0.7399   | 0.75        | 8.4e-2             | 14    | 17     |

- **All within the planned tolerances:** within 1e-2 at a = 1, 4% at a = 2, and below 0.02
  under the threshold.
- **The L1 signature is confirmed.** Details below the threshold are flattened; larger ones
  lose a fixed 0.5 px whatever their size.
- The finite view set leaks 0.03–0.08 px RMS into other harmonics.
- The default test runs a smaller case: L = 2, 8 views, a = 1. It gives s = 0.5033 in 1.8 s.

### The M1 question on ε > 0 shapes

L = 8, 32 solve views, 24 held-out views (`rotatedViews(24, 7)`), 800 data samples.

- The two λ are 4.6e-5 (a 0.5 px shrink of a typical degree-2 detail) and 100× that.
- TV is the mean TV(κ_q') over views. "Constant" is the paint's mean width.
- Every run stopped on the step-size test. Every held-out view was valid for every field.

| ε   | seed | paint    | λ      | held-out TV: start / constant / solved | solved against constant | data RMS px | steps | min |
| --- | ---- | -------- | ------ | -------------------------------------- | ----------------------- | ----------- | ----- | --- |
| 0.1 | 1    | 6 px     | 4.6e-5 | 1.73e-4 / 1.73e-4 / 1.31e-4            | −24%                    | 0.47        | 13    | 1.4 |
| 0.1 | 1    | 6 px     | 4.6e-3 | 1.73e-4 / 1.73e-4 / 1.60e-4            | −8%                     | 0.025       | 5     | 1.1 |
| 0.1 | 1    | M0 field | 4.6e-5 | 2.55e-4 / 1.48e-4 / 1.30e-4            | −12%                    | 0.80        | 21    | 2.0 |
| 0.1 | 1    | M0 field | 4.6e-3 | 2.55e-4 / 1.48e-4 / 2.35e-4            | +59% (start −8%)        | 0.027       | 7     | 1.2 |
| 0.1 | 2    | 6 px     | 4.6e-5 | 1.81e-4 / 1.81e-4 / 1.33e-4            | −27%                    | 0.47        | 15    | 1.5 |
| 0.1 | 2    | 6 px     | 4.6e-3 | 1.81e-4 / 1.81e-4 / 1.63e-4            | −10%                    | 0.027       | 4     | 1.0 |
| 0.1 | 2    | M0 field | 4.6e-5 | 2.54e-4 / 1.55e-4 / 1.23e-4            | −21%                    | 0.83        | 22    | 1.9 |
| 0.1 | 2    | M0 field | 4.6e-3 | 2.54e-4 / 1.55e-4 / 2.32e-4            | +50% (start −9%)        | 0.033       | 8     | 1.2 |
| 0.2 | 1    | 6 px     | 4.6e-5 | 4.15e-4 / 4.15e-4 / 2.79e-4            | −33%                    | 0.60        | 24    | 2.2 |
| 0.2 | 1    | 6 px     | 4.6e-3 | 4.15e-4 / 4.15e-4 / 3.73e-4            | −10%                    | 0.053       | 9     | 1.5 |
| 0.2 | 1    | M0 field | 4.6e-5 | 4.51e-4 / 3.66e-4 / 2.61e-4            | −29%                    | 0.79        | 30    | 3.2 |
| 0.2 | 1    | M0 field | 4.6e-3 | 4.51e-4 / 3.66e-4 / 3.81e-4            | +4% (start −16%)        | 0.062       | 11    | 2.2 |
| 0.2 | 2    | 6 px     | 4.6e-5 | 4.96e-4 / 4.96e-4 / 2.83e-4            | −43%                    | 0.66        | 25    | 3.5 |
| 0.2 | 2    | 6 px     | 4.6e-3 | 4.96e-4 / 4.96e-4 / 4.07e-4            | −18%                    | 0.071       | 9     | 2.4 |
| 0.2 | 2    | M0 field | 4.6e-5 | 5.13e-4 / 4.41e-4 / 2.54e-4            | −42%                    | 0.85        | 29    | 4.7 |
| 0.2 | 2    | M0 field | 4.6e-3 | 5.13e-4 / 4.41e-4 / 4.26e-4            | −3% (start −17%)        | 0.072       | 12    | 5.1 |

- **The answer is yes.** In all 8 runs at the low λ, one surface field beats the
  constant-width baseline on held-out views, by 12–43%, at 0.47–0.85 px RMS of width change.
- **The gain grows with ε:** 24–27% for a constant paint at ε = 0.1, and 33–43% at ε = 0.2.
  That is the field compensating the geometry, as M0 step 5 predicted.
- **Held-out views track the solve views** to within 1–2% in every run. 32 views do not
  overfit at L = 8.
- **At the high λ the field stays within 0.03–0.07 px of the paint** and still lowers TV:
  - for a constant paint, by 8–18%;
  - for the M0 paint, by 8–17% relative to the paint itself.
  - The M0 paint's own variation stays, so it can remain above the constant baseline.
- The data RMS against the paint and against its L = 8 projection agree to three decimals.
  So the harmonics represent these paints, and no part of the data residual is irreducible.
- **Cost:** 1–5 min per solve at L = 8, with no rollbacks and no dropped views.

**Open after M1:**

- L = 16 still needs a faster support recomputation.
- The vertex-field rung (Revision 2 of `width-field.md`) is next on the reference ladder. It
  can now be measured against these spectral solutions.
- Breaks (M2) and the view-dependent width are untouched.
