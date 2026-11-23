# Plan: make a many-coefficient width-field solve generalize to unseen views

Follows the representation rung (`docs/plans/width-field-representation.md`, "Results").

## Where we are

- **A quartic (C³) cube-sphere atlas represents the fields we want.**
  - R3: projections of the spectral L = 8 solutions keep 0.6–1.3% excess TV at m = 12 and
    0.1–0.2% at m = 24, on held-out views at N = 4096.
- **Solving in it overfits the solve views.**
  - R4: atlas solves on 32 solve views match or beat spectral L = 8 there.
  - On 24 held-out views they lose to it by 8–19% at m = 6 (P = 600) and 14–57% at m = 12
    (P = 1536).
  - Spectral L = 8 (P = 81) has a 0–1% solve/held-out gap on the same views.
- The objective, mean TV over a discrete view set, is a quadrature of the integral over all
  views. A basis with many coefficients can exploit that quadrature's error. Three standard
  remedies:
  - a finer quadrature (more views);
  - a changing quadrature (resampled views);
  - a prior that removes the content the quadrature cannot see (a smoothness penalty).

## Questions

1. **Does the solve pass through a good field and then overfit?** If validation TV bottoms out
   early, early stopping is a candidate.
2. **How does the gap shrink with the number of solve views V?** This gives the views needed
   per coefficient, which sets M3's cost.
3. **Does resampling the solve views close the gap at the cost of V = 32?**
4. **Does a difference penalty on the atlas coefficients close it,** and at what weight?

## Code

- `solveWidthField` options:
  - `onCheck?: (c, accepted) => void`, called after every successful grid check. Learning
    curves and iterate averaging are built on it in the test.
  - `resample?: (k) => OrthoView[]`, called after the k-th successful check.
    - The returned views replace the current ones and are checked at the current c, with the
      same N search as at the start.
    - Invalid ones are dropped. If more than a quarter are invalid, the solve stops with
      "too-many-invalid".
    - `cur` and `checked` are re-evaluated on the new views.
    - Resampled runs use `tolE: 0` and run the 60-step cap, because E changes when the views
      change.
  - **Cost.** The grid check already runs `checkView` on every view every 5 steps:
    0.9 s per view at m = 6 (N = 512), 2 s at m = 12 (N = 1024), measured. Resampling then
    adds only the fresh views' checks at the current c, the same cost as one check. Drawing
    fresh views every step instead would cost about 4× a GN step (0.27 s per view at m = 6).
