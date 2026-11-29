import { basisField, shBasis } from "./basis";
import type { Basis } from "./basis";
import { spectralDerivatives } from "./fft";
import { unionSupportCurve, unionSupportCurveWarm } from "./outline";
import type { OrthoView, RadialShape, SearchOptions, SupportPoint, V3, WidthField } from "./outline";
import { checkView } from "./validity";

/**
 * M1 of docs/plans/width-field-m1.md: solve for spherical-harmonic coefficients c of the width
 * field w(p) = Σ c_j Y_j(p̂) on a radial shape, minimizing
 *
 *   E(c) = mean_v TV_v(c) + λ · mean_s (w(s) − w_paint(s))²,
 *
 * TV_v = Σ_i |κ'_{i+1} − κ'_i| over view v's N_v outline samples, κ' = −(H' + H''')/(H + H'')³
 * from the union's support function H (spectral derivatives truncated at K = 0.4 N).
 *
 * Gauss–Newton with IRLS. Danskin gives ∂H(φ_i)/∂c_j = Y_j(p*(φ_i)), so with ρ = H + H'' and
 * g = H' + H''', δκ' = −(δH' + δH''')/ρ³ + 3g/ρ⁴ (δH + δH''). The TV differences get weights
 * u_i = 1/(|Δκ'_i| + ε_tv), and the step solves the dense normal equations
 *
 *   (mean_v AᵥᵀUᵥAᵥ + 2λ BᵀB/S) δc = −(mean_v AᵥᵀUᵥ rᵥ + 2λ Bᵀ(Bc − p)/S).
 *
 * The line search is on the true E with warm-started support curves. A full grid check of
 * every view runs every `checkEvery` steps and at the end; a failure rolls back to the last
 * checked iterate and halves the step limit. N per view is fixed at the start.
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

export type Derivatives = "spectral" | "local";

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
   * Hold the data samples that a step would push below `wMin` at the bound, instead of only
   * backtracking (see `activeSetStep`). Changes the step, not E. Without it, a few samples at
   * the bound cut every step short, and the solve stops on `converged-E` far from the optimum.
   */
  activeSet?: boolean;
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
}

/** A solve's state at a grid check; plain data, so it survives JSON. */
export interface SolveCheckpoint {
  c: number[];
  /** Kept views: index into the problem's views, and N. */
  views: { index: number; N: number }[];
  dropped: number[];
  /** The next iteration to run. */
  it: number;
  accepted: number;
  rollbacks: number;
  stepLimit: number;
  /** The Levenberg–Marquardt state (`lm`); absent in checkpoints from before it. */
  lm?: { mu: number; nu: number; small?: number };
  history: SolveStep[];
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
  /** N per kept view. */
  Ns: number[];
  history: SolveStep[];
  rollbacks: number;
}

interface ViewState {
  index: number;
  view: OrthoView;
  N: number;
  K: number;
  pts: SupportPoint[];
}

/**
 * H, H', H'', H‴ at the sample points of a periodic sequence. "spectral" truncates at K;
 * "local" uses central differences: 4th order for H' and H'', 2nd order for H‴. Both are
 * linear in x, so the solve linearizes with the same operator.
 */
export function periodicDerivatives(x: ArrayLike<number>, K: number, mode: Derivatives): Float64Array[] {
  if (mode === "spectral") return spectralDerivatives(x, K, [0, 1, 2, 3]);
  const n = x.length;
  const h = (2 * Math.PI) / n;
  const d0 = Float64Array.from(x),
    d1 = new Float64Array(n),
    d2 = new Float64Array(n),
    d3 = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const m2 = x[(i - 2 + n) % n],
      m1 = x[(i - 1 + n) % n],
      c = x[i],
      p1 = x[(i + 1) % n],
      p2 = x[(i + 2) % n];
    d1[i] = (-p2 + 8 * p1 - 8 * m1 + m2) / (12 * h);
    d2[i] = (-p2 + 16 * p1 - 30 * c + 16 * m1 - m2) / (12 * h * h);
    d3[i] = (p2 - 2 * p1 + 2 * m1 - m2) / (2 * h * h * h);
  }
  return [d0, d1, d2, d3];
}

