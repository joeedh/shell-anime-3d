import { describe, it } from "vitest";
import { AmbientBasis } from "../src/widthfield/ambient";
import { basisField } from "../src/widthfield/basis";
import { earScene } from "../src/widthfield/general/shapes";
import { generalModel } from "../src/widthfield/general/solve_model";
import { orthoView } from "../src/widthfield/outline";
import type { OrthoView, V3 } from "../src/widthfield/outline";
import { hemisphereViews, rotatedViews } from "../src/widthfield/views";
import { bandSolve, boundShares, common, digest, mean, SIGMA, viewParts } from "./harness/band";
import type { RunResult, ViewParts } from "./harness/band";
import {
  angleDeg,
  BAND,
  gainFigure,
  gains,
  logRun,
  LONG,
  MAX_ROUNDS,
  MIN_ANGLE,
  projection,
  RESTART_TOL,
} from "./harness/coupling";
import { generalOutlineFigure, generalWidthMapFigure, solveHistoryFigure } from "./harness/general_figures";
import { sceneSetup } from "./harness/general_setup";
import { fmt, OUT, readStore, runStudy, store } from "./harness/study";

/**
 * The coupling study's basin control on T4, paint 8 (`docs/plans/width-field-coupling.md`,
 * "Control, redesigned"): B60 stalls at both spacings, yet an older h = 30 field (X30, the
 * ec69499 B30b) scored lower. Is that h = 30, or the basin it started in?
 *
 * 1. Score X30, the old Q60 and B60 afresh, paired, on the solve views and the old held-out views.
 *    Stops if X30's lead over B60 is gone, or rests on LEAD_VIEWS views. WF_STAGE=score ends here.
 * 2. X30p: LM at h = 30 from X30, with restarts. 3. Y60: the same at h = 60 from the old Q60,
 *    where X30 itself started.
 * 4. X30p fitted at h = 60 and scored before any LM; LM from it (X60) only if it is not within
 *    RESTART_TOL of X30p on the solve views.
 * 5. The best h = 60 end (by solve views only) against X30p on fresh held-out views.
 *
 * It can show that h = 60 is enough. A gain for h = 30 still needs the plan's confirmation (the
 * h = 60 end refined to h = 30, and a second start).
 *
 * WF_STUDY=coupling-basin; WF_OUT (required) for the log, checkpoints and figures; WF_COUPLING
 * (required) the store with B60 (R60 rounds); WF_COUPLING_OLD (required) the store with X30 and
 * the old Q60. Both are only read.
 */

const RUN = (process.env.WF_STUDY ?? "").split(/[,\s]+/).includes("coupling-basin");
const DIR = OUT ?? "";
const PAINT = 8;
const PK = `T4-p${PAINT}`;
/** X30's lead must survive without its this many best views. */
const LEAD_VIEWS = 2;
/** Fresh held-out views closer than this to an old held-out view are left out (degrees). */
const FRESH_ANGLE = 5;
/** The three fields' mean TV on the solve views as recorded, to confirm the right ones loaded. */
const RECORDED = { B60: 1.0211, Q60: 1.2738, X30: 1.016 };

