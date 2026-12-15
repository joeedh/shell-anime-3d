# Plan: a screen-resolution outline metric, a width band, and a solver that respects bounds

Follows the coupling plan's pressure test (`docs/plans/width-field-coupling.md`), which found the coupling question can't be answered with the current E. Revised twice after pressure tests (both at the end); this is the third version, 2026-12-02.

## Why

- **TV(κ′) is unbounded near a swallowtail's birth.** On T4 at a constant 6 px, held-out view 5 of the acceptance study has TV ≈ 28,000, converged under refinement; typical views have 0.03–27. Sweeping w across the birth, it peaks at 1.6e13 (w = 5.9725). The feature is a swallowtail about 1e-3 px across, invisible when rendered.
- That one property explains most of the coupling pressure test:
  - per-view held-out noise of about 5% between nearby fields: whether a view lands near such an event is luck;
  - one held-out view (TV ≈ 540) carrying 85% of summed E;
  - overfitting: 16 solve views, and the solve spends its steps removing spikes that are sharp in view direction as well.
- **E jumps when topology changes.** A near-cusp carries huge TV; once it becomes a swallowtail, the trimmed corner carries none. The solve counts these changes and drops views after 3.
- **The paint is not a constraint.** At λ₀ the data term is under 0.03% of E; widths roam over 1–10 px around a 6 px paint, held only by wMin = 1.
- **The solver can't hold a bound.** `activeSetStep` pins every sample a step would push below wMin to wMin + 0.01 as an equality. In the h = 30 trials that is 25–44% of samples; no step, including δ = 0, satisfies the pins, and every trial's own model predicts E rising. h = 60 does the same. Any band would hit it.

## Order of work

Each step is tested before the next starts.

1. The inequality active set (§4). Then rerun the h = 30 descent test.
2. The model's rejected states near a swallowtail's birth (§5).
3. The blurred metric (§1–2).
4. The band sweep (§3).
5. Then the coupling plan again, revised against this one.

## 1. The metric: TV of κ′ of the outline blurred at σ

- **Outlines as loops.** The arcs of a view are chained through their corners (`matchCorners` already pairs them) into closed loops. Along a loop the normal angle θ(s) is continuous on arcs and jumps by the turning angle α at each corner.
- **Blur.** κ is treated as a measure: dθ/ds on the arcs plus α·δ at each corner. κ′_σ = g′_σ ∗ κ, around the closed loop.
- **σ = 0.5 px** by default (about the antialiasing scale). Results are also reported at 0.25 and 1 px.
- **The grid.** TV(κ′_σ) on a uniform grid at σ/16 (σ/8 has 0.14–0.27% phase noise, σ/16 0.03–0.08%). Alternatively the corner terms analytically, if the grid cost is too high.
- **What it does to features:**
  - Features much wider than σ: unchanged to O(σ²/ℓ²) for a feature of width ℓ (0.3% on an ellipse at σ = 0.5).
  - A corner of angle α costs 0.97 α/σ² when it is more than a few σ from other features.
  - A near-cusp of radius r ≪ σ that turns by Δθ costs about 0.97 Δθ/σ², however small r is. TV is bounded.
  - **Near-cusps of radius comparable to σ are changed**, by about 3× at σ = 0.5 (T4 view 0, r ≈ 1.8 px). That is intended: they are below the scale the outline is drawn at.

### Corners: every corner is priced in full

Every corner enters κ as α·δ and is blurred with the rest of the loop. Corner counts and angles are reported per view.

- **Why every corner:** leaving any corner out of E rewards growing a swallowtail into a visible notch. Unpriced, ear view 5's E falls 2.10 → 0.67 as its swallowtail grows; priced, E rises +0.8/px on ear view 5 and +1.8/px on T3 view 1. Corners can't be split into kinds either: T3 and T4 are single blended surfaces, and the hidden length between a corner's pieces runs continuously from 0.001 to over 100 px.
- **Births are smooth:** a swallowtail's corner is born at zero angle, and its blurred cost takes over from the near-cusp's smoothly (ear view 5: E 3.97 → 4.04 over w 5.95–6.05).
- **Known costs, accepted:**
  - **Contacts make E jump**, by the blurred cost of the two corners that vanish (two spheres: 24 → 0 across 0.002 px). The solve treats a contact like other topology changes: the line search sees the jump in true E, and the view's change counts toward its drop limit. Contact counts are reported per solve.
  - **Occlusion corners push widths**, 20–100× harder than the smooth term near them, because their angle changes with w. The band (§3) bounds how far that push can move the field. The band sweep reports E split into smooth and corner parts so the push is visible.
  - **Corners about σ apart partly cancel** (T3 at φ = 48–51°: 10.71, 6.59, 11.62). Validation 6 reports it; the solved fields are checked for corner pairs closer than 2σ against the starting fields.
  - **Corners dominate E** (about 90% on T3 and T4 at constant w). The figures show it; E's smooth part is reported separately so its progress is visible.

## 2. The linearization

- κ′_σ at grid point s_j: the smooth part Σ_i k_i [g_σ(s_j − a_i) − g_σ(s_j − b_i)] over sample segments, plus α_c g′_σ(s_j − s_c) per corner.
- Under a field change: δθ_i = −ε′_i at material points (as now); δs_i from the chord lengths (as now); each corner's position s_c and angle α_c move with the corner rows (`cornerRows`, as now).
- IRLS rows on |Δκ′_σ| over the grid, as now, so `ViewRows` and the solve are unchanged.
- **Test:** rows against central differences on T1–T4, 3 views each, including ear view 5 and one view per scene with an occlusion corner; per-view TV slope within 2%.

### As built (step 3, 2026-12-04, branch `wf-blur`)

- **Code:** `general/blur.ts` (loops, κ as a measure, κ′_σ and its extrema, E), `general/blur_rows.ts` (rows), `sigma` options on `GeneralOutline.view` and `generalModel` (0 keeps the unblurred TV). Tests: `tests/width_field_blur.test.ts`.
- **E is the TV over the extrema of κ′_σ**, not over a grid. κ′_σ is smooth, so TV between consecutive extrema is |Δ|, exactly. The extrema are the zeros of κ″_σ: bracketed on a σ/16 grid, then Newton with bisection to 1e-12 px. A local minimum of |κ″_σ| that doesn't change sign is searched for a hidden pair (golden section).
  - The first version took the parabola vertex through three grid values. It is off by about 1e-3 px, which left a grid-phase error of about 1e-5 in E as corners moved along the grid. That broke every finite-difference check (2–46% on views with corners) though the rows were right (`docs/debugging.md`).
  - Missing a close pair moved E by 1e-5 on ear view 5, depending on the field.
