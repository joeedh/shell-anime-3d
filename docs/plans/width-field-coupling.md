# Plan: does the ambient spline couple sheets across a concave gap?

Follows the non-convex rung (`docs/plans/width-field-nonconvex.md`), which built the general outline model and its solve. Draft, not yet pressure-tested.

## Where we are

- M3's reference solve is the ambient spline at h = 60 px: one trivariate quartic B-spline restricted to the surface. Each coefficient's support is a cube of side 5h = 300 px.
- The sheets rung (`docs/plans/width-field-sheets.md`) tried to test coupling on convex plates and found it couldn't: plate faces can't carry detail, and the support-function metric bridges concave gaps. That rung was not run.
- The general model now scores concave outlines. On T3 (fingers) and T4 (ear), sheets face each other across a gap:
  - **T3:** two fingers 68 px apart on a palm. The gap is open to 6 px in about 56% of solve views and 58% of held-out views.
  - **T4:** an ear leaning back 35° from a head, with a 55° crotch.
- On both shapes the whole surface lies within one or two spline supports. The inner faces of the gap share most of their coefficients with each other and with the outer faces.

## The question

On T3 and T4 at w ≈ 6 px, does refining the ambient spline from h = 60 to h = 30 lower held-out E by more than 0.5%? If it does, is the gain where the gap is: in views where the gap is open, and in the field near the gap's inner faces?

## Why h = 30 against h = 60 (and not a sweep)

- **The spaces are nested.** `AmbientBasis` places knots at integer multiples of h from the origin, and the uniform quartic B-spline is refinable. So every h = 60 field is exactly an h = 30 field (subdivision weights (1, 5, 10, 10, 5, 1)/16 per axis).
- **This removes the sheets rung's selection bias** (its U3). There is one comparison, fixed in advance, not a minimum over several noisy fields.
- **Warm start by refinement.** The h = 30 solve starts from the h = 60 solution refined exactly. LM only accepts steps that lower E, so on the solve views E₃₀ ≤ E₆₀. The two fields share a local minimum's basin, so the comparison is not confounded by the solves landing in different minima.
- **The step-count confound.** The T3 short solve was still falling about 0.1% per step at step 20, so extra h = 30 steps would gain by running longer, not by resolution. The control: from the same h = 60 iterate, both branches run the same K more steps, one at h = 60 and one at h = 30.
- **A trend point.** h = 120 is nested in h = 60 and is run the same way (h = 120, then refined to 60). It shows whether E is still falling with h at 60, at little cost (P is small).

## Shapes and fields

- **T3 and T4**, as built in the non-convex rung (blend 1/k = 8).
- **Control, T3w:** T3 with the finger spacing widened until the gap is open to 2w in every solve view. It still has concave junctions at the palm but no narrow gap. It shows how much of any gain comes from the gap and how much from refining in general.
- **Paint:** constant 6 px. The sheets rung showed paint differences are swamped by TV at λ₀ (its U1), so the coupling must come from what TV wants.
- **Corner term β = 0**, as in the non-convex rung. Corner counts and angles are reported.

## Solve settings

- 16 solve views (`hemisphereViews(16)`), the step 3 short solves' settings: `lm`, `activeSet`, ridge 1e-8, damping 1e-10, λ₀ = 4.6e-5, default spacing (ds 0.125, turn 0.003).
- **Schedule per shape:**
  1. h = 120 from `A.fit(paint)`, up to S steps;
  2. refine to h = 60; the trunk runs up to S steps;
  3. two branches from the trunk's end, each K steps: **B60** (h = 60 continued) and **B30** (refined to h = 30).
- S and K are set from the 5 min trial and a first trunk: S so that the trunk's per-step decrease falls below 0.05% of E, K the same rule on B60. Both are recorded.
- Checkpoints after every step (coefficients, E, dropped views), so a killed run resumes. Logged line by line.

## Scoring

