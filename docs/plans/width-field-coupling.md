# Plan: does the ambient spline couple sheets across a concave gap?

Follows the non-convex rung (`docs/plans/width-field-nonconvex.md`). The first draft's pressure test (2026-12-01, kept at the end) found the question couldn't be answered with the metric and solver of the time. `docs/plans/width-field-metric.md` fixed those; this is the second version, revised against it and then after its own pressure test (2026-12-13, at the end).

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

## Design: continuation from a verified h = 60 minimum

- **The spaces are nested.** `AmbientBasis` places knots at integer multiples of h, and the uniform quartic B-spline is refinable. Every h = 60 field is exactly an h = 30 field (weights (1, 5, 10, 10, 5, 1)/16 per axis; `AmbientBasis.refineTo`, exact to 3e-14 on T3 and T4).
- **Pre-run checks on each stored `b3-cont` end:** it stopped on `converged-E`; `coeffs.length` equals P at h = 60; its E, re-evaluated, matches the stored final E; and the last steps' `stepRms` and the last checkpoint's LM μ are logged.
- **R60, the restart control:** the stored end restarted at h = 60 with a fresh LM state. `converged-E` can fire on a damping stall rather than at a minimum. If R60 lowers solve E by more than 0.5%, R60 is restarted from its own end, and so on until a restart gains under 0.5%. That end is **B60**, a verified h = 60 minimum.
- **B30** starts from B60 refined to h = 30 and runs LM at h = 30 with the same band, views and settings until `converged-E` or 60 steps.
  - The start is feasible (the same widths, bounds held 1e-7 inside), and LM only accepts steps that lower E. So on the solve views E(B30) ≤ E(B60), by construction.
  - B60 is not still descending, so B30's gain is not from running longer (the first draft's claim 3).
- **Q60, the projection control.** B30 can also gain by moving through h = 30 directions into a lower basin that h = 60 could represent, but that LM at h = 60 didn't reach from B60. To separate that from resolution:
  - B30's widths are fitted at h = 60 by least squares on the data samples, held in the band (the bounded QP on the fit's normal equations);
  - then LM at h = 60 in the band from that fit, until `converged-E` or 60 steps.
  - **H60** is the lower in solve E of B60 and Q60's end: the best h = 60 field found. The resolution gain is B30 against H60.
- **B30b, added after T4's run (2026-12-14):** H60 refined to h = 30, then LM at h = 30 in the band, until `converged-E` or 60 steps. It carries the verdict (H60 → B30b); H60 → B30 is reported without one. On T4 B60 was a stall that Q60 escaped (1.352 → 1.002), so H60 → B30 compared 20 steps of descent with 3 stalled ones (Results, below).
- **No h = 120 trend point.** At h = 120 P is the whole 6³ box (first pressure test, U3).
- **No T3w control.** A gap wide enough to stay open in every view needs spacing over 1,250 px, and anything over about 72 px moves the fingers past the palm's edge (first pressure test, claim 6). The "where" question is answered on the surface instead (below).

## Runs

- **Paint 8 first** (T4, then T3): at paint 4 the b = 3 band's lower bound is clipped at wMin = 1, so it is one-sided. Paint 4 runs only if paint 8's two results disagree.
- Settings as the band study's long runs: 16 solve views (`hemisphereViews(16)`), σ = 0.5, λ = 4.6e-5, ridge 1e-8, damping 1e-10, `activeSet`, b = 3, `topologyLimit: Infinity`, up to 60 steps, `checkEvery` 5.
- **In sequence per shape:** R60, then B30, then Q60. One setup at a time: the data term's rows take about 1.2 GB on T4 and 0.8 GB on T3.
- **Checkpoints** at checked iterates (every 5 steps; they are the rollback targets), logged line by line, resumed on restart. A 5 min trial first, logging LM trials per step.
- Run on the test machine, which holds the band study's store. This machine is short of memory.

## Scoring

- **One code path:** every field is scored by the h = 30 model; h = 60 fields are refined first.
- **Held-out views:** `rotatedViews(128, 7)`, minus those within 10° of a solve view (a view and its opposite counted as one). In the first 64, 19 were within 10° and the closest 2.0°. The number kept is reported. Evaluated by the general model at the default spacing, σ = 0.5.
- **Per-view gain:** g_v = log((E_v(H60) + ε) / (E_v(B30) + ε)), with ε = 5% of H60's mean held-out E. T4 has views with E near 0 (head only), whose plain log ratios are noise. Views with E below ε are listed.
- **Contacts** (two parts of the outline touching) make E jump by about 24 (metric plan, validation 3), against per-view E of 0–7 on T4. One such view would move ḡ by 2–5% on its own.
  - The decision uses views whose topology matches in both fields: the same number of outline loops, and corner counts within 1 (a birth adds one corner; a contact merges or splits loops, or removes two corners). Views that don't match are listed with their E.
  - Contacts on the solve views are counted per field. If B30 has more, it may be closing the gap rather than shaping it.
- **Statistics:** the mean ḡ, its SE, the median, and a bootstrap 95% interval for the mean. g_v against each view's angle to the nearest solve view. Neighbouring views are correlated, so the SE is a lower bound.
- **On the solve views:** the same gain. It is ≥ 0 against B60 by construction. If the solve views gain but held-out views don't, h = 30 overfits the 16 views.
- **The band's use:** the data term, the share of the surface more than 2 px from paint, and the share at a bound, for B60, Q60 and B30.

