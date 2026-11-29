import { describe, expect, it } from "vitest";
import { shCount, shEval } from "../src/widthfield/sh";
import {
  bandShapeCoeffs,
  convexityBound,
  ellipsoidSH,
  meanRadius,
  minScaledCurvature,
  radialSH,
} from "../src/widthfield/shapes";
import { sphereDirections } from "../src/widthfield/views";

describe("detail test shapes", () => {
  it("band coefficients have degree l only", () => {
    const c = bandShapeCoeffs(4, 1);
    expect(c.length).toBe(shCount(4));
    for (let i = 0; i < shCount(3); i++) expect(c[i]).toBe(0);
    expect(c.slice(shCount(3)).some((x) => x !== 0)).toBe(true);
  });

  it("a band shape's SH projection has no energy outside degree l", () => {
    const L = 8,
      l = 6;
    const shape = radialSH(100, 0.02, bandShapeCoeffs(l, 1));
    const dirs = sphereDirections(4000);
    const buf = new Float64Array(shCount(L));
    const proj = new Float64Array(shCount(L));
    for (const d of dirs) {
      shEval(L, d, buf);
      const r = shape(d) - 100;
      for (let i = 0; i < buf.length; i++) proj[i] += (r * buf[i] * 4 * Math.PI) / dirs.length;
    }
    let inBand = 0,
      outside = 0;
    proj.forEach((x, i) => {
      if (i >= shCount(l - 1) && i < shCount(l)) inBand += x * x;
      else outside += x * x;
    });
    expect(outside / inBand).toBeLessThan(1e-4);
  });

  it("the bumped ellipsoid has the requested mean radius and its base has no bumps", () => {
    const { shape, base } = ellipsoidSH([2, 1, 1], 0.01, bandShapeCoeffs(6, 1));
    expect(meanRadius(shape)).toBeCloseTo(100, 6);
    // the base is an ellipsoid with axes 2 : 1 : 1
    expect(base([1, 0, 0]) / base([0, 1, 0])).toBeCloseTo(2, 10);
    expect(base([0, 0, 1]) / base([0, 1, 0])).toBeCloseTo(1, 10);
    let dev = 0;
    for (const d of sphereDirections(500)) dev = Math.max(dev, Math.abs(shape(d) / base(d) - 1));
    // ε bounds the deviation up to the peak estimate from 8000 directions
    expect(dev).toBeLessThan(0.0105);
  });

  it("the convexity bound separates convex from non-convex", () => {
    const c = bandShapeCoeffs(4, 1);
    const make = (e: number) => ellipsoidSH([2, 1, 1], e, c).shape;
    const b = convexityBound(make, 1e-3, 0.5);
    expect(minScaledCurvature(make(0.8 * b), 100)).toBeGreaterThan(0);
    expect(minScaledCurvature(make(1.05 * b), 100)).toBeLessThan(0);
  });
});
