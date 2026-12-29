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

## Stage 1 (designed after step 0; it gets its own pressure test)

What the two pressure tests require of it:

- **Paths made by today's code.** The views-t3 paths predate fixes 2 and 3 (c6b337c). P64a-fix3
  (14a497e) is the only T3 path from today's code. A replay must first reproduce the logged E on the
  scene mesh, so that code drift and mesh error stay apart.
- **E as LM compares it:** the mean of `blur.tv` over the solve's current views, plus λ·data and the
  ridge term. Those two don't depend on the mesh.
- **Steps above the tail only.** A converged leg's last steps lower E by 1e-6 to 1e-3 relative. Mesh
  noise can flip their sign without costing anything, so they are left out.
- **A decision in E units:** the scene-mesh gain the half mesh doesn't confirm, summed over steps,
  against the predicted drop of the trials lost to invalid outlines (logged on each trial line).
- **Invalid views:** each step is compared over the views valid on both meshes at both ends. A view
  valid on one mesh only counts as a mismatch.
- **Corners:** matched one to one by position. Angles are signed degrees in stored traces and radians in
  `o.corners`.
- **Limitation:** a view that is wrong by a constant offset can steer the step direction without
  reversing any step. That isn't measured.
- **Cost:** from step 0's timings. One field is held at a time, and all its views are traced before the
  next is built.

Each fix that follows gets its own plan and pressure test. Its regression solves need the user's go.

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