## Decision rule (per shape, paint 8)

- **The material gain is 5%.** The projection control takes the solver's own scatter out of the comparison (the band study saw up to 6% between runs of the same band). What is left is a judgment: h = 30 doubles P (T3 288 → 564, T4 456 → 964). A gain under 5%, a quarter of what b = 2 → 3 gave (15–22%), isn't worth that.
- **h = 60 holds** if the upper end of both ḡ + 2 SE and the bootstrap interval is under 5%.
- **h = 60 fails** if the lower end of both is over 5%.
- **Otherwise undecided**, with the number of views that would decide it at the observed SD.
- **Unconverged:** if B30 or Q60 did not stop on `converged-E`, the result is "undecided (unconverged)", whatever ḡ says.

## Where the field changed (always reported; decides the attribution if h = 60 fails)

- **Only what h = 60 can't represent:** r = w₃₀ − Π₆₀(w₃₀), with Π₆₀ the unbounded least-squares fit at h = 60 over the area-weighted samples.
- **Gap zones Z_D:** surface samples within D of a sample from another blend part, part being the dominant term of the smooth union. D ∈ {20, 40, 80} px. The subset whose normal faces the other part (cos > 0) is reported as well.
  - A normal-ray test was tried and rejected: on T4 no outward normal ray meets the surface again, and on T3 it found 2–3% of the area, fingers only (second pressure test).
- Reported for each D: Z_D's share of the area and its share of ∫r² dA.
- **Attribution:** "across the gap" if Z₄₀'s share of ∫r² is at least twice its area share. Otherwise it is general refinement.
- The first draft's open-gap view classification and Welch test stay dropped: the classification was ill-defined on blended surfaces and the test had 23% power (first pressure test, claims 7 and U4).

## Figures

To `out/width-field/coupling/`, SVG and PNG:

