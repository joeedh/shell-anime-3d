import { describe, it } from "vitest";
import { basisField } from "../src/widthfield/basis";
import { earScene, fingersScene } from "../src/widthfield/general/shapes";
import type { Scene } from "../src/widthfield/general/shapes";
import { generalModel, generalProblem } from "../src/widthfield/general/solve_model";
import { orthoView } from "../src/widthfield/outline";
import type { OrthoView, V3 } from "../src/widthfield/outline";
import { solveWidthField } from "../src/widthfield/solve";
import type { SolveCheckpoint, SolveStep } from "../src/widthfield/solve";
import { hemisphereViews, rotatedViews } from "../src/widthfield/views";
import { generalOutlineFigure, generalWidthMapFigure, solveHistoryFigure } from "./harness/general_figures";
import { sceneSetup } from "./harness/general_setup";
import { linePlot, saveFigure, SERIES, svgDoc, text } from "./harness/plot";
import { fmt, OUT, pairedRatios, runStudy, store } from "./harness/study";

/**
 * The band sweep (`docs/plans/width-field-metric.md`, §3, step 4), with validations 7 and 8.
 *
 * - T3 and T4, constant paints 4 and 8 px, bands b ∈ {0.5, 1, 2, 3, 4} px and unbounded
 *   (wMin = 1 only), blurred metric at σ = 0.5, 16 solve views, 20 LM steps from `A.fit(paint)`.
 * - Per run: E, the smooth and corner parts of the blurred TV per view at the start and the end,
 *   the share of samples at each bound, and the active set's iterations and time per step.
 * - Validation 7 (b = 2): E falls at least 5%, at most 10% of views dropped; corner pairs closer
 *   than 2σ along a loop counted at the start and the end.
 * - Validation 8 (b = 2): held-out per-view log ratio SD between the fields after steps 10 and
 *   11, and 10 and 13 (24 held-out views).
 *
 * Runs with WF_STUDY=band (the sweep) or WF_STUDY=bandlong (the follow-up, `longStudy`);
 * WF_OUT (required) for the log, checkpoints and figures, WF_BUDGET_MIN for a time budget.
 * Resumes from checkpoints.
 */

const TOKENS = (process.env.WF_STUDY ?? "").split(/[,\s]+/);
const RUN = TOKENS.includes("band");
const RUN_LONG = TOKENS.includes("bandlong");
const DIR = OUT ?? "";
const LAMBDA = 4.6e-5;
const SIGMA = 0.5;
const STEPS = 20;
const BANDS = [Infinity, 2, 0.5, 1, 3, 4];
const PAINTS = [4, 8];
/** A sample counts as at a bound within this distance (px); the active set holds 1e-7 inside. */
const AT_BOUND = 1e-4;

const bandName = (b: number) => (b === Infinity ? "unbounded" : `b${b}`);

interface ViewParts {
  tv: number;
  smooth: number;
  corner: number;
  corners: number;
  /** Corner pairs closer than 2σ along a loop. */
  close: number;
}

interface RunResult {
  history: SolveStep[];
  stop: string;
  iterations: number;
  dropped: number[];
  topologyDropped: number[];
  minutes: number;
  coeffs: number[];
  /** Topology changes summed over the views (absent in runs from before it was saved). */
  topologyChanges?: number;
}

/** A solve's settings beyond the band: steps, σ and the topology limit (`SolveOptions`). */
interface SolveSettings {
  steps: number;
  sigma: number;
  topologyLimit?: number;
}
const SWEEP: SolveSettings = { steps: STEPS, sigma: SIGMA };

/** Blurred TV (σ = 0: the unblurred TV) and its parts per view (null where invalid). */
function viewParts(M: ReturnType<typeof generalModel>, c: Float64Array, views: OrthoView[], sigma = SIGMA) {
  const f = M.field(c);
  return views.map((v): ViewParts | null => {
    const o = f.view(v, { denseCheck: true, sigma, blurParts: true });
    if (!o.valid) return null;
    if (!o.blur) return { tv: o.tv, smooth: NaN, corner: NaN, corners: o.corners.length, close: 0 };
    let close = 0;
    for (const lp of o.blur.loops) {
      const at: number[] = [];
      lp.corner.forEach((k, j) => k && at.push(lp.p[j]));
      if (at.length < 2) continue;
      for (let i = 0; i < at.length; i++) {
        const d = i + 1 < at.length ? at[i + 1] - at[i] : at[0] + lp.L - at[i];
        if (d < 2 * sigma) close++;
      }
    }
    return {
      tv: o.blur.tv,
      smooth: o.blur.tvSmooth,
      corner: o.blur.tvCorner,
      corners: o.corners.length,
      close,
    };
  });
}

