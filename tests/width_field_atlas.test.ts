import { describe, expect, it } from "vitest";
import { AtlasBasis } from "../src/widthfield/atlas";
import { basisField, shBasis } from "../src/widthfield/basis";
import { orthoView } from "../src/widthfield/outline";
import type { V3 } from "../src/widthfield/outline";
import { shCount } from "../src/widthfield/sh";
import { radialSH, randomShapeCoeffs } from "../src/widthfield/shapes";
import { checkView } from "../src/widthfield/validity";
import { rng, sphereDirections } from "../src/widthfield/views";

/** The cube-sphere atlas basis (docs/plans/width-field-representation.md). */

const shape = radialSH(100, 0.1, randomShapeCoeffs(2, 1));
const at = (d: V3): V3 => {
  const r = shape(d);
  return [d[0] * r, d[1] * r, d[2] * r];
};

/** A smooth degree-6 test field around 20 px. */
function source() {
  const r = rng(4);
  const c = Float64Array.from({ length: shCount(6) }, () => 2 * r() - 1);
  c[0] = 20;
  return basisField(shBasis(6), c);
}

describe("atlas basis", () => {
  it("is a partition of unity", () => {
    for (const degree of [3, 4]) {
      const A = new AtlasBasis(6, degree);
      for (const d of sphereDirections(500)) {
        const { w } = A.weights(d);
        let s = 0;
        for (const x of w) s += x;
        expect(Math.abs(s - 1)).toBeLessThan(1e-13);
      }
    }
  });

  it("per-chart fits converge at order degree + 1", () => {
    const src = source();
    const test = sphereDirections(1000);
    const rms = (A: AtlasBasis) => {
      const f = basisField(A, A.fitPerChart(shape, src));
      let e = 0;
      for (const d of test) e += (f(at(d)) - src(at(d))) ** 2;
      return Math.sqrt(e / test.length);
    };
    // order 4 is ×16 per halving and order 5 ×32; leave room for the pre-asymptotic range
    expect(rms(new AtlasBasis(6, 3)) / rms(new AtlasBasis(12, 3))).toBeGreaterThan(12);
    expect(rms(new AtlasBasis(6, 4)) / rms(new AtlasBasis(12, 4))).toBeGreaterThan(24);
  });

  it("degree 4 is C³ along a great circle through chart transitions; degree 3 is not", () => {
    // max |Δ⁴w| / h⁴ stays bounded for a C³ field and grows like 1/h where w‴ jumps
    const growth = (degree: number) => {
      const A = new AtlasBasis(6, degree);
      const r = rng(8);
      const f = basisField(
        A,
        Float64Array.from({ length: A.P }, () => 6 + r()),
      );
      const e1: V3 = [0.6, 0.48, 0.64],
        e2: V3 = [0.8, -0.36, -0.48];
      const w = (th: number) =>
        f([0, 1, 2].map((i) => Math.cos(th) * e1[i] + Math.sin(th) * e2[i]) as [number, number, number]);
      const bound = (h: number) => {
        let m = 0;
        for (let th = 0; th < 2 * Math.PI; th += h / 3) {
          const v = w(th - 2 * h) - 4 * w(th - h) + 6 * w(th) - 4 * w(th + h) + w(th + 2 * h);
          m = Math.max(m, Math.abs(v));
        }
        return m / h ** 4;
      };
      return bound(1e-3) / bound(1e-2);
    };
    expect(growth(4)).toBeLessThan(1.3);
    expect(growth(3)).toBeGreaterThan(2.5);
  });

  it("the consistency penalty is small on a per-chart fit and large on a perturbation", () => {
    const A = new AtlasBasis(6, 4);
    const { R } = A.consistencyPenalty(sphereDirections(2000));
    const q = (x: Float64Array) => {
      let s = 0;
      for (let a = 0; a < A.P; a++) {
        let rc = 0;
        for (let b = 0; b < A.P; b++) rc += R[a * A.P + b] * x[b];
        s += x[a] * rc;
      }
      return s;
    };
    const c = A.fitPerChart(shape, source());
    const r = rng(2);
    expect(q(c)).toBeLessThan(1e-3);
    expect(q(c.map((v) => v + 2 * r() - 1))).toBeGreaterThan(1e-2);
  });

  it("an atlas field passes the validity filter with the relaxed spectral tolerance", () => {
    const A = new AtlasBasis(6, 4);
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
