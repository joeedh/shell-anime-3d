import type { Periodic } from "./fourier";
import { gridMax1, gridMax2, newtonMax1, newtonMax2 } from "./maximize";

/**
 * The outline of a shell line by brute force: the union of discs of radius w(p) (pixels)
 * centred on the orthographic projection of every surface point p, front and back.
 *
 * The union's support function is H(n) = max_p (P(p)·n + w(p)), with P the projection. Where
 * the outline is convex it is the boundary of the union's convex hull, so H describes it
 * exactly: the outline point with normal n(φ) is H·n + H'·n⊥, and the radius of curvature is
 * ρ_q = H + H''. The maximizer p*(φ) is the generating point. No envelope formula is used.
 *
 * Where the outline has a concave part the hull bridges it, the maximizer jumps, and the
 * bridged outline points are strictly inside some disc. `unionInsideDepth` tests that.
 */

export type V3 = readonly [number, number, number];
export type V2 = readonly [number, number];
/** Line width in pixels at a surface point; positions are in pixels too. */
export type WidthField = (p: V3) => number;
/** Radius of a star-shaped surface along a unit direction. */
export type RadialShape = (dir: V3) => number;

/** Orthographic view: screen axes e1, e2 and the depth axis d (toward the viewer). */
export interface OrthoView {
  e1: V3;
  e2: V3;
  d: V3;
}

export function orthoView(d: V3): OrthoView {
  const n = normalize(d);
  const a: V3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const e1 = normalize(sub(a, scale(n, dot(a, n))));
  return { e1, e2: cross(n, e1), d: n };
}

/** The surface point in direction cosβ(cosψ e1 + sinψ e2) + sinβ d: ψ is the screen angle,
 * β the elevation toward the viewer. */
export function surfacePoint(shape: RadialShape, view: OrthoView, psi: number, beta: number): V3 {
  const cb = Math.cos(beta),
    sb = Math.sin(beta);
  const c = cb * Math.cos(psi),
    s = cb * Math.sin(psi);
  const dir: V3 = [
    c * view.e1[0] + s * view.e2[0] + sb * view.d[0],
    c * view.e1[1] + s * view.e2[1] + sb * view.d[1],
    c * view.e1[2] + s * view.e2[2] + sb * view.d[2],
  ];
  return scale(dir, shape(dir));
}

export function project(view: OrthoView, p: V3): V2 {
  return [dot(p, view.e1), dot(p, view.e2)];
}

export interface SearchOptions {
  /** Half-width of the screen-angle search around φ (radians). */
  span: number;
  /** Elevation search range ±betaMax (radians). */
  betaMax: number;
  gridPsi: number;
  gridBeta: number;
}

export const SEARCH_DEFAULTS: SearchOptions = { span: 0.5, betaMax: 1.3, gridPsi: 21, gridBeta: 53 };

export interface SupportPoint {
  phi: number;
  H: number;
  /** The generating point p* and its parameters. */
  psi: number;
  beta: number;
  p: V3;
  /** p*·d: how far toward the viewer the generating point is (0 on the contour). */
  depth: number;
  w: number;
}

export function unionSupport(
  shape: RadialShape,
  field: WidthField,
  view: OrthoView,
  phi: number,
  opt: SearchOptions = SEARCH_DEFAULTS,
): SupportPoint {
  const n = add(scale(view.e1, Math.cos(phi)), scale(view.e2, Math.sin(phi)));
  const g = (x: number, beta: number) => {
    const p = surfacePoint(shape, view, phi + x, beta);
    return dot(p, n) + field(p);
  };
  const start = gridMax2(g, -opt.span, opt.span, opt.gridPsi, -opt.betaMax, opt.betaMax, opt.gridBeta);
  const m = newtonMax2(g, start.x, start.y);
  const p = surfacePoint(shape, view, phi + m.x, m.y);
  return { phi, H: m.f, psi: phi + m.x, beta: m.y, p, depth: dot(p, view.d), w: field(p) };
}

