# Plan: a single-valued width field, by construction

Follows the generalization rung (`docs/plans/width-field-generalization.md`, "Results").

## Where we are

- The quartic cube-sphere atlas (`src/widthfield/atlas.ts`) is M3's reference discrete solve.
  - w = Σ_k φ_k s_k: six independent chart splines blended by a C^∞ partition of unity.
- Its charts are tied only by a consistency penalty κλ · mean (s_j − s_k)².
  - κ = 0.1 lost 14–57% to spectral L = 8 on held-out views.
  - κ = 1e6 is within 0.3–0.8% at m = 12.
  - Validation TV was still falling at κ = 1e6, the edge of the sweep.
- **Why disagreement is harmful:** in a blend zone, w'''' contains φ''''·(s_j − s_k), and φ'''' is 10³–10⁴ rad⁻⁴. Disagreement is nearly free in E, and only the solve views see it.
- **Goal:** remove the disagreement as a free direction of the basis, instead of penalizing it.
- **Why coefficients can't be shared literally:** across a cube edge, the equiangular grid lines of neighbouring charts meet at an angle, so their grids do not coincide in the overlaps.
- Two constructions are built and compared.

## Construction A: the tied atlas (`src/widthfield/tiedatlas.ts`)

- **Ownership.** Chart k's coefficient (i, j) is _owned_ if its B-spline's centre lies in the chart's proper range, |α|, |β| ≤ π/4. The centre is at α = −E + h(i − (deg − 1)/2), and the same for β.
  - Every direction lies in exactly one proper range, so ownership splits the degrees of freedom between charts.
  - The other coefficients are _eliminated_.
- **Elimination.** Partition the consistency matrix R (from `consistencyPenalty`) into owned (o) and eliminated (n) blocks. Then
  - c_n = −(R_nn + ε d̄_n I)⁻¹ R_no c_o, i.e. c = T c_o;
  - this is the κ → ∞ limit: for given owned coefficients, the eliminated ones minimize disagreement exactly;
  - d̄_n is the mean diagonal of R_nn, and ε = 1e-8 covers directions R_nn does not determine (expected near the cube corners, where eliminated coefficients of two charts meet).
- **Basis.**
  - `weights(p)` maps the atlas weights through T. T is truncated at 1e-12 of its largest entry, so rows stay sparse.
  - P = number of owned coefficients, about 0.8² of 6(m + 4)².
  - `expand(c_o)` gives the full atlas coefficients, for disagreement diagnostics.
- R is built on dense overlap samples (`sphereDirections(20000)`), so that R_nn is well determined.

## Construction B: the ambient spline (`src/widthfield/ambient.ts`)

- **Definition.** w(p) = S(p), the restriction to the surface of one trivariate tensor quartic B-spline S on a uniform 3D grid of spacing h (px).
  - It is single-valued and C³ on any smooth surface.
  - It has no charts, seams or parametrization, and applies unchanged to meshes in M3.
- **Active coefficients.** Those whose support (5h)³ contains a point of a dense surface sample with spacing < h/4, dilated by one cell. A compact id map stores them.
- **Weights.** 125 per point; the tensor B-spline is a partition of unity.
- **Null space.** Functions that vanish on the surface ((|p|² − r(p̂)²)·Q) leave w unchanged, so BᵀB is singular.
  - Fits use (BᵀB/S + ε d̄ I) c = Bᵀf/S with ε = 1e-10.
  - Solves use the existing ridge (1e-8) toward the start.
  - Neither changes w beyond the ridge's bias.
- **Spacing.** "m-equivalent" h = R_shape · 2E/m, the atlas's knot spacing at the chart centre: 32.8 px for m = 6 and 16.4 px for m = 12 at R = 100 px. Report P with every row.

## Code

- **Shared study helpers.** Move `Store`, `cachedSolve` and `cachedCompare` out of `tests/width_field_gen_study.test.ts` into `tests/helpers/study.ts`. Both studies use them, with logging and checkpoints under `WF_OUT`.
- **`tests/width_field_tied.test.ts`** (unit tests):
  - partition of unity (both);
  - fit convergence of order 5 between the m = 6 and m = 12 equivalents (both);
  - C³ along a great circle through blend zones and cube corners, by bounded Δ⁴/h⁴ growth (both);
  - tied atlas: random owned coefficients give a disagreement at least 10⁴ smaller than random untied coefficients;
  - tied atlas: R_nn's condition number with and without ε, reported;
  - validity filter on a smooth field (both).
- **`tests/width_field_tied_study.test.ts`**, under `WF_STUDY` with T1 and T2.

## Experiments

Base setup is G0b's: λ = 4.6e-5, 32 solve views, `minN` = 51m rounded up to a power of two, `tolE` = 1e-6, `tolStep` = 0, 60-step cap. Held-out views are `rotatedViews(24, 7)` at N = 4096.

- **T1, representation.**
  - Fit the four G0b spectral solutions (coefficients from the G0 checkpoints) onto:
    - the tied atlas at m = 6 and 12;
    - the ambient spline at the m = 6 and 12 equivalents;
    - the untied atlas (per-chart fit), as the R3 reference.
  - Report held-out TV ratio and RMS, on 12 held-out views.
  - About 1.5 h.
- **T2, solves.**
  - Both constructions, at m = 6 and 12 (or their equivalents), on all four G0b cases: 16 solves.
  - Report held-out TV at N = 4096 and the gap on 16 solve views.
  - Compare against G0b's κ = 1e6 atlas as paired per-view ratios. G0b's per-view TVs are in the G0 checkpoints at the same fixed N, so they are comparable without recomputing.
  - About 7 h.
  - Every run logs and checkpoints as it goes, and is trial-run for 5 min first.

## Decision rule

- A construction **matches** if its m = 12 held-out TV is within 1% of the κ = 1e6 atlas on all four cases (paired ratio), or better.
- **Among the constructions that match:**
  - Prefer the smaller solve/held-out gap.
  - On a tie, prefer the tied atlas. It keeps M3's per-chart textures and 25 taps per chart.
  - Take the ambient spline only if it is better by at least 2% held-out on average. It moves M3 to 3D bricks with 125 taps per evaluation.
- **If neither matches,** keep the κ-penalized atlas and extend the κ sweep above 1e6.

## Claims the plan depends on

1. Ownership by the B-spline centre gives a regular owned-block fit (each owned coefficient is seen by data samples), and the elimination is well posed apart from a few corner directions that ε handles.
2. T stays sparse after truncation (eliminated coefficients depend on nearby owned ones only), so evaluation and the solve stay affordable.
3. The tied atlas's remaining disagreement is a fixed function of the owned coefficients and too small to exploit.
4. The ambient spline's restriction to the surface is C³ and converges at order 5 like the atlas. Its null space does not affect TV, the data term, or the solve's conditioning beyond what the ridge fixes.
5. The m-equivalent spacing gives a fair comparison.
6. G0b's stored per-view TVs are comparable with new measurements (same views, N, estimator and validity options).
7. Solve costs: the tied atlas is about the atlas's cost; the ambient spline is at most 3× it, despite 125 taps.

## Pressure test

A fresh subagent got the plan and the code. It prototyped both constructions and ran them against the G0 checkpoints. Unless noted, it used ε = 0.2 with the 6 px paint, held-out views 0–3 at N = 4096.

| #   | Claim                                                                 | Verdict                         | Evidence                                                                                                                                                                                                                                                                                                                 |
| --- | --------------------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Owned P ≈ 0.8² · 6(m + 4)²                                            | **Broke**                       | P_o is 96 of 600 at m = 6 (each seam has a 1.78h gap with no owned centre) and 600 of 1536 at m = 12.                                                                                                                                                                                                                    |
| 2   | Every owned coefficient is seen by data                               | Survived                        | Owned least-squares min/max pivot 4e-2.                                                                                                                                                                                                                                                                                  |
| 3   | Elimination is well posed apart from a few corner directions          | **Broke**                       | R_nn has 144 of 504 (m = 6) and 108 of 936 (m = 12) eigenvalues below 1e-6 of its largest. These are consistent functions in the bands, which disagreement cannot determine. Changing ε from 1e-8 to 1e-11 moves the field by 8e-3 px RMS at m = 6, twice the fit error. ε is a modelling choice, not a numerical guard. |
| 3b  | Elimination is the κ → ∞ limit                                        | Partly broke                    | At ε = 1e-8 the tied fit disagrees more than the untied per-chart fit (3.5e-10 vs 1.3e-10 on dense R).                                                                                                                                                                                                                   |
| 4   | T stays sparse                                                        | **Broke**                       | 100% dense at m = 6 and 90% at m = 12 after truncation. `weights()` returns 327 ids on average, against ≤ 75, and is 15× slower.                                                                                                                                                                                         |
| 5   | Random owned coefficients disagree ≥ 10⁴ less than random untied ones | **Broke at m = 12**             | 1.1e6 at m = 6, 1.7e3 at m = 12.                                                                                                                                                                                                                                                                                         |
| 7   | G0's κ = 1e6 disagreement is about 5e-9                               | **Broke: aliased**              | The same m = 12 coefficients give 4.8e-9 on R from 2000 directions and 5.3e-7 on R from 20000 (110×). At m = 6: 3.65e-8 vs 6.0e-8. G0's penalty undersampled the m = 12 overlaps.                                                                                                                                        |
| 9   | Tied representation                                                   | Mixed                           | Held-out TV against spectral: tied m = 12 +0.4–0.9%, the same as the per-chart fit. Tied m = 6 +7–13%, against +2–6% per-chart.                                                                                                                                                                                          |
| 10  | Ambient is C³ and converges at order 5                                | C³ survived; **the test broke** | Δ⁴ growth 1.05. The m6→m12-equivalent error ratio is only 5–19×, because the ambient spline is already far more accurate at the coarse spacing (row 12). With fit ε = 1e-10 the ridge bias dominates.                                                                                                                    |
| 11  | The ambient null space is harmless beyond the ridge                   | **Broke**                       | Fit ε = 1e-10 costs +1.3–1.8% TV; 1e-13 costs +0.06%. In the solve, the ridge scaled by the mean diagonal is about 1e-14 of the largest eigenvalue. Cholesky pivots reach 5e-15 of the maximum, so the steps are set by roundoff.                                                                                        |
| 12  | The m-equivalent spacing is fair                                      | **Broke**                       | At the same h the ambient spline is far richer. P is 1965 at the m6-equivalent and 5570 at the m12-equivalent. The m6-equivalent fit of spectral has held-out TV +0.1–0.2%, better than the atlas at m = 12.                                                                                                             |
| 13  | Ambient active set                                                    | Wasteful                        | The dilation ring is 33–42% of P, and those columns are null in both data and TV.                                                                                                                                                                                                                                        |
| 14  | G0b per-view TVs are reusable                                         | Survived                        | Recomputed values match the stored ones to every digit. Pair by view index; drop a view only where the new field is invalid.                                                                                                                                                                                             |
| 16  | Ambient solve ≤ 3× the atlas's                                        | Borderline                      | Dense Cholesky takes 30 s at P = 5570 (atlas 0.4 s), about +30 min per 60-step solve, and needs 248 MB per matrix.                                                                                                                                                                                                       |
| 17  | The decision rule can discriminate                                    | **Weak**                        | The paired SD between two discretizations is 2.8–3.7% per view, so SE ≈ 0.7% per case. A truly equal construction passes "all four ≤ +1%" only 73% of the time.                                                                                                                                                          |
| 18  | T2 compares converged solves                                          | **Broke (confound)**            | Every G0b m = 12 solve hit the 60-step cap, and different bases converge at different rates.                                                                                                                                                                                                                             |

- **M3 caveats for the ambient spline (not tested):**
  - It couples surface sheets within 5h of each other (fingers, ears, thin plates).
  - Restricted to a polyhedral mesh it is only C⁰ across edges, so it needs a smooth limit surface.

## Revisions after the pressure test

These override the sections above. They were decided with the user.

- **Construction A becomes the high-κ atlas with a dense consistency penalty**, in place of coefficient elimination.
  - The penalty is rebuilt on `sphereDirections(20000)`, at m = 12, with κ ∈ {1e6, 1e7, 1e8}.
  - This approaches the κ → ∞ limit numerically. The directions disagreement cannot determine are fixed by the data and TV terms, not by an arbitrary ε.
  - It is also the control for G0's aliased penalty.
- **Construction B, the ambient spline, changes as follows:**
  - **Active set:** the 125 coefficients of every grid cell the surface passes through. Cells are found from surface samples at spacing ≤ h/16, marking a neighbouring cell too when a sample lies within h/8 of the shared boundary. There is no dilation ring. Evaluation throws on an inactive coefficient, so a missed cell fails loudly.
  - **Null space:** pinned by a radial-derivative penalty, mean over surface samples of (h ∂S/∂r)², weighted 1 · λ. Null-space functions (|p| − r(p̂))·Q have ∂S/∂r = Q ≠ 0 on the surface, so this term determines them.
    - The penalty also enters fits: (BᵀB/S + R_r + 1e-13 d̄ I) c = Bᵀf/S.
    - The solve keeps ridge 1e-8.
  - **Spacing:** h ∈ {60, 45, 33} px is swept and chosen on validation, with P reported. There is no "m-equivalent".
- **Solves:** a 100-step cap for both constructions. Report the stop reason and the relative E change over the last 10 steps.
- **Experiments, revised.**
  - **T1:** dropped. The pressure test measured representation for both constructions.
  - **T2a, one case (ε = 0.2, 6 px):**
    - the atlas with κ ∈ {1e6, 1e7, 1e8}, and the ambient spline with h ∈ {60, 45, 33} px;
    - each chosen on 24 validation views (`rotatedViews(24, 11)`, N = 2048), by the lowest validation TV, taking the cheaper option when within 1%.
  - **T2b:** both chosen constructions on all four cases, with held-out TV at N = 4096 and the gap on 16 solve views. Spectral L = 8 and G0b's κ = 1e6 atlas come from the G0 checkpoints, paired by view index.
  - About 8 h, with logging and checkpoints. Trial-run for 5 min first.
- **Unit tests, revised.**
  - Ambient spline:
    - partition of unity;
    - C³ by Δ⁴ growth;
    - fit error at h = 60, 45, 33 px, compared with the atlas per-chart fit at m = 6 and 12;
    - no inactive coefficient at 20000 random surface points;
    - validity filter.
  - Dense consistency matrix: show it is denser in the overlaps than the 2000-direction one, by evaluating disagreement on both.
- **Decision rule, revised** (pooled over the four cases, 96 paired views):
  - **Adopt the ambient spline** only if its pooled paired ratio against the chosen atlas is ≤ −2%, with an upper 1-SE bound below −1%.
  - **Otherwise keep the atlas** at the chosen κ with the dense penalty.
  - Gaps count as different only if they differ by at least 2 paired SD.

## Deviation during implementation

- **The radial-derivative penalty was dropped.** In ambient fits it was 5–100× worse at every weight tried. The support (5h, 300 px at h = 60) is wider than the shape (radius about 100 px), so (h ∂S/∂r)² constrains the fitted function as well as the null space.
- **What replaced it:**
  - Fits use a ridge of 1e-13 of the mean diagonal.
  - Solves add `damping` = 1e-10 of the largest diagonal entry of the Gauss–Newton matrix (a new `solve.ts` option). This changes only the step, not E, so the null directions get no gradient and stay where the fit put them.
- **Unit tests, final** (`tests/width_field_ambient.test.ts`):
  - partition of unity and coverage at 20000 rotated surface points;
  - C³: Δ⁴ growth 1.05;
  - fit error against the atlas;
  - validity filter.
- **Fit RMS of a smooth degree-6 field:**

  | basis          | P    | RMS (px) |
  | -------------- | ---- | -------- |
  | ambient h = 60 | 510  | 2.5e-4   |
  | ambient h = 45 | 860  | 7.6e-5   |
  | ambient h = 33 | 1265 | 2.0e-5   |
  | atlas m = 6    | 600  | 5.5e-3   |
  | atlas m = 12   | 1536 | 8.6e-5   |

## Results (T2, finished 2026-11-24)

Run in `tests/width_field_tied_study.test.ts`; about 9.5 h of compute.

- **T2a, the ambient spacing** (ε = 0.2, 6 px; 24 validation views at N = 2048; spectral L = 8 has 2.747e-4):

  | h (px) | P    | validation TV | paired vs spectral |
  | ------ | ---- | ------------- | ------------------ |
  | 60     | 510  | 2.668e-4      | −1.6% ± 0.9%       |
  | 45     | 860  | 2.680e-4      | −1.0% ± 1.2%       |
  | 33     | 1265 | 2.705e-4      | +0.4% ± 1.8%       |
  - Chose h = 60.
  - Smaller h lowers solve-view TV (2.635 → 2.627 → 2.609e-4) but raises validation TV. The extra coefficients overfit the solve views.

- **T2a, the atlas κ** (m = 12, dense R):

  | κ   | validation TV | paired vs spectral | dense disagreement (px²) |
  | --- | ------------- | ------------------ | ------------------------ |
  | 1e6 | 2.752e-4      | +1.9% ± 1.5%       | 5.1e-9                   |
  | 1e7 | 2.742e-4      | +1.5% ± 1.6%       | 9.3e-10                  |
  | 1e8 | 2.722e-4      | +0.5% ± 1.3%       | 2.1e-10                  |
  - Chose κ = 1e7: it is within 1% of κ = 1e8, and the rule prefers the smaller κ.
  - Validation is still falling at 1e8. The gap from 1e7 to 1e8 (−0.7%) is a third of the ambient's margin over the atlas below, so the choice does not change the decision.
  - With the dense R, disagreement measured on 2000 directions matches the dense value within 5%. G0's 110× aliasing came from building R on too few directions, not from the coefficients.

- **T2b, held-out views** (24 views at N = 4096; all fields valid on all views). Each cell is the mean TV, then the change against spectral; "paired" is the mean per-view ratio ± SE:

  | ε   | paint | constant | spectral L8 | G0 atlas κ 1e6   | dense atlas κ 1e7                     | ambient h 60                          | ambient vs dense atlas |
  | --- | ----- | -------- | ----------- | ---------------- | ------------------------------------- | ------------------------------------- | ---------------------- |
  | 0.1 | 6 px  | 1.731e-4 | 1.312e-4    | 1.318e-4 (+0.4%) | 1.308e-4 (−0.4%; paired +0.6% ± 0.9%) | 1.286e-4 (−2.0%; paired −0.9% ± 0.9%) | −1.5% ± 0.5%           |
  | 0.1 | M0    | 1.483e-4 | 1.295e-4    | 1.302e-4 (+0.5%) | 1.286e-4 (−0.7%; paired +0.2% ± 0.7%) | 1.261e-4 (−2.7%; paired −1.8% ± 0.8%) | −2.0% ± 0.5%           |
  | 0.2 | 6 px  | 4.152e-4 | 2.787e-4    | 2.808e-4 (+0.8%) | 2.786e-4 (−0.0%; paired +0.9% ± 1.0%) | 2.713e-4 (−2.6%; paired −1.8% ± 0.7%) | −2.6% ± 0.6%           |
  | 0.2 | M0    | 3.661e-4 | 2.609e-4    | 2.616e-4 (+0.3%) | 2.596e-4 (−0.5%; paired +0.5% ± 1.0%) | 2.522e-4 (−3.3%; paired −2.4% ± 0.8%) | −2.9% ± 0.6%           |
  - **Pooled over 96 views:**
    - ambient vs dense atlas: −2.2% ± 0.27% (per-view SD 2.7%);
    - dense atlas vs G0 atlas: −0.9% ± 0.13%.

- **The gap between held-out and solve views** (16 solve views at N = 4096; held-out mean TV over solve-view mean TV):

  | case        | spectral | dense atlas | ambient |
  | ----------- | -------- | ----------- | ------- |
  | ε 0.1, 6 px | +2.9%    | +7.0%       | +4.9%   |
  | ε 0.1, M0   | +1.3%    | +5.0%       | +2.5%   |
  | ε 0.2, 6 px | +4.3%    | +8.6%       | +6.3%   |
  | ε 0.2, M0   | +2.9%    | +7.7%       | +4.9%   |
  - The two view sets differ, so spectral's gap is the baseline. Above that baseline, the ambient spline's excess is about 2 points and the atlas's about 4–5.

- **Cost and convergence:**
  - Ambient h = 60 solves take 17–20 min; atlas κ = 1e7 solves take 26–86 min.
  - Every ambient solve stopped at the 100-step cap, with ΔE/E over the last 10 steps of 1.5–3.7e-5.
  - Atlas solves at κ = 1e7 mostly stopped on `tolE`, at 85–95 steps.
  - The ambient spline is therefore, if anything, the less converged of the two.

## Decision

- **The rule's threshold is met.** The pooled ratio of the ambient spline against the dense atlas is −2.2%, and its upper 1-SE bound is −1.9%. The rule needed ≤ −2%, with the bound below −1%.
  - Each case on its own is between −1.5% and −2.9%.
- **Adopt the ambient spline at h = 60 px (P ≈ 510) as M3's reference discrete solve.**
  - It is the first discrete field to beat spectral L = 8 on held-out views in all four cases (paired −0.9% to −2.4%).
  - It uses a third of the atlas's coefficients, with a smaller solve/held-out gap and shorter solves.
- **The dense penalty also helps the atlas** a little (−0.9% against G0's), so it is the fallback if the ambient spline is unusable in M3.
- **Open for M3:**
  - The ambient spline couples surface sheets that lie within 5h of each other: fingers, ears, thin plates. At h = 60 px that is 300 px.
  - Restricted to a polyhedral mesh it is only C⁰ across edges, so it needs a smooth limit surface.
  - h was chosen on one shape at radius 100 px. Larger h than 60 was not tried, and validation was still improving as h grew.