/** κ' at the samples, TV(κ') and min ρ_q, from a support curve. */
export function curveTV(pts: readonly SupportPoint[], K: number, mode: Derivatives = "spectral") {
  const [H0, H1, H2, H3] = periodicDerivatives(
    pts.map((p) => p.H),
    K,
    mode,
  );
  const n = pts.length;
  const dk = new Float64Array(n);
  let minRho = Infinity;
  for (let i = 0; i < n; i++) {
    const rho = H0[i] + H2[i];
    minRho = Math.min(minRho, rho);
    dk[i] = -(H1[i] + H3[i]) / rho ** 3;
  }
  let tv = 0;
  for (let i = 0; i < n; i++) tv += Math.abs(dk[(i + 1) % n] - dk[i]);
  return { H0, H1, H2, H3, dk, tv, minRho };
}

/**
 * κ' at the samples of a support curve and its Jacobian in the basis coefficients, by Danskin
 * and the linearization in the file comment. Only the `cols` the basis reaches at the
 * generating points are nonzero; G is N × cols.length, row-major.
 */
export function dkJacobian(
  pts: readonly SupportPoint[],
  K: number,
  basis: Basis,
  mode: Derivatives = "spectral",
) {
  const n = pts.length;
  const c = curveTV(pts, K, mode);
  const colOf = new Map<number, number>();
  const columns: Float64Array[] = [];
  for (let i = 0; i < n; i++) {
    const { ids, w } = basis.weights(pts[i].p);
    for (let k = 0; k < ids.length; k++) {
      if (w[k] === 0) continue;
      let j = colOf.get(ids[k]);
      if (j === undefined) {
        j = columns.length;
        colOf.set(ids[k], j);
        columns.push(new Float64Array(n));
      }
      columns[j][i] = w[k];
    }
  }
  const nc = columns.length;
  const cols = new Int32Array(nc);
  for (const [id, j] of colOf) cols[j] = id;
  const G = new Float64Array(n * nc);
  for (let j = 0; j < nc; j++) {
    const [d0, d1, d2, d3] = periodicDerivatives(columns[j], K, mode);
    for (let i = 0; i < n; i++) {
      const rho = c.H0[i] + c.H2[i];
      const g = c.H1[i] + c.H3[i];
      G[i * nc + j] = -(d1[i] + d3[i]) / rho ** 3 + ((3 * g) / rho ** 4) * (d0[i] + d2[i]);
    }
  }
  return { G, cols, dk: c.dk, tv: c.tv };
}

/** The linearized TV differences of one view: Δκ' = r + A·δc[cols] (A is N × cols). */
function linearize(st: ViewState, basis: Basis, mode: Derivatives) {
  const { G, cols, dk } = dkJacobian(st.pts, st.K, basis, mode);
  const n = st.N,
    nc = cols.length;
  const A = new Float64Array(n * nc);
  const r = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const i1 = (i + 1) % n;
    r[i] = dk[i1] - dk[i];
    for (let j = 0; j < nc; j++) A[i * nc + j] = G[i1 * nc + j] - G[i * nc + j];
  }
  return { A, r, cols };
}

/**
 * The Gauss–Newton step with the samples it would push below wMin held just above it. The
 * step's linearized width at such a sample s is w_s + b_sᵀδ; it is held at wMin + margin by a
 * stiff term μ(b_sᵀδ − target)² in the step's quadratic model, i.e.
 *
 *   (M + μ Σ_active b bᵀ) δ = rhs + μ Σ_active b (wMin + margin − w_s),
 *
 * with μ starting at 1e3 · max diag(M). Samples are added while the step still pushes new ones
 * below, and μ grows ×10 while held ones stay below (up to 8 rounds). Every accepted iterate
 * has w ≥ wMin at the samples, so any t ≤ 1 along δ keeps the held samples above the bound;
 * the line search still checks wMin exactly.
 */
