import type { OrthoView, V3 } from "../outline";
import { generatorAt, outlinePoint, refineGenerator } from "./contour";
import type { GeneratorLoop } from "./contour";
import type { ImplicitShape } from "./implicit";
import { findTails } from "./swallowtail";
import type { Miss } from "./swallowtail";
import { Carry, CARRY_HIDE, CARRY_JOIN, COVER_FAR, startsFrom } from "./carry";
import type { CarryStats } from "./carry";
import type { DiscUnion, Start } from "./union";
import type { WidthJet } from "./width";

/**
 * Arcs of the general outline (`docs/plans/width-field-nonconvex.md`): the kept pieces of the
 * candidate curves, cut at corners.
 *
 * - **Kept or hidden:** a candidate point is kept when no disc other than its own reaches it,
 *   `other ≤ tol` in `DiscUnion.depth`.
 * - **Corners:** where a loop turns from kept to hidden, the crossing is found by bisection
 *   along the generator (each trial point exact on it, held on a plane across the chord).
 *   Closing and matching them is in `corners.ts`; resampling and curvature in `resample.ts`.
 */

export const KEEP_TOL = 1e-7;

export interface ArcPoint {
  p: V3;
  q: [number, number];
  theta: number;
}

export interface Arc {
  surface: number;
  sigma: number;
  closed: boolean;
  pts: ArcPoint[];
  /** Arc length at each point, κ and κ' there, and Σ |Δκ'|. */
  s: number[];
  kappa: number[];
  dk: number[];
  tv: number;
  length: number;
}

export interface Corner {
  q: [number, number];
  /** Turning angle from the arc that ends here to the one that starts here (radians). */
  angle: number;
}

/** A swallowtail that touches the kept outline, for diagnostics. */
export interface TailInfo {
  surface: number;
  sigma: number;
  /** Loop points, the cusps and the crossing in loop positions, the corner angle (radians). */
  n: number;
  c: [number, number];
  t: [number, number];
  angle: number;
  /**
   * The loop points strictly inside (T1, T2): how many, how many the depth test keeps, and
   * their least other depth (a lower bound where hidden). A swallowtail's tail is inside the
   * union, so a clearly negative least depth marks a "tail" that is really visible outline.
   */
  interior: { points: number; kept: number; minDepth: number };
}

export interface Ctx {
  surfaces: ImplicitShape[];
  width: WidthJet;
  view: OrthoView;
  union: DiscUnion;
  /** Diagnostics: turns off carrying covers along (`carry.ts`), for A/B runs. */
  noCarry?: boolean;
  /** Swallowtails found while trimming (`findTails`), counted here when present. */
  stats?: {
    tails: number;
    /** Tails found but dropped: neither crossing on the kept outline. */
    hidden: number;
    found: TailInfo[];
    missed: (Miss & { surface: number; sigma: number })[];
    /** With `GeneralOptions.traceTails`: `findTails`' decisions and the corner cuts, one line each. */
    trace?: string[];
    /** Diagnostics: every corner() bisection (`docs/plans/lost-cover.md`, step 0). */
    bisections?: CornerBisection[];
    /** What carrying covers along did (`carry.ts`). */
    carry?: CarryStats;
  };
}

/** A corner() bisection's ends: `best` at lo (kept), `hiPt` at hi; dLo/dHi NaN if one never moved. */
export interface CornerBisection {
  surface: number;
  sigma: number;
  end: 0 | 1;
  at: number;
  inside: ArcPoint;
  outside: ArcPoint;
  best: ArcPoint;
  hiPt: ArcPoint;
  lo: number;
  hi: number;
  dLo: number;
  dHi: number;
  /** Brackets reset because the carry hid `best`, and midpoints the carry hid. */
  resets: number;
  carried: number;
}

export const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

/** A generator point as an outline point; p must already be on the generator. */
export function arcPoint(ctx: Ctx, surface: number, sigma: number, p: V3): ArcPoint {
  const G = generatorAt(ctx.surfaces[surface], ctx.width, ctx.view.d, sigma, p, false);
  const o = outlinePoint(G, ctx.view, p);
  return { p, q: o.q, theta: o.theta };
}

