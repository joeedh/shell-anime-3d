# Plan: which discrete field representation keeps TV(κ_q') down

Follows the vertex rung (`docs/plans/width-field-vertex.md`, "Results").

That rung found that a Loop vertex field projected onto the mesh, or solved on it, has more
TV(κ_q') than the field it approximates, and that the excess grows under refinement:

- RMS error falls 4–6× per level (about O(h²));
- the excess TV roughly doubles per level (about 1/h).

This rung finds out why, and whether some discrete basis has an excess that shrinks as h
does. The answer decides M3's storage.

## Questions

1. **Overfitting or representation?** Do the vertex solves fit the 32 solve views better than
   the spectral solve does, while losing on held-out views?
2. **Is the O(h²) intrinsic to Loop?** Or does it come from the sphere: the irregular icosphere
   lattice, the S_L parametrization, the 12 extraordinary vertices?
3. **Does a basis with O(h⁴) approximation have a TV excess that shrinks with h?** The
   expectation: the error in w''' is O(h⁴/h³) = O(h), so the excess should be about h.
4. **Does a fairing penalty on Loop control values cut the excess** at an acceptable data
   cost?

## The atlas basis (new)

A cubic B-spline field on an overlapping six-chart cube-sphere atlas, blended by a smooth
partition of unity.

- **Charts:**
  - Chart k ∈ {±x, ±y, ±z} uses equiangular coordinates of the direction d:
    `α = atan(d_i / d_k)`, `β = atan(d_j / d_k)` for d_k of the chart's sign.
  - The chart proper is |α|, |β| ≤ π/4.
  - Each chart is extended to |α|, |β| ≤ π/4 + δ, with δ = 0.2.
  - Equiangular coordinates keep the length distortion within about 1.4× across a face;
    gnomonic coordinates distort by about 3×.
- **Per-chart field:** a uniform tensor cubic B-spline s_k(α, β), with m intervals over the
  extended range, so (m + 3)² coefficients per chart and P = 6(m + 3)².
- **Blend:**
  - `w(d) = Σ_k φ_k(d) s_k(α_k, β_k)`, with `φ_k = g_k / Σ_j g_j`.
  - `g_k = b(α_k) b(β_k)`, where b is a C^∞ bump: 1 for |s| ≤ π/4 − δ, 0 for |s| ≥ π/4 + δ,
    and the standard exp(−1/x) smooth step in between.
  - Every direction is inside some chart proper, so Σ g > 0.
- **Properties:**
  - w is C² everywhere.
  - There are no extraordinary points: cube corners lie inside three overlapping charts.
  - The φ_k have derivatives O(1/δ), independent of h. Since w − w_true = Σ φ_k (s_k − w_true),
    the approximation order is that of the per-chart splines.
- **Sparsity:** a point touches 1–3 charts × 16 coefficients, through the `Basis` interface.
- **Conditioning:** a coefficient whose support lies where its chart's φ is tiny is barely
  determined. Least squares and the solve add a small ridge, `1e-8 · mean(diag BᵀB) · ‖c‖²`,
  and report the change it makes to the data RMS.
- **Evaluation** needs no inversion. It should be much cheaper than the vertex basis's
  2–9 µs; to be measured.

## Fairing for Loop (new)

- **Penalty** `μ ‖Δc‖²` with the umbrella Laplacian on the control mesh:
  `(Δc)_i = c_i − mean of the 1-ring`.
  - It enters the solve as `+ μ cᵀ R c` with R = ΔᵀΔ, and least squares as `BᵀB + μ R`.
  - The solve gets a generic `penalty: { R, weight }` option, which the atlas can reuse.
- **Sweep** μ over 3 values, chosen so the data RMS rises by about 1×, 3× and 10× the
  unpenalized level-3 projection error.

## Experiments

Shapes and views as in the vertex rung:

- `radialSH(100, ε, randomShapeCoeffs(2, 1))` with ε = 0.1 and 0.2;
- 32 solve views, 24 held-out views;
- the local TV estimator at matched N per view (`compareFields`);
- `tailTol: 1e-8` for every discrete basis.

The experiments:

- **R1, the overfitting check.**
  - Re-run the level-2 and level-3 vertex solves for ε = 0.1, with both the 6 px and the M0
    paint.
  - Report TV on the solve views and on the held-out views, for constant, spectral L = 8,
    and vertex L2 and L3.
  - It is overfitting if the vertex solves beat spectral on the solve views and lose on the
    held-out ones; representation if they lose on both.
- **R2, approximation order of the box spline on a flat lattice.**
  - Use the regular three-direction lattice on a periodic flat torus, with spacings h, h/2
    and h/4.
  - Least-squares fit of a smooth periodic f(x, y).
  - Report the RMS error and the max error of the third directional derivative along a line.
  - If the order is 4 here, Loop's O(h²) on the sphere comes from the sphere setup, not from
    the box spline.
  - Also project at Loop level 4 on the sphere (P = 2562), to extend E1's trend.
- **R3, projections against resolution (the decisive one).**
  - Sources: the degree-2 control, the M0 field, and both spectral solutions.
  - Loop at levels 1–4, the atlas at four values of m matched to P ≈ 162, 642, 1350 and 2562,
    and Loop level 3 with the fairing sweep.
  - Report the held-out RMS and TV(projection)/TV(source) against P.
  - Prediction: the atlas excess shrinks about linearly in h ∝ 1/√P; Loop's grows.
  - Least squares uses `sphereDirections(n)` with 2n ≥ 6P samples.
- **R4, solves (conditional on R3).**
  - Run only if some atlas resolution's excess is ≤ 10% on the spectral solutions in R3.
  - Then run E2's four solves with that atlas resolution and the next one up.
  - Run Loop level 3 with the best fairing μ from R3 as well.
  - Report held-out TV against constant and spectral L = 8, and the solve-view TV.

## Decision rule

- **Adopt the atlas as the reference discrete basis** if its R3 excess shrinks with resolution
  and its R4 held-out TV is within 5% of spectral L = 8 at some P ≤ 2600.
- **If fairing does as well on Loop,** keep the mesh-vertex representation, with the penalty
  as part of the method.
- **Otherwise,** record the negative result and the measured orders, and stop before M3.
- **A caveat for M3:** the cube atlas exists only for star-shaped genus-0 shapes. A positive
  result says which approximation order the storage needs. Carrying that to app meshes (UV
  textures, or a manifold spline on a smooth parametrization) is M3's problem.

## Code

- `src/widthfield/atlas.ts`: `AtlasBasis(m, delta)` implements `Basis`, with chart
  coordinates, the bump and the blend.
- `src/widthfield/solve.ts`:
  - a `penalty?: { R: Float64Array; weight: number }` option, which adds to E, to the normal
    equations, and to the line search and evaluation;
  - a `ridge` option on `dataTerm`.
- `src/widthfield/vertexfield.ts`: `umbrellaPenalty(T, P)` returns R = ΔᵀΔ.
- `tests/width_field_atlas.test.ts`:
  - partition of unity;
  - C² across chart transitions (second differences along great circles, as in the vertex
    tests);
  - a fitting-order test (RMS ratio ≥ 10 between m and 2m on a smooth field);
  - an atlas field passes the validity filter.
- The R2 flat-lattice order test goes in `tests/width_field_vertex.test.ts`.
- `tests/width_field_repr_study.test.ts`: R1–R4 under `WF_STUDY`, printing rows as they
  finish.

## Claims the plan depends on

1. Least-squares cubic B-splines in equiangular charts with a smooth blend give O(h⁴) RMS
   error and O(h) error in third derivatives on the sphere.
2. TV(κ_q') of a projection then exceeds the source's by O(h), so the excess shrinks with
   refinement.
3. The box spline (Loop on a regular lattice) has approximation order 4 under least squares
   on a flat periodic lattice, so Loop's O(h²) on the sphere comes from the sphere setup.
4. With 2n ≥ 6P samples and a 1e-8 ridge, BᵀB is well enough conditioned for a dense Cholesky
   at P ≈ 2600, and the ridge changes the data RMS negligibly.
5. A dense Cholesky at P ≈ 2600 and per-view normal-equation assembly are affordable: a few
   seconds per solve step.
6. An atlas field passes the validity filter with `tailTol: 1e-8`. It is C², so H''' may jump
   and the spectrum decays like k⁻⁴, as for Loop.
7. R1's split between solve-view and held-out TV separates overfitting from representation.
8. An umbrella-Laplacian penalty suppresses mesh-scale content more than it suppresses the
   smooth field.

## Pressure test

A fresh subagent ran it with the plan and the code, 2026-11-21. Its scripts are in the session
scratchpad (`reprpt/`). I reran the flat-torus experiment and got the same numbers.

| Claim | Verdict | Evidence |
| --- | --- | --- |
| 1. Least-squares atlas is O(h⁴), with O(h) error in w‴ | **Broken as specified**; holds per chart | See below |
| 2. The TV excess is O(h) | **Broken** | See below |
| 3. The box spline is order 4 on a flat lattice | Survived, but beside the point | See below |
| 4. BᵀB is well conditioned and the ridge is negligible | **Broken** | See below |
| 5. Cholesky at P ≈ 2600 is affordable | Survived | 2.5 s; normal-equation assembly about 3 s per Gauss–Newton step |
| 6. An atlas field passes validity at `tailTol` 1e-8 | Survived | Tail 5.6e-9 at N = 256 |
| 7. R1 separates overfitting from representation | **Broken** | See below |
| 8. Umbrella fairing removes mesh-scale content | **Broken** | See below |
| Implicit: the local TV at validity-chosen, matched N is converged | **Broken** | See below |

Details:

- **Claim 1: the joint fit fails.**
  - Joint least squares fits only the blend. In the overlaps the per-chart splines are nearly
    free and the ridge pulls them to 0.
  - With the bump's large derivatives, that gives w‴ errors 10–40× larger in blend regions
    than in chart cores, and held-out RMS that stalls (8.8e-5, 3.2e-5, 4.2e-5 at m = 7, 12,
    18).
  - Fitting each chart separately on its whole extended chart gives order 4 and an O(h) error
    in w‴.
- **Claim 2: the excess does not shrink, by experiment and in principle.**
  - On a flat torus, tensor cubic RMS falls ×17.5 per doubling, yet TV(w‴) along oblique
    lines stays at 1.10–1.78 for every h.
  - Tensor quartic (C³) goes to 1.000–1.005, quintic to 1.000.
  - On the sphere, with the real metric at N = 4096 and per-chart fits, cubic gives 1.69,
    1.57, 1.52, ≥1.47 at P = 1350, 2646, 5400, 11094. Quartic gives 1.071, 1.013, 1.004 at
    P = 600, 1350, 2646.
  - The plan's reasoning used the wrong derivative. TV(κ′) = ∫|κ″| involves w⁗, and a C²
    basis's jumps in w‴ count in it at O(1) per unit length.
  - Along an oblique line, the staircases from different knot families do not share a sign,
    so the excess never vanishes.
- **Claim 3: true, but it doesn't settle Q2.**
  - The box spline has RMS ×36, 21, 17 per doubling, but its TV(w‴) ratio is constant at
    1.09–4.07.
  - Loop's O(h²) on the sphere comes from the icosphere lattice. Its tangential second
    differences divided by h² double per level and are largest on the 30 icosahedron edges,
    so the lattice map has first-derivative kinks.
  - Tangentially relaxing the lattice restores order 4 (×14–21 per level). The excess still
    does not shrink, because Loop is C².
- **Claim 4: the ridge carries the whole fit.**
  - λ_min / mean diagonal is exactly the ridge (1e-8), so BᵀB is singular apart from it.
  - The ridge raises the data RMS by up to 23×.
- **Claim 7: R1 cannot separate the two.**
  - `tolStep` = 1e-3 px stops a solve while TV is still moving: E1's projections differ from
    their sources by 1e-4 px yet carry 2–4× the TV.
  - Representation is in any case established by claim 2.
- **Claim 8: fairing makes no difference.** The level-3 degree-2 ratio is 12.36 at μ = 0 and
  12.31 at μ = 1e-2, then rises to 17.1. Fairing cannot undo a kinked lattice.
  - The μ units were also inconsistent between least squares and the solve, by λ/S.
- **Implicit: the measurement is not converged.**
  - For a C² field the local TV keeps growing with N: 1.29 → 1.69 over N = 256 → 4096 for
    the cubic atlas at m = 12, while the source changes by 0.1%.
  - Finer bases have fewer samples per cell at the validity N, so they look better than they
    are. That alone could fake "shrinks with resolution".
  - `compareFields`' matched N depends on which fields are in the set (the same field read
    1.47 in one set and 1.25 in another).
  - **The vertex rung's E1 and E2 numbers are therefore underestimates.**
