import { describe, it } from "vitest";
import { AmbientBasis } from "../src/widthfield/ambient";
import { basisField, shBasis } from "../src/widthfield/basis";
import { orthoView } from "../src/widthfield/outline";
import type { RadialShape, V3, WidthField } from "../src/widthfield/outline";
import { gaussianCurvature, radialSH, randomShapeCoeffs } from "../src/widthfield/shapes";
import { dataTerm, solveWidthField } from "../src/widthfield/solve";
import type { SolveProblem } from "../src/widthfield/solve";
import { hemisphereViews, rotatedViews, sphereDirections } from "../src/widthfield/views";
import {
  cachedCompare,
  cachedSolve,
  fmt,
  pairedRatios,
  pct,
  readStore,
  runStudy,
  store,
  symEigenvalues,
} from "./harness/study";

/**
 * The ambient spline's spacing (docs/plans/width-field-spacing.md, revisions): S3 the
 * equivariance check, S1 the h sweep, S2 other shapes, S4 the λ sweep. Runs with WF_STUDY
 * containing "spacing"; needs WF_G0 and WF_T2, the G0 and T2 runs' WF_OUT directories, whose
 * seed-1 spectral and h = 60 solves it reuses.
 */

const LAMBDA = 4.6e-5;
const STUDY = process.env.WF_STUDY ?? "";
const HS = [60, 80, 100, 125];

const m0Field =
  (rho: number): WidthField =>
  ([x, y, z]) =>
    12 + (2 * (x ** 3 - 3 * x * y * y)) / rho ** 3 + (8 * z) / rho + (2 * x * z) / rho ** 2;

interface Case {
  seed: number;
  L: number;
  eps: number;
  paint: "6px" | "m0";
}
const caseKey = (c: Case) => `s${c.seed}-L${c.L}-e${c.eps}-${c.paint}`;

