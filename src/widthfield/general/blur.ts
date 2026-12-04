import type { Arc } from "./arcs";

/**
 * The blurred outline metric (`docs/plans/width-field-metric.md`, §1): the TV of κ'_σ = g'_σ ∗ κ
 * around each closed loop of the outline.
 *
 * - **Loops.** Arcs are chained end to start (within 1e-6 px, as `matchCorners` pairs them) into
 *   closed loops. A loop is a cyclic list of points (arc samples) joined by links: a segment
 *   between consecutive samples of one arc, or a corner (length 0) from an arc's end to the next
 *   arc's start.
 * - **κ as a measure.** On a segment θ is linear, so κ = Δθ/ℓ there; a corner of turning angle α
 *   is α·δ. Then κ'_σ(x) = Σ_seg (Δθ/ℓ)[g(x − a) − g(x − b)] + Σ_corner α g'(x − s_c), with g the
 *   Gaussian of width σ, and every corner priced in full.
 * - **TV.** κ'_σ is smooth, so its TV is Σ |Δ| between consecutive extrema. Extrema are found on a
 *   grid at σ/16, refined by a parabola and evaluated exactly. The row points are those extrema
 *   plus every σ/2; TV over them is the TV of κ'_σ (it is monotone between them), and the
 *   linearization (`blur_rows.ts`) uses the same points.
 */

const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

/** Corner value of an isolated corner: its TV is CORNER_C·|α|/σ² (4·max g'). */
export const CORNER_C = 4 / Math.sqrt(2 * Math.PI * Math.E);

export interface BlurLoop {
  /** Arc indices in loop order. */
  arcs: number[];
  /** Point j: its arc, sample index, and position along the loop (point 0 at 0). */
  arc: Int32Array;
  idx: Int32Array;
  p: Float64Array;
  /** Link j joins point j to j + 1 (cyclic): its length (0 at a corner) and turn (Δθ or α). */
  corner: Uint8Array;
  len: Float64Array;
  turn: Float64Array;
  L: number;
  /** Row points: position, link (always a segment), fraction along it, and κ'_σ there. */
  x: Float64Array;
  link: Int32Array;
  f: Float64Array;
  v: Float64Array;
  tv: number;
  /** Extrema where Newton stopped short (κ''_σ of the wrong sign, or no convergence). */
  unrefined: number;
}

export interface ViewBlur {
  sigma: number;
  loops: BlurLoop[];
  tv: number;
  /** TV of the smooth part alone and of the corners alone (reported when asked; else NaN). */
  tvSmooth: number;
  tvCorner: number;
  unrefined: number;
  /** Why the arcs don't chain into loops, if they don't. */
  problem?: string;
}

/** Chains the arcs into loops: closed arcs alone, open arcs end to start. */
export function chainLoops(arcs: Arc[], tol = 1e-6): { loops: number[][]; problem?: string } {
  const open = arcs.map((_, i) => i).filter((i) => !arcs[i].closed);
  const next = new Map<number, number>(),
    used = new Map<number, number>();
  for (const i of open) {
    const e = arcs[i].pts[arcs[i].pts.length - 1].q;
    let best = -1,
      bd = Infinity;
    for (const j of open) {
      const s = arcs[j].pts[0].q;
      const d = Math.hypot(s[0] - e[0], s[1] - e[1]);
      if (d < bd) [bd, best] = [d, j];
    }
    if (bd > tol) return { loops: [], problem: `arc ${i}'s end is unmatched (${bd.toExponential(2)} px)` };
    next.set(i, best);
    used.set(best, (used.get(best) ?? 0) + 1);
  }
  for (const j of open)
    if (used.get(j) !== 1)
      return { loops: [], problem: `arc ${j}'s start is used ${used.get(j) ?? 0} times` };
  const loops: number[][] = [];
  arcs.forEach((a, i) => a.closed && loops.push([i]));
  const seen = new Set<number>();
  for (const i of open) {
    if (seen.has(i)) continue;
    const l: number[] = [];
    for (let j = i; !seen.has(j); j = next.get(j)!) {
      seen.add(j);
      l.push(j);
    }
    loops.push(l);
  }
  return { loops };
}

type LoopShape = Omit<BlurLoop, "x" | "link" | "f" | "v" | "tv" | "unrefined">;

