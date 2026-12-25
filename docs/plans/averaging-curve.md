# How much averaging gives, and why (T3)

## Why

- M16, the mean of four 16-view fields, is the best T3 field so far: 0.880 of its members on T,
  and 0.917 of the 64-view joint solve (`averaged-restart.md`).
- Solving from M16 loses the gain, and a smoothness penalty does not target what averaging
  removes (`smoothness-penalty.md`, step 0). Averaging may be the method itself: K independent
  16-view solves, averaged.
- Two questions before spending solves on more members:
  1. **How much more can averaging give, and are the four members really four?** If some
     members share most of their error, more members of the same kind add little.
  2. **Is the gain cancellation or shrinkage?** M16's variance is 0.43 of the members' (step 0).
     Pulling one member toward the paint also lowers variance, and needs only one run.

## What the 1/k curve can and can't show (pressure test)

- If E is quadratic in w, the mean over all k-subsets of E(subset mean) is exactly
  a + b/k for any fixed four members, independent or not. For any convex E it falls with k.
- So the curve's shape tests only how far E is from quadratic, and E_1 and E_4 already fix the
  quadratic curve. From E_1 = 5.898 (the members' mean) and E_4 = 5.190 (M16):
  - predicted E_2 = 5.426 and E_3 = 5.269 (published now, to be checked);
  - E_∞ = 4.954, the quadratic limit for these four; predicted E_8 = 5.072, 0.977 of M16.
- **Consequence:** even with new members as independent as these, averaging more gives at most
  about 4.5% beyond M16 (E_∞ / E_4 = 0.955), and about 2.3% at 8 members. A paired interval over 128
  views is about ±5% (M16 against its members: [0.830, 0.923]), so an 8-member run probably
  couldn't resolve its own gain. This bounds the value of more members before any scoring.
- What does carry information is how the members relate to each other: the pair scores.

## Fields (scoring only)

- **Members:** P16a b2, P16b r1, P16c r1, P16d r1 (views-t3 summaries). Their T scores and M16's
  are read, not rescored (read-only from `avg-restart-analysis-2`). A miss throws. M16 is built
  with `averagedStart`, and its digest must be 83485a4c-288. Its T must be 5.190 and the members'
  must match the step-0 table.
- **Subset means:** all 6 pairs and all 4 triples, each built as Σ c/k in member order, the way
  `averagedStart` builds M16.
- **Shrinkage rays:** each member pulled toward the paint, paint + s (c_i − paint), at
  s = 0.5 and 0.8. The paint is `A.fit(() => 8)` as in step 0; its T is 7.884 (smoothness-0 store).
  w is linear in c, so this is the same pull in width.
- **Amplitude control:** M16 pushed away from the paint to its members' mean variance,
  paint + t (M16 − paint), t = √(mean D0(members) / D0(M16)) ≈ 1.53. This asks whether M16 gains
  at fixed amplitude, or only through lower amplitude.
- 19 new fields (6 + 4 + 8 + 1). The mean of S0–S3 is left out: their view sets are nearly the
  same, so their fields are near copies (D0 within 5%, T within 0.7%), and little cancellation is
  expected.

## What is reported

- **Pair distances.** Under a quadratic E, the 6 pair scores give squared distances in E's own metric,
  d_ij² = 2(E_i + E_j) − 4E_ij. Reported as a 4 × 4 matrix.
  - Equal distances: four comparable members. One member far from the rest (P16a: hemisphere
    views, a b2 end, the smoothest and the worst) or two clusters: fewer effective members.
  - From singles and pairs, the quadratic model predicts each triple and M16. That gives 5 checks
    of the model (4 triples and M16), reported as predicted against scored.
- **The k-curve:** E_k for k = 1..4 against the predictions above; the subset range beside each
  (a range, not an uncertainty: subsets share members).
- **Leave-one-member-out:** E_∞ and the shrinkage result with each member left out, so a member
  unlike the others (P16a) can't carry a conclusion alone.
- **Shrinkage:** per member, a parabola through s = 0, 0.5, 0.8, 1 (four points, so the fit has
  a residual). Its minimum s* and E(s*) per member.
  - The decision statistic: pooled E(s*) over members against the members' pooled E, the same
    ratio-of-means estimator as M16's 0.880. Measured paired ratios: each shrunk field against its
    member and against M16 (`ratioOfMeans`, bootstrap intervals, and trimmed values).
  - Whether views 38 and 25 (M16's two largest) carry the shrinkage gain: the ratios without them.
- **Amplitude control:** inflated M16 against M16 and against its members.
- Per field: invalid T views, D0, and the area-mean width minus 8. Means are over the views
  valid in every compared field. The commit is logged.

## Outcomes

- **Shrinkage:** let G = (pooled best-shrink ratio) on the same scale as M16's 0.880.
  - G ≤ 0.92: a pull toward the paint gives most of the gain. The next plan is a solve with a pull
    toward the paint at a weight that matters (the existing `ridge`).
  - G ≥ 0.97: the gain is cancellation.
  - Between: both. Reported as such, with the trimmed values.
- **More members:** worth planning only if the pair distances show the members are not
  comparable in a way that new rotated-set members would fix, and the forecast gain is above the
  resolution of a paired comparison. Otherwise the next step is stop-on-V or the pull toward the paint.
- **Inflated M16:** below M16 means M16 loses something to its lower amplitude, and a field with
  M16's shape at the members' amplitude is better.

## Predictions to falsify

- The quadratic model predicts the triples and M16 from singles and pairs within 1% each.
- The pair distances are within a factor of 2 of each other (four comparable members).
- G ≥ 0.97: shrinkage gives less than a quarter of the gain.

## Code

- `tests/width_field_avg_curve.test.ts`, `WF_STUDY=avg-curve`, `VIEWS_SCENE=T3`.
  - `AC_PART=i/n` scores every n-th field from i, for n processes with their own `WF_OUT`.
  - Without `AC_PART`, it scores whatever is missing and runs the analysis.
  - `AC_FROM`: a comma-separated list of stores to read scores from first, read-only (the
    parts, `avg-restart-analysis-2` for the members and M16, smoothness-0 for the paint).
- `scoreViews`' `from` takes a list of stores and uses only complete scores from them.

## Cost

- 19 fields × 128 views × about 8.3 s, about 5.6 h of scoring. Three processes at about 0.6 GB each:
  about 2 h, then minutes of analysis. A part stopped mid-field leaves a partial score that the
  analysis ignores and rescores.

## Pressure test (2026-12-25)

A fresh subagent got the first version and the code, without the stored fields. It simulated the
k-curve under quadratic and L1-type E.

| Claim in the first version                               | Verdict                         | Change                                                                   |
| -------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------ |
| The 1/k shape needs independent errors and a quadratic E | Broke                           | Exact for any fixed members under quadratic E; predicted curve published |
| "E_3 < E_2, M16 < triples" can show the gain still grows | Broke (holds for convex E)      | Replaced by pair distances and the model's 5 checks                      |
| Subset range shows levelling off                         | At risk                         | Pair-distance matrix; range kept as description                          |
| An E_8 forecast from these 4                             | At risk (P16a not exchangeable) | Leave-one-out; forecast bound stated up front                            |
| Shrinkage in c is shrinkage in w                         | Survived                        | Paint built as in step 0                                                 |
| A variance-matched shrink is a fair control              | Broke (one arbitrary point)     | Two s per member, a parabola, decide on the best shrink                  |
| Average of per-member ratios against 0.880               | At risk (other estimator)       | Pooled ratio of means                                                    |
| 0.95 / 0.88 thresholds separate outcomes                 | At risk (gap, overlap)          | Three outcomes; trimmed values; views 38 and 25                          |
| Members' and M16's scores are in smoothness-0            | Broke                           | Read from `avg-restart-analysis-2`, read-only, digest and value asserted |
| A generic subset mean hits M16's stored score            | At risk (float order)           | Built in `averagedStart`'s order; M16 from `averagedStart`               |
| Cost and same `src` as step 0                            | Survived                        | Commit logged                                                            |
| New: amplitude                                           | Added                           | Inflated M16 control                                                     |

## Results (2026-12-25, peer machine, 08fcda6)

- Run: three parts in parallel, 123–148 min each, peak 0.51 GB per worker. The analysis took
  2.4 min and scored nothing new. All three source stores (views-t3, avg-restart-analysis-2,
  smoothness-0) have the same checksums before and after.
- 127 of 128 T views are valid in all 25 fields. P16b s0.8 is invalid on view 52.

### The k-curve

| k   | Mean E | Subset range | From E_1 and E_4 (quadratic) | Ratio to k = 1 |
| --- | ------ | ------------ | ---------------------------- | -------------- |
| 1   | 5.884  | 5.396–6.279  | 5.884                        | 1.000          |
| 2   | 5.502  | 5.195–5.788  | 5.420                        | 0.935          |
| 3   | 5.323  | 5.126–5.656  | 5.265                        | 0.905          |
| 4   | 5.188  | —            | 5.188                        | 0.882          |

- Quadratic limit E_∞ = 4.956 (0.955 of M16). Predicted E_8 = 5.072 (0.977 of M16).

### Pair distances and the model checks

- d² ranges from 1.086 (P16b–P16c) to 1.842 (P16a–P16d), a factor of 1.70. The pairs with P16d
  are all far (1.80–1.84). The pairs among P16a, P16b and P16c are all near (1.09–1.34).
- Predicted from singles and pairs, against scored:
  - P16a+P16b+P16c: +0.39%.
  - P16a+P16b+P16d: −0.91%.
  - P16a+P16c+P16d: −1.41%.
  - P16b+P16c+P16d: −1.98%.
  - M16: −2.31%.
- Every miss but one is on the low side. The more members a mean has, and the more often it
  includes P16d, the more it beats the quadratic model. So averaging gives a bit more than a
  quadratic E predicts.

### Shrinkage

| Member | E at s = 0, 0.5, 0.8, 1    | s*    | E(s*) | s* without views 38, 25 |
| ------ | -------------------------- | ----- | ----- | ----------------------- |
| P16a   | 7.911, 6.894, 6.268, 6.279 | 1.322 | 6.111 | 1.065                   |
| P16b   | 7.911, 6.494, 6.041, 5.967 | 1.039 | 5.955 | 1.096                   |
| P16c   | 7.911, 6.201, 5.790, 5.893 | 0.856 | 5.816 | 0.920                   |
| P16d   | 7.911, 6.370, 5.636, 5.396 | 1.500 | 5.018 | 1.500                   |

- s* = 1.500 for P16d is the cap of the fit: E still falls at s = 1.
- Only P16c gains from a pull toward the paint: 0.981 [0.956, 1.009] at s = 0.8. That interval
  includes 1. Every s = 0.5 field is worse than its member.
- G = 0.973 (0.976 without views 38 and 25). The best measured point gives 0.995. M16 gives 0.882.
- G with one member left out: 0.973, 0.965, 0.968 and 0.986. Two of the four fall just below 0.97.

### Amplitude control

- M16 inflated to its members' variance (t = 1.533) is 1.251 [1.175, 1.351] of M16 and
  1.101 [1.042, 1.165] of the members' mean.
- The three points along M16's own ray (t = 0, 1, 1.533) fit a parabola with its minimum at
  t ≈ 0.90, at 0.994 of M16. M16 already sits at about its best amplitude.

### Against the predictions

| Prediction                                       | Outcome                                                             |
| ------------------------------------------------ | ------------------------------------------------------------------- |
| The quadratic model is within 1% on all 5 checks | **Broke:** within 1% on 2 of 5. It overpredicts by up to 2.3% (M16) |
| Pair distances within a factor of 2              | Survived: a factor of 1.70                                          |
| G ≥ 0.97, so shrinkage gives under a quarter     | Survived, narrowly: 0.973, and 0.965–0.986 with one member left out |

### Reading

- **The gain is cancellation, not shrinkage.**
  - Each member already sits near its own best amplitude. P16d wants to move further from the
    paint, not closer.
  - A pull toward the paint would give at most about 1–3%. That rules out the ridge plan.
- **M16's amplitude is right; its gain comes from its shape.** Pushing M16 out to the members'
  variance costs 25%, so the lower variance comes with the cancellation and is not a side effect
  to undo.
- **The four members are not four equal draws.** P16a, P16b and P16c sit close together, and
  P16d sits apart. P16d is also the best single member, and the means that include it beat the
  model the most. So a member that differs more from the others adds more.
- **Still bounded.** The model's misses (≤ 2.3%) are below what one paired comparison over 128
  views can resolve (about ±5%). Even if the true limit is lower than the quadratic 4.956, eight
  members would probably give 2–5% beyond M16.
- **Next.** The plan's rule ("more members only if the pair distances show that new members
  would fix something") points to stop-on-V, unless the work on view-set diversity is reopened.
  The P16d result suggests the members should differ more, not that there should be more of them.
