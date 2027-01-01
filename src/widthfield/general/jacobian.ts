import type { BasisD2 } from "../basis";
import type { ViewRows } from "../model";
import type { OrthoView, V3 } from "../outline";
import { fornberg } from "./resample";
import type { Arc } from "./arcs";
import { generatorAt } from "./contour";
import type { ImplicitShape } from "./implicit";
import type { WidthJet } from "./width";

/**
 * The general model's linearization (`docs/plans/width-field-nonconvex.md`, "The solve on the
 * general model").
 *
 * **Material motion.** A coefficient change δc moves each outline point by ε = δw(p*) along its
 * normal m (Danskin; p* the generator point). With m = (cos θ, sin θ) and T = m rotated +90°,
 * a normal offset ε(s) gives dq̃/ds = (1 + κε) T + ε' m, so the normal turns by δθ = −ε'.
 * In the continuum this gives δκ' = −ε‴ − 3κκ'ε − κ²ε' (the plan's δκ' − κεκ' written out),
 * but on a feature about 1 px wide at 0.5 px spacing that formula and the discrete κ' disagree
 * by tens of percent. So the rows are the exact derivative of `arcCurvature` instead:
 *
 * - each sample moves by δq = ε m and turns by δθ = −ε';
 * - each interval's chord-and-turn length L = c·t/sin t (c the chord, t half the turn) changes by
 *   δL = (t/sin t) u·(δq_b − δq_a) + c·(t/sin t)'·(δθ_b − δθ_a)/2, u the unit chord;
 * - κ'_i = p''(s_i), p the interpolant of θ through the stencil's nodes. Moving node k (with its
 *   value fixed) changes p''(z) by −p'(x_k) ℓ_k''(z) δx_k = −p'(x_k) W₂ₖ δx_k, and only node
 *   offsets from s_i matter, which are sums of δL along the arc.
 *
 * ε' is exact too, not differenced: ε' = Σ ∇b_j · (dp/ds) δc_j along the generator. With t_g
 * = ∇F × ∇c (the generator's tangent), q = P(p) + w m and the envelope condition m·dq = 0,
 * dq/dσ = (T·P t_g + w dθ/dσ) T, so dp/ds = t_g / (T·P t_g + w dθ/dσ), with dθ/dσ = T·P(∇m₃ t_g)
 * from the generator's jet (no discrete κ, which is under-resolved on narrow features).
 *
 * **Corners.** A corner joins the end of arc A to the start of arc B. Each curve moves by its ε
 * along its own normal, so the corner moves by δq with m_A·δq = ε_A and m_B·δq = ε_B. It slides
 * along A by δs_A = T_A·δq and along B by δs_B = T_B·δq. A's TV (≈ ∫|κ''| ds) gains
 * |κ''_A|·δs_A at its end and B's loses |κ''_B|·δs_B at its start; that term is not in the
 * material rows. The turning angle α = θ_B − θ_A changes by δθ_B − δθ_A, with δθ = −ε' + κ δs at
 * each side, for the corner term β·Σ|α|.
 */

/** What ε' needs: the arcs' surfaces, the width field and the view. */
export interface Geometry {
  surfaces: ImplicitShape[];
  width: WidthJet;
  view: OrthoView;
}

type Row = Map<number, number>;

const wrap = (x: number) => x - 2 * Math.PI * Math.round(x / (2 * Math.PI));

/** The stencil measureArc uses at sample i: indices and their s (shifted by a period if closed). */
function stencil(arc: Arc, i: number) {
  const n = arc.pts.length;
  const js: number[] = [],
    xs: number[] = [];
  if (arc.closed) {
    for (let o = -2; o <= 2; o++) {
      const j = i + o,
        w = Math.floor(j / n),
        jj = j - w * n;
      js.push(jj);
      xs.push(arc.s[jj] + w * arc.length);
    }
  } else {
    const j0 = Math.min(Math.max(i - 2, 0), Math.max(0, n - 5));
    for (let j = j0; j < Math.min(n, j0 + 5); j++) {
      js.push(j);
      xs.push(arc.s[j]);
    }
  }
  return { js, xs };
}

