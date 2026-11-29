import { describe, it } from "vitest";
import { AmbientBasis } from "../src/widthfield/ambient";
import { basisField, shBasis } from "../src/widthfield/basis";
import type { Basis } from "../src/widthfield/basis";
import { orthoView } from "../src/widthfield/outline";
import type { RadialShape, V3, WidthField } from "../src/widthfield/outline";
import {
  bandShapeCoeffs,
  convexityBound,
  ellipsoidSH,
  gaussianCurvature,
  radialSH,
  randomShapeCoeffs,
} from "../src/widthfield/shapes";
import { dataTerm } from "../src/widthfield/solve";
import type { SolveProblem } from "../src/widthfield/solve";
import { hemisphereViews, rotatedViews, sphereDirections } from "../src/widthfield/views";
import {
  cachedCompare,
  cachedSolve,
  fmt,
  heldOutE,
  pairedRatios,
  pct,
  readStore,
  runStudy,
  store,
} from "./harness/study";
import type { SolveStats } from "./harness/study";

/**
 * Does the ambient spacing follow shape detail? (docs/plans/width-field-detail.md, revisions.)
 * R1 fits each shape's detail with each basis; R2 solves ellipsoids with band detail and
 * scores them on held-out E. Runs with WF_STUDY containing "detail". With WF_SP set to the
 * spacing run's WF_OUT, it first checks `heldOutE` against that run's re-scoring.
 */

const LAMBDA = 4.6e-5;
const STUDY = process.env.WF_STUDY ?? "";
const H_GLOBAL = 125;
const HS = [125, 60, 45];
const SPECTRAL = [12];
const FIT_HS = [33, 45, 60, 80, 100, 125];
const W_MIN = 1;

interface DetailShape {
  name: string;
  axes: V3;
  l: number;
}
const SHAPES: DetailShape[] = [
  { name: "prolate-l6", axes: [2, 1, 1], l: 6 },
  { name: "oblate-l6", axes: [1.6, 1.6, 0.8], l: 6 },
  { name: "prolate-l4", axes: [2, 1, 1], l: 4 },
];

const pm = (r: number[]) => {
  const p = pairedRatios(r);
  return `${pct(p.mean)} ± ${(p.se * 100).toFixed(2)}%`;
};

