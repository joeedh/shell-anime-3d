import type { V3 } from "./outline";
import type { Tri } from "./trimesh";

/**
 * Loop subdivision limit evaluation (`docs/plans/width-field-vertex.md`, revisions).
 *
 * - Loop's original weights: odd (edge) vertices 3/8, 3/8, 1/8, 1/8; even vertices
 *   (1 − nβ_n)·v + β_n·Σ neighbours, β_n = (1/n)(5/8 − (3/8 + ¼cos(2π/n))²). The limit mask
 *   is (1 − nχ)·v + χ·Σ neighbours, χ = 1/(3/(8β_n) + n).
 * - Regular patches (three valence-6 corners) are Stam's quartic box spline over the 12
 *   control points of the patch's 1-ring. Its 12 basis functions are derived at load time:
 *   subdivide a lattice delta exactly, apply the limit mask at the dyadic points, and fit the
 *   15-coefficient quartic. No transcribed table, so no numbering to get wrong.
 * - Irregular patches (a valence-5 corner) are evaluated by recursive local subdivision of the
 *   patch's 1-ring neighbourhood, cached per child, until the query lands in a regular child.
 *   At an exact corner, or past depth 45, the limit mask at the nearest corner is used.
 *
 * A patch (a, b, c) is parametrized by (u, v): the point is (1−u−v)·a + u·b + v·c in the
 * control triangle's barycentrics. Weights come back sparse, over control-vertex indices.
 */

export function loopBeta(n: number) {
  const c = 3 / 8 + 0.25 * Math.cos((2 * Math.PI) / n);
  return (5 / 8 - c * c) / n;
}

/** Limit mask: [centre weight, weight per neighbour]. */
export function limitMask(n: number): [number, number] {
  const chi = 1 / (3 / (8 * loopBeta(n)) + n);
  return [1 - n * chi, chi];
}

// ---------------------------------------------------------------------------------------------
// The regular box spline, derived by lattice subdivision.

/** Lattice coordinates of the 12 control points; the patch is (0,0), (1,0), (0,1). */
const LAB: [number, number][] = [
  [0, 0],
  [1, 0],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [0, -1],
  [1, -1],
  [2, -1],
  [2, 0],
  [1, 1],
  [0, 2],
  [-1, 2],
];
const NB6: [number, number][] = [
  [1, 0],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [0, -1],
  [1, -1],
];
/** Monomials u^i v^j of total degree ≤ 4. */
const MONO: [number, number][] = [];
for (let d = 0; d <= 4; d++) for (let i = d; i >= 0; i--) MONO.push([i, d - i]);

function latticeStep(g: Float64Array, n: number) {
  const m = 2 * n - 1;
  const h = new Float64Array(m * m).fill(NaN);
  const at = (i: number, j: number) => (i < 0 || j < 0 || i >= n || j >= n ? NaN : g[i * n + j]);
  for (let p = 0; p < m; p++) {
    for (let q = 0; q < m; q++) {
      let v: number;
      if (p % 2 === 0 && q % 2 === 0) {
        const i = p / 2,
          j = q / 2;
        let s = 0;
        for (const [a, b] of NB6) s += at(i + a, j + b);
        v = (10 / 16) * at(i, j) + s / 16; // β_6 = 1/16
      } else if (p % 2 === 1 && q % 2 === 0) {
        const i = (p - 1) / 2,
          j = q / 2;
        v = (3 / 8) * (at(i, j) + at(i + 1, j)) + (1 / 8) * (at(i, j + 1) + at(i + 1, j - 1));
      } else if (p % 2 === 0 && q % 2 === 1) {
        const i = p / 2,
          j = (q - 1) / 2;
        v = (3 / 8) * (at(i, j) + at(i, j + 1)) + (1 / 8) * (at(i + 1, j) + at(i - 1, j + 1));
      } else {
        const i = (p - 1) / 2,
          j = (q - 1) / 2;
        v = (3 / 8) * (at(i + 1, j) + at(i, j + 1)) + (1 / 8) * (at(i, j) + at(i + 1, j + 1));
      }
      h[p * m + q] = v;
    }
  }
  return { g: h, n: m };
}

/** Exact limit values of the lattice delta at L on the patch, at points (a/2^k, b/2^k). */
function latticeLimit(L: [number, number], k: number) {
  const lo = -5,
    n0 = 12;
  let g = new Float64Array(n0 * n0);
  g[(L[0] - lo) * n0 + (L[1] - lo)] = 1;
  let n = n0;
  for (let s = 0; s < k; s++) ({ g, n } = latticeStep(g, n));
  const S = 1 << k;
  const out = new Map<number, number>();
  for (let a = 0; a <= S; a++) {
    for (let b = 0; a + b <= S; b++) {
      const i = -lo * S + a,
        j = -lo * S + b;
      let s = 0;
      for (const [x, y] of NB6) s += g[(i + x) * n + (j + y)];
      out.set(a * 4096 + b, 0.5 * g[i * n + j] + s / 12);
    }
  }
  return out;
}