- **Rows only at the extrema.** Changed from the plan's grid. TV's derivative is Σ ±δκ′_σ at the extrema (κ″_σ = 0 there), so rows at the extrema are exact. Extra rows every σ/2 gave the same slope to 5 digits at 10× the cost. Views have 4–24 rows.
- **Rows at material points.** Each row point stays at a fixed fraction of its segment. Positions enter only as offsets from it, which are sums of the intervals' δL between them. Every row reads only the samples within 7σ, and `arcLinear` linearizes only those samples (`blurNeed`).
- **Corners slide.** A corner moves along arc A by δs_A and along arc B by δs_B. A grows, B shrinks at its start, and the turn swept (κ_A δs_A − κ_B δs_B) sits at the corner with δα.
- **Results:**
  - Analytic: circle 0; isolated corners equal to 0.968·Σ|α|/σ² to 4 digits at σ 0.25 / 0.5 / 1; ellipse −0.08% / −0.31% / −1.2% against unblurred.
  - Two circles with exact ε, ε′ and δL (12 cases, radii 30 down to 2.5 px): slope equal to finite differences to 0.0000%.
  - T1–T4 (13 views, including ear view 5): worst slope error 0.021%.
  - Cost on T3: Jacobian 0.116 s per view (`arcLinear` 0.088, rows 0.028), against 0.3 s; forward blur 0.07 s per view.
  - **Births** (validation 2; constant w at w₀ ± 0.05 in steps of 0.005, and 1e-6 … 1e-2 on both sides): E and dE/dw continuous through all three. Largest slope change against the median: 1.06× (ear view 5), 1.05× (T3 view 1 at 7.99), 1.02× (T3 view 1 at 3.46), against a limit of 3×. Across w₀ ± 1e-6, E moves by 2e-6.
  - **Contact** (validation 3; two spheres r 60 at ±x₀, w 6): the jump at x₀ = 66 is 24.05597, equal to the vanishing corners' 0.968·Σ|α|/σ² to every printed digit. Before contact, E equals the corners' cost to under 1% at every x₀. It steepens toward contact because the corners' angle goes to π like √(66 − x₀). After contact, E is 0.
  - **View direction** (validation 6; 64 views on a great circle tilted 30°, w 6): the largest change between neighbouring views over the mean E is 0.18 on T3 (unblurred 13.8) and 1.09 on T4 (unblurred 29.1). On T4, E runs from 0.000 to 7.3: views that see only the head's circle have E near 0, and the largest step is corners appearing. No T3 view dips at the φ = 48–51° corner cancellation the pressure test reported, on this circle.
  - **Regressions:** the swallowtail births (3/3), the general Jacobian's δκ′ and corner rows pass. The unblurred `viewRows` cost check is at 0.305 s against 0.3 (accepted). The blurred path doesn't use it.
- **Not done:** validation 4 (support model blurred the same way) and 7 (short solves with the band, after step 4); 8 (held-out noise) goes with the band sweep.

## 3. The width band

