# Outline failures, part 2: which ones still matter to solves (T3)

## Why

- Three fixes (`outline-failures.md`) brought T3's lost-trial cases from 46 to 10. The P64a rerun at
  14a497e still lost 9 trials, 8 of them on its view 2.
- One check that plan named was never run. How often is an outline valid but wrong, as P64a-b3 lost0.2
  v5 was before fix 3 (2 arcs and TV 3612, against 1 arc and 0.305 on a finer mesh)? A lost trial costs
  one LM step. A valid but wrong view feeds a wrong cost into the steps that see it, and no log line
  shows it.
- The corner study (`corner-anatomy.md`) found about 75 corners under 1° (arc split points), and one
  trace that took 58 s against the usual 4–10 s.
- So, before any more fixes: measure how much mesh error reaches the solve, then fix what costs most.

## What a view costs (from the code, checked by the pressure test)

- The solve's E per view is the blurred TV (`out.blur.tv`). Corners are priced inside it (`tvCorner`).
  `generalModel` has a `beta` term, but the solve never sets it, so it is 0.
- LM trials build views with `denseCheck: false`. Start and restore builds use `true`.
- The mesh enters only through `GeneralOutline` (disc union, frames, tracing). The basis `A`, the samples
  and so the coefficients come from the scene mesh. A second model at half spacing keeps the scene `A`
  and swaps only `meshes`: `marchingTets(s, surfaceMesh(s).spacing / 2)` (scene spacing 1.695, 4× the
  triangles).

## Step 0 (peer, about 30 min, no solves)

Two pressure tests broke the first two designs of stage 1. Both breaks rest on cost and on which paths
today's code can replay. So step 0 measures what is cheap first, and stage 1 is designed from it.

- **The census:** `WF_STUDY=lost-census WF_COUPLING=out/width-field/views-t3-fix3
WF_OUT=out/width-field/lost-census-fix3`, at today's head. It gives each (trial, view) case of the P64a
  rerun its edge and class (stray, orient, tail, refine), alongside the 10 known cases. P64a's `SPECS`
  are unchanged, so the keys place.
- **Timing:** `tests/width_field_mesh_check.test.ts` (`WF_STUDY=mesh-check`, `MC_STEP=time`). For the
  paint and for P64a-fix3's b2 c1 iterate (both made by today's code, apart from `smoothness.ts`), on 3
  of P64a's own views:
  - the time to build the field on the scene mesh and at half spacing;
  - each view's trace time with `denseCheck` false and true;
  - E on each mesh, and the process's peak memory.
- **Path inventory:** for P64a-fix3, each leg's steps, their logged E and relative drops, and how many
  are above the solve's no-progress level (relative drop 1e-3).

## Step 0 results, part A (peer, 337eae2, 2026-12-29)

- **The meshes agree exactly where both are valid.** The paint and P64a-fix3 b2 c1 on P64a[2], [32]
  and [58], with `denseCheck` false and true, give the same E on both meshes to 6 digits, and the same
  corner counts. Arcs and corners are refined on the exact surfaces, so the mesh decides only the
  outline's topology. **A mesh error is therefore discrete** (a view gone wrong, as v5 was, or invalid),
  not a small drift in E.
- **Cost on the peer:**

  |                           | Scene mesh (107,412 triangles) | Half spacing (429,716) |
  | ------------------------- | ------------------------------ | ---------------------- |
  | Field build               | 1.2 s                          | 4.9 s                  |
  | Trace, `denseCheck` false | 2.6–3.0 s                      | 4.1–4.8 s              |
  | Trace, `denseCheck` true  | 3.7–5.0 s                      | 5.4–7.6 s              |

  The half mesh was built in 15.7 s, and peak memory was 0.57 GB. The local timing (1–3 min) was
  memory pressure on this machine.

- **P64a-fix3's path:** b2 has 11 steps (E 7.959 → 5.310), 6 of them above 1e-3 relative. (For 64
  views the solve's own no-progress level is 1e-3 × 16/64 = 2.5e-4; step 0 used the wrong bar.) b3 has 9
  steps and r1 3. r2 and r3 weren't run (the restart gate). No rollbacks.

## Step 0 results, part B: the census of P64a-fix3's lost trials (peer, at 337eae2)

- **9 cases in 6 groups, 0 keys skipped.** 47.7 min, peak 0.58 GB. views-t3-fix3 unchanged (sha256
  d6f72050…de14).