- **Other findings:**
  - Equiangular distortion is 1.73× over a face and 2.52× over the extended chart, not 1.4×.
  - The bump's fourth derivative peaks at 8.9e4 rad⁻⁴ with δ = 0.2. That is harmless with
    per-chart fits and harmful with joint ones.

## Revisions after the pressure test

These override the sections above.

- **Q3 becomes: does a C³ basis (quartic B-splines, order 5) give an excess that converges to
  0?**
  - Any C² basis, Loop included, has an O(1) excess, so M3's storage needs C³.
  - The cubic atlas stays in R3 as the C² control.
- **The atlas** gets a `degree` option (3 or 4): P = 6(m + degree)².
- **Atlas fitting.** Projections fit each chart separately on its whole extended chart, by
  least squares on samples inside it.
- **Atlas solves.**
  - The solve starts from the per-chart fit.
  - A chart-consistency penalty `κλ · mean over overlap samples of (s_j − s_k)²` goes through a
    generic `penalty: { R, weight }` option on the solve. Being in units of the data term, it
    fixes the μ-units problem.
  - A ridge of `1e-8 · mean diag · ‖c − c₀‖²` toward the start replaces the ridge toward 0.
  - κ ∈ {0.1, 1, 10} is chosen on a joint least-squares projection: the smallest κ whose TV
    ratio is within 1% of the per-chart fit's.