- Each data sample s gets bounds wLo_s = max(wMin, paint_s − b) and wHi_s = paint_s + b, held by the active set of §4.
- The ridge and λ stay as now. λ can then be small: the band, not λ, keeps the field near the paint.
- **Choosing b** (this plan's study):
  - Solve T3 and T4 with b ∈ {0.5, 1, 2, 3, 4} px and unbounded (wMin = 1 only), at σ = 0.5, from `A.fit(paint)`.
  - Report each band's share of the unbounded E reduction, split into the smooth part and the corners; the fraction of samples at each bound; and the active set's iterations and time per trial.
  - **Expect no knee.** The unbounded trunk moved 68% of samples more than 2 px from paint, so every b ≤ 2 binds almost everywhere. The curve is reported and b is chosen from it and the figures, saying how. The 80% rule is reported but not binding.
  - Run two paints, 4 and 8 px. At paint 4, wLo clips at wMin for b ≥ 3: those bands are reported as one-sided. If the curve scales with the paint, the band is relative (b = r·paint); otherwise absolute.
  - Figures: widths on the surface and two views' outlines per band, for review.

### Results so far (step 4, T3, 2026-12-05, branch `wf-band`)

- **Code:** `tests/width_field_band_study.test.ts` (`WF_STUDY=band`, `WF_OUT` required). 16 views, 20 LM steps, σ = 0.5, λ = 4.6e-5, from `A.fit(paint)` (within ±5e-7 px of the paint). Run on another machine, about 35 min per band; T4 still running.
- **Mean blurred E at the end**, on the 15 views valid at the start and at every band's end:

  | band | T3 paint 4 (start ≈ 6.85) | T3 paint 8 (start ≈ 8.0) |
  | --- | --- | --- |
  | 0.5 | 5.81 | 6.87 |
  | 1 | 5.09 | 6.17 |
  | 2 | 4.96 | 5.44 |
  | 3 | 4.78 | 5.10 |
  | 4 | 4.65 | 6.03 |
  | unbounded | 5.08 | 6.43 |

- **No knee, and no clean curve.** Paint 4 falls monotonically with b; paint 8 is best at 3 and worse at 4 than at 2. The solves are capped at 20 steps and not converged, so the curve mixes descent speed with path dependence; b can't be chosen from it, nor absolute against relative.
- **Bands of 1–3 px beat the unbounded solve.** Unbounded widths drift (63% and 73% of samples more than 2 px from paint) and lose views to topology changes. The "share of the unbounded reduction" is therefore above 100% for most bands and says little.
- **The band binds at only a handful of samples** (QP ends with 6–15 held of about 430k), not almost everywhere as §3 expected. It steers the path rather than pinning the field.
- **Corners carry the metric:** about 90% of E at the start; the smooth part (0.5–0.7) moves little and in either direction.
- **Topology drops inflate the solve's own E.** T3 paint 8: b2's E −49% with 7 of 16 views dropped (over the 10% limit), b3 −41.5% with 3. Compare bands only on common views.
- **QP cost grows as the band narrows:** 0.4–1.4 s per step unbounded, 19–61 s at b = 0.5 (170–560 iterations) for about a dozen samples held at the end.
- **Validation 8 (T3 paint 8, b2):** held-out per-view log ratio SD 2.76% (steps 10 → 11) and 8.42% (10 → 13), against the unblurred 0.8% and 5.0%. Not comparable: those were from 6 px paint, no band and much smaller steps. Needs the same solve with σ = 0.
- **Validation 8 skipped** on T3 paint 4, b2: that solve stopped on `converged-E` at step 12, and the test needs step 13. Two solves stopped this way (T3 p4 b2, T3 p8 b1). With LM that needs 3 steps in a row each lowering E by under 1e-6 relative, so these are stalls, not a loose stopping rule.

### Results (step 4, T4, and the whole sweep, 2026-12-05)

- The run finished (16.9 h). Mean blurred E at the end, on the views valid at the start and at every band's end (T4 paint 4: 15 views; paint 8: 16):

  | band | T4 paint 4 (start 3.77) | T4 paint 8 (start 4.49) |
  | --- | --- | --- |
  | 0.5 | 2.97 | 3.10 |
  | 1 | 2.40 | 2.60 |
  | 2 | 2.56 | 1.89 |
  | 3 | 1.52 | 1.55 |
  | 4 | 1.43 | 1.74 |
  | unbounded | 0.77 | 0.0033 |

- **T4 unbounded is the degenerate solve the band exists to stop.** At paint 8 it removes every corner (24 → 0) and leaves E ≈ 0, with widths an RMS 6.4 px from the paint (data 41 px²; paint 4: 97 px², 83% of samples more than 2 px off). It thickens the ear's shell until the outline is one smooth blob. On T3 the unbounded solve instead did worse than the bands. Either way the band is needed, and "share of the unbounded reduction" is not a usable measure: it reads 100–185% on T3 and 27–78% on T4.
- **Across all four groups:** E falls with b from 0.5 to 3; 3 is best or within 7% of best in every group (4 is 3% and 6% lower at paint 4 on T3 and T4, and 18% and 12% higher at paint 8). 1 and 2 swap order on T4 paint 4. At b = 3, 24–35% of samples end more than 2 px from paint (data 2.4–3.0 px²).
- **Absolute against relative:** the curves at paints 4 and 8 look alike in b (best near 3 px in both), which points to an absolute band, but the solves are not converged and paint 4 is one-sided at b ≥ 3, so this is weak evidence.
- **Validation 7 fails on views dropped:** b = 2 drops 1, 7, 10 and 4 of 16 views for topology changes (T3 p4, T3 p8, T4 p4, T4 p8); the limit is 1.6. E falls 23–72% in every case. Corner pairs closer than 2σ: 0 → 0 or 1 everywhere.
- **The topology drop rule is the problem, not the metric.** The rule (drop a view after its arcs or corners change more than 3 times, `solve.ts`) was made for the unblurred TV, which jumped at every birth. The blurred E is continuous through births (step 3, validation 2) and jumps only at contacts, by the corners' priced cost. Dropping views now just removes views from E mid-solve, which inflates the solve's own E reduction (T4 p8 b4: −81% on the kept views, −61% on all 16) and makes bands incomparable.
- **Validation 8 (b = 2), held-out per-view log ratio SD, steps 10 → 11 and 10 → 13:** T3 p8 2.8%, 8.4%; T4 p4 11.6%, 10.8%; T4 p8 3.6%, 4.4% (unblurred baseline 0.8% and 5.0%, from a different setting). Not yet comparable; needs the σ = 0 control.
- **QP cost:** narrow bands are slow and hit the cap: T4 p8 b0.5 averaged 457 iterations and 80 s per step (max 1,000 iterations, 174 s); T4 p4 b0.5 up to 166 s. Each QP starts from an empty working set and ends holding about a dozen samples.

### Next (step 4 follow-up)

1. **Topology:** with σ > 0, stop dropping views for topology changes; keep counting and reporting them. Births are continuous in the blurred E; contacts are an accepted, priced jump.
2. **QP cost:** the scans dominate (one pass over 430k samples per bound added), and narrow bands add and release hundreds of bounds per step. Done (2026-12-05):
   - each scan tries the 256 worst violated bounds in order, each re-checked (one row) before it is added; Goldfarb–Idnani may add any violated bound, so the optimum is unchanged. A first version took only rows sharing no coefficient: on T4 paint 8, b = 0.5, step 1 that gave 973 adds in 887 scans (207 s), since violations cluster;
   - each step tries the previous step's held samples first, without a scan;
   - **the 256 batch cycled on T4** (`tests/width_field_qp_diag.test.ts`, WF_STUDY=qpdiag, paint 8, b = 0.5, step 1 at μ = 1e-3): batch 1 is optimal after 1,412 adds and 1,297 releases (324 s); batch 256 added and released about 5,000 each and stopped at the cap, still 1.32 px infeasible (q 17% lower only because of that). The steps that logged "optimal" with it had no certificate. Slightly violated candidates are mostly near-duplicates of held bounds (neighbouring samples have nearly equal rows), which make G nearly singular. Now: a batch adds only bounds violated by at least a tenth of the scan's worst; a batched run that hits the cap is redone with batch 1; every step reports the KKT residual ‖Mδ − rhs − Σuᵢnᵢ‖/‖rhs‖ and the least multiplier; with these, on the same T4 step at μ = 1e-3 and 1e-2, batch 256 matches batch 1 to 1e-10 in q and 2e-7 in δ, both certified (KKT residual ≤ 7e-14, least multiplier 2–5e-6, positive), in 147 s and 123 s against 394 s and 284 s; adds still about 1,400 with 1,300 released, so churn, not scans, is what remains; the cap was then 1,000 adds, which the solver's own run hit on step 1 (raised to 20,000, the batched attempt a quarter of it). With that, T4 paint 8, b = 0.5, 5 steps (`WF_STUDY=bandlong`): every step optimal and certified (KKT ≤ 5e-12, least multiplier > 0, violation 0), 986–1,606 adds in 145–474 scans, 44–158 s per step, 115–138 samples held;
   - **so the sweep's narrow-band T4 steps were partly unfinished:** T4 p8 b0.5 peaked at exactly 1,000 adds (the cap), and the sweep's statuses were not checked. Its b0.5 numbers on T4 are a lower bound on what the band allows. The T3 runs' held counts (6–15) came from steps that logged "optimal"; on T4 at b = 0.5 the band holds about 120 samples, so "binds at a handful" is a T3 finding, not a general one;
   - unit test: batch sizes 1, 4 and 256, cold and warm, reach the same q to 1e-9; warm from the optimum's own set needs 1–4 scans against 11–20.
   - `topologyLimit` (solve option, default 3) does item 1; `SolveResult.topologyChanges` counts the changes.
3. **Converged solves** at b ∈ {2, 3, 4} on T3 and T4, paints 4 and 8: up to 60 steps, with the sweep's stopping rule (3 steps in a row under 1e-6). b is chosen from these, together with the data term and the figures.
4. **The σ = 0 control** for validation 8: T4 p8, b = 2, the same 20 steps unblurred. Done (2026-12-06): held-out per-view log ratio SD 4.37% (steps 10 → 11) and 5.03% (10 → 13), against 3.61% and 4.41% blurred (the sweep's T4 p8 b2). The blur lowers it by 17% and 12%: a small gain, not the step change the metric was meant to bring. Both numbers mix real progress (the solve is still moving at step 10) with noise, so validation 8 as defined can't separate them. The control's E stalled at 4.504 from step 13 and stopped on `converged-E` after 18 steps; every QP certified.

### Results (step 4 follow-up, long runs, T4 paint 4, 2026-12-06)

Mean E on the 15 views valid at the start and at every end (start 3.766); every QP step optimal, no fallbacks:

| band | E | steps, stop | data | > 2 px from paint | corners | topology changes |
| --- | --- | --- | --- | --- | --- | --- |
| 2 | 1.473 | 28, converged-E | 1.31 | 0% | 18 → 13 | 42 |
| 3 | 1.291 | 60, cap (still falling) | 3.13 | 37.6% | 18 → 12 | 35 |
| 4 | 1.425 | 25, converged-E | 4.03 | 40.9% | 18 → 19 | 28 |

- **E is not monotone in b, so the b = 4 stop is a local stall, not the band's optimum.** b = 3's field lies inside the b = 4 band, so b = 4 can reach at least 1.291; it stopped at 1.425 instead. Comparing bands by final E is therefore partly comparing where LM happened to stall.
- **The long runs gain little over the sweep's 20 steps:** 1.47/1.29/1.43 against the sweep's 2.56/1.52/1.43 at b = 2/3/4 (on the sweep's own common views, so only roughly comparable); only b = 2 moved much.
- **Wider bands spend the band:** at b ≥ 3 about 40% of the surface sits more than 2 px from paint, for 12% less E than b = 2.
- No view was dropped for topology with the limit off; b = 2 had 42 changes.

### Results (long runs, all groups, 2026-12-06)

Mean E at the end (start E in brackets); all 394 QP steps optimal and certified:

| band | T4 p4 (3.77) | T4 p8 (4.49) | T3 p4 (6.52) | T3 p8 (7.53) |
| --- | --- | --- | --- | --- |
| 2 | 1.47 | 1.59 | 4.73 (check-failed) | **4.56** |
| 3 | **1.29** (cap) | 1.55 | 4.46 | 5.60 |
| 4 | 1.43 | **0.79** | **4.43** | 5.69 |

- **E is non-monotone in b in two of four groups** (T4 p4, T3 p8), although each band contains the narrower ones: the solver ends in different local minima from the same start, so the table compares stalls as much as bands.
- The wider bands' gain is inconsistent: against b = 2, b = 4 is −3%, −50%, −6% and +25%.
- T4 p8 b4 (0.79, 58 topology changes) is heading toward the unbounded run's corner-free degenerate field.
- T3 p4 b2 stopped `check-failed`: from about step 50 every step was rolled back by `model.check` until t fell below 1e-3, E flat at 4.731.
- At b ≥ 3, 28–42% of the surface sits more than 2 px from paint.
- **Validation 8 doesn't apply to converged runs:** held-out SD 0.00–0.01% where the solve had already stopped by step 10–13 (the field doesn't move), 0.5–0.8% on T3 p8 b2.
- **Next: the continuation study** (`WF_STUDY=bandcont`): b3 started from b2's end, b4 from the best narrower end. Each start lies inside the wider band, so E can only fall; this measures what the wider band is worth beyond where LM stalled.

### Results (continuation study, 2026-12-07)

Best mean E per band (the lower of the from-paint long run and the continuation); all 149 QP steps optimal and certified, no continuation ended above its start:

| band | T4 p4 | T4 p8 | T3 p4 | T3 p8 | > 2 px from paint |
| --- | --- | --- | --- | --- | --- |
| 2 | 1.47 | 1.59 | 4.73 | 4.56 | 0% |
| 3 (cont) | 1.15 | 1.35 | 3.86 | 3.90 | 20–29% |
| 4 | 0.83 (cont) | 0.79 (paint; cont 0.84) | 3.86 (cont) | 3.73 (cont, check-failed) | 24–41% |

- **The long runs' non-monotone E was stalling:** continuation ends are monotone in b in all four groups, and b3 from b2 beats every from-paint b3 and b4 run except T4 p8 b4.
- **b = 3 gains consistently over b = 2:** −22%, −15%, −18%, −15%.
- **b = 4 over b = 3 is shape-dependent:** −28% and −42% on T4, 0% and −4% on T3; on T3 p4 b4 stopped at once at b3's end (a local minimum for both).
- Starting nearer doesn't guarantee the lower minimum: T4 p8 b4 from paint (0.79) beat its continuation (0.84).
- `check-failed` stalls twice (T3 p4 b2 long, T3 p8 b4 cont): repeated rollbacks at grid checks until t < 1e-3, E flat. Not investigated.
- Checkpoints can only be saved at grid checks (they are the rollback targets), so a kill loses up to `checkEvery` − 1 steps; saving every step would need a full check every step.
- **Choice: an absolute band b = 3 px, solved as a continuation b = 2 then b = 3.** The gain from b = 2 to 3 is consistent across shapes and paints; b = 4 buys more only on T4 and moves about 40% of the surface over 2 px off paint. Nothing in the data argues for a band relative to paint (paint 4 and 8 gain alike).

## 4. The active set

Replaces `activeSetStep`'s equality pins with an inequality active set on the data samples' bounds (wLo_s ≤ w_s ≤ wHi_s; until §3 lands, wLo = wMin and wHi = ∞). The pressure test's prototype (`pt-metric2/as.ts`) is the starting point.

- **One LM trial = one QP** on the fixed linear model: minimise the LM model over δ subject to the linearized bounds at every data sample. Solved by a primal active-set loop:
  1. Solve the equality problem with the working set's samples held at their bounds.
  2. Ratio test from the current feasible δ toward that solution: the first sample to cross its bound stops the move and joins the working set.
  3. If nothing blocks, check the working set's multipliers. Release **one** sample with the wrong sign; if none, the QP is solved.
- **Holding the working set:** exactly, by the Schur complement of the KKT system (M factored once per trial, one solve per sample entering the set), with targets 1e-7 px inside the bound. This also gives the true multipliers. The prototype's penalty rows with target 0 left samples at 0.999999995, which the exact `wLow ≥ wMin` check rejects. The line search checks both bounds with a tolerance of 1e-9.
- **Anti-cycling:** release the most wrong multiplier. q falls with every move of nonzero length, so only zero-length (degenerate) moves can cycle; after 50 of those in a row, Bland's rule (lowest sample index for blockers and releases). Cap at 1,000 iterations; at the cap, take the current feasible δ, which still descends. (A first version never re-released a sample that had been released and blocked again; the unit test found it stops at non-optimal points.)
- **Cost:** the ratio test scans only samples within the step's reach of a bound (|b_sᵀ(δ_new − δ)| ≥ distance to bound, with a cheap bound on the left side per sample), not all 430k. Target under 5 s per QP on T3 h = 60; reported per trial.
- The start point must be feasible; `A.fit(paint)` is clipped to the band first (and checked).
- The Marquardt damping stays as diag(M). A floor is added only if §4's test fails.
- **Test:** from the pressure test's T3 trunk end (h = 60, 8 steps), refined to h = 30: the best trial over the LM schedule's μ values lowers E at h = 30 at least as much as the best at h = 60 (prototype: 0.876 against 0.858 from 1.039, so "at least as much" is within 2%). And three accepted steps at h = 30 lower E more than three at h = 60. The step 3 short solves still pass.
- solve.ts is about 30 KB; the active set goes into `src/widthfield/solve/active_set.ts`.

### Results (step 1, 2026-12-02)

- **Method:** `boundedStep` in `src/widthfield/solve/active_set.ts` is the Goldfarb–Idnani dual active set, not the primal method above. The primal method was built first and gave the same optima, but added and dropped 100–450 bounds per trial at one 430k-sample scan each (up to 178 s per trial). The dual method starts from the unconstrained step and adds only violated bounds: 2–29 per trial, 0.2–2.4 s. Bounds are held exactly by the Schur complement, 1e-7 px inside; the line search checks both bounds to 1e-9.
- **Unit test** (`tests/width_field_active_set.test.ts`): random QPs shaped like the spline's rows, lower-only and two-sided; feasible, and no feasible point has a negative directional derivative. It caught the primal version's first anti-cycling rule, which stopped at non-optimal points.
- **One trial per μ** from the T3 trunk end (E 1.0393), every trial optimal with wLow = 1 + 1e-7:
  - h = 60: best 0.8582 (μ = 0.001), 2–11 bounds added, 1–5 held at the end;
  - h = 30: best 0.8755 (μ = 0.064), 2–29 added, 1–9 held. At μ 0.004–0.032 the true E is far above the model (1.5–12.9): the h = 30 model is poor there, and LM's damping handles it.
- **Three accepted LM steps** through `solveWidthField`: h = 60 1.039 → 0.711 (−32%); **h = 30 1.039 → 0.480 (−54%)**. The old pins gave −0.004% at h = 30. These are solve-view E; held-out E was not measured.
- **The step-2 equivalence test now fails** (`tests/width_field_general_solve.test.ts`, prolate l6, h = 60). It solves 20 steps with `activeSet`, so its iterates changed. E still agrees with the support model within 0.06% at steps 0, 5, 10 and 20, and the general linearization predicts E to 0.003%. Two checks at the new iterate 5 broke:
  - the general model's undamped step can't warm-start 3 views at t = 1 or 0.5 (a topology change along the step). The test now takes the long step at the largest t ∈ {1, 0.5, 0.25} where both steps evaluate: 0.25, where the general step still lowers E more (8.909e-4 against 9.006e-4);
  - **the TV gradients disagree on view 3: cosine 0.942 (limit 0.97), length 17% off** (0.984 at the old iterates). Not concavity: `checkView` passes every view at iterates 0 and 5 (minRho ≥ 59).
    - **Diagnosed (2026-12-03): the support model's rows are wrong, not the general model's.** Central differences (h = 0.1, 0.01, 0.001) along the support gradient a, the general gradient b and b − a: on view 3, along b − a, the support rows give −2.43e-5 and the support TV's own slope is −1.04e-5; the general rows give −1.05e-5 and match both TVs' slopes within 1%. View 7 is the same at 2.4×. Only 2 data samples sit at the floor (1 + 1e-7), so the bounds are not involved.
    - **The test now checks the general rows against central differences** of both models' TVs along a, b and b − a: within 5% of the gradient's length for the general TV and 25% for the support TV, whose N = 4096 sampling is noisy at this scale (view 4: its slope along b − a is 3e-8 at h = 0.01 and 2e-6 at h = 0.1). The cosine between the two models' rows is still reported.
    - **The test passes** (2026-12-03, 47 min on another machine): general rows against FD of the general TV off by at most 2.24% of the gradient's length, against FD of the support TV 16.8% (view 4, the support TV's sampling noise; limit 25%). E agrees within 0.062% at steps 0, 5, 10, 20; the long step is at t = 0.25, both steps predicted within 0.003%, and the general step lowers E more (8.909e-4 against 9.006e-4).
    - **It fails again (2026-12-14, e91a6fe, test machine, 41 min):** general rows against FD of the general TV off by **7.35%** (limit 5%), of the support TV 17.8%. Everything else holds: E within 0.064% at steps 0, 5, 10, 20; predictions within 0.002%; the general step still lowers E more (8.800e-4 against 8.982e-4). The step-5 iterate differs from 12-03's (E 9.024e-4 against the old run's), so the swallowtail and blur commits since 5bf2215 moved the trajectory. Not yet bisected; FD at h = 0.01 straddling a swallowtail event is the first suspect.