/** The generator point at fraction λ along the chord a → b, on the plane across the chord. */
export function between(ctx: Ctx, surface: number, sigma: number, a: V3, b: V3, lam: number): V3 | null {
  const x = [0, 1, 2].map((i) => a[i] + lam * (b[i] - a[i]));
  const l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const n: V3 = [(b[0] - a[0]) / l, (b[1] - a[1]) / l, (b[2] - a[2]) / l];
  const p0: V3 = [x[0], x[1], x[2]];
  return refineGenerator(ctx.surfaces[surface], ctx.width, ctx.view, sigma, x, { n, p0 })
    ? (x as unknown as V3)
    : null;
}

function otherDepth(ctx: Ctx, surface: number, pt: ArcPoint) {
  return ctx.union.depth(pt.q, { surface, p: pt.p }, KEEP_TOL).other;
}

/** Arc length of a chord between two outline points, corrected by the turn of the normal. */
export function chordArc(a: ArcPoint, b: ArcPoint) {
  const c = Math.hypot(b.q[0] - a.q[0], b.q[1] - a.q[1]);
  const t = wrap(b.theta - a.theta) / 2;
  return Math.abs(t) < 1e-8 ? c : (c * t) / Math.sin(t);
}

/** Lenses shorter than this (screen arc length, px) are not looked for. */
export const LENS_MIN = 1e-3;

/**
 * Inserts loop points where a lens can hide between two neighbours (`docs/plans/
 * outline-short-pieces.md`). A lens is a stretch where two curves cross twice: visible on one
 * loop, hidden on the other, with no loop point in it if it is shorter than the spacing.
 *
 * The other depth d(q) is 1-Lipschitz in the view position q, so d can change sign twice
 * between neighbours a and b on the same side only if |d_a| + |d_b| ≤ ℓ, the screen arc length
 * between them (taken as 1.5 × the corrected chord, for the turn at cusps). Such an edge gets
 * a midpoint, and both halves are tested again, down to LENS_MIN. A hidden point's depth from
 * `otherDepth` is a lower bound (it stops above KEEP_TOL); it is re-queried in full before
 * an edge is split on it. Returns the loop with the points inserted and every point's depth.
 */
export function refineLenses(ctx: Ctx, surface: number, sigma: number, pts: ArcPoint[], dep: number[]) {
  const n = pts.length;
  const full = new Map<ArcPoint, number>();
  const exact = (pt: ArcPoint, d: number) => {
    if (d <= KEEP_TOL) return d;
    let v = full.get(pt);
    if (v === undefined) full.set(pt, (v = ctx.union.depth(pt.q, { surface, p: pt.p }).other));
    return v;
  };
  const outPts: ArcPoint[] = [],
    outDep: number[] = [];
  const split = (a: ArcPoint, da: number, b: ArcPoint, db: number, depth: number) => {
    if (da <= KEEP_TOL !== db <= KEEP_TOL) return;
    const l = 1.5 * chordArc(a, b);
    if (l < LENS_MIN || depth > 40) return;
    if (Math.abs(da) + Math.abs(db) > l) return;
    // the lower bounds allow a lens; decide on the full depths
    const ea = exact(a, da),
      eb = exact(b, db);
    if (Math.abs(ea) + Math.abs(eb) > l) return;
    const p = between(ctx, surface, sigma, a.p, b.p, 0.5);
    if (!p) return;
    // On the plane across the chord, the midpoint can converge onto another branch (T4 view 3:
    // one 2.19 behind, along the view ray). On this branch it sits within the sagitta, far
    // below half the chord: refuse anything further, and leave the edge unsplit.
    const L3 = Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1], b.p[2] - a.p[2]);
    const off = Math.hypot(...[0, 1, 2].map((i) => p[i] - (a.p[i] + b.p[i]) / 2));
    if (off > 0.5 * L3) {
      ctx.stats?.trace?.push(
        `surface ${surface} σ ${sigma}: lens midpoint refused, ${off.toExponential(2)} from a chord of ${L3.toExponential(2)}`,
      );
      return;
    }
    const m = arcPoint(ctx, surface, sigma, p),
      dm = otherDepth(ctx, surface, m);
    split(a, ea, m, dm, depth + 1);
    outPts.push(m);
    outDep.push(dm);
    split(m, dm, b, eb, depth + 1);
  };
  for (let i = 0; i < n; i++) {
    outPts.push(pts[i]);
    outDep.push(dep[i]);
    const j = (i + 1) % n;
    split(pts[i], dep[i], pts[j], dep[j], 0);
  }
  return { pts: outPts, dep: outDep };
}

