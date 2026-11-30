import { basisField } from "./basis";
import type { Basis } from "./basis";
import { spectralDerivatives } from "./fft";
import type { OutlineModel, ViewRows } from "./model";
import { unionSupportCurveWarm } from "./outline";
import type { OrthoView, RadialShape, SearchOptions, SupportPoint, WidthField } from "./outline";
import { checkView } from "./validity";

/**
 * The support-function outline model (M1, `docs/plans/width-field-m1.md`) on a radial shape:
 * per view, the union's support function H at N angles, κ' = −(H' + H''')/(H + H'')³, and
 * TV = Σ |Δκ'|. Danskin gives ∂H(φ_i)/∂c_j = Y_j(p*(φ_i)), so with ρ = H + H'' and
 * g = H' + H''', δκ' = −(δH' + δH''')/ρ³ + 3g/ρ⁴ (δH + δH'').
 */

export type Derivatives = "spectral" | "local";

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

export interface SupportState {
  view: OrthoView;
  N: number;
  K: number;
  pts: SupportPoint[];
  tv: number;
}

export interface SupportModelOptions {
  shape: RadialShape;
  basis: Basis;
  derivatives: Derivatives;
  search: SearchOptions;
  insideSamples: number;
  scale: number;
  tailTol: number;
  /** N to start the check at, and the largest it may grow to. */
  startN: number;
  maxN: number;
}

/**
 * The support model as an `OutlineModel`. A view keeps the N its first check chose. A warm state
 * is invalid where ρ_q ≤ 0; a check fails if the view is invalid or its H differs from the warm
 * one by more than 1e-9.
 */
export function supportModel(o: SupportModelOptions): OutlineModel<WidthField, SupportState> {
  const checkAt = (f: WidthField, view: OrthoView, N: number, Nmax: number) =>
    checkView(o.shape, f, view, {
      N,
      maxN: Nmax,
      search: o.search,
      jumpFactor: 4,
      insideSamples: o.insideSamples,
      scale: o.scale,
      tailTol: o.tailTol,
    });
  const state = (view: OrthoView, N: number, pts: SupportPoint[]): SupportState => {
    const K = Math.floor(0.4 * N);
    return { view, N, K, pts, tv: curveTV(pts, K, o.derivatives).tv };
  };
  return {
    field: (c) => basisField(o.basis, c),
    start(f, view) {
      const chk = checkAt(f, view, o.startN, o.maxN);
      return chk.valid ? state(view, chk.N, chk.pts) : null;
    },
    restore: (f, view, N) => state(view, N, checkAt(f, view, N, N).pts),
    warm(f, s) {
      const pts = unionSupportCurveWarm(o.shape, f, s.view, s.pts);
      const cv = curveTV(pts, s.K, o.derivatives);
      return cv.minRho > 0 ? { ...s, pts, tv: cv.tv } : null;
    },
    check(f, s) {
      const chk = checkAt(f, s.view, s.N, s.N);
      let dH = 0;
      for (let i = 0; i < s.N; i++) dH = Math.max(dH, Math.abs(chk.pts[i].H - s.pts[i].H));
      if (!chk.valid || dH > 1e-9) return null;
      return state(s.view, s.N, chk.pts);
    },
    tv: (s) => s.tv,
    linearize(s): ViewRows {
      const { G, cols, dk } = dkJacobian(s.pts, s.K, o.basis, o.derivatives);
      const n = s.N,
        nc = cols.length;
      const A = new Float64Array(n * nc);
      const r = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        const i1 = (i + 1) % n;
        r[i] = dk[i1] - dk[i];
        for (let j = 0; j < nc; j++) A[i * nc + j] = G[i1 * nc + j] - G[i * nc + j];
      }
      return { r, dense: { A, cols } };
    },
    key: (s) => s.N,
    topology: () => "1",
  };
}
