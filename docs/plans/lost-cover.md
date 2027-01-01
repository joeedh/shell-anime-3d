# The lost cover: why a bisected end finds no other maximum (T3)

## Why

- The corner-closure fix's regression solve (`docs/plans/corner-closure.md`, P64a on T3 at 6c8ed0f) lost
  17 trials, 19 view cases. The corner-close trace on them (lost-census-cc) found:
  - In every class A case (a lost corner, 9) and every class B case (an arc split, 7), a bisected end
    has depth −1 (`other = −margin`) at its last inside point, so the cut gets no cover.
  - A2 (4 cases) and all of class B fail only because of that. A1 and A3 overrun the same way, but the
    second pass then fails for other reasons (a vanishing piece, the walk-back bound).
  - The fix (the second pass) works around the overrun at the 7 step-0 cases. It doesn't remove it.
- The user chose this study next (2026-12-31). Plan and pressure test first; no solves without the
  user's go.

## What the code does (from the code; checked by the pressure test)

- `otherDepth` (arcs.ts) = `union.depth(q, own = {surface, p}, stopAbove = KEEP_TOL).other`, where
  `own.p` is the point's own generator.
- `DiscUnion.maxima` (union.ts):
  - Seeds: vertices within R = wMax + margin of q with f = w − r > −margin that are discrete local
    maxima of f over their neighbours inside R. Ties go to the lower index.
  - With stopAbove, the highest vertex above it is returned alone, unrefined.
  - Each seed is refined by `refineMax`. A refined maximum within 1e-6 (3D) of an earlier one on the
    same surface is dropped.
- `refineMax`: a Newton ascent on the surface (steps up to 2 px).
  - After each accepted step, an iterate within **1e-3** of `own` (3D, same surface; T3 has one) is
    snapped to own and returns f = 0.
  - A seed already at its maximum (gradient < 1e-12) and a first step that is never accepted (a stall)
    both return before that check.
- `depth`: `other` is the highest maximum more than 1e-5 from own, or −margin if there is none.
- `corner()`:
  - It bisects in m, the fraction along the chord from the inside to the outside generator (not in s),
    on `otherDepth ≤ 0`.
  - The cover is the highest non-own maximum of a full `depth` call at the final inside point `best`.
  - It keeps `best` and the scalars `dLo`, `dHi`, but not the hi point.
  - "Depth at lo −1" means lo moved (dLo is NaN otherwise) and that at `best` the only maximum found
    was own's. The stopAbove exit can't have fired at lo: it would have given d > 0.
- f carries rounding noise of about 1e-12 (union.ts), so a depth of 1e-13 is below the noise.

## The math

- D(q), the maximum over all maxima, is 1-Lipschitz in q. `other` is not continuous: where it is
  positive it equals D, and where it is negative D is own's 0. Only max(other, 0) = D must be
  continuous.
- **Class A:** `other` goes from −1 at lo to about 1e-13 at hi, so D goes from 0 to 1e-13. That is
  consistent with continuity and proves nothing about a missed maximum. It is also below the noise.
- **Class B:** the peer's trace gives hi about 8e-4 to 1.4e-3 at one end (for example r1 5.3 v2: hi
  8.3e-4 and 1.37e-3; r2 3.0 v62: 1.2e-3; but its other end has 2.3e-13). If |q_hi − q_lo| is
  small, the Lipschitz bound forces D(lo) ≥ 1e-3 − |Δq|, so a real maximum near 1e-3 exists at lo and
  was missed. That holds only if `between` at hi stayed on the same branch (see L6).

## Hypotheses

- **L1, the snap:** the cover's ascent comes within 1e-3 of own and is snapped onto it.
  - A step can be 2 px long, so passing that close by chance is unlikely. L1 needs the cover's maximum
    within about 1e-3 of own.p.
  - That means a young swallowtail: the two maxima are 2√a apart (`docs/plans/outline-short-pieces.md`),
    so a ≲ 2.5e-7.
  - It fits A1 (α ≈ 4e-6) and r2 6.0 v61 (α 6e-7). It is unlikely for A2 at v62 (α ≈ 3.1e-3) and
    the 7 step-0 cases (α 1.1–2.4e-3).
- **L2, no seed:** no production seed's ascent reaches the cover's maximum, but some other start does.
  - L3 of the first draft (dropped as own or as a copy) is folded in here: an ascent ending between
    1e-5 and 1e-3 of own is already snapped. A drop needs a seed that is already converged or stalls.
- **L4, a phantom at hi:** production's hi "other" is own's own maximum again.
  - Own's maximum is nearly flat, so an ascent can end more than 1e-3 from own.p with f at the noise
    level.
  - Then the point at hi isn't really hidden, and the edge is wrong rather than the cover lost.
- **L6, a branch jump:** `between` at hi converges onto another branch, so p_hi isn't next to p_lo.
  - `refineLenses` guards against this; `corner()` doesn't.
- **L7, own is a saddle:** own.p is a saddle or degenerate point of f, from a tail that is born or
  missed there, and a real maximum with f just above 0 appears next to it.
  - Five of the class A corners are marked "outward" on the valid side, which a union of discs never
    gives, so a missed tail there is plausible.
- **L8, a stall:** an ascent ends without an accepted step, away from a cone tip.
- **L9, a thin rim:** the cover's hill has no vertex with f > −margin, so it is never seeded.

## Step −1: read the existing traces (peer, read only, no builds)

- From `corner-close-cc/log.txt` and its ckpt traces (`cc.census.<key>.v<view>.<side>`), for every
  overrunning bisection, per side and per end:
  - the tag, dLo and dHi, the halvings and whether hi moved;
  - the maxima at best with their distances.
- For each class A case, the partner end's cover distance ("f … at d"), which approximates the 3D
  distance between the two generators near the corner. A distance well above 1e-3 rules out L1.
