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

### Step 0 results (peer, 6216225, 2026-12-29)

- **Run:** all 9 cases reproduce on both sides (11.1 min, peak 0.57 GB). Both stores are unchanged
  (views-t3-fix3 sha256 d6f72050…de14; lost-census-fix3 46 files, sha256 ffaf2a07…3b63). The quick
  outline tests pass at 6216225 (general, general_outline, relink, swallowtail: 28 tests).
- **Figures:** on the peer, `out/width-field/corner-close/fig/cc-census.<key>.v<view>-{before,after,zoom}.png`.
- **Did the valid side need a re-cut? Yes, in all 7.** So the question is why the re-cut failed, not why
  the cuts diverged.
- **The chain, the same in all 7 (precondition H5 not needed; trigger H2):**
  - The end bisected toward the hidden side has no cover and runs about 0.3 px past the corner, through
    depth ≈ 0 (inside point about 1e-14, hi about 2e-13). Not H6: no jump in depth.
  - Valid side: the re-cut of the end at the start's cover has m ≈ +1e-11 and closes to about 1e-12 px.
  - Invalid side: m ≈ −1e-11 (lost4.0: −4.1e-11) and is refused as "outside (0, 1)". The other re-cut
    has no cover, or lands 1.26 from the cover (lost4.0).
  - r1 lost0.3 is the mirror: the start's re-cut at the end's cover has m = +1.2e-11 valid, −2.2e-12
    invalid.
  - So the corner sits on a traced loop point, the bracket's inside end, to about 1e-11 of the chord. As
    the field moves it slips from just inside the bracket to just outside, and the strict test refuses it.
- **The s-ladder:** the gap stays 0.18–0.30 px from 1e-6 to 1e-4 past the edge. At 1e-2 the view goes to
  2 arcs/1 corner, still with an end unmatched. A jump at the edge, then a different failure further on.
