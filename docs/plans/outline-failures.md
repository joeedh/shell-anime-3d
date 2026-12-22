# Outline failures that refuse LM trials

## Why

- Every solve-view run on T3 lost trials to an invalid outline: 38 over six runs (7, 15, 1, 4, 6 and 5). P64a lost 15; after its first leg, b3 and r1 each refused 6 trials at their first step and then accepted only a tiny one (`docs/plans/width-field-views-t3.md`).
- A lost trial refuses a step that may have been good. LM then shrinks the step or stops, so outline failures cap how far a solve goes and add scatter between runs.
- The user chose to fix these before studying why some view sets solve better (2026-12-20).

## What is known

- **Reasons seen in stage D:** "1 arc ends without a matching start" (most) and "refinement failed while trimming". T4's stage B adds "refinement failed while resampling" (P16b r1, view 13; P32a r1, view 13).
- **Follow-ups already recorded** in `docs/plans/outline-short-pieces.md`:
  - **Stray traced vertices:** marching triangles links two generator branches that pass through the same triangles. A continuation check finds the broken segments exactly (T4 view 3). Proposed: repair loops in `traceGenerator`.
  - **v's sign from one chord** (`swallowtail.ts:69`): 8 kept points with v < 0 were seen. Those views stayed valid.
  - **First crossing along both branches** (sufficiency of addendum 2's rule): not observed failing.
- **Nobody knows yet which of these causes stage D's lost trials,** or whether they have a new cause. So the fixes wait for a census.

## Stage 1: census of lost trials

- **Input:** every `*.lost<i>.<j>` entry in a store's `ckpt` directory (written by `bandSolve`'s trial log): the step's start, the trial point and the lost views. The reasons are only in the store's `log.txt`, so they are parsed from its trial lines (the last line per trial wins, since a resumed run can log a trial twice).
- **Stores** (on the peer, read only):
  - `out/width-field/views-t3` (stage D, T3): 38 trials.
  - `out/width-field/views-study` (stages B and C, T4): 44 trials, all of them. Each case is checkpointed, so the cost is only time.
- **The view set comes from the key** (`T3-p8-views-P16c-b3-….lost5.2` is run P16c). The key's digest is recomputed from `SPECS` (or `cDirs` and `cSettings` for changing-view runs C1 and C2), and a mismatch is listed as unplaced, not guessed. Coupling-study keys keep `hemisphereViews(16)` (B30 keys use h = 30). `VIEWS_QUICK=1` would cut every view set, so the census refuses to place keys with it set.
- **Per lost view:**
  - The outline at s = 1 uses the stored trial coefficients exactly; elsewhere c(s) = start + s·(trial − start). The dense check is off, as in LM's validity check.
  - Sweep 17 points, s = k/16. Bisect the last valid → invalid bracket before s = 1 (36 halvings), so the edge is the one that leads to the trial point when c(s) crosses validity more than once. The number of crossings is logged.
  - Logged beside each other: the logged reason, the reason at the trial point and the reason at the edge. Any disagreement is flagged.
  - On both sides of the edge: arcs, corners, tails (found, hidden, missed, with cusp and crossing positions), outward corners, loop health, and an outline figure for the user's review.
  - A start that is neither the leg's start nor one of its accepted steps (`.from`, `.c<n>`) is flagged as from an older, stale solve.
