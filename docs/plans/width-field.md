# Plan: solved, higher-order width field

Math and status tags are in `docs/width-field-math.md`. This plan turns it into a solver and a
shader-side field. Written 2026-11-20.

## Decisions (from the design discussion)

- Target: piecewise-linear outline curvature κ_q (κ_q'' = 0 except at breaks). Quadratic and
  cubic κ_q come later, with the same machinery.
- The field is **solved**, higher order than the bilinear paint map, and stored separately from
  it. The paint map stays the artist's input.
- κ_q is continuous by default. Breaks (isolated κ_q jumps) come from a threshold on the solve,
  or from a user-marked break field.
- The painted width is a soft target (data term `λ‖w − w_paint‖²`), not a hard constraint.
  Confirmed 2026-11-21.
- **Energy: total variation of κ_q'** (an L1 penalty on the jumps of κ_q'), not `∫κ_q''²`.
  Confirmed 2026-11-21. It favours piecewise-linear κ_q with few kinks, stays finite where
  κ_q'' is a delta, and the break field reuses it. For the later targets the same form applies
  one derivative up (total variation of κ_q'' for piecewise-quadratic κ_q).
- View-dependent width (`R·G`, `R·B` mixed per view) is deferred. M0 and M1 solve a single
  scalar field; the two-field solve is revisited after M1.

## Claims the plan depends on

Each is to be attacked by the pressure test.

1. The outer edge is, to first order, the base silhouette offset by `w` along its normal; the
   error is O(|∇r|²).
2. `κ_q = κ/σ − (a·h'' − h'·a')/σ³` and, for small h, `κ_q ≈ κ − κ²h − h''`. The small-h form
   is accurate enough for the widths and curvatures this app uses.
3. The view-to-surface identity `∫∫ f ds dD = ∫_S ∫_θ f·|S·D| dθ dA` holds for general surfaces.
4. Field degree along a contour = degree of κ_q + 2; C² gives continuous κ_q.
5. κ_q'' is affine in the field coefficients, so the objective is a convex least-squares problem.
6. A bilinear paint map gives corners in the outline at texel edges.
7. The base silhouette's κ'' can be computed well enough from the reference surface to be the
   constant term of the solve. (Math doc marks this open: it needs 4 surface derivatives.)
8. A solved field reduces the view-averaged `∫ κ_q''²` compared with the raw paint map, on
   shapes where the geometry term is not dominant.

## Milestones

- **M0, test bed on analytic shapes (CPU, orthographic).**
  - Sphere, ellipsoid, torus with analytic UV; fields as tensor B-splines in (u, v).
  - For sampled views, build the exact outer edge as the boundary of the union of discs
    (brute force, no formula), then measure κ_q and `E = Σ ∫ κ_q''² ds`.
  - Checks claims 1, 2, 3, 6 and gives the baseline E for constant, bilinear and smooth fields.
  - Output: `tests/width_field.test.ts` and a short results table in the math doc.
- **M1, the linear solve.**
  - Assemble A and b over (view, contour point) samples, solve by CG with the data term.
  - Decide the geometry-term question (claim 7) with M0's numbers: exact (analytic shapes),
    smoothed reference surface, or dropped.
  - Checks claims 5 and 8.
- **M2, breaks.**
  - IRLS for an L1 penalty on κ_q''; threshold the result into break curves.
  - A break field the user can paint, which relaxes C² to C¹ there.
- **M3, field storage and sampling.**
  - A second texture in the paint map's UV space, sampled with a cubic B-spline in the shader.
  - Resolve how UV stretch is handled (smoothness is measured on the surface, not in UV).
  - `targetWidthPx` and `envRadius` read the solved field; tests for matching WGSL and TS.
- **M4, UI and ops.** A Solve Width Field op next to Solve Correction; a display of the solved
  field and the break field.

## Pressure test

Run 2026-11-20 by a fresh subagent that had this plan and the code but not the math doc. Its
numbers are its own; I have not re-run its scripts (they are in the session scratchpad).

