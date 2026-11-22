import type { Basis } from "./basis";
import type { RadialShape, V3, WidthField } from "./outline";
import { choleskySolve } from "./solve";

/**
 * The cube-sphere atlas basis (`docs/plans/width-field-representation.md`): six overlapping
 * charts in equiangular coordinates, each carrying a uniform tensor B-spline of degree 3 or 4,
 * blended by a C^∞ partition of unity:
 *
 *   w(d) = Σ_k φ_k(d) s_k(α_k, β_k),   φ_k = g_k / Σ_j g_j,   g_k = b(α_k) b(β_k).
 *
 * Chart k ∈ {+x, −x, +y, −y, +z, −z} has α = atan(d_i / d_a), β = atan(d_j / d_a) for d_a of
 * the chart's sign, proper range |α|, |β| ≤ π/4 and extended range π/4 + δ. The bump b is 1 on
 * |s| ≤ π/4 − δ and 0 from π/4 + δ on. The field is C^(degree−1) and has no extraordinary
 * points. The pressure test showed that a C² field (degree 3) keeps an O(1) excess TV(κ_q')
 * however fine the grid, so degree 4 is the candidate and degree 3 the control.
 *
 * Joint least squares on the blend leaves the per-chart splines nearly free in the overlaps
 * (BᵀB is singular), so fields are fitted one chart at a time (`fitPerChart`), and solves add
 * a consistency penalty between overlapping charts (`consistencyPenalty`).
 */

/** Uniform B-spline of degree n on [0, n + 1). */
function card(n: number, x: number): number {
  if (x < 0 || x >= n + 1) return 0;
  if (n === 0) return 1;
  return (x * card(n - 1, x) + (n + 1 - x) * card(n - 1, x - 1)) / n;
}

const psi = (t: number) => (t > 0 ? Math.exp(-1 / t) : 0);
/** C^∞ step from 0 (t ≤ 0) to 1 (t ≥ 1). */
const smoothStep = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : psi(t) / (psi(t) + psi(1 - t)));

/** Chart axes: the chart's own axis a, then the axes of α and β. */
const AXES: [number, number, number][] = [
  [0, 1, 2],
  [1, 2, 0],
  [2, 0, 1],
];

export class AtlasBasis implements Basis {
  readonly P: number;
  /** Coefficients per chart axis. */
  readonly n: number;
  /** Half-width of the extended chart (rad). */
  readonly E: number;
  /** Knot spacing (rad). */
  readonly h: number;
  private readonly ids: Int32Array;
  private readonly w: Float64Array;
  private readonly wa: Float64Array;
  private readonly wb: Float64Array;
  private readonly g = new Float64Array(6);
  private readonly al = new Float64Array(6);
  private readonly be = new Float64Array(6);
  private readonly ab = new Float64Array(2);

  constructor(
    readonly m: number,
    readonly degree = 4,
    readonly delta = 0.2,
  ) {
    this.n = m + degree;
    this.P = 6 * this.n * this.n;
    this.E = Math.PI / 4 + delta;
    this.h = (2 * this.E) / m;
    const k = 3 * (degree + 1) ** 2;
    this.ids = new Int32Array(k);
    this.w = new Float64Array(k);
    this.wa = new Float64Array(degree + 1);
    this.wb = new Float64Array(degree + 1);
  }

  bump(s: number) {
    const d = this.delta;
    return 1 - smoothStep((Math.abs(s) - (Math.PI / 4 - d)) / (2 * d));
  }

  /** Chart coordinates of direction d (unit), or false if d is outside the extended chart. */
  chartCoords(c: number, d: V3, out: Float64Array, k: number) {
    const [a, i, j] = AXES[c >> 1];
    const da = c & 1 ? -d[a] : d[a];
    if (da <= 0) return false;
    const al = Math.atan(d[i] / da),
      be = Math.atan(d[j] / da);
    if (!(Math.abs(al) < this.E && Math.abs(be) < this.E)) return false;
    out[k] = al;
    out[k + 1] = be;
    return true;
  }

  /** The direction at chart coordinates (α, β) of chart c. */
  direction(c: number, al: number, be: number): V3 {
    const [a, i, j] = AXES[c >> 1];
    const d = [0, 0, 0];
    d[a] = c & 1 ? -1 : 1;
    d[i] = Math.tan(al);
    d[j] = Math.tan(be);
    const r = Math.hypot(d[0], d[1], d[2]);
    return [d[0] / r, d[1] / r, d[2] / r];
  }

