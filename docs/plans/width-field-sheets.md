# Plan: does the ambient spline couple close sheets?

Follows the detail rung (`docs/plans/width-field-detail.md`, "Decision").

## Where we are

- M3's reference discrete solve is the ambient spline at h = 60 px, chosen on shapes of mean radius 100 (so h ≈ 0.6 × mean radius).
- The spline is one trivariate quartic B-spline, restricted to the surface. Each coefficient's support is a cube of side 5h = 300 px. Any two pieces of surface within that distance share coefficients.
- Every shape so far was a sphere-like blob whose sheets are at least about 1.3 mean radii apart. Real characters have thin parts: ears, wings, cloth, flat hands, blades. There, two faces of the same part are a few pixels to a few tens of pixels apart, far inside one support.
- **What could go wrong.** A field that wants different widths on the two faces of a thin part, or that varies quickly through the thickness, may not be representable. Then the solve trades TV on one face against the other.
- **Why it might not.** Quartic B-splines reproduce polynomials up to degree 4 exactly at any h. A width of the form m(x, y) + z·g(x, y) + z²·q(x, y), with m, g and q smooth in-plane, costs nothing extra on a plate however thin, and the difference between the faces (2c·g) falls to 0 at the rim as a smooth field must. Coupling only bites if the field must vary through the thickness faster than a quartic, or vary in-plane faster than h allows (the detail rung's failure).
- **What this rung cannot test:**
  - Non-star shapes (fingers, limbs). The outline brute force, validity filter and shapes assume star-shaped convex surfaces, and `checkView` rejects any view whose generating point has K < 0.
  - Sheets that face each other across a concave gap (between fingers, ear against head). The support function only describes the convex hull of the outline and bridges such gaps, so those sheets never reach the measured outline. What the metric can see is back-to-back sheets on the convex outline: the two faces of a plate. That is what this rung tests.

## The question

On thin convex plates, does ambient h = 60 stay within 0.5% of the best ambient h on held-out E? If not, is the loss explained by the thickness (a spline anisotropic in z recovers it) or by in-plane resolution?

## Shapes

Oblate ellipsoids of revolution, x̂ the direction and R(x̂) = 100 / √(x̂₀² + x̂₁² + (k x̂₂)²), with aspect k. Equatorial radius 100 px, so the shapes have the same diameter as the earlier rungs' spheres. All are convex; convexity is checked with `minScaledCurvature` before solving.

| shape                 | aspect k | thickness | rim radius of curvature | mean radius | detail / paint                    |
| --------------------- | -------- | --------- | ----------------------- | ----------- | --------------------------------- |
| **S1** plate-3        | 3        | 66.7 px   | 11.1 px                 | 62.3        | none, 6 px paint                  |
| **S2** plate-5        | 5        | 40.0 px   | 4.0 px                  | 46.8        | none, 6 px paint                  |
| **S3** plate-3-top-l6 | 3        | 66.7 px   | 11.1 px                 | about 62    | l = 6 band detail on the top face |
| **S4** plate-3-split  | 3        | 66.7 px   | 11.1 px                 | 62.3        | paint 4 px on top, 8 px below     |

- **S1, S2:** symmetric in z. The width still has to change through the thickness: around the rim the outline's curvature is high, and the TV-optimal field rounds it off. This tests resolution through the thickness.
- **S3:** R = R_k(x̂)(1 + ε g₆(x̂) σ(x̂₂)), with g₆ as in the detail rung (`bandShapeCoeffs(6, 1)`) and σ(t) = (1 + t)⁴ / 16, which is 1 at the top pole, 1/16 on the rim and 0 at the bottom. ε is 0.8 of the convexity bound. The two faces want different widths, which is the coupling case proper.
- **S4:** paint = 6 + 2 tanh(z / τ), τ = c/4 ≈ 8 px with c the half-thickness. An artist painting the two faces differently. The transition is sharper than a quartic in z can follow at h = 60, so the paint itself is not exactly representable.
- **Mean radius** (the mean of R over directions) is reported. "h ≈ 0.6 × mean radius" read literally would give h = 37 on S1 and 28 on S2. The h sweep covers both readings.
- **Shape code:** `plateSH(k, eps, coeffs, sigma?)` in `src/widthfield/shapes.ts`, returning `{ shape, base }` like `ellipsoidSH`, but scaled to equatorial radius 100, not mean radius.

## Fields per shape

- **ambient, isotropic:** h ∈ {60, 40, 27}. P at h = 60, 40, 27 is 384, 576, 1032 on aspect 3 and 384, 576, 840 on aspect 5 (sphere at h = 60: 512).
- **ambient, anisotropic:** spacing (60, 60, 60/k), so the z spacing resolves the thickness as well as the in-plane spacing resolves the diameter. It is a diagnostic, not a candidate: real meshes have no preferred axis. `AmbientBasis` gets `h: number | V3`.
- **spectral L = 12**, the uncoupled reference: SH in direction space puts the two faces on different directions. The rim is squeezed into a band of directions about 1/k wide, so spectral may lose there; that is reported, not corrected.
- **closed-form rows**, scored like the others: constant 6 px (constant paint) or the paint itself (S4).

Solve settings are the detail rung's: 32 solve views, `lm`, `activeSet`, `tolE` 1e-6, `tolStep` 0, a 200-step cap, local derivatives, ridge 1e-8, damping 1e-10, `minN` from the equatorial radius, snapshots at step 100.

- **Outline search:** the gap between screen angle and normal angle reaches atan((k − 1/k)/2): 0.93 rad at k = 3 and 1.18 at k = 5, past the detail rung's span of 0.8. Span 1.4, `betaMax` 1.4, and a grid of 45 × 61, the same for every field. The 5 min trial checks it against a dense grid.

## Scoring

As in the detail rung, with its noted weakness fixed:

- **Held-out E** per view = TV_v + λ·data from `heldOutE`, on `rotatedViews(24, 7)` at N = 4096. λ = λ₀ = 4.6e-5.
- **Comparisons** are paired per-view ratios ± SE. Held-out TV, the data term, the fraction of samples at `wMin`, and the held-out-minus-solve gap are reported for every field.
- **R0, a fit test (no solves).** The relative RMS fit error of each S3 detail field (R − base) and S4 paint, for each basis. It says what each basis can hold, but the detail rung showed it is a poor predictor of E.

## Figures

The run writes images for review to `out/width-field/sheets/` (gitignored), each as SVG and as a PNG rendered from it by headless Chrome. Shape figures come out in the 5 min trial, so the setup can be checked before the long run.

- **Shapes** (trial): each shape shaded, from an oblique view, edge-on and from the top. S3's bumps should show on the top face only.
- **Width on the surface:** per shape, one panel per field, seen from the top, from below and edge-on, coloured by width on one scale per shape. This is where coupling would show: on S3 and S4 the two faces should differ.
- **Outlines:** per shape, two held-out views: the one where h = 60 loses most against h\*, and the most nearly edge-on one.
  - each field's outline over the shape's silhouette, with a zoom on the rim;
  - κ against arc length along each outline, which is what TV measures.
- **Convergence:** E against step for every solve, log scale, marking the step-100 snapshot and the stop reason.
- **Summary:** per shape, every field's paired held-out E against h\* with ± SE bars and the +0.5% bar.

## Decision rule

h* is the isotropic ambient field (not stalled) with the lowest mean per-view log-ratio of held-out E against h = 60. This replaces "lowest mean E", which the detail rung's oblate showed is dominated by the views with the highest TV.

- **h = 60 holds on a shape** if its paired E against h* is ≤ +0.5%. **It fails** if the lower 1-SE bound is above +0.5%. Otherwise the shape is undecided.
- **M3 keeps h = 60** if it holds on all four shapes, or holds on three and is undecided on one.
- **If it fails somewhere**, the anisotropic row says why:
  - anisotropic within +0.5% of h*: the loss is through-thickness resolution. A spacing that follows local thickness (adaptive or sheet-aware) would fix it, and the next rung designs one;
  - otherwise: the loss is in-plane, as in the detail rung.
- **Reference:** the ambient spline at h* is no worse than spectral L = 12 by more than +0.5% (lower 1-SE bound). If it is worse, the ambient spline's advantage does not survive thin parts.
- **Robustness:** every verdict is recomputed on the step-100 fields. A verdict that changes is undecided. A solve that stops on `check-failed` or `too-many-invalid` is stalled and left out.

## Cost

- Estimates from the detail rung (h = 45, P ≈ 870, about 15 s per step), scaled with P and with more outline samples for the sharp rim:
  - per shape: h60 about 20 min, h40 30 min, h27 70 min, anisotropic 30 min, spectral 25 min, comparisons 45 min, so about 3.7 h;
  - four shapes, about 15 h.
- Order: S3 (the coupling case), S2 (the thinnest), S4, S1, so a partial run answers the sharpest question first.
- Logging and checkpoints under `WF_OUT`; `tests/width_field_sheets_study.test.ts`, run with `WF_STUDY=sheets`. 5 min trial first.

## Code changes

- `src/widthfield/shapes.ts`: `plateSH`.
- `src/widthfield/ambient.ts`: per-axis spacing (`h: number | V3`); `surfaceDirs` and the cell marking use the smallest spacing.
- `tests/width_field_sheets_study.test.ts`: the study; the rule code is the detail study's, with the new h* choice.
- `tests/harness/plot.ts`: SVG line and dot plots, a ray-cast render of a radial shape coloured by a field (embedded as PNG via a small encoder on `zlib`), and the Chrome SVG→PNG step (skipped if Chrome is absent). `.gitignore` gets `out/`.
- Unit tests: the plate's equatorial radius, thickness and convexity; σ's top/bottom values; the anisotropic basis reproducing a polynomial of degree 4 in z exactly and the isotropic one too.

## Claims the plan depends on

1. Every field passes the validity filter on nearly all views on aspect-3 and aspect-5 plates (at most 2 of 24 held-out views invalid per shape).
2. The outline search with span 1.4, `betaMax` 1.4 and a 45 × 61 grid finds the true maximizer on aspect-5 plates. The rim is squeezed into a narrow band of directions, so a coarse grid might step over it.
3. `AmbientBasis` covers thin plates: no evaluation falls outside the active set, and the fit is well conditioned at h = 27 and anisotropic.
4. Polynomial reproduction holds as stated: the isotropic spline at h = 60 fits m(x, y) + z g(x, y) + z² q(x, y) with smooth m, g and q as well as the anisotropic one.
5. S1 and S2 really need through-thickness variation: the solved field differs from the best function of (x, y) alone. Otherwise they test nothing.
6. S3's two faces really want different widths: the solved spectral field's top-face and bottom-face widths, compared at mirror points, differ by more than the solve noise.
7. S4's paint is not representable at h = 60 to better than 0.1 px RMS, so it tests what it means to.
8. `minN` from the equatorial radius resolves the outline: the spectrum check passes at N ≤ 2048 in the solve for every field, with a 4 px rim radius of curvature on S2.
9. The cost estimates hold, in particular h = 27 with the larger outline search.
10. Uniform-in-direction data samples are adequate on plates. The near-rim parts of the faces get fewer samples per unit area by up to about k².

## Pressure test

A fresh subagent got the plan and the code. Its scripts are in the session scratchpad (`pt-sheets/`).

| #   | Claim                                  | Verdict                             | Evidence                                                                                                                                                                                                                                                                              |
| --- | -------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | At most 2 of 24 held-out views invalid | **At risk**                         | The constant, S1 and S4 fields are valid on 24/24 views; S3 on 22/24. After 5 steps of an h = 60 solve on k = 5 the rim is about 16 px wide and the poles 4.5 px (data 24 px², TV −70%). That field already fails the 87° view (concave, jump); other near-edge-on views are close.   |
| 2   | The bigger outline search is needed    | Survived, but moot                  | No misses on valid views against a dense grid. The detail rung's search gives identical H and TV, because Newton walks out of the grid box. The bigger grid costs 2.1×.                                                                                                               |
| 3   | Basis coverage and conditioning        | Survived                            | P as stated; anisotropic P = 512; no misses in 40k points; fits fine at ridge 1e-13.                                                                                                                                                                                                  |
| 4   | Polynomial reproduction                | Survived, not the relevant property | m + z g + z² q fits to ≤ 1.5e-6 px on every basis; with non-polynomial m, g, q, h = 60 still fits to 1e-4 px.                                                                                                                                                                         |
| 5   | S1/S2 need through-thickness variation | **Broke (ill-posed)**               | On a z-symmetric plate each (x, y) has two surface points, ±z, so any z-even field is a function of (x, y). The 5-step solved field is flat across the rim's cross-section; it varies in-plane.                                                                                       |
| 6   | S3's faces want different widths       | **Broke**                           | The flat top face sets the convexity bound (ε 0.0057): peak detail 0.15 px on top, 0.008 below. h = 60 fits it to 1.4e-4 px. Its effect on TV is almost all in near-face-on views, where TV is 1e-6 to 5e-5.                                                                          |
| 7   | S4's paint is not representable        | **Broke**                           | h = 60 fits it to 8.8e-4 px RMS (k = 3) and 0.014 (k = 5). λ·err² ≈ 4e-11 against E ≈ 5e-3.                                                                                                                                                                                           |
| 8   | The spectrum check passes at N ≤ 2048  | **Misstated**                       | `minN` from the radius gives 4096 at h = 60 and 8192 at h = 40 and 27. The solved field fails `spectrum` at 2048 and passes at 4096.                                                                                                                                                  |
| 9   | Cost about 15 h                        | **Broke, by 10–40×**                | One view's check at N = 4096 takes about 22 s with the big grid, 10–12 s with the detail rung's. With 32 views an h = 60 step is about 220 s: about 12 h for 200 steps, and twice that for h = 40 and 27 at N = 8192. Comparisons about 2.5 h per shape.                              |
| 10  | Uniform-in-direction data samples      | Survived                            | The rim tip on k = 5 gets about 0.7× the mean density per area; no dip below `wMin` seen.                                                                                                                                                                                             |
| U1  | The data term matters on plates        | **Broke**                           | Constant-width TV is 5.6e-3 (k = 3) and 1.3e-2 (k = 5); λ·data only matches it at 120–280 px². The solve went from data 0 to 24 px² in 5 steps, so a paint difference (S4) is swamped.                                                                                                |
| U2  | Per-view E reflects TV                 | **Broke for the log-ratio rule**    | Held-out TV spans 2.5e-6 (face-on) to 5e-2 (edge-on). At data 10–50 px², 5–11 of 24 views have TV below λ·data, so their E ratio is a data ratio.                                                                                                                                     |
| U3  | The rule can decide                    | **Broke**                           | Monte Carlo with three truly equal fields, 24 views and 4 shapes: at paired SE 0.3 / 1 / 2 / 4% the rule keeps h = 60 in 93 / 24 / 8 / 5% of runs. Picking h* as the minimum of noisy fields biases the comparison against h = 60. The detail rung's SEs were 1.1–4.5%.               |
| U4  | The anisotropic row attributes a loss  | **Broke**                           | A field that varies with the rim's cross-section angle can be held by in-plane refinement too: on k = 3, (60, 60, 20) fits it worse than isotropic h = 27 (34.6 against 23.8% at 0.3 rad).                                                                                            |
| U5  | The comparisons use the plan's search  | Gap                                 | `cachedCompare` uses the default search; harmless given claim 2.                                                                                                                                                                                                                      |
| U6  | Fields stay valid on the flat faces    | **Broke (partly)**                  | The faces' radius of curvature is about 300 px (k = 3) and 500 (k = 5). A width that grows toward the rim faster than the face curves makes p·n + w bimodal in edge-on views, so the generating point jumps. That is how the 87° view failed, and edge-on views carry most of the TV. |

**What this means:**

- **Convex plates cannot test coupling.**
  - Their faces cannot carry shape detail above about 0.15 px.
  - A paint difference between the faces fits at h = 60 to under 0.02 px.
  - A z-symmetric field is a function of (x, y).
  - Sheets that really want different widths need non-convex or non-star shapes, and the outline metric cannot score those, because it bridges concave parts.
- **What plates can test is rim resolution and validity.** On plates the solve makes the rim wide (about 16 px) and the faces thin, far from the paint. The questions are whether h = 60 holds the rim-local variation the solve wants, and whether edge-on views stay valid.
- **The rule needs larger effects or smaller SEs.** With h* picked from several noisy fields, it fails h = 60 on a truly equal field 14–37% of the time at SEs of 1–4%.

## Outcome

Not run. The user chose (2026-11-29) to build what a real coupling test needs first: non-convex surfaces and an outline metric that scores concave outlines. That is `docs/plans/width-field-nonconvex.md`. The coupling study will be planned on top of it, and the pressure-test lessons above carry over: the size of the data term, a rule that can decide, validity of edge-on views, and cost measured before estimating.