const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / Math.max(1, x.length);

function study() {
  const views = hemisphereViews(16).map((d) => orthoView(d));
  const held = rotatedViews(24, 7).map((d) => orthoView(d));
  const scenes: Scene[] = [fingersScene(), earScene()];
  for (const sc of scenes) {
    const tag = sc.name.split(" ")[0];
    const { meshes, parts, samples, A } = sceneSetup(sc);
    const M = generalModel({ surfaces: sc.surfaces, meshes, basis: A, sigma: SIGMA });
    const pts: V3[] = Array.from({ length: samples.n }, (_, i) => [
      samples.p[3 * i],
      samples.p[3 * i + 1],
      samples.p[3 * i + 2],
    ]);
    for (const paint of PAINTS) {
      const pk = `${tag}-p${paint}`;
      const start = A.fit(() => paint);
      // the start's widths, and its blurred TV per view
      const w0 = basisField(A, start);
      let lo0 = Infinity,
        hi0 = -Infinity;
      for (const p of pts) ((lo0 = Math.min(lo0, w0(p))), (hi0 = Math.max(hi0, w0(p))));
      store.log(`${pk}: start widths ${lo0.toFixed(9)}–${hi0.toFixed(9)} px`);
      let start0 = store.get<(ViewParts | null)[]>(`${pk}-start`);
      if (!start0) store.put(`${pk}-start`, (start0 = viewParts(M, start, views)));
      const runs = new Map<number, { r: RunResult; end: (ViewParts | null)[] }>();
      for (const band of BANDS) {
        const key = `${pk}-${bandName(band)}`;
        const r = bandSolve(key, sc, meshes, parts, A, paint, band, views, start);
        let end = store.get<(ViewParts | null)[]>(`${key}-end`);
        if (!end) store.put(`${key}-end`, (end = viewParts(M, Float64Array.from(r.coeffs), views)));
        runs.set(band, { r, end });
        report(key, r, start0, end, paint, band, A, pts);
        if (band === 2) heldOutNoise(key, M, held);
      }
      summary(pk, sc, A, pts, paint, start, start0, runs, M, views);
    }
  }
}

/** One band's solve, saved when done and resumable from its last grid check. */
function bandSolve(
  key: string,
  sc: Scene,
  meshes: Parameters<typeof generalModel>[0]["meshes"],
  parts: Parameters<typeof generalProblem>[1],
  A: ReturnType<typeof sceneSetup>["A"],
  paint: number,
  band: number,
  views: OrthoView[],
  start: Float64Array,
  set: SolveSettings = SWEEP,
): RunResult {
  const done = store.get<RunResult>(key);
  if (done) return done;
  const problem = generalProblem(
    { surfaces: sc.surfaces, meshes, sigma: set.sigma },
    parts,
    () => paint,
    views,
  );
  const resume = store.get<SolveCheckpoint>(`${key}.check`);
  if (resume) store.log(`${key}: resuming at iteration ${resume.it} (${resume.accepted} steps accepted)`);
  let accepted = resume?.accepted ?? 0;
  const t0 = performance.now();
  const sol = solveWidthField(problem, {
    L: 0,
    basis: A,
    lambda: LAMBDA,
    start,
    ridge: 1e-8,
    damping: 1e-10,
    tolE: 1e-6,
    tolStep: 0,
    maxIter: set.steps,
    topologyLimit: set.topologyLimit,
    activeSet: true,
    lm: true,
    band: band === Infinity ? undefined : band,
    onStep: (_, s, c) => {
      accepted++;
      const q = s.bounded;
      store.log(
        `${key} step ${accepted}: E ${fmt(s.E)}, TV ${fmt(s.tv)}, data ${s.data.toFixed(4)}, t ${s.t}` +
          (q
            ? `; QP ${q.status} ${q.iterations} adds in ${q.scans} scans, ${q.atLo} at lo, ${q.atHi} at hi, ${q.seconds.toFixed(2)} s` +
              (q.kkt
                ? `, KKT ${q.kkt.residual.toExponential(1)}, least u ${q.kkt.minU.toExponential(1)}, ` +
                  `violation ${q.kkt.viol.toExponential(1)}`
                : "") +
              (q.fallback ? ", fell back to batch 1" : "")
            : ""),
      );
      // the field after every step, for the held-out noise (validation 8)
      store.put(`${key}.c${accepted}`, Array.from(c));
    },
    checkpoint: {
      resume,
      save: (s) => store.put(`${key}.check`, s),
    },
  });
  const r: RunResult = {
    history: sol.history,
    stop: sol.stop,
    iterations: sol.iterations,
    dropped: sol.dropped,
    topologyDropped: sol.topologyDropped,
    minutes: (performance.now() - t0) / 60000,
    coeffs: Array.from(sol.coeffs),
    topologyChanges: sol.topologyChanges.reduce((a, [, n]) => a + n, 0),
  };
  store.put(key, r);
  return r;
}