- `AtlasBasis.differencePenalty(k)`: R_D with cᵀR_Dc = the mean over charts and both grid
  directions of (Δᵏc)², the k-th differences along α and β of each chart's n × n grid.
  - For a uniform B-spline this approximates h^(2k) ∫ (∂ᵏs)², so k = 4 targets the w''''
    content that TV(κ_q') sees.
  - The solve takes one `penalty`. The test adds κλ·R_cons + μ·(d̄_data / d̄_D)·R_D into one
    matrix, so μ is relative to the data term's Hessian diagonal.
- `tests/width_field_gen_study.test.ts`: G1–G4 under `WF_STUDY`.
- **Views.**
  - Solve: `hemisphereViews(V)`.
  - Validation: `rotatedViews(8, 11)`. It is used for learning curves and for choosing μ, and
    is disjoint from the held-out set.
  - Held-out: `rotatedViews(24, 7)`, only for final numbers.
  - Learning-curve points are validation TV at N = 2048 every 10 steps. Final numbers are at
    N = 4096.

## Experiments

Base setup is R4's: λ = 4.6e-5, consistency κ = 0.1, ridge 1e-8, start from the per-chart
fit, `minN` = 51m rounded up to a power of two, `tolStep` = 0, 60-step cap.

- **G1, learning curves and view count** (Q1, Q2).
  - Setup: m = 6, the two ε = 0.2 cases (6 px and M0 paint), V ∈ {32, 64, 128}.
  - Report:
    - validation TV against steps;
    - held-out and solve-view TV at the end;
    - the step with the lowest validation TV.
  - Cost is about 8.6, 17 and 35 min per solve, so about 2 h.
- **G2, difference penalty** (Q4).
  - Case ε = 0.2, 6 px paint; V = 32; μ ∈ {1e-3, 1e-2, 1e-1, 1}.
  - k ∈ {2, 4} at m = 6, and k = 4 at m = 12.
  - μ is chosen as the lowest validation TV at N = 4096.
  - About 2.4 h.
- **G3, resampling at checks** (Q3).
  - Case ε = 0.2, 6 px paint; m = 6 and 12; V = 32.
  - Check k draws `rotatedViews(32, 1000 + k)`.
  - Two fields are reported: the final iterate, and the mean coefficients over the checks in
    the second half.
  - About 0.5 h.
- **G4, confirmation.**
  - The methods that bring validation TV within 5% of spectral in G1–G3, on all four R4
    cases at m = 6 and m = 12.
  - Held-out at N = 4096 against constant and spectral L = 8, plus the solve/held-out gap.
  - At most about 3 h.

## Decision rule

- **Adopt the atlas, with the method, as M3's reference solve** if its held-out TV is within 5%
  of spectral L = 8 on all four cases at m = 6 or m = 12. Among the methods that pass, take
  the cheapest per step.
- **Otherwise, fall back:** solve in spherical harmonics and store the projection on a C³
  atlas. R3 puts that projection's loss at ≤ 1.3% from m = 12 on. The cost is that local
  paint detail is limited by the band limit. Record that and revisit the representation in
  M3.

## Claims the plan depends on

1. The R4 gap comes from the finite view set, not from:
   - N (the solve-view column was measured at N = 4096, like held-out);
   - the weak consistency penalty (κ = 0.1);
   - the 60-step cap.
2. 32 views suffice for spectral L = 8 (the 0–1% gap), so a view count per coefficient is a
   meaningful scale.
3. Validation TV on 8 views at N = 2048 ranks fields the way held-out TV on 24 views at
   N = 4096 does.
4. Resampling at the grid checks adds no more than one check's cost per check.
5. `(Δ⁴c)²` on a uniform quartic B-spline grid behaves like h⁸ ∫ (∂⁴s)², and penalizing it
   reduces held-out TV more than it raises solve-view TV.
6. The fallback's ≤ 1.3% loss (R3) holds for solutions with non-constant paint.

## Pressure test

A fresh subagent got the plan and the code. It ran its experiments on one case (ε = 0.2, 6 px paint, V = 32, R4 settings), with held-out views `rotatedViews(24, 7)` at N = 4096. Its κ = 0.1 run at m = 6 reproduced R4's held-out value exactly (3.242e-4). Spectral L = 8 there is 2.787e-4.

| Field | Held-out | vs spectral | Solve/held-out gap |
| --- | --- | --- | --- |
| Atlas m = 6, κ = 0.1 (R4) | 3.242e-4 | +16.3% | 16% |
| Same field, charts reconciled (`fitPerChart` of the blend) | 2.998e-4 | +7.6% | – |
| `fitPerChart` of spectral at m = 6 (representation floor) | 3.033e-4 | +8.8% | – |
| Atlas m = 6, κ = 1e5 | 2.933e-4 | +5.2% | 6.0% |
| Atlas m = 12, κ = 0.1 (R4) | 4.39e-4 | +57% | 66% |
| Atlas m = 12, κ = 1e5 | 2.851e-4 | +2.3% | not measured |

| # | Claim | Verdict | Evidence |
| --- | --- | --- | --- |
| 1 | The gap is not caused by N | Survived | All views used N = 512 (m = 6) or 1024 (m = 12). The N = 512 vs 4096 bias is 2%, the same on both view sets. |
| 1 | The gap is not caused by the weak consistency penalty | **Broke** | See the table. At κ = 0.1 the consistency Hessian diagonal is 5.7e-9, against a TV Gauss–Newton diagonal of 1.8e-2 (median): 6–9 orders weaker. R4's κ was chosen on a projection, which does not measure the freedom the solve has. |
| 1 | The gap is not caused by the 60-step cap | Survived | E is within 0.8% of its final value by step 10. Validation TV rises slowly from step 10 to 60 (3.209 → 3.272e-4). |
| 1 | The gap is not caused by the ridge or the start | Partly untested | The outermost ring of each chart grid (ring 0) drifts to 69 px RMS at κ = 0.1 (5.3 px at κ = 1e5). It changes w by only 3e-4 px RMS, but its held-out effect was not separated. |
| 2 | Views per coefficient is a meaningful scale | **Broke** | κ alone removes most of the gap at fixed V and P. G1 at m = 6 only could not tell V ∝ m from V ∝ P either. |
| 3 | 8 validation views rank fields like 24 held-out views | **Broke** for differences under about 5% | Over random 8-of-24 subsets, the 90% band is ±3.5% for a 7.6% difference. The κ = 1e5 field (+5.2%) passes a 5% gate on 8 views only 46% of the time. N = 2048 against 4096 differs by 0–0.7% per view, which is fine. |
| 4 | Resampling adds about one check's cost | Survived (cost) | 0.98 s per fresh view. Its interaction with the rollback was not tested. |
| 5 | (Δ⁴c)² ≈ h⁸ ∫ (∂⁴s)², and penalizing it helps | Math survived; **the help broke** | Scaled by the data diagonal, μ ≤ 1 sits 6 orders below the TV curvature. Raw Δ⁴ is dominated by ring 0. Interior Δ⁴ hardly separates bad from good fields (0.316 at κ = 0.1, 0.312 at κ = 1e5, 0.276 for the spectral projection). |
| 6 | The fallback's ≤ 1.3% loss holds for non-constant paint | Survived | R3's "spectral, M0" rows at m = 12: 1.009 and 1.013. |

- **The mechanism.**
  - In a blend zone, w = s_k + φ_j (s_j − s_k), so w'''' picks up φ''''·(s_j − s_k).
  - φ'''' is of order 10³–10⁴ rad⁻⁴ over the 0.4 rad transition. So a disagreement of 0.014 px RMS (κ = 0.1) gives w'''' of tens of px/rad⁴, comparable to the field's own.
  - The disagreement is nearly free in E. Only the solve views see it.
- **Other findings.**
  - The spectral L = 8 solution is mostly degree 2–4: degrees 5–8 are ≤ 0.022 px.
  - The four worst held-out views carry 44% of the κ = 0.1 excess.
- **Costs are higher than the plan assumed.**
  - A fixed-N 4096 TV costs 9–17 s per atlas field and view.
  - An m = 12 solve at κ = 1e5 takes about 32 min.
  - Validation at N = 2048 costs about 4.2 s per view.

## Revisions after the pressure test

These override the sections above.

- **G0, a consistency sweep, comes first and sets the base for everything after it.**
  - **G0a.** One case (ε = 0.2, 6 px). m = 6 with κ ∈ {1e3, 1e4, 1e5, 1e6}; m = 12 with κ ∈ {1e4, 1e5, 1e6}.
    - Report validation TV, consistency diagonal against the TV Gauss–Newton median, chart disagreement, and ring-0 drift.
    - Pick κ per m by the lowest validation TV. Within 1%, take the smaller κ.
  - **G0b.** The chosen κ on all four R4 cases at m = 6 and m = 12.
    - Report held-out TV at N = 4096 against constant and spectral, and solve-view TV at N = 4096 for the gap.
  - This also re-measures the pressure test's κ = 1e5 numbers.
- **Validation:** `rotatedViews(24, 11)` at N = 2048, compared against spectral as per-view paired ratios with a standard error. No hard gate on validation.
- **Decision rule, revised.**
  - **Adopt** the atlas at the chosen κ as M3's reference solve if its held-out TV at m = 12 is within 5% of spectral L = 8 on all four cases.
  - m = 6 is reported against its projection floor, not gated: the floor is already +5.5–15% (R3).
  - Then G1–G3 become an optional study of the remaining gap, revised per the pressure test:
    - learning curves sampled at steps 1, 2, 3, 5, 7, 10, then every 10;
    - G1 at m = 6 and 12;
    - μ scaled against the TV Gauss–Newton median, with ring 0 excluded from R_D;
    - drift and dropped views logged under resampling.
  - **If G0b fails,** run G1 and G3 at the chosen κ before the fallback. Drop G2: the difference penalty does not target the harmful content.
- **Cost.** G0a is about 2.5 h, G0b about 4.5 h with evaluation. They run in one background process.

## Results

### G0a: consistency sweep

- **Setup.**
  - One case: ε = 0.2, 6 px paint.
  - Validation: `rotatedViews(24, 11)` at N = 2048. Ratios are per-view and paired against spectral L = 8 (validation TV 2.747e-4), ± one standard error.
  - "Disagreement" is the mean (s_j − s_k)² over overlap samples.
  - The consistency diagonal can be compared with the pressure test's TV Gauss–Newton median, 1.8e-2 at m = 6.

| m | κ | Steps, stop | Consistency diag | Disagreement (px²) | Validation TV | Paired ratio |
| --- | --- | --- | --- | --- | --- | --- |
| 6 | 1e3 | 60, cap | 2.8e-5 | 3.2e-6 | 3.002e-4 | +11.4% ± 2.5% |
| 6 | 1e4 | 60, cap | 2.8e-4 | 8.8e-7 | 2.931e-4 | +8.5% ± 2.2% |
| 6 | 1e5 | 60, cap | 2.8e-3 | 1.7e-7 | 2.871e-4 | +6.3% ± 1.9% |
| 6 | 1e6 | 51, converged-E | 2.8e-2 | 3.7e-8 | 2.822e-4 | +4.0% ± 1.2% |
| 12 | 1e4 | 60, cap | 1.1e-4 | 2.7e-7 | 2.886e-4 | +6.7% ± 2.1% |
| 12 | 1e5 | 60, cap | 1.1e-3 | 3.4e-8 | 2.790e-4 | +3.4% ± 1.7% |
| 12 | 1e6 | 60, cap | 1.1e-2 | 4.8e-9 | 2.749e-4 | +1.7% ± 1.4% |

- **Validation TV falls monotonically with κ at both m.** κ = 1e6, the edge of the sweep, was chosen for both.
  - The best κ may lie beyond the sweep.
  - At κ = 1e6 the consistency diagonal is comparable to the TV Gauss–Newton median, as the pressure test proposed.
- Ring-0 drift falls with κ: 16.9 → 3.1 px at m = 6, 10.5 → 4.3 px at m = 12.

### G0b: confirmation at κ = 1e6

Held-out (`rotatedViews(24, 7)`, N = 4096). The change is against spectral L = 8, as a ratio of means and as a paired per-view ratio ± one standard error. The last column is TV on 16 of the 32 solve views at N = 4096. All 24 held-out and 16 solve views were valid for every field, and no solve dropped a view.

| ε | paint | constant | spectral L8 | atlas m = 6 | atlas m = 12 | solve views: spec / m6 / m12 |
| --- | --- | --- | --- | --- | --- | --- |
| 0.1 | 6 px | 1.731e-4 | 1.312e-4 | 1.349e-4 (+2.8%; paired +3.9% ± 1.1%) | 1.318e-4 (+0.4%; paired +1.4% ± 0.9%) | 1.275 / 1.269 / 1.221e-4 |
| 0.1 | M0 field | 1.483e-4 | 1.295e-4 | 1.318e-4 (+1.8%; paired +2.4% ± 0.8%) | 1.302e-4 (+0.5%; paired +1.4% ± 0.8%) | 1.279 / 1.260 / 1.224e-4 |
| 0.2 | 6 px | 4.152e-4 | 2.787e-4 | 2.887e-4 (+3.6%; paired +4.5% ± 1.3%) | 2.808e-4 (+0.8%; paired +1.7% ± 1.1%) | 2.672 / 2.681 / 2.559e-4 |
| 0.2 | M0 field | 3.661e-4 | 2.609e-4 | 2.684e-4 (+2.9%; paired +3.7% ± 1.1%) | 2.616e-4 (+0.3%; paired +1.4% ± 1.1%) | 2.536 / 2.535 / 2.408e-4 |

- Costs: an m = 6 solve took 8–12 min and an m = 12 solve 19–24 min. Held-out comparisons took 11–12 min per case, solve-view comparisons about 7 min.
- **Reading.**
  - **The decision rule passes.** At m = 12 the atlas is within 0.3–0.8% of spectral on all four cases (paired +1.4–1.7%). The R4 losses of 14–57% came from the consistency weight.
  - **m = 6 also comes within 5% (+1.8–3.6%), below its projection floor.** R3's projections of the spectral solutions sat at +5.5–15% at m = 6. The solve finds fields the coarse basis represents better than it represents spectral's.
  - **A small overfitting gap remains at m = 12.**
    - On the solve views it beats spectral by 4–5%. On held-out views it only ties.
    - Its solve-to-held-out ratio is 1.07–1.10, against spectral's 1.01–1.04.
    - So the extra freedom buys nothing on unseen views yet. Whether more views or resampling turn it into a held-out gain is G1/G3's question, now optional.
  - Every m = 12 solve hit the 60-step cap. Most m = 6 solves converged on E.

### Decision

- **Adopt the quartic cube-sphere atlas at κ = 1e6 (consistency weight κλ) as the reference discrete solve for M3.**
- **Open, not blocking:**
  - **κ beyond 1e6.** The trend suggests charts tied by construction (shared coefficients in the overlaps) would be the clean limit.
  - **The remaining gap at m = 12** (G1/G3, optional).
  - **Convergence at m = 12** within the step cap.
