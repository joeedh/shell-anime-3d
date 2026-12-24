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
  - So this plan scales the weight to the TV Gauss–Newton diagonal, and checks first that the
    penalty separates M16 from its members.

## The penalties

Both are quadratic, cᵀRc, through the solve's existing `penalty: { R, weight }` option. Both are
integrals over the surface, using the area samples (`sceneSetup`), normalised by the total area.
Both are intrinsic, so the ambient spline's off-surface freedom doesn't enter. A radial-derivative
penalty was rejected for that reason (`ambient.ts`).

- **D1, Dirichlet:** ∫ |Π∇w|² dA, with Π = I − nnᵀ. Zero only for constant w.
- **D2, surface Hessian (thin plate):** ∫ ‖Hess_S w‖²_F dA, with
  Hess_S w = Π (∇²w) Π − (n·∇w) S. Here S = Π ∇²F Π / |∇F| is the shape operator, from the
  implicit surface's jet (as in `surfaceCurvature`). Constant w is in its null space; a linear
  ambient w is not, on a curved surface, but costs only through the curvature term.
- **Code:** `src/widthfield/general/smoothness.ts`, `smoothnessPenalty(A, parts, surfaces, kind)`
  returns the P × P matrix R (P = 288, dense). Built once per scene and kind on the peer, and
  cached in the store under the digest of the samples and h.
- **Unit tests** (`tests/width_field_smoothness.test.ts`):
  - R is symmetric with no eigenvalue below −1e-12 of the largest.
  - R·1 = 0 for both (constant fields).
  - On a sphere of radius r, w = x: D1 = ∫(1 − x²/r²) dA = (8/3)πr² / (4πr²) = 2/3, and
    Hess_S x = −(x/r²) g, so D2 = ∫ 2x²/r⁴ dA / area = 2/(3r²). Checked against the matrix to 1%.

## Weight

- weight = μ · s, where s = median over coefficients of diag(M_TV) / diag(R), taken over the
  coefficients with diag(R) > 1e-12 of its largest.
  - M_TV is the TV-only Gauss–Newton matrix at the paint on P16a's views: `normalEquations` with λ = 0.
  - s is logged with the run, and the penalty's share of E is logged at each leg end.
- μ ∈ {0.1, 1, 10}.

## Step 0: does the penalty see what averaging removes? (scoring only, peer)

- Fields: the paint, M16 and its four members, S0–S3, the P64a rerun, A16 and A64 (12 fields with
  stored T scores at today's code). Read from the stores named in `averaged-restart.md`.
- For each, D1 and D2 (cᵀRc), beside its mean E on T. No outline work, so minutes.
- Reported: the 12 values, and the Spearman rank correlation of each penalty with T over the 11
  solved fields (the paint aside, since a penalty that is zero there trades off against TV).
- **Gate per penalty:** M16 must have a lower value than each of its four members. A penalty
  that fails runs no solves.
  - If both pass, run D2 (it leaves smooth gradients cheaper); if its Spearman is negative, run D1 instead.
  - If neither passes, stop and report.

## Runs (peer, `WF_OUT=out/width-field/smoothness`)

- **R arm:** three runs, `R01`, `R1`, `R10`, at μ = 0.1, 1 and 10. Each solves on P16a's views
  from the paint, with the same legs as S0 (b2, b3, restarts). S0 is P16a's set from the paint at
  today's code, so the runs differ from S0 only in the penalty.
- `Spec` gets `penalty?: { kind: "D1" | "D2"; mu: number }`. `SolveSettings` gets `penalty`,
  passed to `solveWidthField`; `legKey`'s digest takes kind and μ.
- At most two runs at a time on the peer (each worker peaks at about 2.1 GB).
- Trial each for 5 minutes first; logs line by line, checkpoints every 5 steps, as before.

## What decides

- **Pick μ on V, not T.** The chosen field of each R run is scored on V (already done by
  `choose`), and the run whose chosen field is lowest on V is "R*". T is reported for all three.
- **R* against S0–S3,** by the floored-sd rule of `averaged-restart.md`: log(R* / mean of S),
  "better" below −2 × 0.078, "worse" above +2 × 0.078, else "no different".
- **R* against M16:** the paired ratio over T views with its interval.
- **The gap:** each run's solve-view E against T E, beside S0's (4.206 → 6.289 for S0's
  chosen field; the exact S0 numbers come from its store).
- Validity: invalid T views beside every number; means over views valid in all compared fields.

### Predictions to falsify

- Some μ makes R* "better" than S0–S3.
- R* is at most 1.0 of M16 on T (point estimate).
- The solve-to-T ratio shrinks monotonically with μ.
- μ = 10 is past the optimum on T (otherwise the sweep is too narrow; that is reported, not extended without the user's word).

## Stop on V (secondary, after the runs)

- Every accepted step's field is in the store (`<leg>.c<n>`). Score on V every 10th accepted
  step of each leg, for S0 and R*, as learning curves.
- Reported: whether V bottoms out before the leg ends, and how much a stop at the V minimum would
  gain on T (one T score of that iterate per run).
- Cost: about 9 s per view, 64 V views, so about 10 min per iterate; about 10 iterates in all.

## Cost and order

- Step 0: under 30 min with R built. R itself: one pass over 429,648 samples at 125 ids each; measured in the trial.
- Runs: about 2.5 h each (A16 took 130 min), two at a time, so 5–8 h.
- Stop on V: about 2 h.
- Order: unit tests (local, one vitest process), step 0 (peer), runs (peer, after reporting the gate), stop on V.
