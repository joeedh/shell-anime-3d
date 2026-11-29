import { describe, expect, it } from "vitest";
import { spectralDerivatives } from "../src/widthfield/fft";
import { Periodic } from "../src/widthfield/fourier";
import { linearSupportTV } from "../src/widthfield/metrics";
import { orthoView, surfacePoint, unionSupportCurve } from "../src/widthfield/outline";
import type { OrthoView, RadialShape, WidthField } from "../src/widthfield/outline";
import { shCount, shField, shIndex } from "../src/widthfield/sh";
import { shBasis } from "../src/widthfield/basis";
import { radialSH, randomShapeCoeffs } from "../src/widthfield/shapes";
import { curveTV, dkJacobian, solveWidthField } from "../src/widthfield/solve";
import type { SolveCheckpoint } from "../src/widthfield/solve";
import { hemisphereViews, rng, sphereDirections } from "../src/widthfield/views";

/**
 * M1 of docs/plans/width-field-m1.md: the solve's building blocks and the soft-threshold
 * prediction on the sphere. WF_REPORT=1 runs the larger sphere cases (L = 4, 32 views).
 */

const REPORT = !!process.env.WF_REPORT;
const RHO = 100;
const sphere: RadialShape = () => RHO;
const TAU = 2 * Math.PI;

/** Coefficients of a random unit-RMS degree-l field, padded to degree L. */
function unitField(l: number, L: number, seed: number) {
  const r = rng(seed);
  const c = new Float64Array(shCount(L));
  let s2 = 0;
  for (let m = -l; m <= l; m++) {
    c[shIndex(l, m)] = 2 * r() - 1;
    s2 += c[shIndex(l, m)] ** 2;
  }
  const k = Math.sqrt(4 * Math.PI) / Math.sqrt(s2);
  for (let m = -l; m <= l; m++) c[shIndex(l, m)] *= k;
  return c;
}

describe("solve building blocks", () => {
  it("FFT derivatives match Periodic at the sample points", () => {
    const N = 128,
      K = 40;
    const x = Array.from(
      { length: N },
      (_, j) => Math.exp(Math.cos((TAU * j) / N)) + 0.3 * Math.sin((7 * TAU * j) / N),
    );
    const P = new Periodic(x, K);
    const d = spectralDerivatives(x, K, [0, 1, 2, 3]);
    for (let m = 0; m < 4; m++) {
      for (let j = 0; j < N; j += 7)
        expect(Math.abs(d[m][j] - P.eval((TAU * j) / N, m))).toBeLessThan(1e-9 * 7 ** m);
    }
  });

  it("the κ' Jacobian matches finite differences of the brute force", () => {
    const L = 3;
    const view = orthoView([1, 0.4, 0.3]);
    const base = unitField(3, L, 5).map((v) => 0.5 * v);
    base[0] += 6 * Math.sqrt(4 * Math.PI);
    const dir = unitField(2, L, 9);
    const N = 128,
      K = Math.floor(0.4 * N);
    const pts = unionSupportCurve(sphere, shField(base), view, N);
    const { G, dk, cols } = dkJacobian(pts, K, shBasis(L));
    const nc = cols.length;
    const t = 1e-3;
    const moved = unionSupportCurve(sphere, shField(base.map((v, j) => v + t * dir[j])), view, N);
    const dk1 = curveTV(moved, K).dk;
    let err = 0,
      mag = 0;
    for (let i = 0; i < N; i++) {
      let pred = 0;
      for (let j = 0; j < nc; j++) pred += G[i * nc + j] * dir[cols[j]];
      err = Math.max(err, Math.abs((dk1[i] - dk[i]) / t - pred));
      mag = Math.max(mag, Math.abs(pred));
    }
    expect(err / mag).toBeLessThan(5e-3);
  });
});

/**
 * Soft thresholding: for paint w0 + a·f (f unit RMS, degree l) the solution is about
 * w0 + s·a·f with s = 1 − N(f)/(2λ·a·m_f), where N(f) is f's first-order view-averaged
 * TV(κ_q') per px over the solve views and m_f = mean f² over the data samples. λ is set so
 * that the predicted shrink a(1 − s) is `shrink` px.
 */
