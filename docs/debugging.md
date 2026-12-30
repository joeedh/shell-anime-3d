# Debugging guide

Running notes on how to diagnose problems in this project. Add an entry whenever a bug
took real effort to find, or when you learn a diagnostic technique worth reusing.

## Entry format

- **Symptom:** what you saw
- **Cause:** what was actually wrong
- **Fix:** what changed (commit hash if useful)
- **How to spot it next time:** the check, log, or tool that reveals it

## GPU debugging toolkit

Strategies, roughly cheapest first:

- **Compare pass.** Turn on Compare To Reference. Red pixels are missing from the model and
  blue pixels are extra; the counts sit in the viewport's corner. The reference is ground
  truth, so it finds wrong pixels without guessing where to look.
- **Colour-coded experiments.** In a fragment shader, disable clipping (or a single test)
  and write the quantity under suspicion as a colour, then `pnpm run cdp screenshot`. Good
  for seeing a field over the whole image, such as walk hop counts or `dist / r`.
- **CPU replays.** Copy GPU buffers back (`ReferencePass.debugRead()` is an example) and
  replay the per-pixel rule in doubles in a CDP eval. If the CPU result is right and the GPU
  result is wrong, suspect f32 precision (see "speckled holes" below).
- **RenderDoc pixel debugging.** Steps the real shader for one pixel and reports its WGSL
  locals by name:

  ```bash
  pnpm run start -- --renderdoc                          # captures every frame, ~9 MB each
  pnpm run rd capture --setup "_appstate.scene.settings.clipModel = 2"
  pnpm run rd actions                                    # event ids (base, shell, ...)
  pnpm run rd pick 33 1046 140:160                       # render targets after event 33
  pnpm run rd debug 33 1046 152 "pc.,pr,res.keep"        # locals at that pixel
  ```

  - Coordinates are render-target pixels: CSS pixels times `devicePixelRatio`.
  - `debug` reports each local's last assignment, so a loop variable shows its final
    iteration. For a mid-loop value, copy it into a new local or write it to an output.
  - Integers and booleans print as integers (`res.keep = [1]`).
  - Dawn's HLSL keeps WGSL names because of `disable_symbol_renaming`; nested struct values
    can still appear under generated names such as `v_11.dist`.
  - `rd capture` deletes every other per-frame capture in `.gpu-captures/`. Navigating the
    view while launched with `--renderdoc` fills the disk quickly.

- **Scripting the app over CDP.** For anything longer than one line, write the script to a
  file and run `node tools/cdp.mjs eval "$(cat script.js)"`. The pnpm wrapper mangles the
  quoting of multi-line scripts (`SyntaxError: Invalid or unexpected token`).
  - `_appstate.toolstack.undo()` and `redo()` are async; await them before reading the
    scene.
  - Tool inputs go in the tool path, space-separated: `mesh.smooth(factor=0.3 iterations=2)`.
    A comma is a parse error. path.ux remembers the last values for the next run, including
    the panel button's.
  - Load a scene with `_appstate.loadSceneFile(path)`.

- **GPU timing with Nsight Systems.** No setup in the app:

  ```bash
  nsys profile --trace=dx12 --duration=30 -o trace <nw.exe> app --force_high_performance_gpu
  nsys export --type sqlite -o trace.sqlite trace.nsys-rep   # DX12_WORKLOAD: per-submit GPU time
  ```

  It follows Chromium's child processes on its own and finds Dawn in the GPU process. It
  wants an administrator shell for its OS-level GPU-scheduling (`wddm`) and CPU traces.

### Nsight Graphics (2026.4): not working yet

- `ngfx-capture` injected into every NW.js process, but the app hung during startup and
  never presented a frame. That matches NVIDIA's forum reports for Chromium's Dawn backend.
- **`ngfx-capture` kills "interfering" applications** (it closed Steam) when its yes/no
  prompt gets no answer. Always pass `--no-block-on-interfering-application`.
- Nsight Graphics ships an MCP server, `ngfx-mcp.exe`, which has not been tried yet.

## Entries

## WebGPU runs on the integrated GPU

- **Symptom:** frame times several times slower than expected. Nsight tools see no GPU work
  from the app.
- **Cause:** on a hybrid laptop (Intel + RTX 5050 here), Chromium on Windows gives WebGPU the
  integrated GPU and ignores `powerPreference: "high-performance"`.
