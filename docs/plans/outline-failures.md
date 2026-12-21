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
