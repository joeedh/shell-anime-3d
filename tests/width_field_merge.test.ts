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
 * Maxima of the disc union are merged only after they are refined (`docs/plans/
 * outline-failures.md`, fix 3). The step is a trial LM refused on T3
 * (T3-p8-views-P64a-b3-9fd44997-196.lost0.2); each view's `s` is 1e-6 from its old edge.
 */
const f = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "assets/width_field/T3-merge-P64a-b3-lost0.2.json"), "utf8"),
) as { views: Record<"v5" | "v32", { d: V3; s: number }>; start: number[]; c: number[] };

describe("maxima merged after refinement", () => {
  const sc = fingersScene();
  const { meshes, A } = sceneSetup(sc);
  const build = (name: "v5" | "v32") => {
    const { d, s } = f.views[name];
    const c = Float64Array.from(f.start, (v, i) => v + s * (f.c[i] - v));
    return new GeneralOutline(sc.surfaces, meshes, basisWidth(A, c)).view(orthoView(d), {
      denseCheck: false,
      sigma: 0.5,
    });
  };

  // merged by vertex distance, a false corner split the lower stretch: 2 arcs, TV 3612
  it("finds one arc on view 5, as a finer mesh does", { timeout: 300000 }, () => {
    const o = build("v5");
    expect(o.valid, o.reason).toBe(true);
    expect(o.arcs.length).toBe(1);
    expect(o.corners.length).toBe(1);
    // the finer mesh (half spacing) gives 0.30505388
    expect(o.tv).toBeCloseTo(0.30505388, 6);
  });

  // merged by vertex distance, a corner was lost: "1 arc ends without a matching start"
  it("keeps view 32 valid just past the old edge", { timeout: 300000 }, () => {
    const o = build("v32");
    expect(o.valid, o.reason).toBe(true);
    expect(o.arcs.length).toBe(3);
    expect(o.corners.length).toBe(3);
    expect(o.tv).toBeCloseTo(33.490484, 5);
  });
});
