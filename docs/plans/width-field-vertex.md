# Plan: the vertex-field rung

The second rung of the reference ladder in `docs/plans/width-field.md` (Revision 2).

- The field is a scalar per vertex of a mesh, with the Loop subdivision limit as its basis.
- It is solved with the same objective as M1 (`docs/plans/width-field-m1.md`).
- It is measured against the spectral (spherical-harmonic) solutions M1 produced.

The geometry stays the analytic radial shape. Only the field is discretized. Status:
pressure-tested 2026-11-21; "Revisions after the pressure test" at the end overrides the
sections above it.

## Questions

1. **Representation:** can the vertex basis represent the paint and the spectral solutions,
   and how much TV(κ_q') does it add (patch-edge kinks, extraordinary vertices)?
2. **Solve:** does a vertex-field solve reach the spectral solve's held-out TV at a similar
   data residual, and how does that depend on mesh resolution?

## Mesh

- Its own small Float64 triangle mesh type in `src/widthfield/`, not `src/mesh/Mesh`. That
  class stores positions as Float32 and carries app data.
- **First mesh:** a geodesic icosphere at levels 1–3 (42, 162 and 642 vertices). Each vertex
  is moved radially onto the analytic shape, `v_i = R(d_i)·d_i`.
  - It has 12 valence-5 vertices and all others regular.
  - Its triangle areas vary (the earlier pressure test measured an area ratio of 0.65–1.21 on
    the sphere). That only makes the basis resolution uneven; it does not affect
    correctness.
- The Botsch–Kobbelt remesh (Revision 2's second mesh) waits for a later rung. It changes
  mesh quality, not the evaluation machinery built here.

## Basis: the Loop limit

- Control values c_i per vertex. The field is the Loop limit of c on the limit surface S_L of
  the control mesh.
- **The field and the chart are subdivided together:** (x, y, z, c) is one 4D subdivision
  surface. So c is a C² function on S_L, and C¹ at the 12 extraordinary vertices.
  - It is affine-invariant: control values `c_i = a·v_i + b` give a limit `a·S_L + b`
    exactly. That is the main correctness test.
- **Regular patches** (all three corners valence 6): Stam's 12 quartic box-spline basis
  functions over the patch's 1-ring control points.
  - The numbering is pinned by tests:
    - partition of unity;
    - the corner value equals the Loop limit mask (½ centre, 1/12 per neighbour);
    - C⁰ and C¹ across shared edges;
    - affine reproduction.
- **Irregular patches** (one valence-5 corner): local recursive subdivision.
  - Take the patch's 2-ring neighbourhood as a small mesh and subdivide it once. Pick the
    child containing (u, v), and recurse on that child's 2-ring until the child is regular.
  - Each subdivided neighbourhood is cached, so the expected depth is about 1.3.
  - At the extraordinary vertex itself the Loop limit mask gives the value.
  - The result is a sparse weight vector over the level-0 vertices of the neighbourhood.

## Evaluation map: analytic surface → basis weights

- For a surface point p, take its direction d = p/|p|. Find the point of S_L on the ray along
  d, i.e. the patch T and (u, v) with `S_L(T, u, v) ∥ d`.
  - Start from the control triangle the ray hits.
  - Then run Newton on (u, v) with a finite-difference Jacobian.
  - When the iterate leaves the triangle, hop to the neighbour across the crossed edge,
    restarting from the ray's barycentrics in that triangle.
- The weights are the basis values at (T, u, v): `w(p) = Σ_i c_i B_i(T, u, v)`.
- **Why not project onto the control mesh** (the first idea, broken in Revision 2's claim 7):
  - The map from the sphere of directions to a flat triangle is projective per triangle, and
    its Jacobian jumps across edges. A spline in those coordinates is only C⁰ on the surface.
  - Projecting onto S_L instead composes a C² chart with the same scheme's C² field.

## Solve

- `solve.ts` takes a basis interface `{ P, eval(p) → sparse weights }` in place of the
  hard-coded spherical harmonics.
  - The harmonic basis becomes one implementation. The M1 tests must still pass with
    identical numbers.
- **Sparsity:** a view's Jacobian has nonzero columns only for vertices whose basis reaches
  the generating points. The normal equations are assembled on those active columns.
  - P = 642 stays dense for the Cholesky solve (642³/3 ≈ 9e7 flops).
- Everything else is M1 as revised: IRLS, the line search, grid checks every 5 steps, fixed
  N per view, the starting projection, and the held-out set.

## Experiments

- **E1, representation.** Project onto the vertex basis, by least squares on the 800 data
  samples, (a) the M0 analytic field and (b) the M1 spectral solutions (ε = 0.1 and 0.2,
  seed 1, both paints, low λ). Do this at levels 1–3.
  - Report the RMS difference (px) and held-out TV against the spectral field's held-out TV.
- **E2, solve.** The same four problems, solved in the vertex basis at levels 2 and 3.
  - Report held-out TV and data RMS against the spectral L = 8 rows of the M1 study.
- **E3, extraordinary vertices.** Per-view TV against the distance of the view's contour
  from the nearest valence-5 vertex.
- **Sphere checks first:**
  - A field linear in position, `c_i = a·v_i + b`, has a Loop limit linear in S_L. On a
    sphere, S_L is close to but not exactly a sphere, so its TV is small but not zero.
    Report it.
  - Soft thresholding on the sphere with the vertex basis at level 3, against the spectral
    prediction.

## Code

- `src/widthfield/trimesh.ts`: the Float64 mesh, adjacency, valence, the icosphere, and
  placement on a radial shape.
- `src/widthfield/loop.ts`:
  - the regular box-spline patch;
  - the cached recursive subdivision for irregular patches;
  - the limit masks;
  - patch evaluation (sparse weights) and positions on S_L.
- `src/widthfield/vertexfield.ts`: the evaluation map (ray to S_L, Newton with hopping) and
  the vertex basis.
- `src/widthfield/basis.ts`: the basis interface, with harmonic and vertex implementations.
- `tests/width_field_vertex.test.ts`, plus `WF_STUDY=1` cases for E1–E3.

## Claims the plan depends on

1. Stam's regular-patch basis functions, with the numbering fixed by the tests above, are the
   Loop limit on regular patches.
2. The cached local 2-ring subdivision gives the exact limit on irregular patches, at an
   acceptable cost.
3. S_L of an icosphere placed on the shape is star-shaped about the origin for ε ≤ 0.2, so
   the radial map to it is a bijection.
4. The composed field w(d) is C² except at the 12 extraordinary points, where it is C¹. So
   the Jacobian kinks of control-mesh projection are gone.
5. Ray inversion (Newton with hopping) converges everywhere, including next to extraordinary
   vertices, where the patch parametrization is badly scaled.
6. The Danskin linearization and the validity filter work unchanged with this field.
7. Vertex fields give finite TV(κ_q'): κ_q is continuous, and κ_q' jumps where a contour
   crosses a patch edge, like the B-spline texels of M0 step 3.
8. Field evaluation costs a few µs, so a vertex solve costs about the same as an L = 8
   harmonic solve.
9. As the level rises, the vertex solve's held-out TV approaches the spectral solve's, or
   plateaus at a level the patch-edge kinks explain.

## Pressure test

Run 2026-11-21 by a fresh subagent with this plan, the code, and the M1 plan's revisions and
results, but not the math doc or my reasoning. Results are marked M (measured) or R
(reasoned). Its scratch code is in the session scratchpad (`vxpt/`).

**Its scratch Loop evaluator:**

- Icosphere and local meshes carrying weight vectors.
- The regular box spline, derived from exact lattice subdivision plus the limit mask, by
  fitting an interpolating quartic. The residual at all 1/32 dyadic points is 2.8e-16.
- Cached recursive evaluation for irregular patches.
- Validation: matches global subdivision plus limit masks to 7e-14 at 12,240 dyadic points
  (9,180 of them on irregular patches).

| #   | Claim                                                     | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Plan change                                                                    |
| --- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 1   | Box-spline numbering pinned by the tests                  | **Survived, but two of the tests are weak (M).** Partition of unity and the corner mask pass 7 wrong permutations. C⁰ and C¹ with random control values, and affine reproduction on a planar lattice, catch all of them. `c = a·v + b → a·S_L + b` is tautological when S_L comes from the same code.                                                                                                                                                             | Derive the box spline by lattice subdivision; test against global subdivision. |
| 2   | Local subdivision exact at acceptable cost                | **Survived (M).** A 1-ring (n + 6 points) is enough at every level. The mean depth is 1.12; points next to an extraordinary vertex reach depth 38.                                                                                                                                                                                                                                                                                                                | 1-ring neighbourhoods.                                                         |
| 3   | S_L star-shaped                                           | **Survived (M).** The minimum cos(normal, radial) is 0.999, 0.986 and 0.947 at ε = 0, 0.1 and 0.2. The largest gap from S_L to the analytic surface at ε = 0.2 is 13.6, 4.0 and 1.06 px at levels 1–3.                                                                                                                                                                                                                                                            | None.                                                                          |
| 4   | C² except C¹ at the 12 vertices                           | **True, but it hides the real problem (M/R).** The valence-5 subdivision matrix has eigenvalues 1, 0.4522 (×2), 0.2045, 0.1727 (×2), 0.125 (×5), … So                                                                                                                                                                                                                                                                                                             | w'''                                                                           | grows like r^−0.79. Measured | w''' | along a great circle through such a vertex: 58 → 5,100 per rad³ as the offset shrank from 0.1 to 2e-4 rad. It stays bounded (55–90) at 0.05 rad. Away from the 12 vertices the composed field is C², so the argument against control-mesh projection holds. | A known limitation: a view whose contour crosses such a vertex has unbounded true TV. |
| 5   | Newton with hopping converges everywhere                  | **Broke (M).** Within 1e-3 rad of an extraordinary vertex at ε = 0.2, 18–74% of directions fail. Restarting from the ray's barycentrics 2-cycles between triangles. Clip-and-transfer hopping with a finite-difference step scaled to the corner distance gives 0 failures down to 1e-10 rad, in ≤ 14 iterations and ≤ 4 hops. Inversion must converge to about 1e-14.                                                                                            | Clip-and-transfer hopping; scaled or analytic Jacobian.                        |
| 6   | Danskin and the validity filter unchanged                 | **Survived (M).** `checkView` passes: N = 1024, tail 3–6e-11. But the analytic paint resolves at 512, so the two bases get different N.                                                                                                                                                                                                                                                                                                                           | Same N for both bases.                                                         |
| 7   | Finite TV(κ_q')                                           | **Broke as a measurement (M).** The spectral estimator (`curveTV`, K = 0.4 N) inflates a κ' jump by 2.86–4.13× from N = 256 to 4096. That is log-N growth, so it never converges. A Gibbs-free estimator (local finite differences on H: 4th-order H' and H'', 2nd-order H''') matches the spectral one on smooth fields to 3 digits.                                                                                                                             | A local-difference TV for vertex fields, in the solve and in reports.          |
| 8   | A few µs per evaluation, cost like L = 8                  | **Broke (M).** Unoptimized: 8–10 µs per evaluation against 0.67 µs for `shEval(8)`. One support point takes 11 ms and one `checkView` 23 s. Brute-force point location costs 21 µs. Solves would run 10–20× slower than M1.                                                                                                                                                                                                                                       | Warm starts, an analytic Jacobian, hierarchical point location; measure first. |
| 9   | Vertex TV approaches spectral, or plateaus at patch kinks | **Broke for E1 (M).** ε = 0.2, M0 paint, least squares on 800 samples, 12 views. The projected field's TV is 2.1–2.3× the analytic paint's at levels 1–2 and 3.0–3.2× at level 3, at fit RMS 4.7e-2, 3.3e-3 and 9.8e-4 px. That is 4–5× the constant baseline. Per-view ratios do not correlate with the distance to an extraordinary vertex. Likely cause (R): TV weights content as k⁴, so a 1e-3 px residual at the mesh scale outweighs the paint's own w'''. | E1 is a diagnostic; more data samples.                                         |

Unstated dependencies it found:

- **Loop's original β.** Warren's β(5) = 3/40 gives unbounded curvature at valence 5.
- **A point-location structure** for the starting triangle.
- **An inversion tolerance near machine precision.** `newtonMax2` takes finite-difference
  Hessians with h = 1e-4, and the solve's grid-versus-warm check tolerates only 1e-9 px.
- **A TV estimator that converges for C² fields.**
- **Matched N** across bases.
- **Enough data samples.** At level 3 there are 800 samples for 642 unknowns, and BᵀB has
  condition 237.
- **Saved M1 coefficients.** E1(b) needs them, and the M1 study does not save them.

## Revisions after the pressure test

These override the sections above.

- **Loop's original β:** `β_n = (1/n)(5/8 − (3/8 + ¼ cos(2π/n))²)`. Local neighbourhoods are
  1-rings.
- **The regular box spline** is derived at load time from exact lattice subdivision plus the
  limit mask, by fitting the 15-coefficient quartic, not transcribed from a table.
  - Tests: against global subdivision plus limit masks at dyadic points, on regular and
    irregular patches.
  - Tests: C⁰ and C¹ across shared edges with random control values.
  - Partition of unity.
- **Ray inversion:**
  - Point location descends the icosphere hierarchy.
  - Newton on (u, v), using the box spline's analytic derivatives on regular patches and a
    corner-distance-scaled finite-difference step on irregular ones.
  - A step that leaves the triangle is clipped at the edge and carried into the neighbour's
    (u, v).
  - Converged at 1e-14 relative.
  - Warm-started from the previous evaluation's patch when the caller passes a hint (the
    support search's evaluations are consecutive and close).
- **TV estimator:** `curveTV` gets a `local` mode: 4th-order central differences for H' and
  H'', 2nd-order for H'''.
  - The solve linearizes with the same stencils, which are linear in H.
  - Every vertex-rung comparison uses `local` for both bases, at the same N per view (the
    larger of the two bases' validity N).
  - M1's spectral mode stays the default, so M1's tests and numbers do not change.
  - New test: a synthetic H with a jump in H''' has a local TV that converges in N, and a
    spectral TV that does not.
- **Validity filter:** H''' may jump for a vertex field, so H's spectrum decays like k⁻⁴, not
  exponentially. The `spectrum` tolerance becomes an option: 1e-10 for harmonic fields, 1e-8
  for vertex fields. A hull-bridging kink (k⁻²) still fails it by orders of magnitude.
- **Extraordinary vertices** are a known limitation (|w'''| ∝ r^−0.79). E3 reports the per-view
  TV against the contour's distance to them, expecting weak correlation at N ≤ 2048.
- **E1 is a diagnostic,** not a representation test.
  - Least squares on `sphereDirections(2000)` (4000 samples, about 6 per vertex at level 3).
  - RMS reported on held-out directions.
  - Expected: TV 2–3× the analytic paint's, rising with level. The k⁴ amplification of
    mesh-scale residual is the mechanism to test, by also projecting a field with no
    content at the mesh scale.
- **E2:** the M1 spectral L = 8 solves are re-run inside the vertex study, so their
  coefficients are kept.
  - Vertex solves at levels 2 and 3 with 4000 data samples.
  - Before E2, measure the per-evaluation cost after the optimizations.
  - If a level-3 solve projects to more than an hour, run level 2 only and say so.

## Implementation notes

- **Files:**
  - `src/widthfield/trimesh.ts`: icosphere hierarchy and point location.
  - `src/widthfield/loop.ts`: Loop limit evaluation (box spline, local recursion, `globalSubdivide` as the reference).
  - `src/widthfield/vertexfield.ts`: `VertexBasis` and ray inversion.
  - `src/widthfield/basis.ts`: the `Basis` interface and `shBasis`.
- **The solve takes a `Basis`.** Jacobian columns are sparse: only the vertices the generating points touch.
  - Options `derivatives: "spectral" | "local"` and `tailTol`.
  - `compareFields` evaluates several fields at matched N per view.
- **Loop evaluation is exact to rounding:**
  - box-spline fit residual 2.8e-16;
  - local evaluation against global subdivision at dyadic points, 4.4e-16 on both regular and irregular patches.
- **Ray inversion needed one more fix than the plan.** A ray within about 1e-10 of a valence-5 vertex stalled: 60 iterations, 2.3e-3 direction error.
  - Cause: the Loop parametrization is singular at an extraordinary corner. Distances shrink by λ = 0.452 per level while the parameter halves, so ∂S/∂(u, v) → 0 there.
  - A control vertex's limit point is also not on its own ray, so the ray-plane start can land on the corner.
  - Fix:
    - start no closer than 1e-3 (in barycentrics) to an extraordinary corner;
    - on failure, retry from the centroids of the triangles around the start.
  - Worst direction error after the fix is 9.7e-15, from 500 random directions plus 480 directions 1e-2…1e-10 from the 12 vertices. No failures.
- **Cost of `weights()` at level 2, after removing allocations from the hot path:**
  - 2.1 µs warm, along a search;
  - 7–9 µs cold;
  - the harmonic basis at L = 8 takes 0.67 µs.
  - A level-2 solve with 8 views and 1000 samples took 135 s (21 steps); the spectral L = 8 solve on the same problem took 46 s.
- **The M1 numbers are reproduced to rounding, not bit for bit.** The data gradient and field evaluation now sum in a different order, which shifts E by about 1e-7 relative per step.
  - On the quick soft-threshold test, that moved the `converged-step` stop from step 10 to step 11: s 0.5033 → 0.5031, against the predicted 0.5.
- **Local versus spectral TV on harmonic fields agrees to about 0.4% at N = 256 and 0.02% at N = 1024.** So the switch to `local` changes nothing for smooth fields, which is the point.

## Results

Run 2026-11-21: `WF_STUDY=1 npx vitest run tests/width_field_vertex_study.test.ts`, 2.7 h.

Setup:

- Shape `radialSH(100, ε, randomShapeCoeffs(2, 1))`.
- 32 solve views (`hemisphereViews(32)`), 24 held-out views (`rotatedViews(24, 7)`).
- 4000 data samples; λ = 4.6e-5.
- Every TV is the local estimator, on the held-out views, at matched N per view. All 24 views were valid for every field in every row.
- Levels 1, 2 and 3 have 42, 162 and 642 control vertices.

### E1: least-squares projection onto the vertex basis

Each cell is the held-out RMS error in px, then TV(projection) / TV(source).

| ε   | source                        | source TV | level 1       | level 2       | level 3       |
| --- | ----------------------------- | --------- | ------------- | ------------- | ------------- |
| 0.1 | degree-2 field (control)      | 2.09e-4   | 5.5e-3 / 1.31 | 1.5e-3 / 1.56 | 2.7e-4 / 2.21 |
| 0.1 | M0 field                      | 2.55e-4   | 3.0e-2 / 2.40 | 2.9e-3 / 2.64 | 5.5e-4 / 3.78 |
| 0.1 | spectral solution, 6 px paint | 1.31e-4   | 9.6e-3 / 1.68 | 7.1e-4 / 1.66 | 1.3e-4 / 1.96 |
| 0.1 | spectral solution, M0 paint   | 1.29e-4   | 1.7e-2 / 2.13 | 1.7e-3 / 2.59 | 3.3e-4 / 3.74 |
| 0.2 | degree-2 field (control)      | 4.70e-4   | 6.0e-3 / 1.11 | 1.5e-3 / 1.17 | 2.7e-4 / 1.41 |
| 0.2 | M0 field                      | 4.52e-4   | 4.7e-2 / 1.87 | 3.3e-3 / 1.93 | 6.0e-4 / 2.58 |
| 0.2 | spectral solution, 6 px paint | 2.79e-4   | 3.4e-2 / 2.13 | 2.0e-3 / 2.03 | 3.4e-4 / 2.37 |
| 0.2 | spectral solution, M0 paint   | 2.61e-4   | 4.2e-2 / 2.40 | 2.7e-3 / 2.42 | 4.8e-4 / 3.25 |

- **The prediction holds, and refinement makes it worse.** Projections have 1.1–3.8× the source's TV, rising with level.
  - The RMS error falls 4–6× per level, roughly O(h²).
  - The excess TV (ratio − 1) roughly doubles per level, about 1/h. That is what an O(h²) residual whose third derivative carries into κ' predicts: h²/h³.
- **The degree-2 control shows the same growth** (excess 0.31 → 0.56 → 1.21 at ε = 0.1). It has no content at any mesh scale, so the excess comes from the basis's own mesh-scale residual, not from detail in the source.

### E2: solves

Held-out mean TV. The constant baseline is the paint's mean over the data samples.

| ε   | paint    | constant | spectral L = 8 | vertex level 2 | vertex level 3  |
| --- | -------- | -------- | -------------- | -------------- | --------------- |
| 0.1 | 6 px     | 1.73e-4  | 1.31e-4 (−24%) | 1.65e-4 (−5%)  | 1.68e-4 (−3%)   |
| 0.1 | M0 field | 1.48e-4  | 1.29e-4 (−13%) | 2.14e-4 (+45%) | 3.01e-4 (+103%) |
| 0.2 | 6 px     | 4.16e-4  | 2.79e-4 (−33%) | 3.76e-4 (−10%) | 4.06e-4 (−2%)   |
| 0.2 | M0 field | 3.66e-4  | 2.61e-4 (−29%) | 3.74e-4 (+2%)  | 4.63e-4 (+27%)  |

How the vertex solves ran:

| ε   | paint    | level 2                                             | level 3                                     |
| --- | -------- | --------------------------------------------------- | ------------------------------------------- |
| 0.1 | 6 px     | 17 steps, converged-step, data RMS 0.16 px, 5.0 min | 16 steps, converged-step, 0.13 px, 3.6 min  |
| 0.1 | M0 field | 38 steps, converged-step, 1.07 px, 14.5 min         | 51 steps, converged-step, 1.16 px, 14.8 min |
| 0.2 | 6 px     | 36 steps, converged-step, 0.33 px, 7.5 min          | 41 steps, converged-step, 0.05 px, 4.8 min  |
| 0.2 | M0 field | 60 steps, max-iterations, 1.10 px, 25.8 min         | 60 steps, max-iterations, 1.16 px, 18.8 min |

- **The vertex basis loses to the spectral basis in every row.** It never matches the spectral L = 8 solve.
  - With the M0 paint it is worse than a constant width at both levels, because the paint's own projection already starts 2.6–3.8× above it (E1).
  - Level 3 is worse than level 2 everywhere, so refining the mesh does not converge toward the spectral result.
- **The solve does improve on the plain projection.** For example, at ε = 0.1 with 6 px paint, projecting the spectral solution to level 2 gives 2.2e-4 and the level-2 solve 1.65e-4.
- **Open question: overfitting or representation?** The solve views' TV was not recorded, so this run cannot say whether the vertex solves overfit the 32 solve views (162 or 642 unknowns, against 81 for L = 8) or the basis simply cannot represent a low-TV field. E1's control suggests representation is at least part of it.
- The two ε = 0.2 M0 solves stopped at the 60-step cap.

### E3: extraordinary vertices

- The per-view ratio TV(level-3 solve) / TV(spectral solve) against the angle from the contour great circle to the nearest valence-5 vertex has Spearman ρ = −0.07 over 96 views (4 solves × 24 views): no correlation.
- Median ratio by distance:

| distance (rad) | views | median ratio |
| -------------- | ----- | ------------ |
| 0–0.02         | 12    | 1.30         |
| 0.02–0.05      | 20    | 1.82         |
| 0.05–0.1       | 16    | 1.41         |
| 0.1–0.2        | 32    | 1.65         |
| 0.2–1          | 16    | 1.28         |

- The weak correlation was expected. The vertex basis's excess TV is spread over the regular patches, not concentrated at the 12 extraordinary vertices.

### What this means

- **A Loop vertex field fitted or solved for directly is not a good reference basis for this objective.** Its approximation residual is O(h²) but enters κ' through a third derivative, so its TV excess grows as the mesh is refined.
- **Possible ways forward, untested:**
  - A basis with higher approximation order on the sphere, which would need O(h⁴) error for the excess to shrink with h.
  - A fairing penalty on the control net that suppresses mesh-scale content.
  - A solve that records the solve views' TV, to separate overfitting from representation.

### Correction (from the representation rung's pressure test)

- **The local TV of a C² field keeps growing with N:** 1.29 → 1.69 over N = 256 → 4096 for
  one cubic field.
- **These results were measured at validity-chosen N** (mostly 256), so they understate the
  vertex basis's excess. The conclusion stands and is if anything stronger.
- **Re-measured numbers at N = 4096 are in `docs/plans/width-field-representation.md`.**
- **Loop's O(h²) on the sphere comes from first-derivative kinks in the icosphere lattice,**
  largest on the 30 icosahedron edges.
- **Loop is C², so even a relaxed, order-4 lattice leaves an excess that does not shrink.** The
  first two "ways forward" above are superseded: higher order alone is not enough, and the
  pressure test found that fairing does not help.