- An exact count of overrunning bisections, per side and per end, grouped by spot (view and screen
  position, within 1 px). Majorities in the decision are taken over spots, not cases.
- The same for the 7 step-0 cases in `corner-close-fix` (lost-census-fix3).

### Step −1 results (peer, read only, c428d60, 2026-12-31)

- **Files:** `out/lost-cover-m1/` in sm0 (overruns.md and .tsv, the raw lines, spots.txt). Both logs
  unchanged.
- **104 overrunning bisections:** 37 in corner-close-cc, 67 in corner-close-fix (55 of them ladder
  rungs). dLo and dHi are logged to 4 digits only, and the hi point isn't logged.
- **The same in all 104:** 47 halvings, lo and hi both moved, and the maxima at best are exactly one,
  own's (f 0 at 0). No non-own maximum is ever found at best, not even a negative one.
- **Two kinds of dHi:**
  - **At the noise level (≤ 4.2e-13):** the step-0 ends, 40 of 41 ladder end rungs, and in cc the
    A2 ends 2405/2389/2393 after, 3.0's start at 2087, 6.0 v62's start at 1973 and 6.0 v61's end.
  - **Real (2.8e-5 to 2.4e-2):** all of class B (v32 up to 2.4e-2), A1's end at 1910/1907 (1.70e-3),
    the A2 starts (2.16e-3; v61 7.17e-4), A3's start (2.09e-3), 3.0 and 6.0 v62's ends (1.2e-3,
    1.5e-3), and the step-0 start rungs (5e-5 to 1.6e-4).
  - With 47 halvings, |q_hi − q_lo| should be ~1e-14 of the chord unless `between` jumped (L6). So
    every real dHi means D(lo) ≥ dHi by the Lipschitz bound: a maximum with f ≈ dHi exists at lo,
    and production missed it.
- **The partner's cover distance (class A):** A1 1.6e-2, A2 at v62 2.4, A3 2.2, step 0 2.1–2.5, and
  6.0 v61 1.007e-3. Only v61 is near the snap radius.
- **Spots:** the cc ends at v62 split into two spots 0.4–0.6 px apart. One, near (34.67, −47.7), has 6:
  A1 ×4, 3.0's end at 2088 and 6.0's at 1974; this is the α ≈ 4e-6 corner. The other, near (35.03,
  −47.65), has 4: A2 ×3 and 3.0's end at 2085; this is the α ≈ −3e-3 corner. The other spots are v62
  (24.8, −49.1), v32, v2 and v61, plus the step-0 spot on v2.
- **What this changes:**
  - The plan's argument against L1 ("a cover 2 px away is unlikely to be passed within 1e-3 by
    chance") ignores selection. The bisection converges onto whatever makes production's depth
    discontinuous. If an ascent's path flips between passing within 1e-3 of own and missing it, the
    edge sits exactly at that flip, however rare it is elsewhere.
  - So a partner distance ≫ 1e-3 doesn't rule out L1. Step 0's snap-off rerun decides it.
  - The real-dHi ends are missed maxima (L1, L2, L9) or branch jumps (L6), not L4. The noise-level
    ends are still L4 or L7.

## Step 0: trace the depth at lo and hi (peer, no solves)

- **Code changes, off by default:**
  - `corner()` keeps the hi ArcPoint and passes inside, outside, sigma, best, hi, dLo and dHi to an
    optional sink in the outline stats.
  - `between` is exported for the tool's scan.
  - `DiscUnion` gets an optional sink. Per `maxima` call it records each seed (vertex, f at the
    vertex, 3D distance to own.p) and its ascent's end: f, distance to own.p, iterations, and the exit
    (converged, snap, cone tip, stall, capped, `last`, gradient zero at the seed). It also records
    whether the result was dropped as a copy or as own, and whether the stopAbove exit fired.
  - The sinks are `if (sink)` blocks that don't reorder any arithmetic, and they never call back into
    `maxima` (its scratch arrays are shared).
- **The tool** (`width_field_corner_close.test.ts`, a new mode `CC_COVER=1`) rebuilds each side as
  corner-close does. For each overrunning bisection, after `view()` returns, it records:
  - **at lo and hi:** |p_hi − p_lo|, |q_hi − q_lo|, the Hessian of f at own.p on the surface (its two
    eigenvalues), and the hook's trace;
  - **a rerun of production's own seeds with the snap off;**
  - **extra seeds:** every vertex within R with no f filter, own.p perturbed by 1e-4 and 1e-2 in the
    tangent plane, and the known cover locations (the partner end's cover in A cases, the maxima at
    the dipped loop point in B cases);
  - **a scan:** D = max(other, 0) from production at 41 points in m across [lo − 1e-3, hi + 1e-3]
    (log-spaced toward the edge), with q at each point;
  - **a figure per spot:** the scan, and the maxima at lo and hi on the screen near q, with own
    marked. SVG and PNG.
- **Cost:** the oracle ascends from every vertex within R at 2 points per end, and the scan adds 41
  depth calls per end. That should be a few seconds per end against corner-close's 9 min for 19 cases,
  but it is unmeasured: a 5-minute trial first.
- **Checks:** typecheck and lint. With the sinks off, a corner-close run on lost-census-cc gives
  output identical to the earlier corner-close-cc log, apart from timings. All stores unchanged.

### Step 0 as coded (2026-12-31)

- `DiscUnion`: `traceSink` (one `MaximaTrace` per `maxima` call: the early exit, and each seed's f,
  distances to own.p, exit and iterations, and whether it was dropped as a copy), `snap` (false turns
  the snap off), and the diagnostics `near(q)` and `ascend(...)`. `refineMax` records its exit in a
  field; its arithmetic is unchanged.
- `corner()` keeps the hi point and pushes a `CornerBisection` to `GeneralOptions.bisections` when
  given one. `between` is exported. arcs.ts is now 34.2 KB, close to the 35 KB split.
