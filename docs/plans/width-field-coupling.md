# Plan: does the ambient spline couple sheets across a concave gap?

Follows the non-convex rung (`docs/plans/width-field-nonconvex.md`). The first draft's pressure test (2026-12-01, kept at the end) found the question couldn't be answered with the metric and solver of the time. `docs/plans/width-field-metric.md` fixed those; this is the second version, revised against it (2026-12-13).

## Where we are

- The reference solve is the ambient spline at h = 60 px: one trivariate quartic B-spline restricted to the surface. Each coefficient's support is a cube of side 5h = 300 px.
- On T3 (fingers) and T4 (ear), sheets face each other across a concave gap:
  - **T3:** two fingers 68 px apart on a palm.
  - **T4:** an ear leaning back 35° from a head, with a 55° crotch.
- On both shapes the whole surface lies within one or two spline supports, so the gap's inner faces share most of their coefficients with each other and with the outer faces.
- **What the metric plan changed:**
  - E is the TV of κ′ blurred at σ = 0.5 px, every corner priced. It is bounded and continuous through swallowtail births; it jumps only at contacts.
  - The widths are held in a band around the paint by a QP active set (Goldfarb–Idnani, certified per step). The chosen band is b = 3 px absolute, solved as b = 2 then b = 3.
  - Views are no longer dropped for topology changes (`topologyLimit: Infinity`).
  - At h = 30 the bounded step descends where the old pins couldn't (T3 trunk: 3 steps 1.039 → 0.480 at h = 30 against 0.711 at h = 60, unblurred, no band).
- **What already exists to start from:** the band study's four `b3-cont` runs (T3 and T4, paint 4 and 8; h = 60, b = 3, 16 views, σ = 0.5). All four stopped on `converged-E` (3 steps in a row each under 1e-6 relative), after 11–20 steps. Their results are in the band study's store on the test machine.

## The question

At the chosen band, does refining the spline from h = 60 to h = 30 lower held-out E by a material amount? If it does, is the gain on the faces across the gap?

## Design: continuation from a converged h = 60 field

- **The spaces are nested.** `AmbientBasis` places knots at integer multiples of h, and the uniform quartic B-spline is refinable. Every h = 60 field is exactly an h = 30 field (weights (1, 5, 10, 10, 5, 1)/16 per axis). The first pressure test confirmed this to 1.4e-14 with a prototype.
- **B60** is a `b3-cont` end: a field at which h = 60 LM has stalled.
- **B30** starts from B60 refined to h = 30 and runs LM at h = 30 with the same band, views and settings until `converged-E` or 60 steps.
  - The start is feasible (the same widths, bounds held 1e-7 inside), and LM only accepts steps that lower E. So on the solve views E(B30) ≤ E(B60), by construction.
  - **This removes the first draft's step-count confound** (its claim 3): B60 is not still descending, so what B30 gains it gains from the extra resolution, not from running longer.
- **R60, the restart control:** B60 restarted at h = 60 with a fresh LM state, run the same way. `converged-E` can stop on a damping stall rather than at a minimum. If R60 lowers solve E by more than 0.5%, B60 was not a minimum: B30 is then compared against R60's end instead, and that is reported.
- **No h = 120 trend point.** At h = 120 P is the whole 6³ box (first pressure test, U3).
- **No T3w control.** A gap wide enough to stay open in every view needs spacing over 1,250 px, and anything over about 72 px moves the fingers past the palm's edge (first pressure test, claim 6). The "where" question is answered on the surface instead (below).

## Runs

- **Paint 8 first** (T4, then T3): at paint 4 the b = 3 band's lower bound is clipped at wMin = 1, so it is one-sided. Paint 4 runs only if paint 8's two results disagree.
- Settings as the band study's long runs: 16 solve views (`hemisphereViews(16)`), σ = 0.5, λ = 4.6e-5, ridge 1e-8, damping 1e-10, `activeSet`, b = 3, `topologyLimit: Infinity`, up to 60 steps, `checkEvery` 5.
- **Checkpoints** at checked iterates (every 5 steps; they are the rollback targets), logged line by line, resumed on restart. A 5 min trial first.
- Run on the test machine, which holds the band study's store. This machine is short of memory.

## Scoring

