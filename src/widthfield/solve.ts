import { shBasis } from "./basis";
import type { Basis } from "./basis";
import type { OutlineModel, ViewRows } from "./model";
import { unionSupportCurve } from "./outline";
import type { OrthoView, RadialShape, SearchOptions, V3, WidthField } from "./outline";
import { curveTV, supportModel } from "./support_model";
import type { Derivatives } from "./support_model";
import { boundedStep } from "./solve/active_set";
import type { BoundedStep } from "./solve/active_set";
import { checkView } from "./validity";

export { curveTV, dkJacobian, periodicDerivatives } from "./support_model";
export type { Derivatives } from "./support_model";

/**
 * M1 of docs/plans/width-field-m1.md: solve for the coefficients c of a width field
 * w(p) = Σ c_j b_j(p), minimizing
 *
 *   E(c) = mean_v TV_v(c) + λ · mean_s (w(s) − w_paint(s))²,
 *
 * TV_v = Σ_i |Δκ'_i| over view v's outline samples. The outline model (`OutlineModel`) builds,
 * checks and linearizes each view: the support-function model on radial shapes by default
 * (`support_model.ts`), or the general model on implicit surfaces (`general/solve_model.ts`).
 * The data mean is weighted when the samples carry weights (area-weighted surface samples).
 *
 * Gauss–Newton with IRLS. The model gives Δκ'_i ≈ r_i + aᵢ·δc; the TV differences get weights
 * u_i = 1/(|r_i| + ε_tv), and the step solves the dense normal equations
 *
 *   (mean_v AᵥᵀUᵥAᵥ + 2λ BᵀWB/S) δc = −(mean_v (AᵥᵀUᵥ rᵥ + gᵥ) + 2λ BᵀW(Bc − p)/S),
 *
 * with gᵥ a term of the view's TV linear in δc (the general model's corner motion).
 *
 * The line search is on the true E with warm-started outlines. A full check of every view runs
 * every `checkEvery` steps and at the end; a failure rolls back to the last checked iterate and
 * halves the step limit. A view whose topology (arcs and corners) changes more than
 * `topologyLimit` (3) times is dropped from the solve.
 *
 * The basis is any `Basis` (spherical harmonics up to L by default, or the vertex basis).
 * `derivatives: "local"` replaces the spectral derivatives by finite differences, which do
 * not inflate the κ' jumps a vertex field has (spectral TV of a jump grows like log N).
 */

export interface SolveProblem {
  shape: RadialShape;
  paint: WidthField;
  views: OrthoView[];
  /** Unit directions of the data samples; the paint is evaluated at the surface point. */
  dataDirs: V3[];
}

/** A problem on any surface: data samples are points with weights, and the model is given. */
export interface SampledProblem {
  paint: WidthField;
  views: OrthoView[];
  samples: { p: V3[]; weight: ArrayLike<number> };
  model: (basis: Basis, opt: SolveOptions) => OutlineModel;
}

