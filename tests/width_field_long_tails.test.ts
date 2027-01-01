import { readFileSync } from "fs";
import { resolve } from "path";
import { describe, expect, it } from "vitest";
import { arcPoint, keptPieces } from "../src/widthfield/general/arcs";
import { closeCorners, matchCorners } from "../src/widthfield/general/corners";
import { measureArc } from "../src/widthfield/general/resample";
import type { Ctx, Piece } from "../src/widthfield/general/arcs";
import { refineGenerator } from "../src/widthfield/general/contour";
import { sphere } from "../src/widthfield/general/implicit";
import { surfaceMesh } from "../src/widthfield/general/mesh";
import { GeneralOutline } from "../src/widthfield/general/model";
import { fingersScene } from "../src/widthfield/general/shapes";
import { basisWidth, constantWidth } from "../src/widthfield/general/width";
import { AmbientBasis } from "../src/widthfield/ambient";
import { orthoView } from "../src/widthfield/outline";
import type { V3 } from "../src/widthfield/outline";
import { hemisphereViews, rotatedViews } from "../src/widthfield/views";
import { sceneSetup } from "./harness/general_setup";

/**
 * How much of a swallowtail is hidden outright (`docs/plans/outline-short-pieces.md`, addendum 3):
 * all of a short one, only the cusp run of a long one.
 */

const sc = fingersScene();
const meshes = sc.surfaces.map((s) => surfaceMesh(s).mesh);
const views = rotatedViews(24, 7).map((d) => orthoView(d));
const W0 = 7.993081732065;
const deg = (a: number) => (a * 180) / Math.PI;
const dist = (a: readonly number[], b: readonly number[]) => Math.hypot(...a.map((x, i) => x - b[i]));

