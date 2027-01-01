import type { OrthoView, V3 } from "../outline";
import { projectToSurface } from "./mesh";
import type { ImplicitShape } from "./implicit";
import type { TriMesh } from "./mesh";
import type { WidthJet } from "./width";

/**
 * Trimming (`docs/plans/width-field-nonconvex.md`): a candidate outline point q is on the
 * boundary of the union of discs only if no disc contains it,
 *
 *   D(q) = max_p (w(p) − |P(p) − q|) ≤ tol,
 *
 * the maximum over every surface point, front and back, of every surface. Outside the union D
 * is minus the distance to it. A candidate's own generator point gives exactly 0.
 *
 * D comes from the mesh vertices, bucketed on the screen, then each local maximum of
 * f(p) = w(p) − |P(p) − q| over the mesh (by vertex adjacency) with f above −margin is refined
 * by Newton on the surface. A vertex underestimates its local maximum by about s²|∇²f|/8 at
 * spacing s (0.1 px at 2 px; more on thin rims), well inside the 1 px margin.
 */

const HI = [
  [4, 5, 6],
  [5, 7, 8],
  [6, 8, 9],
];

export interface DiscMax {
  surface: number;
  p: V3;
  f: number;
}

/** How a `refineMax` ascent ended (for the depth trace). */
export type AscentExit = "converged" | "snap" | "cone" | "stall" | "capped" | "last";

/** One seed of a `maxima` call and its ascent (`docs/plans/lost-cover.md`, step 0). */
export interface SeedTrace {
  v: number;
  surface: number;
  /** f at the seed vertex, and the seed's and the ascent end's 3D distance to own.p (NaN without own). */
  fSeed: number;
  seedDist: number;
  f: number;
  endDist: number;
  iters: number;
  exit: AscentExit;
  /** Dropped as a copy of an earlier maximum (within 1e-6). */
  copy: boolean;
}

/** One `maxima` call, with `DiscUnion.traceSink` set. */
export interface MaximaTrace {
  q: [number, number];
  own?: { surface: number; p: V3 };
  /** The stopAbove exit: the vertex returned, unrefined. */
  early?: { v: number; f: number };
  seeds: SeedTrace[];
}

/** A start for `fromStarts`: a point on a surface, usually a maximum found at a nearby q. */
export interface Start {
  surface: number;
  p: V3;
}

export class DiscUnion {
  /** All vertices of all meshes, xyz packed, and their surface and width. */
  private readonly pos: Float64Array;
  private readonly surf: Int32Array;
  private readonly w: Float64Array;
  /** Vertex adjacency (CSR). */
  private readonly adjStart: Int32Array;
  private readonly adj: Int32Array;
  readonly wMax: number;
  private view: OrthoView | undefined;
  private px = new Float64Array(0);
  private py = new Float64Array(0);
  private cells = new Map<number, number[]>();
  private cellSize = 1;
  /** Refinements of local maxima since construction (for cost reports). */
  refinements = 0;
  /** Of these, the ones that ended before a maximum: D may be too low there. */
  unfinished = 0;
  /** f at the vertices near the current query, valid where stamp equals tag. */
  private readonly fv: Float64Array;
  /** Mean edge length of each mesh. */
  private readonly spacing: number[];
  private readonly stamp: Int32Array;
  private tag = 0;
  /** Diagnostics only: when set, each `maxima` call is recorded here. */
  traceSink: MaximaTrace[] | undefined;
  /** Diagnostics only: false turns off `refineMax`'s snap to own (`docs/plans/lost-cover.md`). */
  snap = true;
  /** Whether the last `maxima` call ended at the stopAbove exit (one unrefined vertex). */
  lastEarly = false;
  /** Ascent iterations since construction, all sources (for cost reports). */
  iterations = 0;
  /** Ascents from `fromStarts`, and the unfinished ones among them (also in `unfinished`). */
  startAscents = 0;
  startsUnfinished = 0;
  /** How the last `refineMax` ended, and after how many iterations. */
  private exit: AscentExit = "converged";
  private iters = 0;