| Claim                                 | Result                                                                                                                                                                               | Plan change                                                                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| 1 offset by w, error O(\|∇r\|²)       | **Broke.** Error is `R·w₁²/2` (R = radial radius of curvature, w₁ = width gradient along the view). A 3–5 px ramp over 10–25 px adds 1–3 px and moves the generating point 10–25 px. | The field is sampled at the generating point p*(view), not the contour point. M0 measures this.          |
| 2 small-h formula                     | **Broke for κ_q''.** κ_q error 1–4% on mild shapes, κ_q'' error 17–76%, over 150% on tight shapes. Swallowtails where κh < −1.                                                       | Solve uses the exact envelope model. Concave swallowtail samples handled separately.                     |
| 3 view-to-surface identity            | **Half right.** It holds for 3D contour length; screen length needs the factor λ = sin φ. It counts hidden contour.                                                                  | Identity restated for 3D length; weights carry λ; visible parts only.                                    |
| 4 degree = κ_q degree + 2             | **Uncertain.** Holds only in screen arclength. UV speed, foreshortening, and the piecewise-linear UV map break it.                                                                   | Reworded as the field's own contribution; the objective is a least-squares compromise.                   |
| 5 affine, convex                      | **Broke beyond first order.** Generating-point gain, `√(1−h'²)`, `h·h''` and the arclength are nonlinear in w. Also w > 0.                                                           | Gauss–Newton with bounds, not plain CG.                                                                  |
| 6 bilinear gives corners              | **Half right.** A peak of h gives an arc (κ_q bump about 1/w), a valley gives a true corner.                                                                                         | Claim reworded in the math doc; both are κ_q discontinuities.                                            |
| 7 base κ'' from the reference surface | **Broke for meshes.** Curvature noise is about 80× the κ'' signal even on an exact sphere; butterfly is only C¹.                                                                     | Geometry term on analytic shapes only; dropped on meshes.                                                |
| 8 solved field reduces E              | **Uncertain.** The raw-paint baseline is infinite or ill-defined at corners; the gain is limited by claim 2's error.                                                                 | M0 measures E against a finite baseline (constant width, smooth bilinear-free reference), not raw paint. |

Unstated dependencies the test found, now in the plan:

- The app's width is view-dependent (`R·lerp(G, B, 1 − |D·f|)`). A single scalar field cannot
  represent it. Proposal: solve for the two fields `R·G` and `R·B`, mixed per view.
- Orthographic, constant pixel size. Perspective is out of scope until M0 works.
- The UV map is piecewise linear per original triangle, so a C² field in UV is not C² on the
  surface. M3's representation is at risk and is decided after M0.
- Only visible outer silhouette counts: inner contours and occlusion are out.

## Revised milestones

- **M0** now also: builds the outline by brute-force union of discs, with the field sampled at
  p*(view); quantifies the first-order model error and the small-h error on the test shapes;
  uses analytic shapes with the exact base κ''.
- **M1** is Gauss–Newton on the exact envelope model with a positivity bound, over visible
  contour samples. No geometry term on meshes.
- **M3** representation is undecided: a UV texture inherits the UV map's kinks. Alternatives to
  weigh after M0: a field on the smooth reference surface, or a texture plus a UV-smoothness
  requirement.

## Revision 2: vertex-field reference (not yet pressure-tested)

Decision: build everything first on a **vertex-defined field** over a near-isometric mesh, to
remove UV distortion. It becomes the reference that later UV and poor-tessellation corrections
are measured against.

- **Reference shape:** analytic and C^∞, a radial perturbation of the sphere,
  `R(x) = 1 + ε·Σ a_lm Y_lm(x)` (or Gaussian bumps). Not Perlin noise, which is only C¹/C² and
  cannot give the base κ''. ε is a knob: ε = 0 is a sphere with a hand-solvable answer.
- **Geometry stays exact.** Mesh vertices lie on the true surface; the outline and the base
  silhouette κ'' are computed from the analytic surface. Only the field is discretized.
- **Reference ladder:**
  1. spectral field `w = Σ c_lm Y_lm` on the analytic shape (mesh-free truth);
  2. vertex field on a near-isometric mesh;
  3. UV field and poorly shaped meshes (later).
- **Mesh quality:** minimizing area variance alone is not enough (sliver triangles, shear).
  Aim for uniform area and equilateral shape.
  - First mesh: subdivision connectivity (geodesic sphere projected onto the shape), which has
    exactly 12 valence-5 vertices, the minimum on a sphere topology (Σ(6 − valence) = 12).
  - Second mesh: Botsch–Kobbelt isotropic remeshing (split, collapse, flip, tangential
    smoothing), with the re-projection step replaced by Newton projection onto the analytic
    implicit surface, `x ← x − f∇f/|∇f|²`. Valence regularization leaves more than 12
    irregular vertices, so comparing it with the geodesic mesh measures the effect of extra
    irregular vertices.
  - Start meshes for the remesher: a projected geodesic sphere for radial shapes; marching
    cubes of a smooth implicit `f(x) = 0` for shapes that are not radial graphs (torus,
    Gaussian blobs). Neither marching cubes nor remeshing exists in the repo yet.
