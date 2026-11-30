import type { V3 } from "../outline";
import { shCount, shEval, shIndex } from "../sh";
import { choleskySolve } from "../solve";
import { sphereDirections } from "../views";

/**
 * Smooth closed surfaces as zero sets of an implicit function F (negative inside), with ∇F
 * and the Hessian of F analytic (`docs/plans/width-field-nonconvex.md`). Every shape here is
 * C∞ on its zero set, so the outline's derivatives are exact.
 *
 * Derivatives are carried as jets: a jet is [F, Fx, Fy, Fz, Fxx, Fxy, Fxz, Fyy, Fyz, Fzz].
 */

export type Jet = Float64Array;

export interface ImplicitShape {
  /** F at x, the fast path for meshing and ray casting. */
  F(x: V3): number;
  /** F, ∇F and ∇²F at x. */
  jet(x: V3): Jet;
  /** An axis-aligned box containing the surface. */
  readonly bounds: readonly [V3, V3];
  /** For blends: the index of the part with the smallest F at x. */
  part?(x: V3): number;
}

/** Hessian slots in a jet, by row and column. */
const HI = [
  [4, 5, 6],
  [5, 7, 8],
  [6, 8, 9],
] as const;

export const jetGrad = (a: Jet): V3 => [a[1], a[2], a[3]];

function mul(a: Jet, b: Jet): Jet {
  const o = new Float64Array(10);
  o[0] = a[0] * b[0];
  for (let i = 0; i < 3; i++) o[1 + i] = a[0] * b[1 + i] + b[0] * a[1 + i];
  for (let i = 0; i < 3; i++)
    for (let j = i; j < 3; j++)
      o[HI[i][j]] = a[0] * b[HI[i][j]] + b[0] * a[HI[i][j]] + a[1 + i] * b[1 + j] + a[1 + j] * b[1 + i];
  return o;
}

/** f(a), given f, f' and f'' at a's value. */
function compose(a: Jet, f0: number, f1: number, f2: number): Jet {
  const o = new Float64Array(10);
  o[0] = f0;
  for (let i = 0; i < 3; i++) o[1 + i] = f1 * a[1 + i];
  for (let i = 0; i < 3; i++)
    for (let j = i; j < 3; j++) o[HI[i][j]] = f1 * a[HI[i][j]] + f2 * a[1 + i] * a[1 + j];
  return o;
}

/** sa·a + sb·b + c. */
function lin(a: Jet, sa: number, b: Jet | null, sb: number, c = 0): Jet {
  const o = new Float64Array(10);
  for (let i = 0; i < 10; i++) o[i] = sa * a[i] + (b ? sb * b[i] : 0);
  o[0] += c;
  return o;
}

const sqrtJ = (a: Jet) => {
  const s = Math.sqrt(a[0]);
  return compose(a, s, 0.5 / s, -0.25 / (s * a[0]));
};
/** a^p for a > 0. */
const powJ = (a: Jet, p: number) => {
  const v = Math.pow(a[0], p);
  return compose(a, v, (p * v) / a[0], (p * (p - 1) * v) / (a[0] * a[0]));
};

/** A rigid placement: local coordinates y = R (x − c), R's rows the local axes in world space. */
export interface Frame {
  c: V3;
  R: readonly [V3, V3, V3];
}

export const IDENTITY: Frame = {
  c: [0, 0, 0],
  R: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
};

/** A frame at c rotated by angle a (radians) about the world axis `axis` (0, 1 or 2). */
export function rotatedFrame(c: V3, axis: number, a: number): Frame {
  const cs = Math.cos(a),
    sn = Math.sin(a);
  const u = (axis + 1) % 3,
    v = (axis + 2) % 3;
  const R = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  R[axis][axis] = 1;
  // local axis u is the world axis u rotated by a toward v
  R[u][u] = cs;
  R[u][v] = sn;
  R[v][u] = -sn;
  R[v][v] = cs;
  return { c, R: R as unknown as Frame["R"] };
}

function toLocal(f: Frame, x: V3): V3 {
  const d0 = x[0] - f.c[0],
    d1 = x[1] - f.c[1],
    d2 = x[2] - f.c[2];
  const R = f.R;
  return [
    R[0][0] * d0 + R[0][1] * d1 + R[0][2] * d2,
    R[1][0] * d0 + R[1][1] * d1 + R[1][2] * d2,
    R[2][0] * d0 + R[2][1] * d1 + R[2][2] * d2,
  ];
}

