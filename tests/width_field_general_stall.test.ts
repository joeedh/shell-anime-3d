import { appendFileSync, mkdirSync, writeFileSync } from "fs";
import { resolve } from "path";
import { describe, it } from "vitest";
import { generalProblem } from "../src/widthfield/general/solve_model";
import { earScene } from "../src/widthfield/general/shapes";
import { orthoView } from "../src/widthfield/outline";
import type { WidthField } from "../src/widthfield/outline";
import { dampedStep, dataWidths, dataTerm, normalEquations, solveWidthField } from "../src/widthfield/solve";
import { hemisphereViews } from "../src/widthfield/views";
import { sceneSetup } from "./harness/general_setup";
import { axpy, norm, rowsOf } from "./harness/view_rows";

/**
 * Diagnostic for the step 3 short-solve failure on T4 (`docs/plans/width-field-nonconvex.md`):
 * the solve takes one step, then every Levenberg–Marquardt trial fails. At the first iterate
 * this checks, per view: that a warm start at the same coefficients rebuilds the view, the
 * slope of TV along the descent direction (rows against central differences), and, along
 * steps of several dampings and lengths, the true TV against the linearized TV, failed warm
 * starts and the smallest width. Runs only with WF_COMPARE=1; writes
 * out/width-field/nonconvex/step3/stall.txt.
 */

const RUN = !!process.env.WF_COMPARE;
const OUT = resolve(import.meta.dirname, "../out/width-field/nonconvex/step3");
const FILE = `${OUT}/stall.txt`;
const note = (s: string) => {
  console.log(s);
  appendFileSync(FILE, `${s}\n`);
};
const f = (x: number | undefined) => (x === undefined ? "—" : x.toExponential(4));

describe.skipIf(!RUN)("general solve: why T4 stalls after one step", () => {
  it("writes the per-view diagnosis at the first iterate", () => {
    mkdirSync(OUT, { recursive: true });
    writeFileSync(FILE, "");
    // the same problem and options as the short solve
    const sc = earScene();
    const { meshes, parts, A } = sceneSetup(sc);
    const views = hemisphereViews(16).map((d) => orthoView(d));
    const paint: WidthField = () => 6;
    const problem = generalProblem({ surfaces: sc.surfaces, meshes }, parts, paint, views);
    const opts = {
      L: 0,
      basis: A,
      lambda: 4.6e-5,
      start: A.fit(paint),
      ridge: 1e-8,
      damping: 1e-10,
      tolE: 1e-6,
      tolStep: 0,
      maxIter: 1,
      activeSet: true,
      lm: true,
      keepIterates: true,
    };
    const t0 = performance.now();
    const sol = solveWidthField(problem, opts);
    const c1 = sol.iterates![sol.iterates!.length - 1];
    note(
      `solve: ${sol.stop} after ${sol.iterations} steps, E ${f(sol.history[0].E)} → ${f(sol.E)}, dropped ${sol.dropped.length} (${((performance.now() - t0) / 1000).toFixed(0)} s)`,
    );
    const ne = normalEquations(problem, opts, c1);
    const P = A.P;
    const R = ne.states.map((st) => rowsOf(ne.model.linearize(st.s), P));
    const idx = ne.states.map((st) => st.index);
    const tv0 = ne.states.map((st) => ne.model.tv(st.s));
    note(
      `at the first iterate: E ${f(ne.E)}, TV ${f(ne.tv)}, data ${f(ne.data)}, ${ne.invalid} views invalid`,
    );
    ne.states.forEach((st, k) =>
      note(
        `view ${idx[k]}: TV ${f(tv0[k])}, Σ|r| ${f(R[k].sumR)}, ${R[k].n} rows, |∇TV| ${f(norm(R[k].grad))}; ${ne.model.topology(st.s)}`,
      ),
    );
    const same = ne.at(c1);
    note(
      `warm start at the same coefficients: ${same.failed} views fail, E ${f(same.E)}; per view ΔTV ${same.tvs.map((x, k) => f(x - tv0[k])).join(" ")}`,
    );

    // a central-difference step that moves the widths at the data points by at most 0.01 px
    const data = dataTerm(problem, A, false);
    const hOf = (d: Float64Array) => {
      let m = 0;
      for (const x of dataWidths(data, d)) m = Math.max(m, Math.abs(x));
      return 0.01 / m;
    };
    const descent = Float64Array.from(ne.rhs);
    const h = hOf(descent);
    const plus = ne.at(axpy(c1, h, descent)),
      minus = ne.at(axpy(c1, -h, descent));
    note(`\nslope of TV along the descent direction rhs (h = ${f(h)}): rows / central difference`);
    ne.states.forEach((_, k) =>
      note(`  view ${idx[k]}: ${f(R[k].slope(descent))} / ${f((plus.tvs[k] - minus.tvs[k]) / (2 * h))}`),
    );
    note(`  E: ${f(minus.E)} − ${f(ne.E)} − ${f(plus.E)}; failed ${minus.failed}, ${plus.failed}`);

    note(`\nsteps (M + μ diag M) δ = rhs: true E (linearized E), failed warm starts, smallest width`);
    for (const mu of [0, 1e-2, 1, 1e2, 1e4]) {
      const { delta, predicted } = dampedStep(ne, mu);
      note(`μ = ${mu}: |δ| ${f(norm(delta))}, quadratic model's E at t = 1: ${f(predicted)}`);
      for (const t of [1, 0.1, 0.01]) {
        const x = ne.at(axpy(c1, t, delta));
        let lin = 0,
          tru = 0;
        R.forEach((r, k) => {
          lin += tv0[k] + r.predicted(delta, t);
          tru += x.tvs[k];
        });
        const Elin = x.E === undefined ? undefined : x.E + (lin - tru) / R.length;
        note(`  t = ${t}: E ${f(x.E)} (${f(Elin)}), failed ${x.failed}, smallest width ${f(x.wLow)}`);
        const cells = R.map((r, k) => `${idx[k]}: ${f(x.tvs[k] - tv0[k])}/${f(r.predicted(delta, t))}`);
        note(`    ΔTV true/linearized by view: ${cells.join("  ")}`);
      }
    }
  }, 7200000);
});