function softThreshold(l: number, L: number, a: number, views: OrthoView[], shrink: number, seed: number) {
  const w0 = 6;
  const cf = unitField(l, L, seed);
  const f = shField(cf);
  let Nf = 0;
  for (const v of views) {
    const W = Periodic.sample((psi) => f(surfacePoint(sphere, v, psi, 0)), 64, Math.max(12, l + 2));
    Nf += linearSupportTV(W, RHO + w0, 512).tvDk;
  }
  Nf /= views.length;
  const dataDirs = sphereDirections(400);
  let mf = 0;
  for (const d of dataDirs) mf += f(d) ** 2;
  mf /= dataDirs.length;
  const lambda = Nf / (2 * shrink * mf);
  const paint: WidthField = (p) => w0 + a * f(p);
  const res = solveWidthField({ shape: sphere, paint, views, dataDirs }, { L, lambda });
  // s from the projection of the solved detail onto f
  const c0 = w0 * Math.sqrt(4 * Math.PI);
  let dotf = 0,
    ff = 0,
    rest = 0;
  for (let j = 0; j < cf.length; j++) {
    const v = res.coeffs[j] - (j === 0 ? c0 : 0);
    dotf += v * cf[j];
    ff += cf[j] * cf[j];
  }
  const s = dotf / (a * ff);
  for (let j = 0; j < cf.length; j++) {
    const v = res.coeffs[j] - (j === 0 ? c0 : 0) - s * a * cf[j];
    rest += v * v;
  }
  const predicted = Math.max(0, 1 - shrink / a);
  return { s, predicted, outside: Math.sqrt(rest / (4 * Math.PI)), res };
}

describe("soft thresholding on the sphere", () => {
  it("a 1 px degree-2 detail loses the predicted 0.5 px (L = 2, 8 views)", () => {
    const views = hemisphereViews(8).map((d) => orthoView(d));
    const r = softThreshold(2, 2, 1, views, 0.5, 21);
    if (REPORT) {
      console.log(
        `s = ${r.s.toFixed(4)} (predicted ${r.predicted}), outside f ${r.outside.toExponential(2)} px RMS, ` +
          `${r.res.iterations} steps, stop ${r.res.stop}, rollbacks ${r.res.rollbacks}`,
      );
    }
    expect(r.res.dropped.length).toBe(0);
    expect(Math.abs(r.s - r.predicted)).toBeLessThan(2e-2);
  }, 120000);

  it.runIf(REPORT)(
    "degrees 2 and 3, a = 0.25, 1, 2 px, L = 4, 32 views (report only)",
    () => {
      const views = hemisphereViews(32).map((d) => orthoView(d));
      const rows: string[] = [];
      for (const l of [2, 3]) {
        for (const a of [0.25, 1, 2]) {
          const t0 = performance.now();
          const r = softThreshold(l, 4, a, views, 0.5, 30 + l);
          rows.push(
            `| ${l} | ${a} | ${r.s.toFixed(4)} | ${r.predicted.toFixed(4)} | ${r.outside.toExponential(2)} | ` +
              `${r.res.iterations} | ${r.res.stop} | ${((performance.now() - t0) / 1000).toFixed(0)} |`,
          );
        }
      }
      console.log(
        ["| l | a px | s solved | s predicted | outside f (px RMS) | steps | stop | s |", ...rows].join("\n"),
      );
    },
    3600000,
  );
});

describe("solve checkpoints", () => {
  it("a solve resumed from a saved check gives the uninterrupted result", () => {
    const problem = {
      shape: radialSH(RHO, 0.1, randomShapeCoeffs(2, 1)),
      paint: () => 6,
      views: hemisphereViews(8).map((d) => orthoView(d)),
      dataDirs: sphereDirections(200),
    };
    const opt = { L: 2, lambda: 4.6e-5, maxIter: 12, tolE: 0, tolStep: 0 };
    const saved: SolveCheckpoint[] = [];
    // a JSON round trip, as on disk
    const full = solveWidthField(problem, {
      ...opt,
      checkpoint: { save: (s) => saved.push(JSON.parse(JSON.stringify(s)) as SolveCheckpoint) },
    });
    expect(saved.length).toBeGreaterThan(0);
    const resumed = solveWidthField(problem, { ...opt, checkpoint: { resume: saved[0] } });
    expect(Array.from(resumed.coeffs)).toEqual(Array.from(full.coeffs));
    expect(resumed.iterations).toBe(full.iterations);
    expect(resumed.history.length).toBe(full.history.length);
  }, 120000);

  it("with Levenberg–Marquardt and the active set, too; E falls at every step", () => {
    const problem = {
      shape: radialSH(RHO, 0.1, randomShapeCoeffs(2, 1)),
      paint: () => 1.5, // close to wMin = 1, so the active set has work to do
      views: hemisphereViews(8).map((d) => orthoView(d)),
      dataDirs: sphereDirections(200),
    };
    const opt = { L: 2, lambda: 4.6e-5, maxIter: 12, tolE: 0, tolStep: 0, lm: true, activeSet: true };
    const saved: SolveCheckpoint[] = [];
    const full = solveWidthField(problem, {
      ...opt,
      checkpoint: { save: (s) => saved.push(JSON.parse(JSON.stringify(s)) as SolveCheckpoint) },
    });
    expect(saved.length).toBeGreaterThan(0);
    expect(saved[0].lm).toBeDefined();
    const resumed = solveWidthField(problem, { ...opt, checkpoint: { resume: saved[0] } });
    expect(Array.from(resumed.coeffs)).toEqual(Array.from(full.coeffs));
    for (let k = 1; k < full.history.length; k++)
      expect(full.history[k].E).toBeLessThan(full.history[k - 1].E);
    expect(full.E).toBeLessThan(full.history[0].E);
  }, 120000);
});