/** Views valid in every list. */
const common = (lists: (ViewParts | null)[][]) =>
  lists[0].map((_, i) => i).filter((i) => lists.every((l) => l[i] !== null));

function boundShares(
  A: ReturnType<typeof sceneSetup>["A"],
  c: number[],
  pts: V3[],
  paint: number,
  band: number,
) {
  const w = basisField(A, Float64Array.from(c));
  const lo = band === Infinity ? 1 : Math.max(1, paint - band),
    hi = paint + band;
  let atLo = 0,
    atHi = 0,
    viol = 0,
    far = 0;
  for (const p of pts) {
    const x = w(p);
    if (x - lo < AT_BOUND) atLo++;
    if (hi - x < AT_BOUND) atHi++;
    if (Math.abs(x - paint) > 2) far++;
    viol = Math.max(viol, lo - x, x - hi);
  }
  const n = pts.length;
  return { atLo: atLo / n, atHi: atHi / n, far: far / n, viol, nLo: atLo, nHi: atHi, n };
}

function report(
  key: string,
  r: RunResult,
  start: (ViewParts | null)[],
  end: (ViewParts | null)[],
  paint: number,
  band: number,
  A: ReturnType<typeof sceneSetup>["A"],
  pts: V3[],
) {
  const E0 = r.history[0].E,
    E1 = r.history.at(-1)!.E;
  const lost = r.dropped.length + r.topologyDropped.length;
  const qs = r.history.flatMap((h) => (h.bounded ? [h.bounded] : []));
  const sh = boundShares(A, r.coeffs, pts, paint, band);
  const idx = common([start, end]);
  const sum = (l: (ViewParts | null)[], k: keyof ViewParts) => idx.reduce((a, i) => a + l[i]![k], 0);
  store.log(
    `${key}: ${r.stop} after ${r.iterations} steps (${r.minutes.toFixed(1)} min); E ${fmt(E0)} → ${fmt(E1)} ` +
      `(−${(((E0 - E1) / E0) * 100).toFixed(1)}%); data ${r.history.at(-1)!.data.toFixed(4)}; ` +
      `views dropped ${r.dropped.length} at the start, ${r.topologyDropped.length} for topology` +
      (r.topologyChanges === undefined ? "" : ` (${r.topologyChanges} topology changes in all)`) +
      (lost > 1.6 ? " — OVER 10%" : ""),
  );
  store.log(
    `${key}: on ${idx.length} views valid at both ends, mean TV ${fmt(sum(start, "tv") / idx.length)} → ` +
      `${fmt(sum(end, "tv") / idx.length)}, smooth ${fmt(sum(start, "smooth") / idx.length)} → ` +
      `${fmt(sum(end, "smooth") / idx.length)}, corners ${fmt(sum(start, "corner") / idx.length)} → ` +
      `${fmt(sum(end, "corner") / idx.length)}; corners ${sum(start, "corners")} → ${sum(end, "corners")}, ` +
      `pairs closer than 2σ ${sum(start, "close")} → ${sum(end, "close")}`,
  );
  store.log(
    `${key}: samples at lo ${sh.nLo}, at hi ${sh.nHi} (of ${sh.n}), ` +
      `more than 2 px from paint ${(sh.far * 100).toFixed(1)}%, worst violation ${sh.viol.toExponential(1)} px; ` +
      `QP per step ${qs.length ? mean(qs.map((q) => q.iterations)).toFixed(1) : "-"} it ` +
      `(max ${qs.length ? Math.max(...qs.map((q) => q.iterations)) : "-"}), ` +
      `${qs.length ? mean(qs.map((q) => q.seconds)).toFixed(2) : "-"} s (max ` +
      `${qs.length ? Math.max(...qs.map((q) => q.seconds)).toFixed(2) : "-"} s)`,
  );
}

