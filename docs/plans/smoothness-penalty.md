# A smoothness penalty against overfitting the solve views (T3)

## Why

- Solves overfit their solve views (`averaged-restart.md`, "Reading"):
  - A16 lowered E on its 16 solve views by 12.7% and raised it on T by 14% against its start, M16.
  - In stage 2 of `view-sets.md`, b3 lowered solve-view E by 9–15% and never helped V or T.
- Averaging four 16-view fields (M16) is the best T3 field so far: 0.880 of its members on T.
  Averaging removes what the members disagree on. A penalty that removes the same content during
  the solve might keep the gain without needing four runs.
- Lessons from `width-field-generalization.md`:
  - A penalty weight scaled to the data term's Hessian sat 6 orders below the TV curvature and did nothing.
  - A difference penalty "hardly separated bad from good fields".
  - So this plan sets the weight in units of E, and checks first that the penalty separates M16
    from its members better than plain shrinkage does.

## The penalties

All are quadratic, cᵀRc, through the solve's existing `penalty: { R, weight }` option. All are
integrals over the surface, using the area samples (`sceneSetup`), normalised by the total area.
All are intrinsic, so the ambient spline's off-surface freedom doesn't enter. A radial-derivative
penalty was rejected for that reason (`ambient.ts`).

- **D0, variance (control only, never solved with):** ∫ (w − w̄)² dA, with w̄ the area mean.
- **D1, Dirichlet:** ∫ |Π∇w|² dA, with Π = I − nnᵀ. Zero only for constant w.
- **D2, surface Hessian (thin plate):** ∫ ‖Hess_S w‖²_F dA, with
  Hess_S w = Π (∇²w) Π − (n·∇w) S. Here S = Π ∇²F Π / |∇F| is the shape operator, from the
  implicit surface's jet (as in `surfaceCurvature`). On T3 D2 is not much cheaper than D1 for a
  linear gradient: across a finger, a linear gradient costs as much in D2 as a 72 px wave would
  (pressure test). So D2 is not preferred on that ground; step 0 decides.
- **Step-0 code:** `tests/width_field_smoothness_study.test.ts` (`WF_STUDY=smoothness-0`).
- **Code:** `src/widthfield/general/smoothness.ts`, `smoothnessPenalty(A, parts, surfaces, kind)`
  returns the P × P matrix R (P = 288, dense). Built once per scene and kind on the peer, and
  cached in the store under the digest of the samples and h; R's own digest is logged.
- **Unit tests** (`tests/width_field_smoothness.test.ts`, on a sphere of radius 40 with h = 60):
  - R is symmetric with no eigenvalue below −1e-12 of the largest; R·1 = 0.
  - w = x: D1 = 2/3 and D2 = 2/(3r²).
  - w = x²: D2 = 8/3. This checks the sign of S (flipped, it gives 4.8).
  - w = F = |p|² − r² (zero on the surface): D1 = D2 = 0 to 1e-12 of D2(x²). This checks that
    the off-surface freedom doesn't enter.
  - Each through a fit on points within ±5 of the surface (the spline reproduces quadratics, off-surface derivatives included), to 1%.
  - The per-sample density (`smoothnessDensity`) sums to cᵀRc.

## Weight

- weight = μ · ΔTV_S0 / D(c_S0), where ΔTV_S0 is S0's fall in solve-view TV from the paint to its
  chosen field, and D(c_S0) its penalty value. At μ = 1 the penalty on S0's field equals what S0
  gained on its solve views. This needs S0's store, so it is fixed in step 0 and logged.
- μ ∈ {0.1, 1, 10}.
- The penalty's share of E is logged at every leg end, since the TV it competes with changes
  during the solve.

## Step 0: does the penalty see what averaging removes? (scoring only, peer)

- **Fields (13):** the paint, M16 and its four members, S0–S3, the P64a rerun, A16 and A64.
  Read from the stores named in `averaged-restart.md`, read-only and by name.
- For each: D0, D1 and D2, its mean E on T (whether the paint has a T score at today's code is
  checked in the store; scored if not), its area-mean width minus 8, and its non-constant RMS.
- **Gate per penalty (D1, D2):**
  - q(M16) < q(each member), and
  - its ratio q(M16) / mean q(members) is at most 0.8 of D0's ratio (better than shrinkage), and
  - q(A16) > q(M16) and q(A64) > q(M16): the solves from M16 that got worse on T must have raised it.
- If both pass, run the one with the lower ratio to D0's. If neither passes, stop and report.
- **Descriptive only:** Spearman rank correlation of each penalty with T, with S0–S3 and P16a
  collapsed into one point (they are near copies); where D1 and D2 sit, by nearest part (palm,
  finger 1, finger 2) for M16 and its members.

## Runs (peer, `WF_OUT=out/width-field/smoothness`)

- **R arm:** three runs, `R01`, `R1`, `R10`, at μ = 0.1, 1 and 10. Each solves on P16a's views
  from the paint, with the same legs as S0 (b2, b3, restarts).
- **Reproduction trial:** a 5-minute run with μ = 0 must reproduce S0's first logged step
  energies (LM is deterministic). If not, the code drifted since S0, and that is reported first.