- **Held-out views:** `rotatedViews(64, 7)`, evaluated by the general model at the default spacing with σ = 0.5. 64 rather than 24: the views are cheap to evaluate (about 2 s each), and the SE falls as 1/√n.
- **Per-view gain:** g_v = log(E_v(B60) / E_v(B30)) over views valid in both fields.
  - Views with different corner counts are kept: the blurred E is continuous through births, so a corner born between the fields is priced, not a jump. Contacts (the one jump) are counted and listed.
  - The mean ḡ and its SE across views. The gain in mean E is reported too.
- **On the solve views:** the same gain. It is ≥ 0 by construction; the held-out gain against it shows overfitting.
- **The band's use:** the data term, the share of the surface more than 2 px from paint, and the share at a bound, for B60 and B30.

## Decision rule (per shape, paint 8)

- **The material gain is 2%.** Below that the gain is smaller than the scatter from where LM stalls: in the band study, from-paint and continuation runs of the same band ended 6% apart (T4 p8 b4), and paint against continuation start changed E by more than 2% in every group.
- **h = 60 holds** if ḡ + 2 SE < 2%. **It fails** if ḡ − 2 SE > 2%. Otherwise the shape is undecided, and the number of views that would decide it at the observed SD is reported.

## Where the field changed (always reported; decides the attribution if h = 60 fails)

- **Facing region F:** surface points whose outward normal ray meets the surface again within 150 px (sphere-traced on the blended implicit). On T3 these are the fingers' inner faces and the palm between them; on T4 the ear's inner face and the head under it. Convex parts never meet the surface again.
- Reported: F's share of the area, and F's share of ∫|w₃₀ − w₆₀|² dA.
- **Attribution:** the gain is "across the gap" if F's share of the change is at least twice its share of the area. Otherwise it is general refinement.
- The first draft's open-gap view classification and Welch test are dropped: the classification was ill-defined on blended surfaces and the test had 23% power (first pressure test, claims 7 and U4).

## Figures

To `out/width-field/coupling/`, SVG and PNG:

- the width on the surface for B60 and B30, from views that show the gap, on one colour scale per shape; and |w₃₀ − w₆₀| with F outlined;
- per shape, the held-out view with the largest gain and the one with the largest loss: both fields' outlines, with a zoom where they differ most; κ against arc length;
- convergence: E against step for B30 and R60, log scale;
- per-view gain against view, with ḡ ± 2 SE and the 2% bar.

## Cost

Measured in the 5 min trial, then estimated. What is known:

- An h = 60 step at b = 3 took 1.8–2.5 min on the test machine (`b3-cont`: 11–20 steps in 20–49 min).
- P at h = 60 / 30: T3 288 / 564, T4 456 / 964 (first pressure test). The normal matrix at P = 964 is 7.4 MB.
- The Jacobian's nonzeros per row (125) don't change with h, so the 0.3 s per-view limit should hold.
- The QP holds up to about 140 samples per step on T4 (band study); the Schur complement grows with P but is small against tracing.
- Budget: B30 up to 60 steps at up to 3× an h = 60 step is up to 7.5 h per group; R60 3–10 steps.

## Code changes