  constructor(
    readonly surfaces: ImplicitShape[],
    meshes: TriMesh[],
    readonly width: WidthJet,
    readonly margin = 1,
  ) {
    const nv = meshes.reduce((a, m) => a + m.pos.length / 3, 0);
    this.pos = new Float64Array(3 * nv);
    this.surf = new Int32Array(nv);
    this.w = new Float64Array(nv);
    const deg = new Int32Array(nv + 1);
    let off = 0;
    const edges: [number, number][] = [];
    meshes.forEach((m, s) => {
      const n = m.pos.length / 3;
      this.pos.set(m.pos, 3 * off);
      this.surf.fill(s, off, off + n);
      for (let t = 0; t < m.tri.length; t += 3)
        for (let e = 0; e < 3; e++) {
          // each undirected edge appears once per direction in a closed mesh; keep a < b
          const a = off + m.tri[t + e],
            b = off + m.tri[t + ((e + 1) % 3)];
          edges.push([a, b]);
        }
      off += n;
    });
    for (const [a, b] of edges) {
      deg[a + 1]++;
      deg[b + 1]++;
    }
    for (let i = 0; i < nv; i++) deg[i + 1] += deg[i];
    this.adjStart = deg;
    this.adj = new Int32Array(deg[nv]);
    const fill = deg.slice(0, nv);
    for (const [a, b] of edges) {
      this.adj[fill[a]++] = b;
      this.adj[fill[b]++] = a;
    }
    let wMax = 0;
    for (let i = 0; i < nv; i++) {
      this.w[i] = width.jet([this.pos[3 * i], this.pos[3 * i + 1], this.pos[3 * i + 2]])[0];
      wMax = Math.max(wMax, this.w[i]);
    }
    this.wMax = wMax;
    this.spacing = meshes.map((m) => {
      let L = 0;
      for (let t = 0; t < m.tri.length; t += 3) {
        const a = m.tri[t],
          b = m.tri[t + 1];
        L += Math.hypot(
          m.pos[3 * a] - m.pos[3 * b],
          m.pos[3 * a + 1] - m.pos[3 * b + 1],
          m.pos[3 * a + 2] - m.pos[3 * b + 2],
        );
      }
      return L / (m.tri.length / 3);
    });
    this.fv = new Float64Array(nv);
    this.stamp = new Int32Array(nv);
  }

  setView(view: OrthoView) {
    this.view = view;
    const nv = this.w.length;
    this.px = new Float64Array(nv);
    this.py = new Float64Array(nv);
    this.cellSize = this.wMax + this.margin;
    this.cells = new Map();
    for (let i = 0; i < nv; i++) {
      const x = this.pos[3 * i],
        y = this.pos[3 * i + 1],
        z = this.pos[3 * i + 2];
      const u = x * view.e1[0] + y * view.e1[1] + z * view.e1[2],
        v = x * view.e2[0] + y * view.e2[1] + z * view.e2[2];
      this.px[i] = u;
      this.py[i] = v;
      const k = this.cellKey(Math.floor(u / this.cellSize), Math.floor(v / this.cellSize));
      const c = this.cells.get(k);
      if (c) c.push(i);
      else this.cells.set(k, [i]);
    }
  }

  private cellKey(i: number, j: number) {
    return (i + 32768) * 65536 + (j + 32768);
  }

