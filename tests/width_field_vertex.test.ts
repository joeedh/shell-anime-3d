import { describe, expect, it } from "vitest";
import { basisField } from "../src/widthfield/basis";
import { boxEval, boxSplineResidual, globalSubdivide, LoopSurface } from "../src/widthfield/loop";
import { orthoView } from "../src/widthfield/outline";
import type { SupportPoint, V3 } from "../src/widthfield/outline";
import { radialSH, randomShapeCoeffs } from "../src/widthfield/shapes";
import { curveTV } from "../src/widthfield/solve";
import { icosphereHierarchy, placeOnShape, unit } from "../src/widthfield/trimesh";
import { checkView } from "../src/widthfield/validity";
import { inversionStats, VertexBasis } from "../src/widthfield/vertexfield";
import { rng } from "../src/widthfield/views";

/**
 * The vertex-field rung (docs/plans/width-field-vertex.md): the Loop limit evaluator, the
 * evaluation map from directions to the limit surface, and the local TV estimator.
 */

const RHO = 100;
const v3 = (f: (i: number) => number): V3 => [f(0), f(1), f(2)];

describe("Loop limit evaluation", () => {
  it("the derived box spline fits the lattice limit and is a partition of unity", () => {
    const w = new Float64Array(12);
    boxEval(0.3, 0.2, w);
    expect(boxSplineResidual).toBeLessThan(1e-14);
    for (const [u, v] of [
      [0, 0],
      [0.3, 0.2],
      [1, 0],
      [0.1, 0.85],
    ]) {
      boxEval(u, v, w);
      expect(Math.abs(w.reduce((a, b) => a + b, 0) - 1)).toBeLessThan(1e-14);
    }
  });

  it("matches global subdivision plus limit masks at dyadic points, regular and irregular", () => {
    const ico = icosphereHierarchy(1);
    const T = ico.tris[1];
    const X = placeOnShape(ico.dirs, ico.counts[1], () => RHO);
    const r = rng(3);
    const c = Float64Array.from({ length: X.length }, () => r());
    const S = new LoopSurface(X, T);
    const k = 4;
    const g = globalSubdivide(T, [c], k);
    let errReg = 0,
      errIrr = 0,
      nIrr = 0;
    for (let t = 0; t < T.length; t++) {
      for (let a = 0; a <= 16; a++) {
        for (let b = 0; a + b <= 16; b++) {
          // the level-k vertex at (a/16, b/16): descend with the same child rule as the evaluator
          let tt = t,
            u = a / 16,
            v = b / 16;
          for (let l = 0; l < k; l++) {
            let ci: number;
            if (u + v <= 0.5) [ci, u, v] = [0, 2 * u, 2 * v];
            else if (u >= 0.5) [ci, u, v] = [1, 2 * u - 1, 2 * v];
            else if (v >= 0.5) [ci, u, v] = [2, 2 * u, 2 * v - 1];
            else [ci, u, v] = [3, 1 - 2 * u, 1 - 2 * v];
            tt = 4 * tt + ci;
          }
          const tri = g.T[tt];
          const ref = g.limit[0][u < 0.5 && v < 0.5 ? tri[0] : u > 0.5 ? tri[1] : tri[2]];
          const W = S.weights(t, a / 16, b / 16);
          let val = 0;
          for (let i = 0; i < W.ids.length; i++) val += c[W.ids[i]] * W.w[i];
          if (S.isRegular(t)) errReg = Math.max(errReg, Math.abs(val - ref));
          else {
            errIrr = Math.max(errIrr, Math.abs(val - ref));
            nIrr++;
          }
        }
      }
    }
    expect(nIrr).toBeGreaterThan(1000);
    expect(errReg).toBeLessThan(1e-12);
    expect(errIrr).toBeLessThan(1e-12);
  });
});

