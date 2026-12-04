import type { ViewRows } from "../model";
import { gauss } from "./blur";
import type { ViewBlur } from "./blur";
import type { Arc } from "./arcs";
import type { ArcLinear, CornerRows } from "./jacobian";

/**
 * Rows of the blurred metric (`docs/plans/width-field-metric.md`, §2): δκ'_σ at every row point
 * of `blurView`, and the view's rows as differences between consecutive row points.
 *
 * Write a link's term with u = x − (its position): a segment from a to b with turn Δθ and length
 * ℓ = b − a gives T = Δθ·D/ℓ with D = g(x − a) − g(x − b), so
 *
 *   ∂T/∂Δθ = D/ℓ,  ∂T/∂a = Δθ(−g'(x − a)/ℓ + D/ℓ²),  ∂T/∂b = Δθ(g'(x − b)/ℓ − D/ℓ²);
 *
 * a corner at s_c with angle α gives α·g'(x − s_c): ∂/∂α = g'(x − s_c), ∂/∂s_c = −α g''(x − s_c).
 *
 * **Positions move relative to the row point.** The row point is a material point at a fixed
 * fraction f of its segment, so κ'_σ there depends on positions only through offsets pos − x,
 * and each offset's change is the sum of the interval changes δL between x and pos (the rows of
 * `arcLinear`). This keeps every row local (7σ each way). TV doesn't depend on where the grid sits
 * (it is the TV of a smooth function, sampled through all its extrema), so this is its derivative.
 *
 * **Corners slide.** A corner joining arc A's end to arc B's start moves along A by δs_A and along
 * B by δs_B (`cornerRows`): A grows by δs_A, B loses δs_B at its start. Walking forward, the corner
 * sits at pos(A's end) + δs_A and B's first sample at pos(A's end) + δs_A − δs_B. The curve gained
 * and lost adds κ_A δs_A − κ_B δs_B of turn at the corner, and the angle changes by δα.
 * Material samples turn by δθ = −ε' (rows E1), so δΔθ = E1_a − E1_b on a segment a → b.
 */

export interface Sparse {
  idx: Int32Array;
  val: Float64Array;
}

const fromDense = (cols: Int32Array, v: Float64Array): Sparse => {
  const idx: number[] = [],
    val: number[] = [];
  for (let k = 0; k < cols.length; k++)
    if (v[k] !== 0) {
      idx.push(cols[k]);
      val.push(v[k]);
    }
  return { idx: Int32Array.from(idx), val: Float64Array.from(val) };
};

const fromMap = (m: Map<number, number>): Sparse => ({
  idx: Int32Array.from(m.keys()),
  val: Float64Array.from(m.values()),
});

