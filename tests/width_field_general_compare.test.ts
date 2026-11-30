import { appendFileSync, mkdirSync, writeFileSync } from "fs";
import { resolve } from "path";
import { describe, it } from "vitest";
import { AmbientBasis } from "../src/widthfield/ambient";
import { radialImplicit } from "../src/widthfield/general/implicit";
import { surfaceMesh } from "../src/widthfield/general/mesh";
import { generalModel } from "../src/widthfield/general/solve_model";
import type { OutlineModel, ViewRows } from "../src/widthfield/model";
import { orthoView } from "../src/widthfield/outline";
import type { V3, WidthField } from "../src/widthfield/outline";
import { bandShapeCoeffs, ellipsoidSH } from "../src/widthfield/shapes";
import {
  dataTerm,
  dataWidths,
  gaussNewtonStep,
  SOLVE_DEFAULTS,
  solveWidthField,
} from "../src/widthfield/solve";
import type { SampledProblem, SolveProblem } from "../src/widthfield/solve";
import { supportModel } from "../src/widthfield/support_model";
import { hemisphereViews, sphereDirections } from "../src/widthfield/views";

/**
 * Diagnostic for the step 3 equivalence failure (`docs/plans/width-field-nonconvex.md`): at step
 * 5 of the prolate l6 solve the support and general models agree on E but their Gauss–Newton
 * steps do not (cosine 0.36, |δ| ratio 12). This compares them view by view: TV and Σ|r|, the
 * TV gradient from the rows, the slope of TV along each step (rows against central differences),
 * the IRLS curvature along each step, and the true E along both steps by both models.
 * Runs only with WF_COMPARE=1; writes out/width-field/nonconvex/step3/compare.txt.
 */

const RUN = !!process.env.WF_COMPARE;
const OUT = resolve(import.meta.dirname, "../out/width-field/nonconvex/step3");
const FILE = `${OUT}/compare.txt`;
const note = (s: string) => {
  console.log(s);
  appendFileSync(FILE, `${s}\n`);
};
const LAMBDA = 4.6e-5;
const paintVar: WidthField = ([x, y, z]) => 6 + 2 * Math.sin(x / 35) * Math.cos(y / 45) + z / 40;

/** A view's rows as functions: row values a·d, the linear term g·d, and the TV gradient. */
function rowsOf(rows: ViewRows, P: number) {
  const { r } = rows;
  const n = r.length;
  const absr = Array.from(r, Math.abs).sort((a, b) => a - b);
  const eps = Math.max(1e-3 * absr[n >> 1], 1e-30);
  const dot = (d: Float64Array) => {
    const out = new Float64Array(n);
    if (rows.dense) {
      const { A, cols } = rows.dense;
      const nc = cols.length;
      for (let i = 0; i < n; i++) for (let a = 0; a < nc; a++) out[i] += A[i * nc + a] * d[cols[a]];
    }
    if (rows.sparse) {
      const { ptr, ids, val } = rows.sparse;
      for (let i = 0; i < n; i++) for (let a = ptr[i]; a < ptr[i + 1]; a++) out[i] += val[a] * d[ids[a]];
    }
    return out;
  };
  const lin = (d: Float64Array) => {
    let s = 0;
    if (rows.linear)
      for (let k = 0; k < rows.linear.ids.length; k++) s += rows.linear.val[k] * d[rows.linear.ids[k]];
    return s;
  };
  const grad = new Float64Array(P);
  const unit = new Float64Array(P);
  for (let j = 0; j < P; j++) {
    unit.fill(0);
    unit[j] = 1;
    const ad = dot(unit);
    let g = lin(unit);
    for (let i = 0; i < n; i++) g += Math.sign(r[i]) * ad[i];
    grad[j] = g;
  }
  let sumR = 0;
  for (const x of r) sumR += Math.abs(x);
  /** The linearized TV change at c + t d, and the IRLS curvature Σ u (a·d)². */
  const predicted = (d: Float64Array, t: number) => {
    const ad = dot(d);
    let s = t * lin(d);
    for (let i = 0; i < n; i++) s += Math.abs(r[i] + t * ad[i]) - Math.abs(r[i]);
    return s;
  };
  const curvature = (d: Float64Array) => {
    const ad = dot(d);
    let s = 0;
    for (let i = 0; i < n; i++) s += ad[i] ** 2 / (Math.abs(r[i]) + eps);
    return s;
  };
  return { n, eps, sumR, grad, slope: (d: Float64Array) => predicted(d, 1e-9) / 1e-9, predicted, curvature };
}

