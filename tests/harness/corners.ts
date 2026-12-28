import type { ImplicitShape } from "../../src/widthfield/general/implicit";
import type { ViewOutline } from "../../src/widthfield/general/model";
import type { V3 } from "../../src/widthfield/outline";

/**
 * Corners of a traced outline, classified by the parts their two sides come from
 * (`docs/plans/corner-anatomy.md`): finger to finger ("ff"), palm to finger ("pf") or both on
 * one part ("same"). Written for T3's fingers scene, whose parts are palm, f1, f2.
 */

export const PART_NAMES = ["palm", "f1", "f2"];
/** A part assignment is flagged when the two smallest part F differ by less than this (px). */
export const PART_MARGIN = 3;
/** Gap contacts (third pressure test): ff, turning below −155°, at x < 70. */
export const GAP_ANGLE = -155;
export const GAP_X = 70;

export interface ClassedCorner {
  q: [number, number];
  /** Turning angle (degrees), from the arc ending here to the one starting here. */
  angle: number;
  pa: V3;
  pb: V3;
  partA: number;
  partB: number;
  cls: "ff" | "pf" | "same";
  /** An ff corner sharper than GAP_ANGLE with its contact below GAP_X: a finger-gap contact, not a tip crossing. */
  gap: boolean;
  /** The mean x of the two generators: where along the fingers the contact sits. */
  x: number;
  /** The smaller of the two sides' part margins (px). */
  margin: number;
}

/** The part with the smallest F at p, and the gap to the next smallest. */
export function nearestPart(parts: ImplicitShape[], p: V3) {
  const f = parts.map((P) => P.F(p));
  const order = f.map((_, i) => i).sort((a, b) => f[a] - f[b]);
  return { part: order[0], margin: f[order[1]] - f[order[0]] };
}

/**
 * Pairs each corner with the arc ending at it and the arc starting at it (end and start within
 * 1e-6 px, as `matchCorners` does), and classifies its two generators by part.
 */
export function classifyCorners(o: ViewOutline, parts: ImplicitShape[]): ClassedCorner[] {
  const open = o.arcs.filter((a) => !a.closed);
  const out: ClassedCorner[] = [];
  for (const a of open) {
    const e = a.pts[a.pts.length - 1];
    let best = open[0],
      bd = Infinity;
    for (const b of open) {
      const d = Math.hypot(b.pts[0].q[0] - e.q[0], b.pts[0].q[1] - e.q[1]);
      if (d < bd) [bd, best] = [d, b];
    }
    if (bd > 1e-6) continue;
    const s = best.pts[0];
    const A = nearestPart(parts, e.p),
      B = nearestPart(parts, s.p);
    const fa = A.part > 0,
      fb = B.part > 0;
    const cls = A.part === B.part ? "same" : fa && fb ? "ff" : "pf";
    const angle = (Math.atan2(Math.sin(s.theta - e.theta), Math.cos(s.theta - e.theta)) * 180) / Math.PI;
    const x = (e.p[0] + s.p[0]) / 2;
    out.push({
      q: e.q,
      angle,
      pa: e.p,
      pb: s.p,
      partA: A.part,
      partB: B.part,
      cls,
      gap: cls === "ff" && angle < GAP_ANGLE && x < GAP_X,
      x,
      margin: Math.min(A.margin, B.margin),
    });
  }
  return out;
}

/** x bands along the fingers (`corner-anatomy.md`, C), fixed before any result. */
export const BANDS: [number, number][] = [
  [0, 15],
  [15, 30],
  [30, 45],
  [45, 60],
  [60, 80],
];

/**
 * Whether the two fingers overlap in projection along d (third pressure test): the view looks
 * across the finger gap rather than into it. |d_z| / √(d_y² + d_z²) below 0.80, |d_x| below 0.9.
 */
export const gapProne = (d: V3) => Math.abs(d[2]) / Math.hypot(d[1], d[2]) < 0.8 && Math.abs(d[0]) < 0.9;

/**
 * Area-weighted mean width − paint per x band, on the fingers' inner sides (|y| < `axis`, between
 * the finger axes) and outer sides. Samples whose part margin is under PART_MARGIN are left out.
 */
export function bandWidths(
  parts: ImplicitShape[],
  samples: { n: number; p: Float64Array; w: Float64Array },
  width: (p: V3) => number,
  paint: number,
  axis = 34,
) {
  const acc = { inner: BANDS.map(() => [0, 0]), outer: BANDS.map(() => [0, 0]) };
  for (let k = 0; k < samples.n; k++) {
    const p: V3 = [samples.p[3 * k], samples.p[3 * k + 1], samples.p[3 * k + 2]];
    const { part, margin } = nearestPart(parts, p);
    if (part === 0 || margin < PART_MARGIN) continue;
    const b = BANDS.findIndex(([lo, hi]) => p[0] >= lo && p[0] < hi);
    if (b < 0) continue;
    const side = Math.abs(p[1]) < axis ? acc.inner : acc.outer;
    side[b][0] += samples.w[k] * (width(p) - paint);
    side[b][1] += samples.w[k];
  }
  const m = (s: number[][]) => s.map(([x, w]) => (w > 0 ? x / w : NaN));
  const inner = m(acc.inner);
  const fin = inner.filter(Number.isFinite);
  return { inner, outer: m(acc.outer), innerRange: Math.max(...fin) - Math.min(...fin) };
}