- **TV measurement.**
  - `compareFields` gets a fixed-N mode: every field is checked and measured at that N, with no
    N search.
  - R3 and R4 use N = 4096 for every row, which gives ≥ 16 samples per basis cell at the finest
    m.
  - A convergence row at N = 8192 is reported for the finest basis.
  - Only numbers from the same fixed N are compared.
- **Dropped:**
  - Umbrella fairing (Q4).
  - R1: representation is established. The `tolStep` problem matters for R4 and is handled
    there.
  - R2: the pressure test answered it. Its numbers are recorded above.
- **R3, revised.**
  - Quartic atlas at m = 3, 6, 12, 24 (P = 294, 600, 1536, 4704: three doublings of h).
  - Cubic atlas at m = 6, 12, 24.
  - Loop levels 2 and 3, re-measured at N = 4096, to correct the vertex rung's numbers.
  - Sources as before: the degree-2 control, the M0 field, and both spectral solutions, at
    ε = 0.1 and 0.2.
  - Report the RMS and the TV ratio, with a fitted slope of log(ratio − 1) against log h.
- **R4, revised.**
  - Quartic atlas solves at m = 6 and m = 12 for E2's four cases.
  - The solve gets a `minN` option. Atlas solves use N ≥ 51m, the power of two at or above, so
    the objective is resolved.
  - Stop on `tolE` = 1e-6 only (`tolStep` = 0), with the 60-step cap.
  - Report held-out TV at N = 4096 against constant and the spectral L = 8 solve, plus the
    solve-view TV and the stop reason.