export interface SolveOptions {
  /** Harmonic degree, used when no basis is given. */
  L: number;
  basis?: Basis;
  lambda: number;
  derivatives: Derivatives;
  /** Spectral tail tolerance of the validity check (see `CheckOptions`). */
  tailTol: number;
  wMin: number;
  search: SearchOptions;
  /** Length scale (px) for the validity tolerances. */
  scale: number;
  maxIter: number;
  checkEvery: number;
  tolE: number;
  /** Stop when the step's RMS width change over the data samples is below this (px). */
  tolStep: number;
  startN: number;
  maxN: number;
  insideSamples: number;
  /** Lower bound on N per view, for bases whose TV needs a resolved grid. */
  minN?: number;
  /** Start coefficients; default the paint's least-squares projection. */
  start?: Float64Array;
  /** Adds `weight · cᵀRc` to E (R is P × P, symmetric positive semidefinite). */
  penalty?: { R: Float64Array; weight: number };
  /**
   * Adds `ridge · d̄ · ‖c − start‖²` to E, where d̄ is the mean diagonal of the data term's
   * Hessian 2λBᵀB/S. Needed when BᵀB is singular (the atlas basis).
   */
  ridge?: number;
  /**
   * Levenberg–Marquardt damping: adds `damping · max diag(M)` to the step matrix only, not to
   * E. For bases with a null space E does not see (the ambient spline), whose directions then
   * get no gradient and do not move, while the Cholesky stays well conditioned.
   */
  damping?: number;
  /**
   * Solve each step as a QP with the data samples' bounds as inequalities (`boundedStep` in
   * `solve/active_set.ts`), instead of only backtracking. Changes the step, not E. Without
   * it, a few samples at the bound cut every step short, and the solve stops on `converged-E`
   * far from the optimum.
   */
  activeSet?: boolean;
  /**
   * A band around the paint: each data sample's width is held within
   * [max(wMin, paint − band), paint + band] (px). Without it the bounds are [wMin, ∞).
   * The start must be inside the band.
   */
  band?: number;
  /**
   * Levenberg–Marquardt steps instead of a line search along the Gauss–Newton step: the
   * damping μ·diag(M) (Marquardt's scaling, μ starting at 1e-3) adapts to the gain ratio
   * (Nielsen). Where the Gauss–Newton step is a poor model, the line search can only accept a tiny step,
   * and the solve then stops on `converged-E` while E can still fall; LM turns the step
   * toward −∇E instead. `damping` still applies underneath.
   */
  lm?: boolean;
  /**
   * `save` is called after every successful grid check with the state needed to continue from
   * there. A solve given `resume` (a saved state, same problem and options) continues from it
   * and gives the same result as the uninterrupted solve.
   */
  checkpoint?: { save?: (s: SolveCheckpoint) => void; resume?: SolveCheckpoint };
  /** Keep the coefficients of every accepted iterate (`SolveResult.iterates`). */
  keepIterates?: boolean;
  /**
   * Drop a view after its topology (arcs and corners) changes more than this many times;
   * default 3. Infinity keeps every view: for the blurred metric, which is continuous through
   * births and jumps only by a corner's priced cost at contacts.
   */
  topologyLimit?: number;
  /** Called after every accepted step, for progress logs. */
  onStep?: (it: number, step: SolveStep, c: Float64Array) => void;
  /**
   * Called after every LM trial, accepted or not. `outcome` says why a trial failed: a view's
   * tracking was lost (`lost`, with how many views), a sample left its bounds (`bounds`), or E
   * did not go down (`higher`). `E` is the trial's E when it was evaluated.
   */
  onTrial?: (trial: LMTrial) => void;
}

/** One Levenberg–Marquardt trial, for `SolveOptions.onTrial`. */
export interface LMTrial {
  it: number;
  trial: number;
  mu: number;
  /** E at the start of the step. */
  from: number;
  outcome: "accepted" | "lost" | "bounds" | "higher";
  lost: number;
  /** The lost views (indices into the problem's views) and why, when the model says. */
  lostViews: { view: number; reason?: string }[];
  E?: number;
  predicted: number;
  gain?: number;
  /** The coefficients at the step's start, and at the trial (the last halving tried). */
  start: Float64Array;
  c?: Float64Array;
}

/** A solve's state at a grid check; plain data, so it survives JSON. */
export interface SolveCheckpoint {
  c: number[];
  /** Kept views: index into the problem's views, and the model's key (N). */
  views: { index: number; N: number }[];
  dropped: number[];
  /** The next iteration to run. */
  it: number;
  accepted: number;
  rollbacks: number;
  stepLimit: number;
  /** The Levenberg–Marquardt state (`lm`); absent in checkpoints from before it. */
  lm?: { mu: number; nu: number; small?: number };
  /** The last bounded step's held samples, which the next step tries first (`activeSet`). */
  warm?: number[];
  history: SolveStep[];
  /** Topology changes so far per view index, and the views dropped for them. */
  topology?: { changes: [number, number][]; dropped: number[] };
}

export const SOLVE_DEFAULTS: Omit<SolveOptions, "L" | "lambda"> = {
  derivatives: "spectral",
  tailTol: 1e-10,
  wMin: 1,
  search: { span: 0.8, betaMax: 1.3, gridPsi: 25, gridBeta: 41 },
  scale: 100,
  maxIter: 60,
  checkEvery: 5,
  tolE: 1e-5,
  tolStep: 1e-3,
  startN: 256,
  maxN: 2048,
  insideSamples: 8,
};

export interface SolveStep {
  E: number;
  tv: number;
  data: number;
  t: number;
  stepRms: number;
  /** The accepted trial's bounded step (`activeSet`): iterations, samples held, seconds. */
  bounded?: Pick<BoundedStep, "status" | "iterations" | "scans" | "atLo" | "atHi" | "kkt" | "fallback"> & {
    seconds: number;
  };
}