/** Validation 8: held-out per-view log ratio SD between fields 1 and 3 steps apart. */
function heldOutNoise(key: string, M: ReturnType<typeof generalModel>, held: OrthoView[], sigma = SIGMA) {
  const fields = [10, 11, 13].map((k) => store.get<number[]>(`${key}.c${k}`));
  if (fields.some((f) => !f)) {
    store.log(`${key}: held-out noise skipped (the solve stopped before step 13)`);
    return;
  }
  let tvs = store.get<(number | null)[][]>(`${key}-held`);
  if (!tvs) {
    tvs = fields.map((c) => viewParts(M, Float64Array.from(c!), held, sigma).map((p) => p?.tv ?? null));
    store.put(`${key}-held`, tvs);
  }
  for (const k of [1, 2]) {
    const lr = held
      .map((_, i) => [tvs[0][i], tvs[k][i]])
      .filter(([a, b]) => a !== null && b !== null && a > 0 && b > 0)
      .map(([a, b]) => Math.log(b! / a!));
    const p = lr.length > 1 ? pairedRatios(lr) : { sd: NaN };
    store.log(
      `${key}: held-out per-view log ratio SD, steps 10 → ${k === 1 ? 11 : 13}: ${(p.sd * 100).toFixed(2)}% ` +
        `on ${lr.length} views (unblurred: 0.8% and 5.0%)`,
    );
  }
}