- **Classes,** assigned by rule, then read by hand. A case can have several:
  - **refine:** the invalid side's reason contains "refinement failed" (generator refinement included).
  - **blur:** the reason starts with "loops:" (the blur's check).
  - **tail:** both sides got past trimming (a refinement failure zeroes the tail counts), and the tails differ: counts, or a cusp or crossing that moved by half a loop point or more.
  - **stray:** loop health flags a traced segment on _either_ side. The known T4 stray was on the valid side.
  - **orient:** an open arc's start and end swap across the edge.
  - **other:** none of these.
  - **Known blind spots:** loop health checks the traced loops, not the refined ones, and missed a stray at |t·u| 0.42–0.80. The exact test, the continuation check, is not implemented yet; it comes with the stray fix. A loop vertex crossing KEEP_TOL lands in "other" and is read by hand.
- **Grouping:** LM retries one iteration at rising μ from the same start, so trials repeat. Cases are grouped by (leg, iteration, view), and the table gives raw cases and groups. Fixes are ranked by groups.
- **Output:** one summary line per lost view, then rows of class set × reason at the trial, with the keys.
- **Cost:** about 60 outline builds per case. It is trialled for 5 minutes first, and checkpoints every case (`census.<key>.v<view>`), so a rerun continues and `WF_BUDGET_MIN` works.

## Stage 2: fixes, one class at a time

- Planned after the census, in this file, largest class first. Each fix gets an addendum, a pressure test in a fresh subagent, and a fixture from a census case that fails before it and passes after.
- **Regression for every fix:** the swallowtail file and the four outline files print the same numbers (timings aside); the long-tail fixture and the fixtures added here still pass.
- **Check that it worked:** re-run the census on the same stores. A fixed case's lost view is valid at s = 1, or its edge moves to a different class.
- **Effect on solves:** after the fixes, one T3 run (P64a, the one that stalled) is re-run from its start in a fresh WF_OUT and compared with its stage D result. That run is the last step of this plan and needs the peer for about 6 h. It checks one run; it is not an effect size.

## Census so far (T3, first 13 cases, 2026-12-20)

- **At the first break:** 6 cases add an arc whose ends match nothing, 3 keep the arcs but lose 1–2 corners, 3 say "refinement failed while trimming", 1 uses an arc's start twice.
- Loop health flags segments in 9 cases, equally on both sides of the edge, so strays are not shown to be the cause.
- **A case takes 5–55 min,** about 19 on average. T4 is on hold until the first fix is in.
- **Trials in one group can fail differently** (3 of the 4 groups with two finished trials), so every trial is kept.

## Fix 1: the ascent in `DiscUnion.refineMax` stops short

### Cause

- D(q) is found by climbing f(p) = w(p) − |P(p) − q| from the best mesh vertices. Where the Hessian is not negative definite, the step is the gradient itself, at most 1 px. On a shallow ridge |∇f| is about 0.01, so the climb creeps, and after 30 steps `refineMax` returns the height it has reached as if it were the maximum.
- D is then too low. A point hidden by 0.01 px looks visible, a false piece is kept, and its ends match no corner. P16a-b2 view 6: reported depth −2.9e-3, true depth +1.4e-2.
- Three failures were replayed at their trial point and 1e-6 either side of their edge. With each climb restarted until it stops moving ("long ascent"), all three are valid on both sides of the edge, and two of the three at the trial point. It costs up to 20 times more. 6–20% of the climbs in these outlines had stopped short, the valid ones included, by up to 0.8 px.

### Change

- **Step:** in the eigenvectors of the 2×2 tangent Hessian, z_k = g_k / max(|λ_k|, 1e-12). This is Newton where both λ < 0, and goes uphill along every eigenvector elsewhere. Length at most 2 px where both λ < 0 (as now), else 1 px (as now).
- **End:** |∇f| < 1e-12, the candidate's own point (as now), or a Newton step under 1e-6 px with both λ < 0. That last step is taken without the line search, because f's rounding noise is too large to judge it.
- **Count:** `DiscUnion.unfinished` counts climbs that hit the cap of 200 iterations or find no acceptable step (except at P(p) = q, the tip of a cone, which is a true maximum). `ViewOutline.unfinished` gives it per view, and the census logs it.
- Nothing else in `maxima` changes: starts, merging within `basin`, `stopAbove`.

### Evidence from a probe (12 outlines: 3 failures × 4 values of s)

- The same validity, arcs, corners and TV (12 digits) as the long ascent in every outline.
- 2.0–4.8 iterations per climb on average, 26 at most; none unfinished. 5–53 s per outline, against 5–80 s with today's code.
- Not fixed: P16a-r1 at its trial point still says "refinement failed while trimming". There `between`'s Newton starts where ∇F and ∇c are nearly parallel, that is, near a point where two generator branches meet. That is a separate fix, planned after this one.

### Tests

- **Fixture** (`tests/width_field_ascent.test.ts`, `tests/assets/width_field/T3-ascent-P16a-b2-view6.json`):
  - Depth at a point the old code kept: −2.866e-3 before, +1.41e-2 after.
  - The view at edge + 1e-6 and at the trial point: invalid before; after, valid with 1 and 3 arcs and no unfinished climbs.
- **Regression rule, changed for this fix:** validity, arcs, corners and tails must be the same, blurred TV within 1e-10 relative and raw TV within 1e-7. Anything beyond that is checked against a dense reference for D, not the long ascent.
- **Then the T3 census is re-run** into a fresh WF_OUT. Prediction, resting on 3 cases only: most "arc ends" cases become valid at the trial point, most "refinement failed" cases do not.

### Pressure test (2026-12-21)

A fresh subagent got the plan, the code and the probe. It compared D with a dense reference (0.9 px mesh, trust-region ascent, no merging) at 31,350 points of 17 outlines.

| Claim                                | Verdict                               | Evidence or change                                                              |
| ------------------------------------ | ------------------------------------- | ------------------------------------------------------------------------------- |
| Today's climb leaves D too low       | Survived                              | Wrong sign at 77 points today, all "visible" when hidden; 0 with the new step   |
| The new step loses no maximum        | Survived for the starts `maxima` uses | 0 of 7,594 climbs ended lower. From random vertices it can, by up to 0.48 px    |
| Every climb finishes                 | Broke                                 | One used 200 iterations on rounding noise at its maximum. New end rule          |
| Hitting the cap can't pass silently  | Broke                                 | "No acceptable step" wasn't counted and nothing read the counter. Both changed  |
| Cap of 200                           | Survived                              | Usually at most 26; up to 129 on a ring of near-equal maxima                    |
| The long ascent is a sound reference | At risk                               | It hit its own limit at two outlines. Dense reference instead                   |
| Moves over 1e-9 show a problem       | At risk                               | Raw TV of valid outlines moves by up to 1.3e-8. New tolerances                  |
| Cost is no worse                     | Survived, one exception               | 1.2–1.9 times slower near a closing torus hole                                  |
| Existing tests pass                  | Survived where run                    | Long tails, completeness, and the first 51 result lines of the swallowtail file |
| Most "arc ends" cases become valid   | Not tested                            | Prediction marked as resting on 3 cases                                         |

- **Known error that remains:** merging maxima within `basin` can leave D up to 4e-3 px low (8 of the 31,350 points, the same with today's code; signs were right).
- **Not checked by it:** P16c-b3 at its trial point, LM solves, and the blur, general-solve and part of the general-outline tests. The regression run covers those tests.

### Regression run (eb8a2dd against 010ba94, on the other machine)

- Swallowtail, long tails, blur, general outline: the same validity, arcs, corners, tails and TV, at the printed precision.
- **One test newly fails:** "short solves on T3 and T4" allows 10% of 16 views to be lost, and T3 now loses 2 (1 before). T4 has not run yet with the fix, because the test stopped at T3.
  - Neither view was invalid. The solver dropped them because their arc and corner counts changed more than 3 times.
  - The two solves differ from step 1 (E 5.4981 against 5.4982) and separate from step 4, so different views change counts. Final E is 0.292 before and 0.246 after, but over 15 and 14 views, so the two can't be compared.
  - Not known yet: whether the counts that change are right. The test now prints them per iterate, and checks its limits after both shapes have run. The limits are unchanged.
  - The view studies and the census don't use this rule (`topologyLimit: Infinity`), so this doesn't hold the census.
- Failing at both commits on that machine: the T3 outline cost limit, the Jacobian cost limit, and general_solve's "equivalence at fixed iterates" (0.0734 against 0.05, the same value at both).

## Fix 2: traced loops that join points of different branches

### Cause

- `traceGenerator` joins the mesh-edge crossings triangle by triangle, then refines each onto the exact curve. Where two branches of the generator pass within about a mesh edge of each other, a triangle can link a point of one to a point of the other. Newton can also move a point past its neighbour.
- `between` then looks for a curve point on the plane across a chord that follows no curve. It fails ("refinement failed while trimming" or "resampling"), or lands on some other branch.
- P16a-r1 view 9 at its trial point: loop 0 crosses between two branches 1 px apart and back (1538 → 1539, 1611 → 1612), with three points out of order. The true curve is two loops, of 1778 and 72 points.
- This is the stray-vertex problem recorded in `docs/plans/outline-short-pieces.md`, with the continuation check proposed there turned into a repair.

### Change

- **New file** `src/widthfield/general/relink.ts`, called at the end of `traceGenerator` on all loops of one surface and σ.
- **Direction:** the unit tangent t = ∇F × ∇c gives every curve one direction, so each point has exactly one successor and one predecessor.
- **Check each link:** with u the unit chord and t̄ the normalized mean of the end tangents, a sound link has |±u − t̄| = O(length²). It is bad above 0.1, or where the end tangents differ by 90° or more. Links that give a point two successors or two predecessors are all dropped.
- **Trigger:** a bad link, or a point with two successors or two predecessors (a "fork", usually two swapped neighbours). The two are counted separately. With neither, the loops are returned untouched, so those views keep their numbers exactly.
- **Relink:** from each point without a successor, walk along +t on the exact curve (steps up to 0.5 px, `refineGenerator` on a plane across t, turn at most 11°) to the first traced point met. If it already had a predecessor, that link was wrong, and the old predecessor walks again. The nearer predecessor always wins, so this ends.
- **Duplicates:** points within 1e-7 of each other anywhere in the group count as one.
- **Rebuild** the loops as the cycles of the successor map; cycles under 3 points are dropped.
- **If a walk fails** (step under 1e-6, or no point within 40 px), the group's original loops are kept. A partly relinked group would have open chains, and failures were seen only where branches really cross, at exact saddles of symmetric views. It is not an error.
- **Counts:** `ViewOutline.relink` holds the bad links, forks and failed groups, and the census logs them.

### Evidence from a probe (8 outlines of the three failures, on top of fix 1)

- P16a-r1 at its trial point: valid, 3 arcs, 3 corners, all turning inward.
- The other 7 keep the same validity, arcs, corners and TV (12 digits). **This doesn't hold in general;** see the pressure test.
- Of about 30,000 links, all but 7 deviate by less than 0.1. Of those 7, 2 are between 0.1 and 0.3 and 5 are at 1 or more.
- 0.1–0.2 s per view, against 5–18 s for the view. At most 7 walks.

### Tests

`tests/width_field_relink.test.ts`, with two fixtures in `tests/assets/width_field/`:

- **P16a-r1 view 9 at its trial point** (`T3-relink-P16a-r1-view9.json`): fails before; after, valid with 3 inward corners.
- **A view that was valid but wrong** (`T3-relink-valid-but-wrong.json`), 1e-4 from a view with a saddle of c. A finer mesh (spacing 1.1) agrees with the relinked outline:

|            | Long arc (px) | Raw TV       | Blurred TV   |
| ---------- | ------------- | ------------ | ------------ |
| As traced  | 524.777858    | 21.99921     | 10.477870902 |
| Relinked   | 524.122147    | 0.5196301413 | 10.487400616 |
| Finer mesh | 524.122147    | 0.5196301678 | 10.487400618 |

- **Synthetic damage:** swapped neighbours, a repeated point, two loops joined as one, and a full shuffle all come back as the original loops.
- **Regression rule for this fix:** a view with no bad link or fork must be identical. A relinked view that moves is checked against a finer mesh, not against today's numbers.

### Pressure test (2026-12-21)

A fresh subagent got the plan, the code and the prototype. It checked 2,499 groups (one surface, σ and view each) against a separate small-step walk, and 131 whole views before and after.

| Claim                                  | Verdict              | Evidence or change                                                                                                 |
| -------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Relinking gives the curve's true order | Survived             | 0 wrong links in 875 rebuilt groups                                                                                |
| The check misses no wrong link         | Survived in the data | 0 wrong in 607 untouched groups                                                                                    |
| It never invalidates a valid view      | Survived             | 0 of 128; 2 of 3 invalid views became valid                                                                        |
| Only bad links need a rebuild          | Broke                | Most rebuilds come from swapped neighbours alone. The trigger is now stated with forks                             |
| Valid views keep their arcs and TV     | Broke                | 10 of 128 pairs differ, from 5 situations. The finer mesh agrees with the relinked outline wherever it was checked |
| Walks don't fail                       | At risk              | 0 failures in 2,178 random and near-saddle groups; 38 of 321 at or near symmetric views, all at exact symmetry     |
| It always ends                         | Broke on built input | A point repeated 3 places on made two walks alternate. Duplicates are now merged and the nearer predecessor wins   |
| Cost                                   | Survived             | 0.09–0.14 s per view. The T3 cost limit (2.1 s warm) must be measured again on the peer                            |

- **What still fails:** T3 P16a-b2 at s = 0.5176, near another saddle, goes from "refinement failed while trimming" to "1 arc end without a matching start". A finer mesh in the depth test alone makes it valid, so the `basin` merge in `maxima` is the suspect. It hasn't been traced.
- **Prediction, lowered:** "refinement failed" cases mostly go, but some become "arc ends" until the merge is fixed.
- **Not checked by it:** scenes with several surfaces, whole views at h = 30, LM solves, the existing test files.

### Regression run for fix 2 (010ba94 against c4e6230, on the other machine)

- No test passes before and fails after. The T3 short solve passes again: 1 of 16 views dropped for topology (1 at eb8a2dd, 2 at 010ba94).
- **Views that moved:**
  - T4 ear view 5: misses 2 → 0 on all 16 lines; validity, corners and tails the same.
  - T4 view 1: TV 3.06719 → 3.06722. Halving the spacing now changes it by 0.0000% (0.0013% before), and the slope rows are closer to the central difference (0.17% against 0.19%). Not yet checked against a finer mesh.
- **T4 short solve, both fixes against neither:** E 3.975 → 0.473 (−88.1%, 20 steps), where eb8a2dd stopped as converged after 19 steps at 2.667 (−32.9%). No view was dropped with both fixes; the count at eb8a2dd wasn't reported, so the two E values may not cover the same views. Which fix does it, and why, is not known; the short-solve runs at all three commits will show the first part.
- **Cost is higher than expected:** T3 warm 2.51 → 2.82 s per view, full 3.82 → 4.18 s. That is 0.31–0.36 s per view, against 0.09–0.14 s measured in the pressure test. The limit of 2.1 s stays, and was already failing there at eb8a2dd (2.54 s).

### Short solves at each commit (8b15a6e test, one shape per process, other machine)

| Shape | eb8a2dd (no fix)              | 010ba94 (fix 1)                     | c4e6230 (fixes 1, 2)     |
| ----- | ----------------------------- | ----------------------------------- | ------------------------ |
| T4    | converged-E, 19 steps, −32.9% | converged-E, 13 steps, −33.0%       | 20 steps (limit), −88.1% |
| T3    | −97.4%, 1 dropped             | −97.8%, **2 dropped (fails ≤ 10%)** | −97.8%, 1 dropped        |

- **T4's jump comes with fix 2.** No T4 view was dropped at any commit, so the E values cover the same 16 views. Why fix 2 lets the solve continue is not shown; a likely reading is that false invalid outlines stopped LM's trials, which the T4 census (on hold) could confirm.
- **T3's dropped views** (arcs/corners per iterate, 21 iterates):
  - view 6, every commit: 1/1 ×3, 2/2, 4/4 (3/3 at 010ba94), then 1/1, then 3/3 from iterate 12–13 on. Brief 2- and 4-corner states between 1-corner ones.
  - view 15, 010ba94 only: 1/1 ×5, 2/2 ×9, then 4/4 2/2 4/4 2/2 2/2 2/2 3/3.
  - Whether these flickers are real (a corner pair born and dying) or outline errors is not checked. Fix 3's short-solve runs will show whether they persist.
- Worker peak 1.8–2.4 GB per run.

### T3 census with both fixes (c4e6230, on the other machine)

- **34 of the 46 cases are valid now** (24 of 29 groups). Every case's trial point is valid across the whole sweep. Run: 3.2 h, lowest free RAM 5.0 GB.
- **12 remain:**
  - 11 are from P64 runs (P64a-b3, P64a-r1, P64b-b3, P64b-r1); the twelfth is P16a-b3 lost2.1 v8, "refinement failed while trimming".
  - 10 of the 12 go from valid to "1 arc ends without a matching start" at the edge, with the corner count falling by one (3→2 or 2→1).
  - Classes: stray 3, other 3, tail+stray(+orient) 3, stray+orient 1, orient 1, refine+stray 1.
- **Fix 1:** 1 unfinished ascent, in P64b-r1 lost4.0 v53, on the invalid side.
- **Fix 2:** no failed relinks. Bad links and forks on the 12 invalid cases range from 0/0 to 6/3, the same on both sides of each edge, so relinking doesn't change at the edge.
- **Next:** probe a few of the 12 at their edge, starting with the merging of maxima within `basin`, to see whether a corner is lost there. Fix 3 is planned only if that is the cause in several of them.

### Probe: does merging maxima cause the remaining failures? (local, 2026-12-21)

- `maxima` skips a candidate vertex within `basin` (3 mean mesh edges) of a maximum already refined. The probe scaled that distance to 1 and 0.3 edges, at 1e-6 either side of the edge and at the trial point, for 5 of the 12 cases. Probe: `tests/zz_basin_probe.test.ts` (throwaway), results in `out/width-field/probe-basin.txt`.

| Case                | 3 edges (now)                                 | 1 or 0.3 edges                |
| ------------------- | --------------------------------------------- | ----------------------------- |
| P64a-b3 lost0.2 v32 | valid / invalid / invalid                     | valid / valid / invalid       |
| P64a-b3 lost0.2 v58 | valid / invalid / invalid                     | the same                      |
| P64a-b3 lost0.2 v5  | valid, **TV 3612** / invalid / invalid        | valid, TV 0.305, at all three |
| P64b-r1 lost4.0 v53 | valid / invalid / invalid                     | invalid at all three          |
| P16a-b3 lost2.1 v8  | valid / refinement failed / refinement failed | the same                      |

(before the edge / after it / at the trial point; 1 and 0.3 edges agree everywhere.)

- **Confounded (found by fix 3's pressure test):** `basin()` was also the long/short tail threshold (`arcs.ts`), so this probe changed both. The v53 rows reflect the tail threshold, not the merge; see fix 3's pressure test.
- **The merge is one cause, not the only one.** It explains v5 and the edge of v32. v32's trial point, v58 and v8 fail for some other reason.
- **Valid but wrong:** v5 before the edge is "valid" with 2 arcs and TV 3612, against 1 arc and TV 0.305 without the merge. The merge can give a valid outline with a TV 10⁴ times too large, which LM then sees as a real cost. How often this happens in solves is not known.
- **v53 gets worse:** with less merging the valid side becomes invalid too. Less merging is not by itself the fix; something there was hidden by the merge.
- **Cost:** v5 took 24 s with the merge and 36–46 s without.
- **Figures** (`out/width-field/probe-basin-fig/`, just before the edge, 3 against 1 edge):
  - v5: with the merge a false corner splits the smooth lower stretch near (30, −50) and leaves a second arc of a few px, whose κ′ (about 10³) gives the TV of 3612. Without the merge the outline has 1 arc and 1 corner.
  - v53: the corner near (−35, 27) is between two branches that meet almost tangentially. Without the merge no corner is found there, and κ jumps to −10 at the arc's end; why is not known yet. Most likely a separate cause: a near-tangent corner.

## Fix 3: maxima merged before they are refined

### Cause

- `maxima` (`union.ts`) refines candidate vertices best first. It skips a candidate whose vertex lies within `basin` (3 mean mesh edges) of a maximum already refined, on the same surface, on the assumption that it is a copy of that maximum.
- That holds only if the candidate would climb to the same maximum. Two true maxima can lie within 3 mesh edges, for example the two generator points of a corner that is about to vanish. The second is then never refined, so `depth` misses it, and the trimming test misjudges whether a point is hidden.
- Evidence from the probe above: at 1 or 0.3 edges, P64a-b3 lost0.2 v5 is valid with 1 arc at all three points (TV 0.305, against a valid but wrong TV 3612 now), and v32 becomes valid just past its edge.

### Change

- Drop the skip before refinement. Every candidate vertex is refined; the check after refinement (same surface, refined points within 1e-6) still removes copies.
- `stopAbove` and the order (best first) don't change.
- `basin()` is renamed `tailScale()` and kept only as the long-tail threshold in `arcs.ts` (2 × 3 mean mesh edges), so the two can't be changed together again.
- Cost: every view refines 12–100% more candidates; see the pressure test.

### Expected effect and risks

- Fixes the merge cases; doesn't fix v58, v8 or v53 (other causes).
- ~~v53 becomes invalid before its edge when less is merged.~~ Broke in the pressure test: that came from the tail threshold, which the probe also scaled. Fix 3 leaves v53 unchanged.
- Copies within 1e-6 after refinement: two climbs that stop short of the same maximum (an unfinished climb) could leave two copies more than 1e-6 apart. Since `depth` takes the maximum, a copy only matters where it is taken as "other" rather than the candidate's own point (own is matched within 1e-5).

### Tests

- Fixture: P64a-b3 lost0.2 v5 at edge − 1e-6, valid with 1 arc and 1 corner, TV ≈ 0.305 (3612 today). And v32 at edge + 1e-6 valid.
- Regression as for fix 2: a view whose maxima are all more than `basin` apart is identical; any view that changes is checked against a finer mesh (2× density), not against today's numbers.
- Census of the 12 remaining T3 cases, and a count of valid views whose TV changes by more than 1% across a few hundred views of finished runs, to see how often valid-but-wrong outlines happen in solves.

### Pressure test (2026-12-21)

A fresh subagent got the plan and the code. It separated the merge from the tail threshold, tried a cheaper variant, and built finer-mesh references (half spacing).

| Claim                                                | Verdict           | Evidence or change                                                                                                                                                                                  |
| ---------------------------------------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The merge before refinement causes v5 and v32's edge | Survived          | Removing only the skip fixes both; changing only the tail threshold fixes neither. v5's finer mesh: 1 arc, TV 0.30505388                                                                            |
| v53 turns invalid with less merging                  | Broke             | Probe artefact: the tail threshold, not the merge. Unchanged by fix 3                                                                                                                               |
| v53 is a separate cause                              | Survived, refined | Its edge is a tail crossing the long/short threshold (cusps 5.72888 → 5.72898 apart, threshold 5.72893). As a long tail the coarse mesh's D misses its cover; the finer mesh is valid on both sides |
| Copies are removed by the 1e-6 check                 | Survived          | 0 surviving maxima within 1e-2 of another, own included                                                                                                                                             |
| Extra climbs are cheap                               | Broke             | About as many iterations as any other climb. Cost per view: v5 25.0 → 40.5 s (2× climbs), v32 12.1 → 12.8 s, v53 9.5 → 9.4 s, v58 14.6 → 15.8 s, v8 17.3 → 18.6 s. Overhead grows with mesh density |
| Cheaper variant (end within 1e-3 of a found maximum) | Safe, useless     | Same results, time within noise. Dropped                                                                                                                                                            |
| `stopAbove` and `own` matching unaffected            | Survived          | By code, and 0 near-copies of `own`                                                                                                                                                                 |
| Unaffected views stay identical                      | Survived          | v32 and v53 before the edge, v58 and v8 identical to 8 digits                                                                                                                                       |
| Existing tests                                       | Survived          | ascent, relink, long_tails, swallowtail pass                                                                                                                                                        |

- **Changes to the plan:** the tail threshold is kept and renamed; v53 is a separate fix (a D for the long-tail test that doesn't depend on the mesh, or no step at the threshold); the cost claim is corrected; the cheaper variant is dropped.
- **Open:** the short-tail rule ("hidden whole", `arcs.ts`) was justified by the merge. Whether it is still needed is a question for later.

### Result

- `tests/width_field_merge.test.ts` with `tests/assets/width_field/T3-merge-P64a-b3-lost0.2.json`: v5 at edge − 1e-6 is valid with 1 arc and TV 0.30505388 to 6 digits (the finer mesh's value; 3612 before); v32 at edge + 1e-6 is valid with 3 arcs, TV 33.490484.
- Locally, ascent, relink, long_tails and swallowtail pass (12 tests).

### Regression and census for fix 3 (14a497e, other machine)

- **Regression against c4e6230:** nothing that passed fails. merge 2/2. blur, general_outline and general_solve print the same values (timings aside). Both short solves are identical line for line to c4e6230, so the T3 views dropped for topology (view 6) are not a merge effect.
- **Cost, T3 per view** (14a497e measured in a later session than the rest): warm 2.82 → 2.67 s, full 4.18 → 4.43 s against c4e6230; 1.06× and 1.16× against 010ba94. Jacobian 0.383 → 0.389 s.
- **Census of the 12 (9 keys, 17 cases):** 2 more valid (P64a-b3 lost0.2 v5, P64a-r1 lost0.2 v32), so **36 of T3's 46 cases are valid now and 10 remain.**
  - 6 of the 10 are unchanged. 3 move their edge or tail (P64a-b3 lost0.2 v32 edge 0.9817 → 0.9987; P64a-r1 lost0.0 v32 edge 0.9555 → 0.9685; P64a-r1 lost0.3 v58 now 1 edge instead of 5).
  - v53 now also has an unfinished ascent on its valid side.
  - The 10: P16a-b3 lost2.1 v8 (refinement failed); P64a-b3 lost0.1 v58, lost0.2 v32, lost0.2 v58; P64a-r1 lost0.0 v32, lost0.1 v32, lost0.2 v58, lost0.3 v58; P64b-b3 lost8.0 v2; P64b-r1 lost4.0 v53 (tail threshold, see fix 3's pressure test).

### P64a rerun on T3 at 14a497e (other machine, `out/width-field/views-t3-fix3`)

One run, so a description, not an effect size.

- **Score:** mean E on T 5.660, against 5.870 for the original at c6b337c (−3.6%). On its solve views 5.297. Chosen r1 (on V: b2 5.891, b3 5.496, r1 5.496; none invalid).
- **Legs:**
  - b2: converged after 11 steps (the original: 9, by its stored leg), E 7.959 → 5.310 (−33.3%); 110 topology changes, no rollbacks.
  - b3: 9 steps, 5.310 → 5.297 (−0.25%); 2 topology changes.
  - r1: 3 steps, no gain.
- **Still stalls after b2,** as before. The 24 accepted trials after b2 all have gain ≈ 1 on tiny predicted drops. So the stall is not caused by the outline failures fixed here.
- **Lost trials: 9 (the original had 15).** Eight are on view 2: arc ends without a matching start (7) or refinement failed while trimming (1), at μ from 0.064 to 470. The ninth is view 58 in b2 (refinement failed).
- **Cost:** 449 min (the original 368). Worker peak 2.18 GB.
- Figure: `out/width-field/views-t3-fix3/fig/T3-p8-views-P64a-history.png` (on the other machine).

## Code changes (stage 1)

- `tests/width_field_lost_census.test.ts` (new): `WF_STUDY=lost-census`, `WF_COUPLING` the store to read, `WF_OUT` for the log, checkpoints and figures. `CENSUS_KEYS=regex` limits the keys; `CENSUS_FIGS=0` skips figures.
- `tests/harness/lost_trials.ts` (new): `placeLost` (a key's leg, iteration, scene, views and basis, checked against its digest), `lostKeys`, `lostReasons`.
- `tests/harness/outline_diag.ts` (new): `loopHealth` and `unmatchedEnds`, moved out of the edge tool; `loopHealth` returns its count.
- `tests/width_field_coupling_edge.test.ts`: `LOST=<key>` takes its scene, views and basis from `placeLost`, so solve-view keys work.
- `tests/lost_trials_keys.test.ts` (new): real keys from the peer's stores place with the right views; reasons with parentheses parse.

## Pressure test of the first version (2026-12-20)

A fresh subagent got the plan and the code; it ran a key-parsing script and no solves.

| Claim                                                 | Verdict                                                           | Change                                                          |
| ----------------------------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------- |
| A lost entry holds start, trial and views             | Survived                                                          | —                                                               |
| "Check s = 1 gives the logged reason"                 | Broke: reasons are only in log.txt                                | Parsed from the log                                             |
| The store can list lost keys                          | Broke: no listing                                                 | `readdirSync` of ckpt                                           |
| c(1) reproduces the trial point                       | Survived, tiny rounding risk                                      | s = 1 uses the stored coefficients                              |
| Same build options as LM's check; no warm-start state | Survived                                                          | —                                                               |
| Lost view indices index the run's views               | Survived                                                          | —                                                               |
| Every key parses to a run and views                   | Survived (all 14 runs × legs)                                     | Digest checked; quick mode refused                              |
| C runs must be skipped                                | Broke: `cDirs` follows from the key                               | C runs placed                                                   |
| Basis h = 60, B30 for coupling B30 keys               | Survived                                                          | —                                                               |
| Bisection finds the trial's cause                     | At risk: c(s) can cross validity more than once                   | Sweep first, bisect the last bracket, compare the three reasons |
| `tail` by counts                                      | Broke: a refinement failure zeroes counts; moved crossings missed | Only past trimming; compare positions                           |
| `stray` only on the invalid side                      | Broke: T4's stray was on the valid side; refined loops unchecked; | t·u                                                             | threshold missed one | Either side; blind spots listed; continuation check with the fix |
| `refine` by prefix                                    | At risk: misses "generator refinement failed"                     | Matches anywhere                                                |
| Four classes cover the known causes                   | Broke: orientation flips, KEEP_TOL, the blur's "loops:"           | `orient`, `blur`; KEEP_TOL read by hand                         |
| 38 trials are 38 cases                                | Broke: retries at one iteration repeat                            | Grouped by (leg, iteration, view)                               |
| Cost and the 2 h timeout; no checkpoints              | At risk                                                           | Per-case checkpoints; 12 h timeout                              |
| Stale lost entries                                    | At risk                                                           | Flagged by start digest                                         |
| P64a re-run in the same store                         | At risk: it would return the stored result                        | Fresh WF_OUT; one run, not an effect size                       |
