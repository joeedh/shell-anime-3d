import type { V3 } from "../outline";
import { arcPoint, between, wrap } from "./arcs";
import type { Arc, ArcPoint, Corner, Ctx, Cut, Piece } from "./arcs";

/**
 * Corners of the general outline: arc ends re-cut onto their partner's cover (`closeCorners`,
 * `docs/plans/corner-closure.md`), then matched into corners (`matchCorners`).
 */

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