- **The step 3 short solves pass** (T3, T4, 16 views, 20 steps; run 2026-12-03 on another machine, 68 min):
  - T3: E 11.18 → 0.295 (−97.4%; the old pins ended at 0.945). 1 view dropped for topology, 3 kept views changed corner count, cold-start E agrees to 0.0000%. One step rose (13 → 14: 0.341 → 0.360). Not yet checked; probably the view dropped for topology, since E is a mean over the kept views.
  - T4: E 3.97 → 2.749 (−30.8%), converged after 11 steps; identical to the old run.
  - The data term grew on T3 from 0.23 to 12.6 while TV fell: the widths move far from the paint without a band (step 4).

## 5. Model validity near a swallowtail's birth

The outline model rejects states next to births:

- **Ear view 5, w 5.975–5.985: 248–412 resampled points hidden.** The swallowtail's tail spans 0.4–0.67 in 3D but about 2e-5 px on screen. It is hidden by far less than `KEEP_TOL` (1e-7), so the coarse loop points read as kept and the arc runs through the tail; the dense check flags it.
- **Ear view 5, w 6.01–6.05: one arc end without a matching start.** The true corner lies outside the bisection bracket (`recut` gets m = −0.85 to −0.04 and 1.75–1.82): the last kept loop point is already past the crossing.
- **T3 view 1 (`rotatedViews(24, 7)[1]`), w 8.0–8.2:** the same failure.

