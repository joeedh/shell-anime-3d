import type { BasisD2 } from "./basis";
import type { RadialShape, V3, WidthField } from "./outline";
import { choleskySolve } from "./solve";
import { sphereDirections } from "./views";
import type { SurfaceSamples } from "./general/mesh";

function* samplePoints(s: SurfaceSamples): Iterable<V3> {
  for (let i = 0; i < s.n; i++) yield [s.p[3 * i], s.p[3 * i + 1], s.p[3 * i + 2]];
}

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

/** The first and second derivatives (in u) of the 5 weights of `quartic`. */
export function quarticD(u: number, d1: Float64Array, d2: Float64Array, o: number) {
  const u2 = u * u,
    u3 = u2 * u,
    v = 1 - u;
  d1[o] = (-v * v * v) / 6;
  d1[o + 1] = (-16 * u3 + 36 * u2 - 12 * u - 12) / 24;
  d1[o + 2] = (24 * u3 - 36 * u2 - 12 * u + 12) / 24;
  d1[o + 3] = (-16 * u3 + 12 * u2 + 12 * u + 4) / 24;
  d1[o + 4] = u3 / 6;
  d2[o] = (v * v) / 2;
  d2[o + 1] = (-48 * u2 + 72 * u - 12) / 24;
  d2[o + 2] = (72 * u2 - 72 * u - 12) / 24;
  d2[o + 3] = (-48 * u2 + 24 * u + 12) / 24;
  d2[o + 4] = u2 / 2;
}

/** Grid indices are offset by K and packed into one number. */
const K = 1 << 12,
  W = 1 << 13;
const key = (i: number, j: number, k: number) => ((i + K) * W + (j + K)) * W + (k + K);

export class AmbientBasis implements BasisD2 {
  readonly P: number;
  private readonly id = new Map<number, number>();
  private readonly ids = new Int32Array(125);
  private readonly w = new Float64Array(125);
  private readonly n = new Float64Array(15);
  private readonly cell = new Int32Array(3);
  private readonly d1 = new Float64Array(15);
  private readonly d2 = new Float64Array(15);
  private readonly g = new Float64Array(375);
  private readonly H = new Float64Array(750);

  /** The shape when built from a radial shape; undefined when built from samples. */
  readonly shape: RadialShape | undefined;
  /** The surface samples when built from them (`general/mesh.ts`). */
  readonly samples: SurfaceSamples | undefined;