- **8 of the 9 are on view 2**, all in b3 and r1. The ninth is b2 lost3.2 on view 58.
- **Classes:**

  | Class          | Reason                              | Cases                                                                        |
  | -------------- | ----------------------------------- | ---------------------------------------------------------------------------- |
  | stray          | 1 arc ends without a matching start | 5 (b3 lost4.0, lost6.2; r1 lost0.5, lost2.0, lost2.1)                        |
  | refine + stray | refinement failed while trimming    | 2 (b2 lost3.2 v58, b3 lost6.0 v2)                                            |
  | stray          | 2 arc ends without a matching start | 1 (b3 lost8.0)                                                               |
  | other          | 1 arc ends without a matching start | 1 (r1 lost0.3; relink 6/1/0 on both sides, against 1/0/0 or 1/2/0 elsewhere) |

- **Stray is in 8 of the 9.** It was also the largest class among the 10 known cases (stray alone 3, and
  in 5 more mixed with other classes). So if stage 1 sends the work to lost trials, the target is stray
  traced vertices on P64a[2].
- Edges lie at 0.12–0.997 of the step. Most sweeps have 1 edge, and r1 lost0.3 has 7.
- The two refine cases print an empty tail verdict ("tails: 0/1 … ⇒"). This is a gap in the census
  output, worth a look in the fix's plan.
- Figures (on the peer): `out/width-field/lost-census-fix3/fig/census-<key>-v<view>-{before,after}`.

## Stage 1: mesh error along P64a-fix3's path (scoring only, peer, one process)

- **Iterates:** the paint (b2's start) and every stored iterate, b2 c1–c11, b3 c1–c9 and r1 c1–c3: 24
  fields.
  - Each leg's start is checked against its stored `.from` digest.
  - b3 c0 and r1 c0 are the previous leg's end. They're logged, as a check of the dense start build
    against the warm build, but left out of the counts.
- **Views:** P64a's 64 own views, less any the leg dropped (`dropped`, `topologyDropped`). They're built
  as an LM trial builds them (`denseCheck: false`), on the scene mesh and at half spacing. The basis
  stays the scene mesh's.
- **Drift check:** the scene mesh's mean TV per iterate, over all its valid views, against the logged
  `history[n].tv`.
  - Today's `src/` differs from 14a497e only in `smoothness.ts`, so the two should agree.
  - A kept view that is invalid on the scene mesh is itself drift, since every accepted iterate was
    valid on all kept views.
- **A mismatch on a view** is any of these:
  - valid on one mesh only;
  - E differing by more than 1e-5 relative plus 1e-6;
  - a corner of 1° or more on one mesh, with no partner of 0.5° or more on the other. The gap between
    the two thresholds stops a corner near the line from flipping. Step 0 showed exact agreement, so
    sorted angle counts replace matching by position.
- **Steps the half mesh would refuse:** the logged mean TV fell, the half mesh's mean (over the views
  valid on both) rose, and a mismatched view sits at one end of the step.
  - The last condition matters because views that agree match to 6 digits. Tail steps can then flip
    only through a real mismatch, never through noise.
  - λ·data and the ridge term don't depend on the mesh, so TV alone decides.
- **Lost trials on these legs:** read from the store's trial lines, anchored to the three leg keys and
  deduplicated by (key, iteration, trial). Their predicted drops are logged for the record only: they are
  the LM model's drops, not realized losses.

### Decision (fixed before the results)

- **Valid but wrong first** if either holds:
  - at least 1 step the half mesh would refuse;
  - mismatches on at least 3 distinct views.

  The next plan would then diagnose the largest mismatches from their figures.

- **Otherwise lost trials:** the next plan targets the class with the most cases in step 0's census and
  the 10 known cases.
- **Limitations:**
  - Errors that both meshes share aren't seen.
  - A view that is wrong by the same amount at every iterate shows as a mismatch, but it can steer the
    steps without any step being refused.
  - The path is one run on one scene.

### Cost and figures

- 24 fields × 64 views × (about 3 s + about 4.5 s), plus 48 builds: about 3.3 h. Trial for 5 minutes
  first.
- Every trace is stored by version, mesh, field digest and direction digest, so a stopped run resumes.
  A resume repeats the per-iterate lines. The summary and figures come only at the end.
- Figures:
  - mean TV per iterate on both meshes and as logged;
  - the outlines of the 4 largest mismatches on both meshes, one per view, validity mismatches first.
- `MC_STEP=path` in `tests/width_field_mesh_check.test.ts`, with the same environment as step 0.

Each fix that follows gets its own plan and pressure test. Its regression solves need the user's go.

