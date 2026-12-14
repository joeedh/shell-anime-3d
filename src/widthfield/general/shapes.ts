import type { V3 } from "../outline";
import { ellipsoid, IDENTITY, rotatedFrame, smoothUnion, sphere, torus } from "./implicit";
import type { ImplicitShape } from "./implicit";

/**
 * The non-convex rung's test scenes (`docs/plans/width-field-nonconvex.md`, revised after the
 * pressure test). A scene is a list of closed surfaces whose disc unions are merged into one
 * outline. Sizes are in px, about 200 across like the earlier rungs.
 */

export interface Scene {
  name: string;
  surfaces: ImplicitShape[];
  /** Half the side of a square that frames the scene in every view (px). */
  extent: number;
  /** For a scene that is one smooth union: its parts, before blending. */
  parts?: ImplicitShape[];
}

/** The blend's fillet radius 1/k (px): the concave junction radius √2/k exceeds a 6 px width. */
export const BLEND_RADIUS = 8;

/** T1: R = 70, r = 30. From the top the outline is two circles; from the side it has concave parts. */
export function torusScene(): Scene {
  return { name: "T1 torus", surfaces: [torus(70, 30)], extent: 110 };
}

/** T2: two spheres of radius 60, centres 80 apart, as two separate surfaces (no crease). */
export function twoSpheresScene(): Scene {
  return { name: "T2 two spheres", surfaces: [sphere(60, [-40, 0, 0]), sphere(60, [40, 0, 0])], extent: 110 };
}

/**
 * T3: two prolate fingers (semi-axes 60 × 14 × 14, along x) blended into a palm ellipsoid. The
 * fingers' centres are `spacing` apart in y; the palm is flat in z. Centred on the box. At 68 the
 * screen gap is open (clearance above 6 px) in 56% of 32 solve views and 58% of 24 held-out ones.
 */
export function fingersScene(spacing = 68): Scene {
  const c0 = 47.5;
  const palm = ellipsoid([45, 50, 16], { ...IDENTITY, c: [-c0, 0, 0] });
  const f1 = ellipsoid([60, 14, 14], { ...IDENTITY, c: [80 - c0, spacing / 2, 0] });
  const f2 = ellipsoid([60, 14, 14], { ...IDENTITY, c: [80 - c0, -spacing / 2, 0] });
  return {
    name: "T3 fingers",
    surfaces: [smoothUnion([palm, f1, f2], 1 / BLEND_RADIUS)],
    extent: 110,
    parts: [palm, f1, f2],
  };
}

/**
 * T4: an ear (semi-axes 30 outward × 12 thick × 45 tall) blended onto a head sphere of radius 70.
 * The ear leans back by 35° about the vertical, so the crotch on one side is acute (55°) and the
 * ear's back faces the head across a concave gap.
 */
export function earScene(): Scene {
  const lean = (-35 * Math.PI) / 180;
  const u: V3 = [Math.cos(lean), Math.sin(lean), 0];
  const shift = -17;
  const root: V3 = [55 + shift, 0, 0];
  const c: V3 = [root[0] + 30 * u[0], root[1] + 30 * u[1], 0];
  const head = sphere(70, [shift, 0, 0]);
  const ear = ellipsoid([30, 12, 45], rotatedFrame(c, 2, lean));
  return {
    name: "T4 ear",
    surfaces: [smoothUnion([head, ear], 1 / BLEND_RADIUS)],
    extent: 110,
    parts: [head, ear],
  };
}

export const testScenes = () => [torusScene(), twoSpheresScene(), fingersScene(), earScene()];