- **Code:**
  - `Arm` gets `"R"`. `Spec` gets `penalty?: { kind: "D1" | "D2"; mu: number }`.
  - `SolveSettings` gets `penalty?: { R: Float64Array; weight: number; digest: string }`, passed to
    `solveWidthField`.
  - `legKey` appends the weight and R's digest to its digest only when a penalty is set, so
    every existing key is unchanged. `storedLeg` builds the same settings.
- At most two runs at a time on the peer (each worker peaks at about 2.1 GB); free memory is checked first.
- Trial each for 5 minutes first; logs line by line, checkpoints every 5 steps, as before.

## What decides

- **Pick μ on V, not T.** The chosen field of each R run is scored on V (done by `choose`), and
  the run whose chosen field is lowest on V is "R*". T is reported for all three.
- **R* against S0–S3,** by the floored-sd rule of `averaged-restart.md`: log(R* / mean of S),
  "better" below −2 × 0.078, "worse" above +2 × 0.078, else "no different". This rule has low
  power (a real 10% gain reads "no different"), so beside it:
- **R* against S0:** the paired ratio over T views, with its interval (same views, same start).
- **R* against M16:** the paired ratio over T views with its interval.
- **Transfer from the paint:** for every run and S0,
  log(E_solve,end / E_solve,paint) against log(E_T,end / E_T,paint). The solve-to-T ratio alone
  falls back to the paint's at large μ whatever generalises.
- **Shift against shape:** area-mean width minus 8 and non-constant RMS beside every T number, so
  a gain from a uniform width shift is visible.
- Validity: invalid T views beside every number; means over views valid in all compared fields.
- The analysis names every store it reads and reads them read-only; S0's numbers come from its store.

### Predictions to falsify

- Some μ makes R* "better" than S0–S3, or its paired ratio to S0 is below 1 with the interval below 1.
- R* is at most 1.0 of M16 on T (point estimate).
- The T change from the paint improves on S0's for R*, while its solve-view change is smaller.
- μ = 10 is past the optimum on T (otherwise the sweep is too narrow; that is reported, not
  extended without the user's word).

## Stop on V (secondary, after the runs)

- Every accepted step's field is in the store (`<leg>.c<n>`). Score on V every 10th accepted
  step of each leg, for S0 and R*, as learning curves. Iterates discarded by a rollback are skipped.
- Reported: whether V bottoms out before the leg ends, and how much a stop at the V minimum would
  gain on T (one T score of that iterate per run).
- Cost: about 10 min per iterate on 64 V views, up to 12 iterates, plus 2 T scores: about 3 h.

## Cost and order

- R: seconds to minutes. Step 0: under 1 h.
- Runs: about 2.5 h each (S0 took 139 min), two at a time, so 5–8 h.
- Stop on V: about 3 h.
- Order: unit tests (local, one vitest process), step 0 (peer, then report the gate to the user),
  runs (peer), stop on V.

## Pressure test (2026-12-24)

A fresh subagent got the first version and the code, without access to the stored fields. It
checked D1 and D2 point by point and through the spline on spheres and ellipsoids.

| Claim in the first version                                | Verdict                     | Change                                                                       |
| --------------------------------------------------------- | --------------------------- | ---------------------------------------------------------------------------- |
| D1, D2 formulas and the sphere values                     | Survived (exact to 1e-14)   | None                                                                         |
| The unit tests check D2                                   | Broke (sign of S unseen)    | Added w = x² and w = F tests                                                 |
| The penalty is intrinsic                                  | Survived                    | None                                                                         |
| D2 leaves smooth gradients cheap                          | Broke on T3                 | Reason dropped; step 0 picks the penalty                                     |
| Scaling by the TV Gauss–Newton diagonal gives μ a meaning | At risk (IRLS weights move) | Weight in units of S0's TV gain                                              |
| Gate "M16 below each member" is informative               | At risk (near trivial)      | D0 control, ratio test against it, and A16/A64 above M16                     |
| Spearman chooses D1 or D2                                 | Broke (about 7 points)      | Descriptive only, S runs collapsed                                           |
| 12 fields                                                 | Broke (13)                  | Fixed                                                                        |
| Runs differ from S0 only in the penalty                   | At risk                     | μ = 0 reproduction trial                                                     |
| Band, active set, LM with the penalty                     | Survived                    | None                                                                         |
| Keys with kind and μ                                      | At risk (silent mix)        | Weight and R digest in the key, only when set                                |
| S0's gap 4.206 → 6.289                                    | Broke (4.206 is A16's)      | Numbers from S0's store                                                      |
| Floored-sd rule supports the predictions                  | Survived, low power         | Added the paired ratio against S0                                            |
| Solve-to-T ratio shrinks with μ                           | Broke (holds trivially)     | Measured as change from the paint                                            |
| Stop-on-V cost about 2 h                                  | At risk                     | 3 h, rolled-back iterates skipped                                            |
| The analysis can read the other stores                    | At risk                     | Named, read-only reads                                                       |
| Failure scenario: a uniform width shift wins on T         | New                         | Mean width and non-constant RMS reported                                     |