- `tests/harness/lost_cover.ts` does the analysis per overrunning bisection, and
  `CC_COVER=1` in `width_field_corner_close.test.ts` runs it on both sides of every case, with one
  figure per overrun (the scan, and the maxima at lo and hi on the screen). The ladder is skipped.
- Differences from the plan above:
  - The extra seeds are production's seeds rerun, every vertex within R, own.p moved 1e-4 and 1e-2
    along the two tangent directions, and the non-own maxima found at hi. The partner end's cover
    isn't seeded separately: hi's maxima include the cover the bisection saw.
  - The scan runs at 41 offsets from the edge's midpoint m, log-spaced from 1e-14 to 1e-3 on each side.
  - The figure is per overrun, not per spot.
- **Runs (peer, in order):**
  1. Typecheck and lint.
  2. The no-change check: corner-close with CC_FIX=1 and no CC_COVER on lost-census-cc, against the
     corner-close-cc log apart from timings.
  3. A 5-minute trial of CC_COVER on one case.
  4. CC_COVER on lost-census-cc (coefficients views-t3-cc), then on lost-census-fix3 (views-t3-fix3).

### Step 0 results (peer, 78b88bc, 2026-12-31)

- **Runs:** no-change check identical (494 of 494 log lines). Trial 1.4 min. lost-cover-cc 9.8 min
  (37 overruns, ≤ 2.0 s each); lost-cover-fix3 4.9 min (12 overruns). Peaks ≤ 0.54 GB. All stores
  unchanged. Summaries in sm0's `out/lost-cover-m0/`; figures in `lost-cover-{cc,fix3}/fig/cover-*`.
- **Classes:** cc 34 L2 and 3 L4; fix3 10 L4 and 2 L2. No L1, L6, L7-first, L8, L9 or unexplained.
- **Never L6:** |Δq| ≤ 1.6e-11 px in every overrun.
- **L2, no seed (36 overruns):**
  - With the snap off, there is exactly one non-own maximum at lo. Its f equals hi's other to about
    1e-12, and it lies 2.1–5.3 from own.p, so the snap can't reach it.
  - Production's seeds at lo are only own's vertex, which snaps. At hi one more vertex is a discrete
    maximum and seeds the cover. Across ~1e-13 px, a vertex's discrete-maximum status flips.
  - It covers all of class B, A1, A2's starts, A3, the end at 2088 and 1974 on v62, 6.0 v61's start,
    and fix3's 0.3 start.
  - Caveat: r2 9.1–9.3's after ends (2405/2389/2393) are classed L2 on a cover with f 5–9e-14 at both
    lo and hi: a real cover at 2.41 with D ≈ 0, not a missed positive maximum. The `near` test
    (|f − D(hi)| ≤ 1e-3) is met trivially at the noise level.
- **L4, a phantom at hi (13 overruns):**
  - fix3's step-0 corner ends at 2116/2124/2123 (6.2, 8.0, 0.5, 2.0, 2.1; all 10), and on cc 3.0's
    start at 2087, 6.0 v62's start at 1973 and 6.0 v61's end at 7644.
  - hi's other has f 2e-13 to 4e-13 (noise) at exactly 1.000e-3 from own.p, the snap radius, with
    f ≥ −1e-13 on the path to own.p. The Hessian's larger eigenvalue at own.p is about +1e-6, so own
    is not a strict maximum (L7 holds too; L4 is tested first). The scans have no violations.
  - So an ascent on own's flat ridge stops just outside the snap and is counted as a cover.