- **Vertex-field basis:** a subdivision limit basis (Loop: C² except C¹ at the 12 irregular
  vertices). Shader evaluation is deferred; M0 and M1 are CPU only.
- **Open:** how the solved field is later resampled for the shader (a dense tessellation
  baked from the vertex field, or limit-function evaluation).

## Revision 2: pressure test

Run 2026-11-20 by a fresh subagent with the plan and the code, not the math doc or my reasoning.
"Measured" means its own scripts (session scratchpad: `expA.mjs`..`expE.mjs`, `remesh.mjs`); I
have not re-run them. The plan never defined ε; the agent used the sup-norm of
`Σ a_lm Y_lm` (ε = maximum radial deviation) and L = highest degree. Seeds were random, so the
numbers are indicative.

| #   | Claim                                                              | Result                                                                                                                                                                                                                                                                                                                                                                                    | Plan change                                                                                                                                                                                                     |
| --- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 12 valence-5 vertices is "the minimum"                             | **Broke (wording).** Σ(6−v) = 12 is a constant, not a minimum count. Four valence-3 vertices also satisfy it.                                                                                                                                                                                                                                                                             | Say "valence 5 is the mildest irregularity", not "minimum".                                                                                                                                                     |
| 2   | Projected geodesic sphere is near-isometric on a perturbed shape   | **Broke (measured, icosphere level 4).** Area / mean area 0.65–1.21 on the plain sphere; 0.31–1.87 at ε = 0.3, L = 4; 0.26–2.64 at ε = 0.3, L = 8 (worst triangle quality 0.55–0.60).                                                                                                                                                                                                     | Treat it as an unoptimized start. Always run the remesher, or keep ε ≤ 0.1 and L ≤ 4. Use an area-balanced icosphere for ε = 0.                                                                                 |
| 3   | Newton projection converges in the remesh loop                     | **Survived (measured).** Mean 1.2–1.4 iterations, max 5, no failures over 23k–50k projections.                                                                                                                                                                                                                                                                                            | none                                                                                                                                                                                                            |
| 4   | Botsch–Kobbelt leaves more than 12 irregular vertices              | **Survived (measured).** 12 → 124–364 (16–24%), valences 5–7. Shape quality improves at ε = 0.3 (worst 0.62 → 0.72). At ε = 0.1 area cv got worse (0.155 → 0.21).                                                                                                                                                                                                                         | State which metric the remesh must beat. Tighten the edge-length window or weight smoothing by area if uniform area matters.                                                                                    |
| 5   | The shape family gives a usable base silhouette (convex or benign) | **Broke (measured), the biggest finding.** K > 0 everywhere only for ε ≲ 0.24 (L = 2), 0.10–0.14 (L = 3), 0.06 (L = 4), 0.026 (L = 6). At ε = 0.3, L = 4, 30–37% of the area has K < 0. The outer outline has concave corners (T-junctions of contour branches, slope jump about 0.2) in 12/60 views at ε = 0.1, L = 4, and 38/60 at ε = 0.3, L = 4.                                      | M0 uses convex shapes only (L ≤ 2, or ε under the measured bound). A per-view validity filter drops views with corners, cusps or K < 0 on the contour, and the dropped fraction is reported.                    |
| 6   | Loop limit basis (C², C¹ at irregular vertices) is enough          | **Continuity survived (reasoned); "enough" broke.** C² piecewise quartic has `h'''` jumping at patch edges, so `h''''`, hence κ_q'', has a delta at every edge a contour crosses. The math doc's cubic-along-the-contour target is not reachable with a quartic regular patch. At valence-5 vertices the second derivatives are discontinuous (reasoned, not run).                        | The energy cannot be `∫κ_q''²` over the whole contour. See "Energy definition" below.                                                                                                                           |
| 7   | Exact geometry plus a vertex field can be evaluated at p*          | **Uncertain, probably broke as written (reasoned).** The Loop limit surface is not the analytic surface (it shrinks by O(h²)). p* is an analytic-surface point, so a map analytic surface → mesh domain is required. Radial projection onto the flat triangle has a Jacobian jump at mesh edges, which brings back the kink problem of the UV map.                                        | Specify the map: closest point or normal ray onto the Loop limit surface. Test that the pulled-back h has continuous h'' across mesh edges.                                                                     |
| 8   | The spectral field is the reference for the vertex field           | **First half survived, second uncertain.** It is a function of x/\|x\|, so mesh-free (reasoned). "Vertex field = samples of w" is only quasi-interpolation; nothing is said near irregular vertices.                                                                                                                                                                                      | Compare two minimizers of the same objective and data in different spaces (spectral truncated at L vs vertex field). Keep ε = 0 as a unit test: the energy is rotation-invariant, diagonal in l, hand-solvable. |
| 9   | CPU, orthographic scope reaches the payoff                         | **Uncertain (reasoned).** The app is perspective, with view-dependent width. The UV and tessellation corrections it should reference are exercised through the GPU clip models.                                                                                                                                                                                                           | Add an exit criterion: resample the vertex field into the paint map's UV space and compare outlines on the same analytic shape.                                                                                 |
| 10  | Dependencies                                                       | **Right that marching cubes and remeshing are missing; more are missing.** Also absent: spherical harmonics, Loop subdivision or a Loop limit evaluator (only `butterfly.ts`, `subdivide.ts`), a sparse/CG solver, an analytic radial projector (`projectToAnalytic` in `src/mesh/primitives.ts` handles only sphere, capsule, torus). The icosphere exists (`makePrimitive`, level ≤ 6). | List them as M0 tasks.                                                                                                                                                                                          |