- **Fix:** `tools/nw.mjs` passes `--force_high_performance_gpu` unless run with `--igpu`.
- **How to spot it next time:**
  `node tools/cdp.mjs eval "(async () => (await navigator.gpu.requestAdapter()).info.vendor)()"`
  prints `intel`.

### Editor or screen class "is not a function" at startup

- **Symptom:** `TypeError: screen.newScreenArea is not a function` (or an editor that never
  appears). `document.createElement(tag)` returns a plain `HTMLElement`.
- **Cause:** the module that calls `UIBase.register` / `Area.register` was never bundled.
  `app.ts` imported the class but used it only as a type, so TypeScript semantics let
  esbuild drop the whole import.
- **Fix:** import registering modules for their side effects (`import "../editors/screen";`)
  as well as for their bindings. `src/core/app.ts` keeps a block of these.
- **How to spot it next time:** `grep -n "register(ClassName)" app/dist/app.js` finds
  nothing. Or, in the page, `customElements.get("<tag>")` is undefined.

### CDP input events hang and the app stops redrawing

- **Symptom:** `node tools/cdp.mjs drag ...` never returns; `Input.dispatchMouseEvent` gets
  no response. Screenshots still work, but `requestAnimationFrame` redraws don't happen.
- **Cause:** Windows occlusion detection marked the NW.js window hidden
  (`document.visibilityState === "hidden"`) while other windows covered it. Chromium then
  throttles rendering and input.
- **Fix:** `tools/nw.mjs` launches with `--disable-features=CalculateNativeWinOcclusion`,
  `--disable-backgrounding-occluded-windows`, `--disable-renderer-backgrounding` and
  `--disable-background-timer-throttling`.
- **How to spot it next time:**
  `node tools/cdp.mjs eval "document.visibilityState"` prints `hidden`.

## `cdp logs` shows errors that were already fixed

- **Symptom:** after fixing a WGSL error and rebuilding, `pnpm run cdp logs` still prints the
  old error, even though the bundle contains the fixed shader.
- **Cause:** `Runtime.enable` replays the console messages already buffered for the page, so
  the output mixed messages from before the reload with messages from after it.
- **Fix:** `tools/cdp.mjs` ignores console events until `Runtime.enable` and `Page.enable`
  have returned, and only then reloads.
- **How to spot it next time:** grep `app/dist/app.js` for the fixed line. If the bundle is
  right and the log is not, the log is stale.

## WGSL: `from` is a reserved word

- **Symptom:** `Error while parsing WGSL: 'from' is a reserved keyword` on a parameter name.
- **Cause:** WGSL reserves many words that are ordinary identifiers in TypeScript, and
  `from` is one of them.
- **Fix:** rename. Check the WGSL spec's reserved-word list when porting TS to WGSL line for
  line.

## Reference line full of speckled holes

- **Symptom:** in compare mode the reference line had scattered missing pixels across the
  whole band. A CPU replay of the same balls and the same per-pixel rule, in doubles, had
  none.
- **Cause:** f32 cancellation. The impostor solved the ray-sphere intersection as
  `b*b - c` with `|O - C|^2` around 16 (the eye is about 4 units away). That put an error
  of about 0.5% of r into the far point F, far more than the containment tolerance, so real
  exits tested as "inside a neighbouring ball" and were discarded.
- **Fix:** `ref_draw.wgsl` computes F as an offset from the ball's center
  (`-perp + D * sqrt(r^2 - |perp|^2)`), and the containment test adds the small offsets
  `(p_own - p_j) + rel` instead of differencing absolute positions.
- **How to spot it next time:** holes that disappear when containment is disabled
  (`_appstate.renderer.reference.debugFlags = 2`) while the CPU replay shows none. Any
  test with a tolerance below about 1e-5 relative, on positions several units from the
  origin, needs relative coordinates in f32.

## PN outline loses whole segments on a sculpted mesh with painted width

- **Symptom:** in `tests/scenes/scene.sa3d`, the outline breaks where a wide painted patch
  crosses the silhouette of a sculpted bulge, with both clip models. Compare mode shows
  long red runs.