### Stage 1 results (peer, 53b34e1, 2026-12-29)

- **Run:** 05:39:30 → 10:09:24 UTC, 4.5 h against 3.3 h expected (about 11.5 min per iterate, not 6.5).
  Worker peak 0.56 GB, minimum free memory 5.84 GB. Exit 0, no slow-trace or error lines.
- **views-t3-fix3 unchanged:** 51 files, 397,847 bytes, sha256 d6f72050…de14 before and after.
- **All 24 iterates:** 64 of 64 views valid on both meshes; mean TV on the scene mesh, the half mesh and
  as logged agree to all 7 printed digits, from 7.959276 (b2 c0) to 5.296806 (r1 c3).
- **Summary line:** mismatches on 0 distinct views; 0 steps the half mesh would refuse; largest relative
  drift from the logged mean TV 0.
- **Lost trials on these legs:** 9, matching step 0's census (b2 3.2; b3 4.0, 6.0, 6.2, 8.0; r1 0.3, 0.5,
  2.0, 2.1). The largest predicted drops are b2 3.2 (8.9e-2) and r1 0.3 (2.6e-2); the rest are below
  4.2e-3.
- **Figures** (on the peer): `<sm0>/out/width-field/mesh-check-path/fig/T3-mesh-check-path.{png,svg}`. No
  mismatch figures, since there were no mismatches.

**Decision: lost trials.** Neither condition for "valid but wrong" holds. Along P64a-fix3's path the
scene mesh gives the same valid outlines as a mesh at half its spacing, so mesh error doesn't steer this
solve. The next plan targets the census's top class, stray vertices (8 of 9 lost trials, 8 on view 2).
It should also explain the empty tail verdict in the two refine+stray cases.

Limitations, as stated before the run: errors both meshes share aren't seen, and this is one path on one
scene.

## Pressure test of the first version (2026-12-29)

A fresh subagent got the plan and the code. It read the solve's view build and timed one paint trace on
T38 locally at both spacings.

| Claim                                             | Verdict                 | Evidence or change                                                                                                                                                                                                                                      |
| ------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E is blurred TV + β = 1 × the corner sum          | Broke                   | `bandSolve` never passes `beta` (default 0). E is `blur.tv`, which prices corners through `tvCorner`. β = 1 would have added 3.05 to T38's 11.87. Now E = `blur.tv`                                                                                     |
| The corner study's build is the solve's           | Survived, with a caveat | Same `ds`, `turn` and σ; `blurParts` doesn't change `blur.tv`. But LM trials use `denseCheck: false`. Population S now uses it                                                                                                                          |
| A half-spacing model needs no other change        | Survived, if stated     | The basis and samples come from the scene mesh. Only `meshes` is swapped                                                                                                                                                                                |
| Half spacing is a fair reference                  | Mostly survived         | Same as fix 1's dense reference. Errors both meshes share go unseen; now listed as a limitation                                                                                                                                                         |
| Threshold max(1%, 0.05)                           | Broke on smooth views   | 0.05 is more than a smooth view's whole TV (about 0.04). Now 1% + 1e-3                                                                                                                                                                                  |
| Counting corners ≥ 1°                             | Broke                   | 0.99° against 1.01° would count. Corners are now matched by position, with a band (≥ 2° unmatched)                                                                                                                                                      |
| 3% of field-views decides                         | Weak                    | The 8 fields are near-copies, so one fragile view counts about 8 times. Now also ≥ 5 distinct directions                                                                                                                                                |
| Mean E moving 1% decides                          | Weak                    | One view off by 7 TV does it. Replaced by mis-ranked path steps                                                                                                                                                                                         |
| Final fields on T views measure what costs solves | Broke                   | The v5 case was an LM trial on a solve view near an edge. Population S, the stored path iterates on their own views, is added and decides                                                                                                               |
| A budget stop leaves whole fields                 | Broke                   | `store.put` throws mid-field. Summaries now cover only finished fields                                                                                                                                                                                  |
| Stage 2 runs as described                         | Survived                | Exact command added; cases are counted per (trial, view)                                                                                                                                                                                                |
| Cost about 6 h                                    | Broke                   | Local: scene trace 9.8 s; half spacing 4.0× the triangles, about 1–3 min per build and trace. 1024 traces would take 1–2 days. The scene-mesh T traces are now read from the corner study, the third-spacing check is dropped, and a cut order is fixed |

## Pressure test of the second version (2026-12-29)

A fresh subagent got the second version and the code.