/** The band curve for one scene and paint, and its figures. */
function summary(
  pk: string,
  sc: Scene,
  A: ReturnType<typeof sceneSetup>["A"],
  pts: V3[],
  paint: number,
  start: Float64Array,
  start0: (ViewParts | null)[],
  runs: Map<number, { r: RunResult; end: (ViewParts | null)[] }>,
  M: ReturnType<typeof generalModel>,
  views: OrthoView[],
) {
  const idx = common([start0, ...[...runs.values()].map((x) => x.end)]);
  const m = (l: (ViewParts | null)[], k: keyof ViewParts) => mean(idx.map((i) => l[i]![k]));
  const free = runs.get(Infinity)!.end;
  const red = (k: "tv" | "smooth" | "corner", l: (ViewParts | null)[]) => m(start0, k) - m(l, k);
  const rows: { b: number; share: number; smooth: number; corner: number; atLo: number; atHi: number }[] = [];
  store.log(`${pk}: band curve on the ${idx.length} views valid at the start and every band's end`);
  for (const band of BANDS) {
    const { r, end } = runs.get(band)!;
    const sh = boundShares(A, r.coeffs, pts, paint, band);
    const row = {
      b: band,
      share: red("tv", end) / red("tv", free),
      smooth: red("smooth", end) / red("smooth", free),
      corner: red("corner", end) / red("corner", free),
      atLo: sh.atLo,
      atHi: sh.atHi,
    };
    rows.push(row);
    const oneSided = band !== Infinity && paint - band <= 1 ? " (one-sided: lo is wMin)" : "";
    store.log(
      `  ${bandName(band)}${oneSided}: mean TV ${fmt(m(end, "tv"))}; share of the unbounded reduction ` +
        `${(row.share * 100).toFixed(1)}% (smooth ${(row.smooth * 100).toFixed(1)}%, corners ` +
        `${(row.corner * 100).toFixed(1)}%); samples at lo ${sh.nLo}, at hi ${sh.nHi} (of ${sh.n})`,
    );
  }
  const finite = rows.filter((x) => x.b !== Infinity);
  const plot = (keys: ("share" | "smooth" | "corner" | "atLo" | "atHi")[], y: number, title: string) =>
    linePlot(
      keys.map((k, j) => ({
        name: k,
        x: finite.map((x) => x.b),
        y: finite.map((x) => x[k]),
        color: SERIES[j],
      })),
      { x: 0, y, w: 560, h: 280, title, xLabel: "band b (px)", yLabel: "fraction", legend: true },
    );
  saveFigure(
    `${DIR}/fig/${pk}-curve`,
    svgDoc(570, 640, [
      text(10, 20, `${sc.name}, paint ${paint} px: band sweep (σ = ${SIGMA}, ${STEPS} steps)`, {
        bold: true,
        size: 14,
      }),
      plot(["share", "smooth", "corner"], 30, "share of the unbounded E reduction"),
      plot(["atLo", "atHi"], 330, "share of samples at each bound"),
    ]),
  );
  const tag = sc.name.split(" ")[0];
  generalWidthMapFigure(
    `${DIR}/fig/${pk}-widths`,
    `${sc.name}, paint ${paint} px: widths after ${STEPS} steps, per band`,
    sc.surfaces,
    pts,
    [
      { name: "start", field: basisField(A, start) },
      ...BANDS.map((b) => ({
        name: bandName(b),
        field: basisField(A, Float64Array.from(runs.get(b)!.r.coeffs)),
      })),
    ],
    sc.extent,
  );
  solveHistoryFigure(
    `${DIR}/fig/${pk}-history`,
    `${sc.name}, paint ${paint} px: E per step, per band`,
    BANDS.map((b) => ({ name: bandName(b), history: runs.get(b)!.r.history })),
  );
  // two views' outlines per band: the view whose TV fell most unbounded, and the first view
  const best = idx.reduce(
    (a, i) => (start0[i]!.tv - free[i]!.tv > start0[a]!.tv - free[a]!.tv ? i : a),
    idx[0],
  );
  for (const vi of [...new Set([best, idx[0]])])
    for (const b of [undefined, ...BANDS]) {
      const c = b === undefined ? start : Float64Array.from(runs.get(b)!.r.coeffs);
      const f = M.field(c);
      const o = f.view(views[vi], { denseCheck: true, sigma: SIGMA, blurParts: true });
      generalOutlineFigure(
        `${DIR}/fig/${tag}-p${paint}-view${vi}-${b === undefined ? "start" : bandName(b)}`,
        `${sc.name}, paint ${paint}, view ${vi}, ${b === undefined ? "start" : bandName(b)}: blurred E ` +
          `${o.blur ? o.blur.tv.toFixed(4) : "invalid"}`,
        sc.surfaces,
        f.width,
        views[vi],
        o,
        sc.extent,
      );
    }
}

/**
 * The follow-up (plan §3, "Next"): with views kept through topology changes and the QP warm
 * started and batched,
 * 1. the QP's cost on the slowest sweep run (T4 paint 8, b = 0.5), 5 steps;
 * 2. the σ = 0 control for validation 8 (T4 paint 8, b = 2, 20 steps, the sweep's settings);
 * 3. b ∈ {2, 3, 4} to convergence (60 steps at most) on T4 and T3, paints 4 and 8.
 */