Both are one problem: kept or hidden is decided at coarse loop points (about 0.29 apart in 3D) against a depth tolerance, and a young swallowtail is smaller than both. Patching each window moves it to a smaller scale.

- **The fix:** find swallowtail crossings geometrically. Detect cusp pairs along each candidate loop (where the screen tangent reverses against the loop's direction), then solve the two branches' self-intersection by 2D Newton. The crossing becomes the corner, and the tail between is hidden. The dense check and trimming use the same rule, so a tail below the resolution is consistently either found or absent, never half-found.
- `Piece` and `Arc` record their loop id and run indices.
- An entry in `docs/debugging.md`.

### As built (step 2, 2026-12-03, branch `wf-swallowtail`)

- `src/widthfield/general/swallowtail.ts`. Cusps are zeros of the outline's signed screen speed v along the generator, analytic from the generator jets: coarse runs of v < 0, and every positive local minimum of v refined by golden section (a parabola filter missed dips sharp against the point spacing).
- **The crossing is not found by 2D Newton** as planned. Newton from the normal-form start failed on lopsided crossings and stalled where a branch is nearly stationary. Instead: polylines along both branches (offsets geometric from h/20 out to one loop spacing, then one point at a time, out to 4h + 1), their first crossing, then subdivision of the bracketing chords until T is known to 1e-12.
- Only tails with a crossing on the kept outline are used; the depth test decides elsewhere. A "tail" whose two crossings are the same 3D point (the loop doubling back) is rejected.
- `Piece` and `Arc` do not record loop ids yet: nothing has needed them.
- `ViewOutline` reports `tails`, `tailInfo`, `tailMisses` and `tailsHidden` for diagnostics.
- **Birth sweeps (d36474c, run on another machine):** log-spaced offsets 1e-8 … 1e-1 on both sides, plus 41-point scans over w = 2–8.
  - Ear view 5, w₀ = 5.9720006; T3 view 1, w₀ = 7.9930817: every view valid, no misses on the kept outline. The new corner opens like √(w − w₀) (0.005° at +1e-8, 0.46° at +1e-4, 1.47° at +1e-3). Before the finder: 24 invalid widths in ear view 5's 5.95–6.06 sweep.
  - Held-out scans found three more births: T3 view 1 at w₀ = 3.4637443 (√ growth, clean; now in the test), ear view 12 at 4.8833708 and a second one there between 6.65 and 6.8. T3 view 18 has none in 2–8.
  - Ear view 12: a 0.005° corner appeared at −1e-7.5 and −1e-8 but not at −1e-7, so near-birth detection was consistent only to a few 1e-8 px. With the dip refinement at 1e-12 in T instead of 1e-9 (e06a8d5) the flicker is gone: no corner at any offset below w₀ = 4.8833708 (5e-8 lower than before), one at every offset above. Its second birth, w₀ = 6.6563079, is clean too.
- **`tests/width_field_swallowtail.test.ts` passes** (a4bc6f3; 280 s): three births (ear view 5, T3 view 1 at 7.99 and at 3.46), every view valid at offsets ±1e-8 … 1e-1, one more corner above w₀ than below, √ growth within 2.3% per decade from 1e-7 up. The 1e-8 → 1e-7 ratio is 3.5–3.6 on T3: the bisected w₀ is a few 1e-9 below the true birth, so that decade is not checked. Figures in `out/width-field/metric/swallowtail/`.
- **Regressions:** `width_field_general_outline` (11/11), `width_field_general`, `_compare`, `_stall` pass. The T3 Jacobian cost test measured 0.315 s per view against its 0.3 s budget on the other machine (accepted as an occasional failure).
- **Not done:** E continuity across a birth (needs the blurred metric, step 3).
  - Trim per view 0.6–0.75 s (0.55 before the finder); T3 view 18 1.2 s.
  - Raw TV reaches 1e16 at ±1e-8 on both sides of a birth, as expected for the unblurred metric; E continuity is tested with the blurred metric (step 3).
- **Test:** log-spaced sweeps in w − w₀ from 1e-8 to 1e-1 px across three or more births (ear view 5, T3 view 1 at w 7.9–8.3, and one more found by a held-out scan over w = 2–8): valid at every width, and E continuous.

## Validation

1. **Corner and near-cusp properties** (unit tests on analytic curves): a circle has TV 0; corners α_k ≫ σ apart give Σ 0.97 α_k/σ² to 1%; an ellipse with feature size ≫ σ is within 1% of unblurred.
2. **Births:** the §5 sweeps and the linear sweeps of `birth-T4-view5`, with E and its slope dE/dw (central differences) continuous: the largest slope change between neighbouring widths no more than 3× the median.
3. **Contacts:** two spheres touching (x₀ = 64–68 at 0.125 px, plus 65.99 and 66.01): the jump equals the vanishing corners' blurred cost (0.97 Σ|α|/σ²) to 1%, and E is continuous on either side. This documents the accepted jump rather than removing it.
4. **Equivalence:** the support model's curve, blurred the same way, against the general model on the convex radial shapes (24 views); per-view TV within 0.1%.
5. **The Jacobian** as in §2.
6. **Smoothness in view direction:** on T3 and T4 at w = 6, E over a great circle of 64 views; the largest ratio between neighbouring views, blurred against unblurred. The φ = 48–51° T3 case (corner cancellation) is reported explicitly.
7. **Short solves** on T3 and T4 with the band at b = 2: E falls at least 5% in 20 steps, no more than 10% of views dropped. Corner pairs closer than 2σ are counted before and after.
8. **Held-out noise:** the per-view log ratio SD between fields 1 and 3 steps apart (unblurred: 0.8% and 5.0%).

## Cost

- The blur: grid points at σ/16 (32 per px) × segments within 7σ. Measured on T3/T4 views before the Jacobian work.
- The Jacobian: each grid row couples the samples within 7σ, each with 125 basis ids. Estimated 0.4–0.7 s per view at σ/8 against the 0.3 s limit. If it exceeds 0.3 s, rows are taken on a coarser grid (σ/4) with the analytic corner terms, and the grid only for E.
- The active set: up to about 1,000 QP iterations per trial; see §4.

## Code changes

- `src/widthfield/solve/active_set.ts`: the inequality active set; `src/widthfield/solve.ts` uses it.
- `src/widthfield/general/arcs.ts`, `model.ts`: the §5 crossing finder; pieces and arcs carry loop ids and run indices.
- `src/widthfield/general/blur.ts`: loops from arcs and corners, the blurred κ′ and TV.
- `src/widthfield/general/jacobian.ts`: rows for the blurred κ′.
- `src/widthfield/general/solve_model.ts`: σ option; the view's TV becomes the blurred TV.
- The support model gets the same blur for the equivalence test.
- Tests: `tests/width_field_active_set.test.ts`, `tests/width_field_births.test.ts` (§5), `tests/width_field_blur.test.ts` (validation 1–6), band study `tests/width_field_band_study.test.ts` (`WF_STUDY=band`), solve tests updated.

## Claims this version depends on

1. The QP active set lets the h = 30 solve descend from the refined trunk end without a damping floor (prototype: yes, 1.039 → 0.876).
2. The QP converges within 1,000 iterations with one-at-a-time release, at under 5 s per trial with the restricted scan.
3. Finding swallowtail crossings from cusp pairs makes the model valid through every birth found, down to w − w₀ = 1e-8.
4. With every corner priced, E and dE/dw are continuous through births.
5. Occlusion corners' push on widths, bounded by the band, doesn't drive the solved fields to visibly worse outlines.
6. Corner cancellation at about σ apart doesn't become a target of the solve (pairs closer than 2σ don't multiply).
7. The linearization is within 2%.
8. The σ/16 grid computes TV to 1e-3 relative.
9. The band sweep gives a usable b, read from the curve.
10. The Jacobian cost stays within 0.3 s per view, or the coarser-row fallback holds the 2% linearization test.

