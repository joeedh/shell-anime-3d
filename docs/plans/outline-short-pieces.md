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

## The fix: pieces from covers

Each cut records `cover`: the other generator point whose disc reaches the corner (`keptPieces`'s `corner`, `Cut.cover`). That point is on the partner loop at the corner, so a cut whose partner piece is missing says where the missing piece starts.

- **After `closeCorners`**, pair the unmatched ends: an open piece's end (cut 1) with no piece start within 1e-6 px, and an open piece's start (cut 0) with no piece end within 1e-6 px.
- **For each unmatched end E**, with cover c_E on surface s and root σ:
  - find the loop L of (s, σ) and the edge of L nearest to c_E (the chord's 3D distance; the cover is on the generator curve, so it lies between two consecutive vertices);
  - walk L in its kept orientation from that edge until the edge nearest to an unmatched start S's cover c_S, with c_S on the same surface and loop; take the nearest such S along L;
  - the new piece is: the arc point at c_E, the vertices of L strictly between (none on view 9), and the arc point at c_S. Its cuts are the two crossings, with covers on E's and S's loops.
- **Accept the piece only if** its midpoint (by arc length; between vertices, `between` at λ = ½ on the chord) is visible (other depth ≤ KEEP_TOL), and its q ends match E and S within 1e-6 px. Otherwise leave the view invalid, as now.
- **Orientation:** kept pieces run with the outline (τ = m rotated +90°). The new piece runs from E to S, which is the outline's direction since E's piece ends there and S's begins.
- **The dual case**, a hidden stretch of loop 0 with no vertex in it, would leave loop 1's piece with two ends and loop 0 uncut. Check it with the same pairing: an unmatched end or start whose cover's loop has a kept run through the cover is a missing cut. Split that run at the cover by the same re-cut `closeCorners` uses. Implement it only if a test reaches it; record it here either way.

## Continuity

- As loop 1's visible bump shrinks, c_E and c_S converge and the piece's length goes to 0, so the two corners merge and E is continuous. With turns under 0.1° the corner term is about 3e-3 of E's scale, so the solve can move through the event.
- When the bump is gone, loop 0's cuts disappear too, because vertex 815 is no longer covered. The piece and its cuts vanish together only if the last cover-driven piece has length near 0 at that moment. The test below checks this.

## Tests

- **Unit, view 9 at the edge:** B60 + s·(Π₆₀(B30) − B60) at s on both sides of 3.378e-4 (needs the stored coefficients; a fixture of the 456 coefficients goes in `tests/fixtures/`). Both sides are valid, with 4 arcs and 4 corners. Arc 2's length and E differ by less than 1e-5 relative.
- **Sweep:** s ∈ [0, 1] in 200 steps on view 9. Every view is valid; E(s) has no jump over 1e-4 relative between neighbours; log the arc count per s.
- **No change elsewhere:** on the 16 solve views of T3 and T4 at B60, E and the arcs match the current builder exactly where the current builder is valid.
- **The LM trial log again** (T4 R60-1, 15 min): no trial lost to "arc ends without a matching start", or the ones left are named.

## Cost

- One loop walk per unmatched end, only on views that are now invalid. Valid views are untouched.

## Claims the plan depends on

1. A missing piece's ends always come with covers on the missing piece's loop.
2. The cover lies on the generator curve between two consecutive vertices of that loop, close enough to pick the right edge.
3. The visible stretch lies along L between the two covers, with no hidden vertex strictly between that should break it.
4. The dual case doesn't occur on the views LM loses, or is handled by the pairing.
5. With the fix, LM from B60 takes steps of real size (the predicted 11% drop at μ 1e-3) without losing views to other causes.
