# Members that differ more (T3)

## Why

- Averaging four 16-view solves (M16) is the best T3 field so far, and its gain is cancellation
  (`averaging-curve.md`). The cheap alternatives are closed:
  - a smoothness penalty (`smoothness-penalty.md`);
  - a pull toward the paint (`averaging-curve.md`);
  - stopping early (`stop-on-v.md`).
- The four members are not equally far apart. In E's metric (d² = 2(E_i + E_j) − 4E_ij):
  - the three pairs with P16d are far (d² 1.80–1.84);
  - the three pairs among P16a–c are near (1.09–1.34).
- The means that include P16d beat the quadratic model the most. So a member that differs more adds more.
- The four sets are random rotations of one 16-view pattern (`rotatedViews`), so by chance two sets
  can share views. One idea is to build sets that avoid each other's views on purpose.

## What bounds the gain, before any solve

- Under the quadratic model, the mean of k members is E_k = mean E_i − Σ_{i<j} d_ij² / k².
  - Today's d² sum to about 9.2, a mean of 1.53. The model gives 5.311 for M16, and the scored
    value is 5.188, which beats the model by 2.3%.
  - If all six pairs were as far as P16d's (d² = 1.84), the model gives 5.884 − 6 · 1.84 / 16 = 5.194.
    That is 0.978 of the model's M16: about 2% better.
- Two things swamp an effect that size:
  - A paired interval over 128 T views is about ±5%.
  - Members' own E varies by set: P16a 6.29, P16d 5.40, a 17% range. A new set of four
    draws new member E values, and their mean moves by several percent by luck alone.
- **So the study is worth solves only if the sets can be pushed further apart than P16d is from
  the others, and if set geometry controls d² at all.** Step 0 tests both, with no solves.

## Step 0: does set geometry predict d²? (geometry only, local, seconds)

- **Set distance:** D(A, B) = ½ [mean over a ∈ A of the angle to the nearest b ∈ B, and the same
  from B]. Views are identified with their antipodes: angle = acos |a · b|.
- **The six P16 pairs:** D against the d² from the avg-curve log (08fcda6):
  - P16a–P16b 1.3410, P16a–P16c 1.2861, P16a–P16d 1.8418;
  - P16b–P16c 1.0864, P16b–P16d 1.8220, P16c–P16d 1.7957.
  - These are fitted against D with a Spearman over the 6 points and a least-squares line d² = α + β D.
- **Designed sets:** the 64 views of `rotatedViews(64, 89)` (a seed no study has used), split into
  four 16-view sets, view i going to set i mod 4. Within the constraint that each set covers the
  sphere evenly, interleaving keeps the sets as far from each other as they can be.
  - Reported: the D of their six pairs, and each set's covering radius (the largest angle from any
    T view to its nearest set view), beside the P16 sets' radii. A worse-covering set would raise its member's E.
- **Forecast:** d² for the designed pairs from the line, then E_4 from the model, with the member
  mean held at the P16 mean (5.884).

### The gate (all must hold, or the study stops here)

- Geometry predicts d²: Spearman ≥ 0.83 over the six pairs (one-sided p ≈ 0.05 for 6 points).
- The designed sets are further apart than the P16 pairs: their mean D is above the largest P16 D.
- The forecast gain is resolvable: forecast E_4 at most 0.95 of the model's M16 (5.311), that is 5%.
- Each designed set's covering radius is at most the largest P16 radius.

### Predictions to falsify