- **Decision rule.**
  - **Adopt the quartic atlas as the reference discrete basis** if both hold:
    - its R3 excess on the spectral solutions falls over all three doublings to ≤ 2%;
    - its R4 held-out TV is within 5% of spectral L = 8 at m = 12 or less.
  - **Otherwise,** record the result and stop before M3.
  - **What a positive result means for M3:** the storage must be C³ (quartic B-spline textures,
    a 5 × 5 tap footprint) on a parametrization without first-derivative kinks. Loop, and a
    cubic B-spline over UVs, are both ruled out.

## Results

### R3: projections against resolution

- **Setup.**
  - Fixed N = 4096 for every field.
  - Deviation from the plan: 12 of the 24 held-out views (every other one), to keep the run
    affordable. It still took 2.9 h.
- Each cell is the RMS difference from the source (px) / the TV ratio to the source. "Slope" is
  the fitted slope of log(ratio − 1) against log h. "Min" is the fewest views kept by any field.

| ε | source | source TV | quartic m = 3 | m = 6 | m = 12 | m = 24 | cubic m = 6 | m = 12 | m = 24 | Loop L2 | Loop L3 | slope quartic | slope cubic | min |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0.1 | degree 2 | 2.12e-4 | 3.7e-4 / 1.115 | 2.7e-5 / 1.003 | 7.6e-7 / 1.000 | 2.2e-8 / 1.000 | 1.9e-4 / 1.235 | 1.1e-5 / 1.173 | 6.7e-7 / 1.140 | 1.5e-3 / 2.332 | 2.7e-4 / 3.666 | 3.81 | 0.37 | 12 |
| 0.1 | M0 field | 2.65e-4 | 3.6e-3 / 2.325 | 2.9e-4 / 1.057 | 6.7e-6 / 1.005 | 1.7e-7 / 1.001 | 1.3e-3 / 1.748 | 6.2e-5 / 1.535 | 3.5e-6 / 1.390 | 2.9e-3 / 4.033 | 5.5e-4 / 5.976 | 3.37 | 0.47 | 12 |
| 0.1 | spectral, 6 px | 1.33e-4 | 1.1e-3 / 1.869 | 9.7e-5 / 1.055 | 1.9e-6 / 1.006 | 4.4e-8 / 1.002 | 3.4e-4 / 1.678 | 1.4e-5 / 1.533 | 7.4e-7 / 1.456 | 7.1e-4 / 3.001 | 1.3e-4 / 3.785 | 3.06 | 0.29 | 12 |
| 0.1 | spectral, M0 | 1.32e-4 | 2.3e-3 / 2.823 | 1.9e-4 / 1.116 | 3.7e-6 / 1.009 | 8.1e-8 / 1.002 | 6.4e-4 / 1.963 | 2.6e-5 / 1.738 | 1.4e-6 / 1.626 | 1.7e-3 / 4.252 | 3.3e-4 / 6.671 | 3.22 | 0.31 | 12 |
| 0.2 | degree 2 | 4.78e-4 | 3.7e-4 / 1.053 | 2.7e-5 / 1.002 | 7.6e-7 / 1.000 | 2.2e-8 / 1.000 | 1.9e-4 / 1.086 | 1.1e-5 / 1.060 | 6.7e-7 / 1.043 | 1.5e-3 / 1.533 | 2.7e-4 / 2.029 | 3.12 | 0.51 | 12 |
| 0.2 | M0 field | 4.68e-4 | 7.2e-3 / 2.607 | 5.4e-4 / 1.065 | 1.2e-5 / 1.006 | 2.8e-7 / 1.001 | 2.1e-3 / 1.596 | 8.8e-5 / 1.462 | 4.9e-6 / 1.352 | 3.3e-3 / 2.384 | 6.0e-4 / 3.419 | 3.49 | 0.38 | 12 |
| 0.2 | spectral, 6 px | 2.83e-4 | 2.9e-3 / 2.438 | 2.5e-4 / 1.096 | 5.7e-6 / 1.007 | 1.4e-7 / 1.001 | 1.0e-3 / 2.090 | 4.5e-5 / 1.870 | 2.5e-6 / 1.723 | 2.0e-3 / 2.960 | 3.4e-4 / 3.960 | 3.39 | 0.30 | 12 |
| 0.2 | spectral, M0 | 2.66e-4 | 5.3e-3 / 3.439 | 4.0e-4 / 1.150 | 8.0e-6 / 1.013 | 1.9e-7 / 1.002 | 1.4e-3 / 2.202 | 5.9e-5 / 1.965 | 3.3e-6 / 1.801 | 2.7e-3 / 3.116 | 4.8e-4 / 4.650 | 3.37 | 0.29 | 12 |

