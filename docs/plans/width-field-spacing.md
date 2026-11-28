# Plan: the ambient spline's spacing

Follows the single-valued-field rung (`docs/plans/width-field-tied.md`, "Decision").

## Where we are

- The ambient spline at h = 60 px (P ≈ 510) is M3's reference discrete solve.
  - It beat the dense-penalty atlas by 2.2% ± 0.27% pooled over 96 held-out views.
  - It beat spectral L = 8 in all four cases, by 0.9–2.4% paired.
- **Three things about h are unknown, and M3 needs a rule for choosing it:**
  - **h = 60 is the edge of the sweep.** On validation, TV improved as h grew: 33 → 45 → 60 px gave +0.4%, −1.0%, −1.6% against spectral.
  - **One shape.** Every T2 case used the shape from seed 1 (`randomShapeCoeffs(2, 1)`) at radius 100 px, with only ε and the paint varying. A choice of h may fit that shape.
  - **One scale.** It is unknown whether the best h is a fixed length in px, a fraction of the shape's size, or something set by λ.
- **A question these runs also answer:** the spline's support is 5h = 300 px at h = 60, wider than the shape (diameter about 200 px). As h grows, the field approaches a trivariate quartic polynomial restricted to the surface: 35 functions, a smaller space than spectral L = 8's 81. If the gain over spectral grows as P falls, the ambient spline's advantage is regularization by a small space, not resolution.

## Experiments

Base setup is T2's:

- λ = 4.6e-5, 32 solve views (`hemisphereViews(32)`);
- `tolE` = 1e-6, `tolStep` = 0, a 100-step cap;
- start from `A.fit(paint)`, ridge 1e-8, damping 1e-10;
- `minN` = 2^⌈log₂(27 · 2πρ / h)⌉, with ρ the shape's radius;
- validation views `rotatedViews(24, 11)` at N = 2048, held-out views `rotatedViews(24, 7)` at N = 4096;
- paired per-view ratios ± SE.

Each run logs and checkpoints under `WF_OUT` (`tests/harness/study.ts`) and is trial-run for 5 min first.

