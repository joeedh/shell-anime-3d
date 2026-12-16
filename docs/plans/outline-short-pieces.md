# Plan: visible pieces shorter than the loop spacing

## The problem

- **What happens:** the outline builder misses a visible piece of a generator loop when the piece holds no loop vertex. The view is then invalid ("1 arc ends without a matching start"), and the solve refuses any step that makes it so.
- **Why it matters:** on T4 at b = 3 every LM trial from μ 1e-3 to 2.7e5 lost view 3, 9 or 10 this way. The solve took 1e-10 steps and stopped on `converged-E` 26% above where Q60 got by escaping (`docs/plans/width-field-coupling.md`, Results). B30b's first trials lose views 14, 5 and 9 the same way. Every `converged-E` result at b = 3 is suspect until this is fixed.

## The evidence (T4 view 9, `WF_STUDY=coupling-edge`, 59878f6 → 84947f2)

- Along B60 → Π₆₀(B30), view 9 turns invalid at s ≈ 3.378e-4: a width change of about 1e-6 px.
- **Before the edge:**
  - Loop 0 (surface 0, σ = +1) is cut at (59.874, 34.699) and (59.741, 35.039). Its vertex 815 between the cuts is covered (other depth +1.0e-4).
  - Loop 1 (surface 0, σ = +1, a different stretch of the surface) gives the 0.365 px arc 2 between those cuts. The corners turn −0.090° and −0.086°.
  - Loop 1's vertices near the piece: 11 at other depth +2.1e-4 (hidden), **12 at +1.000e-7 = KEEP_TOL**, 13 at +5.9e-4 (hidden). The piece's visible stretch lies between vertices 11 and 12; vertex 12 sits at the threshold.
- **After the edge:** vertex 12's depth is past KEEP_TOL, so no vertex of loop 1 is kept there. `keptPieces` builds pieces only from runs of kept vertices, so arc 2 is gone. Loop 0's cuts don't move (vertex 815 is still covered). Arc 0's end is 0.365 px from arc 1's start.
- **So:** the stretch is still visible, since loop 0 is still covered there. Only the vertex sample missed it.

## The fix: refine the loops where a lens can hide

A **lens** is a stretch where two curves cross twice. It is visible on one loop and hidden on the other, and both of its ends are corners. The trimming samples visibility only at loop vertices. So a lens shorter than the vertex spacing is found only if one of the two loops happens to have a vertex inside it.

- **The bound:** a loop point's other depth, d(q) = max over the other discs of (w − |P − q|), is 1-Lipschitz in the view position q. A lens inside the edge (i, i+1) needs d to change sign twice, so it can exist only if |d_i| + |d_{i+1}| ≤ ℓ_i, the edge's screen arc length. Both ends must be on the same side (both hidden, or both kept).
- **Refinement, in `keptPieces` after the depth test and before `findTails`:**
  - every edge whose ends are on the same side and meet the bound gets a midpoint (`between` at λ = ½);
  - its depth is evaluated, and both halves are tested the same way;
  - this recurses until a half fails the bound or is shorter than ℓ_min = 1e-3 px;
  - the inserted points join the polyline with their kept flags. A sign change then makes corners by the existing bisection, and covers as today.
- **Hidden vertices' depths are lower bounds:** `otherDepth` stops early above KEEP_TOL. A lower bound only makes the test refine more, so the bound stays safe.
- **What it handles:**
  - the primary case: the lens is on a loop with no vertex in it (view 9 after the edge);
  - the dual case: the hidden lens on the other loop has no vertex in it;
  - both-free: neither loop has a vertex in the lens.

  The lens is found down to ℓ_min, and below that it is too small to matter.