- **Cause:** two, in the PN model.
  - The fragment kept its pixel if the distance to the _closest_ patch point was below the
    radius _there_. The reference keeps it if _any_ point's ball reaches it, which is a
    farther point with a bigger radius where the width jumps.
  - PN patches are only C0, so along a grazing ray a shared edge can be its own local
    minimum of distance. At (1260, 660) the search bounced between triangles 676 and 677
    until its hop budget ran out; the right point was on 675.
- **Fix:** the envelope search in `pn_envelope.ts` / `pn.wgsl` (plan:
  `docs/plans/pn-envelope.md`). Missing PN pixels fell from 509 to 38. The sphere model is
  local by construction and keeps its misses there.
- **How to spot it next time:**
  - `pnpm run rd debug <shell event> x y "pc.,pr,hops"` on a red compare pixel: a search
    that ends with `hops` at its limit and a large `pc.dist` is stuck in the wrong basin.
  - For a search-quality question, use the CPU harness (`tests/pn_envelope.test.ts`). It
    emulates the shell pass against a saved compare mask and includes a dense-sampling
    oracle, which tells search failures apart from surface differences.
  - Clearing the width map (`scene.maps.clear()`) separates width-gradient problems from
    geometry problems.

## Compare mode loses the GPU device on dense meshes with wide lines

- **Symptom:** after turning on Compare To Reference, the stats never appear and the
  canvas freezes. No WebGPU error is logged (the device-lost message can come before a
  console hook is installed). `mapAsync` rejects with `[Device] is lost`.
- **Cause:** the reference pass takes too long and Windows resets the GPU. UV sphere
  density 64 survives a 4 px line, loses the device after one frame at 8 px, and loses it
  at once at 16 px.
- **Fix:** none yet; the acceptance runs use 4 px on that mesh.
- **How to spot it next time:** wrap `reference.readback.mapAsync` in a CDP eval and log
  the rejection; reload the app (`cdp reload`, then wait for `_appstate`) to get a new device.

## Compare counts read right after a change are stale

- **Symptom:** a CDP script switches `clipModel` (or edits the mesh), reads
  `_appstate.renderer.reference.stats`, and gets the same missing/extra counts for both
  clip models.
- **Cause:** the reference rebuild and the compare readback finish frames after the change.
  After a mesh edit plus Solve Correction, even 10 redraws 700 ms apart sometimes
  returned the previous model's counts.
- **Fix:** redraw about 14 frames, 700 ms apart, before reading the stats, and re-read if
  the counts did not change.
- **How to spot it next time:** two different models or meshes giving identical counts.

## Width-field solve reports `converged-E` after a few steps

- **Symptom:** `solveWidthField` stops on `converged-E` within about 10 steps, with E well above what other runs of the same problem reach. The last history entries have a tiny step t (1/32 down to 1e-8).
- **Cause:** the Gauss–Newton direction is a poor model there, so the line search only finds a decrease at a microscopic step. That step's relative drop is below `tolE`, which the solve reads as convergence. It happened on elongated shapes (a 2 : 1 prolate with small bumps). A few samples at `wMin` looked like the cause, but they were not the main one.
- **Fix:** the `lm` option, Levenberg–Marquardt with damping μ·diag(M) and Nielsen's gain-ratio update. Damping relative to the largest diagonal entry does not work: the diagonal spans many orders of magnitude, so it spoils good steps. `activeSet` additionally keeps steps off the width bound.
- **How to spot it next time:** check `history.at(-1).t` and the stop reason. The harness's `cachedSolve` logs "last t". To see why steps are rejected, log E, `minRho` and `wLow` for each trial t in the line search.

## Marching-tetrahedra mesh of a blended shape has holes

- **Symptom:** a mesh from `marchingTets` on a `smoothUnion` shape fails the closed-mesh check (directed edges with no reverse). All the open edges sit on one plane, such as z = −17 on T3.
- **Cause:** the smooth union's surface lies outside its parts' surfaces, by up to log(n)/k in F. The union's box was the union of its parts' boxes, so the grid stopped short of the surface. Near-distance F (f/|∇f|) can underestimate the distance, so the real overshoot is larger still.
- **Fix:** `smoothUnion` pads its box by 2 log(n)/k + 1.
- **How to spot it next time:** open edges that are all on a single coordinate plane mean the grid clipped the surface; check the shape's `bounds`.

## Marching-tetrahedra mesh cracks at fine spacing

