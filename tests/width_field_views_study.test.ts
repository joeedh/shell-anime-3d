import { describe, it } from "vitest";
import { basisField } from "../src/widthfield/basis";
import type { Scene } from "../src/widthfield/general/shapes";
import { generalModel } from "../src/widthfield/general/solve_model";
import { orthoView } from "../src/widthfield/outline";
import type { V3 } from "../src/widthfield/outline";
import { bandSolve, mean, SIGMA } from "./harness/band";
import type { RunResult, SolveSettings, ViewParts } from "./harness/band";
import { logRun } from "./harness/coupling";
import { generalOutlineFigure, generalWidthMapFigure, solveHistoryFigure } from "./harness/general_figures";
import { sceneSetup } from "./harness/general_setup";
import { cachedR, penaltySetting } from "./harness/smoothness";
import { quadForm } from "../src/widthfield/general/smoothness";
import { dotPlot, saveFigure, svgDoc } from "./harness/plot";
import { fmt, OUT, runStudy, store } from "./harness/study";
import {
  hemisphereFigure,
  invalid,
  meanE,
  ratioOfMeans,
  runLevel,
  scoreViews,
  TEST,
  VAL,
} from "./harness/views";
import {
  C_LEGS,
  cDirs,
  cSettings,
  cut,
  fixedSettings,
  GATE,
  legKey,
  MAX_RESTARTS,
  averagedStart,
  PAINT,
  perturbed,
  PK,
  scene,
  SCENE,
  SPECS,
  sumKey,
  T2,
} from "./harness/views_runs";
import type { Arm, RunSummary, StartOpts } from "./harness/views_runs";

/**
 * Stage B of the solve-view study (`docs/plans/width-field-views.md`) on T4, paint 8, h = 60:
 * solves from the paint with different solve views, each run's field chosen on V, arms judged on T.
 * VIEWS_SCENE=T3 runs it on T3 instead (stage D, `docs/plans/width-field-views-t3.md`).
 *
 * - Fixed-view runs (P16, P32, P64, PL): a b = 2 leg, a b = 3 leg, then b = 3 restarts until one
 *   lowers solve-view E by less than GATE (at most MAX_RESTARTS). TOL_E and GATE are for 16 views
 *   and scale by 16/n.
 * - Changing-view runs (C): C_LEGS legs of at most C_STEPS steps, each on 16 new views, half at
 *   b = 2 and half at b = 3, grid-checked every step.
 * - Every leg end is a candidate (C also has the mean of its last 3); the one lowest on V is the
 *   run's chosen field. Then every arm against P16 on T, by a t interval on run means.
 *
 * WF_STUDY=views; WF_OUT (required) for the log, checkpoints, scores and figures. VIEWS_RUNS lists
 * the runs to solve, in order (default: the first eight of the plan); the analysis covers every
 * run whose result is in WF_OUT. VIEWS_QUICK=1: 2 views per set and 1 step per leg, a smoke test.
 */

const RUN = (process.env.WF_STUDY ?? "").split(/[,\s]+/).includes("views");
const DIR = OUT ?? "";
/** An arm helps if its ratio to P16 on T is at most this and its interval is below 1. */
const BAR = 0.95;
/** The ratio a helping arm must keep on T2. */
const T2_BAR = 0.97;
/** Solve-view E and E on T this close, with no gain on T, means more views are used up. */
const USED_UP = 0.05;
/** Fewer T views than this valid in every chosen field makes every verdict undecided. */
const MIN_COMMON = 100;
const FIRST = ["P16a", "C1", "P32a", "P16b", "C2", "P32b", "P16c", "P16d"];

