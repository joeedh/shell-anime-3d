import { arcPoint, between, chordArc, wrap } from "./arcs";
import type { Arc, ArcPoint, Ctx } from "./arcs";

/**
 * Resampling and measuring the general outline's arcs (`docs/plans/width-field-nonconvex.md`).
 *
 * - **Resampling:** each arc is resampled at spacing about `ds` with exact points, then
 *   optionally at a spacing adapted to κ and κ' (`Spacing`). Arc length
 *   comes from chords corrected by the normal's turn, s = c·(Δθ/2)/sin(Δθ/2), exact on a
 *   circle.
 * - **Curvature:** the normal angle θ is exact at every point (from the generator's m), so
 *   κ = dθ/ds and κ' = d²θ/ds², by 5-point Fornberg weights on the actual s (one-sided at an
 *   open arc's ends). This needs one derivative fewer than differencing positions.
 * - **TV of an arc** is Σ |Δκ'| over its samples, cyclic on a closed arc.
 */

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