/** The local coordinates as jets in world space (linear, so their Hessians are 0). */
function localJets(f: Frame, x: V3): [Jet, Jet, Jet] {
  const y = toLocal(f, x);
  return [0, 1, 2].map((i) => {
    const o = new Float64Array(10);
    o[0] = y[i];
    o[1] = f.R[i][0];
    o[2] = f.R[i][1];
    o[3] = f.R[i][2];
    return o;
  }) as [Jet, Jet, Jet];
}

/** The world-space box of a local box [−e, e] under a frame. */
function frameBounds(f: Frame, e: V3, pad: number): [V3, V3] {
  const lo = [0, 0, 0],
    hi = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    // world axis i is Σ_j R[j][i] times local axis j
    const r = Math.abs(f.R[0][i]) * e[0] + Math.abs(f.R[1][i]) * e[1] + Math.abs(f.R[2][i]) * e[2];
    lo[i] = f.c[i] - r - pad;
    hi[i] = f.c[i] + r + pad;
  }
  return [lo as unknown as V3, hi as unknown as V3];
}

/**
 * An ellipsoid with semi-axes a, F = f/|∇f| with f = Σ yᵢ²/aᵢ² − 1 the algebraic quadric.
 * F is a signed distance to first order at the surface, so blends with it are even all round
 * (an algebraic F has |∇F| from 0.13 to 1 on a 45 × 30 × 6 ellipsoid). Singular only at the
 * centre, which is never on a surface.
 */
export function ellipsoid(a: V3, frame: Frame = IDENTITY): ImplicitShape {
  const ia = a.map((v) => 1 / (v * v)),
    ib = a.map((v) => 4 / (v * v * v * v));
  return {
    bounds: frameBounds(frame, a, 1),
    F(x) {
      const y = toLocal(frame, x);
      let f = -1,
        q = 0;
      for (let i = 0; i < 3; i++) {
        f += y[i] * y[i] * ia[i];
        q += y[i] * y[i] * ib[i];
      }
      return f / Math.sqrt(q);
    },
    jet(x) {
      const y = localJets(frame, x);
      const sq = y.map((v) => mul(v, v));
      const f = lin(lin(sq[0], ia[0], sq[1], ia[1]), 1, sq[2], ia[2], -1);
      const q = lin(lin(sq[0], ib[0], sq[1], ib[1]), 1, sq[2], ib[2]);
      return mul(f, powJ(q, -0.5));
    },
  };
}

export const sphere = (r: number, c: V3 = [0, 0, 0]): ImplicitShape =>
  ellipsoid([r, r, r], { ...IDENTITY, c });

/**
 * A torus about the local z axis, F = √((ρ − R)² + z²) − r with ρ the distance from the axis:
 * the exact signed distance, singular only on the axis and the core circle.
 */
export function torus(R: number, r: number, frame: Frame = IDENTITY): ImplicitShape {
  return {
    bounds: frameBounds(frame, [R + r, R + r, r], 1),
    F(x) {
      const y = toLocal(frame, x);
      return Math.hypot(Math.hypot(y[0], y[1]) - R, y[2]) - r;
    },
    jet(x) {
      const [a, b, c] = localJets(frame, x);
      const rho = sqrtJ(lin(mul(a, a), 1, mul(b, b), 1));
      const u = lin(rho, 1, null, 0, -R);
      return lin(sqrtJ(lin(mul(u, u), 1, mul(c, c), 1)), 1, null, 0, -r);
    },
  };
}

/**
 * The smooth union F = −(1/k) log Σᵢ exp(−k Fᵢ), C∞. With parts that are signed distances it
 * rounds a junction with a fillet of radius about 1/k, and it moves the surface outward by at
 * most log(n)/k (by log 2 / k where two parts meet).
 *
 * Its derivatives, with pᵢ = exp(−k Fᵢ)/Σ exp(−k Fⱼ) and gᵢ = ∇Fᵢ:
 *   ∇F = Σ pᵢ gᵢ,   ∇²F = Σ pᵢ ∇²Fᵢ − k (Σ pᵢ gᵢ gᵢᵀ − ∇F ∇Fᵀ).
 */