- The three P16d pairs have the three largest D (P16d's set is the furthest from the others).
- The gate fails on the forecast: geometry may predict d², but the designed sets are not far enough
  apart to buy 5%.

## Step 1, only if the gate passes (peer)

- Four runs `X16a–d` on the designed sets, from the paint, with P16's legs and settings, under
  their own arm (`X`) and `WF_OUT`. About 2.5–3.5 h each, two at a time, so 5–7 h.
- Scored on T: the four chosen fields, their last ends, their mean (M16x) and the mean of their last ends.
- Compared: M16x against M16 (`ratioOfMeans`), the members' mean E against P16's, and their d² against the forecast.
- Decision: M16x is better if the ratio is at most 0.95 with its interval below 1. Otherwise the
  result is reported as unresolved: one draw of four sets can't separate design from luck.

## Cost

- Step 0: seconds, local. It needs the six d² values from the avg-curve log (peer).
- Step 1: 5–7 h of solves and about 1.5 h of T scoring on the peer.

## Pressure test and step 0 results (2026-12-28)

A fresh subagent got the plan and the code, without the stored fields. It computed step 0's
geometry (its script reran here with the same numbers) and checked the arithmetic.

### Step 0: the gate fails on three of its four conditions

| Pair      | D (°) | d²    | Closest views (°) |
| --------- | ----- | ----- | ----------------- |
| P16a–P16b | 14.16 | 1.341 | 4.53              |
| P16a–P16c | 12.58 | 1.286 | 2.84              |
| P16a–P16d | 13.27 | 1.842 | 2.07              |
| P16b–P16c | 13.41 | 1.086 | 3.49              |
| P16b–P16d | 15.12 | 1.822 | 7.36              |
| P16c–P16d | 9.72  | 1.796 | 2.07              |

- **Geometry does not predict d².** Spearman(D, d²) = 0.086 (checked by hand: Σ rank differences² = 32). The line d² = 1.884 − 1.559 D (rad) has R² = 0.023, with a negative slope.
- **The prediction about P16d broke.** P16c–P16d is the _nearest_ pair of sets, and it shares the most close views, yet it is far in d².
- **The designed sets fail on coverage.** 4 × the golden angle is 190° (mod 360°), so each i mod 4 subset is a two-armed spiral with holes.
  - Their covering radius is 44.5–46.0° on T (47.8–50.2° on a dense sphere), against 24.6–27.2° (27.4–27.6°) for P16. Seeds 89–93 all do the same.
  - Their mean D of 23.9° passes "further apart" only because each set's holes hold the other sets' views.
- **Forecast** from the line: E_4 = 5.421, 1.021 of the model's M16. That is worse than today.
- The P16 sets are congruent (minimum separation 20.66° in all four, covering radius within 0.2° on a dense sphere). So P16a's being the unrotated set changes only its orientation to the scene.

### Claims that broke or were at risk

| Claim                                           | Verdict  | Change / consequence                                                                                      |
| ----------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------- |
| E_k formula, the 1.84 forecast (5.194, 0.978)   | Survived | 5.194 is about the scored M16: "all pairs as far as P16d" only matches today's result                     |
| Gate at 0.95 of the model's M16                 | At risk  | Needs a mean d² of 2.24: every pair 22% further apart than P16d's furthest                                |
| Paired interval about ±5%                       | At risk  | Field-vs-M16 intervals were wider (A64/M16 [0.938, 1.132]): expect ±6–10%                                 |
| Antipodes identified                            | Survived | The outline from −D is the mirror image                                                                   |
| i mod 4 interleaving: apart and evenly covering | Broke    | Two-armed spirals, as above. Maximising the least pairwise D over rotations of one pattern keeps coverage |
| Spearman ≥ 0.83 is p ≈ 0.05                     | Broke    | For n = 6 the values are discrete: ≥ 0.83 means ≥ 0.886 (p = 0.017)                                       |
| The six pairs are independent                   | Broke    | They come from 4 sets. Under a label-permutation null (24 permutations) even D = d² gives p = 0.125       |
| d² is a property of pairs                       | Broke    | d²_ij ≈ u_i + u_j fits with R² 0.977 (u: a 0.706, b 0.596, c 0.555, d 1.201; residuals ≤ 0.065)           |
| Covering radius measured on T                   | At risk  | Designing on T leaks the test set into the design; use a dense sphere or V                                |
| Step 1 decision rule                            | At risk  | One draw of four sets: the member-mean luck (SE 3.4%) is not in the view bootstrap                        |

## Verdict: closed at step 0, no solves

- **What makes P16d differ belongs to P16d, not to how its set sits against the others.** The d² are
  98% additive per member, so the members' errors are roughly independent of each other. P16d is just
  the member that moved furthest, and in a good direction: its b3 ran 14 steps (the others 7–8), it is the best member,
  and its shrinkage optimum is past s = 1.
- So there is no geometric handle for "members that differ more". Rotations chosen to keep sets
  far apart are possible (with coverage unchanged), but nothing here says they would move d².
- And the bound stands: even P16d-like members everywhere give about 2% beyond M16. A test would
  have to resolve that against about 3.4% of member-mean luck per draw of four sets.
- **The averaging line is done on T3.** What is left to gain from averaging and its variants is a few percent, which a
  single comparison can't resolve. The large variance is in the members themselves (17% between
  sets), and it sits on a few T views where one solve loses 2–3 corners and another doesn't
  (T25, T100 and T38; `view-sets.md`, 1b).

## Cheap follow-ups the pressure test suggested (not run)

- d² on last ends instead of chosen fields, to separate `choose` from the set.
- Pair means S0+S1, S0+S2 and S0+S3 on T (about 1 h on the peer): d² as a function of a small
  rotation, against the 1e-3 perturbed start.
- u_i against path quantities (b3 length, chosen stage).
- They would describe what drives u_i, but none of them unlocks a resolvable gain.