const norm = (a: Float64Array) => Math.sqrt(a.reduce((s, x) => s + x * x, 0));
const cosine = (a: Float64Array, b: Float64Array) =>
  a.reduce((s, x, j) => s + x * b[j], 0) / (norm(a) * norm(b));
const axpy = (c: Float64Array, t: number, d: Float64Array) => c.map((x, j) => x + t * d[j]);
const f = (x: number) => x.toExponential(4);

describe.skipIf(!RUN)("general solve: compare the models' linearizations at step 5 (prolate l6)", () => {
  it("writes the per-view comparison", () => {
    mkdirSync(OUT, { recursive: true });
    writeFileSync(FILE, "");
    // the same problem and options as the equivalence test
    const e = ellipsoidSH([2, 1, 1], 0.0096, bandShapeCoeffs(6, 1));
    const A = new AmbientBasis(e.shape, 60);
    const views = hemisphereViews(8).map((d) => orthoView(d));
    const dataDirs = sphereDirections(2000);
    const problem: SolveProblem = { shape: e.shape, paint: paintVar, views, dataDirs };
    const opts = {
      L: 0,
      basis: A,
      lambda: LAMBDA,
      derivatives: "local" as const,
      tailTol: 1e-8,
      start: A.fit(paintVar),
      ridge: 1e-8,
      damping: 1e-10,
      minN: 1024,
      tolE: 1e-6,
      tolStep: 0,
      maxIter: 5,
      activeSet: true,
      lm: true,
      keepIterates: true,
    };
    const t0 = performance.now();
    const sol = solveWidthField(problem, opts);
    const c5 = sol.iterates![5];
    note(
      `support solve to step 5: E ${f(sol.history[0].E)} → ${f(sol.history[5]?.E ?? sol.E)} (${((performance.now() - t0) / 1000).toFixed(0)} s)`,
    );
    const surf = radialImplicit(e.spec);
    const meshes = [surfaceMesh(surf).mesh];
    const pts: V3[] = dataDirs.map((d) => {
      const r = e.shape(d);
      return [d[0] * r, d[1] * r, d[2] * r];
    });
    const general: SampledProblem = {
      paint: paintVar,
      views,
      samples: { p: pts, weight: pts.map(() => 1) },
      model: (basis) => generalModel({ surfaces: [surf], meshes, basis: basis as AmbientBasis }),
    };
    const P = A.P;
    // E's data and ridge terms, as `setup` in solve.ts builds them
    const data = dataTerm(problem, A, false);
    let meanDiag = 0;
    for (let a = 0; a < P; a++) meanDiag += (2 * LAMBDA * data.BtB[a * P + a]) / data.W / P;
    const ridge = opts.ridge * meanDiag;
    const rest = (c: Float64Array) => {
      const w = dataWidths(data, c);
      let d = 0,
        rg = 0;
      for (let s = 0; s < data.S; s++) d += (w[s] - data.paint[s]) ** 2;
      for (let a = 0; a < P; a++) rg += ridge * (c[a] - opts.start[a]) ** 2;
      return (LAMBDA * d) / data.W + rg;
    };

    const gs = gaussNewtonStep(problem, { ...opts, minN: 4096, maxN: 4096 }, c5);
    const gg = gaussNewtonStep(general, opts, c5);
    note(
      `Gauss–Newton steps: cosine ${cosine(gs.delta, gg.delta).toFixed(6)}, |δ| support ${f(norm(gs.delta))}, general ${f(norm(gg.delta))}; predicted E support ${f(gs.predicted)}, general ${f(gg.predicted)}; E at c5 ${f(gs.E)}, ${f(gg.E)}`,
    );

    const opt = { ...SOLVE_DEFAULTS, ...opts, minN: 4096, maxN: 4096 };
    const models: [string, OutlineModel][] = [
      [
        "support",
        supportModel({ ...opt, shape: e.shape, basis: A, startN: 4096, maxN: 4096 }) as OutlineModel,
      ],
      ["general", generalModel({ surfaces: [surf], meshes, basis: A }) as OutlineModel],
    ];
    const dirs: [string, Float64Array][] = [
      ["δ support", gs.delta],
      ["δ general", gg.delta],
    ];
    // a central-difference step that moves the widths at the data points by at most 0.01 px
    const hOf = (d: Float64Array) => {
      const w = dataWidths(data, d);
      let m = 0;
      for (const x of w) m = Math.max(m, Math.abs(x));
      return 0.01 / m;
    };
    const ts = [0.25, 0.5, 1];
    const grads: Float64Array[][] = [];
    const trueTV: Record<string, number[][]> = {};
    const linTV: Record<string, number[][]> = {};
    for (const [name, model] of models) {
      const tm = performance.now();
      const fc = model.field(c5);
      const states = views.map((v) => model.start(fc, v));
      const at = (c: Float64Array) => {
        const fd = model.field(c);
        return states.map((s, k) => {
          const w = s && (model.warm(fd, s) ?? model.start(fd, views[k]));
          return w ? model.tv(w) : NaN;
        });
      };
      const R = states.map((s) => (s ? rowsOf(model.linearize(s), P) : undefined));
      grads.push(R.map((x) => x?.grad ?? new Float64Array(P)));
      note(`\n== ${name} model ==`);
      states.forEach((s, k) => {
        const x = R[k];
        if (!s || !x) return note(`view ${k}: invalid at c5`);
        note(
          `view ${k}: TV ${f(model.tv(s))}, Σ|r| ${f(x.sumR)}, ${x.n} rows, ε ${f(x.eps)}, |∇TV| ${f(norm(x.grad))}`,
        );
      });
      for (const [dn, d] of dirs) {
        const h = hOf(d);
        const plus = at(axpy(c5, h, d)),
          minus = at(axpy(c5, -h, d));
        note(`slope of TV along ${dn} (h = ${f(h)}): rows / central difference; IRLS curvature δᵀMδ`);
        states.forEach((s, k) => {
          const x = R[k];
          if (!s || !x) return;
          const fd = (plus[k] - minus[k]) / (2 * h);
          note(`  view ${k}: ${f(x.slope(d))} / ${f(fd)}; ${f(x.curvature(d))}`);
        });
        trueTV[`${name} ${dn}`] = ts.map((t) => at(axpy(c5, t, d)));
        linTV[`${name} ${dn}`] = ts.map((t) =>
          states.map((s, k) => (R[k] ? model.tv(s!) + R[k]!.predicted(d, t) : NaN)),
        );
      }
      note(`(${name}: ${((performance.now() - tm) / 1000).toFixed(0)} s)`);
    }

    note(`\n== the two models' TV gradients, per view ==`);
    views.forEach((_, k) =>
      note(
        `view ${k}: cosine ${cosine(grads[0][k], grads[1][k]).toFixed(6)}, |∇| ratio general/support ${(norm(grads[1][k]) / norm(grads[0][k])).toFixed(4)}`,
      ),
    );

    note(`\n== E along each step: true (linearized TV) by each model ==`);
    const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
    for (const [dn, d] of dirs)
      ts.forEach((t, i) => {
        const r = rest(axpy(c5, t, d));
        const cells = models.map(([name]) => {
          const key = `${name} ${dn}`;
          return `${name} ${f(mean(trueTV[key][i]) + r)} (${f(mean(linTV[key][i]) + r)})`;
        });
        note(`${dn}, t = ${t}: ${cells.join(", ")}`);
        models.forEach(([name]) => {
          const key = `${name} ${dn}`;
          const cells = views.map((_, k) => `${f(trueTV[key][i][k])}/${f(linTV[key][i][k])}`);
          note(`    ${name} per-view TV true/linearized: ${cells.join(" ")}`);
        });
      });
  }, 7200000);
});