## How the plan changed

**After the first pressure test (2026-12-01):**

- The damping floor was dropped; an inequality active set replaces the equality pins, and it comes first.
- Model validity near births became a step of its own (§5), before the metric.
- The grid became σ/16, not σ/8.
- The band sweep reports per term, allows for no knee, and treats clipped bands as one-sided.
- Near-cusps of radius about σ are expected to change; claim 2 of the first draft was withdrawn.
- Corners: the second version priced only "swallowtail" corners, through a weight on the hidden length ℓ, and left occlusion corners out.

**After the second pressure test (2026-12-02):**

- **Every corner is priced in full.** Corner kinds don't separate by ℓ on single-surface scenes, and any unpriced corner rewards growing a swallowtail into a notch. The contact jump, the occlusion push and corner cancellation are accepted and reported; the band bounds the push. Figures: `out/width-field/metric/` (`corners-T3-view14`, `corners-T3-view18`, `corners-T4-view5`, `contact-spheres`, `birth-T4-view5`).
- **§4 is one QP per LM trial**, with margin-held bounds, one-at-a-time release with anti-cycling, a restricted ratio-test scan, and a test on the best trial over μ rather than the first accepted.
- **§5 is one problem**, solved by finding swallowtail crossings from cusp pairs; its test is log-spaced in w − w₀ over three births.
- **The band sweep** expects no knee.