export interface SolveResult {
  coeffs: Float64Array;
  start: Float64Array;
  E: number;
  tv: number;
  /** mean_s (w − w_paint)². */
  data: number;
  iterations: number;
  stop:
    "converged-E" | "converged-step" | "max-iterations" | "line-search" | "check-failed" | "too-many-invalid";
  /** Indices of views dropped because they were invalid at the start. */
  dropped: number[];
  /** Indices of views dropped later, for changing topology more than 3 times. */
  topologyDropped: number[];
  /** Topology changes so far per view index, as [view, changes]. */
  topologyChanges: [number, number][];
  /** N per kept view (the model's key). */
  Ns: number[];
  history: SolveStep[];
  rollbacks: number;
  /** The coefficients at the start and after every accepted step (`keepIterates`). */
  iterates?: Float64Array[];
}

interface ViewState {
  index: number;
  view: OrthoView;
  s: unknown;
}

/** Dense Cholesky solve of the symmetric positive definite system M x = b (M is P × P). */
export function choleskySolve(M: Float64Array, b: Float64Array, P: number) {
  const Lc = new Float64Array(P * P);
  for (let i = 0; i < P; i++) {
    for (let j = 0; j <= i; j++) {
      let s = M[i * P + j];
      for (let k = 0; k < j; k++) s -= Lc[i * P + k] * Lc[j * P + k];
      if (i === j) {
        if (!(s > 0)) throw new Error(`choleskySolve: not positive definite at ${i} (${s})`);
        Lc[i * P + i] = Math.sqrt(s);
      } else Lc[i * P + j] = s / Lc[j * P + j];
    }
  }
  const x = Float64Array.from(b);
  for (let i = 0; i < P; i++) {
    for (let k = 0; k < i; k++) x[i] -= Lc[i * P + k] * x[k];
    x[i] /= Lc[i * P + i];
  }
  for (let i = P - 1; i >= 0; i--) {
    for (let k = i + 1; k < P; k++) x[i] -= Lc[k * P + i] * x[k];
    x[i] /= Lc[i * P + i];
  }
  return x;
}

/**
 * The data side: the basis's sparse rows at the data samples, the paint values, BᵀWB, and (with
 * `project`) the least-squares start, the paint's projection onto the basis. Sample weights are
 * scaled to mean 1; `W` is their sum (S when unweighted).
 */
export function dataTerm(problem: SolveProblem | SampledProblem, basis: Basis, project = true) {
  const P = basis.P;
  const pts: V3[] =
    "samples" in problem
      ? problem.samples.p
      : problem.dataDirs.map((d) => {
          const r = problem.shape(d);
          return [d[0] * r, d[1] * r, d[2] * r];
        });
  const S = pts.length;
  let wt: Float64Array | undefined;
  if ("samples" in problem) {
    let sum = 0;
    for (let s = 0; s < S; s++) sum += problem.samples.weight[s];
    wt = Float64Array.from(problem.samples.weight, (x) => (x * S) / sum);
  }
  const rows: { ids: Int32Array; w: Float64Array }[] = [];
  const paint = new Float64Array(S);
  pts.forEach((p, s) => {
    const { ids, w } = basis.weights(p);
    rows.push({ ids: Int32Array.from(ids), w: Float64Array.from(w) });
    paint[s] = problem.paint(p);
  });
  // ws = 1 multiplies exactly, so unweighted problems keep their numbers bit for bit
  let W = 0;
  const BtB = new Float64Array(P * P),
    Btp = new Float64Array(P);
  for (let s = 0; s < S; s++) {
    const { ids, w } = rows[s];
    const ws = wt ? wt[s] : 1;
    W += ws;
    for (let a = 0; a < ids.length; a++) {
      Btp[ids[a]] += ws * w[a] * paint[s];
      for (let b = 0; b < ids.length; b++) BtB[ids[a] * P + ids[b]] += ws * w[a] * w[b];
    }
  }
  if (!wt) W = S;
  return { rows, paint, BtB, S, W, wt, P, project: project ? choleskySolve(BtB, Btp, P) : undefined };
}

/** The field's values at the data samples. */
export function dataWidths(data: ReturnType<typeof dataTerm>, c: ArrayLike<number>) {
  const w = new Float64Array(data.S);
  for (let s = 0; s < data.S; s++) {
    const { ids, w: b } = data.rows[s];
    let v = 0;
    for (let k = 0; k < ids.length; k++) v += b[k] * c[ids[k]];
    w[s] = v;
  }
  return w;
}

/** How far outside its bounds a data sample's width may be and still count as inside (px). */
const BOUND_TOL = 1e-9;