function activeSetStep(
  M: Float64Array,
  rhs: Float64Array,
  delta: Float64Array,
  rows: { ids: Int32Array; w: Float64Array }[],
  w: Float64Array,
  wMin: number,
  P: number,
) {
  let mx = 0;
  for (let a = 0; a < P; a++) mx = Math.max(mx, M[a * P + a]);
  const margin = 0.01 * wMin;
  const active = new Set<number>();
  let mu = 1e3 * mx;
  for (let round = 0; round < 8; round++) {
    let added = false,
      held = true;
    for (let s = 0; s < rows.length; s++) {
      const { ids, w: b } = rows[s];
      let dw = 0;
      for (let k = 0; k < ids.length; k++) dw += b[k] * delta[ids[k]];
      if (w[s] + dw >= wMin) continue;
      if (active.has(s)) held = false;
      else {
        active.add(s);
        added = true;
      }
    }
    if (!added && held) break;
    if (!held) mu *= 10; // the stiff term is not holding the samples it has: stiffen it
    const M2 = Float64Array.from(M),
      r2 = Float64Array.from(rhs);
    for (const s of active) {
      const { ids, w: b } = rows[s];
      const target = wMin + margin - w[s];
      for (let a = 0; a < ids.length; a++) {
        r2[ids[a]] += mu * b[a] * target;
        const row = ids[a] * P;
        for (let k = 0; k < ids.length; k++) M2[row + ids[k]] += mu * b[a] * b[k];
      }
    }
    delta = choleskySolve(M2, r2, P);
  }
  return delta;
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
 * The data side: the basis's sparse rows at the data samples, the paint values, BᵀB, and (with
 * `project`) the least-squares start, the paint's projection onto the basis.
 */
