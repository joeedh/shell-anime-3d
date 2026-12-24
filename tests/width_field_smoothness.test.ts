import { describe, expect, it } from "vitest";
import { AmbientBasis } from "../src/widthfield/ambient";
import { sphere } from "../src/widthfield/general/implicit";
import { areaSamples, surfaceMesh } from "../src/widthfield/general/mesh";
import { quadForm, smoothnessDensity, smoothnessPenalty } from "../src/widthfield/general/smoothness";
import type { V3 } from "../src/widthfield/outline";
import { choleskySolve } from "../src/widthfield/solve";

/**
 * The smoothness penalties of `docs/plans/smoothness-penalty.md` on a sphere of radius 40 at
 * h = 60, against closed forms. Fields are fitted on points within ±5 of the surface, so the
 * spline (which reproduces quartics) holds the ambient polynomial, off-surface derivatives too.
 */

const r = 40;
const shape = sphere(r);
// mesh spacing 6, split once: samples about 3 apart, under the basis's h/16
const sm = areaSamples(shape, surfaceMesh(shape, 6).mesh);
const A = new AmbientBasis(sm, 60);
const R = {
  D0: smoothnessPenalty(A, [sm], [shape], "D0"),
  D1: smoothnessPenalty(A, [sm], [shape], "D1"),
  D2: smoothnessPenalty(A, [sm], [shape], "D2"),
};

/** Least squares on the samples moved by t·n for t in {−5, −2.5, 0, 2.5, 5}, with a tiny ridge; one solve per f. */
function shellFit(fs: ((p: V3) => number)[]) {
  const P = A.P;
  const M = new Float64Array(P * P),
    rhs = fs.map(() => new Float64Array(P));
  for (let s = 0; s < sm.n; s += 3)
    for (const t of [-5, -2.5, 0, 2.5, 5]) {
      const p: V3 = [0, 1, 2].map((a) => sm.p[3 * s + a] + t * sm.nrm[3 * s + a]) as unknown as V3;
      const { ids, w } = A.weights(p);
      const v = fs.map((f) => f(p));
      for (let a = 0; a < 125; a++) {
        for (let q = 0; q < fs.length; q++) rhs[q][ids[a]] += w[a] * v[q];
        for (let b = 0; b < 125; b++) M[ids[a] * P + ids[b]] += w[a] * w[b];
      }
    }
  let d = 0;
  for (let a = 0; a < P; a++) d += M[a * P + a] / P;
  for (let a = 0; a < P; a++) M[a * P + a] += 1e-12 * d;
  return rhs.map((b) => choleskySolve(Float64Array.from(M), b, P));
}

describe("smoothness penalties on a sphere", () => {
  it("are symmetric, kill constants and have no negative quadratic values on random fields", () => {
    const P = A.P;
    const one = new Float64Array(P).fill(1);
    for (const k of ["D0", "D1", "D2"] as const) {
      const M = R[k];
      let asym = 0,
        mx = 0;
      for (let i = 0; i < P; i++)
        for (let j = 0; j < P; j++) {
          asym = Math.max(asym, Math.abs(M[i * P + j] - M[j * P + i]));
          mx = Math.max(mx, Math.abs(M[i * P + j]));
        }
      expect(asym).toBeLessThan(1e-12 * mx);
      expect(Math.abs(quadForm(M, one))).toBeLessThan(1e-10 * mx * P);
      let seed = 7;
      for (let t = 0; t < 20; t++) {
        const c = Float64Array.from(
          { length: P },
          () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1,
        );
        expect(quadForm(M, c)).toBeGreaterThan(-1e-12 * mx * P);
      }
    }
  }, 60_000);

  it("match the closed forms for x, x² and a field that vanishes on the surface", () => {
    const [cx, cx2, cF] = shellFit([
      (p) => p[0],
      (p) => p[0] * p[0],
      (p) => p[0] * p[0] + p[1] * p[1] + p[2] * p[2] - r * r,
    ]);
    // D0(x) = mean x² = r²/3; D1(x) = 2/3; D2(x) = 2/(3r²); D2(x²) = 8/3
    expect(quadForm(R.D0, cx) / ((r * r) / 3)).toBeCloseTo(1, 2);
    expect(quadForm(R.D1, cx) / (2 / 3)).toBeCloseTo(1, 2);
    expect(quadForm(R.D2, cx) / (2 / (3 * r * r))).toBeCloseTo(1, 2);
    const d2x2 = quadForm(R.D2, cx2);
    expect(d2x2 / (8 / 3)).toBeCloseTo(1, 2);
    expect(Math.abs(quadForm(R.D1, cF))).toBeLessThan(1e-8 * quadForm(R.D1, cx2));
    expect(Math.abs(quadForm(R.D2, cF))).toBeLessThan(1e-8 * d2x2);
    // the per-sample density sums to the quadratic form
    for (const k of ["D1", "D2"] as const) {
      const d = smoothnessDensity(A, [sm], [shape], k, cx2).reduce((a, b) => a + b, 0);
      expect(d / quadForm(R[k], cx2)).toBeCloseTo(1, 9);
    }
  }, 120_000);
});