- **S1, the edge of the sweep.**
  - Case: T2a's (ε = 0.2, 6 px, seed 1, ρ = 100).
  - h ∈ {60, 80, 110, 150} px. h = 60 is reused from T2's checkpoints. Report P for each h.
  - Compare on validation against spectral L = 8 (from G0's checkpoint).
  - Choose the lowest validation TV; within 1% of it, prefer the larger h (smaller P).
  - About 1 h.
- **S2, other shapes** (ρ = 100, ε = 0.2):
  - Seeds 2 and 3, each with the 6 px and M0 paints: 4 cases.
  - Shapes outside the degree-2 convexity bound are replaced with the next seed. The bound is checked with `gaussianCurvature` on 2000 directions.
  - Per case: a spectral L = 8 solve and ambient solves at h = 60 and at S1's choice.
  - Held-out views at N = 4096, plus the gap on 16 solve views.
  - Rows: constant, spectral, ambient h = 60, ambient at S1's h.
  - About 2.5 h.
- **S3, scale** (seed 1, ε = 0.2, 6 px, ρ = 200):
  - Spectral L = 8, and ambient at h ∈ {60, 120} px and at twice S1's choice. Validation on 24 views.
  - Validity `scale` = ρ, and N limits doubled to keep the same samples per px.
  - λ stays 4.6e-5: the weight of the data term against TV changes with ρ. Whatever S3 finds is a statement at fixed λ.
  - About 2 h.

## Decision rule

- **Spacing rule for M3:**
  - If S1 picks h > 60 and the gain on S2's shapes holds (pooled paired ratio against h = 60 below −1%, with an upper 1-SE bound below 0), adopt S1's h.
  - Otherwise keep h = 60.
- **Units:**
  - If S3's best h is within one sweep step of 2× the ρ = 100 choice, state h as a fraction of shape size.
  - If it is within one step of the ρ = 100 choice itself, state it in px.
  - Otherwise report it as unresolved.
- **The ambient spline stays M3's reference** if, pooled over S2, it is no worse than spectral L = 8 by more than 1% (upper 1-SE bound). Otherwise the T2 result was specific to seed 1, and the dense atlas is compared on S2's shapes before anything is decided.

## Claims the plan depends on

1. Larger h keeps every evaluation inside the active set, and the activation rule works when 5h exceeds the shape.
2. The fit and solve stay well conditioned as P falls toward the polynomial limit, with damping 1e-10 still enough.
3. Seeds 2 and 3 at ε = 0.2 are within the convexity bound, and their views pass the validity filter.
4. G0's and T2's checkpoints can be reused: same keys, views, N and estimator.
5. The solve and the validity options work at ρ = 200 with `scale` = ρ and doubled N, and the radius-100 assumptions in the code (search spans, tolerances, `minN`) are all exposed as options.
6. The cost estimates hold: about 18 min per ambient solve at h = 60, less at larger h; about 2 min per spectral solve.
7. 24 validation views can separate options that differ by about 1%. T2a's paired SEs were 0.9–1.8%.

## Pressure test

A fresh subagent got the plan and the code. Its scripts are in the session scratchpad (`pt-spacing/e1`–`e8`).

| #   | Claim                                                  | Verdict                              | Evidence                                                                                                                                                                                                                                                        |
| --- | ------------------------------------------------------ | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A   | Large h approaches a trivariate quartic (35 functions) | **Broke**                            | The grid has knot planes through the origin, so the limit is piecewise triquartic, C³ across x, y, z = 0: 6 functions per axis, P = 216. It is reached by h ≈ 125–140 at ρ = 100. P for h = 60, 80, 110, 150 is 510, 474, 396, 216.                             |
| A2  | P measures the size of the space                       | **Broke**                            | Effective rank of BᵀB/S (eigenvalues above 1e-8 of the largest) is 159, 106, 70, 50 at h = 60, 80, 110, 150. Spectral L = 8 has 81. At h ≥ 150 identical spaces (h = 150 and 300) give fits 1.2 px RMS apart, so the ridge and damping set what is represented. |
| 1   | Activation works when 5h exceeds the shape             | Survived                             | No misses in 100k rotated surface points for any h, at ρ = 100 and 200.                                                                                                                                                                                         |
| 2   | Conditioning holds as P falls                          | Uncertain at h ≥ 150                 | Cholesky works, but the fit error of the cubic M0 paint grows from 2.7e-7 to 1.9e-5 to 1.6e-3 px at h = 60, 150, 220. A ridge of 1e-15 makes Cholesky fail at h = 150.                                                                                          |
| 3   | Seeds 2 and 3 at ε = 0.2 are convex and pass validity  | Survived                             | min ρ²K is 0.289 and 0.186 (seeds 1–8 are all convex). No failed views out of 80, for both paints. All are L = 2 shapes, a narrow family.                                                                                                                       |
| 4   | Checkpoints can be reused                              | Survived, with a trap                | The keys exist. But solve keys hold neither seed nor ρ, and `cachedSolve` does not fingerprint, so a seed-2 solve under T2's key would silently load seed 1's field.                                                                                            |
| 5   | ρ = 200 is runnable with `scale` = ρ                   | **Broke (code)**                     | `cachedCompare` hard-codes `scale` 100. `minN` and `m0Field` use the constant `RHO`. The M0 paint at ρ = 200 drops 9 of 32 solve views.                                                                                                                         |
| S3  | ρ = 200 tells px from a fraction of shape size         | **Broke**                            | The model is scale-equivariant. ρ = 200 at λ is exactly ρ = 100 at 16λ with a 3 px paint, so h ∝ ρ is guaranteed when λ ∝ ρ⁻⁴ and paint ∝ ρ. S3 would measure λ and paint, not units.                                                                           |
| 6   | Costs                                                  | Survived for S1 and S2; broke for S3 | h = 150 takes about half the time of h = 60. ρ = 200 at h = 60 (P 1445) is about 2.5 h alone.                                                                                                                                                                   |
| 7   | 24 views resolve 1%                                    | Survived for paired h-vs-h           | Paired h45/h60 is +0.58% ± 0.34% and h33/h60 +1.97% ± 0.87%. The SEs the plan quoted were against spectral, and S1 chose on mean TV, which is noisier.                                                                                                          |
| D1  | The S1 and S2 rules are coherent                       | **Broke**                            | S1 may pick an h up to 1% worse, then S2 requires it to be 1% better. If S1 picks 60, S2's two rows are the same.                                                                                                                                               |
| D2  | The units rule is decidable                            | **Broke**                            | For several outcomes both conditions hold at once.                                                                                                                                                                                                              |
| D3  | The 96-view pooled SE                                  | Overconfident                        | 2 shapes × 2 paints on the same views; the between-shape variance is not estimated.                                                                                                                                                                             |
| D4  | The rule for keeping it as reference                   | Lenient and incomplete               | It allows "worse than spectral", does not say which h, and its fallback needs atlas solves that S2 does not run.                                                                                                                                                |

- **Also measured:**
  - Convergence at the 100-step cap is not a concern: solve TV moved 0.01% over the last 20 steps at h = 33, 45 and 60.
  - The local estimator's N dependence is 0.05–0.09% from N = 256 to 2048, so a lower `minN` at larger h does not bias results.

## Revisions after the pressure test

These override the sections above.

- **Background corrected.**
  - The large-h limit is the 216-dimensional piecewise space, reached near h ≈ 125 at ρ = 100.
  - Every row reports the effective rank alongside P.
  - The question "small space or resolution?" is asked through the effective rank, and through damping sensitivity at the largest h.
- **Checkpoint keys** name the shape: `s{seed}-L{L}-e{ε}-{paint}`.
  - T2's and G0's results for seed 1 (L = 2, ε = 0.2, 6 px) are read through an explicit `readStore` (`WF_T2`, `WF_G0`), never by sharing `WF_OUT`.
- **S1, the edge of the sweep** (seed 1, L = 2, ε = 0.2, 6 px, ρ = 100, λ = 4.6e-5):
  - h ∈ {60 (from T2), 80, 100, 125}.
  - At h = 125, also solve with damping 1e-12 and 1e-8. If either moves validation TV by more than 0.3%, h = 125 measures numerics and is excluded from the choice.
  - **Choice:** by the paired validation ratio against h = 60. Take the lowest mean ratio; any h whose mean is within 0.5% of it is a candidate, and the largest candidate wins.
- **S2, other shapes** (ρ = 100, held-out views at N = 4096, gap on 16 solve views):
  - Shapes:
    - seed 2, L = 2, ε = 0.2;
    - seed 3, L = 2, ε = 0.2;
    - seed 1, L = 3, ε = 0.1, a different family. Its convexity is checked before solving, and it is replaced by ε = 0.08 if it fails.
  - Each shape with the 6 px and M0 paints: 6 cases.
  - Per case: spectral L = 8, ambient at h = 60, and ambient at S1's h if that differs from 60.
- **S3, replaced by an equivariance check.**
  - Solve 5 steps at ρ = 200, h = 120, a 12 px paint, λ/16, `wMin` 2, validity `scale` 200.
  - Solve 5 steps of the matching problem at ρ = 100, h = 60, 6 px, λ, `wMin` 1.
  - The first E history should be ¼ of the second, to within 1e-3 relative, with matching TV. This confirms h ∝ ρ at λ ∝ ρ⁻⁴, so there is no need to measure it.
  - `cachedCompare` gets a `scale` argument.
- **S4, λ sweep** (S1's case, validation):
  - λ ∈ {λ₀/4, 4λ₀}, with λ₀ = 4.6e-5. Spectral L = 8, and ambient at h ∈ {60, 80, 100, 125}.
  - Report the best h per λ by S1's rule.
  - This answers whether h is set by λ.
- **Decision rule, revised.**
  - **Spacing:** adopt S1's h if, on each S2 shape (both paints pooled), its paired held-out ratio against h = 60 is ≤ +0.5%, and the mean over the three shapes is below 0. Otherwise keep h = 60.
  - **Reference:** the ambient spline at the adopted h stays M3's reference if, on each S2 shape, its mean paired held-out ratio against spectral L = 8 is ≤ +0.5%.
    - Otherwise the T2 result does not generalize. A follow-up compares the dense atlas on the failing shape before anything else is decided. The atlas is not part of this run.
  - **λ:** if S4's best h differs from S1's at either λ, M3 states h as a function of λ (and ρ, by equivariance). Otherwise M3 states h as a fraction of shape size.
- **Cost:** S1 about 1.3 h, S2 about 6 h, S3 a few minutes, S4 about 2.5 h. Logging and checkpoints as before, with a 5 min trial first.

## Results (finished 2026-11-28)

About 6.5 h of compute in `tests/width_field_spacing_study.test.ts`. The held-out E re-scoring is in the session scratchpad (`vx/rescore.mjs`) and reads only saved checkpoints.

- **S3, equivariance:** confirmed. At ρ = 200, h = 120, a 12 px paint and λ/16, 4E matches the ρ = 100 solve within 2.4e-4 relative, and TV within 4.8e-4, over 6 steps. So h is a fraction of shape size at fixed λρ⁴.
- **S1, the h sweep** (validation TV; paired against h = 60):

  | h           | P   | effective rank | validation TV | vs h = 60     |
  | ----------- | --- | -------------- | ------------- | ------------- |
  | 60          | 510 | 159            | 2.668e-4      | —             |
  | 80          | 474 | 106            | 2.668e-4      | −0.2% ± 0.22% |
  | 100         | 432 | 80             | 2.664e-4      | −0.6% ± 0.43% |
  | 125         | 216 | 60             | 2.674e-4      | −0.6% ± 0.74% |
  | spectral L8 | 81  | —              | 2.747e-4      | +1.8% ± 0.86% |
  - Damping 1e-12 and 1e-8 move h = 125 by 0.00% and 0.01%. Its rank-60 space is a real space, not a numerical artefact.
  - The rule chose h = 125. Every h is within one SE of h = 60, so the sweep is flat over 60–125.
  - A rank of 60 does as well as 159, and both beat spectral's 81. The spline's advantage is neither resolution nor a smaller space. It is the kind of space (smooth in 3D, not in the direction).

- **S2, other shapes, scored on held-out TV** (the plan's metric). Each cell is the mean TV and the paired ratio against spectral:

  | case                    | constant | spectral L8 | ambient h 60             | ambient h 125            |
  | ----------------------- | -------- | ----------- | ------------------------ | ------------------------ |
  | seed 2, L2, ε 0.2, 6 px | 4.958e-4 | 2.825e-4    | 2.715e-4 (−1.5% ± 1.78%) | 2.737e-4 (−2.4% ± 0.54%) |
  | seed 2, L2, ε 0.2, M0   | 4.408e-4 | 2.540e-4    | 2.444e-4 (−2.4% ± 1.36%) | 2.459e-4 (−2.9% ± 0.47%) |
  | seed 3, L2, ε 0.2, 6 px | 5.307e-4 | 3.112e-4    | 3.023e-4 (−1.1% ± 1.47%) | 3.018e-4 (−2.4% ± 0.50%) |
  | seed 3, L2, ε 0.2, M0   | 4.736e-4 | 2.746e-4    | 2.687e-4 (+0.4% ± 2.15%) | 2.688e-4 (−1.2% ± 0.71%) |
  | seed 1, L3, ε 0.1, 6 px | 6.394e-4 | 1.378e-4    | 1.441e-4 (+5.0% ± 0.72%) | 1.419e-4 (+3.3% ± 0.52%) |
  | seed 1, L3, ε 0.1, M0   | 5.496e-4 | 1.359e-4    | 1.406e-4 (+3.9% ± 0.84%) | 1.386e-4 (+2.3% ± 0.57%) |
  - Pooled per shape, h = 125 against spectral:
    - seed 2: −2.7% ± 0.35%;
    - seed 3: −1.8% ± 0.44%;
    - L = 3: +2.8% ± 0.39%.
  - h = 125 against h = 60: −0.4%, −1.0%, −1.5%.
  - L = 3 at ε = 0.1 passed the convexity check, so no ε = 0.08 replacement was needed. All views were valid in every case.

- **Why the L = 3 shape differs:** its solves move the width far from the paint, with mean squared deviation (data) 2.4–3.6 px², against 0.4–0.7 px² on the L = 2 shapes. There λ·data is larger than TV.
  - The ambient spline reaches a lower solve energy E than spectral (6 px: 2.936e-4 at h = 60 against 3.012e-4). It does so by staying closer to the paint (data 3.33 against 3.56 px²), at some cost in TV.
  - Scoring TV alone counts honouring the soft paint target as a loss. On the L = 2 shapes all fields have nearly the same data term, so TV and E agree there.
- **The same results scored on held-out E** (per-view TV + λ·data, the quantity the solve minimizes; paired against spectral):

  | case         | ambient h 60  | ambient h 125 |
  | ------------ | ------------- | ------------- |
  | seed 2, 6 px | −1.9% ± 1.34% | −2.2% ± 0.46% |
  | seed 2, M0   | −2.6% ± 0.93% | −2.3% ± 0.41% |
  | seed 3, 6 px | −1.2% ± 1.24% | −2.0% ± 0.46% |
  | seed 3, M0   | −0.6% ± 1.62% | −1.5% ± 0.55% |
  | L3, 6 px     | −1.4% ± 0.26% | −0.9% ± 0.19% |
  | L3, M0       | −1.9% ± 0.37% | −1.5% ± 0.26% |
  - Pooled per shape, h = 125 against spectral: −2.3%, −1.8%, −1.2%. Against h = 60: +0.2% ± 0.52%, −0.6% ± 0.57%, +0.5% ± 0.10%.
  - **T2 re-scored on E:** ambient against the dense atlas is −2.0% ± 0.24% pooled (it was −2.2% on TV). Per case it ranges from −1.5% to −2.5% against spectral. T2's decision stands under either metric.

- **S4, λ sweep** (validation TV, against h = 60 at the same λ):

  | λ       | h 80          | h 100         | h 125         | spectral L8   | rule's choice |
  | ------- | ------------- | ------------- | ------------- | ------------- | ------------- |
  | 1.15e-5 | +0.1% ± 0.22% | −0.8% ± 0.31% | −0.7% ± 0.37% | +0.5% ± 0.69% | 125           |
  | 4.6e-5  | −0.2% ± 0.22% | −0.6% ± 0.43% | −0.6% ± 0.74% | +1.8% ± 0.86% | 125           |
  | 1.84e-4 | −0.5% ± 0.54% | −0.7% ± 0.75% | −0.4% ± 0.88% | +2.2% ± 0.95% | 125           |
  - Across a 16× range of λ the choice does not move, and the curve over h stays flat to within 1%.
  - The spline's margin over spectral grows with λ.

- **Cost:** h = 125 solves take 4–7 min, against 15–19 min at h = 60.

## Decision rule, applied

- **On held-out TV (as planned):**
  - Spacing: every shape is within +0.5% of h = 60 and the mean is below 0, so **adopt h = 125**.
  - Reference: **fails on the L = 3 shape** (+2.8% ± 0.39% against spectral). The planned follow-up is the dense atlas on that shape.
- **On held-out E (post hoc, after the L = 3 diagnosis):**
  - Spacing: the mean of h = 125 against h = 60 over the three shapes is +0.03%, not below 0, so **keep h = 60**. The L = 3 shape is at +0.5% ± 0.10%, on the bar.
  - Reference: the spline at either h beats spectral on every shape, so **it stays M3's reference**.
- **Under either metric:**
  - The best h is flat over 60–125 px at ρ = 100, within about 1%, and does not depend on λ over a 16× range.
  - h scales with shape size (S3).
  - h = 125 is 3–4× cheaper to solve.
- **Open, for the user:** which held-out metric the rules use from now on. TV alone matches the stated goal of minimal TV(κ_q') from all views, but it penalizes honouring the paint. E is what the solve minimizes. The choice decides the L = 3 reference question and the spacing.

## Decision

Decided with the user, 2026-11-28.

- **From now on, decision rules score held-out E** (per-view TV + λ·data), the quantity the solve minimizes, with held-out TV reported alongside.
- **The ambient spline stays M3's reference discrete solve.** On held-out E it beats spectral L = 8 on every shape tested: two more L = 2 shapes and one L = 3 shape.
- **Spacing: h = 125 px at ρ = 100, i.e. h ≈ 1.25ρ.**
  - This overrides the E rule, which keeps h = 60 because the mean over shapes is +0.03% rather than below 0.
  - Reason: the curve is flat over 60–125 within the noise. h = 125 is within +0.5% of h = 60 on every shape, and its solves are 3–4× cheaper.
  - h scales with shape size at fixed λρ⁴.
- **Not tested:**
  - shapes with detail finer than L = 3;
  - non-radial shapes, and sheets closer together than 5h;
  - meshes.