The third version's changes come from the second pressure test's own experiments (the QP prototype, the ℓ census, the §5 diagnosis); it was not pressure-tested again before step 1.

## Pressure test (2026-12-01)

A fresh subagent got the first draft and the code; claim numbers refer to that draft. Its prototype and experiments are in the session scratchpad (`pt-metric/`). The prototype treats κ as a measure (piecewise constant on segments, plus α·δ at each corner) and evaluates g′_σ ∗ κ exactly on a σ/8 grid. All at constant w = 6 unless stated.

| #   | Claim                                     | Verdict                           | Evidence                                                                                                                                                                                                                                                                                                                                                                                             |
| --- | ----------------------------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1a  | Blurred TV is bounded                     | Survived                          | T4 view 5: 28,103 unblurred; 14.0 / 4.00 / 1.16 at σ = 0.25 / 0.5 / 1. T3 held-out views 0 and 5: 203 and 315 → 4.4 and 4.2. The bound is 0.97/σ² × the total absolute turn.                                                                                                                                                                                                                         |
| 1b  | Continuous through a swallowtail birth    | Survived where the model is valid | View 5, w = 6 + t: neighbouring changes under 0.5% (unblurred 1e5–5e7). But 12 of 21 family points are invalid: hidden resampled points at w 5.975–5.985, an unmatched arc end at 6.005–6.04 and 6.05.                                                                                                                                                                                               |
| 1c  | Continuous through other topology events  | **Broke**                         | Two spheres touching at x₀ = 66: blurred TV 24.19 at 65.999 (two corners of −3.13), 0.000 at 66.001.                                                                                                                                                                                                                                                                                                 |
| 1d  | Smooth in view direction                  | **Broke**                         | T3, φ = 48°, 49.5°, 51°: 10.71, 6.59, 11.62. Two corners about σ apart cancel each other's g′ lobes; the metric rewards that.                                                                                                                                                                                                                                                                        |
| 2   | Corner constant 0.97α/σ²                  | Survived                          | A square: equal to 4 digits at σ = 0.25, 0.5, 1.                                                                                                                                                                                                                                                                                                                                                     |
| 3   | σ = 0.5 leaves 1–10 px features unchanged | **Broke for near-cusps**          | T4 view 0 (near-cusp radius about 1.8 px): 5.02 unblurred, 2.95 / 1.67 / 0.77. Large features: 0.08% / 0.3% / 1.1% on an ellipse.                                                                                                                                                                                                                                                                    |
| 4   | Corners don't dominate E                  | **Broke**                         | Corner-only TV is 88% of summed E on T4 (20 views) and 90% on T3 (24 views). T4 view 6: 0.005 → 5.03, all corner.                                                                                                                                                                                                                                                                                    |
| 5   | The corner term doesn't distort the solve | **Broke**                         | Occlusion corners persist from w = 1.5 to 8; their dE/dw (−0.065 to −0.17 per px) is 20–100× the unblurred, pushing widths up. Swallowtail corners push the other way (view 1: 8.34 → 3.28 from w = 6 to 2).                                                                                                                                                                                         |
| 6   | Blurring removes the per-view noise       | At risk                           | Corner offsets dilute it: T4 view 6, 1 px of width changes E_blur by 2%, unblurred TV by 11%.                                                                                                                                                                                                                                                                                                        |
| 7   | Loops close on every valid view           | Survived                          | 44 T3/T4 views and two spheres.                                                                                                                                                                                                                                                                                                                                                                      |
| 8   | σ/8 quadrature accurate to 1e-3           | **Broke**                         | Phase spread 0.14–0.27% (0.01–0.02 absolute); σ/16 gives 0.03–0.08%.                                                                                                                                                                                                                                                                                                                                 |
| 9   | The band holds between samples            | Survived (wMin)                   | 4× denser points: the minimum matches the samples' to 0.001 px.                                                                                                                                                                                                                                                                                                                                      |
| 10  | The h = 30 stall is damping               | **Broke**                         | The solver's exact LM trial: `activeSetStep` pins every newly violating sample to wMin + 0.01 as an equality, 25–44% of 430k samples. δ = 0 is infeasible under the pins, and every trial's own model predicts E rising (1.04 → 1.5–11). A damping floor shrinks steps (thousands of px → 34–338) but they still ascend; h = 60 behaves the same. (exp5 used `dampedStep`, which has no active set.) |
| 11  | The band sweep has a knee                 | At risk                           | Uniform-w proxy: view 1's reduction is convex in b (corner removal at w ≲ 4.5); view 0's concave. At paint 4, wLo clips at wMin for b ≥ 3.                                                                                                                                                                                                                                                           |
| 12  | Linearization within 2%                   | Untested, at risk                 | Grid phase and corner cancellation are invisible to rows.                                                                                                                                                                                                                                                                                                                                            |
| 13  | Jacobian ≤ 0.3 s per view                 | At risk                           | Already 0.195–0.323 s; a σ/8 grid doubles the rows and couples ≥ 32 samples each. Estimate 0.4–0.7 s.                                                                                                                                                                                                                                                                                                |
| 14  | Short solves fall ≥ 5%                    | At risk                           | With corners in E, the width reaches only about 10% of it.                                                                                                                                                                                                                                                                                                                                           |
| 15  | Equivalence 0.1%                          | Untested, low risk                | No corners on convex shapes; phase noise could exceed 0.1%.                                                                                                                                                                                                                                                                                                                                          |

