# Corner closure: why P64a's view 2 loses its one corner (T3)

## Why

- `docs/plans/outline-failures-2.md` sent the work to lost trials. Its census classed 8 of the 9 lost
  trials of P64a-fix3 as "stray", and the next step was meant to be a stray-vertex fix.
- **The per-side census lines (peer, read only, 2026-12-29) show "stray" is not the cause:**
  - The relink counts (bad links/forks/failed) are the same on both sides of all 9 edges.
  - The loop health flags are the same on both sides in 8 of 9; b3 lost6.0 v2 goes 2 → 1.
  - Relink (fix 2) runs before loop health, so a flag after it is something relink accepted. The census
    class fires on a flag on either side, so it marks a view, not an edge.
- **What does change, in 7 of the 9 (all on view 2):** valid with 1 arc and 1 corner → "1 arc ends
  without a matching start" with 1 arc and 0 corners. Tails are 0 found / 2 hidden / 1 missed on both
  sides.
  - b3 lost4.0, lost6.2, lost8.0 (2 arc ends at the trial point, 1 at the edge); r1 lost0.3, lost0.5,
    lost2.0, lost2.1.
  - r1 lost0.3 is the one with relink 6/1/0 and 7 edges in its sweep.
  - The sides are 9.09e-13 apart in s, but that is the census's resolution (1/16 · 2⁻³⁶), not evidence
    of a jump. A gap growing smoothly past 1e-6 px gives the same edge.
  - The 7 are consecutive iterates of one view, so they may be one corner seen 7 times.
- **The other 2 are "refinement failed while trimming"** (b2 lost3.2 v58; b3 lost6.0 v2).
- **The empty tail verdict** ("tails: 0/1 … ⇒" with nothing after it) is not a census bug: `fail()`
  returns no tail statistics, so the failed side's list is empty. ("0/1" is surface/σ.) The census
  should print "trimming failed" there.

## How a single arc closes (from the code)

- `keptPieces` (`src/widthfield/general/arcs.ts`) marks loop points kept where the other depth is at
  most KEEP_TOL = 1e-7, and cuts the loop into kept runs.
- Where no swallowtail crossing marks a corner, each run end is bisected along the bracketing chord
  (inside, outside) on depth ≤ 0. The bracket comes from KEEP_TOL, the bisection from 0: if the inside
  point's depth is in (0, 1e-7], `lo` never moves and the end is the loop point itself.
- The cut's `cover` is the highest maximum of `union.depth` at the end that isn't its own (within 1e-5).
  It can be absent. `refineMax` snaps an ascent within 1e-3 of the own point to it, so a near cover can
  be merged away.
- Runs with fewer than 2 points are dropped silently. Lenses shorter than LENS_MIN = 1e-3 px are not
  searched for.
- One arc with one corner means only that the arc's end is within 1e-6 px of its own start
  (`matchCorners`). Usually two stretches of the loop hide each other there, but a hidden stretch
  shorter than 1e-6 px (a lens, a tail being born) gives the same picture.
- `closeCorners` re-cuts an end that misses its partner start by more than 1e-6 px: first the end at the
  start's cover, then the start at the end's cover. An attempt fails when:
  - there is no cover;
  - the cover is on another surface (never on T3, which has one surface; there is no σ check, so a
    σ = −1 cover fails at the distance test instead);
  - the cover's projection on the bracket, m, is outside (0, 1);
  - `between` fails, or lands more than 1e-6 from the cover;
  - the re-cut point still misses the start by more than 1e-6 px.

## Hypotheses

A **precondition** is present on both sides; a **trigger** is what differs. Each case gets a chain such
as "missed tail at the corner → kept tail points → cover outside the bracket".

- **Precondition H5, a tail at the corner:** the missed swallowtail, or one of the 2 hidden ones, sits
  at the arc's ends. With a missed young tail, tail points at depth below KEEP_TOL are kept, the end
  runs toward the cusp and the true corner leaves the end's bracket. `closeCorners` exists for this.