- **By spot:** cc has 12 spots L2 and 1 (v61's end) L4. fix3's corner spot on v2 is L4 on both sides,
  and its start spot (0.3) is L2.
- **Predictions:**
  - A1 and 6.0 v61 (α ~ 1e-6) are L1 or L7: **broke.** A1 is L2; 6.0 v61's start is L2 and its end L4.
  - α ~ 3e-3 ends are L4 or L2: **held.** v62's A2 and A3 are L2; the step-0 ends are L4.
  - Partner distances rule out L1: **held in the end**, though step −1's argument didn't.
  - Class B ends with real dHi are L2 or L6: **held** (L2). Their noise-level ends are L4: **held**
    (3.0, 6.0 v62).
  - A violation in every class B scan: **held.** None in class A scans: **broke** (A1 has 3–9; every
    L2 end has some).
- **Decision (as fixed):** L2 covers the most spots, so the next fix is for L2. L4 is the mechanism
  of the original step-0 corners, which the second pass now works around; it gets its own fix after.
- **Next, before an L2 fix:** for each L2 end, which neighbour beats the hi seed vertex at lo and by
  how much (a tie, or the R cutoff dropping a neighbour). That decides between seeding near-ties and
  another seeding rule.

### Seed-flip results (peer, a7c9db2, 2026-12-31)

- Reran CC_COVER on both censuses (9.8 and 4.9 min, peaks ≤ 0.55 GB, stores unchanged, classes
  identical). Lines in sm0's `out/lost-cover-m0/hi-seed-lines.txt`.
- **In all 36 L2 overruns, a neighbour overtakes the seed by 8.9e-16 to 1.5e-13:**
  - Exactly one hi seed is missing at lo. It and all its neighbours are inside R at both points, and
    its own f is the same at lo and hi to about 1e-10.
  - At lo one neighbour is above it by 8.9e-16 to 1.46e-13; at hi that neighbour is level or below
    (0 to −7.1e-13). Three are exact ties at hi, which the lower index wins.
  - No R crossings and no exact ties at lo.
- The same few vertex pairs recur on a view (on v62: v17152/v17217, v14635/v17152, v19471/v19472,
  v14613/v14614). The seed and its neighbour have equal f to rounding, so whether the seed counts as
  a discrete maximum is decided at about 1e-14.
- So the seed is the only vertex on the cover's hill that can be a discrete maximum, and it sits level
  with a neighbour on another slope. The bisection lands exactly where the comparison flips, because
  that is where production's D jumps.

## The L2 fix: seed near-ties (planned 2026-12-31; rejected by its pressure test)

- **Change (`DiscUnion.maxima`):** a vertex is a seed if no in-R neighbour is above it by more than
  SEED_TIE, instead of by more than 0 (ties by index). Both vertices of a near-tie are seeded; copies
  are still dropped after refinement (1e-6).
- **SEED_TIE = 1e-6 px.** The flips measured are below 1.5e-13, so a tie margin far above the noise
  removes every recorded case. A vertex on a slope of 1 differs from its neighbours by about the
  spacing (~0.1–2 px), so only vertices near a critical point of f (a maximum, a saddle or a ridge)
  gain seeds.
- **What it doesn't do:** the comparison still flips where a neighbour is above the seed by exactly
  SEED_TIE. A cover hill whose only vertex is more than 1e-6 below a neighbour on another slope is
  still missed there. The fix moves the flip from the rounding level to a set margin; a hill narrower
  than the mesh spacing can still be missed. It is a resolution limit, not a guarantee.
- **Cost:** more refinements near critical points. Measured by `DiscUnion.refinements` per view on
  T3's view set, before and after; the T3 cost test on mains.
- **Predictions (before the checks):**
  - With CC_COVER on both censuses, no overrun is L2. The 36 L2 ends find their cover at lo.
  - The L4 ends (13) are unchanged: their seeds are the same at lo and hi.
  - Outputs change on views where a near-tie now seeds an extra maximum that wasn't found before:
    the stored census sides may change class, and the quick tests' numbers may move.
  - refinements per view rise by less than 20%.
- **Checks (peer, no solves):**
  1. Typecheck, lint, the quick tests (swallowtail, relink, long_tails, width_field_general, areas).
  2. CC_COVER and CC_FIX on lost-census-cc and lost-census-fix3: the classes, and each side's
     validity and arc and corner counts against the stored census.
  3. refinements per view, with and without the fix, on the 64 solve views of T3 at the stored
     views-t3-cc r1 coefficients, with the union count printed per view.
  4. The T3 cost test, on mains.
- **Then:** a regression solve only with the user's go.

### Pressure test of the near-tie fix (2026-12-31)

A fresh subagent was given the plan and the code. Nothing was run.

| claim                                                                 | verdict              | consequence                                                                                                                                                                                 |
| --------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The 36 recorded seeds become candidates at the recorded lo            | survives, irrelevant | the bisection no longer stops there                                                                                                                                                         |
| It removes the L2 overruns                                            | **breaks**           | it moves the flip from g = 0 to g = SEED_TIE, Δs ≈ SEED_TIE/g′ ≈ 2e-5 px, while the true corner is dHi/f′ inward, up to ~0.7 px. The cover is still missed in between, so the overrun stays |
| The candidate set is a superset; nothing needs one seed per flat pair | survives             | a view with no new seed is bit-identical                                                                                                                                                    |
| Extra seeds that snap or are copies are harmless                      | mostly               | on own's flat ridge an extra seed can end > 1e-3 from own.p: a new L4 phantom                                                                                                               |
| Only vertices near critical points gain seeds; cost < 20%             | survives             | ≪ 1% extra, because it acts only where the bisection selected a flip                                                                                                                        |
| SEED_TIE = 1e-6 is a sensible scale                                   | uncertain            | a removal needs SEED_TIE ≳ g′·dHi/f′ (1e-4 to 1e-2), which would seed much of own's ridge                                                                                                   |
| Any rule on vertex status                                             | **breaks**           | it still depends on q, so it only moves the flip                                                                                                                                            |
| The quick tests are enough                                            | breaks               | add width_field_merge and width_field_ascent (fix 3's and fix 1's fixtures; `unfinished` is 0)                                                                                              |

- A further point: the cover can be missed over a stretch of length ≈ dHi/f′, which can contain a loop
  point. That point is kept while hidden, and no fix in `corner()` alone changes it.
- **Change:** the near-tie fix is dropped for continuation (below), which doesn't depend on vertex
  status.

## The L2 fix: carry the cover along (planned 2026-12-31; first draft, revised below)

- **Idea:** D is 1-Lipschitz in q and a maximum moves continuously with q. So an ascent started from
  a maximum found at a nearby point reaches the same maximum, whatever the vertices do. A cover found
  at a hidden point is handed to its neighbours' depth calls as an extra start.
- **`DiscUnion.maxima` and `depth`** take optional extra starts (`{surface, p}`). Each is refined like
  a vertex seed, with the same snap, own and copy tests, after the vertex seeds. The stopAbove exit is
  unchanged: it still fires before any refinement.
- **The starts handed on** are the non-own maxima of a hidden point with f > 1e-9. If that point's
  depth came from the stopAbove exit, the start is the returned vertex. The 1e-9 floor keeps the L4
  phantoms (f ~ 1e-13) from being carried.
- **In `corner()`:**
  - Before bisecting, the outside point's depth is computed with its maxima, and its starts are kept.
  - Each midpoint's depth call gets the current starts. When a midpoint is hidden, its starts replace
    the current ones.
  - So the bisection follows the cover to where its f crosses 0: the true corner.
- **In `keptPieces` (the stretch):**
  - After the depths and `refineLenses`, each kept point next to a hidden one is queried again with
    the hidden neighbour's starts.
  - If it is now hidden, its depth is updated, and its other neighbour is queried the same way, around
    the loop, until a point stays kept.
  - `refineLenses` isn't rerun: a point that flips here was kept only because its seed was missed.
- **What it doesn't do:** a cover with no hidden neighbour point to carry it from is still missed, for
  example a cover whose hill has no vertex seed anywhere along the stretch. Nor does it touch L4.
- **File size:** arcs.ts is 34.2 KB, so first it is split along its sections, in a commit that changes
  no behaviour: `closeCorners` (and its helpers) into `general/corners.ts`, and the resampling
  (`Spacing`, `fornberg`, `measureArc`, `arcCurvature`) into `general/resample.ts`. `matchCorners`
  goes with `closeCorners`.
- **Cost:** one extra ascent per bisection step and per boundary query, each starting within about
  |Δq| of its maximum (1–3 iterations). Measured as `refinements` per view.
- **Predictions (before the checks):**
  - With CC_COVER and CC_FIX on both censuses:
    - no overrun is L2;
    - every former L2 end has dHi at the noise level or below KEEP_TOL, with its cover found at lo;
    - the L4 ends are unchanged.
  - Some stored sides change: an end moves to its true corner, up to ~0.7 px at shallow corners, and
    some views change validity. Each change is logged, not predicted one by one.
  - A view with no hidden boundary point whose starts find a new maximum is bit-identical.
  - refinements per view rise by less than 5%.
- **Checks (peer, no solves):**
  1. The split alone: typecheck, lint, and the corner-close no-change check (identical log).
  2. With the fix: typecheck, lint, and the quick tests (swallowtail, relink, long_tails,
     width_field_general, areas, merge, ascent).
  3. CC_COVER and CC_FIX on both censuses: classes, and each side's validity, arcs and corners
     against the stored census, with the moved ends' distances.
  4. refinements per view before and after, on T3's 64 solve views at views-t3-cc's r1 coefficients.
  5. The T3 cost test, on mains.
- **Then:** a regression solve only with the user's go.

### Pressure test of the carry (2026-12-31)

A fresh subagent was given the plan and the code. Nothing was run.

| claim                                                             | verdict          | change                                                                                                                                                                                                                  |
| ----------------------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A carried start can't invent a positive f (ascent never lowers f) | survives         | —                                                                                                                                                                                                                       |
| Carried starts can't falsely hide, in keptPieces (KEEP_TOL)       | survives         | —                                                                                                                                                                                                                       |
| …in corner() (d > 0)                                              | **breaks**       | a start whose cover folds into own's flat ridge stops ~1e-3 from own.p at f ~ 1e-13: a phantom at the destination. Guard added                                                                                          |
| The bisection follows the cover to its f = 0                      | **breaks**       | the 1e-9 floor empties the carry ~1e-9/α short of the corner (2.5e-4 px at A1); the cover call at `best` got no starts; a lo tested before the cover was carried is never retested; an early exit can replace the carry |
| The outside point's starts                                        | partly           | a full depth call there, not the stopAbove result                                                                                                                                                                       |
| keptPieces propagation                                            | **breaks**       | flips must be handed to corner(), starts stored, propagation run before the tails and the orientation, `dep` changed only where a point flips                                                                           |
| refineLenses needn't rerun                                        | breaks           | an edge that turns hidden at both ends can hold a lens; now a counted limitation                                                                                                                                        |
| The 1e-9 floor keeps phantoms out                                 | partly           | only phantoms from the source                                                                                                                                                                                           |
| A view with no new maximum is bit-identical                       | breaks as worded | extra ascents can move `unfinished`, the trace, and copies within 1e-6; reworded                                                                                                                                        |
| refinements rise < 5%                                             | uncertain        | counts ascents, not iterations; budget 20%, measured in iterations and time                                                                                                                                             |
| The split has no cycle                                            | survives         | `wrap` must be exported; importers updated directly, no re-exports                                                                                                                                                      |
| "No overrun is L2" as the test                                    | **breaks**       | trivially true once lo finds any maximum; the check now follows each old overrun's end with the oracle                                                                                                                  |
| Harness and hazards                                               | —                | starts are copied before refinement (refineMax moves them in place) and tagged in the trace                                                                                                                             |

## The L2 fix, revised (2026-12-31; superseded by the final design below)

- **`DiscUnion`:** `depth(q, own, stopAbove, starts?)` and `fromStarts(q, own, starts)` (the starts
  alone, with the same snap, own and copy tests). Starts are copied before refinement and tagged in
  the trace.
- **Accepting a carried start's result** needs all of:
  - f > −margin, and the ascent didn't snap;
  - it ended more than 1e-2 from own.p (3D): the phantoms sit at 1.000e-3, the real covers at
    2.1–5.3;
  - it moved less than half its start's distance to own.p, so it didn't slide onto own's hill.
- **In `corner()`:**
  - The carry starts as the non-own maxima of a full depth call at the outside point (f > 1e-9), plus
    any starts handed in by `keptPieces` for that point.
  - At each midpoint, the depth call gets the carry. Accepted results replace their starts' positions.
    New maxima with f > 1e-9 are added. Nothing is removed, so the carry never empties. At most 4
    entries, by f.
  - When the carry gains a new entry, lo is retested with it. If lo is now hidden, lo goes back to 0
    and the bracket to [0, old lo].
  - The cover call at `best` gets the carry.
- **In `keptPieces`**, after the depths and `refineLenses`, before the orientation and the tails:
  - Each hidden point next to a kept one gets a full depth call. Its non-own maxima with f > 1e-9 are
    its starts.
  - The kept neighbour is queried with `fromStarts`. If a result is accepted with f > KEEP_TOL, the
    point flips: its `dep` becomes that f and its starts are the results. The next point along is
    tried the same way. The chain stops at a point that stays kept or is already hidden.
  - Only flipped points' `dep` changes. Flipped points' starts are handed to `corner()` through a map
    keyed by the point.
- **Limitations, counted in the checks, not fixed:**
  - a lens on an edge that turned hidden at both ends;
  - tail crossings (their depth is computed fresh, without starts);
  - a cover with no hidden point near it to carry it from.
- **Bit identity:** on a view where no start changes a sign test or a chosen cover, the outline is
  identical. `unfinished` and the trace may differ.
- **The split first,** as planned, with `wrap` exported and the importers (model, jacobian, the tests)
  updated directly.
- **Predictions:**
  - Each end that overran before (identified by case, side, end and loop point) now has a cover, and
    the oracle at its new lo finds no non-own maximum above 1e-9 more than 1e-2 from own.p. So the
    end is at its true corner, to within the carry's floor.
  - The L4 ends: their bisections have no carry of f > 1e-9, so they are unchanged.
  - No over-hiding: at every flip and every moved end, the oracle confirms a non-own maximum above
    KEEP_TOL (above 0 in `corner()`) more than 1e-2 from own.p.
  - `unfinished` stays 0 in the merge and ascent tests.
  - Cost: under 20% more ascent iterations per view, and under 20% more time per view.
- **Checks (peer, no solves):**
  1. The split: typecheck, lint, the corner-close no-change check.
  2. The fix: typecheck, lint, the quick tests (swallowtail, relink, long_tails, width_field_general,
     areas, merge, ascent).
  3. CC_COVER and CC_FIX on both censuses, with the harness following each old overrun and passing the
     carry to its lo and hi calls: the predictions above, each side's validity, arcs and corners against
     the census, the ends' moves, and the limitation counts.
  4. Iterations and time per view before and after, on T3's 64 solve views at views-t3-cc's r1
     coefficients.
  5. The T3 cost test, on mains.
- **Then:** a regression solve only with the user's go.

### Third pressure test (2026-12-31)

Verdict: sound enough to implement with changes. Nothing was run.

| claim                                                       | verdict                | change                                                                                   |
| ----------------------------------------------------------- | ---------------------- | ---------------------------------------------------------------------------------------- |
| A carried result can't falsely hide (ascent never lowers f) | survives               | any carried f above the noise certifies hiding; guards only matter for the cover choice  |
| The guards can reject a real cover                          | true, harmless         | costs coverage (young tails, a stale start), never a regression                          |
| Retesting lo on a new carry entry catches every stale lo    | **breaks**             | a start rejected early and accepted later isn't new: test `best` after the loop instead  |
| The early exit and the carry                                | **breaks**             | early-exit vertices would flood the carry and evict the cover: never carried             |
| Matching carry entries by distance                          | **breaks**             | a start that reaches a vertex seed's maximum is dropped as a copy: starts run separately |
| Cap 4 by f                                                  | **breaks**             | stale f evicts the cover near the corner                                                 |
| The lo reset terminates                                     | uncertain              | capped resets, 48 halvings each                                                          |
| The inside point hidden by the carry                        | not handled            | counted; walkBack can rescue it                                                          |
| keptPieces propagation                                      | survives, with items   | recompute `kept`; log orientation flips; tail crossings counted                          |
| The over-hiding oracle                                      | **breaks**             | tautological: replaced by the f-connectivity test to own.p                               |
| L4 ends unchanged                                           | **breaks as reasoned** | the outside point always has a real cover: they change where it is still positive        |
| Bit identity                                                | breaks more widely     | two ascents of one maximum stop ~1e-6 apart; production's maximum wins a near-tie        |
| Cost < 20%                                                  | uncertain              | needs an iteration counter first                                                         |

## The L2 fix, final design (2026-12-31)

- **The certificate:** `refineMax` never lowers f, so a start that ends at f > 0 without the snap has
  found a real lower bound on D at that q. So the sign test needs no guards beyond the snap and a
  noise floor. Carried starts run in a separate call, `DiscUnion.fromStarts(q, own, starts)`, so
  production's vertex seeds, copies and early exit are untouched.
- **Carried hiding counts only above 1e-11** (ten times the noise). That keeps phantoms from own's
  flat ridge out (f ~ 1e-13). The end then stops up to 1e-11/α short of the true corner, and
  `closeCorners`' re-cut on the cover closes that gap.
- **In `corner()`:**
  - The carry starts as the non-own maxima with f > 1e-9 of a full depth call at the outside point,
    plus any starts `keptPieces` handed in for it. Each entry is a tagged position.
  - At each midpoint, production's sign test runs as now. Only if it says kept, `fromStarts` runs the
    carry. A carried f > 1e-11 makes the midpoint hidden. Each entry's position becomes its
    ascent's end, unless it snapped.
  - At a midpoint production calls hidden without the early exit, its non-own maxima with f > 1e-9
    join the carry, unless within 1e-4 of an entry (which is then moved there). Early-exit vertices
    never join.
  - At most 8 entries. When full, the entry with the lowest f at its latest call is dropped, never the
    one that decided the last hi.
  - After the loop, `best` is tested with the final carry. If it is hidden, the bracket resets to
    [0, lo] with `best`, `dLo` and `hiPt` reset, and bisects again (48 halvings). At most 4 resets,
    recorded in `CornerBisection`.
  - If `best` is still the inside point and the carry hides it, the case is counted. walkBack may
    rescue it.
  - **The cover at `best`:** the highest f among production's non-own maxima and the carry's results
    that didn't snap and ended more than 1e-2 from own.p. Where a carried result is within 1e-4 of a
    production maximum, production's is used.
- **In `keptPieces`**, after the depths and `refineLenses`, before `kept`, the orientation and the tails:
  - Each hidden point next to a kept one gets a full depth call. Its non-own maxima with f > 1e-9 are
    its starts.
  - The kept neighbour runs `fromStarts`. A result with f > KEEP_TOL flips it to hidden: `dep` becomes
    that f, and its starts are the results with f > 1e-9. The next point along is tried the same way.
    A point that stays kept, or is already hidden, ends the chain.
  - `kept` is computed after this. Starts are handed to `corner()` through a map keyed by the point.
    A flip that reverses the loop's orientation is logged.
- **Counted, not fixed:** a lens on an edge that turned hidden at both ends; tail crossings next to
  flipped points (their depth has no starts); an inside point hidden by the carry; carried covers
  rejected for the cover choice, by reason.
- **`DiscUnion` counters:** `iterations` (ascent iterations, all sources) and `unfinished` split by
  source (vertex seed or start).
- **Bit identity:** a view where the carry never hides a point and never changes the chosen cover is
  identical, apart from the counters and the trace.
- **Predictions (before the checks):**
  - Each old overrun, identified by the old bracket's inside and outside q:
    - the former L2 ends now have a cover, and the oracle at their new lo finds no non-own maximum
      above 1e-9 more than 1e-2 from own.p;
    - the L4 ends move only where the oracle finds a cover above the noise at their old lo; each
      move is logged.
  - **Validity:** the 4 A2 cases and the 7 class B cases, which failed only because of the overrun,
    become valid. A1 and A3 may not (A1's run still has no length; A3's walk-back bound).
  - **No over-hiding:** every flip and moved end's cover fails the L4 path test (f dips below
    −1e-11 between own.p and the cover).
  - `unfinished` stays 0 in the merge and ascent tests.
  - Cost: under 20% more ascent iterations and time per view.
