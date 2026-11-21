import { describe, it } from "vitest";
import { orthoView } from "../src/widthfield/outline";
import type { WidthField } from "../src/widthfield/outline";
import { shField } from "../src/widthfield/sh";
import { radialSH, randomShapeCoeffs } from "../src/widthfield/shapes";
import { dataTerm, evaluateField, solveWidthField } from "../src/widthfield/solve";
import { hemisphereViews, rotatedViews, sphereDirections } from "../src/widthfield/views";

/**
 * The M1 question (docs/plans/width-field-m1.md, revisions): can one surface field make
 * TV(κ_q') smaller than the constant-width baseline on held-out views, on ε > 0 shapes?
 * About an hour of CPU, so it runs only with WF_STUDY=1. Each row is printed when done.
 */

const RHO = 100;
const L = 8;
/** λ for a 0.5 px shrink of a typical degree-2 detail (C_2 = 4.6e-5 from M0 step 4). */
const LAMBDA = 4.6e-5;

const m0Field: WidthField = ([x, y, z]) =>
  12 + (2 * (x ** 3 - 3 * x * y * y)) / RHO ** 3 + (8 * z) / RHO + (2 * x * z) / RHO ** 2;

describe.runIf(!!process.env.WF_STUDY)("M1 study: radial shapes", () => {
  it(
    "ε, seed, paint, λ sweep",
    () => {
      const views = hemisphereViews(32).map((d) => orthoView(d));
      const held = rotatedViews(24, 7).map((d) => orthoView(d));
      const dataDirs = sphereDirections(400);
      console.log(
        "| ε | seed | paint | λ | solve TV: start / constant / solved | held-out TV: start / constant / solved | " +
          "held-out valid | data RMS vs paint / vs projection px | steps | stop | min |",
      );
      for (const eps of [0.1, 0.2]) {
        for (const seed of [1, 2]) {
          const shape = radialSH(RHO, eps, randomShapeCoeffs(2, seed));
          for (const [name, paint] of [
            ["6 px", (() => 6) as WidthField],
            ["M0 field", m0Field],
          ] as const) {
            for (const lambda of [LAMBDA, 100 * LAMBDA]) {
              const t0 = performance.now();
              const problem = { shape, paint, views, dataDirs };
              const res = solveWidthField(problem, { L, lambda });
              // baseline: the constant equal to the paint's mean over the data samples
              const data = dataTerm(problem, L);
              const mean = data.paint.reduce((a, b) => a + b, 0) / data.S;
              const constant: WidthField = () => mean;
              const start = shField(res.start),
                solved = shField(res.coeffs);
              const ev = (f: WidthField, vs: typeof views) => evaluateField(shape, f, vs);
              const sS = ev(start, views),
                sC = ev(constant, views),
                sF = ev(solved, views);
              const hS = ev(start, held),
                hC = ev(constant, held),
                hF = ev(solved, held);
              // data residuals against the paint and against its projection
              let rp = 0,
                rq = 0;
              for (let s = 0; s < data.S; s++) {
                let w = 0,
                  q = 0;
                for (let j = 0; j < data.P; j++) {
                  w += data.B[s * data.P + j] * res.coeffs[j];
                  q += data.B[s * data.P + j] * res.start[j];
                }
                rp += (w - data.paint[s]) ** 2;
                rq += (w - q) ** 2;
              }
              const f = (x: number) => x.toExponential(2);
              console.log(
                `| ${eps} | ${seed} | ${name} | ${lambda.toExponential(1)} | ` +
                  `${f(sS.meanTV)} / ${f(sC.meanTV)} / ${f(sF.meanTV)} | ` +
                  `${f(hS.meanTV)} / ${f(hC.meanTV)} / ${f(hF.meanTV)} | ` +
                  `${hS.valid}/${hC.valid}/${hF.valid} of ${held.length} | ` +
                  `${Math.sqrt(rp / data.S).toFixed(3)} / ${Math.sqrt(rq / data.S).toFixed(3)} | ` +
                  `${res.iterations} | ${res.stop}${res.dropped.length ? ` (dropped ${res.dropped.length})` : ""} | ` +
                  `${((performance.now() - t0) / 60000).toFixed(1)} |`,
              );
            }
          }
        }
      }
    },
    6 * 3600 * 1000,
  );
});
