import { multiMax1 } from "./maximize";
import { project, surfacePoint } from "./outline";
import type { OrthoView, RadialShape, V2, WidthField } from "./outline";

/**
 * The outline as a polar curve r = E(φ), for a union of discs that is star-shaped about the
 * screen origin. Unlike the support function, this represents concave corners: E(φ) is the
 * farthest point along the ray at angle φ that some disc covers,
 *
 *   E(φ) = max_p ( c·u + √(w² − (c·u⊥)²) ),   c = P(p), over discs with |c·u⊥| < w.
 *
 * The maximum is nested: over the elevation β for each screen angle ψ, then over ψ. Both are
 * multi-peak golden-section searches, so a piecewise-smooth field (a bilinear texture) is
 * handled and ties between two branches pick the true maximum.
 */

export interface RadialOptions {
  /** Half-width of the screen-angle search around φ: at least asin(max w / radius). */
  span: number;
  betaMax: number;
  gridPsi: number;
  gridBeta: number;
}

/** span 0.25 covers widths up to about 24% of the radius. */
export const RADIAL_DEFAULTS: RadialOptions = { span: 0.25, betaMax: 0.8, gridPsi: 41, gridBeta: 25 };

export function unionRadialExtent(
  shape: RadialShape,
  field: WidthField,
  view: OrthoView,
  phi: number,
  opt: RadialOptions = RADIAL_DEFAULTS,
) {
  const ux = Math.cos(phi),
    uy = Math.sin(phi);
  const reach = (psi: number, beta: number) => {
    const p = surfacePoint(shape, view, psi, beta);
    const c = project(view, p);
    const w = field(p);
    const b = -c[0] * uy + c[1] * ux;
    if (!(w > Math.abs(b))) return -Infinity;
    return c[0] * ux + c[1] * uy + Math.sqrt(w * w - b * b);
  };
  const fibre = (psi: number) =>
    multiMax1((beta) => reach(psi, beta), -opt.betaMax, opt.betaMax, opt.gridBeta).f;
  const m = multiMax1(fibre, phi - opt.span, phi + opt.span, opt.gridPsi);
  return m.f;
}

/** Outline points at φ_j = 2πj/N. */
export function unionRadialCurve(
  shape: RadialShape,
  field: WidthField,
  view: OrthoView,
  N: number,
  opt: RadialOptions = RADIAL_DEFAULTS,
): V2[] {
  const out: V2[] = [];
  for (let j = 0; j < N; j++) {
    const phi = (2 * Math.PI * j) / N;
    const r = unionRadialExtent(shape, field, view, phi, opt);
    out.push([r * Math.cos(phi), r * Math.sin(phi)]);
  }
  return out;
}