/**
 * Splits a loop into kept arcs (as coarse exact points, corners included). Returns null if a
 * refinement fails. Loops are reversed where needed so arcs run with the union on their left.
 */
/** How an open piece's end was cut: the bracketing loop points and the disc that hides it. */
export interface Cut {
  inside: V3;
  outside: V3;
  /** The other generator point whose disc reaches the corner (the partner arc's end). */
  cover?: { surface: number; p: V3 };
  /** The end is a swallowtail's crossing: `closeCorners`' second pass leaves it alone. */
  tail?: boolean;
}

export interface Piece {
  closed: boolean;
  pts: ArcPoint[];
  /** For an open piece, the cuts at its start and end. */
  cuts?: [Cut, Cut];
}

/**
 * Hands each hidden point's covers to its kept neighbours (`carry.ts`): a kept point that one of
 * them hides (f > KEEP_TOL, no snap) flips to hidden, and its results go on to the next point
 * along, until a point stays kept. Changes `dep` only where a point flips. Returns every queried
 * hidden point's starts, for `corner()`.
 */
function carryCovers(ctx: Ctx, surface: number, pts: ArcPoint[], dep: number[]) {
  const n = pts.length,
    handed = new Map<ArcPoint, Start[]>(),
    st = ctx.stats?.carry;
  if (ctx.noCarry) return { handed, flips: 0 };
  const hidden = dep.map((d) => d > KEEP_TOL),
    orig = hidden.slice();
  const startsAt = (pt: ArcPoint) => {
    let x = handed.get(pt);
    if (!x)
      handed.set(pt, (x = startsFrom(ctx.union.depth(pt.q, { surface, p: pt.p }).maxima, surface, pt.p)));
    return x;
  };
  const flipped: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!orig[i]) continue;
    for (const dir of [1, -1]) {
      let k = (i + dir + n) % n;
      if (hidden[k]) continue;
      let S = startsAt(pts[i]);
      for (let steps = 0; steps < n && !hidden[k] && S.length; steps++) {
        const pt = pts[k];
        const r = ctx.union.fromStarts(pt.q, { surface, p: pt.p }, S).filter((x) => !x.snapped);
        const f = r.reduce((a, x) => Math.max(a, x.f), -Infinity);
        if (!(f > KEEP_TOL)) break;
        dep[k] = f;
        hidden[k] = true;
        flipped.push(k);
        const top = r.find((x) => x.f === f)!;
        st?.flipped.push({ surface, q: pt.q, p: pt.p, cover: { surface: top.surface, p: top.p }, f });
        S = r.filter((x) => x.f > CARRY_JOIN).map((x) => ({ surface: x.surface, p: x.p }));
        handed.set(pt, S);
        k = (k + dir + n) % n;
      }
    }
  }
  if (st) {
    st.flips += flipped.length;
    for (const k of flipped)
      for (const j of [(k + 1) % n, (k - 1 + n) % n])
        if (hidden[j] && Math.abs(dep[k]) + Math.abs(dep[j]) <= 1.5 * chordArc(pts[k], pts[j]))
          st.lensEdges++;
  }
  return { handed, flips: flipped.length };
}