describe("the evaluation map", () => {
  const shape = radialSH(RHO, 0.2, randomShapeCoeffs(2, 1));
  const vb = new VertexBasis(shape, 2);

  /** Direction error of the inverted point against d. */
  const dirError = (d: V3) => {
    const pp = vb.invert(d);
    const P = unit(vb.surface.position(pp.t, pp.u, pp.v));
    const D = unit(d);
    return Math.hypot(P[0] - D[0], P[1] - D[1], P[2] - D[2]);
  };

  it("inverts random directions and directions next to the valence-5 vertices", () => {
    const f0 = inversionStats.failures;
    let worst = 0;
    const r = rng(5);
    for (let i = 0; i < 500; i++) {
      const z = 2 * r() - 1,
        ph = 2 * Math.PI * r(),
        s = Math.sqrt(1 - z * z);
      worst = Math.max(worst, dirError([s * Math.cos(ph), s * Math.sin(ph), z]));
    }
    for (let v0 = 0; v0 < 12; v0++) {
      const d0 = vb.ico.dirs[v0];
      const a: V3 = Math.abs(d0[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      const e1 = unit([
        d0[1] * a[2] - d0[2] * a[1],
        d0[2] * a[0] - d0[0] * a[2],
        d0[0] * a[1] - d0[1] * a[0],
      ]);
      const e2: V3 = [
        d0[1] * e1[2] - d0[2] * e1[1],
        d0[2] * e1[0] - d0[0] * e1[2],
        d0[0] * e1[1] - d0[1] * e1[0],
      ];
      for (const off of [1e-2, 1e-3, 1e-5, 1e-8, 1e-10]) {
        for (let k = 0; k < 8; k++) {
          const ang = (2 * Math.PI * k) / 8;
          const d = v3((i) => d0[i] + off * (Math.cos(ang) * e1[i] + Math.sin(ang) * e2[i]));
          worst = Math.max(worst, dirError(d));
        }
      }
    }
    expect(inversionStats.failures - f0).toBe(0);
    expect(worst).toBeLessThan(1e-13);
  });

  it("the field along a great circle is C¹ across patch edges (no kinks)", () => {
    // second differences of w(θ) stay O(h²·w''): a C⁰ kink would make them O(h·jump)
    const r = rng(8);
    const c = Float64Array.from({ length: vb.P }, () => 6 + r());
    const f = basisField(vb, c);
    const axis = unit([0.3, -0.5, 0.8]);
    const a: V3 = unit([1, 0, 0]);
    const e1 = unit([
      axis[1] * a[2] - axis[2] * a[1],
      axis[2] * a[0] - axis[0] * a[2],
      axis[0] * a[1] - axis[1] * a[0],
    ]);
    const e2: V3 = [
      axis[1] * e1[2] - axis[2] * e1[1],
      axis[2] * e1[0] - axis[0] * e1[2],
      axis[0] * e1[1] - axis[1] * e1[0],
    ];
    const at = (th: number) => {
      const d = v3((i) => Math.cos(th) * e1[i] + Math.sin(th) * e2[i]);
      return f([d[0] * shape(d), d[1] * shape(d), d[2] * shape(d)]);
    };
    const ratio = (h: number) => {
      let m = 0;
      for (let th = 0; th < 2 * Math.PI; th += 7.3 * h)
        m = Math.max(m, Math.abs(at(th + h) - 2 * at(th) + at(th - h)));
      return m / (h * h);
    };
    // the bound on |w''| must not grow as h shrinks
    const r1 = ratio(1e-3),
      r2 = ratio(1e-4);
    expect(r2).toBeLessThan(2 * r1);
  });

  it("a vertex field passes the validity filter with the relaxed spectral tolerance", () => {
    const r = rng(9);
    const c = Float64Array.from({ length: vb.P }, () => 6 + 0.3 * r());
    const chk = checkView(shape, basisField(vb, c), orthoView([1, 0.4, 0.3]), {
      N: 256,
      maxN: 2048,
      search: { span: 0.8, betaMax: 1.3, gridPsi: 25, gridBeta: 41 },
      jumpFactor: 4,
      insideSamples: 4,
      scale: RHO,
      tailTol: 1e-8,
    });
    expect(chk.reasons).toEqual([]);
  }, 120000);
});

describe("local TV estimator", () => {
  it("converges in N where κ' jumps; the spectral estimator does not", () => {
    // H with a jump in H‴ at φ = 0 and π (|sin φ|³ has jumping third derivative)
    const curve = (N: number) =>
      Array.from({ length: N }, (_, j) => {
        const phi = (2 * Math.PI * j) / N;
        return { H: 106 + 0.5 * Math.abs(Math.sin(phi)) ** 3 + 0.3 * Math.cos(3 * phi) } as SupportPoint;
      });
    const tv = (N: number, mode: "local" | "spectral") => curveTV(curve(N), Math.floor(0.4 * N), mode).tv;
    const l1 = tv(1024, "local"),
      l2 = tv(4096, "local");
    const s1 = tv(1024, "spectral"),
      s2 = tv(4096, "spectral");
    expect(Math.abs(l2 / l1 - 1)).toBeLessThan(0.01);
    expect(s2 / s1).toBeGreaterThan(1.05);
  });
});