export function smoothUnion(parts: ImplicitShape[], k: number): ImplicitShape {
  // the union reaches past its parts by up to log(n)/k in F; F = f/|∇f| can underestimate the
  // distance away from the surface, so pad twice that
  const pad = (2 * Math.log(parts.length)) / k + 1;
  const lo = [0, 1, 2].map((i) => Math.min(...parts.map((p) => p.bounds[0][i])) - pad) as unknown as V3;
  const hi = [0, 1, 2].map((i) => Math.max(...parts.map((p) => p.bounds[1][i])) + pad) as unknown as V3;
  return {
    bounds: [lo, hi],
    F(x) {
      const f = parts.map((p) => p.F(x));
      const m = Math.min(...f);
      let s = 0;
      for (const v of f) s += Math.exp(-k * (v - m));
      return m - Math.log(s) / k;
    },
    jet(x) {
      const js = parts.map((p) => p.jet(x));
      const m = Math.min(...js.map((j) => j[0]));
      const e = js.map((j) => Math.exp(-k * (j[0] - m)));
      const S = e.reduce((a, b) => a + b, 0);
      const o = new Float64Array(10);
      o[0] = m - Math.log(S) / k;
      js.forEach((j, n) => {
        const p = e[n] / S;
        for (let i = 1; i < 10; i++) o[i] += p * j[i];
        for (let i = 0; i < 3; i++) for (let l = i; l < 3; l++) o[HI[i][l]] -= k * p * j[1 + i] * j[1 + l];
      });
      for (let i = 0; i < 3; i++) for (let l = i; l < 3; l++) o[HI[i][l]] += k * o[1 + i] * o[1 + l];
      return o;
    },
    part(x) {
      let best = 0,
        bv = Infinity;
      parts.forEach((p, i) => {
        const v = p.F(x);
        if (v < bv) {
          bv = v;
          best = i;
        }
      });
      return best;
    },
  };
}

/**
 * The parameters of a radial test shape (`shapes.ts`): R(x̂) = scale · E(x̂) · (1 + k g(x̂)),
 * with E(x̂) = 1/|A⁻¹x̂| the radius of the ellipsoid with semi-axes `axes` (1 for a sphere) and
 * g = Σ a_lm Y_lm.
 */
export interface RadialSpec {
  scale: number;
  axes: V3;
  k: number;
  coeffs: ArrayLike<number>;
}

/**
 * A radial shape as an implicit one, F = |x| − R(x̂), with exact derivatives. Each degree's part
 * of g is Q_l(x)/|x|^l, Q_l the solid harmonic Σ_m a_lm |x|^l Y_lm(x̂): a homogeneous polynomial
 * of degree l, found once by an exact fit over monomials (they are independent on the sphere by
 * homogeneity) and then differentiated term by term.
 */
export function radialImplicit(spec: RadialSpec): ImplicitShape {
  const L = Math.round(Math.sqrt(spec.coeffs.length)) - 1;
  const polys = Array.from({ length: L + 1 }, (_, l) => solidHarmonic(l, spec.coeffs));
  const ax = spec.axes,
    ia = ax.map((v) => 1 / (v * v));
  const unitE = ax[0] === 1 && ax[1] === 1 && ax[2] === 1;
  const buf = new Float64Array(shCount(L));
  let rMax = 0;
  for (const d of sphereDirections(2000)) rMax = Math.max(rMax, radius(d));
  function radius(d: V3) {
    shEval(L, d, buf);
    let g = 0;
    for (let i = 0; i < buf.length; i++) g += spec.coeffs[i] * buf[i];
    const E = unitE ? 1 : 1 / Math.hypot(d[0] / ax[0], d[1] / ax[1], d[2] / ax[2]);
    return spec.scale * E * (1 + spec.k * g);
  }
  const b = 1.02 * rMax + 1;
  return {
    bounds: [
      [-b, -b, -b],
      [b, b, b],
    ],
    F(x) {
      const r = Math.hypot(x[0], x[1], x[2]);
      return r - radius([x[0] / r, x[1] / r, x[2] / r]);
    },
    jet(x) {
      const xs = localJets(IDENTITY, x);
      const r2 = lin(lin(mul(xs[0], xs[0]), 1, mul(xs[1], xs[1]), 1), 1, mul(xs[2], xs[2]), 1);
      let g: Jet = new Float64Array(10);
      polys.forEach((P, l) => {
        if (P.terms.length === 0) return;
        const q = polyJet(P, x);
        g = lin(g, 1, l === 0 ? q : mul(q, powJ(r2, -l / 2)), 1);
      });
      let R = lin(g, spec.scale * spec.k, null, 0, spec.scale);
      if (!unitE) {
        const e2 = lin(lin(mul(xs[0], xs[0]), ia[0], mul(xs[1], xs[1]), ia[1]), 1, mul(xs[2], xs[2]), ia[2]);
        R = mul(R, mul(sqrtJ(r2), powJ(e2, -0.5)));
      }
      return lin(sqrtJ(r2), 1, R, -1);
    },
  };
}

interface Poly {
  /** [coefficient, i, j, k] for c x^i y^j z^k. */
  terms: [number, number, number, number][];
}

