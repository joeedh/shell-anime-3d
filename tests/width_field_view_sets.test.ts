import { describe, it } from "vitest";
import type { V3 } from "../src/widthfield/outline";
import { rotatedViews } from "../src/widthfield/views";
import type { RunResult, ViewParts } from "./harness/band";
import { angleDeg } from "./harness/coupling";
import { sceneSetup } from "./harness/general_setup";
import { lostKeys, lostReasons } from "./harness/lost_trials";
import { linePlot, saveFigure, svgDoc, text } from "./harness/plot";
import { OUT, readStore, runStudy, store } from "./harness/study";
import { hemisphereFigure, scoreKey, TEST } from "./harness/views";
import { fixedSettings, legKey, PAINT, QUICK, scene, SCENE, SPECS, sumKey } from "./harness/views_runs";
import type { RunSummary } from "./harness/views_runs";

/**
 * Why some view sets solve better than others on T3 (`docs/plans/view-sets.md`, stage 1).
 *
 * Reads the views study's T3 store (VIEWS_SRC, default out/width-field/views-t3) and never
 * rescores: its scores were made by the outline code at c6b337c, so a missing one is an error.
 * Writes only to WF_OUT. WF_STUDY=view-sets, VIEWS_SCENE=T3, VIEWS_QUICK unset.
 */

const RUN = (process.env.WF_STUDY ?? "").split(/[,\s]+/).includes("view-sets");
const SRC = process.env.VIEWS_SRC ?? "out/width-field/views-t3";
const RUNS = ["P16a", "P16b", "P16c", "P16d", "P64a", "P64b"];
const P16 = RUNS.slice(0, 4);
const DRAWS = 2000;
/** The coverage score's angular scale, in degrees. */
const SCALE = 10;

const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;