- `src/widthfield/ambient.ts`: `refine(coarse, c)`, the coefficients at h/2 of the same field, for a basis built on the same samples. Unit test against `field` at random surface points, and that no fine coefficient falls outside the fine basis.
- `tests/width_field_coupling_study.test.ts` (`WF_STUDY=coupling`, `WF_OUT` required; reads the band study's store from `WF_BAND`): R60, B30, scoring, the facing region and the figures.
- The facing region: a sphere-traced normal ray per surface sample, in the study.

## Claims the plan depends on

1. Refinement is exact on the surface, and the refined field is feasible in the h = 30 band.
2. The `b3-cont` ends are h = 60 minima, or near enough that R60 shows it (R60 gains under 0.5%).
3. B30 descends from the refined start with the band and the blurred metric, and stops within 60 steps.
4. An h = 30 step costs at most 3× an h = 60 step, and memory fits on the test machine.
5. The per-view gains are resolvable: with 64 held-out views, 2 SE is under the 2% bar, or "undecided" is an acceptable outcome.
6. Views keep comparable E between B60 and B30 even when their corner counts differ.
7. The 2% bar is above the solver's own scatter and below any gain worth doubling the coefficients for.
8. F separates the gap's faces from the rest: its area share is well under the first draft's 45% (the 20 px region on T3).
9. Coupling across the gap, if it exists, shows up at paint 8 with b = 3.

## Pressure test (2026-12-01)

A fresh subagent got the plan and the code. Its scripts are in the session scratchpad (`pt-coupling/`). It ran an 8-step h = 60 trunk on T3, then 3-step B60 and B30 branches, and scored 5 fields on the 24 held-out views.

| #   | Claim                                          | Verdict                                | Evidence                                                                                                                                                                                                                                                                                                     |
| --- | ---------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Refinement is exact                            | Survived                               | max \|w₆₀ − w₃₀\| 1.4e-14 on T3 and T4, on and 3 px off the surface; no fine coefficient falls outside the active set.                                                                                                                                                                                       |
| 2a  | P ≈ 2,300 / 3,600 at h = 30                    | **Broke** (4× too high)                | P at h = 120 / 60 / 30: T3 216 / 288 / 564, T4 216 / 456 / 964. The halo dominates, so P about doubles per halving.                                                                                                                                                                                          |
| 2b  | An h = 30 step ≤ 3× an h = 60 step             | Survived for the algebra               | `normalEquations` 22.0 s against 20.5 s on 2 views; tracing dominates. But see 3.                                                                                                                                                                                                                            |
| 3   | Matched K controls the step count              | **Broke**                              | From the same trunk end, 3 steps: B60 −3.4%, B30 −0.004%. The h = 30 step moves near-null coefficients (tiny diag M) by up to 3,765 px; even μ = 100 leaves 181 px, and every trial pushes widths below wMin. A good step exists: at μ = 0.1, t = 1, true E −16% (B60's best −9%). The solver can't find it. |
| 3b  | LM gives E₃₀ ≤ E₆₀                             | **Broke as stated**                    | Only E₃₀(K) ≤ E₆₀(0). Restarting a branch also resets the trunk's topology drops (view 6 came back, E 1.078 → 1.039).                                                                                                                                                                                        |
| 4   | ≥ 18 of 24 held-out views comparable           | Survived for nearby fields             | 24/24 valid, no corner-count mismatches.                                                                                                                                                                                                                                                                     |
| 5   | Per-view gain SE ≪ 0.5%                        | **Broke**                              | Per-view log ratio SD between h = 60 fields: 0.8% one step apart, 5.0% three steps apart (SE 1.0% at n = 24). Monte Carlo at SD 4%, true gain 1%: holds 27%, fails 36%, undecided 37%. "Holds" had no confidence bound.                                                                                      |
| 5b  | Held-out gain follows solve gain               | **Broke**                              | B60's 3 steps: solve E −3.4%, held-out E +0.3% (mean log). The 16-view solve overfits.                                                                                                                                                                                                                       |
| 5c  | Sum-E ratio is a useful check                  | **Broke**                              | Held-out view 8 has TV ≈ 540 against 0.03–27 elsewhere: 85% of the sum.                                                                                                                                                                                                                                      |
| 6   | T3w is buildable and fair                      | **Broke**                              | One solve view needs finger spacing > 1,250 px to open the gap; spacing above about 72 moves the fingers past the palm's edge and changes the junctions.                                                                                                                                                     |
| 7   | Open-gap views can be classified               | At risk                                | Part labels exist, but the label sequence is the same down the crotch and around the palm's far side; a partly bridged gap gives a third state; T4's 55° wedge is never closed.                                                                                                                              |
| 8   | The optimal field needs what h = 60 can't hold | Untested, at risk                      | A 3 px inner/outer step fits to 0.23 / 0.21 / 0.17 px RMS at h = 120 / 60 / 30: quartics cover a 28 px finger.                                                                                                                                                                                               |
| 9   | Near-cusp views don't swamp the result         | Partly                                 | Views with TV 12–27 carry the largest log swings (−10.8%, +17.9%).                                                                                                                                                                                                                                           |
| U1  | The comparison is at w ≈ 6                     | **Broke** (the sheets rung's U1 again) | After 8 steps widths span 1.0–10.4, RMS 2.6 px from paint, samples at wMin = 1; λ·data is under 0.03% of E.                                                                                                                                                                                                  |
| U2  | The 20 px region metric discriminates          | **Broke**                              | That region is 45% of T3's area.                                                                                                                                                                                                                                                                             |
| U3  | h = 120 is a useful trend point                | Weak                                   | P = 216 is the whole 6³ box.                                                                                                                                                                                                                                                                                 |
| U4  | Welch attribution can decide                   | **Broke**                              | 14 open / 10 closed views at SD 2%: detects a 1% difference 23% of the time.                                                                                                                                                                                                                                 |

**Not yet revised.** The open decisions are in the conversation of 2026-12-01: the solver's damping of near-null coefficients, the size of the data term (λ), the number of solve views (overfitting), and whether held-out E can decide at all.