- the width on the surface for H60 and B30, on one colour scale per shape; and |r| (the zones' shares are in the log: drawing Z₄₀ would need a nearest-sample search per pixel);
- per shape, the held-out view with the largest gain and the one with the largest loss: both fields' outlines, with a zoom where they differ most; κ against arc length;
- convergence: E against step for R60, B30 and Q60, log scale;
- per-view gain against view and against angle to the nearest solve view, with ḡ ± 2 SE and the 5% bar.

## Cost

Measured in the 5 min trial, then estimated. What is known:

- An h = 60 step at b = 3 took 1.8–2.5 min on the test machine (`b3-cont`: 11–20 steps in 20–49 min).
- P at h = 60 / 30: T3 288 / 564, T4 456 / 964. The normal matrix at P = 964 is 7.4 MB; its Cholesky about 3e8 flops.
- The Jacobian's nonzeros per row (125) don't change with h, so the 0.3 s per-view limit should hold. The QP's scan over samples doesn't depend on h.
- The h = 30 model was poor at small μ in step 1 of the metric plan, so B30 may need more LM trials per step, each a QP and 16 view evaluations.
- Budget per shape: B30 up to 60 steps at up to 3× an h = 60 step (up to 7.5 h); Q60 up to 60 h = 60 steps (2.5 h); R60 3–10 steps.

## Code changes

- `src/widthfield/ambient.ts`: `refineTo(fine, c)` (done, a7899a5; tested on the surface).
- `tests/width_field_coupling_study.test.ts` (`WF_STUDY=coupling`, `WF_OUT` required; reads the band study's store from `WF_BAND`): the pre-run checks, R60, B30, Q60, scoring, the gap zones and the figures.
- The bounded least-squares fit for Q60: the active-set QP applied to the fit's normal equations.

## Claims the plan depends on

1. Refinement is exact on the surface, and the refined field is feasible in the h = 30 band.
2. Restarting LM at h = 60 reaches a verified minimum (a restart gaining under 0.5%) in a few rounds.
3. B30 and Q60 descend with the band and the blurred metric, and stop on `converged-E` within 60 steps.
4. An h = 30 step costs at most 3× an h = 60 step, and memory fits when the runs are in sequence.
5. With about 90 held-out views, ε-regularized log gains and contact views set aside, the bootstrap interval is narrow enough to decide at 5%, or "undecided" is an acceptable outcome.
6. Views keep comparable E between fields when their corner counts differ by births only.
7. Q60 captures what h = 60 can reach from B30's basin, so B30 against H60 measures resolution.
8. Z₄₀ is a small share of the area on both shapes, and contains the gap's faces.
9. Coupling across the gap, if it exists, shows up at paint 8 with b = 3.

## Results

### T4, paint 8 (test machine, 2026-12-14, aabd306)

- **Pre-run check:** `b3-cont` stopped on `converged-E` after 11 steps at E 1.352; its last check's LM μ was 4.3e5.
- **R60-1:** start E matched the stored E (off 3.3e-10). `converged-E` after 3 steps (9.7 min), gain 0.000%. By the plan's rule, B60 was verified.
- **B30** (from B60 refined): `converged-E` after 3 steps (10.9 min), E 1.352 → 1.352. The first step took about 8 min, the next two about 1 min each: most of the time went on refused trials.
- **Π₆₀(B30):** 0.0005 px RMS from B30 (max 0.0036 px); the banded fit moved 1 sample to its lower bound. Q60's start E was 1.300, against 1.352, but only because **view 9 is invalid at Π₆₀(B30)** and the solve left it out: its E is a mean over 15 views. Over those 15, B60 is 1.2988 and Π₆₀(B30) 1.2998 (`coupling-jump`, e91a6fe).
- **Q60:** `converged-E` after 20 steps (33.7 min), E 1.300 → **1.002** (−23%) over 15 views; 16 topology changes; data 1.97 → 3.21. H60 is Q60.
  - View 9, outside the solve, went from E 2.14 (B60, B30) to 5.36 (Q60, scored afresh). Some of Q60's descent may be bought by giving view 9 up.
- **H60 → B30, held-out** (86 of 98 views topology-matched): mean gain −12.0% ± 4.6% (SE), median −9.3%, bootstrap 95% [−20.7%, −2.9%]. Printed verdict: "h = 60 holds".
  - Of the 12 unmatched views, 9 gain a corner pair in B30 (corners 0→2, 1→3 or 2→4); 3 lose one.
- **H60 → B30, solve views** (13 of 16 matched): −26.6%, mean E 1.038 → 1.350.
- **B60 → B30, held-out:** 0.00% on all 98 views, no topology change. B30 barely moved from B60.
- **B60 → Q60, held-out** (86 matched): +11.8% ± 4.5% (SE), bootstrap 95% [2.8%, 20.2%]. Q60's descent on the solve views (−26%) carries to held-out views at about half the size.
  - Q60 removes corner pairs in 7 of the 12 unmatched views (2→0, 3→1, 4→2) and adds one in 3.
- **The band's use:** more than 2 px from paint on 20.4% of the area for B60 and B30, 39.6% for Q60. At a bound: 7 samples for B60 and B30, 27 for Q60, of 672,800.
- **Gap zones:** Z₄₀ holds 61% of ∫r² on 30% of the area (ratio 2.08, "across the gap"). But r is 0.0005 px RMS, because B30 barely moved, so the attribution means nothing here.

**What this shows:**

- **The verdict is void, and claims 2 and 7 broke.** Q60 went 23% below B60 on the 15 views it kept, and 12% lower on held-out views. It solved a different problem (15 views), so B60 may still be a minimum of the 16-view problem; but B30 had no chance to make the same move, since it kept view 9. The "verified" R60 test can't tell a stall from a minimum when every fresh LM start stalls the same way. B30 started from the same stall. B30b (Design) replaces it.
- **There was no E jump.** The 3.8% was view 9 leaving the mean. Per view, Π₆₀(B30) is within 1.5% of B60 except views 0 and 5 (−1.6%, −1.2%), view 10 (+1.4%, its close corner pair gone) and view 9 (invalid; B60 has a close pair there too). Views with a corner pair closer than 2σ sit next to a validity edge.
- **Fixes (study):** H60 is now picked by fresh mean TV over the solve views valid for both fields, not by solve E; `logRun` lists the views a solve left out at its start; the jump diagnostic's mean no longer counts invalid views as 0.
- **Why LM stalls at B60** (trial log, 295e968, re-running R60-1): every trial from μ 1e-3 to 2.7e5 was refused because a view's outline went invalid (1 view, once 2). The first, at μ 1e-3, predicted a drop of 0.151 (11% of E). Only at μ 6.9e7 and above did the step keep every view, and those steps predict drops of 1e-10. So B60 is a **validity stall**: the descent direction leaves the set where all 16 views are valid. That is a wall of the solve's feasible set, not a minimum of E. ec69499 logs which view is lost and why: **every lost view is "1 arc ends without a matching start"** (`matchCorners`: an open arc's end lies more than 1e-6 px from every arc start). View 3 at μ ≤ 8e-3 (with view 10 once), view 9 from μ 6.4e-2 to 2.7e5. Views 9 and 10 are the two with a corner pair closer than 2σ at B60, and descent removes corner pairs (Q60 did, in 7 held-out views), so the solve is pushed into an event the outline builder doesn't handle. `WF_STUDY=coupling-edge` bisects B60 → Π₆₀(B30) to view 9's edge and dumps the arcs on both sides.
- **View 9's edge** (`coupling-edge`, 59878f6): at s ≈ 3.378e-4 along B60 → Π₆₀(B30), about 1e-6 px of width change. Before it the outline has 4 arcs, all on surface 0, σ = +1: arcs 0 (79 px) and 1 (409 px) are joined by a 6-point, **0.365 px** arc 2 through two corners turning −0.090° and −0.086°. After it, arc 2 is gone, arcs 0 and 1 keep their ends, and arc 0's end is 0.365 px from arc 1's start. A finite arc vanishes in one step while the neighbours' cuts stay put. With turning angles that small, the curves that meet there are almost tangent, so the visibility test across those 0.365 px is ill-conditioned. Which disc covers the cuts is logged next.
- **Step 4's b = 3 results** came from the same kind of `converged-E` stop, so their E may sit above what b = 3 reaches.

### T4 B30b (test machine, 2026-12-15, ec69499)

- **H60 pick, fresh over the 16 solve views valid for both:** B60 1.35163, Q60 1.27380, so H60 is Q60. Q60's own solve E of 1.002 is a 15-view mean.
- **B30b** (H60 refined to h = 30, all 16 views): `converged-E` after 11 steps (26.4 min), E 1.274 → 1.016 (−20%); 4 topology changes; no views left out.
  - Step 1's trials: μ 1e-3 lost view 14; μ 2e-3 and 8e-3 raised E (to 3.01 and 2.46); μ 6.4e-2 lost views 5 and 9; μ 1 raised E; μ 33 was accepted (gain 0.66). The step size is now limited by E as well as by lost views.
- **H60 → B30b, held-out** (97 of 98 matched): mean gain +4.6% ± 2.6% (SE), median −0.1%, bootstrap 95% [−0.1%, 10.0%], mean E 2.233 → 2.223 (0.4%). **Undecided.**
- **Solve views** (14 of 16 matched): +12.5%, bootstrap [1.1%, 27.5%], mean E 1.163 → 0.917.
- **Reading:** the solve views gain much more than the held-out views. Part of the solve-view gain is view 9 coming back: Q60 gave it up, and B30b solves it again. On held-out views h = 30 is worth 0–10%, with the median at zero. That isn't decisive, and both runs were still stopped by lost views (`docs/plans/outline-short-pieces.md`), so neither is at a minimum of its own problem.

### T3 B30b (test machine, 2026-12-15, ec69499)

- **H60 pick:** B60 3.89588, Q60 3.89388 over 16 views, so H60 is Q60.
- **B30b:** steps 1–4 went 3.89400 → 3.89115. At step 4 (3 small steps, so `converged-E`) the grid check failed. The solve rolled back to the start, with t halved. `lm.small` was not reset, so the next damped step (μ 8.5e5, a drop of 7e-8) fired `converged-E` at once. B30b ended at its start, and every gain is exactly 0.00% ("h = 60 holds", void).
- **Fixed** (solve.ts): a rollback resets `lm.small`. The run summaries now report rollbacks.
- Why the check failed (hidden resampled points) isn't logged. It is likely a lens the warm build missed, which the dense check finds (`docs/plans/outline-short-pieces.md`).
- Step 1's trials on T3: μ 1e-3 to 1 mostly raised E (4.09, 4.07, 4.02, 3.91); μ 8e-3 lost view 15.

### T3, paint 8 (test machine, 2026-12-14, aabd306)

- **Pre-run check:** `b3-cont` stopped on `converged-E` after 20 steps at E 3.896; last check's LM μ 3.9e3; last steps' stepRms 3–7e-6.
- **R60-1:** start E off the stored E by 5.2e-6 (flagged against a 1e-6 limit, which was too tight: about 2e-5 in E). Flat for 3 steps, gain 0.000%.
- **B30:** flat for 6 steps (19.6 min), E 3.896, no topology change.
- **Π₆₀(B30):** 0.0011 px RMS from B30; the banded fit clamped 6 samples at lo, with KKT residual 1.3e-2 (status optimal, no violation). Its E was 3.899, slightly up, unlike T4's drop.
- **Q60:** `converged-E` after 19 steps (43.3 min), E 3.899 → 3.894 (−0.12%); a rollback at the step-5 check halved t. H60 is Q60, 0.05% below B60.
- **H60 → B30, held-out** (95 of 97 matched): −0.08% ± 0.05% (SE), bootstrap 95% [−0.17%, 0.01%]. Verdict: h = 60 holds.
- **Solve views:** −0.20%, bootstrap [−0.78%, 0.18%]. B60 → B30 held-out: 0.00%.
- **Gap zones:** Z₄₀ ratio 0.80, "general refinement"; r is 0.0011 px RMS, so this means nothing either.

**What this shows:**

- On T3, B60 is close to the best h = 60 field found, so H60 → B30 is a fair comparison, and h = 30 gains nothing.
- But B30 never moved, as on T4: every fresh LM start in this study has stalled for its first 3+ steps. "h = 60 holds" on T3 says that LM at h = 30 doesn't leave B60, not that no h = 30 field is better. The trial log and B30b test this.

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

**Revised in the second version** (below), after `docs/plans/width-field-metric.md` dealt with the damping (an inequality active set), the data term (a width band) and held-out noise (the blurred metric).

## Pressure test of the second version (2026-12-13)

A fresh subagent got the plan and the code. This machine was short of memory, so it ran no solves; its scripts are in the session scratchpad (`pt-coupling2/`).

| #   | Claim                                                     | Verdict                                   | Evidence                                                                                                                                                     |
| --- | --------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Refinement is exact, start feasible                       | Survived                                  | `refineTo` on random h = 60 fields: max \|w₆₀ − w₃₀\| 2.7e-14 on T3 (79k points), 2.1e-14 on T4 (124k); h = 30 `weights` never threw.                        |
| 1b  | P = 288 / 564 (T3), 456 / 964 (T4)                        | Survived                                  | Measured. Samples: T3 429,648, T4 672,800.                                                                                                                   |
| 2   | `b3-cont` ends are h = 60 minima                          | Untested, needs a run                     | `converged-E` can fire with μ large.                                                                                                                         |
| 3   | B30 descends and stops within 60 steps                    | Untested, needs a run                     | T4 p4 b3 long hit the 60 cap still falling; `check-failed` happened twice in the band study.                                                                 |
| 4   | Step cost ≤ 3×, memory fits                               | At risk                                   | Algebra fine (Cholesky ~3e8 flops). The h = 30 model is poor at small μ, so more LM trials per step. The data term's rows take 1.0–1.2 GB on T4 at either h. |
| 5   | Gains resolvable at n = 64                                | At risk                                   | Validation 8's per-view SDs were 2.8–11.6%; at SD 12% "holds" needs ḡ < −1%. Held-out views' median spacing 17°: correlated.                                 |
| 5b  | Held-out views are held out                               | At risk                                   | `rotatedViews(64, 7)` against `hemisphereViews(16)` (±): closest 2.0°, 19 of 64 within 10°.                                                                  |
| 6   | E comparable across corner-count changes                  | Survived for births, at risk for contacts | One contact (jump ≈ 24 against E 0–7) moves ḡ over 64 views by 2.3–4.7%.                                                                                     |
| 6b  | log(E₆₀/E₃₀) well behaved                                 | At risk                                   | T4 has views with E ≈ 0.                                                                                                                                     |
| 7   | The 2% bar is above solver scatter                        | **Broke**                                 | The plan's own evidence: 6% between runs of one band.                                                                                                        |
| 8   | The normal-ray facing region F separates the gap          | **Broke**                                 | T4: 0.0% of area (no ray re-hits the surface within 200 px). T3: 2.4–3.0%, fingers only, no palm. Within 40 px of another blend part and facing it: T4 4.5%. |
| U1  | E(B30) ≤ E(B60) on solve views                            | Survived                                  | LM accepts only lower E; no views dropped. Comparing against R60's end would break it.                                                                       |
| U2  | B30's gain is resolution, not escape from an h = 60 stall | Untested; the design couldn't tell        | —                                                                                                                                                            |
| U3  | The code-change list is current                           | Partly stale                              | `refineTo` already exists.                                                                                                                                   |
| U4  | Near-null coefficients harmless at h = 30                 | Minor risk                                | T4 h = 30: 110 of 964 coefficients have no sample in their support; only the damping holds them.                                                             |

## How the plan changed

**After the second pressure test (2026-12-13):**

- **Q60, a projection control:** B30's widths fitted back to h = 60 in the band, then polished by h = 60 LM. B30 is compared against the better of B60 and Q60 (U2).
- **R60 is repeated** until a restart gains under 0.5%, and B30 starts from that verified minimum, so E(B30) ≤ E(B60) still holds (U1).
- **The bar is 5%,** justified by cost, not by solver scatter, which Q60 now controls (7).
- **Scoring:** 128 held-out views minus those within 10° of a solve view; ε-regularized log gains; contact views set aside and counted; median and bootstrap next to mean ± 2 SE; B30 must stop on `converged-E` for a verdict (5, 5b, 6, 6b).
- **Attribution** uses the part h = 60 can't represent, r = w₃₀ − Π₆₀(w₃₀), in zones within D of another blend part, instead of the normal-ray region (8).
- **Pre-run checks** on the stored ends; runs in sequence to fit memory; every field scored through the h = 30 model.

## Rerun after the outline fixes (2026-12-16)

- The outline fixes in `docs/plans/outline-short-pieces.md` (lens refinement 5cb10e5, orientation 47d3b81, midpoint guard 5c6b161, tracing 1/4-edge rule f75d71e, inward-turning tails ac162b4) remove the validity walls that stopped LM from B60 on T4. The lost views were 9, 3 and 10.
- **R60-1 from B60 now converges** (peer, ac162b4): E 1.35172 → 1.02876 (−23.9%) in 16 steps, with no lost trial. Before, R60 was flat, and Q60 (1.300 → 1.002) looked like a gain only h = 30 could find.
- **So every verdict above is void.** They compared h = 60 runs that were stuck behind walls with coupled runs that went round them. The study is rerunning end to end at ac162b4; results go here.
- **R60-2 (restart 2):** E 1.02876 → 1.02126 (−0.73%) in 6 steps (25.9 min). No lost trials, rollbacks or dropped views; all QPs optimal.
  - After step 3, nothing is accepted until μ ≈ 5e8. At small μ the trials rise by up to +6.5% (1.088): the linear model holds only for tiny steps, so this is a local minimum at h = 60.
  - The data term fell, 2.998 → 2.789.
- **First rerun attempt (peer, ac162b4): only the R60 rounds were new.** The store kept every later stage, cached under its stage name alone (`-B30`, `-Q60`, `-B30b`, `-fit`, `-pick-B60`, `-held-B60`, …), so B30, Q60, B30b and the held-out scores were all reused from ec69499. They were computed from the old B60, so the pick and held-out lines compared Q60 with pre-R60 coefficients.
  - **Fix:** `bandSolve` records a digest of its start (`<key>.from`) and solves afresh if a stored run or checkpoint started elsewhere. The fit records the B30 it was fitted to. The pick and score caches carry their coefficients' digest in the key. A stored run with no recorded start is still reused, with a log line saying so, so a rerun starts from a store cleared of later stages.

### T4 (ear), paint 8, rerun at 247d921: h = 60 holds

- **R60:** 1.35172 → 1.02876 → 1.02126 → 1.02126 (rounds 1–3, no lost trials).
- **B30**, refined from B60, starts at B60's E and converges in 3 steps without moving (μ ≈ 3.5e10 for a 7e-11 drop). Small-μ trials rise, to as much as +0.34, against predicted drops of 0.13.
- **The fit Π₆₀(B30)** has an RMS residual of 0.0005 px. Q60 starts 0.0012 above B60 because of a bias in the fit itself, not the band (see the pressure test below). The banded fit's KKT residual of 1.5e-2 is harmless: it is relative to a gradient that is already about 4e-15.
- **Q60:** 1.02248 → 1.02230 (−0.02%, 11 steps), above B60.
- **Pick:** H60 = B60 (fresh mean TV on the 16 solve views: B60 1.02113, Q60 1.02218).
- **Scores, 98 held-out and 16 solve views, no topology changes:**
  - H60 → B30 and H60 → B30b: exactly 0.00% (B30 and B30b are B60). Verdict: **h = 60 holds**.
  - B60 → Q60: +0.12% held-out (95% [0.07%, 0.17%]), but Q60 is 0.1% worse on the solve views.
- **Reading (corrected 2026-12-16):** LM at h = 30 does not leave B60. That is a local result: B30 and B30b both start at B60 refined, so they are the same run. It does not show that h = 30 has nothing better; see "What the rerun does not settle" below.

### T3 (fingers), paint 8, rerun at 247d921: LM at h = 30 does not leave B60

- **R60-1:** 3.89601 → 3.89600 (gain 0.000%, no lost trials). The start E is off the stored one by 5.2e-6, as at ec69499.
- **B30 and B30b** (the same start, the same trials): 3.89600 → 3.89599 in 5 steps. Two trials in each, μ 1e-3 and 2e-3, lost view 14 ("1 arc ends without a matching start"). The next trials, at smaller steps, all rose (4.42, 4.18, 4.01). View 14 is being diagnosed.
- **Q60:** 3.89859 → about 3.898 (−0.02%, 8 steps), above B60. The banded fit's KKT residual is 1.2e-2.
- **Pick:** H60 = B60 (fresh mean TV: B60 3.89588, Q60 3.89753).
- **Scores, 97 held-out views:** H60 → B30 and H60 → B30b 0.00%, printed verdict "h = 60 holds"; B60 → Q60 +0.15% (95% [−0.04%, 0.35%]). Solve view 15 changes topology (2 → 4 corners) with E 0.703 on both sides.

### What the rerun does not settle

- **The old T4 fields beat the new B60 on the numbers we have.** Means over all 98 held-out views add back view 51, which the paired line left out.

  | Field | Outline code | Mean TV, 16 solve views | Held-out mean E, 98 views |
  | --- | --- | --- | --- |
  | new B60 (h = 60) | 247d921 | 1.0211 | 2.388 |
  | old Q60 (h = 60) | ec69499 | 1.2738 | 2.214 |
  | old B30b (h = 30) | ec69499 | 1.016 (the solver's E, which adds about 1.5e-4 of data term) | 2.217 |

  - Old B30b is 0.5% lower on the solve views and about 7% lower on the held-out mean. These are unpaired means from two versions of the outline code, so they need a fresh paired evaluation.
  - Old Q60 is an h = 60 field and does as well held-out, so this points at least as much to a different basin as to a need for h = 30.
- **So the study so far shows:** LM stalls at B60 at both spacings. That isn't proof of a local minimum: `converged-E` only means three accepted steps in a row under 1e-6, and R60-1 stopped that way before a restart gained 0.73%.
- A control starting from old B30b was drafted here. Its pressure test broke it; the replacement is below.

### Pressure test of the control (2026-12-16): redesigned

A fresh subagent got the plan and the code, and ran probes on two T4 h = 60 fields (old B60 and the lost0.0 trial). The old Q60 and B30b coefficients are only on the test machine.

- **The fit was biased (confirmed and fixed).** A field that h = 60 represents exactly came back 5.3e-4 px RMS off, +0.0010 in E; the band added only +0.00005. The cause is the ridge in the normal equations acting on near-null coefficients of up to 3.7e5.
  - Fix: `projection` fits only the difference from a known h = 60 field, with correction passes. Round trips are now within 2e-13 px against the same field and 4e-8 px from a different one.
  - In the 247d921 rerun, B30 was B60 refined, so ∫r² and its zone shares there measured this error, on T4 and T3 alike. They say nothing about where h = 60 falls short.
- **`bandSolve` could return a stale result after an interruption (fixed).** It wrote the new start's digest before clearing the old result. The old result and checkpoint are now set aside as `.stale` first. The 247d921 rerun is not affected: its store held no later stages.
- **Old and new outline code agree:** within 1.5e-8 relative on all 93 evaluations valid in both. So the code version probably does not explain the 7%.
- **The 7% is weak evidence:** it is 16.8 in summed E over 98 views, and one contact jump is about 24. The ratio of means can even disagree in sign with the study's statistic (mean log gain). The old fields were also singled out on these same views.
- **Misreadings the drafted control allowed:** the fit's error taken for a need for h = 30; X60 restarted but X30′ not (worth about 1%); X30′ leaving X30's basin now that the walls are gone; no rule for "clearly lower"; one start, which can't separate h from path luck.

### Control, redesigned (T4; built 2026-12-16, not yet run)

1. Score old B30b (X30), old Q60 and the new B60 afresh, paired, with `gains()`. List the views that carry the difference. If the lead goes away or sits in one or two views, stop here.
2. **X30′:** LM at h = 30 from X30, with R60-style restarts.
3. **Y60:** LM at h = 60 from old Q60, with the same restarts. Old B30b started from old Q60, so this is the same start at the other spacing, with no fit.
4. Fit X30′ at h = 60 and score it before any LM. If it is within tolerance of X30′, h = 60 can represent that field. Otherwise run LM from it (X60).
5. Refine the best h = 60 end to h = 30 and run LM.
6. Score the finalists on fresh held-out views (`rotatedViews(256, 11)`, at least 10° from the solve views and 5° from the old held-out set: 97 views).
- **Rule, fixed in advance:** best h = 60 end against best h = 30 end, on the existing 5% rule, with no view left out and a last restart under 0.5%.
  - **h = 60 holds** if the gain's upper bound is under 5%.
  - **h = 30 is worth something** only if the lower bound is over 5%, step 5 keeps the gain, and a second start agrees (h = 30 LM from b3-cont, whose h = 60 partner ends at 1.0213).
  - Otherwise: undecided, basin scatter.
- **Cheapest version:** steps 1–4 without X60, then step 6; about 2–4 h on the test machine. It can show that h = 60 is enough, but not that h = 30 is needed.
- **Order:** fix the false tail behind T3's view 14 first (`docs/plans/outline-short-pieces.md`), since a lost view can block these runs the same way.
- **Built:** `tests/width_field_coupling_basin.test.ts` (WF_STUDY=coupling-basin), the cheapest version with X60 if the fit needs it. Shared pieces moved to `tests/harness/coupling.ts`.
  - **Gate after step 1:** it goes on only if X30's summed held-out lead over B60 stays positive without its best 2 views. `WF_STAGE=score` always stops there.
  - The stored fields are checked on loading: mean TV on the solve views within 0.2% of the recorded values, and inside the band.
  - The best h = 60 end is chosen on the solve views only, before the fresh views (97) are scored.
  - A positive gain for h = 30 is reported as provisional. The cross-back solve and the second start (step 5 and the rule) are not built; they are needed only then.
  - Smoke-tested end to end on this machine with stand-in fields, 3 views per set and pre-filled solves. No LM was run.
- **The false tail is fixed** (1e26868: T3 view 14 is valid along both its lost steps), so the control can run.


### Basin control, stage 1: the old field's held-out lead is real (peer, f9f02cf, 2026-12-16)

- **Fields confirmed on loading:** mean TV on the 16 solve views is 1.02113 (B60), 1.27380 (old Q60) and 1.01573 (X30). All are valid on every solve view and inside the band.
- **Held-out views, log gain over views with matching topology:**

  | Comparison | Views | Mean gain ± SE | Median | Bootstrap 95% |
  | --- | --- | --- | --- | --- |
  | B60 → X30 (h = 30) | 89 | 9.98% ± 3.96% | 7.41% | [2.61%, 18.05%] |
  | B60 → old Q60 (h = 60) | 87 | 8.67% ± 4.73% | 6.55% | [−0.54%, 17.97%] |
  | old Q60 → X30 | 97 | 4.56% ± 2.61% | −0.14% | [−0.10%, 9.96%] |

- **Gate: go.** X30's summed lead over B60 is 16.73 over 98 views, and 13.30 without its best 2. The largest single contribution is 2.06 (view 97), so the pressure test's concern that one contact jump could supply it all is ruled out.
- **Reading so far:**
  - On these views B60 generalizes worse than both old fields, though it is far below old Q60 on the solve views and level with X30 there (1.0211 against 1.0157).
  - Old Q60 is an h = 60 field and has most of X30's lead. That points to the basin more than to h = 30; stage 2 tests it.
  - X30 was singled out on these same views, so the size of the lead is likely optimistic. Stage 2 uses fresh ones.
- Stage 2 (the solves) is finished; results below.

### Basin control, stage 2 (peer, f9f02cf, finished 2026-12-16, 4.2 h after the trial)

- **X30p-1** (h = 30 LM from X30): E 1.016 → 1.010 (−0.53%), `converged-E` after 26 steps (70.2 min). Data term 3.1467.
  - 5 topology changes, no rollbacks, no lost trials, every QP optimal, no view left out at the start.
  - A gain of 0.53% is over the 0.5% restart tolerance, so a second round ran.
- **X30p-2:** 0.00% in 3 steps (15.4 min), `converged-E`, no topology changes or lost trials. X30p is settled at E 1.010.
- **Y60-1** (h = 60 LM from old Q60): E 1.274 → 1.050 (−17.58%), `converged-E` after 14 steps (35.7 min). Data term 3.2897.
  - 8 topology changes, no rollbacks, every QP optimal, no view left out at the start.
  - One lost trial, 11.1 at μ 6.3e-2: view 3, "refinement failed while trimming". LM went on past it.
  - Still 4% above X30p and 2.8% above B60 on the solve views.
- **Y60-2:** 0.00% in 3 steps (17.9 min), `converged-E`, no topology changes. Y60 is settled at E 1.050.
  - Trial 0.3 (μ 6.4e-2) lost view 3 the same way as 11.1, with the same predicted drop (1.77e-2).
  - **The lost view is not what stops Y60.** The trials on both sides of each loss raised E, by 0.15 and 0.11 in Y60-1 and by 0.18 and 0.05 in Y60-2. Every smaller step rose too, until the step was too small to matter (μ 8.5e6 and 2.7e5).
  - The solver's model is far off along these steps: at μ ≈ 32 it predicts a drop of 4.6e-4 and E rises by 0.012. So the stall marks where LM can make no progress, not a proven minimum, the same as at B60.
  - Both lost trials are kept on the test machine (`T4-p8-basin-Y60-1.lost11.1`, `T4-p8-basin-Y60-2.lost0.3`) for a later look at the trimming failure.
- **X30p fitted at h = 60, before any LM:** 1.02609 on the solve views against 1.01034 for X30p (1.56% worse), no invalid views. RMS residual 1.07e-2 px, far above the fit's own error (4e-8 px); QP optimal.
  - That is over the 0.5% limit, so LM runs from the fit (X60). The fit minimizes width error, not E, so this does not yet show that h = 60 can't reach 1.010.
- **X60-1** (h = 60 LM from the fit): E 1.026 → 1.025 (−0.17%), `converged-E` after 29 steps (68.1 min), 13 topology changes, no lost trials. Under 0.5%, so X60 is settled.
- **Written before the fresh views were scored:** B60 is the lowest h = 60 end on the solve views (about 1.021, against 1.025 for X60 and 1.050 for Y60), so the rule should compare B60 with X30p.
  - B60 did badly on the old held-out views (X30 led it by 10%), so X30p may well win that comparison because of the basin.
  - The X60 → X30p line separates the two: both come from the same field, so its gain is closer to what h = 30 itself is worth. The rule's verdict still stands as fixed; this line only explains it.
- **Solve views, all fields valid on all 16:** X30p 1.010, B60 1.021, X60 1.024, Y60 1.050. Best h = 60 end: B60.
- **Fresh views, B60 → X30p: "h = 60 fails" (provisional).** Mean log gain 14.24% ± 3.59% (SE), median 6.86%, bootstrap 95% [7.72%, 21.75%], over 87 of 97 views. Mean E 2.534 → 2.373 (6.35%).
  - The lower bound is over 5%, so the first condition for h = 30 is met. The cross-back solve and the second start are still needed.
  - The mean is pulled up by views with large relative changes (SD 33.5%; 14 views have E below ε = 0.127). The median and the ratio of means are both near 6–7%.
  - The 10 views left out for changed topology all favour X30p: it has 2 fewer corners and lower E in each (for example view 15, 1.924 → 0.047).
  - The gain falls by 1.18% per degree from the nearest solve view.
- **Fresh views, Y60 → X30p: no gain.** Mean log gain −0.03% ± 1.50% (SE), median −0.09%, bootstrap 95% [−3.03%, 2.87%], over all 97 views with no topology changes. Mean E 2.261 → 2.270 (−0.43%).
  - So an h = 60 field from the same start does as well as X30p away from the solve views, and the upper bound is under 5%. B60's loss above is the basin, not the spacing.
  - Y60 was not the end the rule picked, so this explains the verdict rather than replacing it. It was one of three h = 60 ends compared.
  - **The solve views misled the choice.** Y60 is the worst h = 60 end there (1.050 against B60's 1.021) and is far better on the fresh ones (mean E over all 97: Y60 2.261, X30p 2.270, B60 2.533). X30p's 4% lead over Y60 on the solve views does not carry over to fresh ones.
- **Fresh views, X60 → X30p: under 2%.** Mean log gain 0.90% ± 0.53% (SE), median 0.33%, bootstrap 95% [−0.04%, 1.98%], over all 97 views with no topology changes. Mean E 2.281 → 2.270 (0.45%).

### Basin control: conclusion for T4

| Field | h | Start | Mean TV, 16 solve views | Mean E, 97 fresh views |
| --- | --- | --- | --- | --- |
| Y60 | 60 | old Q60 | 1.050 | 2.261 |
| X30p | 30 | old B30b | 1.010 | 2.270 |
| X60 | 60 | X30p fitted at h = 60 | 1.024 | 2.281 |
| B60 | 60 | the main study's R60 rounds | 1.021 | 2.533 |

(B60's fresh mean is worked out from the reported 87-view mean plus the 10 views with changed topology. The same sum for X30p gives its reported 2.270.)

- **The rule's outcome is "h = 60 fails", provisional,** because it had to compare B60. The other two lines explain it: two h = 60 fields come within 2–3% of X30p at the upper bound, so the gain over B60 is the basin.
- **Decision (Joe, 2026-12-16): keep h = 60 on T4,** and drop the cross-back solve and the second start. They were there to confirm a need for h = 30, and these lines leave little to confirm. Next: `docs/plans/width-field-views.md`.
- **Not shown:**
  - T3. There the rerun only shows that LM at h = 30 does not leave B60.
  - That h = 30 would add nothing with more solve views: a better-constrained solve might use the extra freedom.
- **The larger problem is the solve views.** B60 is 12% worse than Y60 on fresh views while scoring 2.8% better on the 16 solve views, and fresh E is more than twice the solve-view E for every field. The next study should test more solve views at h = 60.
- Figures and the full store are on the test machine, in `out/width-field/coupling-basin/`.
