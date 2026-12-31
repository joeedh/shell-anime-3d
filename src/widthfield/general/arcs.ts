import type { OrthoView, V3 } from "../outline";
import { generatorAt, outlinePoint, refineGenerator } from "./contour";
import type { GeneratorLoop } from "./contour";
import type { ImplicitShape } from "./implicit";
import { findTails } from "./swallowtail";
import type { Miss } from "./swallowtail";
import type { DiscUnion } from "./union";
import type { WidthJet } from "./width";

/**
 * Arcs of the general outline (`docs/plans/width-field-nonconvex.md`): the kept pieces of the
 * candidate curves, joined at corners, resampled and measured.
 *
 * - **Kept or hidden:** a candidate point is kept when no disc other than its own reaches it,
 *   `other ≤ tol` in `DiscUnion.depth`.
 * - **Corners:** where a loop turns from kept to hidden, the crossing is found by bisection
 *   along the generator (each trial point exact on it, held on a plane across the chord).
 * - **Resampling:** each arc is resampled at spacing about `ds` with exact points, then
 *   optionally at a spacing adapted to κ and κ' (`Spacing`). Arc length
 *   comes from chords corrected by the normal's turn, s = c·(Δθ/2)/sin(Δθ/2), exact on a
 *   circle.
 * - **Curvature:** the normal angle θ is exact at every point (from the generator's m), so
 *   κ = dθ/ds and κ' = d²θ/ds², by 5-point Fornberg weights on the actual s (one-sided at an
 *   open arc's ends). This needs one derivative fewer than differencing positions.
 * - **TV of an arc** is Σ |Δκ'| over its samples, cyclic on a closed arc.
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
}

const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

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
  let kept = dep.map((d) => d <= KEEP_TOL);
  n = pts.length;
  // Orient so the kept outline travels along τ = m rotated +90°: the sum of (b − a)·τ over the
  // segments with a kept end (every segment if none). Weighted, and with one kept end enough, a
  // vertex crossing KEEP_TOL moves the sum by one segment's share (T4 view 10 flipped on a
  // count over kept–kept segments, where its only pair lost a vertex at 1e-7).
  const travel = (all: boolean) => {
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
  const dir = travel(false) || travel(true);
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
    for (; it < 48 && hi - lo > 1e-14; it++) {
      const m = (lo + hi) / 2;
      const p = between(ctx, surface, sigma, inside.p, outside.p, m);
      if (!p) {
        say(
          `${tag}: between failed at iteration ${it}, m ${m}, bracket [${lo}, ${hi}], ${fq(inside.q)} → ${fq(outside.q)}`,
        );
        return null;
      }
      const pt = arcPoint(ctx, surface, sigma, p);
      const d = otherDepth(ctx, surface, pt);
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
    ctx.stats?.bisections?.push({ surface, sigma, end, at, inside, outside, best, hiPt, lo, hi, dLo, dHi });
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

/**
 * Re-cuts arc ends that miss their partner corner. Where a swallowtail is smaller than the
 * trimming tolerance resolves (hidden depth below KEEP_TOL), bisection can run an end past the
 * true corner, toward the cusp. The partner's cover is this arc's generator point at the true
 * corner, so the end is re-cut there: on the plane across the bracket through that point.
 */