function buildLoop(arcs: Arc[], ids: number[]): LoopShape {
  const arc: number[] = [],
    idx: number[] = [],
    p: number[] = [],
    corner: number[] = [],
    len: number[] = [],
    turn: number[] = [];
  let s0 = 0;
  ids.forEach((id, n) => {
    const a = arcs[id],
      m = a.pts.length;
    for (let i = 0; i < m; i++) {
      arc.push(id);
      idx.push(i);
      p.push(s0 + a.s[i]);
      if (i + 1 < m || a.closed) {
        const l = i + 1 < m ? a.s[i + 1] - a.s[i] : a.length - a.s[i];
        corner.push(0);
        len.push(l);
        turn.push(wrap(a.pts[(i + 1) % m].theta - a.pts[i].theta));
      }
    }
    s0 += a.length;
    if (!a.closed) {
      const nx = arcs[ids[(n + 1) % ids.length]];
      corner.push(1);
      len.push(0);
      turn.push(wrap(nx.pts[0].theta - a.pts[m - 1].theta));
    }
  });
  return {
    arcs: ids,
    arc: Int32Array.from(arc),
    idx: Int32Array.from(idx),
    p: Float64Array.from(p),
    corner: Uint8Array.from(corner),
    len: Float64Array.from(len),
    turn: Float64Array.from(turn),
    L: s0,
  };
}

/** The segment link holding position x (in [0, L)) and the fraction along it. */
export function linkAt(lp: Pick<BlurLoop, "p" | "len" | "L">, x: number): { e: number; f: number } {
  const n = lp.p.length;
  let lo = 0,
    hi = n - 1;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (lp.p[m] <= x) lo = m;
    else hi = m - 1;
  }
  // skip corners (length 0) forward; a segment's end at x moves to the next segment's start
  let e = lo;
  for (let k = 0; k < n && (lp.len[e] === 0 || x - lp.p[e] >= lp.len[e]); k++) e = (e + 1) % n;
  const f = lp.len[e] > 0 ? Math.min(Math.max((x - lp.p[e]) / lp.len[e], 0), 1) : 0;
  return { e, f };
}

/** The Gaussian of width σ and its first three derivatives, at u. */
export function gauss(sigma: number) {
  const c0 = 1 / (sigma * Math.sqrt(2 * Math.PI)),
    s2 = sigma * sigma;
  const e = (u: number) => c0 * Math.exp(-(u * u) / (2 * s2));
  return {
    g: e,
    g1: (u: number) => (-u / s2) * e(u),
    g2: (u: number) => ((u * u) / (s2 * s2) - 1 / s2) * e(u),
    g3: (u: number) => ((3 * u) / (s2 * s2) - (u * u * u) / (s2 * s2 * s2)) * e(u),
  };
}

/**
 * κ'_σ at x (or its `order`-th derivative in x) by walking the links from the one holding x out
 * to 7σ on both sides (wrapping, so short loops get their images). `parts` picks the smooth
 * part, the corners, or both.
 */
export function kappaPrimeAt(
  lp: LoopShape,
  sigma: number,
  x: number,
  parts: "all" | "smooth" | "corner" = "all",
  order = 0,
) {
  const R = 7 * sigma,
    G = gauss(sigma),
    K = [G.g, G.g1, G.g2, G.g3];
  const g = K[order],
    g1 = K[order + 1];
  const n = lp.p.length,
    useS = parts !== "corner",
    useC = parts !== "smooth";
  const { e, f } = linkAt(lp, x);
  let v = 0;
  const link = (j: number, a: number) => {
    // link j starting at offset a = pos − x
    if (lp.corner[j]) {
      if (useC) v += lp.turn[j] * g1(-a);
    } else if (useS) v += (lp.turn[j] / lp.len[j]) * (g(-a) - g(-a - lp.len[j]));
  };
  let a = -f * lp.len[e];
  link(e, a);
  // forward
  let d = a + lp.len[e];
  for (let j = (e + 1) % n, k = 0; d <= R && k < 64 * n; j = (j + 1) % n, k++) {
    link(j, d);
    d += lp.len[j];
  }
  // backward
  d = a;
  for (let j = (e - 1 + n) % n, k = 0; d >= -R && k < 64 * n; j = (j - 1 + n) % n, k++) {
    d -= lp.len[j];
    link(j, d);
  }
  return v;
}

/** Fine-grid TV of one part (the smooth part or the corners), cyclic. */
function gridTV(lp: LoopShape, sigma: number, parts: "smooth" | "corner") {
  const N = Math.max(16, Math.ceil(lp.L / (sigma / 16))),
    h = lp.L / N;
  let tv = 0,
    first = 0,
    prev = 0;
  for (let j = 0; j < N; j++) {
    const v = kappaPrimeAt(lp, sigma, j * h, parts);
    if (j === 0) first = v;
    else tv += Math.abs(v - prev);
    prev = v;
  }
  return tv + Math.abs(first - prev);
}

