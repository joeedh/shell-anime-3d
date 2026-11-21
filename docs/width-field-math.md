# Width field: the math

What the shell width field must look like so that the outline is smooth from every viewpoint.
This is independent of the clip models (`docs/clip-models.md`): it concerns the field `w`, not
how a pixel is tested against it. Plan: `docs/plans/width-field.md`.

Status tags: **[verified]** checked numerically or by an exact worked case; **[derived]** worked
out by hand, not yet tested; **[open]** a known gap.

## Goal

- The outline's outer edge, as a screen-space curve, should have **piecewise-linear curvature**
  κ_q(s) in screen arclength, from every view.
  - Equivalently κ_q'' = 0 except at isolated breaks.
  - Later targets: κ_q' linear (κ_q piecewise quadratic), κ_q'' linear (piecewise cubic).
- κ_q should be continuous. Isolated discontinuities are allowed where the user marks a break
  (a break field), or where an automatic threshold finds one.
- Orthographic projection first. Perspective adds terms from the pixel size varying along the
  contour.

## What the outline is

- **[derived]** The line is the union of discs of radius `w` (pixels) centred on the projection
  of every surface point. The outer edge is the boundary of that union.
- **[derived]** To first order, the outer edge is the base silhouette γ offset by
  `h(s) = w(γ(s))` along the screen normal.
  - The envelope is regular only if |∇r| < 1, i.e. `|∇w|·pw < 1`.
- **[verified, M0 sphere]** The first-order model is wrong by about `R·w₁²/2`, where R is the
  radial radius of curvature (px) and `w₁` is the width gradient along the view direction (px
  per px). The earlier "O(|∇r|²)" omitted the factor R.
  - A surface point at view-depth offset t projects x = −t²/(2R) inside the silhouette, so its
    reach is `x + w(t)`. It peaks at t* = w₁·R, away from the contour point.
  - On a sphere with `w = w0 + w₁·depth` both are exact in closed form: the gain is
    `R(√(1+w₁²) − 1)` and `t* = R·w₁/√(1+w₁²)`. The approximations are within 1% up to
    w₁ = 0.2 (table in "M0 results").
  - Examples (R = 100 px): a 3 px ramp over 25 px adds 0.64 px of reach and moves the generating
    point 10 px; a 5 px ramp over 25 px adds 1.56 px. A bilinear texel ramp is in this range, so
    the effect is comparable to the line width.
  - **Consequence:** the field must be sampled at the generating point p*(view), not at the
    contour point. The error grows as R grows (near flat regions and parabolic lines).
- The inner edge is the base silhouette. It is fixed by the geometry; the field cannot change it.

## Outline curvature

With κ the base silhouette curvature, h(s) the radius of the disc at base arclength s, and
`c = √(1 − h'²)`:

