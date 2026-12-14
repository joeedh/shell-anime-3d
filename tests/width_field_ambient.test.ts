import { describe, expect, it } from "vitest";
import { AmbientBasis, quartic } from "../src/widthfield/ambient";
import { AtlasBasis } from "../src/widthfield/atlas";
import { basisField, shBasis } from "../src/widthfield/basis";
import { orthoView } from "../src/widthfield/outline";
import type { V3 } from "../src/widthfield/outline";
import { shCount } from "../src/widthfield/sh";
import { radialSH, randomShapeCoeffs } from "../src/widthfield/shapes";
import { checkView } from "../src/widthfield/validity";
import { rng, rotatedViews, sphereDirections } from "../src/widthfield/views";

/** The ambient spline basis (docs/plans/width-field-tied.md, construction B). */

const REPORT = !!process.env.WF_REPORT;
const shape = radialSH(100, 0.2, randomShapeCoeffs(2, 1));
const at = (d: V3): V3 => {
  const r = shape(d);
  return [d[0] * r, d[1] * r, d[2] * r];
};

/** Uniform B-spline of degree n on [0, n + 1), by the recursion. */
function card(n: number, x: number): number {
  if (x < 0 || x >= n + 1) return 0;
  if (n === 0) return 1;
  return (x * card(n - 1, x) + (n + 1 - x) * card(n - 1, x - 1)) / n;
}

/** A smooth degree-6 test field around 20 px (as in the atlas tests). */
function source() {
  const r = rng(4);
  const c = Float64Array.from({ length: shCount(6) }, () => 2 * r() - 1);
  c[0] = 20;
  return basisField(shBasis(6), c);
}

describe("ambient spline basis", () => {
  it("the closed-form quartic pieces match the B-spline recursion", () => {
    const b = new Float64Array(5);
    for (const u of [0, 0.13, 0.5, 0.77, 0.999]) {
      quartic(u, b, 0);
      for (let a = 0; a < 5; a++) expect(b[a]).toBeCloseTo(card(4, u + 4 - a), 14);
    }
  });

  it("is a partition of unity and covers every surface point", () => {
    const A = new AmbientBasis(shape, 45);
    // rotated directions, so they do not line up with the activation samples
    const h = rotatedViews(10000, 5);
    for (const d of [...h, ...h.map((v): V3 => [-v[0], -v[1], -v[2]])]) {
      const { w } = A.weights(at(d));
      let s = 0;
      for (const x of w) s += x;
      expect(Math.abs(s - 1)).toBeLessThan(1e-13);
    }
  });

  it("refineTo gives the same field at h/2", () => {
    const A = new AmbientBasis(shape, 60),
      F = new AmbientBasis(shape, 30);
    const r = rng(11);
    const c = Float64Array.from({ length: A.P }, () => 4 + 8 * r());
    const f = A.refineTo(F, c);
    const at2 = (B: AmbientBasis, x: ArrayLike<number>, p: V3) => {
      const { ids, w } = B.weights(p);
      let s = 0;
      for (let a = 0; a < 125; a++) s += w[a] * x[ids[a]];
      return s;
    };
    let err = 0;
    for (const d of rotatedViews(5000, 9)) err = Math.max(err, Math.abs(at2(A, c, at(d)) - at2(F, f, at(d))));
    expect(F.P).toBeGreaterThan(A.P);
    expect(err).toBeLessThan(1e-12);
  });

  it("is C³ along a great circle", () => {
    const A = new AmbientBasis(shape, 45);
    const r = rng(8);
    const f = basisField(
      A,
      Float64Array.from({ length: A.P }, () => 6 + r()),
    );
    const e1: V3 = [0.6, 0.48, 0.64],
      e2: V3 = [0.8, -0.36, -0.48];
    const w = (th: number) => {
      const d = [0, 1, 2].map((i) => Math.cos(th) * e1[i] + Math.sin(th) * e2[i]) as [number, number, number];
      return f(at(d));
    };
    // max |Δ⁴w| / h⁴ stays bounded for a C³ field and grows like 1/h where w‴ jumps
    const bound = (h: number) => {
      let m = 0;
      for (let th = 0; th < 2 * Math.PI; th += h / 3) {
        const v = w(th - 2 * h) - 4 * w(th - h) + 6 * w(th) - 4 * w(th + h) + w(th + 2 * h);
        m = Math.max(m, Math.abs(v));
      }
      return m / h ** 4;
    };
    expect(bound(1e-3) / bound(1e-2)).toBeLessThan(1.3);
  });

  it("fits converge as h shrinks, and beat the atlas at comparable spacing", () => {
    const src = source();
    const test = sphereDirections(1000);
    const rms = (f: (p: V3) => number) => {
      let e = 0;
      for (const d of test) e += (f(at(d)) - src(at(d))) ** 2;
      return Math.sqrt(e / test.length);
    };
    const amb = [60, 45, 33].map((h) => {
      const A = new AmbientBasis(shape, h);
      return { h, P: A.P, rms: rms(basisField(A, A.fit(src))) };
    });
    const atl = [6, 12].map((m) => {
      const A = new AtlasBasis(m, 4);
      return { m, P: A.P, rms: rms(basisField(A, A.fitPerChart(shape, src))) };
    });
    if (REPORT) console.log(JSON.stringify({ amb, atl }));
    expect(amb[1].rms).toBeLessThan(amb[0].rms);
    expect(amb[2].rms).toBeLessThan(amb[1].rms);
    // 60 → 33 px is ×1.8 in h; order 5 would give ×20, leave room for the pre-asymptotic range
    expect(amb[0].rms / amb[2].rms).toBeGreaterThan(5);
    // h = 60 px (P ≈ 510) against m = 6 (P = 600), h = 33 px (P ≈ 1265) against m = 12 (P = 1536)
    expect(amb[0].rms).toBeLessThan(atl[0].rms);
    expect(amb[2].rms).toBeLessThan(atl[1].rms);
  }, 300000);

  it("an ambient field passes the validity filter", () => {
    const A = new AmbientBasis(shape, 45);
    const r = rng(9);
    const f = basisField(
      A,
      Float64Array.from({ length: A.P }, () => 6 + 0.3 * r()),
    );
    const chk = checkView(shape, f, orthoView([1, 0.4, 0.3]), {
      N: 256,
      maxN: 2048,
      search: { span: 0.8, betaMax: 1.3, gridPsi: 25, gridBeta: 41 },
      jumpFactor: 4,
      insideSamples: 4,
      scale: 100,
      tailTol: 1e-8,
    });
    expect(chk.reasons).toEqual([]);
  }, 120000);
});