export function dataTerm(problem: SolveProblem, basis: Basis, project = true) {
  const P = basis.P;
  const S = problem.dataDirs.length;
  const rows: { ids: Int32Array; w: Float64Array }[] = [];
  const paint = new Float64Array(S);
  problem.dataDirs.forEach((d, s) => {
    const r = problem.shape(d);
    const p: V3 = [d[0] * r, d[1] * r, d[2] * r];
    const { ids, w } = basis.weights(p);
    rows.push({ ids: Int32Array.from(ids), w: Float64Array.from(w) });
    paint[s] = problem.paint(p);
  });
  const BtB = new Float64Array(P * P),
    Btp = new Float64Array(P);
  for (let s = 0; s < S; s++) {
    const { ids, w } = rows[s];
    for (let a = 0; a < ids.length; a++) {
      Btp[ids[a]] += w[a] * paint[s];
      for (let b = 0; b < ids.length; b++) BtB[ids[a] * P + ids[b]] += w[a] * w[b];
    }
  }
  return { rows, paint, BtB, S, P, project: project ? choleskySolve(BtB, Btp, P) : undefined };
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

export function solveWidthField(
  problem: SolveProblem,
  options: Partial<SolveOptions> & Pick<SolveOptions, "L" | "lambda">,
): SolveResult {
  const opt: SolveOptions = { ...SOLVE_DEFAULTS, ...options };
  const { lambda } = opt;
  const basis = opt.basis ?? shBasis(opt.L);
  const mode = opt.derivatives;
  const data = dataTerm(problem, basis, !opt.start);
  const { paint, BtB, S, P } = data;
  let meanDiag = 0;
  for (let a = 0; a < P; a++) meanDiag += (2 * lambda * BtB[a * P + a]) / S / P;
  const ridge = (opt.ridge ?? 0) * meanDiag;
  const pen = opt.penalty;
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
    for (let s = 0; s < S; s++) e += (w[s] - paint[s]) ** 2;
    return e / S;
  };

  // start at the paint's projection (or the given start); drop views invalid there
  const start = opt.start ?? data.project!;
  const N0 = Math.max(opt.startN, opt.minN ?? 0),
    maxN = Math.max(opt.maxN, opt.minN ?? 0);
  const resume = opt.checkpoint?.resume;
  let c: Float64Array = Float64Array.from(resume ? resume.c : start);
  const dropped: number[] = resume ? [...resume.dropped] : [];
  let states: ViewState[] = [];
  const field0 = basisField(basis, c);
  const checkAt = (view: OrthoView, N: number, Nmax: number) =>
    checkView(problem.shape, field0, view, {
      N,
      maxN: Nmax,
      search: opt.search,
      jumpFactor: 4,
      insideSamples: opt.insideSamples,
      scale: opt.scale,
      tailTol: opt.tailTol,
    });
  if (resume) {
    // the saved iterate passed its grid check, so the same check at the same N rebuilds its states
    for (const { index, N } of resume.views) {
      const view = problem.views[index];
      states.push({ index, view, N, K: Math.floor(0.4 * N), pts: checkAt(view, N, N).pts });
    }
  } else {
    problem.views.forEach((view, index) => {
      const chk = checkAt(view, N0, maxN);
      if (chk.valid) states.push({ index, view, N: chk.N, K: Math.floor(0.4 * chk.N), pts: chk.pts });
      else dropped.push(index);
    });
  }
  const result = (stop: SolveResult["stop"], extra: Partial<SolveResult> = {}): SolveResult => ({
    coeffs: c,
    start,
    E: NaN,
    tv: NaN,
    data: NaN,
    iterations: 0,
    stop,
    dropped,
    Ns: states.map((s) => s.N),
    history: [],
    rollbacks: 0,
    ...extra,
  });
  if (dropped.length > problem.views.length / 4) return result("too-many-invalid");

  const evaluate = (sts: ViewState[], w: Float64Array, c: Float64Array) => {
    let tv = 0,
      minRho = Infinity;
    for (const st of sts) {
      const cv = curveTV(st.pts, st.K, mode);
      tv += cv.tv;
      minRho = Math.min(minRho, cv.minRho);
    }
    tv /= sts.length;
    const d = dataValue(w);
    let wLow = Infinity;
    for (const x of w) wLow = Math.min(wLow, x);
    return { E: tv + lambda * d + extra(c), tv, data: d, minRho, wLow };
  };

  let w: Float64Array = widths(c);
  let cur = evaluate(states, w, c);
  let checked = { c: Float64Array.from(c), states, cur };
  let stepLimit = resume?.stepLimit ?? 1;
  const lm = { mu: resume?.lm?.mu ?? 1e-3, nu: resume?.lm?.nu ?? 2, small: resume?.lm?.small ?? 0 };
  let accepted = resume?.accepted ?? 0,
    rollbacks = resume?.rollbacks ?? 0;
  const history: SolveStep[] = resume
    ? resume.history.map((h) => ({ ...h }))
    : [{ E: cur.E, tv: cur.tv, data: cur.data, t: 0, stepRms: 0 }];
  let stop: SolveResult["stop"] = "max-iterations";

  for (let it = resume?.it ?? 0; it < opt.maxIter; it++) {
    // normal equations
    const M = new Float64Array(P * P),
      rhs = new Float64Array(P);
    for (const st of states) {
      const { A, r, cols } = linearize(st, basis, mode);
      const n = st.N,
        nc = cols.length;
      const absr = Array.from(r, Math.abs).sort((a, b) => a - b);
      const eps = Math.max(1e-3 * absr[n >> 1], 1e-30);
      for (let i = 0; i < n; i++) {
        const u = 1 / (Math.abs(r[i]) + eps) / states.length;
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
    for (let s = 0; s < S; s++) {
      const { ids, w: b } = data.rows[s];
      const res = w[s] - paint[s];
      for (let k = 0; k < ids.length; k++) rhs[ids[k]] -= (2 * lambda * b[k] * res) / S;
    }
    for (let a = 0; a < P * P; a++) M[a] += (2 * lambda * BtB[a]) / S;
    if (pen || ridge > 0) {
      const g = new Float64Array(P);
      extra(c, g);
      for (let a = 0; a < P; a++) rhs[a] -= g[a];
      if (pen) for (let a = 0; a < P * P; a++) M[a] += 2 * pen.weight * pen.R[a];
      for (let a = 0; a < P; a++) M[a * P + a] += 2 * ridge;
    }
    let mx = 0;
    for (let a = 0; a < P; a++) mx = Math.max(mx, M[a * P + a]);
    if (opt.damping) for (let a = 0; a < P; a++) M[a * P + a] += opt.damping * mx;

    // line search on the true objective, along δ from the (damped) step matrix
    type Next = { c: Float64Array; states: ViewState[]; w: Float64Array; cur: typeof cur };
    const search = (delta: Float64Array, halvings: number) => {
      let t = stepLimit;
      for (let k = 0; k < halvings; k++, t /= 2) {
        const cNew = c.map((v, j) => v + t * delta[j]);
        const wNew = widths(cNew);
        const f = basisField(basis, cNew);
        const sNew = states.map((st) => ({
          ...st,
          pts: unionSupportCurveWarm(problem.shape, f, st.view, st.pts),
        }));
        const e = evaluate(sNew, wNew, cNew);
        if (e.minRho > 0 && e.wLow >= opt.wMin && e.E < cur.E)
          return { next: { c: cNew, states: sNew, w: wNew, cur: e } as Next, t };
      }
      return { next: undefined, t };
    };
    let next: Next | undefined,
      t = stepLimit;
    if (!opt.lm) {
      let delta: Float64Array = choleskySolve(M, rhs, P);
      if (opt.activeSet) delta = activeSetStep(M, rhs, delta, data.rows, w, opt.wMin, P);
      ({ next, t } = search(delta, 30));
    } else {
      // Levenberg–Marquardt (Nielsen 1999): one trial per damping, μ from the gain ratio of
      // actual to predicted decrease. pred = t·rhsᵀδ − ½t²·δᵀMδ for the undamped model.
      for (let trial = 0; trial < 40 && !next; trial++) {
        const Md = Float64Array.from(M);
        for (let a = 0; a < P; a++) Md[a * P + a] += lm.mu * M[a * P + a];
        let delta: Float64Array = choleskySolve(Md, rhs, P);
        if (opt.activeSet) delta = activeSetStep(Md, rhs, delta, data.rows, w, opt.wMin, P);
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
    for (let s = 0; s < S; s++) stepRms += (next.w[s] - w[s]) ** 2;
    stepRms = Math.sqrt(stepRms / S);
    const relDrop = (cur.E - next.cur.E) / Math.abs(cur.E);
    c = next.c;
    states = next.states;
    w = next.w;
    cur = next.cur;
    accepted++;
    history.push({ E: cur.E, tv: cur.tv, data: cur.data, t, stepRms });

    // under LM one heavily damped step can lower E by almost nothing, so it needs 3 in a row
    lm.small = relDrop < opt.tolE ? lm.small + 1 : 0;
    const smallE = opt.lm ? lm.small >= 3 : relDrop < opt.tolE;
    const done = smallE ? "converged-E" : stepRms < opt.tolStep ? "converged-step" : undefined;
    if (accepted % opt.checkEvery === 0 || done || it === opt.maxIter - 1) {
      const f = basisField(basis, c);
      let ok = true;
      const sChecked: ViewState[] = [];
      for (const st of states) {
        const chk = checkView(problem.shape, f, st.view, {
          N: st.N,
          maxN: st.N,
          search: opt.search,
          jumpFactor: 4,
          insideSamples: opt.insideSamples,
          scale: opt.scale,
          tailTol: opt.tailTol,
        });
        let dH = 0;
        for (let i = 0; i < st.N; i++) dH = Math.max(dH, Math.abs(chk.pts[i].H - st.pts[i].H));
        if (!chk.valid || dH > 1e-9) {
          ok = false;
          break;
        }
        sChecked.push({ ...st, pts: chk.pts });
      }
      if (!ok) {
        rollbacks++;
        c = Float64Array.from(checked.c);
        states = checked.states;
        cur = checked.cur;
        w = widths(c);
        stepLimit /= 2;
        if (stepLimit < 1e-3) {
          stop = "check-failed";
          break;
        }
        continue;
      }
      states = sChecked;
      cur = evaluate(states, w, c);
      checked = { c: Float64Array.from(c), states, cur };
      if (!done && opt.checkpoint?.save) {
        opt.checkpoint.save({
          c: Array.from(c),
          views: states.map((s) => ({ index: s.index, N: s.N })),
          dropped: [...dropped],
          it: it + 1,
          accepted,
          rollbacks,
          stepLimit,
          lm: { ...lm },
          history: history.map((h) => ({ ...h })),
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