- **The 2 refine cases are a different cause** (they don't join the fix):
  - b2 lost3.2 v58: `between` fails at iteration 6 bisecting the end at loop point 1649.
  - b3 lost6.0 v2: `between` fails at iteration 1 bisecting the start at 1902; its valid side was closed by
    a tail's crossings.

## The fix: a cover at the bracket's end (planned 2026-12-29, revised after its pressure test; superseded after step 0b)

- **Superseded:** step 0b shows the cover moves through the loop point, so the endpoint snap only moves
  the edge. The fix is now the previous-segment re-cut below. This section is kept for the record.

- **Change, in `closeCorners` only:** a second loop, after the strict loop has run over every open
  piece. For each end still without a start within 1e-6 px (nearest start recomputed), where a
  re-cut's m is ≤ 0 and the cover is within 1e-6 of the bracket's inside end:
  - drop the bisected point, so the stored loop point (the bracket's inside end) becomes the arc's end
    (`pop` for an end, `shift` for a start);
  - refused if the piece would be left with fewer than 2 points;
  - the gap test after it is unchanged; if it fails, the point is put back.
  - Order: the end at the start's cover, then the start at the end's cover, as in the strict loop.
- **No m ≥ 1 branch:** the outside end is hidden by the depth test, and no case needs it.
- **Why a separate loop:** the strict loop changes starts that later ends read. With the fallback after
  it, a view whose ends all match after the strict loop does no fallback work, so it is bit-identical.
  Only views failing today with "N arc ends without a matching start" can change.
- **Why drop the point rather than build a new one:** a new point equal to the run's last loop point
  would duplicate it, and a 2-point run `[X, X]` would close with length 0 (NaN in `placeAt`).
- **Continuity across the edge:** the valid side ends at `between` at m = +1e-11, the fixed side at the
  loop point, about 1e-11 · chord apart. This holds only if m stays near 0 past the edge (step 0b). If
  |m| grows with s, the fixed end is pinned while the cover moves on, and the failure edge only moves.
- **Alternative, if step 0b shows m moving:** re-cut on the previous segment (end: the run's last two
  loop points; start: its first two), with `between` at that segment's m′ in (0, 1]. It agrees with the
  endpoint at m = 0 and follows the cover.
- **Trace:** the fallback logs which re-cut it used, the cover's distance and the gap after it.

### Step 0b: does m stay near 0? (peer, no solves; before the fix is coded)

- **Code (diagnostic only):** a refused re-cut with m outside (0, 1) logs the cover's distance from the
  bracket end and |m| · chord. The tool logs every ladder rung's re-cut lines and its bisected ends'
  "no cover" lines (depth at lo), and the corner angles.
- **Reads:**
  - m and the cover's distance on each rung of the 6 ladders: near 0 everywhere (endpoint fix) or
    growing with distance from the edge (previous-segment fix);
  - "depth at lo" at the overrunning end: about −margin means the cover was snapped away (H6: the
    overrun's cause, not the fix's), about 0 keeps "not H6";
  - the corner angle on the valid rungs: a tiny angle makes `cornerRows` ill-conditioned there (det =
    sin α), true already of today's valid side.
- **Cost:** the same run as step 0 with the ladder traced: about 12 minutes.

### Step 0b results (peer, 980f27d, 2026-12-29)

- **Run:** typecheck and lint clean; all 9 cases reproduce; both stores unchanged (same sha256 as step 0);
  11.2 min. The peer machine rebooted on its own after the test ended, so there is no peak-memory figure
  (step 0's run of the same size peaked at 0.57 GB). Log: on the peer,
  `out/width-field/corner-close-0b/log.txt`.
- **7 cases have ladders, not 6** (lost4.0, lost6.2, lost8.0, lost0.3, lost0.5, lost2.0, lost2.1).
- **m moves; the corner is not pinned to the loop point.** m is linear in s on both sides of the edge and
  crosses 0 exactly there. Per case, m at 1e-6 and 1e-4 past the edge (the valid side mirrors it):

  | Case    | Re-cut | m at +1e-6 | m at +1e-4 | Chord | Rate dm/ds |
  | ------- | ------ | ---------- | ---------- | ----- | ---------- |
  | lost4.0 | end    | −1.9e-5    | −1.9e-3    | 0.62  | 19         |
  | lost6.2 | end    | −2.0e-6    | 2 arcs     | 0.79  | 2.0        |
  | lost8.0 | end    | −1.2e-6    | 2 arcs     | 0.80  | 1.2        |
  | lost0.3 | start  | −1.8e-6    | 2 arcs     | 0.70  | 1.8        |
  | lost0.5 | end    | −3.0e-7    | −3.0e-5    | 0.80  | 0.30       |
  | lost2.0 | end    | −4.5e-8    | −4.5e-6    | 0.80  | 0.045      |
  | lost2.1 | end    | −2.3e-8    | −2.3e-6    | 0.80  | 0.023      |

  "2 arcs": that rung already has the topology change described below (lost4.0 has no +1e-2 rung,
  as it would pass s = 1).
  The endpoint snap would hold only while |m| · chord ≤ 1e-6, which for lost4.0 is about 1e-7 in s.

- **The bracket's inside point is hidden by a hair past the edge.** Its depth is also linear in s and
  crosses 0 at the edge (for example lost6.2: −3.3e-9 at −1e-6, +3.3e-9 at +1e-6). KEEP_TOL keeps it
  either way. So past the edge, the true corner is on the run's last segment, behind the kept point.
- **Why the end overruns by 0.3 px (corrects step 0's "not H6"):** "depth at lo" is −1.000, which is
  `−margin`, the value `depth` returns when it finds no other maximum at all. At `hi` it is about
  +2e-13. So along the 0.3 px past the corner the other disc's maximum is not found: the corner is
  nearly tangent (angles 1.1e-3 to 2.4e-3 rad), the two curves almost coincide there, and the partner's
  maximum is very likely merged into the own one (the ascent ending at `own` in `refineMax`). That is H6
  as the pressure test read it: a lost cover, not a depth zero. It is the same on both sides, so it is
  the precondition, not the trigger. Fixing it at the root is a separate study.
- **The corner angle** is 1.1e-3 to 2.4e-3 rad in all 7, so `cornerRows` (det = sin α) is about 500×
  ill-conditioned at this corner. True already of the valid side; noted for the Jacobian work.
- **At 1e-4 past the edge (lost6.2, lost8.0, lost0.3) or 1e-2 (the rest)** the loop has about 500
  fewer points (3870 → 3360) and the view goes to 2 arcs with one end unmatched, both bisected ends with
  no cover. A different failure; out of scope here.
- **The chain, final:** a nearly tangent corner loses its cover along the overlap (precondition), so the
  end overruns and needs a re-cut; the re-cut's cover moves smoothly through the bracket's inside loop
  point as the field changes, and the strict m > 0 test refuses it once it is past (trigger H2).

## The fix: re-cut on the previous segment (planned 2026-12-29, after step 0b)

- **Change, in `closeCorners` only,** a second loop after the strict loop, so views that close today
  are bit-identical. For each end still without a start within 1e-6 px, try the end at the start's cover,
  then (if that fails for any reason) the start at the end's cover:
  - the cover's m on the bracket must be ≤ 0 (the strict loop took (0, 1));
  - find the bracket's inside loop point X in the run (`pts[k].p === cuts[·].inside`, searched from the
    near end); walk away from the corner one segment at a time, skipping segments under 1e-7, no
    further in total than the bracket's chord;
  - on the first segment whose projection m′ of the cover is in range ((0, 1] for an end, [0, 1) for a
    start; NaN refused), re-cut with `between` at m′. It must land within 1e-6 of the cover, and the
    1e-6 px gap test must pass. The run keeps the points up to that segment plus the new point; the
    points walked past (X included) and the bisected point are dropped;
  - refused for a tail's crossing (a new `Cut.tail` flag), or if a 2-point run would have no length; on
    refusal the piece is left as it was.
  - Walking, not one segment: `refineLenses` can split the edges before X down to LENS_MIN at a corner
    this tangent, so the cover may be several short segments back.
- **Why it's continuous:** at the edge m → 0 on the old bracket and m′ → 1 (end) or 0 (start) on the
  new segment, both at X. The re-cut follows the cover on either side.
- **What it does not fix:** the overrun itself (the lost cover), the topology change further on, the 2
  refine cases.
- **Trace:** the second loop logs the segment, its length, how far behind X it is, m′, the landing
  distance and the gap after. After `closeCorners`, any start matched by 0 or 2+ ends is logged:
  `matchCorners` counts unmatched ends but not orphan starts.

### Predictions (for the previous-segment fix)

- The 7 corner cases: the invalid side has 1 arc and 1 corner with gap ≤ 1e-6 px (expected about
  1e-12), by the same re-cut that worked on the valid side (the start's in lost0.3, the end's in the
  other 6). It is then valid, or fails for another reason (hidden resampled points, blur `loops:`),
  reported as its own outcome.
- Their valid sides are bit-identical (same arcs, TV to all digits).
- On the ladders, the 11 rungs past the edge that still have 1 arc and 0 corners close too (+1e-6 in all
  7, +1e-4 in lost4.0, lost0.5, lost2.0, lost2.1). The 8 rungs with 2 arcs stay invalid.
- The corner is continuous across each stored edge (Δs = 9.09e-13): the two sides' corners differ by
  less than 1e-9 px. On the ladder they move by about |dm/ds| · chord · Δs (lost4.0: 2.4e-5 px
  across ±1e-6).
- Newly valid views add a corner with sin α ≈ 1–2.4e-3, so their `cornerRows` are 400–900×
  ill-conditioned. That matters for the regression solve, not for these checks.
- The 2 refine cases still fail with "refinement failed while trimming".
- The quick outline tests and long_tails pass unchanged.
- No start is matched by 0 or 2+ ends in the 7 cases.
- If any prediction fails, the fix is not kept and the result is reported.

### Checks (peer, no solves)

- The corner-close tool on the 9 cases and their ladders, with the fix.
- The quick outline tests (general, general_outline, relink, swallowtail) and long_tails, which calls
  `keptPieces` and `closeCorners` directly.
- Regression solves (the P64a path, or the stage-1 rerun) need the user's go.

### Pressure test of the fix (2026-12-29)

A fresh subagent got the fix's first version and the code, read only.

| Claim                                        | Verdict                 | Change                                                                    |
| -------------------------------------------- | ----------------------- | ------------------------------------------------------------------------- |
| Views that close today are bit-identical     | Only as a separate loop | The strict loop mutates starts; the fallback is now a second loop         |
| Only "without a matching start" views change | Survived, incomplete    | A fixed view may fail later (hidden points, blur); predicted and reported |
| The inside end is the right new end          | At risk                 | A new point duplicates the loop point; now the bisected point is dropped  |
| `between` at m = 0 reproduces the endpoint   | Survived (roughly)      | Endpoint kept                                                             |
| The outside end for m ≥ 1                    | Broke                   | Removed: it is a hidden point                                             |
| The 1e-6 3D test to the cover                | Survived as a filter    | The 1e-6 px gap test is the real guard; distances now logged              |
| A wrong corner could be accepted             | Survived                | The gap test is `matchCorners`' own test                                  |
| Continuous across the edge                   | At risk beyond it       | Step 0b measures m on the ladder; previous-segment re-cut as fallback     |
| The 1e-6 and 1e-4 rungs close                | At risk                 | Made conditional on step 0b                                               |
| "Not H6" in step 0's chain                   | At risk                 | "No cover" with depth +2e-13 at hi may mean a snapped cover; 0b reads lo  |
| The Jacobian is unaffected                   | Survived                | `cornerRows` doesn't read the cut; 0b logs the corner angle               |
| Order of the two re-cuts                     | Survived                | –                                                                         |
| The 2 refine cases unchanged                 | Survived                | They fail before `closeCorners`                                           |
| No other callers                             | Survived                | long_tails added to the checks                                            |

### Pressure test of the previous-segment fix (2026-12-29)

A fresh subagent got the plan and the code, read only.

| Claim                                          | Verdict             | Change                                                                   |
| ---------------------------------------------- | ------------------- | ------------------------------------------------------------------------ |
| X is found in the run by reference             | Survived            | Searched from the near end, by index                                     |
| The run's end when bisection never moved       | Survived            | Built by slicing, not by popping twice                                   |
| A is a loop point on the previous segment      | At risk             | A may be a bisected point, lens point or crossing; NaN and < 1e-7 guards |
| One segment is enough                          | At risk             | Lens splits can make the segments ~1e-3; now walks, bounded by the chord |
| `between(A, X, m′)` lands on the cover         | Survived            | Same landing test                                                        |
| Dropping X is sound                            | Survived            | The gate is m and the gap test, not X's depth (unreliable here)          |
| X may be a tail's crossing                     | At risk (low)       | `Cut.tail` flag; such ends skipped                                       |
| Views that close today are bit-identical       | Survived            | –                                                                        |
| Order within the second loop                   | At risk (low)       | Same order as the strict loop; a refusal leaves the piece as it was      |
| "else" tries the start only if the end's m ≤ 0 | At risk             | The start is tried whenever the end fails                                |
| The corner is continuous at the edge           | Survived            | –                                                                        |
| Corners within 1e-9 px across the edge         | Ambiguous           | Stated for the stored pair; the ladder's move predicted separately       |
| 11 rungs close, 8 stay invalid                 | "Broke" (recounted) | The test counted 20 rungs; lost0.3 has no +1e-2 rung, so 19 = 11 + 8     |
| The 2 refine cases unchanged                   | Survived            | –                                                                        |
| The Jacobian is unaffected                     | At risk (solve)     | Ill-conditioned rows on newly valid views noted in the predictions       |
| No NaN or zero-length arcs                     | Survived (mostly)   | A 2-point run of no length is refused                                    |
| No hidden resampled points after               | Survived            | –                                                                        |
| A wrong corner could be accepted               | At risk (low)       | Bounded by the chord; orphan starts counted in the trace                 |

### Fix check results (peer, 8028c1d, 2026-12-30)

- **Run:** typecheck and lint clean. Corner-close with CC_FIX=1: 13.5 min, peak 0.56 GB. Both stores
  unchanged (same sha256 as step 0). Log on the peer: `out/width-field/corner-close-fix/log.txt`.
- **All 7 corner cases are fixed:** each invalid side is now valid with 1 arc and 1 corner, closed by the
  second pass on the first segment behind X (0 behind it) with gaps 1e-13 to 8e-13 px. lost0.3 closes
  by the start's re-cut, the other 6 by the end's, as on their valid sides. Prediction held.
- **The segments are lens-split**, as the pressure test warned: 4e-4 to 7e-4 px long in 6 cases (lost4.0:
  0.58). m′ is about 1 − 1e-8 for an end (3.7e-9 for lost0.3's start) at the edge.
- **Continuity across the stored edges:** the two sides' corners differ by 1e-11 to 5e-11 px (predicted
  < 1e-9). Held.
- **On the ladders the corner moves linearly and smoothly through the edge** (lost4.0: 1.64e-6 px per
  1e-6 of s on both sides). The predicted move, |dm/ds| · chord · Δs ≈ 2.4e-5 across ±1e-6, was 7×
  too big: m measures the cover along a 3D chord, not the corner on screen. The prediction was wrong; the
  behaviour is what was wanted.
- **Ladders:** the 11 one-arc rungs past the edges all close; the 8 two-arc rungs stay invalid, with no
  cover at either end and one start matched by 0 ends. Held.
- **Orphan starts:** none on any before or after side; only on the 8 two-arc rungs. Held.
- **The 2 refine cases** still fail with "refinement failed while trimming" and get no second pass. Held.
- **Valid sides:** their outline lines (arcs, corners, gaps) match step 0b to every logged digit. TV was
  not computed; bit-identity rests on the second pass skipping matched ends.
- **Quick tests (8028c1d):** typecheck, lint, swallowtail, relink, long_tails and width_field_general
  pass. The T3 cost test fails its warm limit (2.45 s against 2.1): an A/B on the peer, on battery,
  gives 2.51 s at 6216225 and 2.54 s at 8028c1d (±0.05 s), so the fix doesn't cause it. It passed at
  2.06 s on mains before. To be rerun on mains for the record.
- **Decision:** the fix is kept. Regression solves need the user's go.

## Regression solve: P64a on T3 with the fix (peer, approved by the user 2026-12-30)

- **Run:** `WF_STUDY=views VIEWS_SCENE=T3 VIEWS_RUNS=P64a WF_OUT=out/width-field/views-t3-cc` at
  3f4e530, a fresh store, one process. A 5-minute trial first; the study logs per line and checkpoints.
  About 7.5 h (the 14a497e rerun took 449 min, peak 2.18 GB). On mains: it won't finish on battery.
- **Compared with** the P64a rerun at 14a497e (`views-t3-fix3`): one run each, a description, not an
  effect size.
- **Predictions (before the run):**
  - The solve is deterministic and the fix only changes views that failed before, so the path is the
    same as views-t3-fix3 up to the first trial the fix makes valid. b2 (whose only lost trial, 3.2 v58,
    is a refine case) is bit-identical: 11 steps, E 7.959 → 5.310.
  - The first divergence is at b3's iteration 4 (lost4.0, now valid). From there the path is new and
    is described, not predicted.
  - On the identical stretch, the lost trials are those of views-t3-fix3 that the fix doesn't touch.
  - Lost trials in the whole run: fewer than 9, none of them "arc ends without a matching start" at
    view 2's corner (a new one there means the fix missed a case).
  - The stall after b2 is not expected to go away: the 14a497e rerun found its accepted trials have gain
    ≈ 1 on tiny predicted drops, which isn't an outline failure. Reported either way.
  - Mean E on T is reported against 5.660; no direction is predicted.
- **Afterwards:** the lost-census on the new store (no solves), if any trials are lost.

### Regression solve results (peer, 6c8ed0f, 2026-12-30)

- **Cost:** three invocations after the trial. The first two were stopped by the low-memory watchdog
  (other sessions' test runs on the laptop, not this run; worker peak at most 2.19 GB). Each resume
  redid only b3's setup, about 11 min. The full run took about 540 min in all, and the final invocation
  399.6 min (peak 2.16 GB, free-memory floor 4.80 GB, on mains).
- **Legs:**

  | leg | steps | E                      | topology changes | lost trials                                                                  | views-t3-fix3                          |
  | --- | ----- | ---------------------- | ---------------- | ---------------------------------------------------------------------------- | -------------------------------------- |
  | b2  | 11    | 7.959 → 5.310 (−33.3%) | 110              | 1 (3.2 v58, refine)                                                          | identical                              |
  | b3  | 8     | 5.310 → 5.297 (−0.26%) | 2                | 0                                                                            | 9 steps to 5.2969; 4 lost, all v2      |
  | r1  | 8     | 5.297 → 5.275 (−0.40%) | 4                | 2: 0.0 v31 refine; 5.3 v2 "1 arc ends" (μ 11)                                | 3 steps, −0.00%; 4 lost, all v2 corner |
  | r2  | 12    | 5.275 → 4.924 (−6.67%) | 37               | 14: 12 at v62, 2 at v32, 1 at v61, 1 v38 refine (some trials lose two views) | no r2 leg                              |

- **Choice:** on V, b2 5.891, b3 5.496, r1 5.487, r2 5.551; r1 is chosen. Mean E on T is 5.651
  (views-t3-fix3: 5.660). The choice is made on V. r2 is lowest on its solve views (4.924) but worse
  on V (5.551), yet better on T: 5.362 against r1's 5.651 (5.1% lower). Both T figures score the
  same 128 test views (`chosen T` and `last T` in `width_field_views_study.test.ts`, checked at
  6c8ed0f). So here the V choice picked the leg that is worse on T.
- **Predictions:**
  - b2 bit-identical: **held.** All 35 b2 lines match once timestamps and timings are removed.
  - First divergence at b3 iteration 4: **held.** Trials 0.0–3.0 match to the last digit; 4.0 (v2) is
    now accepted, E 5.30189931 → 5.29876285.
  - Fewer than 9 lost trials: **held on the legs both runs share** (3 against 9), **broke for the whole
    run** (17), because the fix's run reached a fourth leg, r2, which views-t3-fix3 never ran.
  - None at view 2's corner: **broke.** r1 trial 5.3 (μ 11) lost view 2 to "1 arc ends without a
    matching start". View 2's corner losses fell from 8 to 1.
  - The stall persists: **mostly held.** b3 and r1 together gain 0.66%; r2 then gains 6.7% on its solve
    views but not on V.
- **Lost-census on views-t3-cc (peer, 6c8ed0f, 125.6 min, peak 0.58 GB; all stores unchanged):** 17
  lost trials, 19 view cases (r2 6.0 and 9.1 each lose two views). Sorted by the before → after arc and
  corner counts; the census has no cover or m trace.
  - **A, a lost corner** (arcs unchanged, one corner fewer, the step-0 view-2 shape): 9 cases, 8 at
    v62 (r2 6.1, 9.0–9.3, 10.0, 11.0, 11.1, all from iteration 6 on) and 1 at v61 (r2 6.0). In five,
    the corner lost is the one the valid side marks as outward.
  - **B, an arc split** (one arc more, corners unchanged, an end unmatched; the shape of step 0's
    two-arc ladder rungs): 7 cases. They are r1 5.3 at v2 (1 arc → 2), r2 2.0 and 2.1 at v32 (no
    corners at all), and r2 2.3, 3.0, 3.1 and 6.0 at v62 (iterations 2–6).
  - **C, refinement failed while trimming:** 3 cases (b2 3.2 v58, as before; r1 0.0 v31; r2 9.1 v38).
  - So view 2's one remaining loss is not a corner the second pass failed to close: it is the arc
    split, which the fix was never meant to cover. Class A is the fixed failure's shape on other views;
    whether those are nearly tangent corners where the second pass found no segment needs the trace.
- **Corner-close trace on lost-census-cc (peer, 6c8ed0f, CC_FIX=1, 9.1 min, peak 0.55 GB):** all 19
  cases reproduce; all stores unchanged (lost-census-cc: 96 files, sha256 7b7dbf78…4b47).
  - **Class A: all 9 are nearly tangent corners** (|α| ≤ 3.1e-3 on the valid side). On both sides one
    end of the pair has lost its cover (depth at lo −1), the first-pass re-cut is refused (m < 0), and
    on the valid side the second pass closes it. They fail on the invalid side in three ways:
    - **A1, the run has no length** (r2 9.0, 10.0, 11.0, 11.1 at v62; α ≈ 4.1e-6). The second pass
      finds the same segment and m′ on both sides, but on the invalid side the run left is a 2-point
      run with no length, which the guard refuses. The arc piece between this corner and its neighbour
      shrinks to nothing: a piece vanishing, not a closure failing.
    - **A2, the cover is lost on the other end** (r2 9.1, 9.2, 9.3 at v62, α ≈ −3.1e-3; r2 6.0 at v61,
      α 6.2e-7). The end that had a cover on the valid side overruns on the invalid side (lo −1,
      hi ≈ 1e-13), so both re-cuts and both second-pass legs find no cover. This is step 0b's lost
      cover.
    - **A3, the walk-back ran past its bound** (r2 6.1 at v62, α −2.9e-3). On the valid side it
      closed on the segment 0.115 behind X (0.6 total); on the invalid side it walked 0.600 against a
      chord of 0.292 and stopped. The chord bound is too tight.
    - The "outward" flag on 5 of them marks the α ~ 1e-6 corner that is lost; it is not a separate cause.
  - **Class B: all 7 split a kept run at one loop point**, with both new ends overrunning (lo −1, no
    cover), "no cover on this surface" from both second-pass legs, and an orphan start. The valid side
    has no bisection there. Gaps run from 5.7e-4 to 0.22 px.
    - Three spots: v62 at (34.55, −47.7), where the class A corners are lost later in r2; v62 at
      (24.8, −49.1) and v32 at (82.44, −16.77), far from any corner (v32 has none). v2's split is
      0.27 px from its one corner, which still closes.
    - So this is not a corner closure: a kept loop point dips out and neither half-end finds a cover.
  - **Class C:** `between` fails in refinement (v58 at iteration 6, as before; v31 at 1; v38 at 0).
- **What the trace says:** the lost cover (depth returning −margin when no other maximum is found)
  is behind A2 and every class B case, as well as the overrun the fix works around. A1 is a vanishing
  piece and A3 a bound. The lost cover is the next study's target, if the user chooses it.
- **Figure:** `fig/T3-p8-views-P64a-history.png` (and .svg) in the store.

## After step 0

- The fix's section, step 0b, the predictions and the fix's pressure test are above.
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