/** Support points at φ_j = 2πj/N. */
export function unionSupportCurve(
  shape: RadialShape,
  field: WidthField,
  view: OrthoView,
  N: number,
  opt: SearchOptions = SEARCH_DEFAULTS,
): SupportPoint[] {
  const out: SupportPoint[] = [];
  for (let j = 0; j < N; j++) out.push(unionSupport(shape, field, view, (2 * Math.PI * j) / N, opt));
  return out;
}

/**
 * The support curve recomputed after a small change of the field: Newton started from the
 * previous generating points, with no grid search. It cannot see the maximizer jump to
 * another branch; the solve runs a full grid check every few steps for that.
 */
export function unionSupportCurveWarm(
  shape: RadialShape,
  field: WidthField,
  view: OrthoView,
  prev: readonly SupportPoint[],
): SupportPoint[] {
  return prev.map((sp) => {
    const n = add(scale(view.e1, Math.cos(sp.phi)), scale(view.e2, Math.sin(sp.phi)));
    const g = (x: number, beta: number) => {
      const p = surfacePoint(shape, view, sp.phi + x, beta);
      return dot(p, n) + field(p);
    };
    const m = newtonMax2(g, sp.psi - sp.phi, sp.beta);
    const p = surfacePoint(shape, view, sp.phi + m.x, m.y);
    return { phi: sp.phi, H: m.f, psi: sp.phi + m.x, beta: m.y, p, depth: dot(p, view.d), w: field(p) };
  });
}

/**
 * max_p (w(p) − |P(p) − q|): positive if q is strictly inside some disc, about 0 on the union
 * boundary. q should be near the outline; the search is around q's screen angle.
 */
export function unionInsideDepth(
  shape: RadialShape,
  field: WidthField,
  view: OrthoView,
  q: V2,
  opt: SearchOptions = SEARCH_DEFAULTS,
): number {
  const phi = Math.atan2(q[1], q[0]);
  const g = (x: number, beta: number) => {
    const p = surfacePoint(shape, view, phi + x, beta);
    const c = project(view, p);
    return field(p) - Math.hypot(c[0] - q[0], c[1] - q[1]);
  };
  const start = gridMax2(g, -opt.span, opt.span, opt.gridPsi, -opt.betaMax, opt.betaMax, opt.gridBeta);
  return newtonMax2(g, start.x, start.y).f;
}

/**
 * Support function of a 1-parameter family of discs, centre c(t) and radius r(t), in
 * direction φ: max_t (c(t)·n + r(t)), searched over t0 ± span.
 */
export function discFamilySupport(
  center: (t: number) => V2,
  radius: (t: number) => number,
  phi: number,
  t0: number,
  span: number,
  grid = 41,
) {
  const n0 = Math.cos(phi),
    n1 = Math.sin(phi);
  const g = (t: number) => {
    const c = center(t);
    return c[0] * n0 + c[1] * n1 + radius(t);
  };
  const start = gridMax1(g, t0 - span, t0 + span, grid);
  const m = newtonMax1(g, start.x);
  return { H: m.f, t: m.x };
}

/**
 * Curvature from a support function in the normal angle φ: ρ_q = H + H'', κ_q = 1/ρ_q, and
 * since ds/dφ = ρ_q, dκ_q/ds = −(H' + H''')/ρ_q³.
 */
export function supportCurvature(H: Periodic, phi: number) {
  const rho = H.eval(phi) + H.eval(phi, 2);
  return { rho, kappa: 1 / rho, dkappa: -(H.eval(phi, 1) + H.eval(phi, 3)) / rho ** 3 };
}

/** The outline point with normal angle φ: H·n + H'·n⊥. */
export function supportPoint(H: Periodic, phi: number): V2 {
  const h = H.eval(phi),
    dh = H.eval(phi, 1);
  const c = Math.cos(phi),
    s = Math.sin(phi);
  return [h * c - dh * s, h * s + dh * c];
}

function dot(a: V3, b: V3) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function add(a: V3, b: V3): V3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}
function sub(a: V3, b: V3): V3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function scale(a: V3, s: number): V3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}
function cross(a: V3, b: V3): V3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function normalize(a: V3): V3 {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}