| Claim                                                    | Verdict                     | Evidence or change                                                                                                                                                                                                                |
| -------------------------------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The stored P16a and P16d iterates are what the solve saw | Broke                       | views-t3 finished at c6b337c (2026-12-20), before fixes 2 and 3. Today's scene mesh need not reproduce those solves (P16d's T E: 5.389 then, 5.4016 now). Stage 1 now waits for a today's-code path (P64a-fix3)                   |
| LM compared the mean TV over the 16 views                | Broke, partly               | `evaluate` adds λ·data and the ridge term. In tail steps ΔTV and λ·Δdata nearly cancel. Now the full E                                                                                                                            |
| All 16 views stay in E                                   | Survived for these two runs | No rollbacks, no views left out. To be asserted in code                                                                                                                                                                           |
| Half spacing is always valid                             | Gap                         | No rule existed. Now views valid on both meshes at both ends, the rest counted as mismatches                                                                                                                                      |
| 28 + 26 steps cover every step                           | Broke, minor                | Each leg's first step starts from the previous end (b2 from the paint), so the paint was missing                                                                                                                                  |
| A 25% tolerance on the step change                       | Broke                       | Every converged leg ends with at least 3 steps under 1e-3 relative, some at 1e-6. Mesh noise would flip about half of them, and "≥ 2 mis-ranked" would fire on nothing. Now: only steps above the tail, and a decision in E units |
| Mis-ranked steps measure what mesh error costs           | Weak                        | A constant offset error never reverses a step but can steer it. Recorded as a limitation                                                                                                                                          |
| The corners2 traces allow the T comparison               | Survived, with caveats      | They store `blur.tv`, `q` and signed degrees. `o.corners` holds radians. T is dropped from the design for now                                                                                                                     |
| A field build per iterate dominates the cost             | Broke                       | Traces dominate. Hold one field and trace all of its views                                                                                                                                                                        |
| The cost fits 8 h with the cuts                          | Broke                       | S alone would take 15–45 h at local timings. Step 0 now measures on the peer                                                                                                                                                      |
| Matching corners within 2 px                             | Mostly survived             | Now one-to-one nearest matching, so that clusters of split corners can't match falsely                                                                                                                                            |
| The cut order                                            | Broke                       | It kept T, which wasn't in the decision. Superseded by step 0                                                                                                                                                                     |
| Stage 2 runs as described                                | Survived                    | Now part of step 0                                                                                                                                                                                                                |

## Pressure test of stage 1 and its code (2026-12-29)

A fresh subagent got the plan's step-0 results and stage 1, and the code.

| Claim or code point                                                                        | Verdict                 | Evidence or change                                                                                                   |
| ------------------------------------------------------------------------------------------ | ----------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `history[n].tv` is the mean `blur.tv` over the kept views at c<n>, with `denseCheck` false | Survived                | `evaluate(sNew)` after `model.warm`, divided by `sts.length`                                                         |
| `history[0].tv` is built the same way                                                      | Survived, with a caveat | It is the dense start build. b3 c0 and r1 c0 are now logged as that check                                            |
| b2 starts from the paint; later legs from `r.coeffs`                                       | Survived                | `width_field_views_study.test.ts`. Now also asserted against `.from`                                                 |
| Drift over the same views as the logged value                                              | Broke                   | The code took the mean over views valid on both meshes. Now over all scene-valid views                               |
| Lost-trial regex                                                                           | Broke on scope          | It matched any P64a key and counted resumed trials twice. Now anchored to the leg keys and deduplicated              |
| Largest mean-TV difference against the median predicted drop                               | Broke                   | A constant offset changes no step, and predicted drops aren't realized losses. Now: steps the half mesh would refuse |
| Corner counts at 0.5°                                                                      | At risk                 | 0.49° against 0.51° would flip. Now 1° against 0.5°, as hysteresis                                                   |
| Duplicate rows at leg boundaries                                                           | Broke, minor            | 26 rows for 24 fields. The duplicates are now logged only                                                            |
| Figure choice                                                                              | Broke, minor            | One invalid view could fill all 4 slots. Now one per view, validity mismatches first                                 |
| No valid views                                                                             | Cosmetic                | The mean is NaN now, not 0                                                                                           |
| A missing `.c<n>`                                                                          | Cosmetic                | Now a clear error                                                                                                    |
| Budget stop and resume                                                                     | Survived                | Traces are stored before the throw. A resume is deterministic                                                        |
| Cost about 3.3 h                                                                           | Survived                | About 3.25 h                                                                                                         |