- **Convergence row** (ε = 0.1, spectral M0 source, 4 views):
  - quartic m = 24: ratio 1.0025 at N = 4096, 1.0026 at N = 8192;
  - cubic m = 24: ratio 1.6302 at N = 4096, 1.6879 at N = 8192.
- **Reading.**
  - **The quartic atlas converges.** On the four spectral-solution rows its excess falls at
    every doubling, to 0.1–0.2% at m = 24 (below the 2% bar from m = 12 on). The slope is 3.1–3.8.
  - **The cubic atlas plateaus.** Its slope is 0.3–0.5 and it keeps a 35–80% excess at m = 24,
    although its RMS is only 3× the quartic's. Its own TV is not converged in N (1.63 → 1.69),
    consistent with w‴ jumps whose local TV grows with N.
  - **Loop is worse than the vertex rung reported, and worse at level 3 than level 2**
    (1.5–6.7×). This confirms the correction in `width-field-vertex.md`.
  - **The first half of the decision rule holds.**

### R4: quartic atlas solves

- **Setup.**
  - E2's four cases with 32 solve views (`hemisphereViews(32)`), held-out TV on all 24 held-out views at N = 4096.
  - Solve N: 512 at m = 6 and 1024 at m = 12.
  - κ = 0.1 at both m: the joint-LSQ ratios were 1.0585 / 1.0437 / 1.0387 at m = 6 for κ = 0.1 / 1 / 10, against a per-chart ratio of 1.0574, and 1.0048–1.0050 at m = 12.
