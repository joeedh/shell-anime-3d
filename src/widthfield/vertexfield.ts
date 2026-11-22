import type { Basis } from "./basis";
import { LoopSurface } from "./loop";
import type { RadialShape, V3 } from "./outline";
import { cross, dot, icosphereHierarchy, locate, placeOnShape, unit } from "./trimesh";
import type { Icosphere } from "./trimesh";

/**
 * The vertex basis (`docs/plans/width-field-vertex.md`): a scalar per vertex of an icosphere
 * placed on the analytic shape, extended by the Loop limit. A surface point p is mapped to
 * the point of the Loop limit surface S_L on the ray along p's direction, and the field there
 * is the Loop limit of the control values. Field and chart are subdivided together, so the
 * field is C² on S_L away from the 12 valence-5 vertices.
 *
 * Ray inversion: find patch t and (u, v) with S_L(t, u, v) ∥ d, i.e. F = (S·e1, S·e2) = 0 for
 * e1, e2 ⟂ d. Newton with the box spline's analytic derivatives on regular patches and
 * one-sided differences (step scaled to the distance from the corner) on irregular ones.
 * A step that leaves the triangle is clipped at the edge and continued in the neighbour, in
 * the neighbour's (u, v); restarting from the ray's barycentrics instead 2-cycles next to
 * extraordinary vertices (pressure test, claim 5).
 */

export interface PatchPoint {
  t: number;
  u: number;
  v: number;
}

export const inversionStats = { calls: 0, iterations: 0, hops: 0, maxIterations: 0, failures: 0 };

export class VertexBasis implements Basis {
  readonly P: number;
  readonly surface: LoopSurface;
  readonly ico: Icosphere;
  readonly level: number;
  private hint: (PatchPoint & { d: V3 }) | undefined;

  constructor(shape: RadialShape, level: number) {
    this.level = level;
    this.ico = icosphereHierarchy(level);
    const X = placeOnShape(this.ico.dirs, this.ico.counts[level], shape);
    this.surface = new LoopSurface(X, this.ico.tris[level]);
    this.P = X.length;
  }

  /** Control positions. */
  get X() {
    return this.surface.X;
  }

  private readonly fr = new Float64Array(9);

  /** S_L and its parameter derivatives at (t, u, v). */
  private frame(t: number, u: number, v: number) {
    const s = this.surface;
    const f = this.fr;
    if (s.regularFrame(t, u, v, f)) {
      return { S: [f[0], f[1], f[2]] as V3, Su: [f[3], f[4], f[5]] as V3, Sv: [f[6], f[7], f[8]] as V3 };
    }
    const S = s.position(t, u, v);
    // irregular: one-sided differences that stay inside the triangle
    const rho = Math.min(Math.hypot(u, v), Math.hypot(u - 1, v), Math.hypot(u, v - 1));
    const h = Math.max(1e-12, Math.min(1e-7, 1e-4 * rho));
    const su = u + v + h <= 1 ? h : -h;
    const sv = u + v + h <= 1 ? h : -h;
    const Pu = s.position(t, u + su, v),
      Pv = s.position(t, u, v + sv);
    return {
      S,
      Su: [(Pu[0] - S[0]) / su, (Pu[1] - S[1]) / su, (Pu[2] - S[2]) / su] as V3,
      Sv: [(Pv[0] - S[0]) / sv, (Pv[1] - S[1]) / sv, (Pv[2] - S[2]) / sv] as V3,
    };
  }

  /**
   * The patch point of S_L on the ray along d (any length).
   *
   * The parametrization is singular at an extraordinary corner (its Jacobian goes to 0, since
   * the subdominant eigenvalue 0.452 < 1/2), and a control vertex's limit point is not on its
   * own ray. So a start near such a corner is moved 1e-3 away from it, and a failed solve is
   * retried from the centroids of the triangles around the start.
   */
  invert(dIn: V3, hint?: PatchPoint): PatchPoint {
    const d = unit(dIn);
    inversionStats.calls++;
    let start: PatchPoint;
    if (hint) start = hint;
    else {
      const t = locate(this.ico, d);
      const [u, v] = this.rayBarycentrics(t, d);
      start = this.awayFromCorner({ t, u, v });
    }
    let r = this.newton(d, start);
    if (r.ok) return r.p;
    const tries = new Set<number>([start.t]);
    for (const v of this.surface.T[start.t]) for (const tt of this.trisAround(v)) tries.add(tt);
    for (const t of tries) {
      r = this.newton(d, { t, u: 1 / 3, v: 1 / 3 });
      if (r.ok) return r.p;
    }
    inversionStats.failures++;
    return r.p;
  }

  private around?: number[][];
  private trisAround(v: number) {
    if (!this.around) {
      this.around = Array.from({ length: this.P }, () => []);
      this.surface.T.forEach((tri, i) => tri.forEach((x) => this.around![x].push(i)));
    }
    return this.around[v];
  }