export function closeCorners(
  ctx: Ctx,
  pieces: { surface: number; sigma: number; piece: Piece }[],
  tol = 1e-6,
) {
  const open = pieces.filter((x) => !x.piece.closed && x.piece.cuts);
  const dist = (a: ArcPoint, b: ArcPoint) => Math.hypot(a.q[0] - b.q[0], a.q[1] - b.q[1]);
  /** The end (0 start, 1 end) of x re-cut at generator point g, or null if g is not on its curve. */
  const trace = ctx.stats?.trace;
  /** Why the last `recut` returned null, for the trace. */
  let why = "";
  const recut = (x: (typeof open)[number], end: 0 | 1, g: V3) => {
    const { inside, outside } = x.piece.cuts![end];
    const l2 = (outside[0] - inside[0]) ** 2 + (outside[1] - inside[1]) ** 2 + (outside[2] - inside[2]) ** 2;
    const m =
      ((g[0] - inside[0]) * (outside[0] - inside[0]) +
        (g[1] - inside[1]) * (outside[1] - inside[1]) +
        (g[2] - inside[2]) * (outside[2] - inside[2])) /
      l2;
    if (!(m > 0 && m < 1)) {
      const e = m <= 0 ? inside : outside;
      const d = Math.hypot(g[0] - e[0], g[1] - e[1], g[2] - e[2]);
      const along = Math.abs(m <= 0 ? m : m - 1) * Math.sqrt(l2);
      why = `m ${m} outside (0, 1); cover ${d.toExponential(3)} from the ${m <= 0 ? "inside" : "outside"} end (${along.toExponential(3)} along the chord of ${Math.sqrt(l2).toExponential(3)})`;
      return null;
    }
    const p = between(ctx, x.surface, x.sigma, inside, outside, m);
    const off = p ? Math.hypot(p[0] - g[0], p[1] - g[1], p[2] - g[2]) : NaN;
    if (!p || off > 1e-6) {
      why = p ? `m ${m}: lands ${off.toExponential(3)} from the cover` : `m ${m}: between failed`;
      return null;
    }
    why = `m ${m}`;
    return arcPoint(ctx, x.surface, x.sigma, p);
  };
  const say = (a: (typeof open)[number], s: string) =>
    trace?.push(`closeCorners: surface ${a.surface} σ ${a.sigma}: ${s}`);
  const fq = (q: readonly number[]) => `(${q[0].toFixed(6)}, ${q[1].toFixed(6)})`;
  /** One re-cut attempt's outcome, for the trace. */
  const outcome = (cover: Cut["cover"], x: (typeof open)[number], r: ArcPoint | null, target: ArcPoint) => {
    if (!cover) return "no cover";
    if (cover.surface !== x.surface) return `cover on surface ${cover.surface}`;
    if (!r) return why;
    return `${why}, gap after ${dist(r, target).toExponential(3)}`;
  };
  let fixed = 0;
  for (const a of open) {
    const e = a.piece.pts[a.piece.pts.length - 1];
    let b = open[0],
      bd = Infinity;
    for (const c of open) {
      const d = dist(e, c.piece.pts[0]);
      if (d < bd) [bd, b] = [d, c];
    }
    say(
      a,
      `end ${fq(e.q)}, nearest start ${fq(b.piece.pts[0].q)} at ${bd.toExponential(3)}${b === a ? " (its own)" : ""}`,
    );
    if (bd <= tol) continue;
    const s0 = b.piece.pts[0];
    // the end ran past the corner: re-cut it at the start's cover; or the start did
    const ce = b.piece.cuts![0].cover,
      cs = a.piece.cuts![1].cover;
    const ne = ce && ce.surface === a.surface ? recut(a, 1, ce.p) : null;
    say(a, `re-cut the end at the start's cover: ${outcome(ce, a, ne, s0)}`);
    if (ne && dist(ne, s0) <= tol) {
      a.piece.pts[a.piece.pts.length - 1] = ne;
      fixed++;
      continue;
    }
    const ns = cs && cs.surface === b.surface ? recut(b, 0, cs.p) : null;
    say(a, `re-cut the start at the end's cover: ${outcome(cs, b, ns, e)}`);
    if (ns && dist(ns, e) <= tol) {
      b.piece.pts[0] = ns;
      fixed++;
    }
  }
  /** Projection of g on the chord a→b, as a fraction of it, and the chord's length. */
  const proj = (g: V3, a: V3, b: V3) => {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const l2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
    return {
      m: ((g[0] - a[0]) * d[0] + (g[1] - a[1]) * d[1] + (g[2] - a[2]) * d[2]) / l2,
      len: Math.sqrt(l2),
    };
  };
  /**
   * The second pass's re-cut of x's end (0 start, 1 end) at cover g. Past the edge the cover has
   * moved behind the bracket's kept loop point X (m ≤ 0 on the bracket), onto the run itself:
   * walk back from X a segment at a time, no further than the bracket's chord, and re-cut on the
   * segment that holds g's projection. The points passed are dropped. Returns true if it closed.
   */
  const walkBack = (x: (typeof open)[number], end: 0 | 1, g: V3, target: ArcPoint) => {
    const pts = x.piece.pts;
    const { inside, outside } = x.piece.cuts![end];
    const br = proj(g, inside, outside);
    if (!(br.m <= 0)) return `m ${br.m} on the bracket: not behind it`;
    let k = -1;
    if (end) {
      for (let i = pts.length - 1; i >= 0 && k < 0; i--) if (pts[i].p === inside) k = i;
    } else k = pts.findIndex((pt) => pt.p === inside);
    if (k < 0) return "the bracket's loop point is not in the run";
    let walked = 0;
    for (let i = k; ;) {
      const j = end ? i - 1 : i + 1;
      if (j < 0 || j >= pts.length) return `ran out of the run after ${walked.toExponential(3)}`;
      // the segment runs a→b along the arc; the end's corner is in (0, 1], the start's in [0, 1)
      const [a, b] = end ? [pts[j].p, pts[i].p] : [pts[i].p, pts[j].p];
      const { m, len } = proj(g, a, b);
      const inRange = end ? m > 0 && m <= 1 : m >= 0 && m < 1;
      if (len >= 1e-7 && inRange) {
        const p = between(ctx, x.surface, x.sigma, a, b, m);
        const off = p ? Math.hypot(p[0] - g[0], p[1] - g[1], p[2] - g[2]) : NaN;
        if (!p || !(off <= 1e-6))
          return p
            ? `segment ${j}: m′ ${m}, lands ${off.toExponential(3)} from the cover`
            : `segment ${j}: m′ ${m}, between failed`;
        const np = arcPoint(ctx, x.surface, x.sigma, p);
        const run = end ? [...pts.slice(0, j + 1), np] : [np, ...pts.slice(j)];
        const gap = dist(np, target);
        const tag = `segment ${j} (${len.toExponential(3)} long, ${walked.toExponential(3)} behind X): m′ ${m}, gap after ${gap.toExponential(3)}`;
        if (run.length === 2 && dist(run[0], run[1]) < 1e-9)
          return `${tag}; refused, the run would have no length`;
        if (!(gap <= tol)) return tag;
        pts.splice(0, pts.length, ...run);
        return `${tag}; closed`;
      }
      walked += len;
      if (walked > br.len) return `walked ${walked.toExponential(3)}, past the bracket's chord`;
      i = j;
    }
  };
  // Second pass (docs/plans/corner-closure.md, "re-cut on the previous segment"): only ends the
  // strict pass left open, so a view that closes there is untouched. Same order: the end at the
  // start's cover, then the start at the end's cover.
  for (const a of open) {
    const e = a.piece.pts[a.piece.pts.length - 1];
    let b = open[0],
      bd = Infinity;
    for (const c of open) {
      const d = dist(e, c.piece.pts[0]);
      if (d < bd) [bd, b] = [d, c];
    }
    if (bd <= tol) continue;
    const s0 = b.piece.pts[0];
    const ce = b.piece.cuts![0].cover,
      cs = a.piece.cuts![1].cover;
    const re =
      !ce || ce.surface !== a.surface
        ? "no cover on this surface"
        : a.piece.cuts![1].tail
          ? "a tail's crossing"
          : walkBack(a, 1, ce.p, s0);
    say(a, `second pass, the end at the start's cover: ${re}`);
    if (re.endsWith("; closed")) {
      fixed++;
      continue;
    }
    const rs =
      !cs || cs.surface !== b.surface
        ? "no cover on this surface"
        : b.piece.cuts![0].tail
          ? "a tail's crossing"
          : walkBack(b, 0, cs.p, e);
    say(a, `second pass, the start at the end's cover: ${rs}`);
    if (rs.endsWith("; closed")) fixed++;
  }
  // a start matched by no end, or by two, passes `matchCorners` unseen; count them for the trace
  if (trace)
    for (const b of open) {
      const used = open.filter(
        (a) => dist(a.piece.pts[a.piece.pts.length - 1], b.piece.pts[0]) <= tol,
      ).length;
      if (used !== 1) say(b, `start ${fq(b.piece.pts[0].q)} matched by ${used} ends`);
    }
  return fixed;
}