type Options = Partial<SolveOptions> & Pick<SolveOptions, "L" | "lambda">;

/** Everything a solve or a single step needs: options, basis, model, data, E and the system. */
function setup(problem: SolveProblem | SampledProblem, options: Options) {
  const opt: SolveOptions = { ...SOLVE_DEFAULTS, ...options };
  const { lambda } = opt;
  const basis = opt.basis ?? shBasis(opt.L);
  const N0 = Math.max(opt.startN, opt.minN ?? 0),
    maxN = Math.max(opt.maxN, opt.minN ?? 0);
  const model: OutlineModel =
    "samples" in problem
      ? problem.model(basis, opt)
      : (supportModel({ ...opt, shape: problem.shape, basis, startN: N0, maxN }) as OutlineModel);
  const data = dataTerm(problem, basis, !opt.start);
  const { paint, BtB, S, W, wt, P } = data;
  let meanDiag = 0;
  for (let a = 0; a < P; a++) meanDiag += (2 * lambda * BtB[a * P + a]) / W / P;
  const ridge = (opt.ridge ?? 0) * meanDiag;
  const pen = opt.penalty;
  const start = opt.start ?? data.project!;
  /** The penalty and ridge terms of E, and (with g) their gradient. */
  const extra = (c: Float64Array, g?: Float64Array) => {
    let e = 0;
    if (pen) {
      for (let a = 0; a < P; a++) {
        let rc = 0;
        for (let b = 0; b < P; b++) rc += pen.R[a * P + b] * c[b];
        e += pen.weight * c[a] * rc;
        if (g) g[a] += 2 * pen.weight * rc;
      }
    }
    if (ridge > 0) {
      for (let a = 0; a < P; a++) {
        e += ridge * (c[a] - start[a]) ** 2;
        if (g) g[a] += 2 * ridge * (c[a] - start[a]);
      }
    }
    return e;
  };
  const widths = (c: Float64Array) => dataWidths(data, c);
  const dataValue = (w: Float64Array) => {
    let e = 0;
    for (let s = 0; s < S; s++) e += (wt ? wt[s] : 1) * (w[s] - paint[s]) ** 2;
    return e / W;
  };
  // per-sample bounds on the width: [wMin, ∞), or the band around the paint
  const lo = Float64Array.from(paint, (x) =>
    opt.band === undefined ? opt.wMin : Math.max(opt.wMin, x - opt.band),
  );
  const hi = Float64Array.from(paint, (x) => (opt.band === undefined ? Infinity : x + opt.band));
  const evaluate = (sts: ViewState[], w: Float64Array, c: Float64Array) => {
    let tv = 0;
    for (const st of sts) tv += model.tv(st.s);
    tv /= sts.length;
    const d = dataValue(w);
    let wLow = Infinity,
      viol = 0;
    for (let s = 0; s < S; s++) {
      wLow = Math.min(wLow, w[s]);
      viol = Math.max(viol, lo[s] - w[s], w[s] - hi[s]);
    }
    return { E: tv + lambda * d + extra(c), tv, data: d, wLow, viol };
  };
  /** The undamped normal equations M δ = rhs at c (states and widths at c). */
  const system = (states: ViewState[], c: Float64Array, w: Float64Array) => {
    const M = new Float64Array(P * P),
      rhs = new Float64Array(P);
    for (const st of states) addRows(model.linearize(st.s), states.length, M, rhs, P);
    for (let s = 0; s < S; s++) {
      const { ids, w: b } = data.rows[s];
      const res = w[s] - paint[s];
      const ws = wt ? wt[s] : 1;
      for (let k = 0; k < ids.length; k++) rhs[ids[k]] -= (2 * lambda * ws * b[k] * res) / W;
    }
    for (let a = 0; a < P * P; a++) M[a] += (2 * lambda * BtB[a]) / W;
    if (pen || ridge > 0) {
      const g = new Float64Array(P);
      extra(c, g);
      for (let a = 0; a < P; a++) rhs[a] -= g[a];
      if (pen) for (let a = 0; a < P * P; a++) M[a] += 2 * pen.weight * pen.R[a];
      for (let a = 0; a < P; a++) M[a * P + a] += 2 * ridge;
    }
    return { M, rhs };
  };
  return { opt, basis, model, data, P, S, W, wt, start, N0, maxN, widths, evaluate, system, lo, hi };
}