### Energy definition (new; from claim 6, plus my own reading of it)

- A piecewise-linear κ_q has κ_q'' = 0 except at kinks, where κ_q'' is a delta. So
  `∫κ_q''²` is infinite for exactly the outline we want, and a smooth minimizer of it would
  push toward cubic splines instead. The math doc's objective needs to be restated.
- **Decided 2026-11-21: total variation of κ_q'** (second candidate). The first candidate is dropped. Candidates were:
  - `∫κ_q''²` over patch interiors only (kinks at patch edges are free, so the field degree
    rule "piecewise cubic h" is what the basis must supply);
  - a total-variation-style penalty on κ_q' (sum of jumps in κ_q', L1), which prefers few kinks
    and is also what the break field needs;
  - for the smoothness goals the user stated (κ_q' or κ_q'' linear), the same restatement
    applies one derivative up.
- This is derived by me from the agent's finding and is not yet checked numerically.

### Revised M0 scope

- Convex analytic shapes only: ε = 0, then L ≤ 2 spherical-harmonic perturbations under the
  measured convexity bound. A validity filter drops views with corners or K < 0 on the contour.
- M0 tasks that were missing: spherical harmonics, an analytic radial projector, an area-balanced
  icosphere, the Loop limit evaluator (or a stand-in, see claim 7), a CG/sparse solver.
- Mesh stage: geodesic mesh only for ε ≤ 0.1, L ≤ 4. Anything larger goes through the remesher.

## M0 progress

Steps 1–2 done 2026-11-21: sphere (ε = 0), orthographic. Code in `src/widthfield/`
(`outline.ts`, `envelope.ts`, `fourier.ts`, `maximize.ts`), tests in
`tests/width_field.test.ts`, numbers in `docs/width-field-math.md` ("M0 results").

- The brute force is the support function of the union of discs, maximized over the whole
  surface (front and back) with spectral derivatives in the normal angle. It is exact where
  the outline is convex. Concave parts (bilinear valleys, step 3) need the union-boundary
  check `unionInsideDepth` or a radial-extent variant.
- Confirmed: the `R·w₁²/2` reach gain and the `t* = w₁·R` shift (exact closed forms on the
  sphere). Contour sampling (model A) is off by 5–12% in κ_q'. Sampling along the depth fibre
  at p* (model B) brings that to 0.1–0.3%.
- **Broke: the κ_q formula marked [verified] was for the normal-offset curve `γ + hN`, not
  the outline.** The envelope's curvature is `(cκ − h'')/(c² + h(cκ − h''))`, c = √(1 − h'²),
  and it agrees with the brute force to 9e-12.
- **Broke: "a linear gradient leaves the outline a circle"** holds only to first order.
- New for M1: the support-function form `δρ_q = (1 + ∂²_φ) δw(p*(φ))` (Danskin) is a
  linearization that needs no base κ'' and no h' along the contour. To be tried in M1 in
  place of the envelope model.
- The first version of the test field was negative on part of the oblique contour. It is now
  positive on the whole sphere and the step-2 numbers were re-measured; the conclusions held.

Step 3 done 2026-11-21 (`radial.ts`, `texfield.ts`, `metrics.ts`; numbers in the math doc,
"Total variation on the sphere"):

