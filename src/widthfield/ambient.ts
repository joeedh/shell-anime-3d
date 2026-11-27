import type { Basis } from "./basis";
import type { RadialShape, V3, WidthField } from "./outline";
import { choleskySolve } from "./solve";
import { sphereDirections } from "./views";

/**
 * The ambient spline (`docs/plans/width-field-tied.md`, construction B): the width field is the
 * restriction to the surface of one trivariate tensor quartic B-spline on a uniform grid of
 * spacing h (px),
 *
 *   w(p) = S(p) = Σ_{ijk} c_ijk N(x/h − i) N(y/h − j) N(z/h − k),
 *
 * with N the uniform quartic B-spline on [0, 5). S is C³, so w is C³ on any smooth surface,
 * with no charts, seams or parametrization.
 *
 * Only coefficients whose support meets the surface are kept: the 125 of every grid cell the
 * surface passes through. Cells come from surface samples at spacing ≤ h/16; a sample within
 * h/8 of a cell face also marks the neighbouring cell, so cells the surface only clips are not
 * missed. `weights` throws on a coefficient outside the set rather than dropping it silently.
 *
 * Functions that vanish on the surface leave w unchanged, so BᵀB is singular. Fits add a ridge
 * of 1e-13 of the mean diagonal; solves use the solve's `damping`, which leaves E unchanged, so
 * null directions get no gradient and do not move. A radial-derivative penalty was tried and
 * rejected: the support (5h) is wider than the shape, so it fights the fit at every weight.
 */

/** The 5 nonzero quartic B-spline weights at fractional position u ∈ [0, 1), oldest first. */
export function quartic(u: number, out: Float64Array, o: number) {
  const u2 = u * u,
    u3 = u2 * u,
    u4 = u3 * u,
    v = 1 - u;
  out[o] = (v * v * v * v) / 24;
  out[o + 1] = (-4 * u4 + 12 * u3 - 6 * u2 - 12 * u + 11) / 24;
  out[o + 2] = (6 * u4 - 12 * u3 - 6 * u2 + 12 * u + 11) / 24;
  out[o + 3] = (-4 * u4 + 4 * u3 + 6 * u2 + 4 * u + 1) / 24;
  out[o + 4] = u4 / 24;
}

/** Grid indices are offset by K and packed into one number. */
const K = 1 << 12,
  W = 1 << 13;
const key = (i: number, j: number, k: number) => ((i + K) * W + (j + K)) * W + (k + K);

export class AmbientBasis implements Basis {
  readonly P: number;
  private readonly id = new Map<number, number>();
  private readonly ids = new Int32Array(125);
  private readonly w = new Float64Array(125);
  private readonly n = new Float64Array(15);
  private readonly cell = new Int32Array(3);

  constructor(
    readonly shape: RadialShape,
    readonly h: number,
  ) {
    const margin = 1 / 8;
    const cells = new Set<number>();
    for (const d of this.surfaceDirs(16)) {
      const r = shape(d);
      const lo: number[][] = [];
      for (let a = 0; a < 3; a++) {
        const x = (d[a] * r) / h,
          c = Math.floor(x),
          t = x - c;
        const opts = [c];
        if (t < margin) opts.push(c - 1);
        if (t > 1 - margin) opts.push(c + 1);
        lo.push(opts);
      }
      for (const i of lo[0]) for (const j of lo[1]) for (const k of lo[2]) cells.add(key(i, j, k));
    }
    for (const c of cells) {
      const k0 = (c % W) - K,
        j0 = (Math.floor(c / W) % W) - K,
        i0 = Math.floor(c / (W * W)) - K;
      for (let a = 0; a < 5; a++)
        for (let b = 0; b < 5; b++)
          for (let e = 0; e < 5; e++) {
            const q = key(i0 - 4 + a, j0 - 4 + b, k0 - 4 + e);
            if (!this.id.has(q)) this.id.set(q, this.id.size);
          }
    }
    this.P = this.id.size;
  }

  /** The 125 weights at surface point p; the arrays are scratch buffers reused by the next call. */
  weights(p: V3) {
    const n = this.n,
      cell = this.cell;
    for (let a = 0; a < 3; a++) {
      const x = p[a] / this.h,
        c = Math.floor(x);
      cell[a] = c;
      quartic(x - c, n, 5 * a);
    }
    let cnt = 0;
    for (let a = 0; a < 5; a++)
      for (let b = 0; b < 5; b++) {
        const ab = n[a] * n[5 + b];
        for (let e = 0; e < 5; e++) {
          const v = this.id.get(key(cell[0] - 4 + a, cell[1] - 4 + b, cell[2] - 4 + e));
          if (v === undefined) throw new Error(`ambient: coefficient outside the active set near cell ${cell.join(", ")}`);
          this.ids[cnt] = v;
          this.w[cnt++] = ab * n[10 + e];
        }
      }
    return { ids: this.ids, w: this.w };
  }

  /** Unit directions whose surface points are at spacing about h/perH. */
  surfaceDirs(perH: number) {
    let rMax = 0;
    for (const d of sphereDirections(2000)) rMax = Math.max(rMax, this.shape(d));
    return sphereDirections(Math.ceil((4 * Math.PI * rMax * rMax * perH * perH) / (2 * this.h * this.h)));
  }

  /**
   * Least-squares fit of f on the surface at spacing about h/4:
   * (BᵀB/S + ε d̄ I) c = Bᵀf/S, d̄ the mean diagonal of BᵀB/S.
   */
  fit(f: WidthField, eps = 1e-13) {
    const P = this.P;
    const M = new Float64Array(P * P),
      rhs = new Float64Array(P);
    const dirs = this.surfaceDirs(4);
    const S = dirs.length;
    for (const d of dirs) {
      const r = this.shape(d);
      const p: V3 = [d[0] * r, d[1] * r, d[2] * r];
      const v = f(p);
      const { ids, w } = this.weights(p);
      for (let a = 0; a < 125; a++) {
        const ra = ids[a] * P,
          wa = w[a] / S;
        rhs[ids[a]] += wa * v;
        for (let b = 0; b < 125; b++) M[ra + ids[b]] += wa * w[b];
      }
    }
    let diag = 0;
    for (let a = 0; a < P; a++) diag += M[a * P + a] / P;
    for (let a = 0; a < P; a++) M[a * P + a] += eps * diag;
    return choleskySolve(M, rhs, P);
  }
}