- **Trigger H0, smooth gap:** the end–start gap grows continuously through 1e-6 px. Valid side just under,
  invalid just over.
- **Trigger H1, cover moves:** the chosen cover moves by more than 1e-6 between sides (another maximum
  wins, or one is merged away). The f gap between the top two is recorded as a sub-class.
- **Trigger H2, bracket:** a re-cut's m leaves (0, 1), including through the KEEP_TOL/0 mismatch above.
- **Trigger H3, refinement:** m is in (0, 1) but `between` fails or lands off the cover.
- **Trigger H6, depth jump:** an end converges to a jump in other depth, not a zero: depth at the final
  `lo` and `hi` differs by more than about 1e-9.
- **Other:** none of these; read by hand.

## Step −1: the stored ends (peer, read only, no builds)

- The census stores each side's open-arc ends (`Side.ends`). From them: each side's end–start gap, and
  how far the start and the end moved between sides.
- A gap just above 1e-6 on the invalid side points to H0; a gap of 1e-3 or more points to a wrong
  corner. Which end moved says whether the start's or the end's cut changed.
- It also says whether the 7 view-2 cases are one corner (the same screen position, to within a few px).

### Step −1 results (peer, read only, 2026-12-29)

- **Not H0.** On the valid side the single arc closes to 4e-14 – 1.3e-12 px. On the invalid side it opens
  to 0.18–0.30 px (0.044 in r1 lost0.3). That is a jump, not a slow rise past 1e-6.
- **One end jumps; the other stays** (to about 1e-11):
  - in 6 of the 7 the end jumps, and lands near (61.30, −47.21) in 5 of them (lost4.0 at (61.34,
    −47.27));
  - in r1 lost0.3 the start jumps by 0.044 and the end stays.
- **One corner.** All 8 view-2 cases (the 7 and b3 lost6.0) are at about (61.0–61.8, −47.3 to −46.8).
  So the 7 count as one corner seen 7 times, and the fix must explain all 7.
- **The missed tail is the same on both sides** in every corner case: σ = −1, cusps at loop positions
  about 1570.5–1586. Where it is relative to the arc's ends is for step 0.
- **The refine cases:** b3 lost6.0 v2 is valid with the same single closed arc at the same corner, then
  fails while trimming. b2 lost3.2 v58 has two open arcs on the valid side, the same chord run both ways
  (about 81.9 px). That is a second, unrelated oddity worth a line in step 0.

## Step 0: trace both sides (peer, no solves)

- **Code (diagnostic only):**
  - With `ctx.stats.trace` set (the `traceTails` option), `corner()` and `closeCorners` push lines built
    from values they already compute (no extra `union.depth` calls, so `unfinished` is unchanged):
    - per bisected end: the inside point's depth, whether `lo` moved, the depth at the final `lo` and
      `hi`, the maxima with f and distance from the end, the chosen cover;
    - per open piece: the gap to the nearest start;
    - per re-cut attempt: its outcome (no cover, other surface, m out of range with m, `between`
      null, off the cover by d, lands but the gap is still g);
    - each run dropped for having fewer than 2 points.
  - `findTails`' existing trace lines give the missed and hidden tails; the tool logs their cusps and
    crossings next to the arc's ends.
  - `fail()` in `GeneralOutline.view` keeps `ctx.stats.trace` once `ctx` exists. That fills a
    diagnostic field on failed views; validity and every number used by the solve are unchanged.
  - The census prints "trimming failed" for a failed side's empty tail list.
  - `width_field_coupling_edge.test.ts` logs `tailTrace`, so its output gains these lines.
