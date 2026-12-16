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
 * - **A dip below 0 between loop points:** every positive local minimum of v at the loop
 *   points is minimized along T (golden section, to 1e-12; at 1e-9 a corner flickered within
 *   1e-7 px of a birth). No cheaper filter: near a birth the dip can be sharp against the
 *   point spacing (v from about 1 to 0 within one segment), so a parabola through the
 *   neighbours misses it. v's minimum is about w − w₀ there.
 * - **The crossing:** the first crossing of the two branches' polylines, refined by
 *   subdividing the bracketing chords (`crossing`). Where it fails, no tail is reported and the
 *   depth test decides alone.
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
    /** t₃·u after orienting t₃ by the chord: near 0 when the chord crosses the generator. */
    cos: dot(t, u),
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
  trace?: string[],
): Tail[] {
  const n = pts.length;
  const say = (s: string) => trace?.push(`surface ${surface} σ ${sigma} (n ${n}): ${s}`);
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
      if (j - i + 1 > n / 4) {
        say(`run of v < 0 at ${i}..${j} skipped (over n/4)`);
        continue;
      }
      const c1 = zero(i - 1, i),
        c2 = zero(j, j + 1);
      say(`run of v < 0 at ${i}..${j}: cusps ${c1?.toFixed(4) ?? "null"}, ${c2?.toFixed(4) ?? "null"}`);
      if (c1 !== null && c2 !== null) pairs.push([c1, c2]);
    }
  // dips below 0 between loop points
  for (let i = 0; i < n; i++) {
    const a = v[mod(i - 1)],
      b = v[i],
      c = v[mod(i + 1)];
    if (!(b > 0 && b <= a && b <= c)) continue;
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
    say(
      `dip at ${i} (v ${Math.min(f1, f2).toExponential(2)} at ${tm.toFixed(4)}): cusps ${c1?.toFixed(4) ?? "null"}, ${c2?.toFixed(4) ?? "null"}`,
    );
    if (c1 !== null && c2 !== null) pairs.push([c1, c2]);
  }
  // CLAUDENOTE: the trace samples v 8 times per segment across each pair and reports its sign
  // changes and largest value inside, to test whether a long run of v < 0 hides a bump above 0.
  if (trace)
    for (const [c1, c2] of pairs) {
      const a = Math.floor(c1) - 2,
        b = Math.ceil(c2) + 2;
      const coarse: string[] = [];
      for (let i = a; i <= b; i++) coarse.push(`${mod(i)}:${v[mod(i)].toExponential(1)}`);
      let prev: number | undefined,
        vmax = -Infinity,
        at = NaN;
      const flips: string[] = [];
      const bad = new Set<number>();
      for (let k = 0; k <= (b - a) * 8; k++) {
        const T = a + k / 8;
        const x = sample(T)?.v;
        if (x === undefined) {
          flips.push(`${T.toFixed(3)}:failed`);
          bad.add(Math.floor(T));
          continue;
        }
        if (T > c1 && T < c2 && x > vmax) [vmax, at] = [x, T];
        if (prev !== undefined && x > 0 !== prev > 0) flips.push(`${T.toFixed(3)}:${x > 0 ? "+" : "−"}`);
        prev = x;
      }
      say(
        `pair ${c1.toFixed(4)}, ${c2.toFixed(4)}: largest v inside ${vmax.toExponential(2)} at ${at.toFixed(3)}; sign changes (1/8 steps) ${flips.join(" ") || "none"}`,
      );
      if (b - a <= 400) say(`pair ${c1.toFixed(4)}, ${c2.toFixed(4)}: coarse v ${coarse.join(" ")}`);
      // segments with failed samples, and their neighbours: 3D and screen length, and t₃·u at
      // each end against this segment's chord (the orientation of t₃ at a loop point uses it)
      const segs = new Set<number>();
      for (const i of bad) for (const j of [i - 1, i, i + 1]) segs.add(j);
      for (const i of [...segs].sort((x, y) => x - y)) {
        const { u, L } = chords[mod(i)];
        const A = pts[mod(i)],
          B = pts[mod(i + 1)];
        const sa = speed(ctx, surface, sigma, A, u, L),
          sb = speed(ctx, surface, sigma, B, u, L);
        say(
          `segment ${mod(i)}→${mod(i + 1)}: L ${L.toExponential(3)}, |Δq| ${Math.hypot(B.q[0] - A.q[0], B.q[1] - A.q[1]).toExponential(3)} px, ` +
            `t·u ${sa.cos.toExponential(3)} at ${mod(i)} (v ${sa.v.toFixed(3)}), ${sb.cos.toExponential(3)} at ${mod(i + 1)} (v ${sb.v.toFixed(3)}); ` +
            `p ${A.p.map((x) => x.toFixed(5)).join(", ")} → ${B.p.map((x) => x.toFixed(5)).join(", ")}`,
        );
      }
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
 * The two branches' crossing around cusps c1 < c2. Each branch is sampled outward from its cusp
 * at offsets growing geometrically from h/20 (h the cusps' half-spacing) out to 4h + 1, and the
 * first crossing of the two polylines brackets the corner, refined by subdividing the two
 * bracketing segments. The normal form puts the crossing 0.73h beyond each cusp, but a dip in v that is
 * sharp against the point spacing puts it several h out (ear view 5: 1.4 against h = 0.5).
 * Bounded, so it cannot land on another self-crossing of the loop or on T2 = T1 + n. Offsets
 * beyond one loop spacing step by one point, so a large tail costs about 8h samples.
 */
function crossing(
  sample: (T: number) => Sample | null,
  c1: number,
  c2: number,
  n: number,
): Pick<Tail, "t1" | "t2" | "x1" | "x2"> | Omit<Miss, "c"> {
  const h = (c2 - c1) / 2;
  const reach = Math.min(4 * h + 1, n / 4);
  const offs = [0];
  // geometric out to one loop spacing, then one point at a time: coarser polylines misplace
  // a large tail's crossing (ear view 5: h = 80)
  for (let d = h / 20; d < Math.min(1, reach); d *= 1.3) offs.push(d);
  for (let d = Math.max(1, offs[offs.length - 1] + 0.5); d < reach; d += 1) offs.push(d);
  offs.push(reach);
  const b1: [number, number][] = [],
    b2: [number, number][] = [];
  for (const d of offs) {
    const s1 = sample(c1 - d),
      s2 = sample(c2 + d);
    if (!s1 || !s2) return { reason: "refinement failed", gap: NaN };
    b1.push(s1.pt.q);
    b2.push(s2.pt.q);
  }
  // the first crossing of the polylines: segments k1 and k2, at fractions (f1, f2)
  let best: [number, number, number, number] | undefined;
  for (let k1 = 0; k1 + 1 < offs.length; k1++)
    for (let k2 = 0; k2 + 1 < offs.length; k2++) {
      if (best && Math.max(k1, k2) > Math.max(best[0], best[1])) continue;
      const f = chordCross(b1[k1], b1[k1 + 1], b2[k2], b2[k2 + 1]);
      if (!f) continue;
      const [f1, f2] = f;
      if (!best || k1 + k2 < best[0] + best[1] || Math.max(k1, k2) < Math.max(best[0], best[1]))
        best = [k1, k2, f1, f2];
    }
  if (!best) return { reason: "no crossing", gap: NaN };
  const [k1, k2] = best;
  // Refine by subdivision: sample each bracketing segment at SUB + 1 exact points, keep the
  // sub-segments whose chords cross, widened by one on each side (the curves' crossing can sit
  // just past a chord crossing near a segment end). No derivatives: Newton on (T1, T2) stalled
  // where branch 2 is nearly stationary (v ≈ 0 short of a cusp; ear view 5, w 5.994–6.005).
  const SUB = 10;
  const lo1 = c1 - reach,
    hi2 = c2 + reach;
  const clip1 = (t: number) => Math.min(c1, Math.max(lo1, t)),
    clip2 = (t: number) => Math.min(hi2, Math.max(c2, t));
  // start one polyline segment wider on each side: the curves can cross just past the chords
  const off = (k: number) => offs[Math.min(Math.max(k, 0), offs.length - 1)];
  let r1: [number, number] = [clip1(c1 - off(k1 - 1)), clip1(c1 - off(k1 + 2))],
    r2: [number, number] = [clip2(c2 + off(k2 - 1)), clip2(c2 + off(k2 + 2))];
  /** r widened to 3× about its middle (clipped); after a round that finds no chord crossing. */
  const widen = (r: [number, number], clip: (t: number) => number): [number, number] => {
    const m = (r[0] + r[1]) / 2,
      h = (3 * (r[1] - r[0])) / 2;
    return [clip(m - h), clip(m + h)];
  };
  let gap = NaN,
    widened = 0;
  let got: { gap: number; t1: number; t2: number; x1: ArcPoint; x2: ArcPoint } | undefined;
  // Rounds run until the T ranges are below 1e-12, not just until the gap is below CROSS_TOL:
  // near the cusps q barely moves with T, so a 1e-8 px gap still leaves T (and the corner's
  // angle) off by about 1e-4 (0.3% of a 0.46° corner).
  for (let round = 0; round < 80; round++) {
    const t1s = Array.from({ length: SUB + 1 }, (_, k) => r1[0] + ((r1[1] - r1[0]) * k) / SUB),
      t2s = Array.from({ length: SUB + 1 }, (_, k) => r2[0] + ((r2[1] - r2[0]) * k) / SUB);
    const p1 = t1s.map((t) => sample(t)),
      p2 = t2s.map((t) => sample(t));
    if (p1.some((x) => !x) || p2.some((x) => !x)) return { reason: "refinement failed", gap };
    let hit: [number, number, number, number] | undefined;
    for (let a = 0; a < SUB && !hit; a++)
      for (let b = 0; b < SUB && !hit; b++) {
        const f = chordCross(p1[a]!.pt.q, p1[a + 1]!.pt.q, p2[b]!.pt.q, p2[b + 1]!.pt.q);
        if (f) hit = [a, b, f[0], f[1]];
      }
    if (!hit) {
      if (got || widened++ >= 3) break;
      [r1, r2] = [widen(r1, clip1), widen(r2, clip2)];
      continue;
    }
    const [a, b, f1, f2] = hit;
    const T1 = t1s[a] + f1 * (t1s[a + 1] - t1s[a]),
      T2 = t2s[b] + f2 * (t2s[b + 1] - t2s[b]);
    const s1 = sample(T1),
      s2 = sample(T2);
    if (!s1 || !s2) return { reason: "refinement failed", gap };
    gap = Math.hypot(s1.pt.q[0] - s2.pt.q[0], s1.pt.q[1] - s2.pt.q[1]);
    if (!got || gap <= got.gap) got = { gap, t1: T1, t2: T2, x1: s1.pt, x2: s2.pt };
    r1 = [clip1(t1s[Math.max(a - 1, 0)]), clip1(t1s[Math.min(a + 2, SUB)])];
    r2 = [clip2(t2s[Math.max(b - 1, 0)]), clip2(t2s[Math.min(b + 2, SUB)])];
    if (Math.abs(r1[1] - r1[0]) < 1e-12 && Math.abs(r2[1] - r2[0]) < 1e-12) break;
  }
  if (!got) return { reason: "lost the crossing", gap };
  if (!(got.gap < CROSS_TOL)) return { reason: "no convergence", gap: got.gap };
  // the same generator point twice: the loop doubles back between two of its points, which
  // reverses v there, but no swallowtail
  const [p, q] = [got.x1.p, got.x2.p];
  if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 1e-6)
    return { reason: "same generator point (loop doubles back)", gap: got.gap };
  return { t1: got.t1, t2: got.t2, x1: got.x1, x2: got.x2 };
}

/** Where chords p→pe and q→qe cross, as fractions along each; null if they do not. */
function chordCross(
  p: [number, number],
  pe: [number, number],
  q: [number, number],
  qe: [number, number],
): [number, number] | null {
  const a = [pe[0] - p[0], pe[1] - p[1]],
    b = [qe[0] - q[0], qe[1] - q[1]];
  const det = -a[0] * b[1] + a[1] * b[0];
  if (!(Math.abs(det) > 0)) return null;
  const r = [q[0] - p[0], q[1] - p[1]];
  const f1 = (-r[0] * b[1] + r[1] * b[0]) / det,
    f2 = (a[0] * r[1] - a[1] * r[0]) / det;
  return f1 < 0 || f1 > 1 || f2 < 0 || f2 > 1 ? null : [f1, f2];
}