- **Checks (peer, no solves):** as in the revised design, with the counters above, the old-overrun
  tracking keyed by the bracket's q, and the harness passing the carry to its lo and hi calls.

### The final design as coded (2026-12-31)

- `general/carry.ts` (the `Carry` class, `startsFrom`, the constants, `CarryStats`);
  `DiscUnion.fromStarts`, `lastEarly`, `iterations`, `startAscents`, `startsUnfinished`;
  `carryCovers` and the carried bisection in arcs.ts; `ViewOutline.carry`.
- `GeneralOptions.carry: false` (`Ctx.noCarry`) turns the carry off, for A/B runs only.
- Checks in the tool:
  - `CC_COVER=1` now also logs each side's carry counts and `checkCarry`: the oracle at `best`
    and at the hi point of every bisection the carry touched, and the path test for every flip.
  - `CC_COST=1` builds each side with the carry off and on, and logs time, iterations,
    refinements (and those from starts), `unfinished`, and whether the outline is identical.
- Deviation: the cost comparison runs on the census cases' sides (the failure views) and the T3
  cost test, not on the 64 solve views.

### The carry's check results (peer, 43ec820, 2026-12-31)

- **Setup:** on mains power, 03:46–04:48; free memory never fell below 5.73 GB. The four read stores are
  unchanged (views-t3-fix3, lost-census-fix3, views-t3-cc, lost-census-cc). Summaries are in the peer's
  `out/carry-m0/carry-cc.sum.txt` and `carry-fix3.sum.txt`.