describe("swallowtails, short and long", () => {
  it("a short tail stays hidden whole, where the depth test loses its cover", { timeout: 300000 }, () => {
    for (const d of [0.03, 0.1, 0.2]) {
      const o = new GeneralOutline(sc.surfaces, meshes, constantWidth(W0 + d)).view(views[1]);
      expect(o.valid, `w₀ + ${d}: ${o.reason}`).toBe(true);
      expect(o.outwardCorners).toBe(0);
    }
  });

  it("a sphere just outside a young tail's crossing does not expose it", { timeout: 300000 }, () => {
    const view = views[1],
      w = W0 + 0.1,
      R = 6;
    const alone = new GeneralOutline(sc.surfaces, meshes, constantWidth(w)).view(view);
    // the young tail's corner, and the outward direction between its two normals
    const c = alone.corners.find((k) => Math.abs(deg(k.angle) + 14.66) < 0.05)!;
    expect(c).toBeDefined();
    const end = alone.arcs.map((a) => a.pts[a.pts.length - 1]).find((p) => dist(p.q, c.q) < 1e-6)!;
    for (const gap of [0.5, 0.002]) {
      const r = R + w + gap;
      const P = [c.q[0] + r * Math.cos(end.theta), c.q[1] + r * Math.sin(end.theta)];
      const at = [0, 1, 2].map(
        (i) => P[0] * view.e1[i] + P[1] * view.e2[i] + 60 * view.d[i],
      ) as unknown as V3;
      const s = sphere(R, at);
      const o = new GeneralOutline(
        [...sc.surfaces, s],
        [...meshes, surfaceMesh(s).mesh],
        constantWidth(w),
      ).view(view);
      expect(o.valid, `gap ${gap}: ${o.reason}`).toBe(true);
      expect(o.corners.some((k) => Math.abs(deg(k.angle) + 14.66) < 0.05)).toBe(true);
    }
  });

  it("a loop point just inside a long tail's shallow crossing is not kept", { timeout: 300000 }, () => {
    const view = views[20],
      gen = new GeneralOutline(sc.surfaces, meshes, constantWidth(60));
    const o = gen.view(view);
    expect(o.valid).toBe(true);
    expect(o.corners.length).toBe(1);
    expect(deg(o.corners[0].angle)).toBeCloseTo(-4.339, 2);
    const ctx: Ctx = { surfaces: sc.surfaces, width: gen.width, view, union: gen.union };
    // past the arc's end (the crossing), along the generator
    const arc = o.arcs[0],
      x1 = arc.pts[arc.pts.length - 1],
      prev = arc.pts[arc.pts.length - 2];
    const L = dist(x1.p, prev.p),
      u = x1.p.map((x, i) => (x - prev.p[i]) / L) as unknown as V3,
      rate = dist(x1.q, prev.q) / L;
    for (const dq of [3e-7, 1.1e-6, 1.2e-6, 2e-6]) {
      const x: number[] = x1.p.map((v, i) => v + (u[i] * dq) / rate);
      expect(
        refineGenerator(sc.surfaces[0], gen.width, view, arc.sigma, x, { n: u, p0: [...x] as unknown as V3 }),
      ).toBeTruthy();
      const ip = arcPoint(ctx, 0, arc.sigma, x as unknown as V3);
      // the loop segment that holds the crossing: the least detour through x
      let best = { loop: -1, i: -1, detour: Infinity };
      o.loops.forEach((l, li) => {
        if (l.sigma !== arc.sigma) return;
        l.p.forEach((a, i) => {
          const b = l.p[(i + 1) % l.p.length],
            detour = dist(a, x) + dist(x, b) - dist(a, b);
          if (detour < best.detour) best = { loop: li, i, detour };
        });
      });
      const pieces = o.loops.flatMap((l, li) => {
        const p = [...l.p];
        if (li === best.loop) p.splice(best.i + 1, 0, x as unknown as V3);
        return keptPieces(ctx, { ...l, p })!.map((piece: Piece) => ({
          surface: l.surface,
          sigma: l.sigma,
          piece,
        }));
      });
      closeCorners(ctx, pieces);
      const arcs = pieces.map((z) =>
        measureArc(ctx, z.surface, z.sigma, z.piece, { ds: 0.125, turn: 0.003 })!,
      );
      const m = matchCorners(arcs);
      expect(m.unmatched, `${dist(ip.q, x1.q).toExponential(2)} px inside`).toBe(0);
      expect(arcs.reduce((a, b) => a + b.length, 0)).toBeCloseTo(o.length, 8);
    }
  });

  // An LM step on T3 at h = 30 (T3-p8-B30.lost0.0, 2026-12-16). Past s ≈ 0.726741827885 a long
  // tail's crossing comes into the search's reach; a visible 4.4 px arc lies between its ends.
  it("visible outline inside a long tail is kept (T3 view 14)", { timeout: 300000 }, () => {
    const step = JSON.parse(
      readFileSync(resolve(import.meta.dirname, "assets/width_field/T3-view14-long-tail.json"), "utf8"),
    ) as { start: number[]; c: number[] };
    const { meshes: ms, samples } = sceneSetup(sc);
    const A30 = new AmbientBasis(samples, 30);
    expect(step.start.length).toBe(A30.P);
    const view = orthoView(hemisphereViews(16)[14]);
    const at = (s: number) =>
      new GeneralOutline(
        sc.surfaces,
        ms,
        basisWidth(
          A30,
          Float64Array.from(step.start, (v, i) => v + s * (step.c[i] - v)),
        ),
      ).view(view, { sigma: 0.5 });
    const before = at(0.726741827885),
      after = at(0.726741827886);
    for (const o of [before, after]) {
      expect(o.valid, o.reason).toBe(true);
      const angles = o.corners.map((k) => deg(k.angle)).sort((a, b) => a - b);
      expect(angles.length).toBe(3);
      [-23.359, -4.264, -3.555].forEach((a, i) => expect(angles[i]).toBeCloseTo(a, 2));
    }
    expect(Math.abs(after.blur!.tv / before.blur!.tv - 1)).toBeLessThan(1e-9);
    // the case is still the one intended: a tail with kept points between its crossings
    expect(after.tailInfo.some((t) => t.interior.kept > 0)).toBe(true);
    expect(at(1).valid).toBe(true);
  });
});