function basin() {
  const need = (k: string) => {
    const v = process.env[k];
    if (!v) throw new Error(`the basin control needs ${k}`);
    return v;
  };
  const now = readStore(need("WF_COUPLING")),
    old = readStore(need("WF_COUPLING_OLD"));
  const sc = earScene();
  const { meshes, parts, samples, A } = sceneSetup(sc);
  const A30 = new AmbientBasis(samples, 30);
  const pts: V3[] = Array.from({ length: samples.n }, (_, i) => [
    samples.p[3 * i],
    samples.p[3 * i + 1],
    samples.p[3 * i + 2],
  ]);
  const load = (st: typeof now, key: string, B: AmbientBasis) => {
    const r = st.get<RunResult>(key);
    if (!r) throw new Error(`${key} is not in ${st.dir}`);
    if (r.coeffs.length !== B.P) throw new Error(`${key}: ${r.coeffs.length} coefficients, P is ${B.P}`);
    return Float64Array.from(r.coeffs);
  };
  const last = [4, 3, 2, 1].find((k) => now.get(`${PK}-R60-${k}`));
  const B60 = load(now, `${PK}-R60-${last}`, A),
    Q60 = load(old, `${PK}-Q60`, A),
    X30 = load(old, `${PK}-B30b`, A30);

  // views: the solve views, the old held-out ones, and fresh ones away from both
  const solveDirs = hemisphereViews(16);
  const far = (d: V3, from: V3[], deg: number) => from.every((s) => angleDeg(d, s) >= deg);
  const heldDirs = rotatedViews(128, 7).filter((d) => far(d, solveDirs, MIN_ANGLE));
  const freshDirs = rotatedViews(256, 11).filter(
    (d) => far(d, solveDirs, MIN_ANGLE) && far(d, heldDirs, FRESH_ANGLE),
  );
  const dirs = { solve: solveDirs, held: heldDirs, fresh: freshDirs };
  const toViews = (ds: V3[]): OrthoView[] => ds.map((d) => orthoView(d));
  const views = { solve: toViews(solveDirs), held: toViews(heldDirs), fresh: toViews(freshDirs) };
  store.log(`views: ${solveDirs.length} solve, ${heldDirs.length} old held-out, ${freshDirs.length} fresh`);
  const nearest = (d: V3) => Math.min(...solveDirs.map((s) => angleDeg(d, s)));

  // every field is scored through the h = 30 model (refinement is exact)
  const M30 = generalModel({ surfaces: sc.surfaces, meshes, basis: A30, sigma: SIGMA });
  const up = (c: Float64Array) => (c.length === A30.P ? c : A.refineTo(A30, c));
  const score = (name: string, c: Float64Array, set: keyof typeof views) => {
    const key = `${PK}-basin-${set}-${name}-${digest(c)}`;
    let v = store.get<(ViewParts | null)[]>(key);
    if (!v) store.put(key, (v = viewParts(M30, up(c), views[set])));
    return v;
  };
  const meanTV = (v: (ViewParts | null)[]) => mean(v.filter((p) => p !== null).map((p) => p.tv));
  const invalid = (v: (ViewParts | null)[]) => v.flatMap((p, i) => (p ? [] : [i]));
  const compare = (
    label: string,
    H: [string, Float64Array],
    B: [string, Float64Array],
    set: "held" | "fresh",
  ) =>
    gains(`${PK} ${set} views, ${label}`, score(...H, set), score(...B, set), dirs[set].map(nearest), null);

  // 1. the three stored fields, afresh
  const stored = { B60, Q60, X30 };
  for (const [name, c] of Object.entries(stored) as [keyof typeof stored, Float64Array][]) {
    const v = score(name, c, "solve"),
      tv = meanTV(v);
    const sh = boundShares(name === "X30" ? A30 : A, Array.from(c), pts, PAINT, BAND);
    store.log(
      `${name}: mean TV ${tv.toPrecision(6)} on the solve views (recorded ${RECORDED[name]}), invalid views ` +
        `[${invalid(v).join(", ")}]; at lo ${sh.nLo}, at hi ${sh.nHi}, worst violation ${sh.viol.toExponential(1)} px`,
    );
    if (Math.abs(tv / RECORDED[name] - 1) > 0.002) throw new Error(`${name} is not the recorded field`);
    if (sh.viol > 1e-6) throw new Error(`${name} leaves the band`);
  }
  for (const set of ["solve", "held"] as const) {
    const at = (n: keyof typeof stored) => score(n, stored[n], set);
    const angles = set === "held" ? heldDirs.map(nearest) : undefined;
    const g = gains(`${PK} ${set} views, B60 → X30`, at("B60"), at("X30"), angles, null);
    gains(`${PK} ${set} views, B60 → Q60 (old)`, at("B60"), at("Q60"), angles, null);
    gains(`${PK} ${set} views, Q60 (old) → X30`, at("Q60"), at("X30"), angles, null);
    if (set === "held")
      gainFigure(`${DIR}/fig/${PK}-basin-old-gains`, `T4, paint ${PAINT}: held-out gain, B60 → old B30b`, g);
  }
  const hB = score("B60", B60, "held"),
    hX = score("X30", X30, "held");
  const lead = common([hB, hX])
    .map((i) => ({ i, d: hB[i]!.tv - hX[i]!.tv }))
    .sort((a, b) => b.d - a.d);
  const total = lead.reduce((a, x) => a + x.d, 0),
    rest = total - lead.slice(0, LEAD_VIEWS).reduce((a, x) => a + x.d, 0);
  const show = (xs: typeof lead) => xs.map((x) => `${x.i} (${x.d.toFixed(2)})`).join(", ");
  store.log(
    `${PK}: X30's held-out lead over B60 sums to ${total.toFixed(2)} over ${lead.length} views (mean ` +
      `${(total / lead.length).toFixed(4)}), ${rest.toFixed(2)} without its best ${LEAD_VIEWS}; ` +
      `most for X30: ${show(lead.slice(0, 6))}; most against: ${show(lead.slice(-6).reverse())}`,
  );
  const outlines = (tag: string, set: keyof typeof views, i: number, fs: [string, Float64Array][]) => {
    for (const [name, c] of fs) {
      const f = M30.field(up(c));
      const o = f.view(views[set][i], { denseCheck: true, sigma: SIGMA, blurParts: true });
      generalOutlineFigure(
        `${DIR}/fig/${PK}-basin-${set}${i}-${name}`,
        `T4, paint ${PAINT}, ${set} view ${i} (${tag}), ${name}: blurred E ${o.blur ? o.blur.tv.toFixed(4) : "invalid"}`,
        sc.surfaces,
        f.width,
        views[set][i],
        o,
        sc.extent,
      );
    }
  };
  outlines("most for X30", "held", lead[0].i, [
    ["B60", B60],
    ["X30", X30],
  ]);
  outlines("most against X30", "held", lead.at(-1)!.i, [
    ["B60", B60],
    ["X30", X30],
  ]);
  const go = rest > 0;
  store.log(
    go
      ? `${PK} gate: X30's lead holds without its best ${LEAD_VIEWS} views; the solves are worth running`
      : `${PK} gate: X30's lead is gone or rests on ${LEAD_VIEWS} views; stopping here, as planned`,
  );
  if (!go || process.env.WF_STAGE === "score") return;

  // 2 and 3. the same start at both spacings, with the same restarts
  const rounds = (name: string, B: AmbientBasis, start: Float64Array) => {
    const runs: { name: string; r: RunResult }[] = [];
    let c = start,
      settled = false;
    for (let k = 1; k <= MAX_ROUNDS && !settled; k++) {
      const key = `${PK}-basin-${name}-${k}`;
      const r = bandSolve(key, sc, meshes, parts, B, PAINT, BAND, views.solve, c, LONG);
      logRun(key, r);
      runs.push({ name: `${name}-${k}`, r });
      c = Float64Array.from(r.coeffs);
      const E0 = r.history[0].E,
        E1 = r.history.at(-1)!.E;
      settled = r.stop === "converged-E" && (E0 - E1) / E0 < RESTART_TOL;
    }
    const whole = runs.every(({ r }) => !r.dropped.length);
    if (!settled) store.log(`${PK} ${name}: NOT SETTLED after ${runs.length} rounds`);
    if (!whole) store.log(`${PK} ${name}: A VIEW WAS LEFT OUT at a start; its E is not a 16-view mean`);
    return { c, ok: settled && whole, runs };
  };
  const X = rounds("X30p", A30, X30);
  const Y = rounds("Y60", A, Q60);

  // 4. can h = 60 represent X30p at all?
  const fit = projection(`${PK}-basin`, A, A30, Array.from(X.c), samples, pts, PAINT, Y.c);
  const sX = score("X30p", X.c, "solve"),
    sP = score("Pi", fit.banded, "solve");
  const tX = meanTV(sX),
    tP = meanTV(sP);
  const represents = !invalid(sP).length && tP <= tX * (1 + RESTART_TOL);
  store.log(
    `${PK}: X30p ${tX.toPrecision(6)} on the solve views, its h = 60 fit ${tP.toPrecision(6)} ` +
      `(${((tP / tX - 1) * 100).toFixed(2)}%), invalid views [${invalid(sP).join(", ")}]: h = 60 ` +
      `${represents ? "represents it" : "does not represent it as it stands; LM from the fit (X60)"}`,
  );
  const X60 = represents ? { c: fit.banded, ok: true, runs: [] } : rounds("X60", A, fit.banded);

  // 5. the best h = 60 end, chosen on the solve views, against X30p on fresh views
  const ends = [
    { name: "B60", c: B60, ok: true },
    { name: "Y60", c: Y.c, ok: Y.ok },
    { name: represents ? "Pi" : "X60", c: X60.c, ok: X60.ok },
  ].map((e) => ({ ...e, v: score(e.name, e.c, "solve") }));
  const whole = ends.filter((e) => !invalid(e.v).length);
  if (!whole.length) throw new Error("no h = 60 end is valid on every solve view");
  const best = whole.reduce((a, b) => (meanTV(b.v) < meanTV(a.v) ? b : a));
  store.log(
    `${PK}: h = 60 ends on the solve views: ` +
      ends.map((e) => `${e.name} ${fmt(meanTV(e.v))} (invalid [${invalid(e.v).join(", ")}])`).join(", ") +
      `; best ${best.name}; X30p ${fmt(tX)} (invalid [${invalid(sX).join(", ")}])`,
  );
  const ok = best.ok && X.ok && !invalid(sX).length;
  const g = gains(
    `${PK} fresh views, ${best.name} → X30p`,
    score(best.name, best.c, "fresh"),
    score("X30p", X.c, "fresh"),
    freshDirs.map(nearest),
    ok,
  );
  if (g.ci[0] > 0)
    store.log(`${PK}: a gain for h = 30 is provisional: it needs the cross-back solve and a second start`);
  for (const e of ends) if (e !== best) compare(`${e.name} → X30p`, [e.name, e.c], ["X30p", X.c], "fresh");

  gainFigure(
    `${DIR}/fig/${PK}-basin-gains`,
    `T4, paint ${PAINT}: gain on fresh held-out views, ${best.name} (h = 60) → X30p (h = 30)`,
    g,
  );
  solveHistoryFigure(
    `${DIR}/fig/${PK}-basin-history`,
    `T4, paint ${PAINT}: E per step from the old start, h = 30 (X30p) and h = 60 (Y60)`,
    [...X.runs, ...Y.runs, ...X60.runs].map(({ name, r }) => ({ name, history: r.history })),
  );
  generalWidthMapFigure(
    `${DIR}/fig/${PK}-basin-widths`,
    `T4, paint ${PAINT}, b = ${BAND}: widths of B60, ${best.name} and X30p`,
    sc.surfaces,
    pts,
    [
      { name: "B60", field: basisField(A, B60) },
      { name: best.name, field: basisField(A, best.c) },
      { name: "X30p", field: basisField(A30, X.c) },
    ],
    sc.extent,
  );
  if (g.idx.length)
    for (const [tag, x] of [
      ["largest gain", Math.max(...g.g)],
      ["largest loss", Math.min(...g.g)],
    ] as const)
      outlines(tag, "fresh", g.idx[g.g.indexOf(x)], [
        [best.name, best.c],
        ["X30p", X.c],
      ]);
}

describe.skipIf(!RUN)("coupling study: the basin control (WF_STUDY=coupling-basin)", () => {
  it("compares h = 60 and h = 30 from the old T4 start", () => {
    if (!OUT) throw new Error("needs WF_OUT (its log, checkpoints and figures)");
    runStudy(basin);
  }, 172_800_000);
});