  /** Appends chart c's spline weights at (α, β), scaled by `scale`, from position `cnt`. */
  private splineWeights(c: number, al: number, be: number, scale: number, cnt: number) {
    const deg = this.degree,
      n = this.n;
    const A = (al + this.E) / this.h,
      B = (be + this.E) / this.h;
    const ia = Math.min(this.m - 1, Math.floor(A)),
      ib = Math.min(this.m - 1, Math.floor(B));
    for (let k = 0; k <= deg; k++) {
      this.wa[k] = card(deg, A - ia + deg - k);
      this.wb[k] = card(deg, B - ib + deg - k);
    }
    const off = c * n * n;
    for (let k = 0; k <= deg; k++) {
      for (let l = 0; l <= deg; l++) {
        this.ids[cnt] = off + (ia + k) * n + (ib + l);
        this.w[cnt++] = scale * this.wa[k] * this.wb[l];
      }
    }
    return cnt;
  }

  /** Chart c's unblended weights at direction d, or undefined outside its extended range. */
  chartWeights(c: number, d: V3) {
    const tmp = this.al;
    if (!this.chartCoords(c, unitV(d), tmp, 0)) return undefined;
    const cnt = this.splineWeights(c, tmp[0], tmp[1], 1, 0);
    return { ids: this.ids.subarray(0, cnt), w: this.w.subarray(0, cnt) };
  }

  /** Blended weights; the arrays are scratch buffers reused by the next call. */
  weights(p: V3) {
    const d = unitV(p);
    let G = 0;
    const ab = this.ab;
    for (let c = 0; c < 6; c++) {
      this.g[c] = 0;
      if (!this.chartCoords(c, d, ab, 0)) continue;
      this.al[c] = ab[0];
      this.be[c] = ab[1];
      this.g[c] = this.bump(ab[0]) * this.bump(ab[1]);
      G += this.g[c];
    }
    let cnt = 0;
    for (let c = 0; c < 6; c++) {
      if (this.g[c] === 0) continue;
      cnt = this.splineWeights(c, this.al[c], this.be[c], this.g[c] / G, cnt);
    }
    return { ids: this.ids.subarray(0, cnt), w: this.w.subarray(0, cnt) };
  }

  /**
   * Least-squares fit of f on the surface, one chart at a time, on a uniform (α, β) grid with
   * `perCell` samples per knot interval and axis over the whole extended chart.
   */
  fitPerChart(shape: RadialShape, f: WidthField, perCell = 3) {
    const c = new Float64Array(this.P);
    const nn = this.n * this.n;
    const g = this.m * perCell;
    for (let k = 0; k < 6; k++) {
      const M = new Float64Array(nn * nn),
        b = new Float64Array(nn);
      for (let a = 0; a < g; a++) {
        for (let q = 0; q < g; q++) {
          const al = -this.E + ((a + 0.5) * 2 * this.E) / g,
            be = -this.E + ((q + 0.5) * 2 * this.E) / g;
          const d = this.direction(k, al, be);
          const r = shape(d);
          const v = f([d[0] * r, d[1] * r, d[2] * r]);
          const cnt = this.splineWeights(k, al, be, 1, 0);
          const off = k * nn;
          for (let x = 0; x < cnt; x++) {
            const ix = this.ids[x] - off;
            b[ix] += this.w[x] * v;
            for (let y = 0; y < cnt; y++) M[ix * nn + this.ids[y] - off] += this.w[x] * this.w[y];
          }
        }
      }
      c.set(choleskySolve(M, b, nn), k * nn);
    }
    return c;
  }

  /**
   * R with cᵀRc = mean over overlap samples and chart pairs of (s_j − s_k)², from `dirs`
   * (unit directions; those inside a single chart's extended range are skipped). P × P dense.
   */
  consistencyPenalty(dirs: readonly V3[]) {
    const P = this.P;
    const R = new Float64Array(P * P);
    let rows = 0;
    const ab = new Float64Array(12);
    const ids = new Int32Array(2 * (this.degree + 1) ** 2);
    const w = new Float64Array(ids.length);
    for (const d of dirs) {
      const inside: number[] = [];
      for (let c = 0; c < 6; c++) if (this.chartCoords(c, d, ab, 2 * c)) inside.push(c);
      for (let x = 0; x < inside.length; x++) {
        for (let y = x + 1; y < inside.length; y++) {
          const j = inside[x],
            k = inside[y];
          let cnt = this.splineWeights(j, ab[2 * j], ab[2 * j + 1], 1, 0);
          cnt = this.splineWeights(k, ab[2 * k], ab[2 * k + 1], -1, cnt);
          ids.set(this.ids.subarray(0, cnt));
          w.set(this.w.subarray(0, cnt));
          for (let a = 0; a < cnt; a++) for (let b = 0; b < cnt; b++) R[ids[a] * P + ids[b]] += w[a] * w[b];
          rows++;
        }
      }
    }
    for (let i = 0; i < R.length; i++) R[i] /= rows;
    return { R, rows };
  }
}

function unitV(p: V3): V3 {
  const r = Math.hypot(p[0], p[1], p[2]);
  return [p[0] / r, p[1] / r, p[2] / r];
}