/** One view's IRLS rows added to the normal equations (weights 1/(|r| + ε)/nViews). */
function addRows(rows: ViewRows, nViews: number, M: Float64Array, rhs: Float64Array, P: number) {
  const { r } = rows;
  const n = r.length;
  const absr = Array.from(r, Math.abs).sort((a, b) => a - b);
  const eps = Math.max(1e-3 * absr[n >> 1], 1e-30);
  if (rows.dense) {
    const { A, cols } = rows.dense;
    const nc = cols.length;
    for (let i = 0; i < n; i++) {
      const u = 1 / (Math.abs(r[i]) + eps) / nViews;
      const row = i * nc;
      for (let a = 0; a < nc; a++) {
        const ua = u * A[row + a];
        if (ua === 0) continue;
        const ca = cols[a] * P;
        rhs[cols[a]] -= ua * r[i];
        for (let b = 0; b < nc; b++) M[ca + cols[b]] += ua * A[row + b];
      }
    }
  }
  if (rows.sparse) {
    const { ptr, ids, val } = rows.sparse;
    for (let i = 0; i < n; i++) {
      const u = 1 / (Math.abs(r[i]) + eps) / nViews;
      for (let a = ptr[i]; a < ptr[i + 1]; a++) {
        const ua = u * val[a];
        const ca = ids[a] * P;
        rhs[ids[a]] -= ua * r[i];
        for (let b = ptr[i]; b < ptr[i + 1]; b++) M[ca + ids[b]] += ua * val[b];
      }
    }
  }
  if (rows.linear)
    for (let k = 0; k < rows.linear.ids.length; k++) rhs[rows.linear.ids[k]] -= rows.linear.val[k] / nViews;
}

/**
 * The objective and the undamped normal equations at c, for diagnostics and for comparing
 * models: E and its parts, the views' states (views invalid at c are left out and counted), M
 * and rhs, and `at`, which scores other coefficients by warm starts from these states (a view
 * whose warm start fails scores NaN and leaves E undefined).
 */
export function normalEquations(problem: SolveProblem | SampledProblem, options: Options, c: Float64Array) {
  const z = setup(problem, options);
  const f = z.model.field(c);
  const states: ViewState[] = [];
  let invalid = 0;
  problem.views.forEach((view, index) => {
    const s = z.model.start(f, view);
    if (s) states.push({ index, view, s });
    else invalid++;
  });
  const w = z.widths(c);
  const cur = z.evaluate(states, w, c);
  const { M, rhs } = z.system(states, c, w);
  const at = (c2: Float64Array) => {
    const f2 = z.model.field(c2);
    const next: ViewState[] = [];
    const tvs = states.map((st) => {
      const s = z.model.warm(f2, st.s);
      if (!s) return NaN;
      next.push({ ...st, s });
      return z.model.tv(s);
    });
    const failed = states.length - next.length;
    const e = failed ? undefined : z.evaluate(next, z.widths(c2), c2);
    return { E: e?.E, wLow: e?.wLow, tvs, failed };
  };
  return { ...cur, P: z.P, M, rhs, damping: z.opt.damping ?? 0, model: z.model, states, invalid, at };
}

/** A step from normal equations: (M + damping·max diag M + μ·diag M) δ = rhs, and the E its quadratic model predicts at c + δ. */
export function dampedStep(ne: ReturnType<typeof normalEquations>, mu = 0) {
  const { M, rhs, P } = ne;
  let mx = 0;
  for (let a = 0; a < P; a++) mx = Math.max(mx, M[a * P + a]);
  const Md = Float64Array.from(M);
  for (let a = 0; a < P; a++) Md[a * P + a] += ne.damping * mx + mu * M[a * P + a];
  const delta = choleskySolve(Md, rhs, P);
  let g = 0,
    q = 0;
  for (let a = 0; a < P; a++) {
    g += rhs[a] * delta[a];
    let row = 0;
    for (let k = 0; k < P; k++) row += M[a * P + k] * delta[k];
    q += delta[a] * row;
  }
  return { delta, predicted: ne.E - (g - 0.5 * q) };
}

/**
 * The undamped Gauss–Newton step at c, for comparing models: E at c, the step δ (with the
 * options' damping and ridge, no line search), and the E its quadratic model predicts at c + δ.
 * Views invalid at c are left out and counted.
 */
export function gaussNewtonStep(problem: SolveProblem | SampledProblem, options: Options, c: Float64Array) {
  const ne = normalEquations(problem, options, c);
  const { delta, predicted } = dampedStep(ne);
  return { E: ne.E, tv: ne.tv, data: ne.data, delta, predicted, invalid: ne.invalid };
}