/** Ranks with ties averaged, 1-based. */
function ranks(x: number[]) {
  const idx = x.map((_, i) => i).sort((a, b) => x[a] - x[b]);
  const r = new Array<number>(x.length);
  for (let i = 0; i < idx.length;) {
    let j = i;
    while (j + 1 < idx.length && x[idx[j + 1]] === x[idx[i]]) j++;
    for (let k = i; k <= j; k++) r[idx[k]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return r;
}

function spearman(x: number[], y: number[]) {
  const a = ranks(x),
    b = ranks(y);
  const ma = mean(a),
    mb = mean(b);
  let num = 0,
    da = 0,
    db = 0;
  for (let i = 0; i < a.length; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

/** The angle from d to the nearest view of a set; antipodes are the same view (`angleDeg`). */
const nearest = (d: V3, set: V3[]) => Math.min(...set.map((e) => angleDeg(d, e)));

function analysis() {
  if (SCENE !== "T3") throw new Error("needs VIEWS_SCENE=T3");
  if (QUICK) throw new Error("VIEWS_QUICK must be unset");
  const src = readStore(SRC);
  const sc = scene();
  const { A } = sceneSetup(sc);
  const paint = A.fit(() => PAINT);
  const T = TEST;
  const scores = (name: string, c: Float64Array) => {
    const v = src.get<(ViewParts | null)[]>(scoreKey(c, T));
    if (!v || v.length !== T.length)
      throw new Error(`${name}: no stored scores on T in ${SRC}; not rescoring`);
    return v;
  };
  const P = scores("paint", paint);
  const runs = RUNS.map((name) => {
    const s = src.get<RunSummary>(sumKey(name));
    if (!s) throw new Error(`${name}: no run summary in ${SRC}`);
    const spec = SPECS[name];
    if ("r" in spec) throw new Error(`${name} is not a fixed-view run`);
    return {
      name,
      dirs: spec.dirs,
      lambda: spec.lambda,
      s,
      chosen: scores(`${name} chosen`, Float64Array.from(s.c)),
      last: scores(`${name} last`, Float64Array.from(s.last)),
    };
  });
  const common = T.map((_, j) => j).filter((j) => P[j] && runs.every((r) => r.chosen[j]));
  store.log(`view sets: ${common.length} of ${T.length} T views valid in the paint and every chosen field`);
  // Means over last ends use the views valid in every last end too; it can be invalid where chosen is not.
  const commonLast = common.filter((j) => runs.every((r) => r.last[j]));
  const lastBad = runs.filter((r) => common.some((j) => !r.last[j])).map((r) => r.name);
  store.log(
    `view sets: ${commonLast.length} of those also valid in every last end` +
      (lastBad.length ? ` (invalid somewhere in ${lastBad.join(", ")})` : ""),
  );
  const at = (v: (ViewParts | null)[], j: number) => v[j]!;
  const m = (v: (ViewParts | null)[], f: (p: ViewParts) => number, idx = common) =>
    mean(idx.map((j) => f(at(v, j))));
  const resid = (p: ViewParts) => p.tv - p.smooth - p.corner;

  // 1a: where the gap sits
  store.log(
    "1a: run, mean tv, smooth, corner, residual, corners per view (chosen field; last end's tv over the views valid in every last end)",
  );
  for (const v of [{ name: "paint", chosen: P, last: P }, ...runs])
    store.log(
      `  ${v.name}: ${m(v.chosen, (p) => p.tv).toFixed(4)}, ${m(v.chosen, (p) => p.smooth).toFixed(4)}, ` +
        `${m(v.chosen, (p) => p.corner).toFixed(4)}, ${m(v.chosen, resid).toFixed(4)}, ` +
        `${m(v.chosen, (p) => p.corners).toFixed(3)}; last ${m(v.last, (p) => p.tv, commonLast).toFixed(4)}`,
    );
  const byName = new Map(runs.map((r) => [r.name, r]));
  const spread = (which: "chosen" | "last") => {
    const e = P16.map((n) => m(byName.get(n)![which], (p) => p.tv, which === "last" ? commonLast : common));
    return Math.log(Math.max(...e) / Math.min(...e));
  };
  store.log(
    `1a: P16 spread in log: chosen fields ${spread("chosen").toFixed(4)}, last ends ${spread("last").toFixed(4)}`,
  );
  const pairs: [string, string][] = [
    ["P16a", "P64b"],
    ["P16a", "P16d"],
  ];
  const curves: { name: string; x: number[]; y: number[] }[] = [];
  for (const [a, b] of pairs) {
    const ra = byName.get(a)!.chosen,
      rb = byName.get(b)!.chosen;
    const d = (f: (p: ViewParts) => number) => m(ra, f) - m(rb, f);
    const gap = d((p) => p.tv);
    store.log(
      `1a: ${a} − ${b}: Δtv ${gap.toFixed(4)} = Δsmooth ${d((p) => p.smooth).toFixed(4)} + Δcorner ${d((p) => p.corner).toFixed(4)} + Δresidual ${d(resid).toFixed(4)}`,
    );
    // 1b: how concentrated the gap is
    const per = common
      .map((j) => ({ j, dt: at(ra, j).tv - at(rb, j).tv, ca: at(ra, j).corners, cb: at(rb, j).corners }))
      .sort((x, y) => y.dt - x.dt);
    const total = per.reduce((s, x) => s + x.dt, 0);
    let acc = 0,
      half = 0,
      most = 0;
    const ys: number[] = [];
    per.forEach((x, i) => {
      acc += x.dt;
      ys.push(acc / total);
      if (!half && acc >= 0.5 * total) half = i + 1;
      if (!most && acc >= 0.9 * total) most = i + 1;
    });
    store.log(
      `1b: ${a} − ${b}: half of Δtv from ${half} views, 90% from ${most}, of ${per.length}; ` +
        `views with Δtv > 0: ${per.filter((x) => x.dt > 0).length}`,
    );
    store.log(
      `1b: ${a} − ${b}, top 10 (view: Δtv, corners ${a} → ${b}): ` +
        per
          .slice(0, 10)
          .map((x) => `T${x.j}: ${x.dt.toFixed(3)}, ${x.ca} → ${x.cb}`)
          .join("; "),
    );
    curves.push({ name: `${a} − ${b}`, x: ys.map((_, i) => i + 1), y: ys });
  }

  // 1c: paired coverage test over the P16 runs, against random rotations of the same pattern
  const p16 = P16.map((n) => byName.get(n)!);
  const stat = (sets: V3[][]) =>
    mean(
      common.map((j) =>
        spearman(
          sets.map((s) => nearest(T[j], s)),
          p16.map((r) => at(r.chosen, j).tv),
        ),
      ),
    );
  const obs = stat(p16.map((r) => r.dirs));
  const nul: number[] = [];
  for (let k = 0; k < DRAWS; k++) nul.push(stat(P16.map((_, i) => rotatedViews(16, 10000 + 4 * k + i))));
  const p = (nul.filter((x) => x >= obs).length + 1) / (DRAWS + 1);
  store.log(
    `1c: mean per-view Spearman(angle to the nearest solve view, E) over the P16 runs ${obs.toFixed(4)}; ` +
      `null mean ${mean(nul).toFixed(4)}, sd ${Math.sqrt(mean(nul.map((x) => (x - mean(nul)) ** 2))).toFixed(4)}; one-sided p ${p.toFixed(4)}`,
  );
  // descriptions: coverage score against mean E over all six runs, and overfitting within each run
  const cover = (set: V3[]) =>
    mean(common.map((j) => at(P, j).tv * Math.exp(-(nearest(T[j], set) ** 2) / (2 * SCALE * SCALE))));
  const cs = runs.map((r) => cover(r.dirs)),
    es = runs.map((r) => m(r.chosen, (q) => q.tv));
  store.log(
    `1c: coverage score (paint E weighted by exp(−θ²/2·${SCALE}°²)) and mean E: ` +
      runs.map((r, i) => `${r.name} ${cs[i].toFixed(3)}, ${es[i].toFixed(3)}`).join("; ") +
      `; Spearman over the six ${spearman(cs, es).toFixed(3)}`,
  );
  for (const r of runs) {
    const th = common.map((j) => nearest(T[j], r.dirs)),
      g = common.map((j) => 1 - at(r.chosen, j).tv / at(P, j).tv);
    store.log(
      `1c: ${r.name}: nearest-view angle ${Math.min(...th).toFixed(1)}–${Math.max(...th).toFixed(1)}°; ` +
        `Spearman(relative gain, angle) ${spearman(g, th).toFixed(3)}`,
    );
  }

  // 1d: the path, from the stored legs and lost trials
  const keys = lostKeys(SRC),
    reasons = lostReasons(SRC);
  for (const r of runs) {
    const set = fixedSettings(r.dirs, r.lambda);
    const legs: string[] = [];
    for (const name of ["b2", "b3", "r1", "r2"]) {
      const key = legKey(r.name, name, r.dirs, set);
      const res = src.get<RunResult>(key);
      if (!res) continue;
      const h = res.history;
      const lost = keys.filter((k) => k.startsWith(`${key}.lost`));
      // A lost trial can have several invalid views, so reasons count (trial, view) pairs.
      const why = new Map<string, number>();
      for (const k of lost)
        for (const w of reasons.get(k)?.values() ?? ["no logged reason"]) why.set(w, (why.get(w) ?? 0) + 1);
      legs.push(
        `${name}: ${res.stop}, ${res.iterations} steps, E ${h[0]?.E.toFixed(4)} → ${h.at(-1)?.E.toFixed(4)}, ` +
          `${lost.length} lost trials` +
          (why.size ? ` (invalid views: ${[...why].map(([w, n]) => `${n}× ${w}`).join("; ")})` : ""),
      );
    }
    store.log(`1d: ${r.name} (chosen ${r.s.chosen}): ${legs.join(" | ")}`);
  }

  // figures
  if (!OUT) return;
  hemisphereFigure(
    `${OUT}/fig/view-sets-map`,
    "T3: E per T view of each run's chosen field (crosses: its solve views)",
    T,
    runs.map((r) => ({ name: r.name, v: r.chosen, solve: r.dirs })),
  );
  saveFigure(
    `${OUT}/fig/view-sets-gap`,
    svgDoc(720, 470, [
      text(10, 20, "T3: share of the gap in mean E carried by the n largest views", { bold: true, size: 14 }),
      linePlot(curves, {
        x: 60,
        y: 40,
        w: 640,
        h: 380,
        xLabel: "views, largest Δtv first",
        yLabel: "share of Δtv",
      }),
    ]),
  );
  const lo = Math.min(obs, ...nul),
    hi = Math.max(obs, ...nul),
    nb = 40;
  const hist = new Array<number>(nb).fill(0);
  for (const x of nul) hist[Math.min(nb - 1, Math.floor(((x - lo) / (hi - lo || 1)) * nb))]++;
  saveFigure(
    `${OUT}/fig/view-sets-coverage-null`,
    svgDoc(720, 470, [
      text(10, 20, `T3: coverage statistic, random rotations (${DRAWS}) against the P16 sets`, {
        bold: true,
        size: 14,
      }),
      linePlot(
        [{ name: "random rotations", x: hist.map((_, i) => lo + ((i + 0.5) * (hi - lo)) / nb), y: hist }],
        {
          x: 60,
          y: 40,
          w: 640,
          h: 380,
          xLabel: "mean per-view Spearman (angle, E)",
          yLabel: "draws",
          vlines: [{ x: obs, label: `P16 sets ${obs.toFixed(3)}, p ${p.toFixed(3)}` }],
        },
      ),
    ]),
  );
}

describe.skipIf(!RUN)("view sets (WF_STUDY=view-sets)", () => {
  it("analyses why some view sets solve better, from the stored scores only", () => {
    if (!OUT) throw new Error("needs WF_OUT");
    runStudy(analysis);
  }, 7_200_000);
});