/** Fornberg's weights for the derivatives 0..m at z from the nodes x. */
export function fornberg(z: number, x: number[], m: number) {
  const n = x.length;
  const c = Array.from({ length: n }, () => new Float64Array(m + 1));
  let c1 = 1,
    c4 = x[0] - z;
  c[0][0] = 1;
  for (let i = 1; i < n; i++) {
    const mn = Math.min(i, m);
    let c2 = 1;
    const c5 = c4;
    c4 = x[i] - z;
    for (let j = 0; j < i; j++) {
      const c3 = x[i] - x[j];
      c2 *= c3;
      if (j === i - 1) {
        for (let k = mn; k >= 1; k--) c[i][k] = (c1 * (k * c[i - 1][k - 1] - c5 * c[i - 1][k])) / c2;
        c[i][0] = (-c1 * c5 * c[i - 1][0]) / c2;
      }
      for (let k = mn; k >= 1; k--) c[j][k] = (c4 * c[j][k] - k * c[j][k - 1]) / c3;
      c[j][0] = (c4 * c[j][0]) / c3;
    }
    c1 = c2;
  }
  return c;
}

/** Spacing of the measured samples: at most `ds` px, and adaptive when `turn` > 0. */
export interface Spacing {
  ds: number;
  /**
   * Bound on the normal's turn per sample (radians): the spacing is also at most turn/|κ| and
   * turn/√|κ'|, graded so neighbouring spacings differ by at most 20% of the gap between them.
   * 0 gives uniform spacing.
   */
  turn: number;
  /** Adaptive passes, each placing points from the κ of the previous one. */
  passes: number;
}