export function solveWidthField(problem: SolveProblem | SampledProblem, options: Options): SolveResult {
  const z = setup(problem, options);
  const { opt, model, data, P, S, W, wt, start, widths, evaluate, lo, hi } = z;
  const resume = opt.checkpoint?.resume;
  let c: Float64Array = Float64Array.from(resume ? resume.c : start);
  const dropped: number[] = resume ? [...resume.dropped] : [];
  const topoDropped: number[] = resume?.topology ? [...resume.topology.dropped] : [];
  const topoChanges = new Map<number, number>(resume?.topology?.changes ?? []);
  let states: ViewState[] = [];
  let fCur = model.field(c);
  if (resume) {
    // the saved iterate passed its check, so the same check at the same key rebuilds its states
    for (const { index, N } of resume.views) {
      const view = problem.views[index];
      states.push({ index, view, s: model.restore(fCur, view, N) });
    }
  } else {
    problem.views.forEach((view, index) => {
      const s = model.start(fCur, view);
      if (s) states.push({ index, view, s });
      else dropped.push(index);
    });
  }
  const topo = new Map(states.map((st) => [st.index, model.topology(st.s)]));
  const iterates = opt.keepIterates ? [Float64Array.from(c)] : undefined;
  const result = (stop: SolveResult["stop"], extra: Partial<SolveResult> = {}): SolveResult => ({
    coeffs: c,
    start,
    E: NaN,
    tv: NaN,
    data: NaN,
    iterations: 0,
    stop,
    dropped,
    topologyDropped: topoDropped,
    topologyChanges: [...topoChanges],
    Ns: states.map((s) => model.key(s.s)),
    history: [],
    rollbacks: 0,
    iterates,
    ...extra,
  });
  if (dropped.length > problem.views.length / 4) return result("too-many-invalid");

  let w: Float64Array = widths(c);
  let cur = evaluate(states, w, c);
  let checked = { c: Float64Array.from(c), states, cur, f: fCur };
  let stepLimit = resume?.stepLimit ?? 1;
  const lm = { mu: resume?.lm?.mu ?? 1e-3, nu: resume?.lm?.nu ?? 2, small: resume?.lm?.small ?? 0 };
  let accepted = resume?.accepted ?? 0,
    rollbacks = resume?.rollbacks ?? 0;
  const history: SolveStep[] = resume
    ? resume.history.map((h) => ({ ...h }))
    : [{ E: cur.E, tv: cur.tv, data: cur.data, t: 0, stepRms: 0 }];
  let stop: SolveResult["stop"] = "max-iterations";
  // the last bounded step's active samples, tried first by the next
  let warmHeld: number[] = resume?.warm ? [...resume.warm] : [];

  for (let it = resume?.it ?? 0; it < opt.maxIter; it++) {
    const { M, rhs } = z.system(states, c, w);
    let mx = 0;
    for (let a = 0; a < P; a++) mx = Math.max(mx, M[a * P + a]);
    if (opt.damping) for (let a = 0; a < P; a++) M[a * P + a] += opt.damping * mx;

    let lastBounded: SolveStep["bounded"];
    const bounded = (Ms: Float64Array) => {
      const b = boundedStep(Ms, rhs, data.rows, w, lo, hi, P, { warm: warmHeld });
      const { status, iterations, scans, atLo, atHi, kkt, fallback } = b;
      lastBounded = { status, iterations, scans, atLo, atHi, kkt, fallback, seconds: b.time.total };
      warmHeld = b.held;
      return b;
    };
    // line search on the true objective, along δ from the (damped) step matrix
    type Next = { c: Float64Array; states: ViewState[]; w: Float64Array; cur: typeof cur; f: unknown };
    // `why`/`lost`/`E` describe the last halving tried, for the trial log
    const search = (delta: Float64Array, halvings: number) => {
      let t = stepLimit;
      let why: LMTrial["outcome"] = "higher",
        lost = 0,
        lostViews: LMTrial["lostViews"] = [],
        E: number | undefined,
        tried: Float64Array | undefined;
      for (let k = 0; k < halvings; k++, t /= 2) {
        const cNew = c.map((v, j) => v + t * delta[j]);
        tried = cNew;
        const wNew = widths(cNew);
        const f = model.field(cNew);
        const sNew: ViewState[] = [];
        lost = 0;
        lostViews = [];
        for (const st of states) {
          const s = model.warm(f, st.s);
          if (!s) {
            if (opt.onTrial) lostViews.push({ view: st.index, reason: model.reason?.(f, st.s) });
            // with a trial log, count every lost view; without one, stop at the first
            lost++;
            if (!opt.onTrial) break;
            continue;
          }
          sNew.push({ ...st, s });
        }
        if (lost) {
          why = "lost";
          E = undefined;
          continue;
        }
        const e = evaluate(sNew, wNew, cNew);
        E = e.E;
        why = e.viol > BOUND_TOL ? "bounds" : "higher";
        if (e.viol <= BOUND_TOL && e.E < cur.E)
          return {
            next: { c: cNew, states: sNew, w: wNew, cur: e, f } as Next,
            t,
            why,
            lost,
            lostViews,
            E,
            tried,
          };
      }
      return { next: undefined, t, why, lost, lostViews, E, tried };
    };
    let next: Next | undefined,
      t = stepLimit;
    if (!opt.lm) {
      const delta = opt.activeSet ? bounded(M).delta : choleskySolve(M, rhs, P);
      ({ next, t } = search(delta, 30));
    } else {
      // Levenberg–Marquardt (Nielsen 1999): one trial per damping, μ from the gain ratio of
      // actual to predicted decrease. pred = t·rhsᵀδ − ½t²·δᵀMδ for the undamped model.
      for (let trial = 0; trial < 40 && !next; trial++) {
        const Md = Float64Array.from(M);
        for (let a = 0; a < P; a++) Md[a * P + a] += lm.mu * M[a * P + a];
        const delta = opt.activeSet ? bounded(Md).delta : choleskySolve(Md, rhs, P);
        let g = 0,
          q = 0;
        for (let a = 0; a < P; a++) {
          g += rhs[a] * delta[a];
          let row = 0;
          for (let k = 0; k < P; k++) row += M[a * P + k] * delta[k];
          q += delta[a] * row;
        }
        const pred = t * g - 0.5 * t * t * q;
        const r = search(delta, 1);
        const gain = r.next ? (cur.E - r.next.cur.E) / pred : -1;
        opt.onTrial?.({
          it,
          trial,
          mu: lm.mu,
          from: cur.E,
          outcome: r.next && gain > 0 ? "accepted" : r.why,
          lost: r.lost,
          lostViews: r.lostViews,
          E: r.E,
          predicted: pred,
          gain: r.next ? gain : undefined,
          start: c,
          c: r.tried,
        });
        if (r.next && gain > 0) {
          next = r.next;
          lm.mu *= Math.max(1 / 3, 1 - (2 * gain - 1) ** 3);
          lm.nu = 2;
        } else {
          lm.mu *= lm.nu;
          lm.nu *= 2;
        }
      }
    }
    if (!next) {
      stop = "line-search";
      break;
    }
    let stepRms = 0;
    for (let s = 0; s < S; s++) stepRms += (wt ? wt[s] : 1) * (next.w[s] - w[s]) ** 2;
    stepRms = Math.sqrt(stepRms / W);
    const relDrop = (cur.E - next.cur.E) / Math.abs(cur.E);
    c = next.c;
    states = next.states;
    w = next.w;
    cur = next.cur;
    fCur = next.f;
    accepted++;
    // a view whose arcs and corners change more than 3 times is dropped
    let drop = false;
    for (const st of states) {
      const tp = model.topology(st.s);
      if (tp === topo.get(st.index)) continue;
      topo.set(st.index, tp);
      const n = (topoChanges.get(st.index) ?? 0) + 1;
      topoChanges.set(st.index, n);
      if (n > (opt.topologyLimit ?? 3)) {
        topoDropped.push(st.index);
        drop = true;
      }
    }
    if (drop) {
      states = states.filter((st) => !topoDropped.includes(st.index));
      cur = evaluate(states, w, c);
    }
    history.push({ E: cur.E, tv: cur.tv, data: cur.data, t, stepRms, bounded: lastBounded });
    iterates?.push(Float64Array.from(c));
    opt.onStep?.(it, history[history.length - 1], c);

    // under LM one heavily damped step can lower E by almost nothing, so it needs 3 in a row
    lm.small = relDrop < opt.tolE ? lm.small + 1 : 0;
    const smallE = opt.lm ? lm.small >= 3 : relDrop < opt.tolE;
    const done = smallE ? "converged-E" : stepRms < opt.tolStep ? "converged-step" : undefined;
    if (accepted % opt.checkEvery === 0 || done || it === opt.maxIter - 1) {
      let ok = true;
      const sChecked: ViewState[] = [];
      for (const st of states) {
        const s = model.check(fCur, st.s);
        if (!s) {
          ok = false;
          break;
        }
        sChecked.push({ ...st, s });
      }
      if (!ok) {
        rollbacks++;
        c = Float64Array.from(checked.c);
        states = checked.states.filter((st) => !topoDropped.includes(st.index));
        cur = states.length === checked.states.length ? checked.cur : evaluate(states, widths(c), c);
        fCur = checked.f;
        w = widths(c);
        stepLimit /= 2;
        // the small steps were counted from the iterate just discarded: start the count again
        lm.small = 0;
        if (stepLimit < 1e-3) {
          stop = "check-failed";
          break;
        }
        continue;
      }
      states = sChecked;
      cur = evaluate(states, w, c);
      checked = { c: Float64Array.from(c), states, cur, f: fCur };
      if (!done && opt.checkpoint?.save) {
        opt.checkpoint.save({
          c: Array.from(c),
          views: states.map((s) => ({ index: s.index, N: model.key(s.s) })),
          dropped: [...dropped],
          it: it + 1,
          accepted,
          rollbacks,
          stepLimit,
          lm: { ...lm },
          history: history.map((h) => ({ ...h })),
          topology: { changes: [...topoChanges], dropped: [...topoDropped] },
          warm: [...warmHeld],
        });
      }
    }
    if (done) {
      stop = done;
      break;
    }
  }
  return result(stop, {
    coeffs: c,
    E: cur.E,
    tv: cur.tv,
    data: cur.data,
    iterations: accepted,
    history,
    rollbacks,
  });
}