- **Tool:** `tests/width_field_corner_close.test.ts`, `WF_STUDY=corner-close`.
  - Reads the 9 stored cases (`CC_CENSUS`, default `out/width-field/lost-census-fix3`) and the
    coefficients from `WF_COUPLING` (views-t3-fix3), both read only. `VIEWS_QUICK` must be unset.
  - Builds each side with the census's own `at(s)` and options (copied exactly), checks validity and
    reason against the stored case, and logs the trace.
  - Adds an s-ladder per corner case, edge ± 1e-6, 1e-4 and 1e-2, logging the gap, to tell a smooth rise
    from a jump.
  - Figures: each side's outline and a zoom on the arc's ends (both sides in one figure), SVG and PNG.
- **Cost:** about 72 builds at about 6 s, plus scene setup: about 10 minutes, one process. The stores
  it reads are checksummed before and after.

## Decision (fixed before the results)

- **First:** did the valid side need a re-cut? If not, the question is why the cuts diverged (H0, H2
  through KEEP_TOL, H5, H6), not why a re-cut failed.
- Each corner case gets its chain (precondition, trigger); each re-cut attempt is classed on its own.
- **If step −1 shows the 7 are one corner:** the fix needs one chain that explains all 7, or an
  explanation for each exception.
- **Otherwise:** a chain needs at least 4 of the 7.
- If no chain qualifies, stop and report the table. No fix is written on a split result.
- If H5 is at the corner in every case, the fix may target `findTails` or the tail handling instead of
  the re-cut.
- The 2 refine cases get their failing bisection named (c0 or c1, bracket, m and iteration at failure,
  whether the bracket spans a cusp). They join the fix only if they share its chain.
- A stored case that doesn't reproduce is left out and reported; more than 2 left out stops the step.

## After step 0

- The fix gets its own section here, with predictions and a pressure test.
- **Checks for the fix, no solves:** the 9 cases on both sides; the corner, swallowtail, relink and
  general-outline tests; the s-ladder across each edge.
- Regression solves need the user's go.

## Limitations

- One path on one scene, and 7 of the 9 cases are on one view.
- Mesh error is ruled out on this path (stage 1 of outline-failures-2) but not elsewhere.

## Pressure test (2026-12-29)

A fresh subagent got the first version and the code, read only (no builds on this machine).

| Claim                                               | Verdict          | Change                                                                      |
| --------------------------------------------------- | ---------------- | --------------------------------------------------------------------------- |
| The 9e-13 edge means a discrete switch              | Broke            | It is the census's resolution. H0 and an s-ladder added                     |
| The census holds both sides' ends                   | Survived, unused | Step −1 reads them before any trace                                         |
| 1 arc, 1 corner means two stretches hide each other | At risk          | Other ways (lens or tail under 1e-6 px, dropped runs) listed and traced     |
| The cover is the highest other maximum              | Survived, gaps   | Absent covers and the 1e-3 snap noted; H1 redefined by movement, not f ties |
| The list of re-cut refusals                         | Incomplete       | No cover, gap still too big, no σ check added                               |
| H2 through depth crossing 0                         | Broke            | The bracket is from KEEP_TOL; the mismatch is part of H2                    |
| H5 "recorded alongside"                             | Broke            | It is the same on both sides by construction; now a precondition            |
| First match in H1, H2, H3                           | Broke            | Chains; the valid side's re-cut use decided first; each attempt classed     |
| H1–H5 cover the causes                              | Gap              | H6 (a depth jump) added                                                     |
| Every `return null` in `keptPieces` is traced       | Broke            | Only corner bisection returns null; the refine trace is narrowed to it      |
| A failed side's trace reaches the caller            | Broke            | `fail()` keeps the trace                                                    |
| The empty "⇒" explanation                           | Survived         | –                                                                           |
| The trace changes no behaviour                      | At risk          | Built from computed values only; coupling-edge output changes, noted        |
| The tool rebuilds the exact sides                   | Survived         | The census's `at(s)` copied; `VIEWS_QUICK` unset                            |
| Under 5 minutes                                     | At risk          | About 6 s per build and the ladder: about 10 minutes                        |
| 4 of 7 is a sound bar                               | At risk          | If one corner, all 7 must be explained                                      |
