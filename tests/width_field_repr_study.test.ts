import { describe, it } from "vitest";
import { AtlasBasis } from "../src/widthfield/atlas";
import { basisField, shBasis } from "../src/widthfield/basis";
import type { Basis } from "../src/widthfield/basis";
import { orthoView } from "../src/widthfield/outline";
import type { RadialShape, V3, WidthField } from "../src/widthfield/outline";
import { shCount, shIndex } from "../src/widthfield/sh";
import { radialSH, randomShapeCoeffs } from "../src/widthfield/shapes";
import {
  choleskySolve,
  compareFields,
  dataTerm,
  SOLVE_DEFAULTS,
  solveWidthField,
} from "../src/widthfield/solve";
import { VertexBasis } from "../src/widthfield/vertexfield";
import { hemisphereViews, rng, rotatedViews, sphereDirections } from "../src/widthfield/views";

/**
 * The representation rung's experiments (docs/plans/width-field-representation.md,
 * revisions). R3 runs with WF_STUDY containing "r3", R4 with "r4". Every TV is the local
 * estimator at a fixed N, the same for every field, so rows are comparable.
 */

const RHO = 100;
const LAMBDA = 4.6e-5;
const N_FIXED = 4096;
const EVAL = { ...SOLVE_DEFAULTS, derivatives: "local" as const, tailTol: 1e-8 };
const STUDY = process.env.WF_STUDY ?? "";

const m0Field: WidthField = ([x, y, z]) =>
  12 + (2 * (x ** 3 - 3 * x * y * y)) / RHO ** 3 + (8 * z) / RHO + (2 * x * z) / RHO ** 2;

/** 6 px plus a 1 px RMS degree-2 detail (the vertex rung's control). */
function lowField(): WidthField {
  const r = rng(41);
  const c = new Float64Array(shCount(2));
  let s2 = 0;
  for (let m = -2; m <= 2; m++) {
    c[shIndex(2, m)] = 2 * r() - 1;
    s2 += c[shIndex(2, m)] ** 2;
  }
  for (let m = -2; m <= 2; m++) c[shIndex(2, m)] *= Math.sqrt(4 * Math.PI) / Math.sqrt(s2);
  c[0] = 6 * Math.sqrt(4 * Math.PI);
  return basisField(shBasis(2), c);
}

const surfacePoint = (shape: RadialShape, d: V3): V3 => {
  const r = shape(d);
  return [d[0] * r, d[1] * r, d[2] * r];
};

function rmsDiff(shape: RadialShape, f: WidthField, g: WidthField, dirs: V3[]) {
  let s = 0;
  for (const d of dirs) {
    const p = surfacePoint(shape, d);
    s += (f(p) - g(p)) ** 2;
  }
  return Math.sqrt(s / dirs.length);
}

/** Least-squares projection onto a basis whose BᵀB is regular (Loop). */
function lsq(shape: RadialShape, f: WidthField, basis: Basis, dataDirs: V3[]) {
  return dataTerm({ shape, paint: f, views: [], dataDirs }, basis).project!;
}

/**
 * Joint least squares on the atlas with the consistency penalty:
 * min mean_s (Bc − f)² + κ cᵀRc + ridge · d̄ · ‖c − c₀‖², c₀ the per-chart fit.
 */
function jointAtlasFit(
  shape: RadialShape,
  f: WidthField,
  A: AtlasBasis,
  dataDirs: V3[],
  R: Float64Array,
  kappa: number,
) {
  const data = dataTerm({ shape, paint: f, views: [], dataDirs }, A, false);
  const P = A.P,
    S = data.S;
  const c0 = A.fitPerChart(shape, f);
  const M = new Float64Array(P * P),
    b = new Float64Array(P);
  let diag = 0;
  for (let a = 0; a < P; a++) diag += data.BtB[a * P + a] / S / P;
  for (let i = 0; i < P * P; i++) M[i] = data.BtB[i] / S + kappa * R[i];
  for (let s = 0; s < S; s++) {
    const { ids, w } = data.rows[s];
    for (let k = 0; k < ids.length; k++) b[ids[k]] += (w[k] * data.paint[s]) / S;
  }
  for (let a = 0; a < P; a++) {
    M[a * P + a] += 1e-8 * diag;
    b[a] += 1e-8 * diag * c0[a];
  }
  return choleskySolve(M, b, P);
}