  /**
   * From a radial shape (cells from directions, as every earlier rung: the id order is part of
   * the checkpoint format), or from area-weighted surface samples at spacing ≤ h/16.
   */
  constructor(
    source: RadialShape | SurfaceSamples,
    readonly h: number,
  ) {
    const margin = 1 / 8;
    const cells = new Set<number>();
    const points: Iterable<V3> =
      typeof source === "function"
        ? this.radialPoints((this.shape = source))
        : samplePoints((this.samples = source));
    for (const p of points) {
      const lo: number[][] = [];
      for (let a = 0; a < 3; a++) {
        const x = p[a] / h,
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

  /**
   * The coefficients on `fine` (a basis at h/2) of the field c on this basis: the same spline,
   * exactly. The uniform quartic B-spline refines as
   *
   *   N(t) = Σ_{m=0..5} C(5, m)/16 · N(2t − m),
   *
   * so coarse coefficient i feeds fine coefficients 2i + m per axis, with the tensor product of
   * those weights. Fine coefficients outside `fine`'s set have no support on the surface and are
   * dropped.
   */
  refineTo(fine: AmbientBasis, c: ArrayLike<number>) {
    if (Math.abs(fine.h * 2 - this.h) > 1e-12 * this.h)
      throw new Error("ambient: refineTo needs fine.h = h/2");
    const r = [1, 5, 10, 10, 5, 1].map((v) => v / 16);
    const out = new Float64Array(fine.P);
    for (const [q, v] of this.id) {
      const k0 = (q % W) - K,
        j0 = (Math.floor(q / W) % W) - K,
        i0 = Math.floor(q / (W * W)) - K;
      const cv = c[v];
      if (cv === 0) continue;
      for (let a = 0; a < 6; a++)
        for (let b = 0; b < 6; b++)
          for (let e = 0; e < 6; e++) {
            const id = fine.id.get(key(2 * i0 + a, 2 * j0 + b, 2 * k0 + e));
            if (id !== undefined) out[id] += cv * r[a] * r[b] * r[e];
          }
    }
    return out;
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
          if (v === undefined)
            throw new Error(`ambient: coefficient outside the active set near cell ${cell.join(", ")}`);
          this.ids[cnt] = v;
          this.w[cnt++] = ab * n[10 + e];
        }
      }
    return { ids: this.ids, w: this.w };
  }

  private *radialPoints(shape: RadialShape): Iterable<V3> {
    for (const d of this.surfaceDirs(16)) {
      const r = shape(d);
      yield [d[0] * r, d[1] * r, d[2] * r];
    }
  }

  /**
   * The 125 weights at p with their gradients and Hessians in x: `g` holds 3 entries per weight
   * (x, y, z), `H` 6 (xx, xy, xz, yy, yz, zz). Scratch buffers, reused by the next call.
   */
  weightsD2(p: V3) {
    const { ids, w } = this.weights(p);
    const n = this.n,
      d1 = this.d1,
      d2 = this.d2,
      h = this.h;
    for (let a = 0; a < 3; a++) {
      const x = p[a] / h;
      quarticD(x - Math.floor(x), d1, d2, 5 * a);
    }
    const g = this.g,
      H = this.H;
    let cnt = 0;
    for (let a = 0; a < 5; a++)
      for (let b = 0; b < 5; b++)
        for (let e = 0; e < 5; e++) {
          const X = n[a],
            Y = n[5 + b],
            Z = n[10 + e],
            X1 = d1[a] / h,
            Y1 = d1[5 + b] / h,
            Z1 = d1[10 + e] / h;
          g[3 * cnt] = X1 * Y * Z;
          g[3 * cnt + 1] = X * Y1 * Z;
          g[3 * cnt + 2] = X * Y * Z1;
          H[6 * cnt] = (d2[a] / (h * h)) * Y * Z;
          H[6 * cnt + 1] = X1 * Y1 * Z;
          H[6 * cnt + 2] = X1 * Y * Z1;
          H[6 * cnt + 3] = (X * d2[5 + b] * Z) / (h * h);
          H[6 * cnt + 4] = X * Y1 * Z1;
          H[6 * cnt + 5] = (X * Y * d2[10 + e]) / (h * h);
          cnt++;
        }
    return { ids, w, g, H };
  }

  /** Unit directions whose surface points are at spacing about h/perH (radial shapes only). */
  surfaceDirs(perH: number) {
    const shape = this.radial();
    let rMax = 0;
    for (const d of sphereDirections(2000)) rMax = Math.max(rMax, shape(d));
    return sphereDirections(Math.ceil((4 * Math.PI * rMax * rMax * perH * perH) / (2 * this.h * this.h)));
  }

  /** The radial shape; throws for a basis built from samples. */
  radial() {
    if (!this.shape) throw new Error("ambient: this basis was built from samples, not a radial shape");
    return this.shape;
  }

  /**
   * Least-squares fit of f on the surface, at spacing about h/4 (radial) or over the samples
   * weighted by area: (BᵀWB + ε d̄ I) c = BᵀWf, W the normalized weights, d̄ the mean diagonal.
   */
  fit(f: WidthField, eps = 1e-13) {
    const P = this.P;
    const M = new Float64Array(P * P),
      rhs = new Float64Array(P);
    // each point's weight is 1/div; the radial path keeps its old arithmetic (w/S) exactly
    const pts: { p: V3; div: number }[] = [];
    if (this.samples) {
      const sm = this.samples;
      let A = 0;
      for (let i = 0; i < sm.n; i++) A += sm.w[i];
      for (let i = 0; i < sm.n; i++)
        pts.push({ p: [sm.p[3 * i], sm.p[3 * i + 1], sm.p[3 * i + 2]], div: A / sm.w[i] });
    } else {
      const dirs = this.surfaceDirs(4);
      for (const d of dirs) {
        const r = this.radial()(d);
        pts.push({ p: [d[0] * r, d[1] * r, d[2] * r], div: dirs.length });
      }
    }
    for (const { p, div } of pts) {
      const v = f(p);
      const { ids, w } = this.weights(p);
      for (let a = 0; a < 125; a++) {
        const ra = ids[a] * P,
          wa = w[a] / div;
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