export function keptPieces(ctx: Ctx, loop: GeneratorLoop): Piece[] | null {
  const { surface, sigma } = loop;
  let pts = loop.p.map((p) => arcPoint(ctx, surface, sigma, p));
  // drop near-duplicate neighbours (crossings close to a shared vertex refine to one point)
  pts = pts.filter((pt, i) => {
    const nx = pts[(i + 1) % pts.length];
    return i === pts.length - 1 || Math.hypot(nx.p[0] - pt.p[0], nx.p[1] - pt.p[1], nx.p[2] - pt.p[2]) > 1e-7;
  });
  let n = pts.length;
  if (n < 3) return [];
  let dep = pts.map((pt) => otherDepth(ctx, surface, pt));
  ({ pts, dep } = refineLenses(ctx, surface, sigma, pts, dep));
  n = pts.length;
  const kept0 = dep.map((d) => d <= KEEP_TOL);
  const { handed, flips } = carryCovers(ctx, surface, pts, dep);
  const kept = dep.map((d) => d <= KEEP_TOL);
  // Orient so the kept outline travels along τ = m rotated +90°: the sum of (b − a)·τ over the
  // segments with a kept end (every segment if none). Weighted, and with one kept end enough, a
  // vertex crossing KEEP_TOL moves the sum by one segment's share (T4 view 10 flipped on a
  // count over kept–kept segments, where its only pair lost a vertex at 1e-7).
  const travel = (all: boolean, kept: boolean[]) => {
    let dir = 0;
    for (let i = 0; i < n; i++) {
      if (!all && !kept[i] && !kept[(i + 1) % n]) continue;
      const a = pts[i],
        b = pts[(i + 1) % n];
      const t = [-Math.sin(a.theta), Math.cos(a.theta)];
      dir += (b.q[0] - a.q[0]) * t[0] + (b.q[1] - a.q[1]) * t[1];
    }
    return dir;
  };
  const dir = travel(false, kept) || travel(true, kept);
  if (flips && ctx.stats?.carry && dir < 0 !== (travel(false, kept0) || travel(true, kept0)) < 0)
    ctx.stats.carry.orientFlips++;
  if (dir < 0) {
    pts.reverse();
    kept.reverse();
    dep.reverse();
  }
  // Swallowtails: the crossing points join the loop as kept points (each the corner at its end
  // of the tail). What is hidden between them is decided below, by the tail's size.
  /** For a crossing point: its tail's other crossing, and whether it starts (1) or ends (0) a run. */
  const ends = new Map<ArcPoint, { partner: ArcPoint; end: 0 | 1 }>();
  // only tails with a crossing on the kept outline: elsewhere the depth test decides
  const misses: Miss[] = [];
  const allTails = findTails(
    ctx,
    surface,
    sigma,
    pts,
    (i, lam) => {
      const p = between(ctx, surface, sigma, pts[i].p, pts[(i + 1) % n].p, lam);
      return p ? arcPoint(ctx, surface, sigma, p) : null;
    },
    misses,
    ctx.stats?.trace,
  );
  const onOutline = allTails.filter(
    (t) => otherDepth(ctx, surface, t.x1) <= KEEP_TOL || otherDepth(ctx, surface, t.x2) <= KEEP_TOL,
  );
  // Every corner of a union of discs is reentrant: from branch 1 into branch 2 it turns
  // negative. A crossing that would turn positive is used the other way round, so the stretch
  // between the crossings is visible, not a tail (T4 view 3, +2.77°). The depth test decides it.
  const tails = onOutline.filter((t) => {
    const turn = wrap(t.x2.theta - t.x1.theta);
    if (turn <= 0) return true;
    misses.push({ c: t.c, reason: `corner turns outward (${((turn * 180) / Math.PI).toFixed(3)}°)`, gap: 0 });
    return false;
  });
  if (ctx.stats) {
    ctx.stats.hidden += allTails.length - onOutline.length;
    ctx.stats.missed.push(...misses.map((m) => ({ ...m, surface, sigma })));
    ctx.stats.tails += tails.length;
    for (const t of tails) {
      const interior = { points: 0, kept: 0, minDepth: Infinity };
      for (let i = 0; i < n; i++) {
        const u = (((i - t.t1) % n) + n) % n;
        if (!(u > 0 && u < t.t2 - t.t1)) continue;
        interior.points++;
        if (kept[i]) interior.kept++;
        interior.minDepth = Math.min(interior.minDepth, dep[i]);
      }
      ctx.stats.found.push({
        surface,
        sigma,
        n,
        c: t.c,
        t: [t.t1, t.t2],
        angle: wrap(t.x2.theta - t.x1.theta),
        interior,
      });
    }
  }
  if (tails.length && flips && ctx.stats?.carry) ctx.stats.carry.tailLoops++;
  if (tails.length) {
    const at = (T: number) => ((T % n) + n) % n;
    const within = (T: number, [a, b]: readonly [number, number]) => at(T - a) > 0 && at(T - a) < b - a;
    // A short tail is hidden whole: `maxima` used to merge its cover into the point's own
    // maximum. Whether that is still needed after fix 3 is open (outline-failures.md).
    // In a long one only the run between the cusps is certain (v < 0: the own point is a saddle
    // of f). The depth test decides the rest, which can be visible (T3 view 14). There a point
    // must be at depth ≤ 0: KEEP_TOL would keep one just past a shallow crossing.
    const long = tails.map(
      ({ x1, x2 }) =>
        Math.hypot(x1.p[0] - x2.p[0], x1.p[1] - x2.p[1], x1.p[2] - x2.p[2]) >
        2 * ctx.union.tailScale(surface),
    );
    const hiddenByTail = (i: number) =>
      tails.some((t, k) => within(i, [t.t1, t.t2]) && (!long[k] || within(i, t.c) || dep[i] > 0));
    const near = (a: ArcPoint, b: ArcPoint) =>
      Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2]) < 1e-9;
    const all: { T: number; pt: ArcPoint; kept: boolean }[] = [];
    pts.forEach((pt, i) => {
      if (!tails.some((t) => near(pt, t.x1) || near(pt, t.x2)))
        all.push({ T: i, pt, kept: kept[i] && !hiddenByTail(i) });
    });
    for (const t of tails) {
      ends.set(t.x1, { partner: t.x2, end: 0 });
      ends.set(t.x2, { partner: t.x1, end: 1 });
      all.push({ T: at(t.t1), pt: t.x1, kept: otherDepth(ctx, surface, t.x1) <= KEEP_TOL });
      all.push({ T: at((t.c[0] + t.c[1]) / 2), pt: t.mid, kept: false });
      all.push({ T: at(t.t2), pt: t.x2, kept: otherDepth(ctx, surface, t.x2) <= KEEP_TOL });
    }
    all.sort((a, b) => a.T - b.T);
    pts = all.map((x) => x.pt);
    kept.length = 0;
    kept.push(...all.map((x) => x.kept));
  }
  const n2 = pts.length;
  if (kept.every((k) => k)) return [{ closed: true, pts }];
  if (!kept.some((k) => k)) return [];
  /**
   * The corner between a kept point and a hidden one: a swallowtail's crossing where the kept
   * point is one on the tail's side (end 1 starts a run, 0 ends one), else by bisection on the
   * other depth.
   */
  const trace = ctx.stats?.trace;
  const say = (s: string) => trace?.push(`corner: surface ${surface} σ ${sigma} (n ${n2}): ${s}`);
  const fq = (q: readonly number[]) => `(${q[0].toFixed(6)}, ${q[1].toFixed(6)})`;
  const corner = (
    inside: ArcPoint,
    outside: ArcPoint,
    end: 0 | 1,
    at = -1,
  ): { pt: ArcPoint; cut: Cut } | null => {
    const e = ends.get(inside);
    // loop positions and depths line up with `dep` only when no tail points were inserted
    const tag =
      `${end ? "start" : "end"} at ${at}` +
      (at >= 0 && !tails.length ? ` (inside depth ${dep[at].toExponential(3)})` : "");
    if (e && e.end === end) {
      say(`${tag}: a tail's crossing ${fq(inside.q)}`);
      return {
        pt: inside,
        cut: { inside: inside.p, outside: outside.p, cover: { surface, p: e.partner.p }, tail: true },
      };
    }
    let lo = 0,
      hi = 1,
      best: ArcPoint = inside,
      hiPt: ArcPoint = outside;
    let dLo = NaN,
      dHi = NaN,
      it = 0;
    // the covers found at the outside point and at hidden midpoints, carried to the kept ones
    const carry = new Carry(ctx, surface),
      cst = ctx.stats?.carry;
    if (!ctx.noCarry)
      carry.add(
        handed.get(outside) ??
          startsFrom(ctx.union.depth(outside.q, { surface, p: outside.p }).maxima, surface, outside.p),
      );
    let resets = 0,
      carried = 0;
    for (;;) {
      for (it = 0; it < 48 && hi - lo > 1e-14; it++) {
        const m = (lo + hi) / 2;
        const p = between(ctx, surface, sigma, inside.p, outside.p, m);
        if (!p) {
          say(
            `${tag}: between failed at iteration ${it}, m ${m}, bracket [${lo}, ${hi}], ${fq(inside.q)} → ${fq(outside.q)}`,
          );
          return null;
        }
        const pt = arcPoint(ctx, surface, sigma, p);
        const dm = ctx.union.depth(pt.q, { surface, p: pt.p }, KEEP_TOL);
        let d = dm.other;
        if (d > 0 && !ctx.union.lastEarly && !ctx.noCarry) carry.add(startsFrom(dm.maxima, surface, pt.p), d);
        else if (d <= 0 && carry.size) {
          const r = carry.run(pt);
          if (r.f > CARRY_HIDE) {
            d = r.f;
            carry.decided = r.id;
            carried++;
          }
        }
        if (d <= 0) {
          lo = m;
          best = pt;
          dLo = d;
        } else {
          hi = m;
          dHi = d;
          hiPt = pt;
        }
      }
      // a lo tested before the carry held its cover: retest it, and bisect [0, lo] if hidden
      if (!carry.size || resets >= 4) break;
      const r = carry.run(best);
      if (!(r.f > CARRY_HIDE)) break;
      if (best === inside) {
        if (cst) cst.insideHidden++;
        break;
      }
      resets++;
      hi = lo;
      hiPt = best;
      dHi = r.f;
      lo = 0;
      best = inside;
      dLo = NaN;
    }
    if (cst) ((cst.hidden += carried), (cst.resets += resets));
    ctx.stats?.bisections?.push({
      surface,
      sigma,
      end,
      at,
      inside,
      outside,
      best,
      hiPt,
      lo,
      hi,
      dLo,
      dHi,
      resets,
      carried,
    });
    const cut: Cut = { inside: inside.p, outside: outside.p };
    let f = -Infinity;
    const maxima = ctx.union.depth(best.q, { surface, p: best.p }).maxima;
    for (const m of maxima) {
      const own =
        m.surface === surface &&
        Math.hypot(m.p[0] - best.p[0], m.p[1] - best.p[1], m.p[2] - best.p[2]) < 1e-5;
      if (!own && m.f > f) {
        f = m.f;
        cut.cover = { surface: m.surface, p: m.p };
      }
    }
    // the carry's covers, unless on own's hill (within COVER_FAR) or a copy of production's
    let fromCarry = false;
    if (carry.size)
      for (const x of carry.run(best).results) {
        if (x.snapped || !(x.f > f)) continue;
        if (x.surface === surface && Math.hypot(...[0, 1, 2].map((i) => x.p[i] - best.p[i])) < COVER_FAR) {
          if (cst) cst.nearOwn++;
          continue;
        }
        const copy = maxima.some(
          (m) =>
            m.surface === x.surface && Math.hypot(m.p[0] - x.p[0], m.p[1] - x.p[1], m.p[2] - x.p[2]) < 1e-4,
        );
        if (copy) continue;
        f = x.f;
        cut.cover = { surface: x.surface, p: x.p };
        fromCarry = true;
      }
    if (fromCarry && cst) cst.covers++;
    if (trace) {
      const dist = (p: readonly number[]) => Math.hypot(p[0] - best.p[0], p[1] - best.p[1], p[2] - best.p[2]);
      const list = maxima
        .map(
          (m) =>
            `f ${m.f.toExponential(9)} at ${dist(m.p).toExponential(3)}${m.p === cut.cover?.p ? " (cover)" : ""}`,
        )
        .join("; ");
      say(
        `${tag}: ${fq(inside.q)} → ${fq(outside.q)}, ${it} halvings, lo ${lo === 0 ? "never moved" : lo.toExponential(6)}, ` +
          `depth at lo ${dLo.toExponential(3)}, at hi ${dHi.toExponential(3)}; end ${fq(best.q)}; maxima ${list}` +
          (cut.cover ? `; cover p ${cut.cover.p.map((x) => x.toFixed(6)).join(", ")}` : "; no cover"),
      );
    }
    return { pt: best, cut };
  };
  const out: Piece[] = [];
  const start = kept.findIndex((k, i) => k && !kept[(i - 1 + n2) % n2]);
  for (let k = 0; k < n2; k++) {
    const i = (start + k) % n2;
    if (!kept[i] || kept[(i - 1 + n2) % n2]) continue;
    const run: ArcPoint[] = [];
    const c0 = corner(pts[i], pts[(i - 1 + n2) % n2], 1, i);
    if (!c0) return null;
    if (c0.pt !== pts[i]) run.push(c0.pt);
    let j = i;
    while (kept[j]) {
      run.push(pts[j]);
      j = (j + 1) % n2;
    }
    const c1 = corner(pts[(j - 1 + n2) % n2], pts[j], 0, (j - 1 + n2) % n2);
    if (!c1) return null;
    if (c1.pt !== run[run.length - 1]) run.push(c1.pt);
    // a crossing hidden by another surface right at the tail: nothing of the run is left
    if (run.length < 2) {
      say(`run ${i}..${(j - 1 + n2) % n2} dropped: ${run.length} point`);
      continue;
    }
    out.push({ closed: false, pts: run, cuts: [c0.cut, c1.cut] });
  }
  return out;
}
