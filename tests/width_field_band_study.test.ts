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
 * Runs with WF_STUDY containing "band"; WF_OUT (required) for the log, checkpoints and figures,
 * WF_BUDGET_MIN for a time budget. Resumes from checkpoints.
 */

const RUN = (process.env.WF_STUDY ?? "").includes("band");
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
}

/** Blurred TV and its parts per view (null where the outline is invalid). */
function viewParts(M: ReturnType<typeof generalModel>, c: Float64Array, views: OrthoView[]) {
  const f = M.field(c);
  return views.map((v): ViewParts | null => {
    const o = f.view(v, { denseCheck: true, sigma: SIGMA, blurParts: true });
    if (!o.valid || !o.blur) return null;
    let close = 0;
    for (const lp of o.blur.loops) {
      const at: number[] = [];
      lp.corner.forEach((k, j) => k && at.push(lp.p[j]));
      if (at.length < 2) continue;
      for (let i = 0; i < at.length; i++) {
        const d = i + 1 < at.length ? at[i + 1] - at[i] : at[0] + lp.L - at[i];
        if (d < 2 * SIGMA) close++;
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
): RunResult {
  const done = store.get<RunResult>(key);
  if (done) return done;
  const problem = generalProblem({ surfaces: sc.surfaces, meshes, sigma: SIGMA }, parts, () => paint, views);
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
    maxIter: STEPS,
    activeSet: true,
    lm: true,
    band: band === Infinity ? undefined : band,
    onStep: (_, s, c) => {
      accepted++;
      const q = s.bounded;
      store.log(
        `${key} step ${accepted}: E ${fmt(s.E)}, TV ${fmt(s.tv)}, data ${s.data.toFixed(4)}, t ${s.t}` +
          (q
            ? `; QP ${q.status} ${q.iterations} it, ${q.atLo} at lo, ${q.atHi} at hi, ${q.seconds.toFixed(2)} s`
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
  return { atLo: atLo / n, atHi: atHi / n, far: far / n, viol };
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
    `${key}: samples at lo ${(sh.atLo * 100).toFixed(1)}%, at hi ${(sh.atHi * 100).toFixed(1)}%, ` +
      `more than 2 px from paint ${(sh.far * 100).toFixed(1)}%, worst violation ${sh.viol.toExponential(1)} px; ` +
      `QP per step ${qs.length ? mean(qs.map((q) => q.iterations)).toFixed(1) : "-"} it ` +
      `(max ${qs.length ? Math.max(...qs.map((q) => q.iterations)) : "-"}), ` +
      `${qs.length ? mean(qs.map((q) => q.seconds)).toFixed(2) : "-"} s (max ` +
      `${qs.length ? Math.max(...qs.map((q) => q.seconds)).toFixed(2) : "-"} s)`,
  );
}

/** Validation 8: held-out per-view log ratio SD between fields 1 and 3 steps apart. */
function heldOutNoise(key: string, M: ReturnType<typeof generalModel>, held: OrthoView[]) {
  const fields = [10, 11, 13].map((k) => store.get<number[]>(`${key}.c${k}`));
  if (fields.some((f) => !f)) {
    store.log(`${key}: held-out noise skipped (the solve stopped before step 13)`);
    return;
  }
  let tvs = store.get<(number | null)[][]>(`${key}-held`);
  if (!tvs) {
    tvs = fields.map((c) => viewParts(M, Float64Array.from(c!), held).map((p) => p?.tv ?? null));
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
        `${(row.corner * 100).toFixed(1)}%); at lo ${(sh.atLo * 100).toFixed(1)}%, at hi ${(sh.atHi * 100).toFixed(1)}%`,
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

describe.skipIf(!RUN)("width field band study (WF_STUDY=band)", () => {
  it("sweeps the band on T3 and T4 at paints 4 and 8", () => {
    if (!OUT) throw new Error("the band study needs WF_OUT (its log, checkpoints and figures)");
    runStudy(study);
  }, 86_400_000);
});