/** Least-squares slope of log(y) against log(x). */
function slope(x: number[], y: number[]) {
  const lx = x.map(Math.log),
    ly = y.map(Math.log);
  const mx = lx.reduce((a, b) => a + b) / lx.length,
    my = ly.reduce((a, b) => a + b) / ly.length;
  let num = 0,
    den = 0;
  lx.forEach((v, i) => {
    num += (v - mx) * (ly[i] - my);
    den += (v - mx) ** 2;
  });
  return num / den;
}

const fmt = (x: number) => x.toExponential(2);

describe("representation rung study", () => {
  const views = hemisphereViews(32).map((d) => orthoView(d));
  const dataDirs = sphereDirections(2000);
  const heldDirs = (() => {
    const h = rotatedViews(1500, 3);
    return [...h, ...h.map((d): V3 => [-d[0], -d[1], -d[2]])];
  })();

  it.runIf(STUDY.includes("r3"))(
    "R3: projections against resolution at fixed N",
    () => {
      // 12 of the 24 held-out views: a fixed-N comparison costs about 6 s per field and view
      const held = rotatedViews(24, 7)
        .map((d) => orthoView(d))
        .filter((_, i) => i % 2 === 0);
      const quartic = [3, 6, 12, 24],
        cubic = [6, 12, 24];
      const rows: string[] = [];
      let finest: { shape: RadialShape; fields: WidthField[] } | undefined;
      for (const eps of [0.1, 0.2]) {
        const shape = radialSH(RHO, eps, randomShapeCoeffs(2, 1));
        const spec = (paint: WidthField) =>
          basisField(
            shBasis(8),
            solveWidthField({ shape, paint, views, dataDirs }, { L: 8, lambda: LAMBDA }).coeffs,
          );
        const sources: [string, WidthField][] = [
          ["degree 2", lowField()],
          ["M0 field", m0Field],
          ["spectral, 6 px", spec(() => 6)],
          ["spectral, M0", spec(m0Field)],
        ];
        const loops = [2, 3].map((l) => new VertexBasis(shape, l));
        for (const [name, src] of sources) {
          const t0 = performance.now();
          const fields: WidthField[] = [
            ...quartic.map((m) => {
              const A = new AtlasBasis(m, 4);
              return basisField(A, A.fitPerChart(shape, src));
            }),
            ...cubic.map((m) => {
              const A = new AtlasBasis(m, 3);
              return basisField(A, A.fitPerChart(shape, src));
            }),
            ...loops.map((b) => basisField(b, lsq(shape, src, b, dataDirs))),
          ];
          const cmp = compareFields(shape, [src, ...fields], held, EVAL, N_FIXED);
          const ratio = cmp.meanTV.slice(1).map((v) => v / cmp.meanTV[0]);
          const rms = fields.map((f) => rmsDiff(shape, src, f, heldDirs));
          const cell = (k: number) => `${rms[k].toExponential(1)} / ${ratio[k].toFixed(3)}`;
          const q = quartic.length;
          const sQ = slope(
            quartic.map((m) => 1 / m),
            ratio.slice(0, q).map((r) => Math.max(r - 1, 1e-6)),
          );
          const sC = slope(
            cubic.map((m) => 1 / m),
            ratio.slice(q, q + cubic.length).map((r) => Math.max(r - 1, 1e-6)),
          );
          rows.push(
            `| ${eps} | ${name} | ${fmt(cmp.meanTV[0])} | ` +
              fields.map((_, k) => cell(k)).join(" | ") +
              ` | ${sQ.toFixed(2)} | ${sC.toFixed(2)} | ${cmp.valid} | ${((performance.now() - t0) / 60000).toFixed(0)} |`,
          );
          console.log(rows.at(-1));
          if (eps === 0.1 && name === "spectral, M0") {
            finest = { shape, fields: [src, fields[q - 1], fields[q + cubic.length - 1]] };
          }
        }
      }
      console.log(
        [
          "R3 | ε | source | source TV | quartic m = " +
            quartic.join(", ") +
            " | cubic m = " +
            cubic.join(", ") +
            " | Loop L2, L3 | slope quartic | slope cubic | views | min |",
          ...rows,
        ].join("\n"),
      );
      // convergence in N for the finest quartic and cubic
      const conv = held.slice(0, 4);
      for (const N of [N_FIXED, 2 * N_FIXED]) {
        const c = compareFields(finest!.shape, finest!.fields, conv, EVAL, N);
        console.log(
          `convergence N = ${N}: quartic m = 24 ratio ${(c.meanTV[1] / c.meanTV[0]).toFixed(4)}, ` +
            `cubic m = 24 ratio ${(c.meanTV[2] / c.meanTV[0]).toFixed(4)} (${c.valid} views)`,
        );
      }
    },
    12 * 3600 * 1000,
  );

  it.runIf(STUDY.includes("r4"))(
    "R4: quartic atlas solves",
    () => {
      const held = rotatedViews(24, 7).map((d) => orthoView(d));
      const ms = [6, 12];
      // κ: the smallest whose joint fit's TV ratio is within 1% of the per-chart fit's
      const shape1 = radialSH(RHO, 0.1, randomShapeCoeffs(2, 1));
      const kappaOf = new Map<number, number>();
      const pick = held.filter((_, i) => i % 2 === 0);
      for (const m of ms) {
        const A = new AtlasBasis(m, 4);
        const { R } = A.consistencyPenalty(dataDirs);
        const per = basisField(A, A.fitPerChart(shape1, m0Field));
        const kappas = [0.1, 1, 10];
        const joints = kappas.map((k) => basisField(A, jointAtlasFit(shape1, m0Field, A, dataDirs, R, k)));
        const cmp = compareFields(shape1, [m0Field, per, ...joints], pick, EVAL, N_FIXED);
        const r = cmp.meanTV.map((v) => v / cmp.meanTV[0]);
        const k = kappas.findIndex((_, i) => r[2 + i] <= r[1] * 1.01);
        kappaOf.set(m, k < 0 ? 10 : kappas[k]);
        console.log(
          `κ for m = ${m}: per-chart ratio ${r[1].toFixed(4)}, joint ` +
            kappas.map((kk, i) => `κ ${kk}: ${r[2 + i].toFixed(4)}`).join(", ") +
            ` → κ = ${kappaOf.get(m)}`,
        );
      }
      const rows: string[] = [];
      for (const eps of [0.1, 0.2]) {
        const shape = radialSH(RHO, eps, randomShapeCoeffs(2, 1));
        for (const [name, paint] of [
          ["6 px", (() => 6) as WidthField],
          ["M0 field", m0Field],
        ] as const) {
          const problem = { shape, paint, views, dataDirs };
          const spec = basisField(shBasis(8), solveWidthField(problem, { L: 8, lambda: LAMBDA }).coeffs);
          let mean = 0;
          for (const d of dataDirs) mean += paint(surfacePoint(shape, d));
          mean /= dataDirs.length;
          const solved: WidthField[] = [];
          const info: string[] = [];
          for (const m of ms) {
            const t0 = performance.now();
            const A = new AtlasBasis(m, 4);
            const { R } = A.consistencyPenalty(dataDirs);
            const minN = 2 ** Math.ceil(Math.log2(51 * m));
            const r = solveWidthField(problem, {
              L: 0,
              basis: A,
              lambda: LAMBDA,
              derivatives: "local",
              tailTol: 1e-8,
              start: A.fitPerChart(shape, paint),
              penalty: { R, weight: kappaOf.get(m)! * LAMBDA },
              ridge: 1e-8,
              minN,
              tolE: 1e-6,
              tolStep: 0,
            });
            solved.push(basisField(A, r.coeffs));
            info.push(
              `m ${m}: ${r.iterations} steps, ${r.stop}, solve-view TV ${fmt(r.tv)} at N ${minN}, ` +
                `${r.dropped.length} dropped, ${((performance.now() - t0) / 60000).toFixed(1)} min`,
            );
            console.log(`ε ${eps} ${name}: ${info.at(-1)}`);
          }
          const fields = [() => mean, spec, ...solved];
          const cmp = compareFields(shape, fields, held, EVAL, N_FIXED);
          const sv = compareFields(shape, fields, views, EVAL, N_FIXED);
          const pct = (v: number) => `${((v / cmp.meanTV[0] - 1) * 100).toFixed(0)}%`;
          rows.push(
            `| ${eps} | ${name} | ${fmt(cmp.meanTV[0])} | ${fmt(cmp.meanTV[1])} (${pct(cmp.meanTV[1])}) | ` +
              `${fmt(cmp.meanTV[2])} (${pct(cmp.meanTV[2])}) | ${fmt(cmp.meanTV[3])} (${pct(cmp.meanTV[3])}) | ` +
              `${sv.meanTV.map(fmt).join(" / ")} | ${cmp.valid} | ${info.join("; ")} |`,
          );
          console.log(rows.at(-1));
        }
      }
      console.log(
        [
          "R4 | ε | paint | constant | spectral L8 | quartic m 6 | quartic m 12 | solve views: const / spec / m6 / m12 | views | runs |",
          ...rows,
        ].join("\n"),
      );
    },
    12 * 3600 * 1000,
  );
});
