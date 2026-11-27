import { describe, it } from "vitest";
import { AmbientBasis } from "../src/widthfield/ambient";
import { AtlasBasis } from "../src/widthfield/atlas";
import { basisField, shBasis } from "../src/widthfield/basis";
import { orthoView } from "../src/widthfield/outline";
import type { RadialShape, V3, WidthField } from "../src/widthfield/outline";
import { radialSH, randomShapeCoeffs } from "../src/widthfield/shapes";
import type { SolveProblem } from "../src/widthfield/solve";
import { hemisphereViews, rotatedViews, sphereDirections } from "../src/widthfield/views";
import { cachedCompare, cachedSolve, fmt, paired, pairedRatios, pct, readStore, runStudy, store } from "./harness/study";

/**
 * The single-valued-field rung's experiments (docs/plans/width-field-tied.md, revisions): the
 * atlas with a dense consistency penalty at high κ, against the ambient spline. T2 runs with
 * WF_STUDY containing "t2" and needs WF_G0 = the G0 run's WF_OUT directory, whose spectral and
 * κ = 1e6 atlas solves it reuses. Logging and checkpoints (WF_OUT, WF_BUDGET_MIN) are in
 * `tests/harness/study.ts`.
 */

const RHO = 100;
const LAMBDA = 4.6e-5;
const STUDY = process.env.WF_STUDY ?? "";
const MAX_ITER = 100;

const m0Field: WidthField = ([x, y, z]) =>
  12 + (2 * (x ** 3 - 3 * x * y * y)) / RHO ** 3 + (8 * z) / RHO + (2 * x * z) / RHO ** 2;

function quad(R: Float64Array, c: ArrayLike<number>) {
  const P = c.length;
  let s = 0;
  for (let a = 0; a < P; a++) {
    let rc = 0;
    for (let b = 0; b < P; b++) rc += R[a * P + b] * c[b];
    s += c[a] * rc;
  }
  return s;
}