/** One arc linearized: ε, ε' and δκ' at every sample, as dense rows over the arc's columns. */
export interface ArcLinear {
  cols: Int32Array;
  R: Float64Array[];
  E1: Float64Array[];
  G: Float64Array[];
  /** κ at each sample from the generator's jet (exact, unlike the arc's differenced κ). */
  kappa: number[];
  /** δ of each interval's chord-and-turn length (interval a runs a → a + 1, cyclic if closed). */
  dL: Float64Array[];
}

/**
 * Options of `arcLinear`: `need` limits the work to the samples it marks (other samples get empty
 * rows, and intervals with an unmarked end a zero δL); `G: false` skips the δκ' rows.
 */
export interface LinearOptions {
  need?: Uint8Array;
  G?: boolean;
}

export function arcLinear(arc: Arc, basis: BasisD2, geo: Geometry, opt: LinearOptions = {}): ArcLinear {
  const n = arc.pts.length;
  const surf = geo.surfaces[arc.surface],
    { e1, e2, d } = geo.view;
  const need = opt.need;
  // the basis rows and their derivatives along the arc, dε/ds = ∇b·dp/ds
  const raw = arc.pts.map((pt, i) => {
    if (need && !need[i])
      return { ids: new Int32Array(0), w: new Float64Array(0), dw: new Float64Array(0), kappa: NaN };
    const { ids, w, g } = basis.weightsD2(pt.p as V3);
    const G = generatorAt(surf, geo.width, d, arc.sigma, pt.p as V3, true);
    const tg = [
      G.F[2] * G.grad[2] - G.F[3] * G.grad[1],
      G.F[3] * G.grad[0] - G.F[1] * G.grad[2],
      G.F[1] * G.grad[1] - G.F[2] * G.grad[0],
    ];
    const T = [-Math.sin(pt.theta), Math.cos(pt.theta)];
    const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    // ds/dσ = T·P t_g + w dθ/dσ, with dθ/dσ = T·P(∇m₃ t_g) (m₃ is unit and in the screen plane)
    const dm = G.dm3!.map((row) => dot(row, tg));
    const dth = T[0] * dot(dm, e1) + T[1] * dot(dm, e2);
    const f = 1 / (T[0] * dot(tg, e1) + T[1] * dot(tg, e2) + G.w * dth);
    const dw = new Float64Array(ids.length);
    for (let k = 0; k < ids.length; k++)
      dw[k] = f * (g[3 * k] * tg[0] + g[3 * k + 1] * tg[1] + g[3 * k + 2] * tg[2]);
    return { ids: Int32Array.from(ids), w: Float64Array.from(w), dw, kappa: dth * f };
  });
  const colOf = new Map<number, number>();
  for (const r of raw) for (const id of r.ids) if (!colOf.has(id)) colOf.set(id, colOf.size);
  const nc = colOf.size;
  const cols = Int32Array.from(colOf.keys());
  const dense = (pick: (r: (typeof raw)[0]) => Float64Array) =>
    raw.map((r) => {
      const v = new Float64Array(nc),
        x = pick(r);
      for (let k = 0; k < r.ids.length; k++) v[colOf.get(r.ids[k])!] += x[k];
      return v;
    });
  const R = dense((r) => r.w),
    E1 = dense((r) => r.dw);
  const axpy = (y: Float64Array, a: number, x: Float64Array) => {
    if (a !== 0) for (let k = 0; k < nc; k++) y[k] += a * x[k];
  };
  // unwrapped θ, as arcCurvature has it
  const th = [arc.pts[0].theta];
  for (let i = 1; i < n; i++) th.push(th[i - 1] + wrap(arc.pts[i].theta - arc.pts[i - 1].theta));
  const turn = arc.closed ? th[n - 1] + wrap(arc.pts[0].theta - arc.pts[n - 1].theta) - th[0] : 0;
  // the change of each chord-and-turn interval a → a+1
  const dL = Array.from({ length: arc.closed ? n : n - 1 }, (_, a) => {
    const b = (a + 1) % n,
      A = arc.pts[a],
      B = arc.pts[b];
    if (need && !(need[a] && need[b])) return new Float64Array(nc);
    const dx = B.q[0] - A.q[0],
      dy = B.q[1] - A.q[1],
      c = Math.hypot(dx, dy);
    const ux = dx / c,
      uy = dy / c;
    const t = wrap(B.theta - A.theta) / 2;
    const g = Math.abs(t) < 1e-8 ? 1 : t / Math.sin(t),
      gp = Math.abs(t) < 1e-4 ? t / 3 : (Math.sin(t) - t * Math.cos(t)) / Math.sin(t) ** 2;
    const v = new Float64Array(nc);
    axpy(v, g * (ux * Math.cos(B.theta) + uy * Math.sin(B.theta)), R[b]);
    axpy(v, -g * (ux * Math.cos(A.theta) + uy * Math.sin(A.theta)), R[a]);
    axpy(v, (-c * gp) / 2, E1[b]);
    axpy(v, (c * gp) / 2, E1[a]);
    return v;
  });
  const G: Float64Array[] = [];
  for (let i = 0; opt.G !== false && i < n; i++) {
    const { js, xs } = stencil(arc, i);
    const ys = js.map(
      (j, m) => th[j] + (arc.closed ? Math.round((xs[m] - arc.s[j]) / arc.length) * turn : 0),
    );
    const off = arc.closed ? [-2, -1, 0, 1, 2] : js.map((j) => j - i);
    const W2 = fornberg(arc.s[i], xs, 2).map((c) => c[2]);
    const v = new Float64Array(nc);
    js.forEach((j, m) => axpy(v, -W2[m], E1[j]));
    js.forEach((_, k) => {
      if (off[k] === 0) return;
      const c1 = fornberg(xs[k], xs, 1);
      let p1 = 0;
      for (let m = 0; m < xs.length; m++) p1 += c1[m][1] * ys[m];
      const f = -p1 * W2[k];
      for (let o = 0; o < Math.abs(off[k]); o++) {
        const a = off[k] > 0 ? (i + o) % n : (i - o - 1 + n) % n;
        axpy(v, off[k] > 0 ? f : -f, dL[a]);
      }
    });
    G.push(v);
  }
  return { cols, R, E1, G, kappa: raw.map((r) => r.kappa), dL };
}