/** Q_l = Σ_m a_lm |x|^l Y_lm(x̂) as monomials, fitted exactly on the sphere. */
function solidHarmonic(l: number, coeffs: ArrayLike<number>): Poly {
  const mons: [number, number, number][] = [];
  for (let i = l; i >= 0; i--) for (let j = l - i; j >= 0; j--) mons.push([i, j, l - i - j]);
  let any = false;
  for (let m = -l; m <= l; m++) if (coeffs[shIndex(l, m)] !== 0) any = true;
  if (!any) return { terms: [] };
  const n = mons.length;
  const M = new Float64Array(n * n),
    rhs = new Float64Array(n);
  const buf = new Float64Array(shCount(l));
  const phi = new Float64Array(n);
  for (const d of sphereDirections(4 * n + 20)) {
    shEval(l, d, buf);
    let y = 0;
    for (let m = -l; m <= l; m++) y += coeffs[shIndex(l, m)] * buf[shIndex(l, m)];
    mons.forEach(([i, j, k], a) => (phi[a] = d[0] ** i * d[1] ** j * d[2] ** k));
    for (let a = 0; a < n; a++) {
      rhs[a] += phi[a] * y;
      for (let c = 0; c < n; c++) M[a * n + c] += phi[a] * phi[c];
    }
  }
  const c = choleskySolve(M, rhs, n);
  return { terms: mons.map(([i, j, k], a) => [c[a], i, j, k]) };
}

/** A polynomial's value, gradient and Hessian at x, term by term. */
function polyJet(P: Poly, x: V3): Jet {
  const o = new Float64Array(10);
  // p(e, n) = x_e^n, and its first and second derivatives
  const pw = (e: number, n: number) => (n < 0 ? 0 : x[e] ** n);
  for (const [c, ...pows] of P.terms) {
    const v = [0, 1, 2].map((e) => pw(e, pows[e]));
    const d1 = [0, 1, 2].map((e) => pows[e] * pw(e, pows[e] - 1));
    const d2 = [0, 1, 2].map((e) => pows[e] * (pows[e] - 1) * pw(e, pows[e] - 2));
    o[0] += c * v[0] * v[1] * v[2];
    o[1] += c * d1[0] * v[1] * v[2];
    o[2] += c * v[0] * d1[1] * v[2];
    o[3] += c * v[0] * v[1] * d1[2];
    o[4] += c * d2[0] * v[1] * v[2];
    o[5] += c * d1[0] * d1[1] * v[2];
    o[6] += c * d1[0] * v[1] * d1[2];
    o[7] += c * v[0] * d2[1] * v[2];
    o[8] += c * v[0] * d1[1] * d1[2];
    o[9] += c * v[0] * v[1] * d2[2];
  }
  return o;
}

/**
 * Curvatures of the zero set at a point from F's jet: with g = ∇F and n = g/|g| (outward), the
 * shape operator is Π ∇²F Π / |g| on the tangent plane. Mean curvature H = (tr ∇²F − nᵀ∇²F n)/(2|g|),
 * Gaussian K = gᵀ adj(∇²F) g / |g|⁴ (Goldman 2005), principal κ = H ± √(H² − K). A sphere of
 * radius r has H = 1/r.
 */
export function surfaceCurvature(j: Jet) {
  const g = [j[1], j[2], j[3]];
  const gl = Math.hypot(g[0], g[1], g[2]);
  const h = (a: number, b: number) => j[HI[a][b]];
  let nHn = 0;
  for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) nHn += g[a] * h(a, b) * g[b];
  nHn /= gl * gl;
  const H = (h(0, 0) + h(1, 1) + h(2, 2) - nHn) / (2 * gl);
  // adjugate of the symmetric Hessian
  const A = [
    [
      h(1, 1) * h(2, 2) - h(1, 2) ** 2,
      h(0, 2) * h(1, 2) - h(0, 1) * h(2, 2),
      h(0, 1) * h(1, 2) - h(0, 2) * h(1, 1),
    ],
    [0, h(0, 0) * h(2, 2) - h(0, 2) ** 2, h(0, 2) * h(0, 1) - h(0, 0) * h(1, 2)],
    [0, 0, h(0, 0) * h(1, 1) - h(0, 1) ** 2],
  ];
  A[1][0] = A[0][1];
  A[2][0] = A[0][2];
  A[2][1] = A[1][2];
  let K = 0;
  for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) K += g[a] * A[a][b] * g[b];
  K /= gl ** 4;
  const disc = Math.sqrt(Math.max(0, H * H - K));
  return { H, K, k1: H + disc, k2: H - disc, n: [g[0] / gl, g[1] / gl, g[2] / gl] as V3 };
}