function longStudy() {
  const views = hemisphereViews(16).map((d) => orthoView(d));
  const held = rotatedViews(24, 7).map((d) => orthoView(d));
  const LONG: SolveSettings = { steps: 60, sigma: SIGMA, topologyLimit: Infinity };
  for (const sc of [earScene(), fingersScene()]) {
    const tag = sc.name.split(" ")[0];
    const { meshes, parts, samples, A } = sceneSetup(sc);
    const M = generalModel({ surfaces: sc.surfaces, meshes, basis: A, sigma: SIGMA });
    const pts: V3[] = Array.from({ length: samples.n }, (_, i) => [
      samples.p[3 * i],
      samples.p[3 * i + 1],
      samples.p[3 * i + 2],
    ]);
    if (tag === "T4") {
      const start = A.fit(() => 8);
      const qp = bandSolve("T4-p8-b0.5-qp", sc, meshes, parts, A, 8, 0.5, views, start, {
        ...LONG,
        steps: 5,
      });
      const qs = qp.history.flatMap((h) => (h.bounded ? [h.bounded] : []));
      store.log(
        `QP cost, T4 paint 8, b0.5, 5 steps: ${qs.map((q) => `${q.iterations}/${q.scans} adds/scans ${q.seconds.toFixed(1)} s`).join("; ")} ` +
          `(sweep, cold and one bound per scan: 457 adds and 80 s per step on average)`,
      );
      const key = "T4-p8-b2-s0";
      bandSolve(key, sc, meshes, parts, A, 8, 2, views, start, { steps: STEPS, sigma: 0 });
      heldOutNoise(key, M, held, 0);
    }
    for (const paint of PAINTS) {
      const pk = `${tag}-p${paint}`;
      const start = A.fit(() => paint);
      let start0 = store.get<(ViewParts | null)[]>(`${pk}-start`);
      if (!start0) store.put(`${pk}-start`, (start0 = viewParts(M, start, views)));
      const bands = [2, 3, 4];
      const runs = bands.map((band) => {
        const key = `${pk}-${bandName(band)}-long`;
        const r = bandSolve(key, sc, meshes, parts, A, paint, band, views, start, LONG);
        let end = store.get<(ViewParts | null)[]>(`${key}-end`);
        if (!end) store.put(`${key}-end`, (end = viewParts(M, Float64Array.from(r.coeffs), views)));
        report(key, r, start0, end, paint, band, A, pts);
        if (band === 2) heldOutNoise(key, M, held);
        return { band, r, end };
      });
      const idx = common([start0, ...runs.map((x) => x.end)]);
      const m = (l: (ViewParts | null)[]) => mean(idx.map((i) => l[i]!.tv));
      store.log(
        `${pk} (long): mean E on the ${idx.length} views valid at the start and every end: start ${fmt(m(start0))}`,
      );
      for (const { band, r, end } of runs) {
        const sh = boundShares(A, r.coeffs, pts, paint, band);
        store.log(
          `  ${bandName(band)}: ${fmt(m(end))} after ${r.iterations} steps (${r.stop}); data ${r.history.at(-1)!.data.toFixed(3)}; ` +
            `more than 2 px from paint ${(sh.far * 100).toFixed(1)}%; ${r.topologyChanges ?? "?"} topology changes`,
        );
      }
      generalWidthMapFigure(
        `${DIR}/fig/${pk}-long-widths`,
        `${sc.name}, paint ${paint} px: widths at convergence, per band`,
        sc.surfaces,
        pts,
        [
          { name: "start", field: basisField(A, start) },
          ...runs.map((x) => ({
            name: bandName(x.band),
            field: basisField(A, Float64Array.from(x.r.coeffs)),
          })),
        ],
        sc.extent,
      );
      solveHistoryFigure(
        `${DIR}/fig/${pk}-long-history`,
        `${sc.name}, paint ${paint} px: E per step to convergence, per band`,
        runs.map((x) => ({ name: bandName(x.band), history: x.r.history })),
      );
    }
  }
}

/**
 * The continuation study (WF_STUDY=bandcont): are the wider bands' worse ends local stalls?
 * The long runs all started from the paint, and E came out non-monotone in b (T4 p4 b4 >
 * b3, T3 p8 b3, b4 > b2) although each band contains the narrower ones. Here each wider band
 * starts from the best narrower end instead, which it contains, so LM can only go lower:
 * - b3 from the b2 long run's end;
 * - b4 from the best of the b2 and b3 long ends and the b3 continuation's end.
 * Needs the long runs' stored results in WF_OUT.
 */
