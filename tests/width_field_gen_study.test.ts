import { describe, it } from "vitest";
import { AtlasBasis } from "../src/widthfield/atlas";
import { basisField, shBasis } from "../src/widthfield/basis";
import { orthoView } from "../src/widthfield/outline";
import type { RadialShape, V3, WidthField } from "../src/widthfield/outline";
import { radialSH, randomShapeCoeffs } from "../src/widthfield/shapes";
import type { SolveProblem } from "../src/widthfield/solve";
import { hemisphereViews, rotatedViews, sphereDirections } from "../src/widthfield/views";
import { cachedCompare, cachedSolve, fmt, paired, pct, runStudy, store } from "./harness/study";

/**
 * The generalization rung's experiments (docs/plans/width-field-generalization.md, revisions).
 * G0 (the consistency sweep and its confirmation) runs with WF_STUDY containing "g0". Every TV
 * is the local estimator at a fixed N.
 * Logging and checkpoints (WF_OUT, WF_BUDGET_MIN) are in `tests/harness/study.ts`.
 */

const RHO = 100;
const LAMBDA = 4.6e-5;
const STUDY = process.env.WF_STUDY ?? "";
const m0Field: WidthField = ([x, y, z]) =>
  12 + (2 * (x ** 3 - 3 * x * y * y)) / RHO ** 3 + (8 * z) / RHO + (2 * x * z) / RHO ** 2;

function quad(R: Float64Array, c: Float64Array) {
  const P = c.length;
  let s = 0;
  for (let a = 0; a < P; a++) {
    let rc = 0;
    for (let b = 0; b < P; b++) rc += R[a * P + b] * c[b];
    s += c[a] * rc;
  }
  return s;
}

/** RMS of c − c₀ over the outermost ring of every chart grid, and over the rest. */
function ringDrift(A: AtlasBasis, c: Float64Array, c0: Float64Array) {
  const n = A.n;
  let s0 = 0,
    k0 = 0,
    s1 = 0,
    k1 = 0;
  for (let k = 0; k < 6; k++) {
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const a = k * n * n + i * n + j;
        const d = (c[a] - c0[a]) ** 2;
        if (i === 0 || j === 0 || i === n - 1 || j === n - 1) {
          s0 += d;
          k0++;
        } else {
          s1 += d;
          k1++;
        }
      }
    }
  }
  return { ring: Math.sqrt(s0 / k0), interior: Math.sqrt(s1 / k1) };
}

