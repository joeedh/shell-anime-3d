import { describe, expect, it } from "vitest";
import { areaSamples, surfaceMesh } from "../src/widthfield/general/mesh";
import { GeneralOutline } from "../src/widthfield/general/model";
import { fingersScene } from "../src/widthfield/general/shapes";
import { constantWidth } from "../src/widthfield/general/width";
import { orthoView } from "../src/widthfield/outline";
import { bandWidths, classifyCorners, gapProne, nearestPart } from "./harness/corners";
import { TEST } from "./harness/views";

// the paint (w = 8) on T25 has one finger-to-finger near-cusp (`corner-anatomy.md`, first pressure test)
describe("corner classes on T3", () => {
  const sc = fingersScene();
  const mesh = surfaceMesh(sc.surfaces[0]).mesh;
  const parts = sc.parts!;

  it("finds T25's one ff corner at the paint", () => {
    const G = new GeneralOutline(sc.surfaces, [mesh], constantWidth(8));
    const o = G.view(orthoView(TEST[25]), { denseCheck: true, sigma: 0.5, blurParts: true });
    expect(o.valid).toBe(true);
    const k = classifyCorners(o, parts);
    expect(k.length).toBe(o.corners.length);
    expect(k.map((c) => c.cls)).toEqual(["ff"]);
    expect(k[0].angle).toBeLessThan(-165);
    expect(k[0].x).toBeGreaterThan(20);
    expect(k[0].x).toBeLessThan(50);
    expect(k[0].gap).toBe(true);
    expect(gapProne(TEST[25])).toBe(true);
    expect(gapProne([0, 0, 1])).toBe(false);
  }, 120_000);

  it("assigns parts and finds no width change for a constant field", () => {
    expect(nearestPart(parts, [-47.5, 0, 16]).part).toBe(0);
    expect(nearestPart(parts, [32.5, 34, 14]).part).toBe(1);
    expect(nearestPart(parts, [32.5, -34, 14]).part).toBe(2);
    const s = areaSamples(sc.surfaces[0], mesh);
    const b = bandWidths(parts, s, () => 8, 8);
    for (const x of [...b.inner, ...b.outer]) expect(Math.abs(x)).toBeLessThan(1e-12);
  }, 120_000);
});