- The radial-extent brute force with multi-peak golden-section search handles concave
  corners. On the analytic field it reproduces the spectral TV to 4 digits.
- Confirmed: the TV objective separates the fields. Constant 0, analytic 1.2e-4, C² cubic
  B-spline texture about 5e-4 (finite: κ_q continuous, κ_q' jumps at texel crossings),
  bilinear unbounded (TV(κ_q') ∝ N², valley corners as concave vertices).
- Claim 8's baseline is settled: TV of the raw bilinear map measures the sampling, so M1
  compares against the analytic and B-spline numbers.
- For M3: a cubic B-spline texture already gives continuous κ_q, so it is a candidate
  representation. The UV-map kinks on meshes are still open.

Step 4 done 2026-11-21 (`sh.ts`, `views.ts`, `sphere.ts`; numbers in the math doc,
"Spherical-harmonic fields"):

- Real orthonormal harmonics and a hemisphere view set exist now.
- Confirmed: the support-function linearization `δρ_q = (1 + ∂²) δw(p*)` is exact to first
  order, with O(t) error. It is the M1 Jacobian.
- Confirmed: on the sphere the objective costs ∝ l²(l²−1) per degree, and degrees 0–1 are its
  first-order null space. The Revision 2 statement "diagonal in l" holds only for a quadratic
  energy. TV is L1, so it is not diagonal.
- Found: TV(κ_q') leaves its linear range quickly (14% at 0.5 px RMS for l = 4) because of
  the `1/ρ_q³` weight, and outlines stop being convex at about 1 px RMS for l = 7. M1 needs
  Gauss–Newton steps and the convexity check even on the sphere.
- Next: step 5, ε > 0 radial shapes (L ≤ 2 under the convexity bound) with the per-view
  validity filter.

Step 5 done 2026-11-21 (`shapes.ts`, `validity.ts`; numbers in the math doc, "Radial
shapes"). M0 is complete.

- Reproduced: the degree-2 convexity bound (0.247 and 0.245 against the pressure test's
  ≈ 0.24).
- The per-view validity filter works after two fixes: it raises N until the spectrum
  resolves (ε = 0.2 needs N = 1024), and it detects jumps against neighbouring steps, not the
  median. Every convex shape's views pass; at ε = 0.3, 3 of 16 fail, for real reasons.
- Constant width gives `H = H0 + w` exactly. The base geometry's TV(κ_q') is comparable to
  the field's by ε = 0.1, so on real shapes M1 is mostly the field compensating the geometry.
- Next: M1. Gauss–Newton on the support-function linearization
  `δρ_q = (1 + ∂²) δw(p*)`, with the TV objective by IRLS, the soft data term, the
  positivity bound, and the validity filter per view. The first test case is the sphere with
  spherical-harmonic fields (the per-degree cost predicts the answer), then ε = 0.1–0.2.
  The plan for M1 needs its own pressure test first.

## M1 progress

Done 2026-11-21. Plan, pressure test and results are in `docs/plans/width-field-m1.md`.

- On the sphere the solve reproduces the predicted L1 soft threshold.
- On ε = 0.1–0.2 shapes one surface field beats the constant-width baseline on held-out views
  by 12–43%, at 0.5–0.85 px RMS of width change.

## Vertex-rung progress

Done 2026-11-21. Plan, pressure test, implementation notes and results are in `docs/plans/width-field-vertex.md`.

- Loop limit evaluation, ray inversion onto the limit surface, a sparse `Basis` interface for the solve, and a local TV estimator are implemented and tested.
- **Negative result:** a Loop vertex field at levels 2–3 is worse than the spectral L = 8 field on every test shape.
  - Least-squares projections have 1.1–3.8× the source's TV.
  - Vertex solves gain at most 10% over constant width (the spectral solves gain 13–33%) and lose to it with the M0 paint.
  - Refining from level 2 to level 3 makes every number worse.
- The excess TV is not concentrated near the extraordinary vertices (Spearman ρ = −0.07).
- The representation rung below corrects these numbers: they were measured at unconverged N.

## Representation-rung progress

Done 2026-11-22. Plan, pressure test and results are in `docs/plans/width-field-representation.md`.

- **A C³ basis is needed.**
  - Any C² basis (Loop, cubic B-splines) has w‴ jumps that leave an O(1) excess TV(κ_q') at every resolution.
  - A quartic B-spline cube-sphere atlas converges: projections of the spectral solutions reach 0.1–0.2% excess at m = 24. The cubic atlas levels off at 35–80%.
- **Atlas solves overfit the 32 solve views.**
  - They match or beat spectral L = 8 on the solve views but lose to it by 8–57% on held-out views, and the loss grows with P.
  - The decision rule says stop before M3. The open problem is regularizing a solve with many coefficients.
  - The generalization rung below found the cause: the consistency weight.

## Generalization-rung progress

Done 2026-11-23. Plan, pressure test and results are in `docs/plans/width-field-generalization.md`.

- The representation rung's overfitting came mostly from the chart-consistency weight, which was 6–9 orders of magnitude too weak (κ = 0.1). Chart disagreements of hundredths of a px put w⁗ content into the blend zones, and only the solve views saw it.
- At κ = 1e6 the quartic atlas comes within 0.3–0.8% of spectral L = 8 on held-out views at m = 12, and within 1.8–3.6% at m = 6, on all four cases.
- Adopted as M3's reference discrete solve. A small solve/held-out gap remains at m = 12, and the best κ may lie above the swept range.
- The solve can save a checkpoint at every grid check and resume from it with an identical result. The study writes its log and checkpoints as it goes (`WF_OUT`), so long runs survive being killed.

## Single-valued-field rung progress

Done 2026-11-24. Plan, pressure test and results are in `docs/plans/width-field-tied.md`.

- **Coefficient elimination across the atlas charts was rejected in the pressure test.** The eliminated block was ill-posed and the result depended on ε. The tying matrix T was 90–100% dense.
- Two constructions were compared on held-out views:
  - **The atlas with a dense consistency penalty at κ = 1e7.** It is 0.9% better than G0's atlas. G0's penalty matrix had been undersampled 110× at m = 12.
  - **An ambient spline:** the restriction to the surface of one trivariate quartic B-spline at h = 60 px. It is C³ with no charts.
- **Adopted the ambient spline as M3's reference discrete solve.**
  - It beats the dense atlas by 2.2% ± 0.27% pooled over 96 views.
  - It beats spectral L = 8 in all four cases, with about 510 coefficients.
  - Its null space (functions that vanish on the surface) is handled by step damping in the solve.
  - Open for M3: coupling of surface sheets within 5h of each other, and smoothness on meshes.

## Spacing-rung progress

Done 2026-11-28. Plan, pressure test and results are in `docs/plans/width-field-spacing.md`.

- **The ambient spline's held-out quality is flat in h** over 60–125 px at shape radius 100, within about 1%.
  - It does not move with λ over a 16× range.
  - The model is exactly scale-equivariant, so h scales with shape size at fixed λρ⁴.
  - Adopted h ≈ 1.25ρ: P ≈ 216–288, effective rank about 60, solves 3–4× cheaper than at h = 60.
- **Held-out TV alone was the wrong score.** On an L = 3 shape the solves move the width 1.5–1.9 px from the paint. The spline honours the paint better and lost on TV alone (+2.8% against spectral), while winning on the solved objective E.
  - Decision rules now score held-out E, with TV reported alongside.
  - On E, the spline beats spectral L = 8 on all three new shapes (−1.2% to −2.3%), and T2's decision stands (−2.0% against the dense atlas).

## Detail-rung progress

Done 2026-11-29. Plan, pressure test, deviations and results are in `docs/plans/width-field-detail.md`.

- **On star-shaped surfaces the TV-optimal field is degenerate:** w = c − |p − o| makes every outline an exact circle, for any closed surface around o. Only `wMin` and the data term keep the solve away from it, so tests must have detail the width cannot simply cancel.
- **h = 1.25 × mean radius is not safe.** On ellipsoids with small bumps it holds on two of three shapes but loses 12% ± 4.5% on held-out E on a prolate with l = 6 bumps.
  - The cause is detail wavelength, resolved in derivative terms (TV weighs frequency l by about l³), not the base form. RMS fit error does not predict it.
  - A smaller uniform h overfits 32 solve views (generalization gaps up to 12.5% at h = 45).
- **The solver needed Levenberg–Marquardt** (`lm`, with Marquardt scaling) and an active set for `wMin` (`activeSet`). The line search stopped on false `converged-E` on elongated shapes. Both are off by default.
- **The ambient spline stays the reference:** 10–20% better than spectral L12 on E where spectral converged.
- **Adopted h ≈ 0.6 × mean radius (h = 60 at radius 100) for now,** replacing h ≈ 1.25ρ. It is within +3.6% ± 2.1% of the best h on the failing shape and best or within 0.2% on the other two.