function contStudy() {
  const views = hemisphereViews(16).map((d) => orthoView(d));
  const LONG: SolveSettings = { steps: 60, sigma: SIGMA, topologyLimit: Infinity };
  for (const sc of [earScene(), fingersScene()]) {
    const tag = sc.name.split(" ")[0];
    const { meshes, parts, samples, A } = sceneSetup(sc);
    const M = generalModel({ surfaces: sc.surfaces, meshes, basis: A, sigma: SIGMA });
    const pts: V3[] = Array.from({ length: samples.n }, (_, i) => [
      samples.p[3 * i],
      samples.p[3 * i + 1],
      samples.p[3 * i + 2],
    ]);
    for (const paint of PAINTS) {
      const pk = `${tag}-p${paint}`;
      const start0 = store.get<(ViewParts | null)[]>(`${pk}-start`);
      const ends = new Map<string, { band: number; r: RunResult; end: (ViewParts | null)[] }>();
      for (const band of [2, 3, 4]) {
        const key = `${pk}-${bandName(band)}-long`;
        const r = store.get<RunResult>(key),
          end = store.get<(ViewParts | null)[]>(`${key}-end`);
        if (!start0 || !r || !end) throw new Error(`${key}: the long run's results are missing from WF_OUT`);
        ends.set(key, { band, r, end });
      }
      const idx = () => common([start0!, ...[...ends.values()].map((x) => x.end)]);
      const m = (l: (ViewParts | null)[]) => mean(idx().map((i) => l[i]!.tv));
      const cont = (band: number, from: string[]) => {
        const best = from.reduce((a, b) => (m(ends.get(b)!.end) <= m(ends.get(a)!.end) ? b : a));
        const key = `${pk}-${bandName(band)}-cont`;
        store.log(`${key}: starting from ${best} (mean E ${fmt(m(ends.get(best)!.end))})`);
        const c0 = Float64Array.from(ends.get(best)!.r.coeffs);
        const r = bandSolve(key, sc, meshes, parts, A, paint, band, views, c0, LONG);
        let end = store.get<(ViewParts | null)[]>(`${key}-end`);
        if (!end) store.put(`${key}-end`, (end = viewParts(M, Float64Array.from(r.coeffs), views)));
        report(key, r, start0!, end, paint, band, A, pts);
        ends.set(key, { band, r, end });
      };
      cont(3, [`${pk}-b2-long`]);
      cont(4, [`${pk}-b2-long`, `${pk}-b3-long`, `${pk}-b3-cont`]);
      store.log(`${pk} (continuation): mean E on the ${idx().length} views valid at the start and every end`);
      for (const [key, { band, r, end }] of ends) {
        const sh = boundShares(A, r.coeffs, pts, paint, band);
        store.log(
          `  ${key}: ${fmt(m(end))} after ${r.iterations} steps (${r.stop}); data ${r.history.at(-1)!.data.toFixed(3)}; ` +
            `more than 2 px from paint ${(sh.far * 100).toFixed(1)}%`,
        );
      }
      const conts = [...ends].filter(([k]) => k.endsWith("-cont"));
      generalWidthMapFigure(
        `${DIR}/fig/${pk}-cont-widths`,
        `${sc.name}, paint ${paint} px: widths, each wider band started from the best narrower end`,
        sc.surfaces,
        pts,
        [...ends].map(([k, x]) => ({
          name: k.slice(pk.length + 1),
          field: basisField(A, Float64Array.from(x.r.coeffs)),
        })),
        sc.extent,
      );
      solveHistoryFigure(
        `${DIR}/fig/${pk}-cont-history`,
        `${sc.name}, paint ${paint} px: E per step, continuation runs`,
        conts.map(([k, x]) => ({ name: k.slice(pk.length + 1), history: x.r.history })),
      );
    }
  }
}

describe.skipIf(!TOKENS.includes("bandcont"))(
  "width field band study, continuation (WF_STUDY=bandcont)",
  () => {
    it("starts each wider band from the best narrower end", () => {
      if (!OUT) throw new Error("the band study needs WF_OUT (its log, checkpoints and figures)");
      runStudy(contStudy);
    }, 172_800_000);
  },
);

describe.skipIf(!RUN_LONG)("width field band study, follow-up (WF_STUDY=bandlong)", () => {
  it("measures the QP, the σ = 0 control, and b ∈ {2, 3, 4} to convergence", () => {
    if (!OUT) throw new Error("the band study needs WF_OUT (its log, checkpoints and figures)");
    runStudy(longStudy);
  }, 172_800_000);
});

describe.skipIf(!RUN)("width field band study (WF_STUDY=band)", () => {
  it("sweeps the band on T3 and T4 at paints 4 and 8", () => {
    if (!OUT) throw new Error("the band study needs WF_OUT (its log, checkpoints and figures)");
    runStudy(study);
  }, 86_400_000);
});