- **Typecheck and lint:** exit 0. **Quick tests:** swallowtail, relink, long_tails, general, merge and
  ascent all pass. general_outline is 10/11; the T3 cost test fails at 2.198 s against 2.1 s, as before
  the fix. The merge and ascent logs have no `unfinished` line, so that prediction is unchecked there.
- **Trial (lost5.3 v2):** 1.9 min, peak 0.40 GB. The after-side is now valid (1 arc, 1 corner).
- **carry-cc (19 cases, 38 sides, 19.3 min):** all reproduce.
  - Now valid after-sides, 15: v62 2.3, 3.0, 3.1, 6.0, 9.0, 9.1, 9.2, 9.3, 10.0, 11.0, 11.1; v32 2.0,
    2.1; 5.3 v2; 6.0 v61.
  - By class: all 7 of class B, all 4 of A2 and all 4 of A1 (not predicted). A3 (6.1 v62) is still
    invalid, with gaps 1.0e-13 and 0.444. The 3 class C cases are unchanged (refinement fails).
  - Before-sides that changed: 9.0, 10.0, 11.0, 11.1 (v62) and 6.0 v61, from valid with 3 arcs to valid
    with 2. These are the A1 cases plus 6.0 v61, and they are the 5 with the own's-hill flag below.
  - Remaining overruns (production dLo −1): 5, down from 37 (34 L2 + 3 L4). All are "L2 no seed": 3.2
    v58 before, 3.0 v62 after, and 9.1, 9.2, 9.3 v62 after. For 3.2 and 3.0 the carried oracle puts the
    end at its corner (f ≈ 1e-11). 9.1–9.3 have a carried cover but no carried midpoint, so the check
    skipped them. The harness counts an overrun from production's dLo alone, so these are counts of
    production's miss, not of a wrong end.
