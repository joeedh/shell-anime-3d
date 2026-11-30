import type { RadialSpec } from "./general/implicit";
import type { RadialShape, V3 } from "./outline";
import { shCount, shEval, shIndex } from "./sh";
import { hemisphereViews, rng } from "./views";

/**
 * Analytic star-shaped test shapes, R(x̂) = ρ(1 + ε·g(x̂)) with g = Σ a_lm Y_lm scaled to
 * max |g| = 1 over the sphere, so ε is the largest relative radial deviation (the definition
 * the Revision 2 pressure test used). C^∞, so the base silhouette and its curvature are exact.
 */
export function radialSH(rho: number, eps: number, coeffs: ArrayLike<number>): RadialShape {
  const { g, peak } = shSum(coeffs);
  const k = peak > 0 ? eps / peak : 0;
  return (d) => rho * (1 + k * g(d));
}

/** The parameters of `radialSH`, for `radialImplicit` (`general/implicit.ts`). */
export function radialSHSpec(rho: number, eps: number, coeffs: ArrayLike<number>): RadialSpec {
  const { peak } = shSum(coeffs);
  return { scale: rho, axes: [1, 1, 1], k: peak > 0 ? eps / peak : 0, coeffs };
}

/** g = Σ a_lm Y_lm, and its peak |g| over 8000 directions. */
function shSum(coeffs: ArrayLike<number>) {
  const L = Math.round(Math.sqrt(coeffs.length)) - 1;
  const buf = new Float64Array(shCount(L));
  const g = (d: V3) => {
    shEval(L, d, buf);
    let s = 0;
    for (let i = 0; i < buf.length; i++) s += coeffs[i] * buf[i];
    return s;
  };
  let peak = 0;
  for (const d of hemisphereViews(4000)) {
    peak = Math.max(peak, Math.abs(g(d)), Math.abs(g([-d[0], -d[1], -d[2]])));
  }
  return { g, peak };
}

/** The mean of R(x̂) over n directions spread over the whole sphere. */
export function meanRadius(shape: RadialShape, n = 20000) {
  let s = 0;
  for (const d of hemisphereViews(n)) s += shape(d) + shape([-d[0], -d[1], -d[2]]);
  return s / (2 * n);
}

/**
 * An ellipsoid with semi-axes ∝ `axes`, its radius multiplied by (1 + ε g) with g as in
 * `radialSH`, scaled so its mean radius is `mean`. `base` is the same ellipsoid without the
 * bumps (same scale), so R − base(x̂) is the detail.
 */
export function ellipsoidSH(axes: V3, eps: number, coeffs: ArrayLike<number>, mean = 100) {
  const { g, peak } = shSum(coeffs);
  const k = peak > 0 ? eps / peak : 0;
  const ell = (d: V3) => 1 / Math.hypot(d[0] / axes[0], d[1] / axes[1], d[2] / axes[2]);
  const raw: RadialShape = (d) => ell(d) * (1 + k * g(d));
  const s = mean / meanRadius(raw);
  const shape: RadialShape = (d) => s * raw(d);
  const base: RadialShape = (d) => s * ell(d);
  const spec: RadialSpec = { scale: s, axes, k, coeffs };
  return { shape, base, spec };
}

/**
 * The largest ε with min ρ²K > 0 for `make(ε)`, by bisection in log ε between a convex `lo`
 * and a non-convex `hi`, to `rel` relative.
 */
export function convexityBound(make: (eps: number) => RadialShape, lo: number, hi: number, rel = 0.01) {
  while (hi / lo - 1 > rel) {
    const m = Math.sqrt(lo * hi);
    if (minScaledCurvature(make(m), 100) > 0) lo = m;
    else hi = m;
  }
  return lo;
}

/** Random coefficients for degrees 1..L (degree 0 would only rescale). */
export function randomShapeCoeffs(L: number, seed: number) {
  const r = rng(seed);
  const c = new Float64Array(shCount(L));
  for (let l = 1; l <= L; l++) for (let m = -l; m <= l; m++) c[shIndex(l, m)] = 2 * r() - 1;
  return c;
}

/** Random coefficients of degree l only, so the shape's detail has one frequency. */
export function bandShapeCoeffs(l: number, seed: number) {
  const r = rng(seed);
  const c = new Float64Array(shCount(l));
  for (let m = -l; m <= l; m++) c[shIndex(l, m)] = 2 * r() - 1;
  return c;
}

/**
 * Gaussian curvature at the surface point in direction d, from the implicit function
 * f(x) = |x| − R(x/|x|): K = ∇fᵀ adj(∇²f) ∇f / |∇f|⁴ (Goldman 2005), by central differences
 * with step h. On a sphere of radius ρ it gives 1/ρ².
 */
export function gaussianCurvature(shape: RadialShape, d: V3, h = 1e-3 * shape(d)): number {
  const n = Math.hypot(d[0], d[1], d[2]);
  const r = shape([d[0] / n, d[1] / n, d[2] / n]);
  const p: V3 = [(d[0] / n) * r, (d[1] / n) * r, (d[2] / n) * r];
  const f = (x: V3) => {
    const l = Math.hypot(x[0], x[1], x[2]);
    return l - shape([x[0] / l, x[1] / l, x[2] / l]);
  };
  const at = (i: number, a: number, j: number, b: number) => {
    const x: [number, number, number] = [p[0], p[1], p[2]];
    x[i] += a;
    x[j] += b;
    return f(x);
  };
  const g = [0, 1, 2].map((i) => (at(i, h, i, 0) - at(i, -h, i, 0)) / (2 * h));
  const H = [0, 1, 2].map((i) =>
    [0, 1, 2].map((j) =>
      i === j
        ? (at(i, h, i, 0) - 2 * f(p) + at(i, -h, i, 0)) / (h * h)
        : (at(i, h, j, h) - at(i, h, j, -h) - at(i, -h, j, h) + at(i, -h, j, -h)) / (4 * h * h),
    ),
  );
  // adjugate of the symmetric 3×3 Hessian
  const A = [
    [
      H[1][1] * H[2][2] - H[1][2] * H[2][1],
      H[0][2] * H[2][1] - H[0][1] * H[2][2],
      H[0][1] * H[1][2] - H[0][2] * H[1][1],
    ],
    [
      H[1][2] * H[2][0] - H[1][0] * H[2][2],
      H[0][0] * H[2][2] - H[0][2] * H[2][0],
      H[0][2] * H[1][0] - H[0][0] * H[1][2],
    ],
    [
      H[1][0] * H[2][1] - H[1][1] * H[2][0],
      H[0][1] * H[2][0] - H[0][0] * H[2][1],
      H[0][0] * H[1][1] - H[0][1] * H[1][0],
    ],
  ];
  let s = 0;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) s += g[i] * A[i][j] * g[j];
  const g2 = g[0] * g[0] + g[1] * g[1] + g[2] * g[2];
  return s / (g2 * g2);
}

/** Minimum of ρ²K over n directions spread over the whole sphere (> 0 means convex). */
export function minScaledCurvature(shape: RadialShape, rho: number, n = 2000) {
  let m = Infinity;
  for (const d of hemisphereViews(n)) {
    m = Math.min(m, gaussianCurvature(shape, d), gaussianCurvature(shape, [-d[0], -d[1], -d[2]]));
  }
  return m * rho * rho;
}