- **Held-out views:** `rotatedViews(24, 7)`, evaluated by the general model at the default spacing.
- **Per-view E** = TV_v + λ₀·data (the data term is shared by all views).
- **Paired per-view gain** g_v = log(E_v(B60) / E_v(B30)), over views valid in both fields with the same corner count. The number of such views is reported.
- **Heavy views:** near-cusp and corner views carry TV 10–1000× the others (non-convex step 2). The per-view log gain keeps them from dominating. Sum-E ratios are reported too, as a check.
- **Open-gap views:** a held-out view is open if its outline has an arc segment between the two inner faces (on T4: between the ear's inner face and the head). This is measured on the B60 outline, by which surface parts generate the arc samples.

## Decision rule

- **h = 60 holds on a shape** if the mean gain is ≤ 0.5%. **It fails** if the mean minus 1 SE is above 0.5%. Otherwise the shape is undecided.
- **Attribution, if it fails:**
  - **gap coupling:** mean gain on open-gap views exceeds the mean on closed views by more than 2 SE (Welch), and the gain on T3w is within 0.5%;
  - **general resolution:** T3w fails too, or open and closed views gain alike.
- **Where the field changed:** |w₃₀ − w₆₀| on the surface, and the fraction of its squared integral within 20 px of the gap's inner faces, against that region's share of the area.
- **Trend:** the same gain for h = 120 against h = 60 (trunk start against trunk end, with its own matched branch). If 120 → 60 gains less than 0.5%, the 60 → 30 result is expected to hold too, and a failure would be surprising.

## Figures

To `out/width-field/coupling/`, SVG and PNG:

- each shape from four views, and T3w against T3;
- the width on the surface for B60 and B30, from the views that show the gap, on one colour scale per shape; and |w₃₀ − w₆₀|;
- per shape, the held-out view with the largest gain and the most open-gap view: both fields' outlines, with a zoom on the gap; κ against arc length along each;
- convergence: E against step for the trunk and both branches, log scale;
- per-view gain against view, coloured by open or closed gap, with the mean ± SE and the 0.5% bar.

## Cost

Measured first, in the 5 min trial, then estimated. What is known:

- A warm view on T3 takes about 1.8 s (trace, trim, resample) at the default spacing; the Jacobian 0.2–0.3 s at h = 60.
- The step 3 short solves took 50–90 s per step at h = 60 with 16 views.
- At h = 30, P grows about 8×: about 2,300 on T3 and 3,600 on T4. The normal matrix is P², 100 MB at P = 3,600, and its dense solve about 1.5e10 flops. The Jacobian's nonzeros per row (125) don't change.

## Code changes

- `src/widthfield/ambient.ts`: `refine(c)`, giving the coefficients of the same field at h/2 (exact on the surface; unit test against `field` at random surface points).
- `src/widthfield/general/shapes.ts`: T3w.
- `tests/width_field_coupling_study.test.ts`: the schedule, checkpoints, scoring and figures; run with `WF_STUDY=coupling`, 5 min trial first.
- The open-gap classification: which surface part generates each arc sample (part label from the blend's dominant term).

## Claims the plan depends on

1. Refinement is exact: the refined h = 30 field equals the h = 60 field on the surface to roundoff, with the h = 30 active set built from the same samples.
2. The h = 30 solve is tractable: P ≈ 2,300–3,600, the dense normal solve and memory fit, and a step costs at most 3× an h = 60 step.
3. Both branches converge to the 0.05% per-step rule within a K that fits the budget; T3 at h = 60 was still falling 0.1% per step at step 20.
4. Enough held-out views are valid in both fields with the same corner count: at least 18 of 24 per shape.
5. The effect size can be resolved: the per-view gain's SE is well under 0.5% when the fields are nested and the branches matched.
6. T3w is a fair control: widening the gap changes nothing else that matters to E (finger shape, the palm junctions, the share of heavy views).
7. The open-gap classification is well defined from part labels on the blended surface.
8. The gap really is where coupling would show: the TV-optimal field wants different widths on the gap's inner faces than h = 60 can hold given the outer faces 14–28 px away.
9. Near-cusp views don't swamp the result even with per-view log gains, for example by flipping corner count between branches and dropping out.

## Pressure test (2026-12-01)

A fresh subagent got the plan and the code. Its scripts are in the session scratchpad (`pt-coupling/`). It ran an 8-step h = 60 trunk on T3, then 3-step B60 and B30 branches, and scored 5 fields on the 24 held-out views.

| #   | Claim                                   | Verdict                                   | Evidence |
| --- | --------------------------------------- | ----------------------------------------- | -------- |
| 1   | Refinement is exact                     | Survived                                  | max \|w₆₀ − w₃₀\| 1.4e-14 on T3 and T4, on and 3 px off the surface; no fine coefficient falls outside the active set. |
| 2a  | P ≈ 2,300 / 3,600 at h = 30             | **Broke** (4× too high)                   | P at h = 120 / 60 / 30: T3 216 / 288 / 564, T4 216 / 456 / 964. The halo dominates, so P about doubles per halving. |
| 2b  | An h = 30 step ≤ 3× an h = 60 step      | Survived for the algebra                  | `normalEquations` 22.0 s against 20.5 s on 2 views; tracing dominates. But see 3. |
| 3   | Matched K controls the step count       | **Broke**                                 | From the same trunk end, 3 steps: B60 −3.4%, B30 −0.004%. The h = 30 step moves near-null coefficients (tiny diag M) by up to 3,765 px; even μ = 100 leaves 181 px, and every trial pushes widths below wMin. A good step exists: at μ = 0.1, t = 1, true E −16% (B60's best −9%). The solver can't find it. |
| 3b  | LM gives E₃₀ ≤ E₆₀                      | **Broke as stated**                       | Only E₃₀(K) ≤ E₆₀(0). Restarting a branch also resets the trunk's topology drops (view 6 came back, E 1.078 → 1.039). |
| 4   | ≥ 18 of 24 held-out views comparable    | Survived for nearby fields                | 24/24 valid, no corner-count mismatches. |
| 5   | Per-view gain SE ≪ 0.5%                 | **Broke**                                 | Per-view log ratio SD between h = 60 fields: 0.8% one step apart, 5.0% three steps apart (SE 1.0% at n = 24). Monte Carlo at SD 4%, true gain 1%: holds 27%, fails 36%, undecided 37%. "Holds" had no confidence bound. |
| 5b  | Held-out gain follows solve gain        | **Broke**                                 | B60's 3 steps: solve E −3.4%, held-out E +0.3% (mean log). The 16-view solve overfits. |
| 5c  | Sum-E ratio is a useful check           | **Broke**                                 | Held-out view 8 has TV ≈ 540 against 0.03–27 elsewhere: 85% of the sum. |
| 6   | T3w is buildable and fair               | **Broke**                                 | One solve view needs finger spacing > 1,250 px to open the gap; spacing above about 72 moves the fingers past the palm's edge and changes the junctions. |
| 7   | Open-gap views can be classified        | At risk                                   | Part labels exist, but the label sequence is the same down the crotch and around the palm's far side; a partly bridged gap gives a third state; T4's 55° wedge is never closed. |
| 8   | The optimal field needs what h = 60 can't hold | Untested, at risk                  | A 3 px inner/outer step fits to 0.23 / 0.21 / 0.17 px RMS at h = 120 / 60 / 30: quartics cover a 28 px finger. |
| 9   | Near-cusp views don't swamp the result  | Partly                                    | Views with TV 12–27 carry the largest log swings (−10.8%, +17.9%). |
| U1  | The comparison is at w ≈ 6              | **Broke** (the sheets rung's U1 again)    | After 8 steps widths span 1.0–10.4, RMS 2.6 px from paint, samples at wMin = 1; λ·data is under 0.03% of E. |
| U2  | The 20 px region metric discriminates   | **Broke**                                 | That region is 45% of T3's area. |
| U3  | h = 120 is a useful trend point         | Weak                                      | P = 216 is the whole 6³ box. |
| U4  | Welch attribution can decide            | **Broke**                                 | 14 open / 10 closed views at SD 2%: detects a 1% difference 23% of the time. |

**Not yet revised.** The open decisions are in the conversation of 2026-12-01: the solver's damping of near-null coefficients, the size of the data term (λ), the number of solve views (overfitting), and whether held-out E can decide at all.