- **carry-fix3 (9 cases, 18 sides, 9.3 min):** all reproduce.
  - Now valid after-sides, 7: b3 4.0, 6.2, 8.0 and r1 0.3, 0.5, 2.0, 2.1 (all v2). The 2 class C cases
    are unchanged. No before-side changed validity.
  - Remaining overruns: 13. 3 are L2 (3.2 v58 before, 4.0 v2 both sides), all carried and at their
    corner. 10 are the L4 phantoms at v2's end 2116–2124 (dHi 2.0e-13 to 3.7e-13), with no carry
    activity.
- **Cost:** time on/off median 1.005, max 1.037; iterations median 1.002, max 1.020. Refinements from
  starts 0–449 per side. `unfinished` 0 on every side. The T3 cost test on mains: 2.24 s warm, fails
  as before.

#### Against the predictions

- **Former L2 ends at their corner:** held, except A3. Every carried bisection but one has the oracle
  at its corner. A3 (6.1 v62, both sides) is "NOT AT THE CORNER": 91 midpoints hidden by the carry,
  1 reset, and the inside point itself hidden (insideHidden 1). The oracle at `best` finds a cover at
  f 1.631e-3, 2.80 away. The whole bracket is hidden, so this corner is not in it.
- **L4 ends move only where a real cover exists:** held. All 10 fix3 L4 ends are unchanged.
- **Validity (the 4 A2 and 7 class B cases):** held, and the 4 A1 cases became valid too.
- **No over-hiding:** broke as a check. 5 flips (A1 ×4 and 6.0 v61, on both sides) have f 2.24e-3
  (v61: 7.15e-4) at their cover, 2.8–3.0 away, and f stays positive along the whole path (least 1.17e-6;
  v61 8.3e-8). The path test reads that as own's hill.
  - But f > 0 anywhere means D(q) > 0: q is inside the disc union, whichever hill the point is on.
    f 2.2e-3 is ten orders above the noise. If the evaluation is right, the flips are correct, and
    own.p is not a local maximum there (the snap pinned it). The flag's assumption, that a real cover
    is a separate hill, is what broke.
  - So the third arc on those before-sides was probably a spurious piece inside the union, and its
    removal is why A1 is now valid. This is not yet checked.