const toRow = (cols: Int32Array, v: Float64Array, f = 1, into: Row = new Map()) => {
  for (let k = 0; k < cols.length; k++)
    if (v[k] !== 0) into.set(cols[k], (into.get(cols[k]) ?? 0) + f * v[k]);
  return into;
};

/** δκ'_i = Σ_id val·δc[id] at every sample of the arc, as sparse rows. */
export function arcDkRows(arc: Arc, basis: BasisD2, geo: Geometry): Row[] {
  const { cols, G } = arcLinear(arc, basis, geo);
  return G.map((v) => toRow(cols, v));
}

export interface CornerRows {
  q: [number, number];
  angle: number;
  /** δq (x and y) and δα as rows in δc, and the corner-motion change of the two arcs' TV. */
  dqx: Row;
  dqy: Row;
  dangle: Row;
  dtv: Row;
  /** The arcs (A ends here, B starts), how far the corner slides along each, and κ there. */
  a: number;
  b: number;
  dsA: Row;
  dsB: Row;
  kA: number;
  kB: number;
}

/** dκ'/ds at an open arc's start or end, from its 5 end values of κ'. */
function endSlope(a: Arc, start: boolean) {
  const n = a.pts.length,
    m = Math.min(5, n);
  const idx = Array.from({ length: m }, (_, k) => (start ? k : n - m + k));
  const c = fornberg(
    a.s[start ? 0 : n - 1],
    idx.map((i) => a.s[i]),
    1,
  );
  return idx.reduce((x, i, k) => x + c[k][1] * a.dk[i], 0);
}