describe("generalization rung study", () => {
  const views = hemisphereViews(32).map((d) => orthoView(d));
  const dataDirs = sphereDirections(2000);
  const val = rotatedViews(24, 11).map((d) => orthoView(d));
  const held = rotatedViews(24, 7).map((d) => orthoView(d));
  const surfaceMean = (shape: RadialShape, f: WidthField) => {
    let s = 0;
    for (const d of dataDirs) {
      const r = shape(d);
      s += f([d[0] * r, d[1] * r, d[2] * r] as V3);
    }
    return s / dataDirs.length;
  };

  const atlases = new Map<number, { A: AtlasBasis; R: Float64Array; diag: number }>();
  const atlas = (m: number) => {
    let e = atlases.get(m);
    if (!e) {
      const A = new AtlasBasis(m, 4);
      const { R } = A.consistencyPenalty(dataDirs);
      let diag = 0;
      for (let a = 0; a < A.P; a++) diag += R[a * A.P + a] / A.P;
      e = { A, R, diag };
      atlases.set(m, e);
    }
    return e;
  };

  /** An atlas solve with R4's settings and consistency weight κλ; `key` names the case. */
  const solveAtlas = (key: string, problem: SolveProblem, m: number, kappa: number) => {
    const { A, R, diag } = atlas(m);
    const start = A.fitPerChart(problem.shape, problem.paint);
    const name = `${key}-m${m}-k${kappa.toExponential(0)}`;
    const r = cachedSolve(name, problem, {
      L: 0,
      basis: A,
      lambda: LAMBDA,
      derivatives: "local",
      tailTol: 1e-8,
      start,
      penalty: { R, weight: kappa * LAMBDA },
      ridge: 1e-8,
      minN: 2 ** Math.ceil(Math.log2(51 * m)),
      tolE: 1e-6,
      tolStep: 0,
    });
    const drift = ringDrift(A, r.coeffs, start);
    store.log(
      `${name}: ${r.info}, consistency diag ${(kappa * LAMBDA * diag).toExponential(2)}, ` +
        `disagreement ${quad(R, r.coeffs).toExponential(2)} px², ` +
        `drift ring ${drift.ring.toFixed(2)} / interior ${drift.interior.toFixed(3)} px`,
    );
    return { field: basisField(A, r.coeffs) };
  };
  const solveSpectral = (key: string, problem: SolveProblem) => {
    const r = cachedSolve(`${key}-spec`, problem, { L: 8, lambda: LAMBDA });
    store.log(`${key}-spec: ${r.info}`);
    return basisField(shBasis(8), r.coeffs);
  };

  function g0() {
    // G0a: one case, κ sweep per m, judged on 24 validation views at N = 2048
    const shapeA = radialSH(RHO, 0.2, randomShapeCoeffs(2, 1));
    const probA = { shape: shapeA, paint: (() => 6) as WidthField, views, dataDirs };
    const specA = solveSpectral("e0.2-6px", probA);
    const sweep: [number, number[]][] = [
      [6, [1e3, 1e4, 1e5, 1e6]],
      [12, [1e4, 1e5, 1e6]],
    ];
    const chosen = new Map<number, number>();
    for (const [m, kappas] of sweep) {
      const runs = kappas.map((k) => solveAtlas("e0.2-6px", probA, m, k));
      const cmp = cachedCompare(`g0a-val-m${m}`, shapeA, [specA, ...runs.map((r) => r.field)], val, 2048);
      kappas.forEach((k, i) => {
        const r = paired(cmp.perView, i + 1);
        store.log(
          `G0a m ${m} κ ${k.toExponential(0)}: validation ${fmt(cmp.meanTV[i + 1])} ` +
            `(spectral ${fmt(cmp.meanTV[0])}), paired ratio ${pct(r.mean)} ± ${(r.se * 100).toFixed(1)}% ` +
            `on ${cmp.valid} views`,
        );
      });
      const best = Math.min(...cmp.meanTV.slice(1));
      const i = cmp.meanTV.slice(1).findIndex((v) => v <= best * 1.01);
      chosen.set(m, kappas[i]);
      store.log(`G0a m ${m}: chose κ = ${kappas[i].toExponential(0)}`);
    }

    // G0b: the chosen κ on all four cases; held-out at N = 4096, the gap on 16 of the solve views
    const solveSub = views.filter((_, i) => i % 2 === 0);
    const rows: string[] = [];
    for (const eps of [0.1, 0.2]) {
      const shape = radialSH(RHO, eps, randomShapeCoeffs(2, 1));
      for (const [name, paint] of [
        ["6px", (() => 6) as WidthField],
        ["m0", m0Field],
      ] as const) {
        const problem = { shape, paint, views, dataDirs };
        // the G0a case's solves are found in the store under the same keys
        const key = `e${eps}-${name}`;
        const spec = solveSpectral(key, problem);
        const solved = [6, 12].map((m) => solveAtlas(key, problem, m, chosen.get(m)!));
        const mean = surfaceMean(shape, paint);
        const fields = [spec, () => mean, ...solved.map((s) => s.field)];
        const h = cachedCompare(`g0b-held-${key}`, shape, fields, held, 4096);
        const sv = cachedCompare(`g0b-solve-${key}`, shape, [spec, ...solved.map((s) => s.field)], solveSub, 4096);
        const r6 = paired(h.perView, 2),
          r12 = paired(h.perView, 3);
        rows.push(
          `| ${eps} | ${name} | ${fmt(h.meanTV[1])} | ${fmt(h.meanTV[0])} | ` +
            `${fmt(h.meanTV[2])} (${pct(h.meanTV[2] / h.meanTV[0])}, paired ${pct(r6.mean)} ± ${(r6.se * 100).toFixed(1)}%) | ` +
            `${fmt(h.meanTV[3])} (${pct(h.meanTV[3] / h.meanTV[0])}, paired ${pct(r12.mean)} ± ${(r12.se * 100).toFixed(1)}%) | ` +
            `${sv.meanTV.map(fmt).join(" / ")} | ${h.valid} / ${sv.valid} |`,
        );
        store.log(rows.at(-1)!);
      }
    }
    store.log(
      [
        `G0b | ε | paint | constant | spectral L8 | atlas m 6 (κ ${chosen.get(6)!.toExponential(0)}) | ` +
          `atlas m 12 (κ ${chosen.get(12)!.toExponential(0)}) | solve views: spec / m6 / m12 | views held / solve |`,
        ...rows,
      ].join("\n"),
    );
  }

  it.runIf(STUDY.includes("g0"))(
    "G0: consistency sweep, then confirmation on all four cases",
    () => runStudy(g0),
    16 * 3600 * 1000,
  );
});
