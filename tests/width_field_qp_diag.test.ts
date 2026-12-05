import { describe, expect, it } from "vitest";
import { earScene } from "../src/widthfield/general/shapes";
import { generalProblem } from "../src/widthfield/general/solve_model";
import { orthoView } from "../src/widthfield/outline";
import { dataTerm, dataWidths, normalEquations } from "../src/widthfield/solve";
import { boundedStep } from "../src/widthfield/solve/active_set";
import { hemisphereViews } from "../src/widthfield/views";
import { sceneSetup } from "./harness/general_setup";

/**
 * Does the batched bounded step reach the same optimum as one bound per scan on a real
 * problem? T4, paint 8, band 0.5, σ = 0.5, the band follow-up's first step: the LM step
 * matrices at μ = 1e-3 and 1e-2, solved with batch 1 and batch 256. The QP is strictly convex,
 * so both must give the same δ and q. Runs with WF_STUDY=qpdiag (about 10 min).
 */

const RUN = (process.env.WF_STUDY ?? "").split(/[,\s]+/).includes("qpdiag");

describe.skipIf(!RUN)("bounded step on T4 (WF_STUDY=qpdiag)", () => {
  it("batch 1 and batch 256 reach the same optimum", () => {
    const sc = earScene();
    const { meshes, parts, A } = sceneSetup(sc);
    const views = hemisphereViews(16).map((d) => orthoView(d));
    const paint = 8,
      band = 0.5;
    const problem = generalProblem({ surfaces: sc.surfaces, meshes, sigma: 0.5 }, parts, () => paint, views);
    const start = A.fit(() => paint);
    const opts = { L: 0, basis: A, lambda: 4.6e-5, start, ridge: 1e-8, damping: 1e-10 };
    const ne = normalEquations(problem, opts, start);
    const data = dataTerm(problem, A, false);
    const w = dataWidths(data, start);
    const lo = Float64Array.from(data.paint, (x) => Math.max(1, x - band));
    const hi = Float64Array.from(data.paint, (x) => x + band);
    const { M, rhs, P } = ne;
    let mx = 0;
    for (let a = 0; a < P; a++) mx = Math.max(mx, M[a * P + a]);
    const q = (d: Float64Array, Md: Float64Array) => {
      let v = 0;
      for (let a = 0; a < P; a++) {
        let row = 0;
        for (let k = 0; k < P; k++) row += Md[a * P + k] * d[k];
        v += 0.5 * d[a] * row - rhs[a] * d[a];
      }
      return v;
    };
    let worst = 0;
    for (const mu of [1e-3, 1e-2]) {
      const Md = Float64Array.from(M);
      for (let a = 0; a < P; a++) Md[a * P + a] += 1e-10 * mx + mu * M[a * P + a];
      const res = [1, 256].map((batch) => {
        const b = boundedStep(Md, rhs, data.rows, w, lo, hi, P, { batch, maxIter: 5000 });
        let viol = 0;
        data.rows.forEach((r, s) => {
          let v = w[s];
          for (let k = 0; k < r.ids.length; k++) v += r.w[k] * b.delta[r.ids[k]];
          viol = Math.max(viol, lo[s] - v, v - hi[s]);
        });
        const qv = q(b.delta, Md);
        console.log(
          `μ ${mu}, batch ${batch}: ${b.status}, ${b.iterations} adds, ${b.releases} releases, ${b.scans} scans, ` +
            `${b.atLo} at lo, ${b.atHi} at hi, q ${qv.toExponential(10)}, worst violation ${viol.toExponential(2)}, ` +
            `KKT residual ${b.kkt.residual.toExponential(2)}, least multiplier ${b.kkt.minU.toExponential(2)}` +
            (b.fallback ? " (fell back to batch 1)" : "") +
            ", " +
            `${b.time.total.toFixed(1)} s`,
        );
        return { b, qv };
      });
      let dd = 0,
        nd = 0;
      for (let a = 0; a < P; a++) {
        dd += (res[0].b.delta[a] - res[1].b.delta[a]) ** 2;
        nd += res[0].b.delta[a] ** 2;
      }
      const relQ = Math.abs(res[0].qv - res[1].qv) / Math.abs(res[0].qv);
      console.log(
        `μ ${mu}: |δ1 − δ256| / |δ1| ${Math.sqrt(dd / nd).toExponential(2)}, q differs by ${relQ.toExponential(2)}`,
      );
      worst = Math.max(worst, relQ);
    }
    expect(worst).toBeLessThan(1e-6);
  }, 3_600_000);
});