describe("ambient spacing study", () => {
  const views = hemisphereViews(32).map((d) => orthoView(d));
  const dataDirs = sphereDirections(2000);
  const val = rotatedViews(24, 11).map((d) => orthoView(d));
  const held = rotatedViews(24, 7).map((d) => orthoView(d));
  const solveSub = views.filter((_, i) => i % 2 === 0);

  const shapeOf = (c: Omit<Case, "paint">, rho = 100) => radialSH(rho, c.eps, randomShapeCoeffs(c.L, c.seed));
  const problemOf = (c: Case, rho = 100): SolveProblem => ({
    shape: shapeOf(c, rho),
    paint: c.paint === "6px" ? () => 6 : m0Field(rho),
    views,
    dataDirs,
  });

  const bases = new Map<string, AmbientBasis>();
  const basis = (shapeKey: string, shape: RadialShape, h: number) => {
    const k = `${shapeKey}-h${h}`;
    let A = bases.get(k);
    if (!A) bases.set(k, (A = new AmbientBasis(shape, h)));
    return A;
  };

  const ambientOpts = (
    A: AmbientBasis,
    problem: SolveProblem,
    rho: number,
    lambda: number,
    damping: number,
  ) => ({
    L: 0,
    basis: A,
    lambda,
    derivatives: "local" as const,
    tailTol: 1e-8,
    start: A.fit(problem.paint),
    ridge: 1e-8,
    damping,
    minN: 2 ** Math.ceil(Math.log2((27 * 2 * Math.PI * rho) / A.h)),
    tolE: 1e-6,
    tolStep: 0,
    maxIter: 100,
  });

  /** Eigenvalues of BᵀB/S above 1e-8 of the largest; saved, since the eigensolve is slow. */
  const effRank = (A: AmbientBasis, shapeKey: string) => {
    const k = `rank-${shapeKey}-h${A.h}`;
    let r = store.get<number>(k);
    if (r === undefined) {
      const d = dataTerm({ shape: A.radial(), paint: () => 6, views: [], dataDirs }, A, false);
      const ev = symEigenvalues(
        d.BtB.map((x) => x / d.S),
        A.P,
      );
      r = ev.filter((e) => e > 1e-8 * ev[0]).length;
      store.put(k, r);
    }
    return r;
  };

  function study() {
    const env = (name: string) => {
      const v = process.env[name];
      if (!v) throw new Error(`${name} must name a finished run's WF_OUT directory`);
      return readStore(v);
    };
    const g0 = env("WF_G0"),
      t2 = env("WF_T2");
    const reused = (st: ReturnType<typeof readStore>, k: string) => {
      const v = st.get<{ coeffs: number[] }>(k);
      if (!v) throw new Error(`checkpoint ${k} is missing`);
      return Float64Array.from(v.coeffs);
    };
    const base: Case = { seed: 1, L: 2, eps: 0.2, paint: "6px" };

    /** Solves keyed by case, λ and damping; seed 1's base case at λ₀ comes from G0 and T2. */
    const isBase = (c: Case, lambda: number) => caseKey(c) === caseKey(base) && lambda === LAMBDA;
    const lamTag = (lambda: number) => (lambda === LAMBDA ? "" : `-lam${lambda.toExponential(1)}`);
    const spectral = (c: Case, lambda = LAMBDA) => {
      if (isBase(c, lambda)) return basisField(shBasis(8), reused(g0, "e0.2-6px-spec"));
      const key = `${caseKey(c)}${lamTag(lambda)}-spec`;
      const r = cachedSolve(key, problemOf(c), { L: 8, lambda });
      store.log(`${key}: ${r.info}`);
      return basisField(shBasis(8), r.coeffs);
    };
    const ambient = (c: Case, h: number, lambda = LAMBDA, damping = 1e-10) => {
      const problem = problemOf(c);
      const sk = `s${c.seed}-L${c.L}-e${c.eps}`;
      const A = basis(sk, problem.shape, h);
      if (h === 60 && damping === 1e-10 && isBase(c, lambda))
        return basisField(A, reused(t2, "e0.2-6px-ambient-h60"));
      const key = `${caseKey(c)}${lamTag(lambda)}-ambient-h${h}${damping === 1e-10 ? "" : `-d${damping.toExponential(0)}`}`;
      const r = cachedSolve(key, problem, ambientOpts(A, problem, 100, lambda, damping));
      store.log(`${key}: P ${A.P}, rank ${effRank(A, sk)}, ${r.info}`);
      return basisField(A, r.coeffs);
    };

    /** Paired ratios of each field against field 0, per view. */
    const ratiosTo0 = (perView: number[][], k: number) => perView[k].map((v, i) => v / perView[0][i]);
    const summary = (r: number[]) => {
      const p = pairedRatios(r);
      return `${pct(p.mean)} ± ${(p.se * 100).toFixed(2)}%`;
    };

    /** Validation sweep over HS at one λ; returns the chosen h by the plan's rule. */
    const sweep = (label: string, lambda: number, extra: { name: string; field: WidthField }[] = []) => {
      const amb = HS.map((h) => ambient(base, h, lambda));
      const spec = spectral(base, lambda);
      const fields = [amb[0], ...amb.slice(1), spec, ...extra.map((e) => e.field)];
      const cmp = cachedCompare(`${label}-val`, problemOf(base).shape, fields, val, 2048);
      const means = fields.map((_, k) => pairedRatios(ratiosTo0(cmp.perView, k)).mean);
      HS.forEach((h, i) => {
        const A = basis("s1-L2-e0.2", problemOf(base).shape, h);
        store.log(
          `${label} h ${h} (P ${A.P}, rank ${effRank(A, "s1-L2-e0.2")}): validation ${fmt(cmp.meanTV[i])}, ` +
            `vs h 60 ${i ? summary(ratiosTo0(cmp.perView, i)) : "—"}`,
        );
      });
      store.log(
        `${label} spectral L8: ${fmt(cmp.meanTV[HS.length])}, vs h 60 ${summary(ratiosTo0(cmp.perView, HS.length))}`,
      );
      extra.forEach((e, j) => {
        const k = HS.length + 1 + j;
        store.log(`${label} ${e.name}: ${fmt(cmp.meanTV[k])}, vs h 60 ${summary(ratiosTo0(cmp.perView, k))}`);
      });
      return { cmp, means };
    };
    const choose = (means: number[], allowed: (h: number) => boolean) => {
      const ok = HS.map((h, i) => ({ h, m: means[i] })).filter((x) => allowed(x.h));
      const best = Math.min(...ok.map((x) => x.m));
      return Math.max(...ok.filter((x) => x.m <= best + 0.005).map((x) => x.h));
    };

    // S3: scale equivariance, 5 steps at ρ = 200 against ρ = 100
    const s3 = (rho: number, h: number, paint: number, lambda: number) => {
      const k = `s3-rho${rho}`;
      const done = store.get<{ E: number[]; tv: number[] }>(k);
      if (done) return done;
      const problem: SolveProblem = { shape: shapeOf(base, rho), paint: () => paint, views, dataDirs };
      const A = new AmbientBasis(problem.shape, h);
      const r = solveWidthField(problem, {
        ...ambientOpts(A, problem, rho, lambda, 1e-10),
        wMin: rho / 100,
        scale: rho,
        maxIter: 5,
      });
      const out = { E: r.history.map((s) => s.E), tv: r.history.map((s) => s.tv) };
      store.put(k, out);
      return out;
    };
    const a = s3(100, 60, 6, LAMBDA),
      b = s3(200, 120, 12, LAMBDA / 16);
    const dev = a.E.map((e, i) => Math.abs((4 * b.E[i]) / e - 1));
    const devTV = a.tv.map((t, i) => Math.abs((4 * b.tv[i]) / t - 1));
    store.log(
      `S3: ${a.E.length} / ${b.E.length} steps; max |4E₂₀₀/E₁₀₀ − 1| ${Math.max(...dev).toExponential(1)}, ` +
        `TV ${Math.max(...devTV).toExponential(1)}; E₁₀₀ ${a.E.map(fmt).join(" ")}`,
    );

    // S1: the h sweep, plus damping sensitivity at the largest h
    const hMax = HS.at(-1)!;
    const damp = [1e-12, 1e-8].map((d) => ({
      name: `h ${hMax} damping ${d.toExponential(0)}`,
      field: ambient(base, hMax, LAMBDA, d),
    }));
    const s1 = sweep("S1", LAMBDA, damp);
    const tvMax = s1.cmp.meanTV[HS.length - 1];
    const sens = damp.map((_, j) => Math.abs(s1.cmp.meanTV[HS.length + 1 + j] / tvMax - 1));
    const numerics = Math.max(...sens) > 0.003;
    store.log(
      `S1: damping moves h ${hMax} by ${sens.map((s) => (s * 100).toFixed(2) + "%").join(", ")}${numerics ? "; excluded" : ""}`,
    );
    const hS1 = choose(s1.means, (h) => !(numerics && h === hMax));
    store.log(`S1: chose h ${hS1}`);

    // S2: three more shapes, two paints each, held-out
    const shapes = [
      { seed: 2, L: 2, eps: 0.2 },
      { seed: 3, L: 2, eps: 0.2 },
      { seed: 1, L: 3, eps: 0.1 },
    ];
    let minK = Infinity;
    for (const d of dataDirs) minK = Math.min(minK, gaussianCurvature(shapeOf(shapes[2]), d as V3));
    if (minK <= 0) {
      shapes[2].eps = 0.08;
      store.log(`S2: L = 3 at ε = 0.1 is not convex (min K ${minK.toExponential(2)}); using ε = 0.08`);
    }
    const rows: string[] = [];
    const verdict: string[] = [];
    for (const sh of shapes) {
      const vsH60: number[] = [],
        vsSpec: number[] = [];
      for (const paint of ["6px", "m0"] as const) {
        const c: Case = { ...sh, paint };
        const pr = problemOf(c);
        const spec = spectral(c);
        const h60 = ambient(c, 60);
        const hs = hS1 === 60 ? [h60] : [h60, ambient(c, hS1)];
        let mean = 0;
        for (const d of dataDirs) {
          const r = pr.shape(d);
          mean += pr.paint([d[0] * r, d[1] * r, d[2] * r]) / dataDirs.length;
        }
        const hc = cachedCompare(`s2-held-${caseKey(c)}`, pr.shape, [spec, () => mean, ...hs], held, 4096);
        const sv = cachedCompare(`s2-solve-${caseKey(c)}`, pr.shape, [spec, ...hs], solveSub, 4096);
        const adopted = hs.length - 1 + 2;
        vsSpec.push(...ratiosTo0(hc.perView, adopted));
        if (hs.length > 1) vsH60.push(...hc.perView[3].map((v, i) => v / hc.perView[2][i]));
        const gap = (k: number) => pct(hc.meanTV[k] / sv.meanTV[k === 0 ? 0 : k - 1]);
        rows.push(
          `| ${caseKey(c)} | ${fmt(hc.meanTV[1])} | ${fmt(hc.meanTV[0])} | ` +
            hs
              .map(
                (_, j) => `${fmt(hc.meanTV[2 + j])} (vs spectral ${summary(ratiosTo0(hc.perView, 2 + j))})`,
              )
              .join(" | ") +
            ` | gap ${[0, ...hs.map((_, j) => 2 + j)].map(gap).join(" / ")} | ${hc.valid} / ${sv.valid} |`,
        );
        store.log(rows.at(-1)!);
      }
      const sk = `s${sh.seed}-L${sh.L}-e${sh.eps}`;
      verdict.push(
        `${sk}: h ${hS1} vs spectral ${summary(vsSpec)}` +
          (vsH60.length ? `, vs h 60 ${summary(vsH60)}` : ""),
      );
    }
    store.log(
      [
        `S2 | case | constant | spectral L8 | ambient h 60${hS1 === 60 ? "" : ` | ambient h ${hS1}`} | gap held/solve (spec / ambient…) | views held / solve |`,
        ...rows,
        ...verdict,
      ].join("\n"),
    );

    // S4: the λ sweep on the base case
    for (const lambda of [LAMBDA / 4, 4 * LAMBDA]) {
      const r = sweep(`S4 λ ${lambda.toExponential(2)}`, lambda);
      store.log(`S4 λ ${lambda.toExponential(2)}: chose h ${choose(r.means, () => true)}`);
    }
  }

  it.runIf(STUDY.includes("spacing"))(
    "the ambient spline's spacing",
    () => runStudy(study),
    48 * 3600 * 1000,
  );
});