**What this means:**

- **Blurring the smooth part works; blurring corners doesn't.** Corners make up about 90% of blurred E, jump at contact events, cancel when σ apart, and push widths in directions unrelated to outline smoothness.
- **The solver stall is the active set, not damping.** `activeSetStep` treats bounds as equalities at the bound rather than inequalities. Any band would hit the same problem.
- **The model is still invalid in states near a swallowtail birth.** The blur can't help the line search cross an event the model rejects.

Revised 2026-12-02: see "How the plan changed after the pressure test".

## Pressure test of the revision (2026-12-02)

A fresh subagent got the revised plan and the code. Scripts and outputs are in the session scratchpad (`pt-metric2/`).

| #   | Claim                                                                 | Verdict                   | Evidence                                                                                                                                                                                                                                                                                                                               |
| --- | --------------------------------------------------------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | The inequality active set lets h = 30 descend without a damping floor | Survived in substance     | Prototype QP on the fixed LM model (penalty rows, ratio test, release by sign). h = 30 from E 1.0393: μ = 0.064 → 0.8755; h = 60 at μ = 0.001 → 0.858. At the KKT point only 1–17 samples are held, against 25–44% under the old pins.                                                                                                 |
| 1a  | Cut t at the first new bound, then line search in [0, t]              | **Broke**                 | First blocking t is 1.3e-4 to 7.5e-4; E drops 0.004% per 70–90 s outer iteration. The ratio test belongs in an inner QP loop on the fixed model.                                                                                                                                                                                       |
| 1b  | Penalty rows with target 0 hold the bound                             | **Broke**                 | Held samples end at 0.999999995; the exact `wLow ≥ wMin` check rejects them. Needs a margin, a tolerance, or exact elimination.                                                                                                                                                                                                        |
| 1c  | Release by multiplier sign converges                                  | At risk                   | Batch release cycled (400 iterations, 319 adds, 302 releases) at h = 30, μ = 0.001. Others converged in 13–668 iterations.                                                                                                                                                                                                             |
| 1d  | §4's test (first accepted step)                                       | **Fails as worded**       | First trial μ = 0.001: h = 30 gives 0.997, h = 60 0.858. Compare the best trial over μ, or E after k steps.                                                                                                                                                                                                                            |
| 1e  | Active-set cost                                                       | At risk                   | Band b = 1 at h = 60: 50% of samples out of band unconstrained; QP converges with 28 held in 668 iterations, 74 s, 70 s of it the scan over 430k samples.                                                                                                                                                                              |
| 2   | §5 failures have local fixes                                          | At risk                   | One cause: kept/hidden is judged at coarse loop points against KEEP_TOL, and a young swallowtail is hidden by far less. Hidden points at 5.975–5.98: the tail is about 2e-5 px on screen. Unmatched end at 6.01–6.05: the corner lies outside the bisection bracket (m = −0.85 to 1.82). A third case: T3 view 1 invalid at w 8.0–8.2. |
| 3   | Corner kinds separate by ℓ                                            | **Broke**                 | T3 and T4 are single smoothUnion surfaces, so most corners join consecutive pieces of one loop; ℓ = ∞ for only 2 of 28–39 (T3) and 8 of 19–28 (T4). Finite ℓ runs continuously from 0.001 to more than 100 px. A tracked swallowtail corner on T3 view 1 grows to ℓ 1.96, α −62.5° by w = 6.                                           |
| 4   | E and dE/dw continuous through births under β(ℓ)                      | E survived; slope at risk | A narrow ramp (0.02–0.08) fails the 3× slope rule; a wide one (0.05–0.5) passes at about 1.9×.                                                                                                                                                                                                                                         |
| 5   | Unpriced corners don't reward a worse outline                         | **Broke**                 | Past ℓ₁ the corner's price vanishes, so E falls as the swallowtail grows: ear view 5, 2.60 → 1.10 over w 6.09 → 6.29 (corner 16° → 25°); T3 view 1, 2.99 → 1.33 over w 4.2 → 5.0. With all corners unpriced, ear view 5 falls 2.10 → 0.67. With all priced, E rises (+0.8/px and +1.8/px), penalising the notch.                       |
| 4′  | Pricing continuous when pairings change                               | At risk (constructed)     | ℓ jumps between finite and ∞ when a kept piece vanishes or another part passes over the crossing.                                                                                                                                                                                                                                      |
| 6   | Linearization within 2% with dβ/dℓ                                    | At risk                   | ℓ grows through the tail's interior (dℓ/dw 0.2–1.5), not just the cut points.                                                                                                                                                                                                                                                          |
| 7   | σ/16 grid to 1e-3                                                     | Survived                  | 0.03–0.08% phase spread.                                                                                                                                                                                                                                                                                                               |
| 8   | The band sweep gives a usable b                                       | At risk                   | The unbounded trunk moves 68% of samples more than 2 px from paint; every b ≤ 2 binds almost everywhere.                                                                                                                                                                                                                               |
| 9   | Jacobian ≤ 0.3 s                                                      | Untested                  | —                                                                                                                                                                                                                                                                                                                                      |

**What this means:**

- **§4 is right in substance** but must be an inner QP loop on the fixed LM model, hold bounds with a margin or by elimination, release one sample at a time with anti-cycling, and scan only near-bound samples. Its test compares the best trial over μ.
- **The ℓ-based corner policy is dropped.** Leaving any corner unpriced rewards growing a swallowtail into a visible notch, and corner kinds don't separate on single-surface scenes. Pricing every corner gives the right incentive at swallowtails; its costs (contact jumps, occlusion corners pushing widths up) remain.
- **§5 is one problem:** the kept/hidden decision at coarse loop points. The proposed fix finds swallowtail crossings geometrically (cusp pairs, then a 2D Newton solve for the self-intersection) and makes the dense check and trimming agree. Its test sweeps w − w₀ on a log scale over three or more births, including T3 view 1 at w 7.9–8.3.
- `Piece` and `Arc` need their loop id and run indices for any per-corner classification.

Revised 2026-12-02 (third version): see "How the plan changed".