describe("width field detail study", () => {
  const views = hemisphereViews(32).map((d) => orthoView(d));
  const dataDirs = sphereDirections(2000);
  const held = rotatedViews(24, 7).map((d) => orthoView(d));
  const solveSub = views.filter((_, i) => i % 2 === 0);
  const fitTest = [...rotatedViews(3000, 9), ...rotatedViews(3000, 9).map((u): V3 => [-u[0], -u[1], -u[2]])];
  const dirOf = (p: V3): V3 => {
    const n = Math.hypot(p[0], p[1], p[2]);
    return [p[0] / n, p[1] / n, p[2] / n];
  };

  /** The shape at 0.8 of its convexity bound; the bound is saved, since bisection takes a while. */
  const build = (s: DetailShape) => {
    const coeffs = bandShapeCoeffs(s.l, 1);
    const make = (eps: number) => ellipsoidSH(s.axes, eps, coeffs);
    let bound = store.get<number>(`bound-${s.name}`);
    if (bound === undefined) {
      bound = convexityBound((e) => make(e).shape, 1e-3, 0.5);
      store.put(`bound-${s.name}`, bound);
    }
    return { ...make(0.8 * bound), eps: 0.8 * bound, bound };
  };

  /** Least-squares fit of f on the data samples, as coefficients of `basis`. */
  const fitCoeffs = (shape: RadialShape, basis: Basis, f: WidthField) =>
    basis instanceof AmbientBasis
      ? basis.fit(f)
      : dataTerm({ shape, paint: f, views: [], dataDirs }, basis).project!;

  const bases = new Map<string, AmbientBasis>();
  const ambientBasis = (name: string, shape: RadialShape, h: number) => {
    const k = `${name}-h${h}`;
    let A = bases.get(k);
    if (!A) bases.set(k, (A = new AmbientBasis(shape, h)));
    return A;
  };

  const solveOpts = {
    lambda: LAMBDA,
    derivatives: "local" as const,
    tailTol: 1e-8,
    tolE: 1e-6,
    tolStep: 0,
    maxIter: 200,
    wMin: W_MIN,
    activeSet: true,
    lm: true,
  };
  const minN = (h: number) => Math.max(1024, 2 ** Math.ceil(Math.log2((27 * 2 * Math.PI * 100) / h)));

  /** heldOutE against the spacing run's re-scoring, which took data from each solve's last check. */
  function checkHeldOutE(dir: string) {
    const sp = readStore(dir);
    const m0: WidthField = ([x, y, z]) =>
      12 + (2 * (x ** 3 - 3 * x * y * y)) / 1e6 + (8 * z) / 100 + (2 * x * z) / 1e4;
    for (const sh of [
      { seed: 2, L: 2, eps: 0.2 },
      { seed: 3, L: 2, eps: 0.2 },
      { seed: 1, L: 3, eps: 0.1 },
    ])
      for (const paint of ["6px", "m0"] as const) {
        const key = `s${sh.seed}-L${sh.L}-e${sh.eps}-${paint}`;
        const shape = radialSH(100, sh.eps, randomShapeCoeffs(sh.L, sh.seed));
        const field = (h: number) => {
          const v = sp.get<{ coeffs: number[] }>(`${key}-ambient-h${h}`)!;
          return basisField(ambientBasis(`check-${key}`, shape, h), v.coeffs);
        };
        // the spacing run's held-out compare had fields [spectral, constant, h60, h125]
        const cmp = { perView: [[], []] as number[][] };
        for (let i = 0; i < held.length; i++) {
          const v = sp.get<{ valid: boolean; tvs: number[] }>(`s2-held-${key}.v${i}`)!;
          if (v.valid) [2, 3].forEach((f, j) => cmp.perView[j].push(v.tvs[f]));
        }
        const fields = [field(60), field(125)];
        const fin = heldOutE(cmp, fields, shape, paint === "6px" ? () => 6 : m0, dataDirs, LAMBDA);
        const last = [60, 125].map(
          (h) => sp.get<{ history: { data: number }[] }>(`${key}-ambient-h${h}.check`)!.history.at(-1)!.data,
        );
        const ratio = (per: number[][]) => pairedRatios(per[1].map((v, i) => v / per[0][i])).mean;
        const lastPer = cmp.perView.map((tvs, k) => tvs.map((t) => t + LAMBDA * last[k]));
        const a = ratio(fin.perView),
          b = ratio(lastPer);
        store.log(
          `heldOutE check ${key}: h125/h60 ${((a - 1) * 100).toFixed(3)}% (final field) against ` +
            `${((b - 1) * 100).toFixed(3)}% (last check); difference ${(Math.abs(a - b) * 100).toFixed(3)} points` +
            (Math.abs(a - b) > 5e-4 ? " — OVER 0.05" : ""),
        );
      }
  }

  function study() {
    if (process.env.WF_SP) checkHeldOutE(process.env.WF_SP);

    // the shapes, and R1: how well each basis holds each shape's detail
    const built = SHAPES.map((s) => ({ s, ...build(s) }));
    for (const { s, shape, base, eps, bound } of built) {
      let peak = 0,
        sum = 0,
        sum2 = 0;
      const n = dataDirs.length;
      for (const d of dataDirs) {
        peak = Math.max(peak, Math.abs(shape(d) - base(d)));
        const k = gaussianCurvature(shape, d) * 1e4;
        sum += k;
        sum2 += k * k;
      }
      const mean = sum / n;
      store.log(
        `${s.name}: ε ${eps.toFixed(4)} (bound ${bound.toFixed(4)}), peak detail ${peak.toFixed(2)} px, ` +
          `ρ²K mean ${mean.toFixed(3)}, sd/mean ${(Math.sqrt(sum2 / n - mean * mean) / mean).toFixed(3)}`,
      );
      const detail: WidthField = (p) => {
        const d = dirOf(p);
        return shape(d) - base(d);
      };
      const key = `r1-${s.name}`;
      let rows = store.get<string[]>(key);
      if (!rows) {
        let ref = 0;
        for (const d of fitTest) ref += detail(d) ** 2;
        ref = Math.sqrt(ref / fitTest.length);
        const err = (basis: Basis) => {
          const g = basisField(basis, fitCoeffs(shape, basis, detail));
          let e = 0;
          for (const d of fitTest) {
            const r = shape(d);
            const p: V3 = [d[0] * r, d[1] * r, d[2] * r];
            e += (g(p) - detail(p)) ** 2;
          }
          return Math.sqrt(e / fitTest.length) / ref;
        };
        rows = [
          ...FIT_HS.map((h) => {
            const A = ambientBasis(s.name, shape, h);
            return `ambient h ${h} (P ${A.P}): ${(err(A) * 100).toFixed(2)}%`;
          }),
          ...[8, 12].map((L) => `spectral L${L}: ${(err(shBasis(L)) * 100).toFixed(2)}%`),
        ];
        store.put(key, rows);
      }
      store.log(`R1 ${s.name}, relative RMS fit error of the detail: ${rows.join("; ")}`);
    }

    // R2: solves on each shape, scored on held-out E
    const summary: string[] = [];
    for (const { s, shape, base } of built) {
      const paint: WidthField = () => 6;
      const problem: SolveProblem = { shape, paint, views, dataDirs };
      type Row = {
        name: string;
        field: WidthField;
        field100?: WidthField;
        stats?: SolveStats;
        ambientH?: number;
      };
      /** The field at step 100 (the final one if the solve stopped earlier). */
      const at100 = (key: string, basis: Basis, final: WidthField) => {
        const v = store.get<{ c: number[] }>(`${key}.at100`);
        return v ? basisField(basis, v.c) : final;
      };
      const rows: Row[] = [];
      for (const h of HS) {
        const A = ambientBasis(s.name, shape, h);
        const key = `${s.name}-ambient-h${h}`;
        const r = cachedSolve(
          key,
          problem,
          {
            ...solveOpts,
            L: 0,
            basis: A,
            start: A.fit(paint),
            ridge: 1e-8,
            damping: 1e-10,
            minN: minN(h),
          },
          [100],
        );
        store.log(`${key}: P ${A.P}, ${r.info}`);
        const field = basisField(A, r.coeffs);
        rows.push({
          name: `ambient h ${h}`,
          field,
          field100: at100(key, A, field),
          stats: r.stats,
          ambientH: h,
        });
      }
      for (const L of SPECTRAL) {
        const key = `${s.name}-spec${L}`;
        const r = cachedSolve(key, problem, { ...solveOpts, L, minN: 1024 }, [100]);
        store.log(`${key}: ${r.info}`);
        const field = basisField(shBasis(L), r.coeffs);
        rows.push({ name: `spectral L${L}`, field, field100: at100(key, shBasis(L), field), stats: r.stats });
      }
      const cancel: WidthField = (p) => {
        const d = dirOf(p);
        return 6 - (shape(d) - base(d));
      };
      let cancelMin = Infinity;
      for (const d of dataDirs) cancelMin = Math.min(cancelMin, cancel(d)); // cancel reads only the direction
      rows.push({ name: "detail cancelled", field: cancel }, { name: "constant", field: paint });

      const fields = rows.map((r) => r.field);
      const hc = cachedCompare(`held-${s.name}`, shape, fields, held, 4096);
      const sc = cachedCompare(`solve-${s.name}`, shape, fields, solveSub, 4096);
      const E = heldOutE(hc, fields, shape, paint, dataDirs, LAMBDA);
      const meanOf = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
      // a solve that ended on a failed check is out; slow convergence is judged by step 100 vs final
      const stalled = (r: Row) =>
        !!r.stats && (r.stats.stop === "check-failed" || r.stats.stop === "too-many-invalid");
      const atMin = (f: WidthField) => {
        let c = 0;
        for (const d of dataDirs) {
          const R = shape(d);
          if (f([d[0] * R, d[1] * R, d[2] * R]) < W_MIN + 0.01) c++;
        }
        return c / dataDirs.length;
      };

      /** The plan's rules on per-view held-out E of the rows `rs`. */
      const rules = (rs: Row[], per: number[][]) => {
        const idx = rs.map((r, k) => ({ r, k }));
        const amb = idx.filter((x) => x.r.ambientH && !stalled(x.r));
        const star = amb.reduce((a, b) => (meanOf(per[b.k]) < meanOf(per[a.k]) ? b : a), amb[0]);
        const vs = (k: number) => per[k].map((v, i) => v / per[star.k][i]);
        const kg = rs.findIndex((r) => r.ambientH === H_GLOBAL);
        let global: string;
        if (stalled(rs[kg])) global = `h ${H_GLOBAL} stalled`;
        else if (kg === star.k) global = `holds (h* = ${H_GLOBAL})`;
        else {
          const p = pairedRatios(vs(kg));
          global = p.mean - 1 <= 0.005 ? "holds" : p.mean - p.se - 1 > 0.005 ? "FAILS" : "undecided";
          global += ` (h ${H_GLOBAL} vs h* = ${star.r.name}: ${pm(vs(kg))})`;
        }
        const specs = idx.filter((x) => x.r.name.startsWith("spectral") && !stalled(x.r));
        let ref = "no spectral field";
        let best = -1;
        if (specs.length) {
          best = specs.reduce((a, b) => (meanOf(per[b.k]) < meanOf(per[a.k]) ? b : a)).k;
          const r = per[star.k].map((v, i) => v / per[best][i]);
          const p = pairedRatios(r);
          ref = `${p.mean - p.se - 1 > 0.005 ? "FAILS" : "holds"} (h* vs ${rs[best].name}: ${pm(r)})`;
        }
        return { star: star.k, vs, global, ref, best };
      };

      const R = rules(rows, E.perView);
      const table = rows.map(
        (r, k) =>
          `| ${r.name} | ${fmt(meanOf(E.perView[k]))} | ${fmt(hc.meanTV[k])} | ${E.data[k].toFixed(3)} | ` +
          `${(atMin(r.field) * 100).toFixed(1)}% | ${k === R.star ? "h*" : pm(R.vs(k))} | ` +
          `${k === R.star ? "—" : pm(hc.perView[k].map((v, i) => v / hc.perView[R.star][i]))} | ` +
          `${pct(hc.meanTV[k] / sc.meanTV[k])} | ` +
          `${r.stats ? `${r.stats.stop}, ${r.stats.rollbacks} rb, ΔE/E ${Number(r.stats.dE10).toExponential(1)}${stalled(r) ? ", STALLED" : ""}` : "—"} |`,
      );
      store.log(
        [
          `R2 ${s.name} (${hc.valid}/${held.length} held-out, ${sc.valid}/${solveSub.length} solve views; ` +
            `detail-cancelled min width ${cancelMin.toFixed(2)} px)`,
          `| field | held-out E | held-out TV | data px² | at wMin | E vs h* | TV vs h* | gap | solve |`,
          ...table,
        ].join("\n"),
      );

      // the same rules on the step-100 fields: a verdict that changes is not converged
      const solved = rows.filter((r) => r.field100);
      const f100 = solved.map((r) => r.field100!);
      const hc100 = cachedCompare(`held100-${s.name}`, shape, f100, held, 4096);
      const E100 = heldOutE(hc100, f100, shape, paint, dataDirs, LAMBDA);
      const R100 = rules(solved, E100.perView);
      store.log(
        `R2 ${s.name} at step 100: ` +
          solved.map((r, k) => `${r.name} ${fmt(meanOf(E100.perView[k]))}`).join(", ") +
          `; global rule ${R100.global}; reference ${R100.ref}`,
      );
      const firstWord = (x: string) => x.split(" ")[0];
      const same = (a: string, b: string) =>
        firstWord(a) === firstWord(b) ? "" : " — CHANGED since step 100, so undecided";
      const gap =
        R.best >= 0
          ? `; gap h* − ${rows[R.best].name}: ${gapDiff(hc.perView, sc.perView, R.star, R.best)}`
          : "";
      summary.push(
        `${s.name}: global rule ${R.global}${same(R.global, R100.global)}; ` +
          `reference ${R.ref}${same(R.ref, R100.ref)}${gap}`,
      );
      store.log(summary.at(-1)!);
    }
    store.log(["Summary", ...summary].join("\n"));
  }

  /** Difference of held-out and solve-view mean log ratios (field a over b), ± combined SE. */
  function gapDiff(heldPer: number[][], solvePer: number[][], a: number, b: number) {
    const lr = (per: number[][]) => per[a].map((v, i) => Math.log(v / per[b][i]));
    const st = (x: number[]) => {
      const m = x.reduce((p, q) => p + q, 0) / x.length;
      const sd = Math.sqrt(x.reduce((p, q) => p + (q - m) ** 2, 0) / (x.length - 1));
      return { m, se: sd / Math.sqrt(x.length) };
    };
    const h = st(lr(heldPer)),
      s = st(lr(solvePer));
    return `${((h.m - s.m) * 100).toFixed(1)} ± ${(Math.hypot(h.se, s.se) * 100).toFixed(1)} points`;
  }

  it.runIf(STUDY.includes("detail"))(
    "the ambient spacing on detailed shapes",
    () => runStudy(study),
    48 * 3600 * 1000,
  );
});