- **Loops with no kept–kept pair:** they keep their storage orientation, a coin flip that can run a piece backward and leave both its ends unmatched. Orient them by the sign of the generator speed v at their kept points (`swallowtail.ts`). This is a separate, small change in the same commit.
- **The KEEP_TOL pin:** a vertex with 0 < other ≤ KEEP_TOL counts as kept, but `corner` bisects for other ≤ 0, so it returns the vertex itself. The corner is then off by KEEP_TOL / sin α (6.7e-5 px at view 9's 0.086°). Leave it, and set the tests' tolerance to that bound.

## Continuity

- **Corners stay at the true zero crossings of d.** As a lens shrinks, its two corners converge and the piece's length goes to 0. The corner pair's turning goes to 0 with it, so E is continuous down to ℓ_min.
- **Below ℓ_min a lens is dropped.** Its E contribution then is at most the corner pair's turning, of order ℓ_min times the curvature difference: far below anything the solve resolves.

## Cost

- Only edges that meet the bound are refined, and at each level only the halves that still meet it. Edges far from a tangency fail the bound at the first level.
- Near a crossing at angle α, d grows like x·sin α. An edge refines for about log₂(1/sin α) levels.
- Near a tangency (α → 0) the edges refine down to ℓ_min, about 10 levels from a 0.5 px spacing, with one depth query per new point.
- Today's corner bisection costs up to 48 queries per corner, so this is small. Measure it per view on T3 and T4: time and the number of points added.

## Tests

- **Unit test at view 9's edge:** B60 + s·(Π₆₀(B30) − B60) at s on both sides of 3.378e-4. The 456 coefficients of each field go in `tests/fixtures/`.
  - Both sides are valid, with 4 arcs and 4 corners.
  - Arc 2's length differs by less than 1e-4 relative (the KEEP_TOL pin), and E by less than 1e-5 relative.
- **Sweep:** s ∈ [0, 1] in 200 steps on view 9, with `denseCheck` both off and on.
  - Every view is valid.
  - E(s) has no jump between neighbours over 1e-4 relative.
  - The arc count, and which loop holds a vertex in each lens, are logged per s.
- **Views that are valid today:** the 16 solve views of T3 and T4 at B60.
  - Report E, arc and corner counts before and after the fix. Changes are expected only where a lens was ignored before, and each one is listed with the lens's length.
  - Report the time per view.
- **The LM trial log again** (T4 R60-1, 15 min): no trial is lost to "arc ends without a matching start", or each one left is diagnosed with `coupling-edge` and classified.

## Claims the plan depends on

1. d is 1-Lipschitz in q, so the bound never skips a lens longer than ℓ_min. `maxima`'s candidate pruning can make d a lower estimate, which only refines more.
2. The view-9 loss, and the views 3, 5, 10 and 14 losses, are lenses or orientation flips, not some other cause of unmatched ends.
3. The refinement leaves valid views' corners where they are, apart from lenses that were ignored.
4. The cost is a small share of a view build.

## Pressure test (2026-12-15)

A fresh subagent got the first version (pieces rebuilt from cut covers) and the code. It ran no experiments.

| Claim (first version)                           | Verdict       | Evidence                                                                                                                                                                             |
| ----------------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A missing piece's ends carry covers on its loop | At risk       | `maxima` drops candidates within 3 spacings of a refined maximum on the same surface; T4 is one surface                                                                              |
| The cover lies on the generator curve           | Survived      | A converged maximum of f is a generator point; `refineMax` can stop unconverged, so a re-projection check is needed                                                                  |
| "The loop of (s, σ)"                            | Broke         | Loops 0 and 1 of view 9 are both (0, +1); `Cut.cover` stores no σ                                                                                                                    |
| Walk in the loop's kept orientation             | Broke         | A loop with no kept–kept pair keeps its storage order; the walk can go the long way round                                                                                            |
| Loop 0's cuts don't move across the edge        | Broke at 1e-5 | Before the edge the corner is pinned at vertex 12 (depth 1e-7 > 0); 6.7e-5 px off the crossing                                                                                       |
| The 1e-6 q match validates the piece            | Broke         | The cover's arc point equals the end's q by construction; the check is empty                                                                                                         |
| The dual case is rarer                          | Broke         | The visible and hidden lenses have the same length; either loop is as likely to have no vertex in it                                                                                 |
| The piece and the cuts vanish together          | Broke         | When loop 0's last vertex leaves the lens (at finite length), neither loop has a vertex in it; the warm build accepts that, E drops the corner pair, and the 5-step check rolls back |
| Valid views untouched                           | Survived      | Gated on unmatched ends                                                                                                                                                              |

Failure scenarios it built: the wall moving to the both-free state; a wrong-way walk accepted with a long hidden middle; a duplicate arc doubling a view's TV (`matchCorners` is not one-to-one); a cover on an untraced loop.

## How the plan changed

- Cover-driven pieces are replaced by refinement under the Lipschitz bound, as the pressure test recommended. It handles the primary, dual and both-free states with one rule, and it leaves the rest of the trimming untouched.
- Added: orientation from v for loops with no kept–kept pair.
- The KEEP_TOL pin is left in place, with the test tolerance set to its bound.
- The other lost views (3, 5, 10, 14) are diagnosed with the LM trial log after the fix, not assumed.

## Results

### Outline tests, 82d57a6 → 5cb10e5 (peer, shared load)

- Every printed number matched (arc and corner counts, grid crossings, misses, the equivalence and plate lines) apart from round-off at 1e-14 to 1e-6 relative.
- **Claim 4 broke.** Warm T3 cost per view went 2.54 → 13.72 s; outline-heavy tests ran 1.5–10.6× longer (the 64-view smoothness test 224 → 2382 s).
  - Cause: a hidden point's depth from `otherDepth` was the *first* vertex above KEEP_TOL, so its lower bound was often near 0. The bound passed on nearly every hidden–hidden edge, and each one paid a full depth query.
  - Measured on 4 T3 views (local): 760–940 full queries per view, about 5 s of a 6.5 s view; only 19–60 edges were split.
- **Fix:** `DiscUnion.maxima` returns the *highest* vertex above `stopAbove`, the tightest lower bound it already has. Full queries fell to 0–3 per view and `refineLenses` to under 10 ms; splits and inserted points are unchanged, and so are the outlines (every split is still decided on full depths). A T3 view takes 1.3–1.5 s (local, unloaded).

### View 9's edge (peer, `WF_STUDY=coupling-edge`, VIEWS=9)

- **15d8f1a:** s = 0 and s = 1 are both valid; the bisection finds no edge.
- **Sweep at 82d57a6 (before the fix), 200 steps:** only s = 0 is valid (E 2.14355, 4 arcs, 4 corners). From s = 0.005 to 1 every step has 3 arcs, 2 corners and "1 arc ends without a matching start", with the dense check off and on. So the wall sits between s = 0 and 0.005, as the bisection found (3.378e-4).
- **Sweep at 15d8f1a (after the fix):** all 201 steps valid, with 4 arcs and 4 corners, dense check off and on. E rises monotonically and almost linearly from 2.14355 to 2.14607; the largest jump between neighbours is 0.0006% (the plan asked for under 0.01%).
  - At 15d8f1a's speed (73 s per step) the sweep overran the test's 2 h timeout. Vitest flagged it but let the body finish. At a704261's speed it fits.

### The LM trial log again (peer, fe53356, T4 R60-1 from B60, 15 min)

- **Step 1 now goes through:** trials at μ 1e-3, 2e-3 and 8e-3 lose view 3 ("1 arc ends without a matching start"); μ 6.4e-2 is accepted, E 1.35172 → 1.27573 (−5.6%), gain 0.866. Before the fix every trial up to μ 2.7e5 lost a view and LM never moved.
- **View 9 is no longer lost** at any trial.
- **Step 2:** μ 3.9e-2 to 40 all lose view 10 (2 unmatched ends); μ 1.3e3 is higher; μ 8.2e4 is accepted with a negligible drop (2e-6).
- **Left to diagnose:** views 3 and 10. The trial log now keeps each lost trial's start and trial coefficients (e390ff5), and the edge test bisects along one with `LOST=<key>`.

### Views 10 and 3 along their lost trials (peer, 3758835, `LOST=`)

- **View 10 (lost1.0, edge at s ≈ 0.3155): an orientation flip.**
  - Loop 1's 0.334 px arc 2 keeps its 5 points and its length, but reverses direction across the edge, leaving 2 unmatched ends. Every loop vertex is unchanged.
  - Arc 2 ends at loop 1 vertex 29, whose other depth is 1.000e-7 = KEEP_TOL, so it is kept on one side and hidden on the other.
  - Before, 28–29 was loop 1's only kept–kept segment and decided its orientation. After, there was none, and the fallback vote over all 133 segments (most of loop 1 is hidden) went the other way.
  - **Fix (claim 2 survives: this is the plan's orientation case):** orient after `refineLenses`, by the sum of (b − a)·τ over segments with *at least one* kept end. A vertex crossing KEEP_TOL now moves the sum by one segment's share. Here segments 27–28 and 28–29 agree with the old 28–29 vote.
- **View 3 (lost0.0, edge at s ≈ 0.7897): a swallowtail found where it was missed before.**
  - Before: 4 arcs, 1 tail found, 1 missed. After: 2 tails found, 0 missed. Arcs 0 (22.6 px) and 1 (11.8 px) both collapse to zero-length arcs at (21.061, −66.255), their shared corner, and arc 3's end is left unmatched.
  - That corner joins two stretches of loop 0 whose generator points are about 29 units apart. The new tail's crossing lands on it. `crossing` searches up to min(4h + 1, n/4) loop points from the cusps, so for a large h it can reach another self-crossing of the loop, which its comment says it cannot.
  - Not yet known: where the cusps are, and whether the tail's interval is the stretch between arcs 1 and 0 or its complement. The edge test now logs every tail's cusps and crossing T, every miss's reason, and each arc end's loop vertex.
- **View 3, after the tail logging (47d3b81): a large backtrack taken for a swallowtail.**
  - Before the edge the cusp pair (1549, 1553 on the refined loop of 2702) is missed ("refinement failed") and the depth test decides alone: valid. After, the run of v < 0 is 1549 → 1682 (133 points, under the n/4 limit), and its crossing is found at T 1324.66 and 1936.10 (3.4h and 3.8h out, h = 66.5), the corner at (21.06, −66.25).
  - The arcs run in decreasing loop-vertex order (arc 0: 681 → 619, arc 1: 445 → 414), so the interval (T1, T2) holds arc 0, the backtrack and arc 1. Marking it hidden leaves only the two crossing points.
  - So the crossing is a real crossing of the branches outside the cusps, but `findTails`' premise, that the loop between the crossing and the cusps is hidden, fails. Here that stretch is the visible outline.
  - Distance from the cusps does not separate it: ear view 5's real tail has its crossing 2.8h out.
  - **Candidate fix:** reject a tail whose interior has clearly visible points (least other depth below −δ), and leave that stretch to the depth test, as before the edge. Its risk: a young tail is "hidden by far less than KEEP_TOL", so its interior depths sit near 0. δ needs the real tails' interior depths first. `TailInfo.interior` now records them, and the swallowtail test logs them.

### Outline tests at 47d3b81 (peer, shared with the 15d8f1a sweep)

- **Claim 3 holds so far:** no arc or corner count changed against 5cb10e5 (or 82d57a6). Grid crossings, misses, equivalence, plate, torus and ambient lines are identical; the rest differs at round-off (|D| on arcs 3.20e-14 → 2.31e-14; two spheres −0.0157% → −0.0154%).
- **Speed is back:** 1828 s in all (82d57a6 1803 s, 5cb10e5 7019 s); no test moved more than 1.5× from 82d57a6. T3 warm cost per view 2.52 s (82d57a6 2.54 s, 5cb10e5 13.72 s).
- The same two failures as 82d57a6, both under load: the T3 cost limit (2.52 against 2.1 s; 1.3–1.5 s unloaded here) and the area test's 60 s timeout (60.3 s).

### Real tails' interiors (peer, bc6ef75)

- **View 3's false tail:** 612 points inside, 323 kept, least depth −0.579. The real tail on the same loop: 51 inside, 0 kept, least depth 7.6e-2.
- **The swallowtail test's tails** (3 births at w₀ ± 1e-1 … 1e-8; all passed):
  - Least depth ≥ 2.4e-11 everywhere, except T3 fingers view 1 at w₀ + 1e-1: 20 inside, 1 kept, least depth −1.00.
  - −1 is `DiscUnion.depth`'s value when no other maximum is found (−margin, margin 1 px), not a depth. Inside a young tail the covering branch can be merged into the own maximum (`maxima` merges maxima within 3 mesh spacings), leaving no cover.
  - Kept points inside a real tail: 0, or 1 (3/1, 1/1, 1/1 at T3 view 1, w₀ + 1e-2 … 1e-4). So neither a kept count nor a kept fraction separates them from view 3's 323 of 612.

## Addendum: reject a tail whose inside is visible

- **Rule:** after the crossing filter, `keptPieces` drops a tail if some loop point strictly inside (T1, T2) has a real other depth below −δ, with δ = 1e-3 px. "Real" means a maximum other than the own one was found (depth > −margin). The dropped tail goes to the misses, with reason "inside visible" and its least depth.
- **Why it is sound:** a swallowtail's tail is inside the union, so a real disc can't miss one of its points by δ. The tail mechanism exists for depths the test can't resolve, those near 0 or with no cover found. A point that a found disc misses by 0.58 px is one the depth test resolves.
- **What happens instead:** the depth test decides that stretch, as it did before view 3's edge (valid, with the cusp pair missed).
- **Continuity:** the rule switches only where the least real depth crosses −δ. In the data, real tails are ≥ 0 (round-off is 1e-14) and the false one is −0.58.
- **Tests:**
  - View 3's LOST run: valid at s = 0 and 1, or a new edge that gets diagnosed.
  - The swallowtail test: unchanged rows and corner counts.
  - The four outline files: no count changes.
  - The trial log from B60: no lost views, or new ones diagnosed.

### Pressure test of the addendum (2026-12-16): broke, not implemented

A fresh subagent got the plan and the code. It ran two scratch scripts: a probe of real tails' interior depths, and a copy of `arcs.ts` with the rule behind a flag.

| Claim | Verdict | Evidence |
| --- | --- | --- |
| −margin means no other maximum was found | Survived | `other` starts at −margin and only rises; T3 view 1 at w₀ + 0.1, loop point 857, is exactly −1. Compare with `union.margin`, not a literal. |
| A depth above −margin means the tail's cover was found | Broke | If the cover is lost, `other` is the best of whatever else was found. With a sphere 0.5 px away, a covered tail point reads −0.500. |
| "Inside the union, so a found disc can't miss by δ" | Broke | Inside means *some* disc covers it; that disc may not be among the found maxima. |
| Covers are lost only in young tails | Broke | The 3-spacing basin merge and the snap to own are a race on vertex order: in the w₀ + 0.1 tail, point 857 lost its cover and point 858 lost own. |
| Real interiors are ≥ 0 | Survived in natural data | 14 real tails: least real depth 1.5e-6 to 0.28. |
| The rule switches only where the least depth crosses −δ | Broke | It also switches at cover-race flips (discrete) and when a far branch enters the 1 px margin (sentinel → about −1). |
| After a rejection the depth test gives a valid view | Broke for real tails | A rejected real tail's corner bisection runs on a depth that jumps at the race flip; its arc end stops 5e-3 px past the crossing, unmatched. |
| δ = 1e-3 | At risk | A visible point registers only beyond δ/sin α from its corner. At view 9's 0.086° that is 0.67 px, more than its 0.365 px lens. |
| View 3's tail is one backtrack between one cusp pair | At risk | A 1e-12 step in s cannot flip v's sign at about 129 loop points. More likely a second run of v < 0 already existed and merged with it, through a bump of v above 0 between loop points. `findTails` looks for dips below 0 between positive points, never for bumps above 0 between negative ones. |

- **Counterexample, run:** T3 fingers view 1 at w₀ + 0.1, plus a sphere whose disc passes 0.5, 0.05 or 0.002 px outside the new tail's crossing. Without the rule: valid, 5 corners including −14.662°. With it: the tail is rejected and the view is invalid (an end 5e-3 px from the crossing). A gap of 0.0005 px is invalid either way; that case is not yet diagnosed.
- **Plan change:** the visibility rule is dropped. First test the last row at the source: `findTails` can now trace its pair decisions (`traceTails`), with v sampled 8 times per segment across each pair, and the edge test logs the trace. If a bump is there, `findTails` will split runs at bumps, mirroring the dip search. Otherwise, any visibility rule must re-query covers immune to the race, as the subagent recommended.
- **To add as a unit test:** the counterexample at gaps 0.5 and 0.002 px, which must stay valid with the −14.662° corner.

### View 3 at the source: one bad loop segment (peer, 1a3f5b0 and 01d8e04 traces)

- **No bump of v > 0.** The run 1549..1682 forms because v at refined vertex 1553 alone flips, +1.0 → −1.0 across the edge. The runs 1549..1552 and 1554..1682 already existed before the edge, and every sample inside segment 1553 → 1554 fails on both sides. So the pressure test's last row is answered: it is not two merged swallowtails.
- **Segment 1553 → 1554 is not a chord of the generator:** 2.189 long in 3D, 0.006 px on screen; its neighbours are about 1:1 (0.554 and 0.024). The generator tangent is nearly perpendicular to it at both ends (|t·u| 5e-5 to 4e-4 at 1553, 7e-3 at 1554).
  - v's sign at a loop vertex comes from orienting t by the chord to the next vertex (`swallowtail.ts:69`). Here that is a near-tie, and a 4e-4 move of point 1553 flips it.
  - The planes across the chord meet the generator tangentially, so `between` fails inside it. This is also the "refinement failed" miss before the edge.
  - Oriented against 1552 → 1553 instead, v at 1553 is −1.018 on *both* sides, so the run would be 1549..1682 before the edge too. Re-orienting alone is not the fix; the gap is.
- **Hypothesis:** the loop jumps between two generator branches stacked along the view ray. `traceGenerator` accepts a mesh-edge crossing refined by minimal-norm Newton if it moved no further than the edge length (`contour.ts:347`), which can let it land on a nearby branch. To test it, the edge test now lists every traced loop segment with |t·u| < 0.3 at an end (8e3efeb). If 1553 → 1554 shows up in the traced loop, tracing caused it, and the list shows how common such jumps are.
- **Result: the traced loops are clean** (0 of 1761 and 0 of 1687 segments with |t·u| < 0.3, before and after). So segment 1553 → 1554 exists only in the refined loop: `refineLenses` made it (941 points inserted into this loop).
  - Its midpoint comes from `between`: Newton onto the generator, held on the plane across the chord. That plane also meets a branch 2.19 behind along the view ray, and `refineGenerator` allows steps of up to 4 units, so the midpoint can converge there. Later splits next to that point stay on the wrong branch.
  - **Fix:** `refineLenses` refuses a midpoint more than half the chord from the chord's midpoint, and leaves that edge unsplit. On the right branch the offset is the sagitta, far smaller. A refusal is logged to the tail trace.
  - Not yet changed: `between`'s other callers (corner bisection, `findTails` sampling) can make the same jump. A refusal there would fail the view, so they wait for evidence.
- **At 5c6b161 view 3 still fails, at s ≈ 0.789727.** Two midpoints are refused (3.47 off a chord of 2.90; 4.46 off 2.87), but the loop now zigzags at refined vertex 1545: 30.47 → 32.11 → 30.43, with 2.9 out and back and 1544 and 1546 only 0.05 apart. The same false tail forms (cusps 1545 → 1674, 604 inside, 323 kept). Loop health missed it because these chords have |t·u| 0.42–0.80.
  - 1545 is not a lens insertion (both of its chords were refused as splits), so it is most likely a traced vertex on the other branch. `traceGenerator` accepts a Newton-refined crossing that moved up to the edge length. Marching-tets edges reach about 2√3 × the spacing of 2, so a 2.9 jump passes.
  - **Fix:** accept Newton's point only within a quarter of the edge, else use `edgeCrossing` (root along the edge). The mesh resolves curvature (spacing ≤ half the least radius), so a true crossing is far closer than that.
  - Loop health now also flags chords that reverse the previous one (6b84b65), so a run at 6b84b65 shows the stray vertex, and one at the fix should show none.
- **6b84b65 confirms the stray traced vertex:** loop 0 vertex 572 at (32.112, −44.988, 23.982); the chord after it reverses (u·u_prev −1.000).
- **f75d71e does not fix view 3.** The edge moves to s ≈ 0.789188.
  - Before it, vertex 572 is now `edgeCrossing`'s root on its own edge, (31.305, −45.592, 24.321): a genuine generator crossing, still about 2.2 from its neighbours, which are 0.07 apart, and still reversing (|t·u| 0.08–0.33).
  - After it, the traced loop has no flagged segment, but the view fails with "refinement failed while resampling", with no arcs.
  - At s = 1 it is again "1 arc ends without a matching start".
- **Reading:** the mesh is linking two generator branches about 2 apart. The mesh resolves the surface's curvature (spacing ≤ half the least radius, at most 2), but the generator is the zero set of c_σ, which depends on w and the view. Near an event where two branches merge or separate, they come closer than any fixed spacing, and the vertex signs of c stitch them together. Next: look at the geometry locally (the lost trial's coefficients), then write a plan for tracing that resolves close branches.

### Local probe of view 3's lost step (lost0.0's coefficients, checksum verified)

- **Mesh:** T4 spacing 1.9226, least radius 3.8451.
- **The stray vertex belongs to another stretch of the same loop.** Walking along the generator from loop 0 vertex 572 by continuation passes within 0.002–0.03 of traced vertices 364 … 347 one way and 365 … 388 the other. So 572 belongs between 364 and 365, but the mesh linked it between 571 and 573. The two stretches are 2.2 apart in 3D and 0.4 px on screen, closer than the spacing, and they pass through the same triangles. This is the marching-triangles ambiguity.
- **A continuation check finds exactly the broken segments.** Walk from each traced vertex along the generator, up to 1.5 L + 0.3, and measure how close the walk comes to the next vertex.
  - At s = 0.789188096001: 2 of 3448 segments fail (571→572 and 572→573, missed by 2.2); every other segment is reached to under 1e-3.
  - At s = 0.789188096002 (572 back on its own stretch): 0 fail.
- **With clean loops the false tail is real.** From s = 0.789188096002 to s = 1, the run of v < 0 is genuinely long (1496..1675 and similar), the "tail" between its crossings holds 300–400 visible points, and the view is invalid at every s probed (0.79, 0.8, 0.9, 1). Before the edge, the stray vertex split that run, so the pair was missed and the depth test decided. That was valid by accident.

## Addendum 2: tails must turn inward

- **Fact used:** the outline is the boundary of a union of discs. Every corner of such a boundary is a point where two circles meet on it, and is reentrant: with the union on the left, it turns negative.
  - Every depth-test corner seen so far is negative (view 3: −7.5°, −2.77°, −36.8°, −2.5°).
  - So is every real tail's corner in the swallowtail test (−78.6° … −0.004°).
- **Rule:** `keptPieces` drops a tail whose corner, from branch 1 at x1 into branch 2 at x2, turns positive (wrap(θ₂ − θ₁) > 0). That corner cannot be on the union's boundary. The dropped pair goes to the misses with its angle, and the depth test decides that stretch.
- **View 3's false tail turns +2.77° (+2.05° to +2.77° along the lost step).** The real outline uses the same crossing the other way round, as a −2.77° corner from branch 2 into branch 1.
- **Local trial (uncommitted):** with the rule, view 3 is valid with 4 arcs and 4 corners at s = 0.789188, 0.789188096001, 0.789188096002, 0.7892, 0.8, 0.9 and 1. Across the old edge, E is 3.43246515701 on both sides, the same to 12 digits.
- **Continuity:** the rule switches only where a tail's corner angle crosses 0. There the corner vanishes and the tail's length goes to 0 (the √ law at a birth), so either reading gives the same outline.
- **Separately:** the continuation check above should become a repair in `traceGenerator`: drop or relink a vertex that the walk does not reach. It isn't needed for view 3's validity with the rule, but strays corrupt v and the loops. It gets its own plan.
- **Tests:**
  - The swallowtail test, unchanged.
  - The four outline files, unchanged counts.
  - View 3's LOST run: no edge.
  - The pressure-test counterexample (the sphere near the T3 tail): still valid.
  - The open-ended trial log from B60.
- **Regression at f75d71e (peer, machine otherwise idle):** the swallowtail file is byte-identical to bc6ef75. The four outline files show no changed arc, corner, miss, crossing, equivalence, plate, torus or ambient line against 47d3b81 (1669 s). The only failure is the T3 cost limit: warm 2.20 s per view against 2.1 (47d3b81 under load: 2.52 s; here, unloaded, 1.3–1.5 s). The limit is about the peer machine's own speed.

### Pressure test of addendum 2 (2026-12-16): the rule survives, the argument is corrected

A fresh subagent got the plan and the code. It ran probes through a guarded copy of the rule (off by default) and restored the tree afterwards.

| Claim | Verdict | Evidence |
| --- | --- | --- |
| The outline is a union-of-discs boundary, for any surface or σ | Survived | D(q) = max over every surface point; θ is the outward normal of the point's own disc |
| Every corner is reentrant, turning negative with the union on the left | Survived (analytic) | Locally the complement is the convex wedge {x·m₁ ≥ 0} ∩ {x·m₂ ≥ 0}. Corollary: at a crossing the boundary goes 1 → 2 iff sin(θ₂ − θ₁) < 0 |
| TailInfo's angle and the matched corner angle agree in sign | Survived | More than 120 tails agree to 6 digits; view 3 with the rule reads −2.76765 where TailInfo reads +2.76765 |
| A real tail's corner on the outline is never positive | Survived | 82-view survey: 49 tails on the outline, all −8.2° … −119°. Hidden pairs (mostly σ = −1) do turn positive, up to +136°, so the rule must stay behind the on-outline filter |
| Births | Survived | 48/48 valid, and the rule never fires: new corners open negative (−0.0045°, −0.0041°, −0.0014° at +1e-8) |
| Continuity: "switches only where the angle crosses 0, where the length goes to 0" | Broke (the argument) | A crossing reaches 0 only at a tangency with a neighbouring crossing, at finite length (view 3 merges between s = 1.45 and 1.5), or when the cusp pairing changes. Continuity there rests on the depth test, as for misses. In the data E stayed smooth (0.0823285 → 0.0823287 at a pairing switch) |
| After a drop, the depth test is valid | Survived in all data | View 3 valid for s ∈ [0, 2.5]. The exposure is the one today's misses already have: merged covers, and the KEEP_TOL pin at angles below 5.7° |
| A positive first crossing is the only kind of false tail | At risk (not sufficient) | View 3's branches cross 3 times within reach (+2.77°, −2.50°, −7.51°). Had the −2.50° crossing been picked, the rule would accept it and hide visible outline. Not observed |
| Loop orientation | At risk, low | A mis-oriented loop would turn every tail on it positive |

- **Scenarios:** the first pressure test's sphere counterexample gives identical output with the rule on and off (valid at gaps 0.5, 0.05 and 0.002 px; gap 0.0005 is invalid both ways, already there). Births and the survey are unchanged.
- **Implemented:**
  - The rule: a dropped pair is a miss, reason "corner turns outward (x°)".
  - `ViewOutline.outwardCorners` counts matched corners above +1e-9 rad. It is logged, not made invalid, so a check can't add walls for LM; the edge test prints it.
  - Locally, view 3 along lost0.0 is valid at s = 0.789188096001, 0.789188096002 and 1, with 0 outward corners, and E is the same to 12 digits across the old edge.
- **Follow-ups:**
  - **Sufficiency:** accept a crossing only if it is the first along both branches. The scan must go out to n/4, beyond `crossing`'s reach.
  - **Stray vertices:** repair `traceGenerator` loops with the continuation check (own plan).
  - **v's orientation at `swallowtail.ts:69`:** a single chord decides it. Fixing it would also expose view 3's long run below s = 0.789, where the order of the crossings is untested.
- **Peer, ac162b4:** view 3 along lost0.0 and view 10 along lost1.0 are both valid at s = 0 and s = 1 (no edge).
- **Regression at ac162b4 (peer, idle):** the swallowtail file is byte-identical to f75d71e. The four outline files print the same numbers as f75d71e apart from timings. The only failure is the T3 cost limit again (warm 2.23 s against 2.1; the peer machine's speed, as above).
- **Trial log from B60 at ac162b4 (peer, 5-minute trial):** no lost trials. The first trial, at μ 1e-3, is accepted: E 1.35172 → 1.24763 (gain 0.69). Step 2 at μ 9.5e-4 goes on to 1.20395 (gain 0.38), −10.9% in 2 steps. Before these fixes, every small-μ trial lost view 9, 3 or 10. Memory peaked at 2.26 GB. The open-ended run continues.
- **The open-ended run (peer, ac162b4): R60-1 converges** (converged-E after 16 steps, 38.4 min), E 1.35172 → 1.02876 (−23.9%), with no lost trial anywhere.
  - Nearly all of the gain comes in steps 1–6 at μ ≈ 1e-3 (1.352 → 1.030). After step 6, every small-μ trial rises (up to 1.27) despite positive predicted drops, so LM needs μ ≥ 1e2 there; steps 7–16 add −0.0016.
  - The data term rises 2.23 → 3.04 over steps 3–6 while TV falls.
  - Every QP was optimal with violation 0. Free RAM stayed at 4.2 GB or more.
  - A 5-minute budgeted run saves nothing until a grid check (every 5 steps), so the unbudgeted run redid steps 1–2.

## T3 view 14: an inward-turning false tail (T3-p8-B30.lost0.0, 67e93df)

- **Earlier run void:** at 247d921 the edge test evaluated this T3, h = 30 step on the T4 ear at h = 60. Fixed in 67e93df; the T4 diagnoses used the right scene and basis.
- **Edge:** s ≈ 0.726741827885. Before it: valid, 3 arcs, corners −23.359°, −4.264° and −3.555°. After it: "1 arc ends without a matching start".
- **What changes:** the cusp pair 1200.02/1402.10 goes from "no crossing" to a tail with crossing T 855.01/1806.55. It hides 951 points, 132 of them kept by the depth test (least depth −0.076 px), so arc 1 (4.40 px, visible) is lost.
- **Why it switches there: `crossing`'s reach is counted in loop points.**
  - h = 101.04, so the reach is 4h + 1 = 405.16 points. The crossing is 345.01 and 404.46 points out, inside by 0.7.
  - The refined loop has 2418 points before the edge and 2417 after. One point fewer on branch 2 would bring the crossing from just outside the reach to just inside it (inferred; the "before" offset was not logged).
  - So validity depends on a vertex count, not on the geometry.
- **The crossing itself is a real corner.** It is the −23.359° corner between arcs 0 and 2, present on both sides. Addendum 2's rule is right to accept it.
- **What is wrong is hiding everything between T1 and T2.** Arc 1 lies inside that stretch, and its two corners are with the far ends of arcs 0 and 2, outside (T1, T2). On screen the stretch is a closed loop that leaves the union's interior elsewhere.
- **So "first crossing along both branches" (addendum 2's follow-up) probably doesn't fix this case:** arc 1's corners are not crossings of the two branches near the cusps. Not checked.
- **Fix:** addendum 3 below.
- **Effect on the study:** none visible for T3's B30 and B30b. Both lost trials are at μ 1e-3 and 2e-3, and the next trials, at smaller steps, all rose.

## Addendum 3: a long tail forces only its cusp run hidden

- **Today:** for every accepted tail, `keptPieces` hides all loop points in (T1, T2), whatever the depth test says.
- **Rule:**
  - **Short tail** (every interior loop point within 2 basins of x1 in 3D; the basin is the 3 mesh spacings within which `maxima` merges): hide all of (T1, T2), as today.
  - **Long tail** (anything larger): hide only the run between the cusps, (c1, c2). The depth test decides (T1, c1) and (c2, T2).
  - The crossings still join the loop as exact corners, and addendum 2's corner-sign rule stays.
- **Why the cusp run is always hidden:** v < 0 there. At a cusp the point's own generator point stops being a local maximum of f(p) = w(p) − |P(p) − q| and becomes a saddle. So nearby discs reach past q, and q is inside the union.
- **Why the depth test can decide the rest of a long tail:** at a swallowtail, f has two maxima and a saddle between them. On (T1, c1) and (c2, T2) the point's own maximum is one and its cover is the other. In the normal form (f' = x³ − ax), the maxima are 2√a apart at the crossing and √3·√a at a cusp, so the cover stays at least 0.87 |x1 − x2| away. Beyond 2 basins it can't be merged into the point's own maximum.
- **Why the depth test must not decide short tails:** their covers are merged away (the first pressure test's counterexample).
- **Local probe (T4, lost0.0, uncommitted):**
  - View 3 at s = 0.789188096002, 0.9 and 1: with addendum 2's rule off and this one on, the view is valid, with the same 4 arcs and 4 corners and the same E to 12 digits as with addendum 2's rule. With neither, it is invalid.
  - No loop point inside a cusp run was kept: 0 of 770 over 8 tails. The false tails' 324, 411 and 360 kept points are all outside the cusps.
  - The extents were 23 to 62, against 2 basins = 11.5. |x1 − x2| was within 1.5% of the extent each time.
- **Expected for T3 view 14 (not run; its coefficients are on the test machine):** valid past the edge, if arc 1's points lie outside (1200, 1402).
- **Side effect:** a long tail gives the same kept points whether or not its crossing is found, except at the corner itself. So `crossing`'s reach (counted in loop points) stops mattering for validity.
- **Tests:** the swallowtail file and the four outline files unchanged; the first pressure test's sphere counterexample still valid; views 3, 10 and T3's view 14 valid along their lost steps; a fixture for a long tail with a visible interior piece.

### Pressure test of addendum 3 (2026-12-16): the rule survives with three changes

A fresh subagent got the plan and the code. It ran the rule on an in-memory copy of `arcs.ts`, against a ground-truth depth with no merging.

| Claim | Verdict | Evidence |
| --- | --- | --- |
| v < 0 means hidden (geometry) | Survived, now by algebra | v = ± w·det(Hess_S f)/\|adj(H_h) a\|, the sign constant on a loop, so v < 0 is a saddle of f at the own point. 0 kept saddles in 142,367 loop points |
| v < 0 means hidden (as computed) | Broke, rare | 8 kept points with v < 0 (T3 view 16, T4 view 11). v's sign comes from one chord (`swallowtail.ts:69`). Those views stay valid and unchanged |
| The cover stays 0.87 \|x1 − x2\| away | Broke | Real tails go down to 0.346 |
| A long tail's cover is never lost to merging | Survived, for another reason | `maxima` stops early at any vertex above KEEP_TOL, so merging matters only where the cover is shallow: next to the crossings, where it is about \|x1 − x2\| away |
| 2 basins = 11.5 | Broke | A basin is 3 mean mesh *edges*: 3.20 on T4 and 2.86 on T3, so 2 basins are 6.4 and 5.7. 11.5 is 3.6 basins on T4 |
| The extent separates short from long | Replaced | What matters is \|x1 − x2\|. Points were wrongly kept only up to 1.13 basins; none from 1.25 up (about 89 tails, 11 of them between 1.25 and 2) |
| No point just inside the crossing is kept | Broke | At a shallow corner (under 5.7°), a loop point 1e-6 px inside has a depth below KEEP_TOL; the arc overran and the view was lost (constructed, T3 view 20 at w = 60) |
| The crossing's reach stops mattering | Survived | With every long tail treated as missed, the T4 views are identical |

- **Views:** 36 of 36 around births, the 82-view survey, all 16 T4 views at lost0.0's trial point and a narrow notch: no validity or corner change. E was compared on T4 only, and was unchanged. The sphere counterexample is as before.
- **Implemented, changed from the addendum:**
  - **Long** means |x1 − x2| > 2 basins (`DiscUnion.basin`), not an extent over 11.5.
  - In a long tail, outside the cusps, a point is kept only at depth ≤ 0, not KEEP_TOL.
  - A tail's `mid` point joins the loop at (c1 + c2)/2, where it lies. It was placed at (t1 + t2)/2, which can fall outside the cusp run on a lopsided tail.
- **Tests** (`tests/width_field_long_tails.test.ts`): short tails at w₀ + 0.03, 0.1 and 0.2; the sphere at gaps 0.5 and 0.002; a loop point just inside a shallow crossing. Each fails when its part of the rule is removed.
- **Local check of the implementation:** T4 view 3 at four points of lost0.0, and views 5, 9, 10 and 12 at its trial point, are valid with unchanged E, with and without addendum 2's rule.
- **Not covered yet:** a fixture with visible outline inside a long tail. T3 view 14 is that case; its coefficients are on the test machine.
- **Peer, 1e26868:**
  - T3 view 14 is valid at s = 0 and s = 1 along both lost steps (T3-p8-B30.lost0.0 and lost0.1). T4 views 3 and 10 are still valid along theirs.
  - The new tests pass. The swallowtail file and the four outline files print the same numbers as at ac162b4, timings aside.
  - The only failure is the T3 cost limit (warm 2.23 s against 2.1, the same as at ac162b4).
- **Fixture added:** T3 view 14's lost step is `tests/assets/width_field/T3-view14-long-tail.json`, tested in `tests/width_field_long_tails.test.ts` on both sides of the old edge (3 corners, E equal to 1e-9) and at the trial point. It fails on the code before 1e26868.
