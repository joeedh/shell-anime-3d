import { spectralDerivatives } from "./fft";
import { unionSupportCurveWarm } from "./outline";
import type { OrthoView, RadialShape, SearchOptions, SupportPoint, V3, WidthField } from "./outline";
import { shCount, shEval, shField } from "./sh";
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
 */

export interface SolveProblem {
  shape: RadialShape;
  paint: WidthField;
  views: OrthoView[];
  /** Unit directions of the data samples; the paint is evaluated at the surface point. */
  dataDirs: V3[];
}

export interface SolveOptions {
  L: number;
  lambda: number;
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
}

export const SOLVE_DEFAULTS: Omit<SolveOptions, "L" | "lambda"> = {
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

/** κ' at the samples, TV(κ') and min ρ_q, from a support curve. */
export function curveTV(pts: readonly SupportPoint[], K: number) {
  const [H0, H1, H2, H3] = spectralDerivatives(
    pts.map((p) => p.H),
    K,
    [0, 1, 2, 3],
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
 * κ' at the samples of a support curve and its Jacobian G (N × P, row-major) in the harmonic
 * coefficients up to degree L, by Danskin and the linearization in the file comment.
 */
export function dkJacobian(pts: readonly SupportPoint[], K: number, L: number) {
  const P = shCount(L);
  const n = pts.length;
  const c = curveTV(pts, K);
  const JH = new Float64Array(n * P);
  const y = new Float64Array(P);
  for (let i = 0; i < n; i++) {
    shEval(L, pts[i].p, y);
    JH.set(y, i * P);
  }
  const G = new Float64Array(n * P);
  const col = new Float64Array(n);
  for (let j = 0; j < P; j++) {
    for (let i = 0; i < n; i++) col[i] = JH[i * P + j];
    const [d0, d1, d2, d3] = spectralDerivatives(col, K, [0, 1, 2, 3]);
    for (let i = 0; i < n; i++) {
      const rho = c.H0[i] + c.H2[i];
      const g = c.H1[i] + c.H3[i];
      G[i * P + j] = -(d1[i] + d3[i]) / rho ** 3 + ((3 * g) / rho ** 4) * (d0[i] + d2[i]);
    }
  }
  return { G, dk: c.dk, tv: c.tv, P };
}

/** The linearized TV differences of one view: Δκ' = r + A·δc (A is N × P, row-major). */
function linearize(st: ViewState, L: number) {
  const { G, dk, P } = dkJacobian(st.pts, st.K, L);
  const n = st.N;
  const A = new Float64Array(n * P);
  const r = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const i1 = (i + 1) % n;
    r[i] = dk[i1] - dk[i];
    for (let j = 0; j < P; j++) A[i * P + j] = G[i1 * P + j] - G[i * P + j];
  }
  return { A, r };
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

/** The data side: B (S × P harmonic values), the paint values, and the least-squares start. */
export function dataTerm(problem: SolveProblem, L: number) {
  const P = shCount(L);
  const S = problem.dataDirs.length;
  const B = new Float64Array(S * P);
  const paint = new Float64Array(S);
  const y = new Float64Array(P);
  problem.dataDirs.forEach((d, s) => {
    shEval(L, d, y);
    B.set(y, s * P);
    const r = problem.shape(d);
    paint[s] = problem.paint([d[0] * r, d[1] * r, d[2] * r]);
  });
  const BtB = new Float64Array(P * P),
    Btp = new Float64Array(P);
  for (let s = 0; s < S; s++) {
    for (let i = 0; i < P; i++) {
      const bi = B[s * P + i];
      Btp[i] += bi * paint[s];
      for (let j = 0; j < P; j++) BtB[i * P + j] += bi * B[s * P + j];
    }
  }
  const project = choleskySolve(BtB, Btp, P);
  return { B, paint, BtB, S, P, project };
}

export function solveWidthField(
  problem: SolveProblem,
  options: Partial<SolveOptions> & Pick<SolveOptions, "L" | "lambda">,
): SolveResult {
  const opt: SolveOptions = { ...SOLVE_DEFAULTS, ...options };
  const { L, lambda } = opt;
  const data = dataTerm(problem, L);
  const { B, paint, BtB, S, P } = data;

  const widths = (c: Float64Array) => {
    const w = new Float64Array(S);
    for (let s = 0; s < S; s++) {
      let v = 0;
      for (let j = 0; j < P; j++) v += B[s * P + j] * c[j];
      w[s] = v;
    }
    return w;
  };
  const dataValue = (w: Float64Array) => {
    let e = 0;
    for (let s = 0; s < S; s++) e += (w[s] - paint[s]) ** 2;
    return e / S;
  };

  // start at the paint's projection; drop views invalid there
  const start = data.project;
  let c: Float64Array = Float64Array.from(start);
  const dropped: number[] = [];
  let states: ViewState[] = [];
  const field0 = shField(c);
  problem.views.forEach((view, index) => {
    const chk = checkView(problem.shape, field0, view, {
      N: opt.startN,
      maxN: opt.maxN,
      search: opt.search,
      jumpFactor: 4,
      insideSamples: opt.insideSamples,
      scale: opt.scale,
    });
    if (chk.valid) states.push({ index, view, N: chk.N, K: Math.floor(0.4 * chk.N), pts: chk.pts });
    else dropped.push(index);
  });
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

  const evaluate = (sts: ViewState[], w: Float64Array) => {
    let tv = 0,
      minRho = Infinity;
    for (const st of sts) {
      const cv = curveTV(st.pts, st.K);
      tv += cv.tv;
      minRho = Math.min(minRho, cv.minRho);
    }
    tv /= sts.length;
    const d = dataValue(w);
    let wLow = Infinity;
    for (const x of w) wLow = Math.min(wLow, x);
    return { E: tv + lambda * d, tv, data: d, minRho, wLow };
  };

  let w: Float64Array = widths(c);
  let cur = evaluate(states, w);
  let checked = { c: Float64Array.from(c), states, cur };
  let stepLimit = 1;
  let accepted = 0,
    rollbacks = 0;
  const history: SolveStep[] = [{ E: cur.E, tv: cur.tv, data: cur.data, t: 0, stepRms: 0 }];
  let stop: SolveResult["stop"] = "max-iterations";

  for (let it = 0; it < opt.maxIter; it++) {
    // normal equations
    const M = new Float64Array(P * P),
      rhs = new Float64Array(P);
    for (const st of states) {
      const { A, r } = linearize(st, L);
      const n = st.N;
      const absr = Array.from(r, Math.abs).sort((a, b) => a - b);
      const eps = Math.max(1e-3 * absr[n >> 1], 1e-30);
      for (let i = 0; i < n; i++) {
        const u = 1 / (Math.abs(r[i]) + eps) / states.length;
        const row = i * P;
        for (let a = 0; a < P; a++) {
          const ua = u * A[row + a];
          if (ua === 0) continue;
          rhs[a] -= ua * r[i];
          for (let b = 0; b < P; b++) M[a * P + b] += ua * A[row + b];
        }
      }
    }
    const resid = new Float64Array(S);
    for (let s = 0; s < S; s++) resid[s] = w[s] - paint[s];
    for (let a = 0; a < P; a++) {
      let g = 0;
      for (let s = 0; s < S; s++) g += B[s * P + a] * resid[s];
      rhs[a] -= (2 * lambda * g) / S;
      for (let b = 0; b < P; b++) M[a * P + b] += (2 * lambda * BtB[a * P + b]) / S;
    }
    const delta = choleskySolve(M, rhs, P);

    // line search on the true objective
    let t = stepLimit,
      next: { c: Float64Array; states: ViewState[]; w: Float64Array; cur: typeof cur } | undefined;
    for (let k = 0; k < 30 && !next; k++, t /= 2) {
      const cNew = c.map((v, j) => v + t * delta[j]);
      const wNew = widths(cNew);
      const f = shField(cNew);
      const sNew = states.map((st) => ({
        ...st,
        pts: unionSupportCurveWarm(problem.shape, f, st.view, st.pts),
      }));
      const e = evaluate(sNew, wNew);
      if (e.minRho > 0 && e.wLow >= opt.wMin && e.E < cur.E)
        next = { c: cNew, states: sNew, w: wNew, cur: e };
    }
    if (!next) {
      stop = "line-search";
      break;
    }
    t *= 2; // the loop halved once more after accepting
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

    const done = relDrop < opt.tolE ? "converged-E" : stepRms < opt.tolStep ? "converged-step" : undefined;
    if (accepted % opt.checkEvery === 0 || done || it === opt.maxIter - 1) {
      const f = shField(c);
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
      cur = evaluate(states, w);
      checked = { c: Float64Array.from(c), states, cur };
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

/**
 * Mean TV(κ_q') of a coefficient field over views (each at the N its validity check picks),
 * for held-out evaluation and baselines. Invalid views are counted, not averaged.
 */
export function evaluateField(
  shape: RadialShape,
  field: WidthField,
  views: OrthoView[],
  opt: Pick<SolveOptions, "search" | "scale" | "startN" | "maxN" | "insideSamples"> = SOLVE_DEFAULTS,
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
    });
    if (!chk.valid) {
      perView.push(NaN);
      continue;
    }
    const v = curveTV(chk.pts, Math.floor(0.4 * chk.N)).tv;
    perView.push(v);
    tv += v;
    valid++;
  }
  return { meanTV: tv / valid, valid, perView };
}