export const SPACING_DEFAULTS: Spacing = { ds: 0.25, turn: 0, passes: 2 };

/** Exact points at arc lengths `targets` (strictly inside (0, L)) along the points `src`. */
function placeAt(ctx: Ctx, surface: number, sigma: number, src: ArcPoint[], cs: number[], targets: number[]) {
  const pts: ArcPoint[] = [src[0]];
  let seg = 0;
  for (const target of targets) {
    while (seg < src.length - 2 && cs[seg + 1] < target) seg++;
    const lam = (target - cs[seg]) / (cs[seg + 1] - cs[seg]);
    const p = between(ctx, surface, sigma, src[seg].p, src[seg + 1].p, lam);
    if (!p) return null;
    pts.push(arcPoint(ctx, surface, sigma, p));
  }
  return pts;
}

/**
 * Arc lengths for the adaptive points from the points measured so far: the local spacing h(s)
 * is min(ds, turn/|κ|, turn/√|κ'|), graded (|dh/ds| ≤ 0.2), and the points equidistribute
 * ∫ ds/h. The end of `s` is the arc's length (the closing point of a closed arc included).
 */
function adaptiveTargets(s: number[], kappa: number[], dk: number[], sp: Spacing) {
  const n = s.length,
    g = 0.2;
  const h = s.map((_, i) =>
    Math.min(
      sp.ds,
      sp.turn / Math.max(Math.abs(kappa[i]), 1e-12),
      sp.turn / Math.sqrt(Math.max(Math.abs(dk[i]), 1e-24)),
    ),
  );
  for (let r = 0; r < 2; r++) {
    for (let i = 1; i < n; i++) h[i] = Math.min(h[i], h[i - 1] + g * (s[i] - s[i - 1]));
    for (let i = n - 2; i >= 0; i--) h[i] = Math.min(h[i], h[i + 1] + g * (s[i + 1] - s[i]));
  }
  const phi = [0];
  for (let i = 1; i < n; i++) phi.push(phi[i - 1] + ((s[i] - s[i - 1]) * (1 / h[i] + 1 / h[i - 1])) / 2);
  const K = Math.max(4, Math.ceil(phi[n - 1]));
  const targets: number[] = [];
  let seg = 0;
  for (let k = 1; k < K; k++) {
    const want = (k * phi[n - 1]) / K;
    while (seg < n - 2 && phi[seg + 1] < want) seg++;
    targets.push(s[seg] + ((want - phi[seg]) / (phi[seg + 1] - phi[seg])) * (s[seg + 1] - s[seg]));
  }
  return targets;
}

/**
 * The arc resampled (at least 4 intervals), each point exact on the generator, with κ, κ' and
 * TV. First at spacing about ds; with `turn` > 0, then adaptively (`Spacing`), each pass placing
 * its points along the previous pass's. Null if a refinement fails.
 */