- Held-out TV, with the change against constant width in brackets:

| ε | paint | constant | spectral L8 | quartic m = 6 | quartic m = 12 | solve-view TV: const / spec / m6 / m12 |
| --- | --- | --- | --- | --- | --- | --- |
| 0.1 | 6 px | 1.73e-4 | 1.31e-4 (−24%) | 1.42e-4 (−18%) | 1.49e-4 (−14%) | 1.73e-4 / 1.30e-4 / 1.30e-4 / 1.25e-4 |
| 0.1 | M0 field | 1.48e-4 | 1.30e-4 (−13%) | 1.42e-4 (−5%) | 1.55e-4 (+4%) | 1.48e-4 / 1.30e-4 / 1.29e-4 / 1.25e-4 |
| 0.2 | 6 px | 4.15e-4 | 2.79e-4 (−33%) | 3.24e-4 (−22%) | 4.39e-4 (+6%) | 4.16e-4 / 2.76e-4 / 2.79e-4 / 2.65e-4 |
| 0.2 | M0 field | 3.66e-4 | 2.61e-4 (−29%) | 3.10e-4 (−15%) | 3.21e-4 (−12%) | 3.67e-4 / 2.61e-4 / 2.64e-4 / 2.49e-4 |

- Every atlas solve stopped at the 60-step cap; none dropped a view. A run took 8.6 min at m = 6
  and 18.5 min at m = 12.
- **Reading.**
  - **The atlas loses on held-out views by 8–19% at m = 6 and more at m = 12.** The second half
    of the decision rule fails.
  - **The cause is overfitting to the solve views, not representation.**
    - On the solve views the atlas ties spectral at m = 6 and beats it by 4–5% at m = 12.
    - The gap between solve-view and held-out TV is about 1% for spectral (P = 81) and grows
      with P: 9–17% at m = 6 (P = 600), 19–66% at m = 12 (P = 1536).
    - R3 showed that the m = 12 atlas represents the spectral solutions within 1% TV on
      held-out views, so a field at least as good as spectral exists in the basis. The solve
      moves away from it toward view-specific structure.
    - Stopping at the step cap did not cause this. Solve-view TV already beats spectral, so
      more steps would only fit the solve views further.
  - **This changes the reading of the vertex rung.** Its vertex solves had P = 162–642 and
    probably overfit as well. A C² basis still has the O(1) excess R3 measured, so Loop stays
    ruled out.

### Decision

- **Not adopted.** Per the rule, stop before M3.
- **What is settled:**
  - M3 storage must be C³ on a kink-free parametrization. Quartic B-splines on the cube-sphere
    atlas qualify; C² bases do not.
- **What is open:** a solve with many free coefficients needs a regularizer, or more views, to
  generalize. The spectral basis gets that for free from its band limit. Candidate next steps:
  - Resample the solve views at every step, so no fixed set can be fitted.
  - Add a penalty that grows with frequency, or a coarse-to-fine solve in m.
  - Start from the spectral solution's projection and measure how far a regularized solve
    moves from it.