  /**
   * The local maxima of f(p) = w(p) − |P(p) − q| above −margin, refined, deduplicated.
   * `own`, a candidate's generator point, is flagged so callers can separate it.
   */
  maxima(q: readonly [number, number], stopAbove = Infinity, own?: { surface: number; p: V3 }): DiscMax[] {
    const R = this.wMax + this.margin,
      C = this.cellSize;
    const near: number[] = [];
    const f = this.fv,
      stamp = this.stamp,
      tag = ++this.tag;
    const i0 = Math.floor((q[0] - R) / C),
      i1 = Math.floor((q[0] + R) / C),
      j0 = Math.floor((q[1] - R) / C),
      j1 = Math.floor((q[1] + R) / C);
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++) {
        const c = this.cells.get(this.cellKey(i, j));
        if (!c) continue;
        for (const v of c) {
          const r = Math.hypot(this.px[v] - q[0], this.py[v] - q[1]);
          if (r > R) continue;
          f[v] = this.w[v] - r;
          stamp[v] = tag;
          near.push(v);
        }
      }
    const out: DiscMax[] = [];
    // a vertex above stopAbove already settles a sign test: f there is a lower bound on D.
    // The highest vertex is returned, the tightest such bound (refineLenses relies on it)
    let top = -1;
    for (const v of near) if (f[v] > stopAbove && (top < 0 || f[v] > f[top])) top = v;
    const tr: MaximaTrace | undefined = this.traceSink && { q: [q[0], q[1]], own, seeds: [] };
    if (tr) this.traceSink!.push(tr);
    this.lastEarly = top >= 0;
    if (top >= 0) {
      if (tr) tr.early = { v: top, f: f[top] };
      return [{ surface: this.surf[top], p: this.vertex(top), f: f[top] }];
    }
    const cand: number[] = [];
    for (const v of near) {
      const fv = f[v];
      if (fv <= -this.margin) continue;
      let isMax = true;
      for (let k = this.adjStart[v]; k < this.adjStart[v + 1]; k++) {
        const u = this.adj[k];
        if (stamp[u] !== tag) continue;
        // ties go to the lower index, so a flat pair yields one maximum
        if (f[u] > fv || (f[u] === fv && u < v)) {
          isMax = false;
          break;
        }
      }
      if (isMax) cand.push(v);
    }
    // Every candidate is refined, and copies are dropped only once refined: two true maxima can
    // lie within a few mesh edges (a vanishing corner), so merging by vertex distance loses one
    // (`docs/plans/outline-failures.md`, fix 3)
    cand.sort((a, b) => f[b] - f[a]);
    for (const v of cand) {
      const s = this.surf[v];
      const x = [this.pos[3 * v], this.pos[3 * v + 1], this.pos[3 * v + 2]];
      const dOwn = () => (own ? Math.hypot(x[0] - own.p[0], x[1] - own.p[1], x[2] - own.p[2]) : NaN);
      const seedDist = tr ? dOwn() : NaN;
      const r = this.refineMax(s, q, x, own && own.surface === s ? own.p : undefined);
      if (r === null) continue;
      const copy = out.some(
        (o) => o.surface === s && Math.hypot(o.p[0] - x[0], o.p[1] - x[1], o.p[2] - x[2]) < 1e-6,
      );
      if (tr) {
        const [exit, iters, endDist] = [this.exit, this.iters, dOwn()];
        tr.seeds.push({ v, surface: s, fSeed: f[v], seedDist, f: r, endDist, iters, exit, copy });
      }
      if (copy) continue;
      out.push({ surface: s, p: x as unknown as V3, f: r });
    }
    return out;
  }

  /**
   * 3 mean mesh edges on surface s. A tail whose cusps are more than twice this apart counts as
   * long (`arcs.ts`). `maxima` no longer merges by it (fix 3).
   */
  tailScale(s: number) {
    return 3 * this.spacing[s];
  }

  private vertex(v: number): V3 {
    return [this.pos[3 * v], this.pos[3 * v + 1], this.pos[3 * v + 2]];
  }

  /**
   * D(q), and D over the maxima other than the candidate's own generator point (−margin if
   * there are none): the trimming test uses the latter, since the own maximum is exactly 0.
   * With `stopAbove`, a vertex with f above it ends the search early (a sign test): the own
   * maximum is 0, so such a vertex is never the candidate's own.
   */
  depth(q: readonly [number, number], own?: { surface: number; p: V3 }, stopAbove = Infinity) {
    const ms = this.maxima(q, stopAbove, own);
    let D = -Infinity,
      other = -this.margin;
    for (const m of ms) {
      D = Math.max(D, m.f);
      const isOwn =
        own !== undefined &&
        m.surface === own.surface &&
        Math.hypot(m.p[0] - own.p[0], m.p[1] - own.p[1], m.p[2] - own.p[2]) < 1e-5;
      if (!isOwn) other = Math.max(other, m.f);
    }
    return { D, other, maxima: ms };
  }

  /**
   * Newton ascent of f on surface s from x (in place), ending early at `own` (a candidate's
   * generator point, where f is exactly 0). Each step is retracted onto the surface and halved
   * until f does not fall. Returns f at the maximum.
   *
   * The step is g_k/|λ_k| along each eigenvector of the Riemannian Hessian in the tangent plane:
   * Newton's step (at most 2 px) where both λ < 0, and uphill along both (at most 1 px) elsewhere.
   * A plain gradient step creeps on a shallow ridge, and stopping there reports a D that is too
   * low, so a hidden point looks visible (`docs/plans/outline-failures.md`, fix 1).
   *
   * Newton steps under 1e-6 px are taken without the line search and end the ascent: w's
   * coefficients cancel, so f carries rounding noise of about 1e-12 and can't judge them.
   *
   * ∇f = ∇w − v, ∇²f = ∇²w − (E − v vᵀ)/r, with u = (P − q)/r, v = u₁e₁ + u₂e₂, E = e₁e₁ᵀ + e₂e₂ᵀ;
   * on the surface Hess_S f = Π ∇²f Π − (n·∇f) Π ∇²F Π / |∇F|.
   */
  private refineMax(s: number, q: readonly [number, number], x: number[], own?: V3): number | null {
    this.refinements++;
    const surf = this.surfaces[s],
      view = this.view!;
    const { e1, e2 } = view;
    const fAt = (y: number[]) => {
      const wj = this.width.jet(y as unknown as V3)[0];
      const P0 = y[0] * e1[0] + y[1] * e1[1] + y[2] * e1[2] - q[0],
        P1 = y[0] * e2[0] + y[1] * e2[1] + y[2] * e2[2] - q[1];
      return wj - Math.hypot(P0, P1);
    };
    let fx = fAt(x);
    for (let it = 0; it < 200; it++) {
      const Fj = surf.jet(x as unknown as V3),
        wj = this.width.jet(x as unknown as V3);
      const gl = Math.hypot(Fj[1], Fj[2], Fj[3]);
      const n = [Fj[1] / gl, Fj[2] / gl, Fj[3] / gl];
      const P0 = x[0] * e1[0] + x[1] * e1[1] + x[2] * e1[2] - q[0],
        P1 = x[0] * e2[0] + x[1] * e2[1] + x[2] * e2[2] - q[1];
      const r = Math.hypot(P0, P1);
      const u = [P0 / r, P1 / r];
      const v = [0, 1, 2].map((i) => u[0] * e1[i] + u[1] * e2[i]);
      const gf = [0, 1, 2].map((i) => wj[1 + i] - v[i]);
      const Hf = [0, 1, 2].map((i) =>
        [0, 1, 2].map((j) => wj[HI[i][j]] - (e1[i] * e1[j] + e2[i] * e2[j] - v[i] * v[j]) / r),
      );
      const nf = n[0] * gf[0] + n[1] * gf[1] + n[2] * gf[2];
      // tangent basis
      const a: number[] = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      const an = a[0] * n[0] + a[1] * n[1] + a[2] * n[2];
      const t1 = [a[0] - an * n[0], a[1] - an * n[1], a[2] - an * n[2]];
      const l1 = Math.hypot(t1[0], t1[1], t1[2]);
      t1[0] /= l1;
      t1[1] /= l1;
      t1[2] /= l1;
      const t2 = [n[1] * t1[2] - n[2] * t1[1], n[2] * t1[0] - n[0] * t1[2], n[0] * t1[1] - n[1] * t1[0]];
      const T = [t1, t2];
      const b = T.map((t) => t[0] * gf[0] + t[1] * gf[1] + t[2] * gf[2]);
      const A = T.map((ta) =>
        T.map((tb) => {
          let h = 0;
          for (let i = 0; i < 3; i++)
            for (let j = 0; j < 3; j++) h += ta[i] * (Hf[i][j] - (nf * Fj[HI[i][j]]) / gl) * tb[j];
          return h;
        }),
      );
      const gn = Math.hypot(b[0], b[1]);
      if (gn < 1e-12) return this.ended("converged", it, fx);
      // eigenvalues m ± R of A, the larger along (c, k)
      const m = (A[0][0] + A[1][1]) / 2,
        R = Math.hypot((A[0][0] - A[1][1]) / 2, A[0][1]);
      const ang = Math.atan2(A[0][1], (A[0][0] - A[1][1]) / 2) / 2,
        c = Math.cos(ang),
        k = Math.sin(ang);
      const z1 = (c * b[0] + k * b[1]) / Math.max(Math.abs(m + R), 1e-12),
        z2 = (c * b[1] - k * b[0]) / Math.max(Math.abs(m - R), 1e-12);
      let step = [c * z1 - k * z2, k * z1 + c * z2];
      const concave = m + R < 0;
      const sl = Math.hypot(step[0], step[1]),
        longest = concave ? 2 : 1;
      const last = concave && sl < 1e-6;
      if (sl > longest) step = step.map((z) => (longest * z) / sl);
      let ok = false;
      for (let h = 0; h < 20; h++) {
        const y = [0, 1, 2].map((i) => x[i] + step[0] * t1[i] + step[1] * t2[i]);
        if (projectToSurface(surf, y)) {
          const fy = fAt(y);
          if (last || fy >= fx - 1e-13) {
            x[0] = y[0];
            x[1] = y[1];
            x[2] = y[2];
            fx = fy;
            ok = true;
            break;
          }
        }
        step = step.map((z) => z / 2);
      }
      if (!ok) {
        // at P(p) = q, f has the tip of a cone: a maximum where no step can be accepted
        if (!(r < 1e-5)) this.unfinished++;
        return this.ended(r < 1e-5 ? "cone" : "stall", it, fx);
      }
      // an ascent that reaches the candidate's own generator point ends there: f is 0 at it
      if (this.snap && own && Math.hypot(x[0] - own[0], x[1] - own[1], x[2] - own[2]) < 1e-3) {
        x[0] = own[0];
        x[1] = own[1];
        x[2] = own[2];
        return this.ended("snap", it, 0);
      }
      if (last) return this.ended("last", it, fx);
    }
    this.unfinished++;
    return this.ended("capped", 200, fx);
  }

  private ended(exit: AscentExit, it: number, f: number) {
    this.exit = exit;
    this.iters = it;
    this.iterations += it + 1;
    return f;
  }

  /**
   * Ascents from the given starts alone (each copied), with the same snap to own as `maxima`
   * (`docs/plans/lost-cover.md`, the carry). f never falls along an ascent, so a result with f
   * above the noise that didn't snap is a lower bound on D at q, wherever it ended.
   */
  fromStarts(q: readonly [number, number], own: { surface: number; p: V3 }, starts: readonly Start[]) {
    return starts.map((st) => {
      const x = [st.p[0], st.p[1], st.p[2]];
      const u0 = this.unfinished;
      const f = this.refineMax(st.surface, q, x, st.surface === own.surface ? own.p : undefined)!;
      this.startAscents++;
      this.startsUnfinished += this.unfinished - u0;
      return { surface: st.surface, p: x as unknown as V3, f, snapped: this.exit === "snap" };
    });
  }

  /** Diagnostics: the vertices within R of q (the current view), with f and no filter. */
  near(q: readonly [number, number]) {
    const R = this.wMax + this.margin,
      out: { v: number; surface: number; p: V3; f: number }[] = [];
    for (let v = 0; v < this.w.length; v++) {
      const r = Math.hypot(this.px[v] - q[0], this.py[v] - q[1]);
      if (r <= R) out.push({ v, surface: this.surf[v], p: this.vertex(v), f: this.w[v] - r });
    }
    return out;
  }

  /** Diagnostics: vertex v's f at q, whether it is within R, and its mesh neighbours. */
  vertexAt(v: number, q: readonly [number, number]) {
    const r = Math.hypot(this.px[v] - q[0], this.py[v] - q[1]);
    const nb = Array.from(this.adj.subarray(this.adjStart[v], this.adjStart[v + 1]));
    return { f: this.w[v] - r, inR: r <= this.wMax + this.margin, nb };
  }

  /** Diagnostics: `refineMax` from x (in place), with how it ended. */
  ascend(s: number, q: readonly [number, number], x: number[], own?: V3) {
    const f = this.refineMax(s, q, x, own);
    return { f, exit: this.exit, iters: this.iters };
  }
}