type EvalOptions = Pick<
  SolveOptions,
  "search" | "scale" | "startN" | "maxN" | "insideSamples" | "derivatives" | "tailTol"
>;

/**
 * Mean TV(κ_q') of a field over views (each at the N its validity check picks), for
 * held-out evaluation and baselines. Invalid views are counted, not averaged.
 */
export function evaluateField(
  shape: RadialShape,
  field: WidthField,
  views: OrthoView[],
  opt: EvalOptions = SOLVE_DEFAULTS,
) {
  let tv = 0,
    valid = 0;
  const perView: number[] = [];
  for (const view of views) {
    const chk = checkView(shape, field, view, {
      N: opt.startN,
      maxN: opt.maxN,
      search: opt.search,
      jumpFactor: 4,
      insideSamples: opt.insideSamples,
      scale: opt.scale,
      tailTol: opt.tailTol,
    });
    if (!chk.valid) {
      perView.push(NaN);
      continue;
    }
    const v = curveTV(chk.pts, Math.floor(0.4 * chk.N), opt.derivatives).tv;
    perView.push(v);
    tv += v;
    valid++;
  }
  return { meanTV: tv / valid, valid, perView };
}

/**
 * TV(κ_q') of several fields on the same views at matched N: each view uses the largest N any
 * of the fields needs, and a view counts only if it is valid for every field. Returns the mean
 * TV per field over those views, the per-view TVs, and the indices of the views kept.
 *
 * Matched N depends on which fields are in the set, and the local TV of a C² field is not
 * converged in N. With `fixedN`, every field is checked and measured at that N instead, so
 * numbers from different calls are comparable.
 */