function solveDense(A: number[][], b: number[]) {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}

let BOX: Float64Array[] | undefined;
/** Largest misfit of the fitted quartics at the 1/32 dyadic points (a self-check). */
export let boxSplineResidual = NaN;

function box() {
  if (BOX) return BOX;
  const coeffs: Float64Array[] = [];
  let res = 0;
  for (const L of LAB) {
    const lim = latticeLimit(L, 5);
    const A: number[][] = [],
      b: number[] = [];
    for (let a = 0; a <= 4; a++) {
      for (let c = 0; a + c <= 4; c++) {
        A.push(MONO.map(([i, j]) => (a / 4) ** i * (c / 4) ** j));
        b.push(lim.get(a * 8 * 4096 + c * 8)!);
      }
    }
    const co = Float64Array.from(solveDense(A, b));
    coeffs.push(co);
    for (const [key, val] of lim) {
      const u = Math.floor(key / 4096) / 32,
        v = (key % 4096) / 32;
      let s = 0;
      MONO.forEach(([i, j], k) => (s += co[k] * u ** i * v ** j));
      res = Math.max(res, Math.abs(s - val));
    }
  }
  boxSplineResidual = res;
  BOX = coeffs;
  return coeffs;
}

let FLAT: Float64Array | undefined;
const PW = new Float64Array(15),
  PU = new Float64Array(15),
  PV = new Float64Array(15);

/** Fills PW (and PU, PV) with the 15 monomials u^i v^j (and their derivatives), MONO order. */
function monomials(u: number, v: number, deriv: boolean) {
  const up = [1, u, u * u, u * u * u, u * u * u * u],
    vp = [1, v, v * v, v * v * v, v * v * v * v];
  for (let m = 0; m < 15; m++) {
    const [i, j] = MONO[m];
    PW[m] = up[i] * vp[j];
    if (deriv) {
      PU[m] = i > 0 ? i * up[i - 1] * vp[j] : 0;
      PV[m] = j > 0 ? j * up[i] * vp[j - 1] : 0;
    }
  }
}