- **Symptom:** tracing the contour generator on a mesh from `marchingTets` at 0.25 px gives hundreds of 1–4 point fragments (954 on the T4 ear), while 0.5 px and coarser give three clean loops.
- **Cause:** the edge map that shares crossings between tetrahedra keyed an edge by `lo·N + hi`, with N the number of grid nodes. At 0.25 px the ear's grid has about 2.6e8 nodes, so keys reach about 7e16, past 2^53. Neighbouring keys round to the same double, so some edges got the wrong vertex and the mesh cracked.
- **Fix:** a Kuhn edge always runs from its lower node by a 0/1 step on each axis, so it is keyed `lo·8 + step bits`.
- **How to spot it next time:** a mesh that is clean at one spacing and in pieces at a finer one. Check any integer key built from two indices against 2^53.

## Width-field LM trials all rejected after refining the basis (h = 30)

- **Symptom:** from a good h = 60 iterate refined exactly to h = 30, every LM trial is rejected, at every μ; the solve gains nothing (−0.004% in 3 steps). A damping floor shrinks the steps but they still raise E.
- **Cause:** the old `activeSetStep` held every sample the step pushed below `wMin` at wMin + 0.01 as an _equality_, adding samples round after round. The finer basis's unconstrained step pushed 25–44% of the 430k samples below the bound; pinned all at once, no step (not even δ = 0) satisfies them, and each trial's own model predicted E rising. Looked like a damping problem; it wasn't.
- **Fix:** each trial is a QP with the bounds as inequalities (`boundedStep`, `src/widthfield/solve/active_set.ts`, Goldfarb–Idnani dual active set). At the optimum only 1–9 samples are held. A primal active set got the same answers but added and dropped hundreds of bounds, one 430k-sample scan each (up to 178 s per trial); the dual method takes 0.2–2.4 s.
- **How to spot it next time:** if trials fail with the predicted decrease negative, count the samples held at a bound. More than a handful means the bounds are being treated as equalities.

## General outline invalid next to a swallowtail's birth

- **Symptom:** `GeneralOutline.view` rejects views within a few hundredths of a pixel of a swallowtail's birth: "N resampled points are hidden" (hundreds, on ear view 5 at w 5.975–5.982) or "1 arc ends without a matching start" (w 6.005–6.019). Raw TV jumps to 1e11–1e13 on the rejected views.
- **Cause:** kept or hidden was decided only by the depth test at the coarse loop points (about 0.29 apart in 3D) with `KEEP_TOL` = 1e-7. A young tail is hidden by far less than that and can lie between two loop points, so the arc ran through it (the dense check then flagged the adaptively resampled points crowded into it), or bisection put the corner outside its bracket.
- **Fix:** `general/swallowtail.ts` finds tails geometrically. The outline point's signed screen speed v along the generator is analytic from the generator jets; cusps are its zeros, including a dip below 0 between two loop points (every positive local minimum of v is refined; a parabola filter missed sharp dips). The crossing comes from the two branches' polylines, refined by subdividing the bracketing chords. The crossing is the corner and the tail is hidden.
- **Traps on the way (each seen in the birth sweeps):**
  - Unbounded Newton found T2 = T1 + n, the same point a lap later, and hid the whole loop (outline length 0).
  - Newton stalled where a branch is nearly stationary (v ≈ 0 short of a cusp); bounds did not help. Subdivision needs no derivatives.
  - A loop that doubles back between two of its points reverses v there: a "tail" whose two crossings are the same 3D point is rejected.
  - A gap tolerance of 1e-8 px left the crossing's T off by about 1e-4 near the cusps (corner angles off by 0.3%); refine to a T tolerance instead.
- **How to spot it next time:** sweep w through a birth at log-spaced offsets (scratch `births.ts`: bisects the birth on the corner count, prints each tail and each miss with its reason). A corner whose angle does not go to 0 like √(w − w₀), or a miss line on the kept outline, is the place to look.

## Blurred metric: rows' slope off by 2–46% on views with corners