/** The view's rows, and δκ'_σ at every row point (loops in order) as sparse rows. */
export function blurRows(
  lin: ArcLinear[],
  corners: CornerRows[],
  blur: ViewBlur,
): ViewRows & { points: Sparse[] } {
  const { g, g1, g2 } = gauss(blur.sigma);
  const R = 7 * blur.sigma;
  // the basic rows, sparse: E1 per sample, δL per interval, and per corner δα, δs_A, δs_B
  const vecs: Sparse[] = [];
  const e1Of: number[][] = [],
    dlOf: number[][] = [];
  let nId = 0;
  lin.forEach((l) => {
    e1Of.push(l.E1.map((v) => vecs.push(fromDense(l.cols, v)) - 1));
    dlOf.push(l.dL.map((v) => vecs.push(fromDense(l.cols, v)) - 1));
    for (const c of l.cols) nId = Math.max(nId, c + 1);
  });
  const cornerOf = new Map<number, { c: CornerRows; da: number; sA: number; sB: number }>();
  for (const c of corners)
    cornerOf.set(c.a, {
      c,
      da: vecs.push(fromMap(c.dangle)) - 1,
      sA: vecs.push(fromMap(c.dsA)) - 1,
      sB: vecs.push(fromMap(c.dsB)) - 1,
    });

  const coef = new Float64Array(vecs.length),
    touched: number[] = [];
  const add = (v: number, x: number) => {
    if (coef[v] === 0) touched.push(v);
    coef[v] += x;
  };
  // events of a walk: a step moves the position expression by w·vec; an item's coefficient
  // multiplies the position expression at that point (all steps before it in the walk)
  const evVec: number[] = [],
    evW: number[] = [];
  const step = (v: number, w: number) => (evVec.push(v), evW.push(w));
  const item = (c: number) => (evVec.push(-1), evW.push(c));
  const flush = () => {
    let run = 0;
    for (let k = evVec.length - 1; k >= 0; k--) {
      if (evVec[k] < 0) run += evW[k];
      else if (run !== 0) add(evVec[k], run * evW[k]);
    }
    evVec.length = 0;
    evW.length = 0;
  };

  const acc = new Float64Array(nId),
    mark = new Uint8Array(nId);
  const ptRows: Sparse[] = [];
  const r: number[] = [],
    ptr: number[] = [0],
    ids: number[] = [],
    val: number[] = [];

  for (const lp of blur.loops) {
    const n = lp.p.length;
    const e1 = (j: number) => e1Of[lp.arc[j]][lp.idx[j]];
    const dl = (j: number) => dlOf[lp.arc[j]][lp.idx[j]];
    const corner = (j: number) => cornerOf.get(lp.arc[j])!;
    /** A segment link j with its start at offset a: Δθ rows, and ∂T at each end. */
    const seg = (j: number, a: number) => {
      const l = lp.len[j],
        th = lp.turn[j];
      const ua = -a,
        ub = -a - l;
      const D = g(ua) - g(ub);
      add(e1(j), D / l);
      add(e1((j + 1) % n), -D / l);
      return { ca: th * (-g1(ua) / l + D / (l * l)), cb: th * (g1(ub) / l - D / (l * l)) };
    };
    /** A corner link j at offset a: the direct terms; returns ∂/∂s_c. */
    const cor = (j: number, a: number) => {
      const k = corner(j),
        u = -a;
      add(k.da, g1(u));
      add(k.sA, k.c.kA * g1(u));
      add(k.sB, -k.c.kB * g1(u));
      return -lp.turn[j] * g2(u);
    };
    const rowAt = (e: number, f: number): Sparse => {
      // the row point's own segment
      const a0 = -f * lp.len[e];
      const s0 = seg(e, a0);
      // forward from its end
      step(dl(e), 1 - f);
      item(s0.cb);
      let d = a0 + lp.len[e];
      for (let j = (e + 1) % n, k = 0; d <= R && k < 64 * n; j = (j + 1) % n, k++) {
        if (lp.corner[j]) {
          const k = corner(j);
          step(k.sA, 1);
          item(cor(j, d));
          step(k.sB, -1);
        } else {
          const s = seg(j, d);
          item(s.ca);
          step(dl(j), 1);
          item(s.cb);
        }
        d += lp.len[j];
      }
      flush();
      // backward from its start
      step(dl(e), -f);
      item(s0.ca);
      d = a0;
      for (let j = (e - 1 + n) % n, k = 0; d >= -R && k < 64 * n; j = (j - 1 + n) % n, k++) {
        d -= lp.len[j];
        if (lp.corner[j]) {
          const k = corner(j);
          step(k.sB, 1);
          item(cor(j, d));
          step(k.sA, -1);
        } else {
          const s = seg(j, d);
          item(s.cb);
          step(dl(j), -1);
          item(s.ca);
        }
      }
      flush();
      // gather Σ coef·vec
      const out: number[] = [];
      for (const v of touched) {
        const c = coef[v];
        coef[v] = 0;
        if (c === 0) continue;
        const { idx, val: vv } = vecs[v];
        for (let q = 0; q < idx.length; q++) {
          const id = idx[q];
          if (!mark[id]) {
            mark[id] = 1;
            out.push(id);
          }
          acc[id] += c * vv[q];
        }
      }
      touched.length = 0;
      const res: Sparse = { idx: Int32Array.from(out), val: Float64Array.from(out, (id) => acc[id]) };
      for (const id of out) {
        acc[id] = 0;
        mark[id] = 0;
      }
      return res;
    };
    const rows = Array.from(lp.x, (_, i) => rowAt(lp.link[i], lp.f[i]));
    ptRows.push(...rows);
    // the view's rows: κ'_σ differences between consecutive row points, cyclic
    const m = rows.length;
    for (let i = 0; i < m; i++) {
      const i1 = (i + 1) % m;
      r.push(lp.v[i1] - lp.v[i]);
      for (const [rw, sgn] of [
        [rows[i1], 1],
        [rows[i], -1],
      ] as const)
        for (let q = 0; q < rw.idx.length; q++) {
          const id = rw.idx[q];
          if (!mark[id]) {
            mark[id] = 1;
            ids.push(id);
            acc[id] = 0;
          }
          acc[id] += sgn * rw.val[q];
        }
      for (let q = ptr[ptr.length - 1]; q < ids.length; q++) {
        val.push(acc[ids[q]]);
        mark[ids[q]] = 0;
        acc[ids[q]] = 0;
      }
      ptr.push(ids.length);
    }
  }
  return {
    r: Float64Array.from(r),
    sparse: { ptr: Int32Array.from(ptr), ids: Int32Array.from(ids), val: Float64Array.from(val) },
    points: ptRows,
  };
}

/**
 * The samples `blurRows` reads, per arc: those within 7σ (plus one link) of a row point, and
 * every open arc's ends (for `cornerRows`). The rest need no linearization.
 */
export function blurNeed(arcs: Arc[], blur: ViewBlur): Uint8Array[] {
  const need = arcs.map((a) => new Uint8Array(a.pts.length));
  arcs.forEach((a, i) => {
    if (!a.closed) need[i][0] = need[i][a.pts.length - 1] = 1;
  });
  const R = 7 * blur.sigma;
  for (const lp of blur.loops) {
    const n = lp.p.length;
    const mark = (j: number) => (need[lp.arc[j]][lp.idx[j]] = 1);
    for (let i = 0; i < lp.x.length; i++) {
      const e = lp.link[i];
      mark(e);
      mark((e + 1) % n);
      let d = (1 - lp.f[i]) * lp.len[e];
      for (let j = (e + 1) % n, k = 0; d <= R + lp.len[j] && k < 64 * n; j = (j + 1) % n, k++) {
        mark((j + 1) % n);
        d += lp.len[j];
      }
      d = lp.f[i] * lp.len[e];
      for (let j = (e - 1 + n) % n, k = 0; d <= R + lp.len[j] && k < 64 * n; j = (j - 1 + n) % n, k++) {
        mark(j);
        d += lp.len[j];
      }
    }
  }
  return need;
}