- **[verified, M0]** The outline is the envelope `q = γ + h·m`, `m = −h'T + c·N`, and its
  curvature is
  `κ_q = (cκ − h'') / (c² + h(cκ − h''))`, equivalently `ρ_q = h + c²/(cκ − h'')`.
  - Derivation in `src/widthfield/envelope.ts`: m is the outline's normal, N rotated by
    −asin(h'), so it turns at `κ − h''/c`.
  - It agrees with the brute-force curvature of the same discs to 8e-12 (relative).
  - For constant h it reduces to `κ/(1 + hκ)`. It needs |h'| < 1 and `cκ − h'' > 0`.
- **[corrected, M0]** The formula marked verified earlier, `κ/σ − (a·h'' − h'·a')/σ³` with
  `a = 1 + hκ`, `σ = √(a² + h'²)`, is the curvature of the normal-offset curve `γ + hN`, not
  of the outline.
  - σ is |q'| of that curve, and the finite-difference check was against that curve too.
  - The normal-offset curve lies about `h·h'²/2` inside the envelope. Its κ_q is off by
    3.0e-3 (relative) at |h'| = 0.06 on the M0 sphere.
- **[derived]** For small h: `κ_q ≈ κ − κ²h − h''`. It is affine in w, and so are its
  arclength derivatives, **but it is not accurate enough for the solve** (next bullet).
- **[agent-reported]** Against the exact envelope `q = γ + h(−h'T + √(1−h'²)N)` on ellipses:
  - the error in κ_q itself is 1–4% on mild shapes (ellipse 200×100 px, width 5±3 px);
  - the error in κ_q'', the solve's objective, is 17–45% of max |κ_q''| there, and up to 76% at
    high field frequency;
  - on a tight shape (ellipse 60×20, tip radius 6.7 px) the κ_q'' error is 150–527%.
  - Using `κ/(1+κh) − h''` does not help: the error is in the h'² and h·h'' terms.
  - **Consequence:** the solve must use the exact envelope model (Gauss–Newton), not the
    linearization.
- **[derived]** Where `κh < −1` (concave regions) the offset curve has swallowtails. The union
  boundary is then not the envelope and the formula does not apply. The solve must treat those
  samples separately.
- **[derived]** In terms of the normal angle φ (convex outline), the radius of curvature is
  additive: `ρ_q(φ) ≈ ρ₀(φ) + W + W''`, with W(φ) = w at the generating point.
  - **[corrected, M0]** A width that is a degree-1 function of position on a sphere does not
    leave the outline a circle, except to first order. Exactly, `H(φ) = w0 + ρ|n(φ) + g|`. With
    |g_xy| = 0.1 and g_z = 0.05 at ρ = 100 px, ρ_q runs from 103.6 to 105.2 px.

## The support-function form

- **[verified, M0]** In a direction n(φ) on screen, the union of discs has support function
  `H(φ) = max_p (P(p)·n + w(p))`, with P the orthographic projection.
  - Where the outline is convex, `ρ_q = H + H''`, `κ_q = 1/ρ_q`, `dκ_q/ds = −(H' + H''')/ρ_q³`.
  - The maximizer is the generating point p*(φ). The outline point is `H·n + H'·n⊥`.
  - No envelope formula is involved. M0 uses this as the brute-force truth
    (`src/widthfield/outline.ts`).
  - Where the outline is concave, the hull bridges it, the maximizer jumps, and the bridged
    points are strictly inside a disc. `unionInsideDepth` detects that.
- **[verified, M0 step 4]** It linearizes cleanly in the field (Danskin's theorem):
  `δH(φ) = δw(p*(φ))` to first order, so `δρ_q(φ) = (1 + ∂²_φ) δw(p*(φ))`.
  - This is the radius-additivity bullet above, made exact, with the field sampled at the
    generating point.
  - It is a candidate for the Gauss–Newton linearization in M1. It needs neither h' along
    the contour nor the base κ'', because the geometry is inside H.
- **[verified, M0]** On the sphere, offsetting the silhouette by the fibre maximum
  `h(ψ) = max_β (ρ cos β + w(ψ, β)) − ρ` (w at the generating point along the depth fibre,
  minus how far inside it projects) is nearly exact.
  - Its support function is below the truth by at most `ρ(1 − cos β*)(1 − cos δ*)`. β* is the
    generating point's elevation and δ* its screen-angle offset, so the error is 4th order.
  - Measured: 0.001 px against 0.5 px for the contour-sampled model (table below).

## Smoothness and degree of the field along a contour

κ_q contains `h''`, κ_q' contains `h'''`, and κ_q^(k) contains `h^(k+2)`.

| κ_q target                   | `h''` must be | `h` along the contour is piecewise |
| ---------------------------- | ------------- | ---------------------------------- |
| piecewise linear (κ_q'' = 0) | linear        | cubic                              |
| κ_q' linear (κ_q quadratic)  | quadratic     | quartic                            |
| κ_q'' linear (κ_q cubic)     | cubic         | quintic                            |

- **[derived]** The field degree is the degree of κ_q plus 2.
- **[derived; consistent with M0's B-spline row]** κ_q continuous needs `h ∈ C²`. A C² cubic spline has a piecewise-linear
  continuous second derivative, which is exactly the first row.
- **[agent-reported, brute-force union of discs on a line]** A slope jump in h gives a corner
  or an arc depending on its sign. The current bilinear paint map is C⁰ with `h'' = 0` inside
  each cell, so every texel edge a contour crosses has one of these.
  - Slope decreases across the edge (a peak of h): the disc at the jump fills it with a
    radius-w arc. The outline is G1 with a finite κ_q bump of about 1/w.
  - Slope increases (a valley of h): a true corner (slope jumps −0.314 to +0.314 in the test).
  - Both make κ_q discontinuous. The raw-paint κ_q''² is infinite at corners and finite but
    huge at arcs.
- **[derived]** A break (allowed κ_q jump) corresponds to `h ∈ C¹` with `h''` jumping. On the
  surface that is a curve across which the field is only C¹. A contour crosses it at a point
  and the outline's curvature jumps there.
- **[derived]** Tensor-product splines double their degree on diagonals: a bicubic patch is
  cubic along an axis and degree 6 along a 45° line. Contours cross cells in every direction.
  Total-degree polynomials per triangle keep their degree along any line, but C² at low total
  degree is not available on a general triangulation.
- **[open]** Exact polynomial κ_q is not attainable for every view, because:
  - the base κ is not polynomial;
  - the target is polynomial in screen arclength while the field is polynomial in UV, and the
    maps UV → surface → screen are nonlinear (foreshortening, UV stretch, perspective).
- So the achievable goal is to make κ_q's variation small (see "The solve" for the objective).

## From all views to the surface

- **[verified on a sphere and a cylinder; agent-checked on an ellipsoid]** For any f, with `ds`
  the **3D** arclength of the contour generator:
  `∫_{S²} ∫_{γ_D} f ds dD = ∫_S ∫₀^{2π} f · |S·D_θ| dθ dA`.
  - On an ellipsoid (semi-axes 3, 2, 1) both sides give 180.95 for 3D contour length; the
    integral of screen perimeter is 165.9 (8% less), because screen length is `λ·ds`.
  - It counts hidden contour pieces too. The solve must use only visible parts.
  - S is the shape operator, θ is the view direction within the tangent plane at p.
  - The contour tangent T at p for view D_θ is the direction conjugate to D_θ under the second
    fundamental form.
  - Sphere radius ρ: both sides are 8π²ρ. Cylinder radius ρ, length L: both are 8πL.
- **[derived]** The first-order energy `∫ (dh/ds_screen)² ds_screen` becomes
  `∫_S ∇wᵀ M ∇w dA`, `M = ∫ T Tᵀ · |S·D|/λ dθ`, where λ = √(1 − (T·D)²) is the screen
  foreshortening of T.
  - Umbilic points: `M = π|k|·I`.
  - Cylinder: only the axial gradient costs anything, because contours run along the axis.
  - Hyperbolic points: the integral diverges logarithmically at the asymptotic views (cusps).
    The field cannot remove cusps.
- **[derived]** Higher-order energies have the same shape: a quadratic form in the derivatives
  of w with curvature-dependent weights.

## The solve

- **[derived, revised after the pressure test]** To first order κ_q'' is affine in the field
  coefficients, but the first-order model is too inaccurate (see above). The solve is therefore
  Gauss–Newton on the exact envelope model: each iteration linearizes about the current field,
  with the sample points at the generating point p*(view). The width must stay positive, so it
  is bound-constrained.
  - M0 suggests linearizing the support function instead ("The support-function form").
- **Decision (2026-11-21): the objective is the total variation of κ_q'**, over sampled (view,
  visible contour point) pairs, with the field in a basis `w = Σ c_j B_j`. `Σ (κ_q'')²` is not
  usable: a piecewise-linear κ_q has κ_q'' = delta at each kink, so that sum is infinite for
  the outline we want. [derived, not yet checked numerically]
  - Discretely: `Σ |κ_q'(c_{i+1}) − κ_q'(c_i)|` along each contour, solved by IRLS (weights
    1/(|Δκ_q'| + ε)). Kinks then fall where the field needs them and stay few.
  - Each term includes the base silhouette's own κ_q' as a constant, available on analytic
    shapes only.
- Add a data term `λ‖w − w_paint‖²`: the painted width is the target, the solved field is its
  smooth neighbour.
- **[open]** The app's width is view-dependent: `w = R·lerp(G, B, 1 − |D·f|)`. A single scalar
  field cannot represent that. It is linear in the two fields `R·G` and `R·B`, so the solve can
  carry both, with the mix weight `t(D)` fixed per view. To be decided.
- Breaks: the total-variation objective above already gives piecewise-linear κ_q with few
  kinks. A break is a _jump_ in κ_q itself, a separate and larger discontinuity. Weights near
  user-marked breaks relax the C² constraint to C¹.
- **[agent-reported, so treat the term as unavailable on meshes]** The base silhouette's κ''
  needs the 4th derivative of the surface. PN patches (C⁰) and the modified butterfly surface
  (C¹, at most 3 levels) cannot supply it.
  - On an exact sphere (R = 100 px, 3 butterfly levels, vertices projected to the sphere) the
    per-vertex mean curvature has a standard deviation of 5.1% of 1/R. Differentiating twice at
    about 2.5 px spacing gives noise roughly 80 times the true κ''.
  - The silhouette curvature `K/κ_radial` is unbounded at cusps and parabolic points, so its
    κ'' is not square-integrable there.
  - **Decision:** use the geometry term only on analytic shapes (M0). On meshes, drop it: treat
    the base silhouette's variation as irreducible and let the field act through its own `h''`
    term. Do not smooth the reference mesh to get it.
- **[open]** The surface-to-UV map of a mesh is piecewise linear per original triangle
  (`src/mesh/butterfly.ts`). A C² field in UV is then only C⁰ or C¹ on the surface across
  original triangle edges, because the UV Jacobian jumps there. The texture representation (M3)
  has to deal with this.
- **[open]** "Polynomial in screen arclength" holds only approximately: the speed of the UV path
  and the foreshortening vary along the contour. So the degree rule is a statement about the
  field's own contribution, and the objective is a least-squares compromise.

## M0 results

Sphere ρ = 100 px, orthographic, 256 view angles, support function truncated at 48 harmonics.
`tests/width_field.test.ts`; `WF_REPORT=1 npx vitest run tests/width_field.test.ts
--silent=false` prints these tables.

Depth ramp `w = 4 + w₁·depth`, exact closed form against the approximations:

| w₁   | gain px | gain / (R·w₁²/2) | t* px  | t* / (w₁·R) |
| ---- | ------- | ---------------- | ------ | ----------- |
| 0.05 | 0.1249  | 0.9994           | 4.994  | 0.9988      |
| 0.1  | 0.4988  | 0.9975           | 9.950  | 0.9950      |
| 0.2  | 1.9804  | 0.9902           | 19.612 | 0.9806      |
| 0.4  | 7.7033  | 0.9629           | 37.139 | 0.9285      |

Silhouette-offset models against brute force. The test field is
`w = 12 + 2·Re((x+iy)³)/ρ³ + 8z/ρ + 2xz/ρ²`, at least 3.8 px on the whole sphere. On the
contour for the view along z, w₁ is 0.06–0.10 and |h'| ≤ 0.06. The errors are maxima over the
outline, relative to max |κ_q| and max |κ_q'|:

| View            | Model                 | Position error px | κ_q error | κ_q' error |
| --------------- | --------------------- | ----------------- | --------- | ---------- |
| along z         | A: w at contour point | 0.47              | 5.2e-3    | 2.9e-2     |
| along z         | B: fibre max (p*)     | 0.0009            | 1.2e-4    | 2.2e-3     |
| along (1, 1, 1) | A: w at contour point | 0.49              | 7.5e-3    | 1.2e-1     |
| along (1, 1, 1) | B: fibre max (p*)     | 0.0007            | 3.7e-5    | 7.5e-4     |

- Model A's position error is `R·w₁²/2` pointwise to within 0.03–0.04 px (max prediction
  0.50 and 0.45 px).
- Its κ_q' error is 3–12%. That is the objective's own quantity, so contour sampling is not
  usable for the solve. This confirms the pressure test's claim 1.
- Checks that pass to roundoff: constant width (a circle of radius ρ + w); the in-plane
  linear field against `w0 + ρ|n + g|`; support points on the union boundary
  (`unionInsideDepth` < 1e-8).
- An earlier version of the test field (`6 + … + 4xz/ρ²`) was negative on part of the oblique
  contour, so its oblique numbers were not meaningful. The conclusions did not change.

### Total variation on the sphere (step 3)

The view is along (1, 0.4, 0.3). The outline is the polar curve of the union's radial extent
(`src/widthfield/radial.ts`), which represents concave corners. κ_q and κ_q' are discrete, on
N points (`src/widthfield/metrics.ts`). The texture fields sample the analytic field above at
the centres of a 64 × 32 lat-long texture (texels about 10 px at the equator).

Each cell is TV(κ_q) / TV(κ_q') / the number of concave vertices:

| Field               | N = 512               | N = 2048              | N = 8192              |
| ------------------- | --------------------- | --------------------- | --------------------- |
| analytic            | 4.39e-3 / 1.19e-4 / 0 | 4.39e-3 / 1.19e-4 / 0 | 4.39e-3 / 1.19e-4 / 0 |
| cubic B-spline (C²) | 4.25e-3 / 2.11e-4 / 0 | 4.25e-3 / 4.16e-4 / 0 | 4.25e-3 / 4.98e-4 / 0 |
| bilinear (C⁰)       | 3.01e-1 / 3.91e-1 / 0 | 1.34 / 7.03 / 20      | 6.03 / 129 / 77       |

- **Constant width:** 0, to 1e-11.
- **Analytic field:** the discrete TV equals the spectral TV from the support function
  (4.39e-3 / 1.19e-4) at every N, which validates the radial brute force and the metric.
- **B-spline (C²):** TV(κ_q) is converged, so κ_q is continuous. TV(κ_q') converges
  (increments shrink by about 0.6 per doubling, toward about 5.4e-4).
  - The 200 largest steps in κ_q' sum to 2.6–2.8e-4 at every N. These are the jumps of κ_q' where
    the contour crosses a texel edge, where the B-spline's third derivative jumps.
  - So a C² field gives continuous κ_q with finite TV(κ_q'), about 4.5× the analytic field's.
    Ordinary C² cubic textures are therefore already within the objective's reach. The solve
    then has to place and size those kinks, not remove a singularity.
- **Bilinear (C⁰, the current paint map):** unbounded. TV(κ_q) grows as N^1.1 and TV(κ_q') as
  N^2.1. Both are corner signatures: a turn that does not shrink with the spacing.
  - Concave vertices (valley corners) appear once the spacing resolves them: 0, 20 and 77.
  - The peak arcs (radius w) look like corners until the spacing drops below their length.
- **Consequence:** TV(κ_q') of the raw paint map is not a usable baseline. It measures the
  sampling, not the field. Baselines for M1 are the analytic and B-spline numbers.

### Spherical-harmonic fields (step 4)

`src/widthfield/sh.ts` provides real orthonormal harmonics (orthonormal to 1e-12, and they
satisfy the addition theorem). The view is along (1, 0.4, 0.3), with ρ = 100 px. A random
degree-l field is a random unit-RMS combination of the Y_lm, scaled to `a` px RMS.

- **The linearization holds.** Base field: the analytic test field. Perturbation: a degree-4
  field of 1 px RMS, scaled by t.
  - `(H(w + tδ) − H(w))/t` against `δ(p*)`: error 1.2e-2 px at t = 0.1 and 1.2e-3 at
    t = 0.01.
  - `δρ_q` against `(1 + ∂²) δ(p*)`: relative error 2.0e-2 and 2.0e-3.
  - Both errors are O(t), so the Jacobian is exact to first order. It is a valid Gauss–Newton
    Jacobian for M1.
- **Degree 1 is free to first order.** At 1 px and 2 px RMS, a degree-1 field's TV(κ_q')
  ratio is 4.00 (quadratic in a). For degree 2 it is 1.98 (linear).
- **TV is linear in a only while ρ_q varies little.** κ_q' carries `1/ρ_q³`, so the weights
  move with the outline's own curvature.
  - The brute-force TV against the contour-sampled model's TV (a scratch run, not in the
    test) stays within 3% up to 2 px RMS for l = 2, 3.
  - For l = 4 it is off 14% at 0.5 px and 80% at 2 px. At 4 px RMS the outline is no longer
    convex.
  - So even on the sphere the solve needs Gauss–Newton, not one linear solve.

First-order cost per degree. Mean TV(κ_q') per px RMS, over 32 views spread over the
hemisphere and 3 random fields per degree, from `linearSupportTV` (ρ0 = 106 px):

| l   | mean TV(κ_q') per px RMS | / l²(l²−1) | convex up to (px RMS) |
| --- | ------------------------ | ---------- | --------------------- |
| 0   | 0                        | -          | -                     |
| 1   | 0                        | -          | -                     |
| 2   | 4.61e-5                  | 3.84e-6    | 18.17                 |
| 3   | 2.50e-4                  | 3.47e-6    | 6.92                  |
| 4   | 7.84e-4                  | 3.27e-6    | 3.47                  |
| 5   | 1.81e-3                  | 3.01e-6    | 1.97                  |
| 6   | 3.73e-3                  | 2.96e-6    | 1.45                  |
| 7   | 6.64e-3                  | 2.82e-6    | 0.99                  |
| 8   | 1.12e-2                  | 2.77e-6    | 0.88                  |
| 9   | 1.77e-2                  | 2.73e-6    | 0.61                  |
| 10  | 2.61e-2                  | 2.63e-6    | 0.49                  |

- **[verified] This is the hand-solvable sphere case.** To first order, a view sees the
  field's restriction W to the great circle ⟂ D. A harmonic k of W costs ∝ k²(k²−1), because
  `κ_q' ≈ −(W' + W''')/ρ0³`.
  - So the objective acts as a high-pass penalty growing like l⁴, with constants and linear
    gradients in its first-order null space.
  - The slowly falling last column is the l-to-k mix: a degree-l field restricted to a great
    circle has harmonics k = l, l−2, ….
- With the data term `λ‖w − w_paint‖²`, the solved field on a sphere is therefore roughly the
  paint map low-passed at the degree where λ balances an l⁴ cost. TV is L1, so this is not an
  exact diagonal filter: kinks concentrate rather than spread.
- **The convexity limit is a real constraint on the field.** Above about ρ0/(l²·peak), the
  outline gets concave parts. In practice that is detail finer than degree 7 at 1 px RMS on a
  106 px outline. The solve has to treat it, and the validity filter of step 5 has to detect
  it.

### Radial shapes (step 5)

Shapes: `R(x̂) = ρ(1 + ε·g(x̂))` (`src/widthfield/shapes.ts`), with g a random degree-2
combination of harmonics scaled to max |g| = 1, so ε is the largest relative radial
deviation. ρ = 100 px, 16 views spread over the hemisphere, the analytic test field.

- **Gaussian curvature** comes from the implicit form `|x| − R(x̂)` by central differences. It
  is checked against a sphere and an ellipsoid's axis (1e-5).
- **Convexity bound:** this shape is convex (K > 0 everywhere) up to ε = 0.247, and a second
  seed gives 0.245. That reproduces the pressure test's ≈ 0.24 for degree 2. A degree-3 shape
  (one seed, scratch run) gives 0.198, against the pressure test's 0.10–0.14.
- **Constant width offsets the support function exactly**, `H = H0 + w`, on any shape.
  So `ρ_q = ρ0 + w`, and the base geometry's variation passes straight through.
- **The linearization `δH = δw(p*)` holds at ε = 0.2** too, with an O(t) error.

Per-view validity filter (`src/widthfield/validity.ts`):

- `spectrum`: H's spectrum does not decay to 1e-10 even at N = 2048. N doubles from 256 until
  it does. A smooth outline only needs more samples; a kink never resolves.
- `jump`: one step of the generating point is more than 4× the steps on either side.
- `concave`: ρ_q ≤ 0 somewhere.
- `inside`: a sampled outline point is strictly inside a disc.
- `saddle`: K < 0 at a generating point.

Two first versions of the filter were wrong:

- A fixed N = 256 rejected 11 of 16 views at ε = 0.2. Those views are all convex
  (ρ_q ≥ 78 px) but need N = 1024. The truncated spectrum also corrupted the support points,
  which produced false `inside` failures.
- Comparing the largest step with the median rejected 4 convex views at ε = 0.3 (ratio
  6.6–12.9). On a flat-ish shape the generating point legitimately moves fast. Real jumps
  are 5–124× their neighbours.

| ε    | valid views | failures (analytic field)               | N needed | TV(κ_q'), w = 6 | TV(κ_q'), analytic field | first-order error px |
| ---- | ----------- | --------------------------------------- | -------- | --------------- | ------------------------ | -------------------- |
| 0    | 16/16       | -                                       | 256      | 0               | 2.00e-4                  | 0.65                 |
| 0.05 | 16/16       | -                                       | 256      | 8.31e-5         | 2.18e-4                  | 0.67                 |
| 0.1  | 16/16       | -                                       | 256      | 1.72e-4         | 2.58e-4                  | 0.70                 |
| 0.2  | 16/16       | -                                       | 1024     | 4.06e-4         | 4.42e-4                  | 0.80                 |
| 0.3  | 13/16       | spectrum 3, jump 3, concave 3, inside 1 | 2048     | 6.62e-4         | 1.32e-3                  | 1.13                 |

TV values are means over the valid views. "First-order error" is the largest gap between the
brute force and `H0 + w(p0*)` (the base support function plus w at the base generating
point), the general form of the contour-sampled model.

- **The geometry dominates early.** With constant width, TV(κ_q') is the base silhouette's
  own. At ε = 0.1 it is already 1.7e-4, close to the analytic field's whole 2.0e-4 on the
  sphere. At ε = 0.2 adding the field changes the total by only 9%. TV is not additive, so the
  field's share cannot be read off by subtraction.
  - For M1 this means the solve on a real shape is mostly about the field compensating the
    geometry (`ρ0 + W + W''` as even as possible), not about the field's own smoothness.
  - Whether one surface field can do that for many views at once is the M1 question.
- **The first-order model's error grows with ε** (0.65 → 1.13 px). That is consistent with
  `R·w₁²/2` growing where the shape flattens (larger R). Generating-point sampling remains
  necessary.
- **ε = 0.3 is past the convexity bound.** 3 views have real concave outlines: they fail
  `spectrum`, `jump` and `concave` together, with ρ_q down to −5848 px. No generating point
  sits at K < 0 (`saddle` never fires): support points avoid the saddle regions.