/** The corners of a view's arcs (A's end within 1e-6 px of B's start), linearized. */
export function cornerRows(arcs: Arc[], lin: ArcLinear[]): CornerRows[] {
  const out: CornerRows[] = [];
  arcs.forEach((A, ai) => {
    if (A.closed) return;
    const nA = A.pts.length,
      e = A.pts[nA - 1];
    let bi = -1,
      bd = Infinity;
    arcs.forEach((B, k) => {
      if (B.closed) return;
      const dd = Math.hypot(B.pts[0].q[0] - e.q[0], B.pts[0].q[1] - e.q[1]);
      if (dd < bd) ((bd = dd), (bi = k));
    });
    if (bi < 0 || bd > 1e-6) return;
    const B = arcs[bi],
      b = B.pts[0];
    const la = lin[ai],
      lb = lin[bi];
    const mA = [Math.cos(e.theta), Math.sin(e.theta)],
      mB = [Math.cos(b.theta), Math.sin(b.theta)];
    const TA = [-mA[1], mA[0]],
      TB = [-mB[1], mB[0]];
    const det = mA[0] * mB[1] - mA[1] * mB[0];
    // δq = M⁻¹ (ε_A, ε_B) with M = [m_A; m_B]: columns qa (from ε_A) and qb (from ε_B)
    const qa = [mB[1] / det, -mB[0] / det],
      qb = [-mA[1] / det, mA[0] / det];
    const dot = (t: number[], u: number[]) => t[0] * u[0] + t[1] * u[1];
    const sAa = dot(TA, qa),
      sAb = dot(TA, qb),
      sBa = dot(TB, qa),
      sBb = dot(TB, qb);
    const eA = la.R[nA - 1],
      eB = lb.R[0];
    const dqx = toRow(lb.cols, eB, qb[0], toRow(la.cols, eA, qa[0]));
    const dqy = toRow(lb.cols, eB, qb[1], toRow(la.cols, eA, qa[1]));
    // |κ''| at A's end and B's start: Fornberg weights on the 5 end values of κ'
    const k2A = Math.abs(endSlope(A, false)),
      k2B = Math.abs(endSlope(B, true));
    const dtv = toRow(lb.cols, eB, k2A * sAb - k2B * sBb, toRow(la.cols, eA, k2A * sAa - k2B * sBa));
    // δα = δθ_B − δθ_A, δθ = −ε' + κ δs
    const kA = la.kappa[nA - 1],
      kB = lb.kappa[0];
    const dangle = toRow(la.cols, la.E1[nA - 1], 1, toRow(lb.cols, lb.E1[0], -1));
    toRow(la.cols, eA, kB * sBa - kA * sAa, dangle);
    toRow(lb.cols, eB, kB * sBb - kA * sAb, dangle);
    const dsA = toRow(lb.cols, eB, sAb, toRow(la.cols, eA, sAa));
    const dsB = toRow(lb.cols, eB, sBb, toRow(la.cols, eA, sBa));
    out.push({
      q: e.q,
      angle: wrap(b.theta - e.theta),
      dqx,
      dqy,
      dangle,
      dtv,
      a: ai,
      b: bi,
      dsA,
      dsB,
      kA,
      kB,
    });
  });
  return out;
}

/**
 * A view's rows for the solve: the TV differences of every arc (Δκ' between neighbours, cyclic
 * on a closed arc) as sparse rows, and the corner terms (motion, and β·|α|) as the linear part.
 */
export function viewRows(arcs: Arc[], basis: BasisD2, geo: Geometry, beta = 0): ViewRows {
  const lin = arcs.map((a) => arcLinear(a, basis, geo));
  const r: number[] = [],
    ptr: number[] = [0],
    ids: number[] = [],
    val: number[] = [];
  arcs.forEach((a, ai) => {
    const { cols, G } = lin[ai];
    const n = a.pts.length;
    for (let i = 0; i < (a.closed ? n : n - 1); i++) {
      const i1 = (i + 1) % n;
      r.push(a.dk[i1] - a.dk[i]);
      const g1 = G[i1],
        g0 = G[i];
      for (let k = 0; k < cols.length; k++) {
        const dd = g1[k] - g0[k];
        if (dd === 0) continue;
        ids.push(cols[k]);
        val.push(dd);
      }
      ptr.push(ids.length);
    }
  });
  const linear: Row = new Map();
  for (const c of cornerRows(arcs, lin)) {
    for (const [id, v] of c.dtv) linear.set(id, (linear.get(id) ?? 0) + v);
    if (beta !== 0)
      for (const [id, v] of c.dangle) linear.set(id, (linear.get(id) ?? 0) + beta * Math.sign(c.angle) * v);
  }
  return {
    r: Float64Array.from(r),
    sparse: { ptr: Int32Array.from(ptr), ids: Int32Array.from(ids), val: Float64Array.from(val) },
    linear: { ids: Int32Array.from(linear.keys()), val: Float64Array.from(linear.values()) },
  };
}