- **Symptom:** the slope of the blurred E predicted by its rows (`blurRows`) missed central differences by 8–46% on T2/T3 views with corners, while views without corners matched exactly. On an exact two-circle test it was off by 2–5%, even though δκ'_σ at every row point matched finite differences to 5e-9.
- **Cause:** not the rows. The extrema of κ'_σ were placed by a parabola through three grid values (σ/16 apart), about 1e-3 px from the true extremum. E = Σ |Δ| between extrema then carries an error of about 1e-5 that changes as features slide along the grid, which is as large as a small field change's effect on E. The rows also assume v' = 0 at each row point, which the parabola only roughly met.
- **Fix:** Newton on κ''_σ = 0 from the parabola's vertex (`kappaPrimeAt` takes a derivative order). The two-circle slopes then match to 0.0000%.
- **How to spot it next time:** when a linearization is right pointwise but its sum is not, check that the objective's own discretization is smooth in the parameter. Compare the rows with finite differences at the same material points, then with the objective's own finite difference; a gap between those two is the objective, not the rows.

## Bounded step cycles when several bounds are added per scan

- **Symptom:** on T4 paint 8 with a 0.5 px band, the batched bounded step (256 bounds per scan) added and released about 5,000 bounds and stopped at the cap, 1.32 px infeasible. Steps that did finish logged "optimal" but ended at a different E from the one-per-scan method (4.25 against 3.50 on step 1), on a strictly convex QP whose optimum is unique.
- **Cause:** neighbouring samples have nearly equal basis rows. Bounds violated by a tiny amount are mostly near-duplicates of held ones; adding them makes the Schur complement G nearly singular (only a 1e-13 diagonal shift keeps it factorable), so the multipliers are wrong and the dual method cycles. Requiring rows that share no coefficient avoided this but added about one bound per scan, since violations cluster.
- **Fix:** a batch adds only bounds still violated by at least a tenth of the scan's worst; a batched run that hits the cap is redone one bound per scan; every step reports the KKT residual and the least multiplier (`BoundedStep.kkt`).
- **How to spot it next time:** "optimal" from an active-set method is only as good as its certificate. Compare against the one-at-a-time method on the real problem (`WF_STUDY=qpdiag`), and watch adds against releases: releases close to adds means it is cycling.

## vitest drops console.log from passing tests when not on a TTY

