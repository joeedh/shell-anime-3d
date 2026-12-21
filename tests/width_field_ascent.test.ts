import { readFileSync } from "fs";
import { resolve } from "path";
import { describe, expect, it } from "vitest";
import { GeneralOutline } from "../src/widthfield/general/model";
import { fingersScene } from "../src/widthfield/general/shapes";
import { basisWidth } from "../src/widthfield/general/width";
import { orthoView } from "../src/widthfield/outline";
import type { V3 } from "../src/widthfield/outline";
import { sceneSetup } from "./harness/general_setup";

/**
 * The depth test's ascent reaches the maximum on a shallow ridge (`docs/plans/
 * outline-failures.md`, fix 1). The step is a trial LM refused on T3
 * (T3-p8-views-P16a-b2-83dd598e-52.lost7.2, view 6); `s` is 1e-6 past the old validity edge.
 */
const f = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "assets/width_field/T3-ascent-P16a-b2-view6.json"), "utf8"),
) as {
  d: V3;
  s: number;
  start: number[];
  c: number[];
  hidden: { surface: number; p: V3; q: [number, number] };
};

describe("the depth test's ascent", () => {
  const sc = fingersScene();
  const { meshes, A } = sceneSetup(sc);
  const view = orthoView(f.d);
  const at = (s: number) =>
    new GeneralOutline(
      sc.surfaces,
      meshes,
      basisWidth(
        A,
        Float64Array.from(f.start, (v, i) => (s === 1 ? f.c[i] : v + s * (f.c[i] - v))),
      ),
    );

  it("finds the disc that hides a point across a shallow ridge", { timeout: 300000 }, () => {
    const U = at(f.s).union;
    U.setView(view);
    // the old ascent stopped at −2.866e-3, so the point looked visible
    const { other } = U.depth(f.hidden.q, { surface: f.hidden.surface, p: f.hidden.p });
    expect(other).toBeCloseTo(1.41e-2, 4);
    expect(U.unfinished).toBe(0);
  });

  it("keeps the outline valid past the old edge and at the trial point", { timeout: 300000 }, () => {
    for (const [s, arcs, corners, tv] of [
      [f.s, 1, 1, 10.3200504885],
      [1, 3, 3, 10.3675769116],
    ]) {
      const o = at(s).view(view, { denseCheck: false, sigma: 0.5 });
      expect(o.valid, `s ${s}: ${o.reason}`).toBe(true);
      expect(o.arcs.length).toBe(arcs);
      expect(o.corners.length).toBe(corners);
      expect(o.unfinished).toBe(0);
      expect(o.blur!.tv).toBeCloseTo(tv, 8);
    }
  });
});
