import type { V3 } from "../outline";
import type { ArcPoint, Ctx } from "./arcs";
import { generatorAt } from "./contour";

/**
 * Swallowtails on a candidate loop (`docs/plans/width-field-metric.md`, §5), found
 * geometrically instead of by the depth test, which cannot see a young swallowtail: its tail is
 * hidden by far less than `KEEP_TOL` and can be shorter than the loop's point spacing.
 *
 * Along the generator (unit tangent t₃, oriented with the loop), the candidate point
 * q = P p + w m moves along the screen tangent τ = m rotated +90°, at the signed speed
 *
 *   v = (dq/dt)·τ,   dq/dt = P t₃ + (∇w·t₃) m + w P (∂m₃ t₃),
 *
 * all analytic from the generator's jets. A kept arc runs with v > 0. A cusp is a zero of v; a
 * swallowtail is an interval (c₁, c₂) where v < 0. Its tail is the part of the loop between
 * the two branches' crossing, q(T₁) = q(T₂) with T₁ < c₁ < c₂ < T₂, which is inside the union:
 * the crossing is the corner and the tail is hidden.
 *
 * Positions on the loop are T = i + λ: the generator point at fraction λ along the chord from
 * loop point i to i + 1 (cyclic), on the plane across the chord.
 *
 * - **Coarse runs of v < 0** bracket both cusps between loop points.
 * - **A dip below 0 between loop points:** each positive local minimum of v at the loop points
 *   whose parabola through its neighbours dips below half its value is minimized along T
 *   (golden section). Near a birth, v's minimum is about w − w₀, so this finds tails down to
 *   the generator's own precision.
 * - **The crossing:** Newton on (T₁, T₂), from the normal form q′ ∝ (t² − a²)(1, κt), whose
 *   crossing is at ±√3 a about the cusps' midpoint. Where Newton fails, no tail is reported and
 *   the depth test decides alone.
 */

export interface Tail {
  /** Loop positions of the crossing on the branch before and after the tail (T1 < T2, unwrapped). */
  t1: number;
  t2: number;
  /** The crossing on each branch (same q) and a point inside the tail. */
  x1: ArcPoint;
  x2: ArcPoint;
  mid: ArcPoint;
  /** The cusps. */
  c: [number, number];
}

/** A cusp pair whose crossing was not found: why, and the last gap |q(T1) − q(T2)| (px). */
export interface Miss {
  c: [number, number];
  reason: string;
  gap: number;
}

interface Sample {
  pt: ArcPoint;
  v: number;
  /** dq/dT: the screen velocity per unit of loop position. */
  dq: [number, number];
}

const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** v and dq/dT at a generator point; u is the unit chord of the segment it lies on, L its length. */
function speed(ctx: Ctx, surface: number, sigma: number, pt: ArcPoint, u: V3, L: number) {
  const p = pt.p;
  const G = generatorAt(ctx.surfaces[surface], ctx.width, ctx.view.d, sigma, p, true);
  const a = [G.F[1], G.F[2], G.F[3]],
    b = G.grad;
  const t = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const tl = Math.hypot(t[0], t[1], t[2]) * Math.sign(dot(t, u) || 1);
  for (let i = 0; i < 3; i++) t[i] /= tl;
  const wj = ctx.width.jet(p);
  const dw = wj[1] * t[0] + wj[2] * t[1] + wj[3] * t[2];
  const dm = [0, 1, 2].map((i) => G.dm3![i][0] * t[0] + G.dm3![i][1] * t[1] + G.dm3![i][2] * t[2]);
  const { e1, e2 } = ctx.view;
  const m = [Math.cos(pt.theta), Math.sin(pt.theta)];
  const dqdt = [dot(t, e1) + dw * m[0] + G.w * dot(dm, e1), dot(t, e2) + dw * m[1] + G.w * dot(dm, e2)];
  // the point is held on the plane across the chord: u·x = u·pᵢ + λL, so dt/dλ = L/(t₃·u)
  const dtdT = L / dot(t, u);
  return {
    v: -dqdt[0] * m[1] + dqdt[1] * m[0],
    dq: [dqdt[0] * dtdT, dqdt[1] * dtdT] as [number, number],
  };
}

/**
 * The swallowtails of an oriented loop of n exact points. `at(i, λ)` is the generator point at
 * fraction λ of segment i (null if refinement fails).
 */
