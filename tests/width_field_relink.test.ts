import { readFileSync } from "fs";
import { resolve } from "path";
import { describe, expect, it } from "vitest";
import { traceGenerator } from "../src/widthfield/general/contour";
import type { GeneratorLoop } from "../src/widthfield/general/contour";
import { GeneralOutline } from "../src/widthfield/general/model";
import { relinkLoops } from "../src/widthfield/general/relink";
import { fingersScene } from "../src/widthfield/general/shapes";
import { basisWidth, constantWidth } from "../src/widthfield/general/width";
import { orthoView } from "../src/widthfield/outline";
import type { V3 } from "../src/widthfield/outline";
import { rotatedViews } from "../src/widthfield/views";
import { sceneSetup } from "./harness/general_setup";

/** Traced loops relinked along the exact curve (`docs/plans/outline-failures.md`, fix 2). */

const sc = fingersScene();
const { meshes, A } = sceneSetup(sc);
const deg = (a: number) => (a * 180) / Math.PI;

function load(file: string) {
  const f = JSON.parse(readFileSync(resolve(import.meta.dirname, "assets/width_field", file), "utf8")) as {
    d: V3;
    c: number[];
  };
  return { width: basisWidth(A, Float64Array.from(f.c)), view: orthoView(f.d) };
}

function outlineOf(file: string) {
  const { width, view } = load(file);
  return new GeneralOutline(sc.surfaces, meshes, width).view(view, { sigma: 0.5 });
}

describe("relinking traced loops", () => {
  // T3-p8-views-P16a-r1-83dd598e-52.lost0.1, view 9: two branches 1 px apart were traced as one
  // loop, and trimming failed between points of different branches
  it("separates two branches the mesh joined (T3 view 9)", { timeout: 300000 }, () => {
    const o = outlineOf("T3-relink-P16a-r1-view9.json");
    expect(o.valid, o.reason).toBe(true);
    expect(o.relink.badLinks).toBeGreaterThan(0);
    expect(o.relink.failed).toBe(0);
    const angles = o.corners.map((k) => deg(k.angle)).sort((a, b) => a - b);
    expect(angles.length).toBe(3);
    [-115.818, -2.303, -1.055].forEach((a, i) => expect(angles[i]).toBeCloseTo(a, 2));
    expect(o.blur!.tv).toBeCloseTo(8.36398027915, 8);
  });

  // 1e-4 from a view with a saddle of c. As traced it was valid, but its long arc was 0.66 px too
  // long and its raw TV 22.0. The numbers here are those of a finer mesh (spacing 1.1).
  it("corrects an outline that was valid but wrong (T3)", { timeout: 300000 }, () => {
    const o = outlineOf("T3-relink-valid-but-wrong.json");
    expect(o.valid, o.reason).toBe(true);
    expect(o.relink.failed).toBe(0);
    const lengths = o.arcs.map((a) => a.length).sort((a, b) => a - b);
    expect(lengths.length).toBe(2);
    expect(lengths[0]).toBeCloseTo(11.605132, 5);
    expect(lengths[1]).toBeCloseTo(524.122147, 5);
    expect(o.tv).toBeCloseTo(0.51963, 5);
    expect(o.blur!.tv).toBeCloseTo(10.4874006, 6);
  });

  it("restores loops whose points were swapped, crossed over or shuffled", { timeout: 300000 }, () => {
    const surf = sc.surfaces[0];
    const cycles = (loops: GeneratorLoop[]) =>
      loops
        .map((l) => {
          const k = l.p.map((p) => p.join());
          const at = k.indexOf([...k].sort()[0]);
          const turn = [...k.slice(at), ...k.slice(0, at)];
          // either direction round the loop
          return turn[1] < turn[turn.length - 1] ? turn : [turn[0], ...turn.slice(1).reverse()];
        })
        .sort((a, b) => (a[0] < b[0] ? -1 : 1));
    let several = 0;
    const cases = rotatedViews(24, 7)
      .slice(0, 4)
      .map((d) => ({ width: constantWidth(8), view: orthoView(d) }));
    for (const { width, view } of [...cases, load("T3-relink-P16a-r1-view9.json")]) {
      const traced = traceGenerator(surf, 0, meshes[0], width, view, 1)!;
      const clean = relinkLoops(surf, width, view, traced);
      const want = cycles(clean);
      const check = (what: string, loops: GeneratorLoop[]) => {
        const stats = { badLinks: 0, forks: 0, failed: 0 };
        const got = cycles(relinkLoops(surf, width, view, loops, stats));
        expect(stats.failed, what).toBe(0);
        expect(stats.badLinks + stats.forks, what).toBeGreaterThan(0);
        expect(got, what).toEqual(want);
      };
      const copy = () => clean.map((l) => ({ ...l, p: [...l.p] }));
      const swap = copy();
      [swap[0].p[10], swap[0].p[11]] = [swap[0].p[11], swap[0].p[10]];
      check("two neighbours swapped", swap);

      const twice = copy();
      twice[0].p.splice(40, 0, twice[0].p[36]);
      check("a point twice", twice);

      if (clean.length > 1) {
        several++;
        const [a, b, ...rest] = copy();
        check("two loops joined as one", [{ ...a, p: [...a.p, ...b.p] }, ...rest]);
      }

      const all = copy().flatMap((l) => l.p);
      let seed = 1;
      for (let i = all.length - 1; i > 0; i--) {
        seed = (seed * 48271) % 2147483647;
        const j = seed % (i + 1);
        [all[i], all[j]] = [all[j], all[i]];
      }
      check("every point shuffled", [{ ...clean[0], p: all }]);
    }
    expect(several).toBeGreaterThan(0);
  });
});