- **Cost under 20%:** held (max +3.7% time, +2.0% iterations).

## Classification (fixed before the results), per end, in this order

1. **L6** if |q_hi − q_lo| > 1e-6 px or |p_hi − p_lo| > 1e-3 at the end of the bisection.
2. **L4** if production's hi "other" has |f| ≤ 1e-11 and lies more than 1e-3 from own.p, and along
   the straight surface path from own.p to it (sampled at 20 points, projected onto the surface) f
   stays at or above −1e-11. That means own's own flat hill.
3. **L7** if the Hessian at own.p has an eigenvalue ≥ −1e-9 (not a strict maximum).
4. **L1** if a production seed, rerun with the snap off, reaches a non-own maximum at lo whose f is
   within 1e-3 of D(hi) (consistent with the Lipschitz bound).
5. **L2** if no production seed reaches such a maximum but an extra seed does.
6. **L8** if a production seed stalled at lo and its snap-off rerun does not move.
7. **L9** if no start finds any maximum at lo near D(hi), but the hill at hi has no vertex above −margin.
8. **Otherwise unexplained.**

- One end can have one class; a case can have two (its two ends). Classes are counted per spot.
- **The D continuity check:** across each scan, |ΔD| ≤ |Δq| + 2e-12 between neighbours. A violation
  means production's D is wrong at one of the two points, and marks the end for L1/L2/L9.

## Decision (fixed before the results)

- The fix follows the class that covers the most spots, and is planned and pressure-tested separately.
  Candidate fixes:
  - **L1:** snap only an ascent seeded at a vertex nearer own.p than any other seed.
    - Converging first and then testing the 1e-5 distance would remove the snap that pins own on flat
      maxima, and make L4 phantoms likely everywhere. It is ruled out.
  - **L2:** extra seeds near own. These would be snapped unless L1's fix changes too, so the two
    fixes are coupled.
  - **L4:** treat a maximum as own when its f is at the noise level and it is joined to own.p by f ≥
    −1e-11.
  - **L6:** the `refineLenses` guard in `corner()`.
  - **L7:** this is a tail finding problem, not a depth one. It goes to the tails code.
- If no class covers half the spots, the plan is revised before any fix.

## Predictions

- The class A ends at α ~ 1e-6 (A1, r2 6.0 v61) are L1 or L7, decided by the Hessian at own.p.
- The class A ends at α ~ 3e-3 (A2 and A3 at v62, and the 7 step-0 cases) are L4 or L2. Step −1's
  partner distances will be well above 1e-3, which rules out L1. (Step −1: the distances held, 2.1 to
  2.5, but they don't rule out L1; see the step −1 results.)
- The class B ends with hi ~ 1e-3 are L2 or L6. Their other ends, with hi ~ 1e-13, are L4.
- At least one production D violation in every class B scan, and none in the class A scans.

## Limitations

- One scene (T3) and one run's cases. The 7 step-0 cases are the earlier run's.
- The extra seeds widen the search but can still miss a maximum: a miss means "not found", not
  "absent".
- The thresholds (1e-11, 1e-9, 1e-6 px) are set from the noise level and the recorded magnitudes, not
  measured.

## Pressure test (2026-12-31)

A fresh subagent was given this plan's first draft and the code. Nothing was run.

| claim or part                                      | verdict       | change                                                                     |
| -------------------------------------------------- | ------------- | -------------------------------------------------------------------------- |
| The code's snap, own test, dedupe and stopAbove    | survives      | details added: the snap checks only after an accepted step; stall returns  |
| "Depth at lo −1" means only own was found at best  | survives      | the stopAbove exit can't fire at lo                                        |
| The bracket is "1e-14 in s"                        | breaks        | it is in m, the chord fraction; q is now measured                          |
| `other` jumping proves a missed or phantom maximum | breaks        | only D = max(other, 0) is continuous; holds for class B, not class A       |
| Class B's hi ≈ 1e-3                                | was unsourced | sourced from the peer's corner-close-cc report                             |
| L1 can happen by chance                            | breaks        | it needs the cover within ~1e-3 of own, a young tail                       |
| L3 (dropped as own or as a copy)                   | breaks        | almost empty; folded into L2                                               |
| L4 as defined (oracle within 1e-4 of own)          | breaks        | can never fire with the snap; redefined by f-connectivity to own.p         |
| L1–L5 cover the mechanisms                         | breaks        | added L6 branch jump, L7 own a saddle, L8 stall, L9 thin rim               |
| The classification rules are exclusive             | breaks        | a precedence order, per end                                                |
| The continuity threshold 1e-9 per 1e-6 in m        | breaks        | replaced by the Lipschitz bound in q                                       |
| The case count (16 bisections)                     | breaks        | step −1 counts per side and per end; majorities over spots                 |
| Step 0 can get the hi point and run the scan       | breaks        | corner() keeps hi; `between` exported; structured sink, not trace text     |
| A hook off by default can't change outputs         | survives      | if it's `if (sink)` and never re-enters `maxima`; checked on corner-close  |
| The fixes                                          | partly        | "converge then test" ruled out (phantoms); L1 and L2 coupled; L3's dropped |
| The predictions are falsifiable                    | weak          | sharpened per α group and per end                                          |