export function measureArc(
  ctx: Ctx,
  surface: number,
  sigma: number,
  piece: { closed: boolean; pts: ArcPoint[] },
  spacing: Partial<Spacing> = {},
): Arc | null {
  const sp = { ...SPACING_DEFAULTS, ...spacing };
  const { closed } = piece;
  /** The source points with the closing point appended on a closed arc, and their arc length. */
  const extend = (pts: ArcPoint[]) => {
    const src = closed ? [...pts, pts[0]] : pts;
    const cs = [0];
    for (let i = 1; i < src.length; i++) cs.push(cs[i - 1] + chordArc(src[i - 1], src[i]));
    return { src, cs };
  };
  const finish = (src: ArcPoint[], placed: ArcPoint[] | null) =>
    placed && !closed ? [...placed, src[src.length - 1]] : placed;
  let { src, cs } = extend(piece.pts);
  const L = cs[cs.length - 1];
  const K = Math.max(4, Math.ceil(L / sp.ds));
  let pts = finish(
    src,
    placeAt(
      ctx,
      surface,
      sigma,
      src,
      cs,
      Array.from({ length: K - 1 }, (_, k) => ((k + 1) * L) / K),
    ),
  );
  if (!pts) return null;
  for (let pass = 0; sp.turn > 0 && pass < sp.passes; pass++) {
    const m = arcCurvature(pts, closed);
    ({ src, cs } = extend(pts));
    const at = closed ? [...m.s, m.length] : m.s;
    const k1 = closed ? [...m.kappa, m.kappa[0]] : m.kappa;
    const k2 = closed ? [...m.dk, m.dk[0]] : m.dk;
    pts = finish(src, placeAt(ctx, surface, sigma, src, cs, adaptiveTargets(at, k1, k2, sp)));
    if (!pts) return null;
  }
  return { surface, sigma, closed, pts, ...arcCurvature(pts, closed) };
}

/** Arc length, κ, κ' and TV over an arc's points (any spacing), as `measureArc` measures them. */
export function arcCurvature(pts: ArcPoint[], closed: boolean) {
  const n = pts.length;
  // arc length and unwrapped θ over the dense points
  const s = [0],
    th = [pts[0].theta];
  for (let i = 1; i < n; i++) {
    s.push(s[i - 1] + chordArc(pts[i - 1], pts[i]));
    th.push(th[i - 1] + wrap(pts[i].theta - pts[i - 1].theta));
  }
  let length = s[n - 1];
  if (closed) length += chordArc(pts[n - 1], pts[0]);
  const turn = closed ? th[n - 1] + wrap(pts[0].theta - pts[n - 1].theta) - th[0] : 0;
  const kappa: number[] = [],
    dk: number[] = [];
  for (let i = 0; i < n; i++) {
    const xs: number[] = [],
      ys: number[] = [];
    if (closed) {
      for (let o = -2; o <= 2; o++) {
        const j = i + o,
          w = Math.floor(j / n),
          jj = j - w * n;
        xs.push(s[jj] + w * length);
        ys.push(th[jj] + w * turn);
      }
    } else {
      const j0 = Math.min(Math.max(i - 2, 0), Math.max(0, n - 5));
      for (let j = j0; j < Math.min(n, j0 + 5); j++) {
        xs.push(s[j]);
        ys.push(th[j]);
      }
    }
    const c = fornberg(s[i], xs, 2);
    let k1 = 0,
      k2 = 0;
    for (let j = 0; j < xs.length; j++) {
      k1 += c[j][1] * ys[j];
      k2 += c[j][2] * ys[j];
    }
    kappa.push(k1);
    dk.push(k2);
  }
  let tv = 0;
  for (let i = 0; i + 1 < n; i++) tv += Math.abs(dk[i + 1] - dk[i]);
  if (closed) tv += Math.abs(dk[0] - dk[n - 1]);
  return { s, kappa, dk, tv, length };
}

/** Corners: each open arc's end matched to the start of another within 1e-6 px. */
export function matchCorners(arcs: Arc[]): { corners: Corner[]; unmatched: number } {
  const corners: Corner[] = [];
  let unmatched = 0;
  for (const a of arcs) {
    if (a.closed) continue;
    const e = a.pts[a.pts.length - 1];
    let best: Arc | undefined,
      bd = Infinity;
    for (const b of arcs) {
      if (b.closed) continue;
      const d = Math.hypot(b.pts[0].q[0] - e.q[0], b.pts[0].q[1] - e.q[1]);
      if (d < bd) {
        bd = d;
        best = b;
      }
    }
    if (!best || bd > 1e-6) {
      unmatched++;
      continue;
    }
    corners.push({ q: e.q, angle: wrap(best.pts[0].theta - e.theta) });
  }
  return { corners, unmatched };
}