- **Symptom:** a diagnostic test passed, but its `console.log` lines were missing from the redirected output. They showed up only when the test failed.
- **Cause:** vitest 4's default reporter, when its output isn't a terminal, keeps console output only for failing tests. `--silent=false` doesn't change that.
- **Fix:** run with `--reporter=verbose`, or write results to a file (the study harness's `store.log`).
- **How to spot it next time:** a test that "passed" with none of its own lines in the log.

## LM trials all lose a view to "arc ends without a matching start" (T4 from B60)

- **Symptom:** every LM trial from B60 on T4, from μ 1e-3 up to 2.7e5, lost view 9, 3 or 10 with "1 (or 2) arc ends without a matching start". R60 stayed flat, and a coupled h = 30 field looked like it found gains h = 60 could not. Once these were fixed, R60-1 converged 1.352 → 1.029 (−23.9%). Details: `docs/plans/outline-short-pieces.md`.
- **Causes, peeled off one at a time:**
  - **View 9: a lens shorter than the loop spacing.** Two curves crossed twice between neighbouring loop vertices, so the trimming never saw the visible piece. Fix: `refineLenses` splits an edge where the 1-Lipschitz bound |d_a| + |d_b| ≤ ℓ allows a lens.
    - The first version made views 5× slower: `maxima`'s early stop returned the _first_ vertex above KEEP_TOL, a near-zero lower bound, so almost every hidden edge paid a full depth query. It now returns the highest.
  - **View 10: loop orientation from one segment.** The only kept–kept segment lost a vertex sitting at exactly KEEP_TOL, and the fallback vote over the whole (mostly hidden) loop went the other way. Fix: a weighted vote over the segments with a kept end, taken after the lens refinement.
  - **View 3, layer 1: a lens midpoint on another branch.** `between` (Newton on the plane across the chord) converged 2.19 behind, along the view ray. Fix: refuse a midpoint more than half the chord from the chord.
  - **View 3, layer 2: a traced vertex on another stretch of the loop.** Two stretches 2.2 apart (mesh spacing 1.92) pass through the same triangles, and the marching-triangles linking put a crossing on the wrong one. `traceGenerator` also accepted Newton points up to a whole edge away. Fix (partial): accept within a quarter of the edge, else use `edgeCrossing`. A continuation repair is still to do.
  - **View 3, layer 3: a long backtrack taken for a swallowtail.** With clean loops, the branches' crossing turned _outward_ (+2.77°), so the stretch between the crossings was visible outline, not a tail. Fix: drop tails whose corner would turn outward; every corner of a union of discs is reentrant.
- **How to spot it next time:**
  - Use the trial log (`onTrial`); lost trials keep their coefficients (`<key>.lost<it>.<trial>`).
  - `WF_STUDY=coupling-edge LOST=<key>` bisects along a lost step and describes both sides: arcs, loop positions, the `findTails` trace (`traceTails`), and loop health. Loop health flags segments with |t·u| < 0.3 or reversing chords.
  - A walk along the generator from each traced vertex should reach the next one.
  - Any `ViewOutline.outwardCorners` > 0 is a trimming error.
  - Don't trust a view that is valid on one side of an edge: view 3 was valid by accident, because a stray vertex split the run that later became the false tail.

## LM stops with `converged-E` at its start after a failed grid check

- **Symptom:** T3 B30b stopped "converged-E" right after a grid-check rollback, at the starting E, with 0.00% gain.
- **Cause:** the rollback restored the iterate but not `lm.small`, the count of small relative drops, which was counted from the iterate just discarded. With 3 already counted, the next step tripped `converged-E`.
- **Fix:** reset `lm.small` on rollback (15d8f1a).
- **How to spot it next time:** a run whose stop line names a convergence reason but whose E equals a checkpoint's E. Check the rollback count in `logRun`.

## An LM trial loses a view because visible outline sat inside a long swallowtail (T3 view 14)

- **Symptom:** two T3 h = 30 trials lost view 14 with "1 arc ends without a matching start". The outline was valid up to s ≈ 0.7267 along the step and invalid after it.
- **Cause:** `keptPieces` hid everything between a tail's two crossings. This tail had 951 points and turned inward, so the corner-sign filter rightly kept it, but a 4.4 px arc inside it was visible. Only the run between the two cusps is always hidden.
  - The sudden switch at s ≈ 0.7267 came from `crossing`, whose reach is counted in loop points.
- **Fix:** when a tail's crossings are more than 2 merge basins apart, force only the cusp run hidden and let the depth test decide the rest (1e26868). Short tails are still hidden whole.
- **How to spot it next time:** a tail of hundreds of points in the `findTails` trace, with a piece of negative depth between its crossings. Fixture: `tests/assets/width_field/T3-view14-long-tail.json`.

## A study rerun reuses results computed from older inputs

- **Symptom:** after new R60 rounds at ac162b4, only the R60 rounds were computed. B30, Q60, B30b and the held-out scores were the previous run's, so the pick compared Q60 with the pre-R60 B60.
- **Cause:** results were cached by stage name only (`-B30`, `-Q60`, `-held-B60`), so a changed input was never noticed.
- **Fix:** `bandSolve` stores a digest of its start in `<key>.from` and solves afresh if it differs (247d921). The pick and score keys include their coefficients' digest. Old results are renamed `.stale` before the new digest is written, so an interrupted run can't find them again (fcf301d).
- **How to spot it next time:** a stage with no trial lines in the log, or the line "reusing a stored run whose start was not recorded". Any new cached stage needs its inputs' digest in its key.

## Fitting a field to a basis that contains it doesn't return the same field

- **Symptom:** B30 was exactly B60 refined, yet its fit at h = 60 came back 5e-4 px RMS off and 0.001 higher in E. It looked like a small gain only h = 30 could reach.
- **Cause:** the ridge in the normal equations. Near-null coefficients reach 3.7e5, so even a tiny ridge pulls them noticeably.
- **Fix:** `projection` (`tests/harness/coupling.ts`) fits only the difference from a known h = 60 field, with correction passes (fcf301d). Round trips are now within 4e-8 px.
- **How to spot it next time:** round-trip a field the basis represents exactly before reading anything into a fit's residual.

## The validity-edge diagnostic reports "generator refinement failed" at s = 0

- **Symptom:** `WF_STUDY=coupling-edge` on a stored T3 trial was invalid at its own start, which LM had accepted.
- **Cause:** the test always built T4 at h = 60, so T3's h = 30 coefficients were evaluated on the wrong shape and basis.
- **Fix:** `LOST=` now picks the scene and basis from its key, and a coefficient-count mismatch throws (67e93df).
- **How to spot it next time:** s = 0 is an accepted iterate, so it must be valid. If it isn't, suspect the setup before the outline code.

## A view gains a tiny arc whose ends match nothing, because a hidden point looks visible (T3)

- **Symptom:** LM trials on T3 lost views to "1 arc ends without a matching start". Past the edge there was an extra arc from 0.002 to 0.3 px long, or a corner was missing.
- **Cause:** `DiscUnion.refineMax` took plain gradient steps where the Hessian wasn't negative definite. On a shallow ridge they are about 0.01 px long, so it ran out of its 30 steps and returned a depth that was too low.
- **Fix:** steps scaled by 1/|λ| along the Hessian's eigenvectors, and a count of climbs that don't finish (`docs/plans/outline-failures.md`, fix 1).
- **How to spot it next time:** `ViewOutline.unfinished` > 0. Or restart the ascent from the maximum it reports: if f rises, it wasn't one. Fixture: `tests/assets/width_field/T3-ascent-P16a-b2-view6.json`.

## "refinement failed while trimming", or an arc that is slightly too long, near a saddle of the generator

- **Symptom:** a T3 view was lost with "refinement failed while trimming". Another was valid, but one arc was 0.66 px too long and its raw TV was 22 instead of 0.52.
- **Cause:** `traceGenerator` links mesh-edge crossings triangle by triangle. Where two branches pass within about a mesh edge of each other, it joined points of different branches, and `between` had no curve point to find between them.
- **Fix:** `relinkLoops` (`src/widthfield/general/relink.ts`) checks each link against the curve's direction ∇F × ∇c and walks along the exact curve from the points left without a successor (`docs/plans/outline-failures.md`, fix 2).
- **How to spot it next time:** `ViewOutline.relink`; `failed` > 0 away from exact symmetry means the loops are as traced. To check a suspicious outline, build it on a finer mesh (`surfaceMesh(shape, 1.1)`): the numbers should agree to about 9 digits.

## Disc union: a valid outline with an absurd TV, or a corner lost at a vanishing corner

- **Symptom:** a view is "valid" but its TV is 10³–10⁴ times its neighbours', from a stub arc a few px long between two corners on a smooth stretch. Or, nearby, "1 arc ends without a matching start" with one corner fewer than just before.
- **Cause:** `DiscUnion.maxima` skipped any candidate vertex within 3 mesh edges of a maximum already refined, as a copy. Two true maxima can be that close (the generator points of a corner about to vanish), so `depth` missed one and the trimming test misjudged hidden points.
- **Fix:** refine every candidate and drop copies only after refinement (outline-failures.md, fix 3). About 1.05–1.6× the cost per view.
- **How to spot it:** rebuild the view with a finer mesh for D only. If that changes the result, suspect `maxima`. When probing, change one quantity at a time: `basin()` (now `tailScale()`) was also the long-tail threshold, and scaling it confounded the first probe.

## A nearly tangent corner opens past an edge in s: "1 arc ends without a matching start" (T3 view 2)

- **Symptom:** 7 LM trials on P64a lost T3 view 2 at one corner, about (61, −47.2): valid with 1 arc and
  1 corner on one side of the edge, "1 arc ends without a matching start" with the end 0.3 px off on
  the other.
- **Cause:** the corner is nearly tangent (α ≈ 2e-3 rad). Along the overlap the partner's maximum isn't
  found (depth −margin), so the bisected end runs 0.3 px past the corner and needs `closeCorners`' re-cut.
  As the field moves, the re-cut's cover slides through the bracket's kept loop point X, whose depth
  crosses 0 while KEEP_TOL still keeps it. Past that, m ≤ 0 and the strict re-cut refused it.
- **Fix:** a second pass in `closeCorners` walks back from X along the run and re-cuts on the segment
  that holds the cover (`docs/plans/corner-closure.md`).
- **How to spot it next time:** build the view with `traceTails` and read the `closeCorners:` lines: a
  re-cut "m −1e-11 outside (0, 1)" with the cover about 1e-11 from the inside end is this case. The
  tool is `tests/width_field_corner_close.test.ts`. The lost cover itself is not fixed.