/** κ'_σ on the grid, its refined extrema and the row points (extrema, and every `stride` grid points). */
function blurLoop(lp: LoopShape, sigma: number, stride: number): BlurLoop {
  const N = Math.max(16, Math.ceil(lp.L / (sigma / 16))),
    h = lp.L / N;
  const vg = new Float64Array(N);
  for (let j = 0; j < N; j++) vg[j] = kappaPrimeAt(lp, sigma, j * h);
  const pts: { x: number; v: number }[] = [];
  const ext = new Set<number>();
  let unrefined = 0;
  for (let j = 0; j < N; j++) {
    const vm = vg[(j - 1 + N) % N],
      v0 = vg[j],
      vp = vg[(j + 1) % N];
    const d0 = v0 - vm,
      d1 = vp - v0;
    // an extremum at j, ignoring swings at the level of rounding
    if (d0 * d1 >= 0 || Math.abs(d0) + Math.abs(d1) < 1e-12) continue;
    const den = vm - 2 * v0 + vp;
    const t = den !== 0 ? Math.min(Math.max((vm - vp) / (2 * den), -0.5), 0.5) : 0;
    let x = (j + t) * h;
    if (x < 0) x += lp.L;
    if (x >= lp.L) x -= lp.L;
    // Newton on κ''_σ = 0 from the vertex (the vertex alone is off by about 1e-3 px, which puts
    // a grid-phase error of about 1e-5 into E as features move along the grid)
    const peak = d0 > 0;
    let done = false;
    for (let it = 0; it < 12 && !done; it++) {
      const v1 = kappaPrimeAt(lp, sigma, x, "all", 1),
        v2 = kappaPrimeAt(lp, sigma, x, "all", 2);
      if (peak ? v2 >= 0 : v2 <= 0) break;
      const dx = Math.min(Math.max(-v1 / v2, -h), h);
      x = (((x + dx) % lp.L) + lp.L) % lp.L;
      done = Math.abs(dx) < 1e-12 * Math.max(1, lp.L);
    }
    if (!done) unrefined++;
    const vx = kappaPrimeAt(lp, sigma, x);
    // keep whichever of the grid point and the refined point is the more extreme
    pts.push((peak ? vx > v0 : vx < v0) ? { x, v: vx } : { x: j * h, v: v0 });
    ext.add(j);
  }
  for (let j = 0; stride > 0 && j < N; j += stride) {
    if (ext.has(j) || ext.has((j + 1) % N) || ext.has((j - 1 + N) % N)) continue;
    pts.push({ x: j * h, v: vg[j] });
  }
  if (pts.length < 2) pts.push({ x: 0.5 * lp.L, v: kappaPrimeAt(lp, sigma, 0.5 * lp.L) });
  pts.sort((p, q) => p.x - q.x);
  const m = pts.length;
  const link = new Int32Array(m),
    f = new Float64Array(m);
  pts.forEach((pt, i) => {
    const at = linkAt(lp, pt.x);
    link[i] = at.e;
    f[i] = at.f;
  });
  let tv = 0;
  for (let i = 0; i < m; i++) tv += Math.abs(pts[(i + 1) % m].v - pts[i].v);
  return {
    ...lp,
    x: Float64Array.from(pts.map((p) => p.x)),
    link,
    f,
    v: Float64Array.from(pts.map((p) => p.v)),
    tv,
    unrefined,
  };
}

/**
 * The view's blurred TV at σ, over all its loops. `parts` also reports the smooth and corner TVs;
 * `stride` adds row points between extrema every `stride` grid steps of σ/16 (0, the default:
 * extrema only, which gives the same slope at a tenth of the cost).
 */
export function blurView(arcs: Arc[], sigma: number, parts = false, stride = 0): ViewBlur {
  const { loops, problem } = chainLoops(arcs);
  if (problem) return { sigma, loops: [], tv: NaN, tvSmooth: NaN, tvCorner: NaN, unrefined: 0, problem };
  const bl = loops.map((ids) => blurLoop(buildLoop(arcs, ids), sigma, stride));
  const sum = (k: (l: BlurLoop) => number) => bl.reduce((x, l) => x + k(l), 0);
  return {
    sigma,
    loops: bl,
    tv: sum((l) => l.tv),
    unrefined: sum((l) => l.unrefined),
    tvSmooth: parts ? sum((l) => gridTV(l, sigma, "smooth")) : NaN,
    tvCorner: parts ? sum((l) => gridTV(l, sigma, "corner")) : NaN,
  };
}