function study() {
  const sc = scene();
  const { meshes, parts, samples, A } = sceneSetup(sc);
  const M = generalModel({ surfaces: sc.surfaces, meshes, basis: A, sigma: SIGMA });
  const pts: V3[] = Array.from({ length: samples.n }, (_, i) => [
    samples.p[3 * i],
    samples.p[3 * i + 1],
    samples.p[3 * i + 2],
  ]);
  const paint = A.fit(() => PAINT);
  const val = cut(VAL),
    test = cut(TEST),
    t2 = cut(T2);

  type Cand = { name: string; c: Float64Array };
  const legE = (run: string, c: Float64Array, dirs: V3[]) => meanE(scoreViews(`${run} solve`, M, c, dirs));

  // one leg: a band solve under a key naming the run, the leg and a digest of its views and settings
  const leg = (
    run: string,
    name: string,
    band: number,
    dirs: V3[],
    start: Float64Array,
    set: SolveSettings,
  ) => {
    const key = legKey(run, name, dirs, set);
    const r = bandSolve(
      key,
      sc,
      meshes,
      parts,
      A,
      PAINT,
      band,
      dirs.map((d) => orthoView(d)),
      start,
      set,
    );
    if (!r.history.length) {
      store.log(`${key}: ${r.stop} at its start (${r.dropped.length} views invalid); skipped`);
      return null;
    }
    logRun(key, r);
    return r;
  };

  const fixedRun = (run: string, dirs: V3[], lambda: number, opts: StartOpts) => {
    const k16 = 16 / dirs.length;
    const pen = opts.penalty
      ? penaltySetting(
          opts.penalty.kind,
          opts.penalty.mu,
          cachedR(A, parts, sc.surfaces, samples, opts.penalty.kind),
        )
      : undefined;
    if (opts.penalty)
      store.log(
        `${run}: penalty ${opts.penalty.kind} at μ ${opts.penalty.mu}` +
          (pen
            ? `, weight ${pen.weight.toExponential(6)}, R ${pen.digest}`
            : " (none: an unpenalised solve)"),
      );
    const set = fixedSettings(dirs, lambda, pen);
    const cands: Cand[] = [],
      legs: { name: string; r: RunResult }[] = [];
    let start = perturbed(paint, opts.perturb),
      startCand: Cand | undefined;
    if (opts.start) {
      // an averaged start must be valid on every solve view: the solve would drop the others
      const avg = averagedStart(opts.start);
      store.log(`${run}: start is the ${avg.note}`);
      const bad = invalid(scoreViews(`${run} start, solve views`, M, avg.c, dirs));
      if (bad.length) {
        store.log(`${run}: the start is invalid on solve views [${bad.join(", ")}]; no solve`);
        return { cands, legs };
      }
      start = avg.c;
      startCand = { name: "start", c: avg.c };
    }
    let c = start;
    const step = (name: string, band: number) => {
      const r = leg(run, name, band, dirs, c, set);
      if (!r) return null;
      const before = c;
      c = Float64Array.from(r.coeffs);
      cands.push({ name, c });
      legs.push({ name: `${run} ${name}`, r });
      if (pen) {
        const p = pen.weight * quadForm(pen.R, c);
        store.log(`${run} ${name}: penalty ${fmt(p)} of E ${fmt(r.E ?? NaN)} at the leg end`);
      }
      const e1 = legE(run, c, dirs);
      if (before === start) {
        store.log(`${run} ${name}: E ${fmt(e1)} on its ${dirs.length} solve views`);
        return null;
      }
      const e0 = legE(run, before, dirs);
      store.log(`${run} ${name}: E ${fmt(e0)} → ${fmt(e1)} on its ${dirs.length} solve views`);
      return (e0 - e1) / e0;
    };
    // an averaged start lies in b3's band but not necessarily in b2's, so it skips b2
    if (!opts.start) step("b2", 2);
    step("b3", 3);
    if (!legs.length) return { cands, legs, startCand };
    for (let k = 1; k <= MAX_RESTARTS + (opts.extraRestarts ?? 0); k++) {
      const g = step(`r${k}`, 3);
      if (g === null || g < GATE * k16) break;
    }
    return { cands, legs, startCand };
  };

  const changingRun = (run: string, r: number) => {
    const set = cSettings;
    const cands: (Cand & { band: number })[] = [],
      legs: { name: string; r: RunResult }[] = [];
    let c = paint;
    for (let k = 0; k < C_LEGS; k++) {
      const band = k < C_LEGS / 2 ? 2 : 3;
      const res = leg(run, `leg${k}`, band, cDirs(r, k), c, set);
      if (!res) continue;
      c = Float64Array.from(res.coeffs);
      cands.push({ name: `leg${k}`, c, band });
      legs.push({ name: `${run} leg${k}`, r: res });
    }
    const tail = cands.filter((x) => x.band === 3).slice(-3);
    if (tail.length === 3) {
      const m = new Float64Array(A.P);
      for (const x of tail) for (let i = 0; i < m.length; i++) m[i] += x.c[i] / 3;
      cands.push({ name: `mean of ${tail.map((x) => x.name).join(", ")}`, c: m, band: 3 });
    } else store.log(`${run}: only ${tail.length} b = 3 legs ran; no mean`);
    return { cands, legs };
  };

  // the candidate lowest on the V views valid for all of them; one invalid on 2+ V views is out
  const choose = (run: string, cands: Cand[]) => {
    const v = cands.map((x) => scoreViews(`${run} ${x.name} V`, M, x.c, val));
    let ok = cands.map((_, i) => i).filter((i) => invalid(v[i]).length <= 1);
    if (!ok.length) {
      store.log(`${run}: EVERY CANDIDATE IS INVALID ON 2+ V VIEWS; choosing among all`);
      ok = cands.map((_, i) => i);
    }
    const idx = val.map((_, j) => j).filter((j) => ok.every((i) => v[i][j] !== null));
    const m = (i: number) => mean(idx.map((j) => v[i][j]!.tv));
    const best = ok.reduce((a, b) => (m(b) < m(a) ? b : a));
    store.log(
      `${run}: candidates on V (over ${idx.length} views): ` +
        cands
          .map(
            (x, i) =>
              `${x.name} ${ok.includes(i) ? fmt(m(i)) : "out"} (invalid [${invalid(v[i]).join(", ")}])`,
          )
          .join(", ") +
        `; chosen ${cands[best].name}`,
    );
    return cands[best];
  };

  const runs = (process.env.VIEWS_RUNS ?? FIRST.join(",")).split(/[,\s]+/).filter(Boolean);
  for (const run of runs) {
    const spec = SPECS[run];
    if (!spec) throw new Error(`unknown run ${run}; known: ${Object.keys(SPECS).join(", ")}`);
    const t0 = performance.now();
    const { cands, legs, startCand } =
      "r" in spec
        ? { ...changingRun(run, spec.r), startCand: undefined }
        : fixedRun(run, spec.dirs, spec.lambda, spec);
    if (!cands.length) {
      store.log(`${run}: NO LEG RAN; no result`);
      continue;
    }
    const pick = choose(run, cands),
      last = "r" in spec ? cands.filter((x) => !x.name.startsWith("mean")).at(-1)! : cands.at(-1)!;
    const sum: RunSummary = {
      chosen: pick.name,
      c: Array.from(pick.c),
      last: Array.from(last.c),
      solveE: "r" in spec ? undefined : legE(run, pick.c, spec.dirs),
    };
    if (startCand) {
      // the start comes first among the candidates, so "last" stays the last leg's end
      const w = choose(`${run} (with its start)`, [startCand, ...cands]);
      sum.withStart = { chosen: w.name, c: Array.from(w.c) };
      store.log(`${run}: with its start as a candidate too, chosen ${w.name}`);
    }
    store.put(sumKey(run), sum);
    const eT = meanE(scoreViews(`${run} chosen T`, M, pick.c, test)),
      eL = meanE(scoreViews(`${run} last T`, M, last.c, test));
    store.log(
      `${run}: chosen ${pick.name}, mean E on T ${fmt(eT)}` +
        (sum.solveE !== undefined ? `, on its solve views ${fmt(sum.solveE)}` : "") +
        `; last end ${last.name} ${fmt(eL)} on T; ${((performance.now() - t0) / 60000).toFixed(1)} min in this invocation`,
    );
    solveHistoryFigure(
      `${DIR}/fig/${PK}-views-${run}-history`,
      `${SCENE}, paint ${PAINT}: E per step on the solve views, run ${run}`,
      legs.map(({ name, r }) => ({ name, history: r.history })),
    );
  }
  analyse(M, test, t2, val, paint, pts, sc, A);
}