  private awayFromCorner(p: PatchPoint): PatchPoint {
    const tri = this.surface.T[p.t];
    const bary = [1 - p.u - p.v, p.u, p.v];
    for (let k = 0; k < 3; k++) {
      if (this.surface.valence(tri[k]) === 6 || bary[k] < 1 - 1e-3) continue;
      // move toward the centroid until the corner's barycentric is 1 − 1e-3
      const s = (bary[k] - (1 - 1e-3)) / (bary[k] - 1 / 3);
      const b = bary.map((x) => x + s * (1 / 3 - x));
      return { t: p.t, u: b[1], v: b[2] };
    }
    return p;
  }

  private newton(d: V3, start: PatchPoint): { p: PatchPoint; ok: boolean } {
    const a: V3 = Math.abs(d[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const e1 = unit(cross(d, a)),
      e2 = cross(d, e1);
    let { t, u, v } = start;
    let ok = false;
    let it = 0;
    for (; it < 60; it++) {
      const { S, Su, Sv } = this.frame(t, u, v);
      const f1 = dot(S, e1),
        f2 = dot(S, e2);
      const scale = Math.hypot(S[0], S[1], S[2]);
      if (Math.hypot(f1, f2) < 1e-14 * scale && dot(S, d) > 0) {
        ok = true;
        break;
      }
      const j11 = dot(Su, e1),
        j12 = dot(Sv, e1),
        j21 = dot(Su, e2),
        j22 = dot(Sv, e2);
      const det = j11 * j22 - j12 * j21;
      if (det === 0) break;
      let du = -(j22 * f1 - j12 * f2) / det,
        dv = -(j11 * f2 - j21 * f1) / det;
      // clip at the triangle's boundary and continue in the neighbour
      const nu = u + du,
        nv = v + dv,
        nw = 1 - nu - nv;
      if (nu >= 0 && nv >= 0 && nw >= 0) {
        u = nu;
        v = nv;
        // Newton converges quadratically: after a step this small the error is below 1e-16
        if (Math.hypot(du, dv) < 1e-8 && this.surface.isRegular(t)) {
          ok = true;
          break;
        }
        if (Math.hypot(du, dv) < 1e-15) break;
        continue;
      }
      let s = 1,
        edge = -1;
      const w = 1 - u - v;
      // edge 0: v = 0 (a–b), edge 1: w = 0 (b–c), edge 2: u = 0 (c–a)
      if (nv < 0 && v - nv > 0 && v / (v - nv) < s) [s, edge] = [v / (v - nv), 0];
      if (nw < 0 && w - nw > 0 && w / (w - nw) < s) [s, edge] = [w / (w - nw), 1];
      if (nu < 0 && u - nu > 0 && u / (u - nu) < s) [s, edge] = [u / (u - nu), 2];
      du *= s;
      dv *= s;
      u += du;
      v += dv;
      if (edge < 0) continue;
      const n = this.surface.neighbour[3 * t + edge];
      if (n < 0) break;
      const tri = this.surface.T[t],
        bary = [1 - u - v, u, v];
      const x = tri[edge],
        y = tri[(edge + 1) % 3];
      const bx = Math.max(0, bary[edge]),
        by = Math.max(0, bary[(edge + 1) % 3]);
      const ntri = this.surface.T[n];
      const nb = [0, 0, 0];
      nb[ntri.indexOf(x)] = bx / (bx + by);
      nb[ntri.indexOf(y)] = by / (bx + by);
      t = n;
      u = nb[1];
      v = nb[2];
      inversionStats.hops++;
    }
    inversionStats.iterations += it;
    inversionStats.maxIterations = Math.max(inversionStats.maxIterations, it);
    return { p: { t, u, v }, ok };
  }

  /** Barycentrics (u, v) of the ray along d in the control triangle t's plane. */
  private rayBarycentrics(t: number, d: V3): [number, number] {
    const [ia, ib, ic] = this.surface.T[t];
    const A = this.X[ia],
      B = this.X[ib],
      C = this.X[ic];
    const ab: V3 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]],
      ac: V3 = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    const n = cross(ab, ac);
    const s = dot(n, A) / dot(n, d);
    const P: V3 = [d[0] * s - A[0], d[1] * s - A[1], d[2] * s - A[2]];
    const d00 = dot(ab, ab),
      d01 = dot(ab, ac),
      d11 = dot(ac, ac),
      d20 = dot(P, ab),
      d21 = dot(P, ac);
    const den = d00 * d11 - d01 * d01;
    return [(d11 * d20 - d01 * d21) / den, (d00 * d21 - d01 * d20) / den];
  }

  /**
   * Basis weights at a surface point. Consecutive calls from a search are close, so the
   * previous patch point is the Newton start when the direction is near the previous one.
   */
  weights(p: V3) {
    const d = unit(p);
    const h = this.hint && dot(this.hint.d, d) > 0.9999 ? this.hint : undefined;
    const pp = this.invert(d, h);
    this.hint = { ...pp, d };
    return this.surface.weights(pp.t, pp.u, pp.v);
  }
}