describe("single-valued field study", () => {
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

  // the m = 12 atlas with its consistency matrix on 20000 directions, and G0's on 2000
  let atlasCache: { A: AtlasBasis; R: Float64Array; Rsparse: Float64Array } | undefined;
  const atlas = () =>
    (atlasCache ??= (() => {
      const A = new AtlasBasis(12, 4);
      return {
        A,
        R: A.consistencyPenalty(sphereDirections(20000)).R,
        Rsparse: A.consistencyPenalty(dataDirs).R,
      };
    })());

  const solveAtlas = (key: string, problem: SolveProblem, kappa: number) => {
    const { A, R, Rsparse } = atlas();
    const name = `${key}-atlas-k${kappa.toExponential(0)}`;
    const r = cachedSolve(name, problem, {
      L: 0,
      basis: A,
      lambda: LAMBDA,
      derivatives: "local",
      tailTol: 1e-8,
      start: A.fitPerChart(problem.shape, problem.paint),
      penalty: { R, weight: kappa * LAMBDA },
      ridge: 1e-8,
      minN: 1024,
      tolE: 1e-6,
      tolStep: 0,
      maxIter: MAX_ITER,
    });
    store.log(
      `${name}: ${r.info}, disagreement ${quad(R, r.coeffs).toExponential(2)} px² dense / ` +
        `${quad(Rsparse, r.coeffs).toExponential(2)} on 2000 directions`,
    );
    return basisField(A, r.coeffs);
  };

  const ambients = new Map<string, AmbientBasis>();
  const solveAmbient = (key: string, problem: SolveProblem, h: number) => {
    const ak = `${key}-${h}`;
    let A = ambients.get(ak);
    if (!A) ambients.set(ak, (A = new AmbientBasis(problem.shape, h)));
    const name = `${key}-ambient-h${h}`;
    // the solve N per view, at the samples per knot interval of the atlas at m = 12, N = 1024
    const minN = 2 ** Math.ceil(Math.log2((27 * 2 * Math.PI * RHO) / h));
    const r = cachedSolve(name, problem, {
      L: 0,
      basis: A,
      lambda: LAMBDA,
      derivatives: "local",
      tailTol: 1e-8,
      start: A.fit(problem.paint),
      ridge: 1e-8,
      damping: 1e-10,
      minN,
      tolE: 1e-6,
      tolStep: 0,
      maxIter: MAX_ITER,
    });
    store.log(`${name}: P ${A.P}, ${r.info}`);
    return basisField(A, r.coeffs);
  };

  function t2() {
    const g0Dir = process.env.WF_G0;
    if (!g0Dir) throw new Error("WF_G0 must name the G0 run's WF_OUT directory");
    const g0 = readStore(g0Dir);
    const g0Coeffs = (k: string) => {
      const v = g0.get<{ coeffs: number[] }>(k);
      if (!v) throw new Error(`G0 checkpoint ${k} is missing`);
      return Float64Array.from(v.coeffs);
    };

    // T2a: one case; κ and h chosen on 24 validation views at N = 2048
    const shapeA = radialSH(RHO, 0.2, randomShapeCoeffs(2, 1));
    const probA = { shape: shapeA, paint: (() => 6) as WidthField, views, dataDirs };
    const specA = basisField(shBasis(8), g0Coeffs("e0.2-6px-spec"));
    const kappas = [1e6, 1e7, 1e8],
      hs = [60, 45, 33];
    const choose = (label: string, opts: number[], fields: WidthField[], better: (i: number, j: number) => boolean) => {
      const cmp = cachedCompare(`t2a-val-${label}`, shapeA, [specA, ...fields], val, 2048);
      opts.forEach((o, i) => {
        const r = paired(cmp.perView, i + 1);
        store.log(
          `T2a ${label} ${o}: validation ${fmt(cmp.meanTV[i + 1])} (spectral ${fmt(cmp.meanTV[0])}), ` +
            `paired ${pct(r.mean)} ± ${(r.se * 100).toFixed(1)}% on ${cmp.valid} views`,
        );
      });
      const best = Math.min(...cmp.meanTV.slice(1));
      // within 1% of the best, the preferred option (smaller κ, larger h)
      let pick = -1;
      opts.forEach((_, i) => {
        if (cmp.meanTV[i + 1] <= best * 1.01 && (pick < 0 || better(i, pick))) pick = i;
      });
      store.log(`T2a ${label}: chose ${opts[pick]}`);
      return opts[pick];
    };
    // the ambient sweep first: it is new, so a short trial run exercises it
    const h = choose(
      "ambient-h",
      hs,
      hs.map((x) => solveAmbient("e0.2-6px", probA, x)),
      (i, j) => hs[i] > hs[j],
    );
    const kappa = choose(
      "atlas-kappa",
      kappas,
      kappas.map((k) => solveAtlas("e0.2-6px", probA, k)),
      (i, j) => kappas[i] < kappas[j],
    );

    // T2b: all four cases; held-out at N = 4096, the gap on 16 of the solve views
    const solveSub = views.filter((_, i) => i % 2 === 0);
    const rows: string[] = [];
    const pooled: number[] = [],
      pooledAtlas: number[] = [];
    for (const eps of [0.1, 0.2]) {
      const shape = radialSH(RHO, eps, randomShapeCoeffs(2, 1));
      for (const [name, paint] of [
        ["6px", (() => 6) as WidthField],
        ["m0", m0Field],
      ] as const) {
        const problem = { shape, paint, views, dataDirs };
        const key = `e${eps}-${name}`;
        const spec = basisField(shBasis(8), g0Coeffs(`${key}-spec`));
        const g0Atlas = basisField(atlas().A, g0Coeffs(`${key}-m12-k1e+6`));
        const at = solveAtlas(key, problem, kappa);
        const amb = solveAmbient(key, problem, h);
        const mean = surfaceMean(shape, paint);
        // fields: spectral, constant, G0's atlas, dense-R atlas, ambient
        const hc = cachedCompare(`t2b-held-${key}`, shape, [spec, () => mean, g0Atlas, at, amb], held, 4096);
        const sv = cachedCompare(`t2b-solve-${key}`, shape, [spec, at, amb], solveSub, 4096);
        const ra = paired(hc.perView, 3),
          rb = paired(hc.perView, 4);
        const ambVsAtlas = hc.perView[4].map((v, i) => v / hc.perView[3][i]);
        const atlasVsG0 = hc.perView[3].map((v, i) => v / hc.perView[2][i]);
        pooled.push(...ambVsAtlas);
        pooledAtlas.push(...atlasVsG0);
        const rab = pairedRatios(ambVsAtlas);
        rows.push(
          `| ${eps} | ${name} | ${fmt(hc.meanTV[1])} | ${fmt(hc.meanTV[0])} | ` +
            `${fmt(hc.meanTV[2])} (${pct(hc.meanTV[2] / hc.meanTV[0])}) | ` +
            `${fmt(hc.meanTV[3])} (${pct(hc.meanTV[3] / hc.meanTV[0])}; paired ${pct(ra.mean)} ± ${(ra.se * 100).toFixed(1)}%) | ` +
            `${fmt(hc.meanTV[4])} (${pct(hc.meanTV[4] / hc.meanTV[0])}; paired ${pct(rb.mean)} ± ${(rb.se * 100).toFixed(1)}%) | ` +
            `${pct(rab.mean)} ± ${(rab.se * 100).toFixed(1)}% | ${sv.meanTV.map(fmt).join(" / ")} | ${hc.valid} / ${sv.valid} |`,
        );
        store.log(rows.at(-1)!);
      }
    }
    const pa = pairedRatios(pooled),
      pg = pairedRatios(pooledAtlas);
    store.log(
      [
        `T2b | ε | paint | constant | spectral L8 | G0 atlas κ 1e6 | dense atlas κ ${kappa.toExponential(0)} | ` +
          `ambient h ${h} | ambient vs atlas | solve views: spec / atlas / ambient | views held / solve |`,
        ...rows,
        `pooled over ${pooled.length} views: ambient vs dense atlas ${pct(pa.mean)} ± ${(pa.se * 100).toFixed(2)}% ` +
          `(SD ${(pa.sd * 100).toFixed(1)}%); dense atlas vs G0 atlas ${pct(pg.mean)} ± ${(pg.se * 100).toFixed(2)}%`,
      ].join("\n"),
    );
  }

  it.runIf(STUDY.includes("t2"))("T2: dense-penalty atlas against the ambient spline", () => runStudy(t2), 24 * 3600 * 1000);
});