function analyse(
  M: ReturnType<typeof generalModel>,
  test: V3[],
  t2: V3[],
  val: V3[],
  paint: Float64Array,
  pts: V3[],
  sc: Scene,
  A: ReturnType<typeof sceneSetup>["A"],
) {
  const done = Object.entries(SPECS).flatMap(([name, spec]) => {
    const s = store.get<RunSummary>(sumKey(name));
    return s ? [{ name, spec, s, c: Float64Array.from(s.c), last: Float64Array.from(s.last) }] : [];
  });
  type Done = (typeof done)[number];
  const onT = (d: Done, which: "c" | "last", dirs = test, set = "T") =>
    scoreViews(`${d.name} ${which === "c" ? "chosen" : "last"} ${set}`, M, d[which], dirs);
  const arms = new Map<Arm, Done[]>();
  for (const d of done) arms.set(d.spec.arm, [...(arms.get(d.spec.arm) ?? []), d]);
  const base = arms.get("P16") ?? [];
  store.log(`analysis: runs with results ${done.map((d) => d.name).join(", ") || "none"}`);
  if (base.length < 2) {
    store.log("analysis: fewer than 2 P16 runs; no verdicts yet");
    return;
  }
  const avg = (vs: (ViewParts | null)[][]) =>
    vs[0].map((_, i) =>
      vs.every((v) => v[i]) ? ({ ...vs[0][i]!, tv: mean(vs.map((v) => v[i]!.tv)) } as ViewParts) : null,
    );

  // validity per chosen field, and the cap: fewer than MIN_COMMON T views valid in all is undecided
  for (const d of done)
    store.log(
      `${d.name} chosen: invalid on T [${invalid(onT(d, "c")).join(", ")}], ` +
        `T2 [${invalid(onT(d, "c", t2, "T2")).join(", ")}], ` +
        `V [${invalid(scoreViews(`${d.name} chosen V`, M, d.c, val)).join(", ")}]`,
    );
  const common = test.filter((_, i) => done.every((d) => onT(d, "c")[i] !== null)).length;
  const validityOk = common >= MIN_COMMON;
  store.log(
    `analysis: ${common} of ${test.length} T views valid in every chosen field` +
      (validityOk ? "" : `; UNDER ${MIN_COMMON}: every verdict is "undecided, validity"`),
  );

  // overfitting: (T over solve-view E) of the chosen field, over the same for the paint
  const paintT = meanE(scoreViews("paint T", M, paint, test));
  for (const d of done) {
    if ("r" in d.spec || d.s.solveE === undefined) continue;
    const paintS = meanE(scoreViews(`paint on ${d.name}'s solve views`, M, paint, d.spec.dirs));
    const raw = meanE(onT(d, "c")) / d.s.solveE;
    store.log(
      `${d.name}: T over solve-view E ${raw.toFixed(3)}; the paint's ${(paintT / paintS).toFixed(3)}; ` +
        `overfitting ratio ${(raw / (paintT / paintS)).toFixed(3)}`,
    );
  }
  const pool = (which: "c" | "last") => [...arms.values()].map((g) => g.map((d) => onT(d, which)));
  const helping: Arm[] = [];
  for (const arm of ["C", "P32", "P64", "PL"] as Arm[]) {
    const g = arms.get(arm);
    if (!g) continue;
    const v = runLevel(
      `T, ${arm} against P16, chosen fields`,
      base.map((d) => onT(d, "c")),
      g.map((d) => onT(d, "c")),
      pool("c"),
      BAR,
    );
    // the same without the 2 views that move the arms' ratio most; a changed verdict is undecided
    const inf = ratioOfMeans(
      `T, ${arm} against P16, run means per view`,
      avg(base.map((d) => onT(d, "c"))),
      avg(g.map((d) => onT(d, "c"))),
    ).influential;
    const vi = runLevel(
      `T, ${arm} against P16, chosen fields, without views ${inf.join(", ")}`,
      base.map((d) => onT(d, "c")),
      g.map((d) => onT(d, "c")),
      pool("c"),
      BAR,
      inf,
    );
    if (vi.verdict !== v.verdict)
      store.log(`${arm}: the verdict rests on views ${inf.join(", ")}; undecided`);
    if (!validityOk) store.log(`${arm}: undecided, validity`);
    runLevel(
      `T, ${arm} against P16, last ends`,
      base.map((d) => onT(d, "last")),
      g.map((d) => onT(d, "last")),
      pool("last"),
      BAR,
    );
    if (v.verdict === "undecided" && g.length < 4)
      store.log(`${arm}: undecided with ${g.length} runs; see the plan for what follows`);
    if (v.verdict === "helps" && vi.verdict === "helps" && validityOk) {
      helping.push(arm);
      const r2 = runLevel(
        `T2, ${arm} against P16, chosen fields`,
        base.map((d) => onT(d, "c", t2, "T2")),
        g.map((d) => onT(d, "c", t2, "T2")),
        [...arms.values()].map((x) => x.map((d) => onT(d, "c", t2, "T2"))),
        T2_BAR,
      );
      store.log(`${arm}: ${r2.r <= T2_BAR ? "confirmed" : "NOT CONFIRMED"} on T2 (ratio ${r2.r.toFixed(4)})`);
    }
    // more views used up: solve-view E close to T's, without a gain on T
    if (arm !== "C" && v.verdict !== "helps")
      for (const d of g) {
        const eT = meanE(onT(d, "c"));
        if (d.s.solveE !== undefined && Math.abs(eT / d.s.solveE - 1) <= USED_UP)
          store.log(`${d.name}: solve-view E ${fmt(d.s.solveE)} and T ${fmt(eT)} within 5%: views used up`);
      }
  }
  if (arms.has("P64") && arms.has("P32"))
    runLevel(
      "T, P64 against P32, chosen fields",
      arms.get("P32")!.map((d) => onT(d, "c")),
      arms.get("P64")!.map((d) => onT(d, "c")),
      pool("c"),
      BAR,
    );
  if (helping.length > 1)
    for (let i = 0; i < helping.length; i++)
      for (let j = i + 1; j < helping.length; j++)
        runLevel(
          `T, ${helping[j]} against ${helping[i]}, chosen fields`,
          arms.get(helping[i])!.map((d) => onT(d, "c")),
          arms.get(helping[j])!.map((d) => onT(d, "c")),
          pool("c"),
          1,
        );

  // paired by view set: P32 and P64 against the P16 runs they are made of, PL against its P16
  const byName = new Map(done.map((d) => [d.name, d]));
  const pairs: [string, string[]][] = [
    ["P32a", ["P16a", "P16b"]],
    ["P32b", ["P16c", "P16d"]],
    ["P64a", ["P16a", "P16b", "P16c", "P16d"]],
    ["PLa", ["P16a"]],
    ["PLb", ["P16b"]],
  ];
  for (const [run, of] of pairs) {
    const d = byName.get(run),
      ps = of.map((n) => byName.get(n));
    if (!d || ps.some((p) => !p)) continue;
    ratioOfMeans(`T, paired, ${of.join(" and ")} → ${run}`, avg(ps.map((p) => onT(p!, "c"))), onT(d, "c"));
  }

  // figures: E on T per run, the hemisphere and the widths of each arm's first run
  const rows = done.map((d) => ({ name: `${d.name} (${d.s.chosen})`, mean: meanE(onT(d, "c")), se: 0 }));
  const ref = mean(base.map((d) => meanE(onT(d, "c"))));
  const dp = dotPlot(rows, {
    x: 10,
    y: 10,
    w: 600,
    title: `${SCENE}, paint ${PAINT}: mean E on T of each run's chosen field`,
    xLabel: "mean blurred TV over T",
    refs: [{ x: ref, label: "P16 mean" }],
  });
  saveFigure(`${DIR}/fig/${PK}-views-runs`, svgDoc(620, dp.height + 20, [dp.svg]));
  const firsts = [...arms.values()].map((g) => g[0]);
  hemisphereFigure(
    `${DIR}/fig/${PK}-views-hemisphere-T`,
    `${SCENE}, paint ${PAINT}: E on T per view, chosen fields`,
    test,
    firsts.map((d) => ({
      name: d.name,
      v: onT(d, "c"),
      solve: "r" in d.spec ? [] : d.spec.dirs,
    })),
  );
  generalWidthMapFigure(
    `${DIR}/fig/${PK}-views-widths`,
    `${SCENE}, paint ${PAINT}: widths of each arm's first chosen field`,
    sc.surfaces,
    pts,
    firsts.map((d) => ({ name: d.name, field: basisField(A, d.c) })),
    sc.extent,
  );

  // outlines of P16a and P64a at the T views of largest gain and loss, P16 runs' mean to P64's
  const p64 = arms.get("P64") ?? [];
  if (!p64.length) return;
  const [a16, a64] = [avg(base.map((d) => onT(d, "c"))), avg(p64.map((d) => onT(d, "c")))];
  const gain = test
    .map((_, i) => i)
    .filter((i) => a16[i] && a64[i] && done.every((d) => onT(d, "c")[i] !== null))
    .map((i) => ({ i, d: a16[i]!.tv - a64[i]!.tv }))
    .sort((x, y) => y.d - x.d);
  if (!gain.length) return;
  for (const [tag, x] of [
    ["gain", gain[0]],
    ["loss", gain.at(-1)!],
  ] as const)
    for (const d of ["P16a", "P64a"].flatMap((n) => byName.get(n) ?? [])) {
      const f = M.field(d.c),
        view = orthoView(test[x.i]);
      const o = f.view(view, { denseCheck: true, sigma: SIGMA, blurParts: true });
      generalOutlineFigure(
        `${DIR}/fig/${PK}-views-outline-${tag}-${d.name}`,
        `${SCENE}, paint ${PAINT}, T view ${x.i} (largest ${tag}, P16 mean − P64 mean ${x.d.toFixed(3)}), ` +
          `${d.name}: blurred E ${o.blur ? o.blur.tv.toFixed(4) : "invalid"}`,
        sc.surfaces,
        f.width,
        view,
        o,
        sc.extent,
      );
    }
}

describe.skipIf(!RUN)("solve-view study: stage B (WF_STUDY=views)", () => {
  it("solves from the paint on different view sets and compares them on T", () => {
    if (!OUT) throw new Error("needs WF_OUT (its log, checkpoints, scores and figures)");
    runStudy(study);
  }, 604_800_000);
});