/** The 12 regular basis values at (u, v), and optionally their u and v derivatives. */
export function boxEval(u: number, v: number, w: Float64Array, wu?: Float64Array, wv?: Float64Array) {
  if (!FLAT) {
    const B = box();
    FLAT = new Float64Array(12 * 15);
    B.forEach((c, k) => FLAT!.set(c, k * 15));
  }
  const F = FLAT;
  const deriv = !!(wu && wv);
  monomials(u, v, deriv);
  for (let k = 0; k < 12; k++) {
    let s = 0,
      su = 0,
      sv = 0;
    const o = k * 15;
    for (let m = 0; m < 15; m++) {
      const c = F[o + m];
      s += c * PW[m];
      if (deriv) {
        su += c * PU[m];
        sv += c * PV[m];
      }
    }
    w[k] = s;
    if (deriv) {
      wu![k] = su;
      wv![k] = sv;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Local meshes carrying weight vectors, for the recursion on irregular patches.

const EK = 2097152;
const ekey = (a: number, b: number) => (a < b ? a * EK + b : b * EK + a);

class LocalMesh {
  readonly W: Float64Array[];
  readonly tris: Tri[];
  readonly m: number;
  readonly inc: number[][];
  readonly complete: boolean[];
  readonly valence: number[];
  readonly nbrs: number[][];
  readonly edgeOpp = new Map<number, number[]>();
  readonly childCache = new Map<number, ({ lm: LocalMesh; t: number } | undefined)[]>();
  private sub?: { lm: LocalMesh; kids: number[][] };

  constructor(W: Float64Array[], tris: Tri[], m: number) {
    this.W = W;
    this.tris = tris;
    this.m = m;
    const nv = W.length;
    this.inc = Array.from({ length: nv }, () => []);
    tris.forEach((t, i) => t.forEach((v) => this.inc[v].push(i)));
    for (const [a, b, c] of tris) {
      for (const [x, y, z] of [
        [a, b, c],
        [b, c, a],
        [c, a, b],
      ]) {
        const k = ekey(x, y);
        let e = this.edgeOpp.get(k);
        if (!e) this.edgeOpp.set(k, (e = []));
        e.push(z);
      }
    }
    this.complete = [];
    this.valence = [];
    this.nbrs = [];
    for (let v = 0; v < nv; v++) {
      const cnt = new Map<number, number>();
      for (const ti of this.inc[v]) for (const x of tris[ti]) if (x !== v) cnt.set(x, (cnt.get(x) ?? 0) + 1);
      let ok = cnt.size === this.inc[v].length && cnt.size >= 3;
      for (const c of cnt.values()) if (c !== 2) ok = false;
      this.complete.push(ok);
      this.valence.push(cnt.size);
      this.nbrs.push([...cnt.keys()]);
    }
  }

  /** The neighbour of v after x, counterclockwise. */
  next(v: number, x: number) {
    for (const ti of this.inc[v]) {
      const t = this.tris[ti];
      const i = t.indexOf(v);
      if (t[(i + 1) % 3] === x) return t[(i + 2) % 3];
    }
    return -1;
  }

  isRegular(t: number) {
    return this.tris[t].every((x) => this.complete[x] && this.valence[x] === 6);
  }

  /** The 12 local indices of a regular triangle in LAB order. */
  regularIds(t: number) {
    const [a, b, c] = this.tris[t];
    const fan = (v: number, first: number) => {
      const f = [first];
      for (let i = 0; i < 5; i++) f.push(this.next(v, f[f.length - 1]));
      return f;
    };
    const fa = fan(a, b),
      fb = fan(b, c),
      fc = fan(c, a);
    if ([...fa, ...fb, ...fc].some((x) => x < 0)) throw new Error("regularIds: incomplete ring");
    return [a, b, c, fa[2], fa[3], fa[4], fa[5], fb[3], fb[4], fb[5], fc[3], fc[4]];
  }

  subdivide() {
    if (this.sub) return this.sub;
    const W2: Float64Array[] = [];
    const vmap = new Int32Array(this.W.length).fill(-1);
    for (let v = 0; v < this.W.length; v++) {
      if (!this.complete[v]) continue;
      const n = this.valence[v],
        b = loopBeta(n);
      const w = this.W[v].map((x) => (1 - n * b) * x);
      for (const x of this.nbrs[v]) for (let k = 0; k < this.m; k++) w[k] += b * this.W[x][k];
      vmap[v] = W2.length;
      W2.push(w);
    }
    const emap = new Map<number, number>();
    for (const [key, opp] of this.edgeOpp) {
      if (opp.length !== 2) continue;
      const a = Math.floor(key / EK),
        b = key % EK;
      const w = new Float64Array(this.m);
      for (let k = 0; k < this.m; k++) {
        w[k] = (3 / 8) * (this.W[a][k] + this.W[b][k]) + (1 / 8) * (this.W[opp[0]][k] + this.W[opp[1]][k]);
      }
      emap.set(key, W2.length);
      W2.push(w);
    }
    const E = (x: number, y: number) => emap.get(ekey(x, y)) ?? -1;
    const tris: Tri[] = [];
    const kids: number[][] = [];
    for (const [a, b, c] of this.tris) {
      const A = vmap[a],
        B = vmap[b],
        C = vmap[c],
        ab = E(a, b),
        bc = E(b, c),
        ca = E(c, a);
      // children 0..2 at the corners; child 3 in the middle, reversed: (u, v) → (1−2u, 1−2v)
      const cand: Tri[] = [
        [A, ab, ca],
        [ab, B, bc],
        [ca, bc, C],
        [bc, ca, ab],
      ];
      kids.push(
        cand.map((t) => {
          if (t.some((x) => x < 0)) return -1;
          tris.push(t);
          return tris.length - 1;
        }),
      );
    }
    this.sub = { lm: new LocalMesh(W2, tris, this.m), kids };
    return this.sub;
  }

  /** Triangle t and every triangle sharing a vertex with it, as a new local mesh. */
  oneRing(t: number) {
    const set = new Set<number>([t]);
    for (const v of this.tris[t]) for (const ti of this.inc[v]) set.add(ti);
    const vm = new Map<number, number>();
    const W: Float64Array[] = [];
    const tris: Tri[] = [];
    let tNew = -1;
    for (const ti of set) {
      const tri = this.tris[ti].map((v) => {
        let i = vm.get(v);
        if (i === undefined) {
          i = W.length;
          vm.set(v, i);
          W.push(this.W[v]);
        }
        return i;
      }) as Tri;
      if (ti === t) tNew = tris.length;
      tris.push(tri);
    }
    return { lm: new LocalMesh(W, tris, this.m), t: tNew };
  }
}

const tmp12 = new Float64Array(12);

/** Weights over lm's base vertices at (u, v) of triangle t (recursive on irregular patches). */
function evalLocal(lm: LocalMesh, t: number, u: number, v: number, depth: number): Float64Array {
  if (lm.isRegular(t)) {
    const ids = lm.regularIds(t);
    boxEval(u, v, tmp12);
    const out = new Float64Array(lm.m);
    for (let i = 0; i < 12; i++) {
      const W = lm.W[ids[i]];
      for (let k = 0; k < lm.m; k++) out[k] += tmp12[i] * W[k];
    }
    return out;
  }
  const w0 = 1 - u - v;
  if (depth > 45 || (u === 0 && v === 0) || u === 1 || v === 1) {
    const [a, b, c] = lm.tris[t];
    const corner = w0 >= u && w0 >= v ? a : u >= v ? b : c;
    const [cw, nw] = limitMask(lm.valence[corner]);
    const out = lm.W[corner].map((x) => cw * x);
    for (const x of lm.nbrs[corner]) for (let k = 0; k < lm.m; k++) out[k] += nw * lm.W[x][k];
    return out;
  }
  let ci: number, u2: number, v2: number;
  if (u + v <= 0.5) [ci, u2, v2] = [0, 2 * u, 2 * v];
  else if (u >= 0.5) [ci, u2, v2] = [1, 2 * u - 1, 2 * v];
  else if (v >= 0.5) [ci, u2, v2] = [2, 2 * u, 2 * v - 1];
  else [ci, u2, v2] = [3, 1 - 2 * u, 1 - 2 * v];
  let cache = lm.childCache.get(t);
  if (!cache) lm.childCache.set(t, (cache = []));
  let r = cache[ci];
  if (!r) {
    const s = lm.subdivide();
    const kt = s.kids[t][ci];
    if (kt < 0) throw new Error(`loop: child ${ci} not computable at depth ${depth}`);
    r = cache[ci] = s.lm.oneRing(kt);
  }
  return evalLocal(r.lm, r.t, u2, v2, depth + 1);
}

// ---------------------------------------------------------------------------------------------
// The control mesh.

export interface SparseWeights {
  ids: ArrayLike<number>;
  w: Float64Array;
  /** u and v derivatives, on regular patches only. */
  wu?: Float64Array;
  wv?: Float64Array;
}

interface Patch {
  ids: number[];
  regular: boolean;
  lm: LocalMesh;
  t: number;
}

export class LoopSurface {
  readonly X: V3[];
  readonly T: Tri[];
  /** neighbour[3t + e]: the triangle across edge e (0: a–b, 1: b–c, 2: c–a). */
  readonly neighbour: Int32Array;
  private readonly full: LocalMesh;
  private readonly patches = new Map<number, Patch>();

  constructor(X: V3[], T: Tri[]) {
    this.X = X;
    this.T = T;
    this.full = new LocalMesh(
      X.map(() => new Float64Array(0)),
      T,
      0,
    );
    const dir = new Map<number, number>();
    T.forEach(([a, b, c], i) => {
      dir.set(a * 1048576 + b, i);
      dir.set(b * 1048576 + c, i);
      dir.set(c * 1048576 + a, i);
    });
    this.neighbour = new Int32Array(3 * T.length);
    T.forEach((tri, i) => {
      for (let e = 0; e < 3; e++) {
        const x = tri[e],
          y = tri[(e + 1) % 3];
        this.neighbour[3 * i + e] = dir.get(y * 1048576 + x) ?? -1;
      }
    });
  }

  valence(v: number) {
    return this.full.valence[v];
  }

  private patch(t: number): Patch {
    let p = this.patches.get(t);
    if (p) return p;
    const set = new Set<number>([t]);
    for (const v of this.T[t]) for (const ti of this.full.inc[v]) set.add(ti);
    const vm = new Map<number, number>();
    const ids: number[] = [];
    const tris: Tri[] = [];
    let tNew = -1;
    for (const ti of set) {
      const tri = this.T[ti].map((v) => {
        let i = vm.get(v);
        if (i === undefined) {
          i = ids.length;
          vm.set(v, i);
          ids.push(v);
        }
        return i;
      }) as Tri;
      if (ti === t) tNew = tris.length;
      tris.push(tri);
    }
    const W = ids.map((_, i) => {
      const w = new Float64Array(ids.length);
      w[i] = 1;
      return w;
    });
    const lm = new LocalMesh(W, tris, ids.length);
    const regular = lm.isRegular(tNew);
    p = { ids: regular ? lm.regularIds(tNew).map((i) => ids[i]) : ids, regular, lm, t: tNew };
    this.patches.set(t, p);
    return p;
  }

  isRegular(t: number) {
    return this.patch(t).regular;
  }

  private readonly w12 = new Float64Array(12);
  private readonly wu12 = new Float64Array(12);
  private readonly wv12 = new Float64Array(12);

  /**
   * Sparse basis weights at (t, u, v); with `deriv`, also d/du and d/dv on regular patches.
   * On regular patches the arrays are scratch buffers reused by the next call: copy or
   * consume them before calling again.
   */
  weights(t: number, u: number, v: number, deriv = false): SparseWeights {
    const p = this.patch(t);
    if (p.regular) {
      if (!deriv) {
        boxEval(u, v, this.w12);
        return { ids: p.ids, w: this.w12 };
      }
      boxEval(u, v, this.w12, this.wu12, this.wv12);
      return { ids: p.ids, w: this.w12, wu: this.wu12, wv: this.wv12 };
    }
    return { ids: p.ids, w: evalLocal(p.lm, p.t, u, v, 0) };
  }

  /**
   * S_L and its parameter derivatives at (t, u, v) into out[0..8] (S, Su, Sv), on regular
   * patches. Returns false on irregular ones.
   */
  regularFrame(t: number, u: number, v: number, out: Float64Array) {
    const p = this.patch(t);
    if (!p.regular) return false;
    boxEval(u, v, this.w12, this.wu12, this.wv12);
    out.fill(0);
    for (let i = 0; i < 12; i++) {
      const P = this.X[p.ids[i]];
      const w = this.w12[i],
        wu = this.wu12[i],
        wv = this.wv12[i];
      for (let k = 0; k < 3; k++) {
        out[k] += w * P[k];
        out[3 + k] += wu * P[k];
        out[6 + k] += wv * P[k];
      }
    }
    return true;
  }

  /** Limit position at (t, u, v). */
  position(t: number, u: number, v: number): V3 {
    return this.combine(this.weights(t, u, v).w, this.patch(t).ids);
  }

  combine(w: ArrayLike<number>, ids: ArrayLike<number>): V3 {
    let x = 0,
      y = 0,
      z = 0;
    for (let i = 0; i < ids.length; i++) {
      const P = this.X[ids[i]];
      x += w[i] * P[0];
      y += w[i] * P[1];
      z += w[i] * P[2];
    }
    return [x, y, z];
  }
}

/** Global Loop subdivision of per-vertex channels (the test reference). */
export function globalSubdivide(T: Tri[], channels: Float64Array[], levels: number) {
  let nv = channels[0].length;
  let ch = channels;
  for (let l = 0; l < levels; l++) {
    const lm = new LocalMesh(
      Array.from({ length: nv }, () => new Float64Array(0)),
      T,
      0,
    );
    const em = new Map<number, number>();
    let cnt = nv;
    for (const key of lm.edgeOpp.keys()) em.set(key, cnt++);
    const ch2 = ch.map(() => new Float64Array(cnt));
    for (let v = 0; v < nv; v++) {
      const n = lm.valence[v],
        b = loopBeta(n);
      for (let c = 0; c < ch.length; c++) {
        let s = (1 - n * b) * ch[c][v];
        for (const x of lm.nbrs[v]) s += b * ch[c][x];
        ch2[c][v] = s;
      }
    }
    for (const [key, opp] of lm.edgeOpp) {
      const a = Math.floor(key / EK),
        b = key % EK;
      const i = em.get(key)!;
      for (let c = 0; c < ch.length; c++) {
        ch2[c][i] = (3 / 8) * (ch[c][a] + ch[c][b]) + (1 / 8) * (ch[c][opp[0]] + ch[c][opp[1]]);
      }
    }
    const E = (x: number, y: number) => em.get(ekey(x, y))!;
    const T2: Tri[] = [];
    for (const [a, b, c] of T) {
      const ab = E(a, b),
        bc = E(b, c),
        ca = E(c, a);
      T2.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [bc, ca, ab]);
    }
    T = T2;
    ch = ch2;
    nv = cnt;
  }
  // limit masks
  const lm = new LocalMesh(
    Array.from({ length: nv }, () => new Float64Array(0)),
    T,
    0,
  );
  const limit = ch.map((c) => {
    const o = new Float64Array(nv);
    for (let v = 0; v < nv; v++) {
      const [cw, nw] = limitMask(lm.valence[v]);
      let s = cw * c[v];
      for (const x of lm.nbrs[v]) s += nw * c[x];
      o[v] = s;
    }
    return o;
  });
  return { T, limit };
}