export function compareFields(
  shape: RadialShape,
  fields: WidthField[],
  views: OrthoView[],
  opt: EvalOptions = SOLVE_DEFAULTS,
  fixedN?: number,
) {
  const sums = fields.map(() => 0);
  const perView: number[][] = fields.map(() => []);
  const kept: number[] = [];
  let valid = 0;
  for (const [vi, view] of views.entries()) {
    const checks = fields.map((f) =>
      checkView(shape, f, view, {
        N: fixedN ?? opt.startN,
        maxN: fixedN ?? opt.maxN,
        search: opt.search,
        jumpFactor: 4,
        insideSamples: opt.insideSamples,
        scale: opt.scale,
        tailTol: opt.tailTol,
      }),
    );
    if (!checks.every((c) => c.valid)) continue;
    const N = Math.max(...checks.map((c) => c.N));
    const tvs = fields.map((f, k) => {
      const pts = checks[k].N === N ? checks[k].pts : unionSupportCurve(shape, f, view, N, opt.search);
      return curveTV(pts, Math.floor(0.4 * N), opt.derivatives).tv;
    });
    tvs.forEach((v, k) => {
      sums[k] += v;
      perView[k].push(v);
    });
    kept.push(vi);
    valid++;
  }
  return { meanTV: sums.map((x) => x / valid), valid, perView, kept };
}