export function findTails(
  ctx: Ctx,
  surface: number,
  sigma: number,
  pts: ArcPoint[],
  at: (i: number, lam: number) => ArcPoint | null,
  misses?: Miss[],
): Tail[] {
  const n = pts.length;
  const mod = (i: number) => ((i % n) + n) % n;
  const chord = (i: number) => {
    const a = pts[mod(i)].p,
      b = pts[mod(i + 1)].p;
    const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const L = Math.hypot(d[0], d[1], d[2]);
    return { u: [d[0] / L, d[1] / L, d[2] / L] as V3, L };
  };
  const chords = Array.from({ length: n }, (_, i) => chord(i));
  const sample = (T: number): Sample | null => {
    const i = Math.floor(T),
      lam = T - i;
    const pt = lam === 0 ? pts[mod(i)] : at(mod(i), lam);
    if (!pt) return null;
    const { u, L } = chords[mod(i)];
    return { pt, ...speed(ctx, surface, sigma, pt, u, L) };
  };
  const v = pts.map((_, i) => sample(i)!.v);
  // the cusps: zeros of v bracketed in [a, b] with v(a) > 0 > v(b), or the reverse
  const zero = (a: number, b: number) => {
    const va = sample(a)?.v;
    if (va === undefined) return null;
    for (let it = 0; it < 60 && b - a > 1e-13; it++) {
      const m = (a + b) / 2,
        vm = sample(m)?.v;
      if (vm === undefined) return null;
      if (vm > 0 === va > 0) a = m;
      else b = m;
    }
    return (a + b) / 2;
  };
  const pairs: [number, number][] = [];
  // coarse runs of v < 0 (not the whole loop: that loop is hidden, or reversed)
  if (v.some((x) => x > 0))
    for (let i = 0; i < n; i++) {
      if (!(v[i] < 0) || v[mod(i - 1)] < 0) continue;
      let j = i;
      while (v[mod(j + 1)] < 0) j++;
      if (j - i + 1 > n / 4) continue;
      const c1 = zero(i - 1, i),
        c2 = zero(j, j + 1);
      if (c1 !== null && c2 !== null) pairs.push([c1, c2]);
    }
  // dips below 0 between loop points
  for (let i = 0; i < n; i++) {
    const a = v[mod(i - 1)],
      b = v[i],
      c = v[mod(i + 1)];
    if (!(b > 0 && b <= a && b <= c)) continue;
    // the parabola through the three (unit spacing in T): its minimum
    const curv = a - 2 * b + c;
    const vmin = curv > 0 ? b - ((c - a) * (c - a)) / (8 * curv) : b;
    if (vmin > 0.5 * b) continue;
    let lo = i - 1,
      hi = i + 1;
    const g = (Math.sqrt(5) - 1) / 2;
    let x1 = hi - g * (hi - lo),
      x2 = lo + g * (hi - lo);
    let f1 = sample(x1)?.v ?? NaN,
      f2 = sample(x2)?.v ?? NaN;
    for (let it = 0; it < 80 && hi - lo > 1e-12 && Math.min(f1, f2) > 0; it++) {
      if (f1 < f2) {
        hi = x2;
        [x2, f2] = [x1, f1];
        x1 = hi - g * (hi - lo);
        f1 = sample(x1)?.v ?? NaN;
      } else {
        lo = x1;
        [x1, f1] = [x2, f2];
        x2 = lo + g * (hi - lo);
        f2 = sample(x2)?.v ?? NaN;
      }
    }
    if (!(Math.min(f1, f2) < 0)) continue;
    const tm = f1 < f2 ? x1 : x2;
    const c1 = zero(i - 1, tm),
      c2 = zero(tm, i + 1);
    if (c1 !== null && c2 !== null) pairs.push([c1, c2]);
  }
  const tails: Tail[] = [];
  for (const [c1, c2] of pairs) {
    const t = crossing(sample, c1, c2, n);
    if ("reason" in t) {
      misses?.push({ c: [c1, c2], reason: t.reason, gap: t.gap });
      continue;
    }
    const mid = sample((c1 + c2) / 2);
    if (mid) tails.push({ ...t, mid: mid.pt, c: [c1, c2] });
  }
  return tails;
}

/** Gap at which the branches count as crossing (px): above the refinement's noise (~1e-10). */
const CROSS_TOL = 1e-8;

/**
 * The two branches' crossing around cusps c1 < c2, by Newton on (T1, T2). Each end stays
 * within 4h + 1 of its cusp (h the cusps' half-spacing; the normal form puts it 0.73h out):
 * unbounded, Newton can land on another self-crossing of the loop, or on T2 = T1 + n, the same
 * point a lap later.
 */
function crossing(
  sample: (T: number) => Sample | null,
  c1: number,
  c2: number,
  n: number,
): Pick<Tail, "t1" | "t2" | "x1" | "x2"> | Omit<Miss, "c"> {
  const h = (c2 - c1) / 2,
    mid = (c1 + c2) / 2;
  const reach = Math.min(4 * h + 1, n / 4);
  let T1 = mid - Math.sqrt(3) * h,
    T2 = mid + Math.sqrt(3) * h;
  let s1 = sample(T1),
    s2 = sample(T2);
  let gap = NaN;
  for (let it = 0; it < 50; it++) {
    if (!s1 || !s2) return { reason: "refinement failed", gap };
    const r = [s1.pt.q[0] - s2.pt.q[0], s1.pt.q[1] - s2.pt.q[1]];
    gap = Math.hypot(r[0], r[1]);
    if (gap < CROSS_TOL) return { t1: T1, t2: T2, x1: s1.pt, x2: s2.pt };
    // [dq1, −dq2] (d1, d2) = −r
    const [a, c] = s1.dq,
      [b, d] = [-s2.dq[0], -s2.dq[1]];
    const det = a * d - b * c;
    if (!(Math.abs(det) > 0)) return { reason: "singular", gap };
    let d1 = (-r[0] * d + r[1] * b) / det,
      d2 = (-a * r[1] + c * r[0]) / det;
    // stay on the branches: T1 < c1, T2 > c2
    let k = 0;
    const out = (a: number, b: number) => a >= c1 || a <= c1 - reach || b <= c2 || b >= c2 + reach;
    while (out(T1 + d1, T2 + d2) && k++ < 40) [d1, d2] = [d1 / 2, d2 / 2];
    if (k > 40) return { reason: "left the bounds", gap };
    T1 += d1;
    T2 += d2;
    s1 = sample(T1);
    s2 = sample(T2);
  }
  return { reason: "no convergence", gap };
}
