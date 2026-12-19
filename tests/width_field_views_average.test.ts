import { describe, it } from "vitest";
import { basisField } from "../src/widthfield/basis";
import { earScene } from "../src/widthfield/general/shapes";
import { generalModel } from "../src/widthfield/general/solve_model";
import type { V3 } from "../src/widthfield/outline";
import { AT_BOUND, mean, SIGMA } from "./harness/band";
import type { ViewParts } from "./harness/band";
import { angleDeg } from "./harness/coupling";
import { generalWidthMapFigure } from "./harness/general_figures";
import { sceneSetup } from "./harness/general_setup";
import { dotPlot, linePlot, saveFigure, svgDoc } from "./harness/plot";
import { fmt, OUT, runStudy, store } from "./harness/study";
import { hemisphereFigure, invalid, meanE, ratioOfMeans, scoreViews, TEST, VAL } from "./harness/views";
import type { Ratio } from "./harness/views";
import { PAINT, PK, SCENE, SPECS, storedLeg, sumKey, T2 } from "./harness/views_runs";
import type { RunSummary } from "./harness/views_runs";

/**
 * Stage C, part 1 of the solve-view study (`docs/plans/width-field-views.md`): does averaging
 * fixed-view runs help? Scoring only. It reads stage B's stored chosen fields and leg ends from
 * the same WF_OUT, averages them, and scores the means on T (and V, T2) against their members,
 * against joint solves on the same views and against the best of two runs on V.
 *
 * WF_STUDY=views-avg; WF_OUT must be stage B's. A missing stored result is an error: nothing is
 * solved here.
 */

const RUN = (process.env.WF_STUDY ?? "").split(/[,\s]+/).includes("views-avg");
const DIR = OUT ?? "";
const BAND = 3;
/** M64 against its members must be at most this on T (interval below 1), and T2_BAR on T2. */
const BAR = 0.93;
const T2_BAR = 0.95;
/** M32 against P64a above this: a joint solve beats averaging at equal views. */
const JOINT_BAR = 1.05;
/** W64a and W64b both at most this against their run: averaging within a run is pursued. */
const WITHIN_BAR = 0.95;
const FIXED = ["P16a", "P16b", "P16c", "P16d", "P32a", "P32b", "P64a", "P64b"] as const;
type Run = (typeof FIXED)[number];
const MEANS: Record<string, Run[]> = {
  M16ab: ["P16a", "P16b"],
  M16cd: ["P16c", "P16d"],
  M16: ["P16a", "P16b", "P16c", "P16d"],
  M32: ["P32a", "P32b"],
  M64: ["P64a", "P64b"],
};
/** Angle bins (degrees) to the nearest member solve view. */
const BINS = [0, 5, 10, 15, 90];

const meanOf = (cs: Float64Array[]) => {
  const m = new Float64Array(cs[0].length);
  for (const c of cs) for (let i = 0; i < m.length; i++) m[i] += c[i] / cs.length;
  return m;
};
const lerp = (a: Float64Array, b: Float64Array, t: number) => a.map((x, i) => x + t * (b[i] - x));
const dirsOf = (run: string) => {
  const s = SPECS[run];
  if ("r" in s) throw new Error(`${run} has no fixed views`);
  return s.dirs;
};
/** Per-view mean E of several fields; null where any is invalid. */
const avgViews = (vs: (ViewParts | null)[][]) =>
  vs[0].map((_, i) =>
    vs.every((v) => v[i]) ? ({ ...vs[0][i]!, tv: mean(vs.map((v) => v[i]!.tv)) } as ViewParts) : null,
  );

function average() {
  const sc = earScene();
  const { meshes, samples, A } = sceneSetup(sc);
  const M = generalModel({ surfaces: sc.surfaces, meshes, basis: A, sigma: SIGMA });
  const pts: V3[] = Array.from({ length: samples.n }, (_, i) => [
    samples.p[3 * i],
    samples.p[3 * i + 1],
    samples.p[3 * i + 2],
  ]);

  // stage B's chosen fields, and the leg ends the controls need
  const chosen = {} as Record<Run, Float64Array>;
  for (const run of FIXED) {
    const s = store.get<RunSummary>(sumKey(run));
    if (!s) throw new Error(`no stored result for ${run} (${sumKey(run)}); WF_OUT must be stage B's`);
    chosen[run] = Float64Array.from(s.c);
    store.log(`${run}: chosen ${s.chosen}`);
  }
  const legEnd = (run: string, name: string) => Float64Array.from(storedLeg(run, name).coeffs);
  const fields = new Map<string, Float64Array>();
  for (const [name, of] of Object.entries(MEANS)) fields.set(name, meanOf(of.map((r) => chosen[r])));
  for (const r of ["P64a", "P64b"] as const)
    fields.set(`W64${r.at(-1)}`, meanOf([legEnd(r, "b2"), legEnd(r, "r1")]));
  fields.set("I25", lerp(chosen.P64a, chosen.P64b, 0.25));
  fields.set("I75", lerp(chosen.P64a, chosen.P64b, 0.75));

  // spread in width space: area-weighted RMS and max of w_a - w_b, and the share of area where
  // the two sit at opposite bounds of the b = 3 band
  const lo = Math.max(1, PAINT - BAND),
    hi = PAINT + BAND;
  const spread = (label: string, cs: Float64Array[]) => {
    const pairs: [number, number][] = [];
    for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) pairs.push([i, j]);
    const ss = pairs.map(() => 0),
      mx = pairs.map(() => 0),
      opp = pairs.map(() => 0);
    let wsum = 0;
    const w = new Float64Array(cs.length);
    for (let k = 0; k < pts.length; k++) {
      const { ids, w: bw } = A.weights(pts[k]);
      for (let f = 0; f < cs.length; f++) {
        let s = 0;
        for (let i = 0; i < ids.length; i++) s += cs[f][ids[i]] * bw[i];
        w[f] = s;
      }
      const a = samples.w[k];
      wsum += a;
      pairs.forEach(([i, j], p) => {
        const d = w[i] - w[j];
        ss[p] += a * d * d;
        mx[p] = Math.max(mx[p], Math.abs(d));
        const atLo = (x: number) => x - lo < AT_BOUND,
          atHi = (x: number) => hi - x < AT_BOUND;
        if ((atLo(w[i]) && atHi(w[j])) || (atHi(w[i]) && atLo(w[j]))) opp[p] += a;
      });
    }
    const rms = mean(ss.map((x) => Math.sqrt(x / wsum)));
    store.log(
      `spread, ${label}: RMS ${rms.toFixed(4)} px (pairs ${ss.map((x) => Math.sqrt(x / wsum).toFixed(4)).join(", ")}), ` +
        `max ${Math.max(...mx).toFixed(3)} px, at opposite bounds ${((100 * mean(opp)) / wsum).toFixed(3)}% of area`,
    );
    return rms;
  };
  // the calibration: C's last three legs (the ones its chosen mean was made of)
  const cRms: number[] = [];
  for (const run of ["C1", "C2"]) {
    const s = store.get<RunSummary>(sumKey(run));
    if (!s) throw new Error(`no stored result for ${run}`);
    const legs = s.chosen.match(/leg\d+/g);
    if (!legs || legs.length !== 3)
      throw new Error(`${run}'s chosen field is not a mean of 3 legs: ${s.chosen}`);
    cRms.push(
      spread(
        `${run} ${legs.join(", ")}`,
        legs.map((l) => legEnd(run, l)),
      ),
    );
  }
  const sRms: Record<string, number> = {};
  for (const [name, of] of Object.entries(MEANS))
    sRms[name] = spread(
      `${name} (${of.join(", ")})`,
      of.map((r) => chosen[r]),
    );
  for (const r of ["P64a", "P64b"])
    spread(`W64${r.at(-1)} (${r} b2, r1)`, [legEnd(r, "b2"), legEnd(r, "r1")]);
  const cRef = mean(cRms);
  store.log(
    `spread against C's legs (${fmt(cRef)} px): ` +
      Object.entries(sRms)
        .map(([n, x]) => `${n} ${(x / cRef).toFixed(1)}×`)
        .join(", "),
  );

  // scores; members' are in the store already
  const onT = new Map<string, (ViewParts | null)[]>();
  for (const run of FIXED) onT.set(run, scoreViews(`${run} chosen T`, M, chosen[run], TEST));
  for (const [name, c] of fields) onT.set(name, scoreViews(`${name} T`, M, c, TEST));
  const t = (n: string) => onT.get(n)!;
  const nBad = (n: string) => invalid(t(n)).length;
  for (const n of onT.keys())
    store.log(
      `${n}: mean E on T ${fmt(meanE(t(n)))}, invalid on ${nBad(n)} views [${invalid(t(n)).join(", ")}]`,
    );
  // the validity cap: a mean invalid on more T views than its worst member plus 1 gets no verdict
  const capOk = (name: string, of: string[]) => {
    const ok = nBad(name) <= Math.max(...of.map(nBad)) + 1;
    if (!ok)
      store.log(
        `${name}: invalid on ${nBad(name)} T views, its worst member on ${Math.max(...of.map(nBad))}: NO VERDICT`,
      );
    return ok;
  };
  const ratio = (label: string, a: (ViewParts | null)[], b: (ViewParts | null)[]): Ratio =>
    ratioOfMeans(`${label} [invalid: ${invalid(a).length} and ${invalid(b).length}]`, a, b);

  // averaging ratio: each mean against its members' per-view mean
  const avgR: Record<string, Ratio> = {};
  for (const [name, of] of Object.entries(MEANS))
    avgR[name] = ratio(`T, ${name} against its members' mean`, avgViews(of.map(t)), t(name));
  ratio("T, M16 against M16ab and M16cd's mean", avgViews([t("M16ab"), t("M16cd")]), t("M16"));
  // equal-cost alternatives, and joint against averaged at equal views
  const best = ratio("T, M64 against P64b (lower on V of the two)", t("P64b"), t("M64"));
  ratio("T, M16ab against P32a (joint on the same views)", t("P32a"), t("M16ab"));
  ratio("T, M16cd against P32b (joint on the same views)", t("P32b"), t("M16cd"));
  ratio("T, M16 against P64a (joint on the same views)", t("P64a"), t("M16"));
  const joint = ratio("T, M32 against P64a (joint on the same views)", t("P64a"), t("M32"));
  // within one run, at no extra cost
  const within = (["a", "b"] as const).map((x) =>
    ratio(`T, W64${x} against P64${x} (b2 and r1 of one run)`, t(`P64${x}`), t(`W64${x}`)),
  );
  // along the segment from P64a to P64b
  const seg = ["P64a", "I25", "M64", "I75", "P64b"];
  const segViews = TEST.map((_, i) => i).filter((i) => seg.every((n) => t(n)[i]));
  const segE = seg.map((n) => mean(segViews.map((i) => t(n)[i]!.tv)));
  store.log(
    `T along P64a → P64b over ${segViews.length} views: ` +
      seg.map((n, k) => `${n} (t ${k / 4}) ${fmt(segE[k])}`).join(", "),
  );
  // gain by angle to the nearest member solve view
  for (const name of ["M64", "M32"]) {
    const of = MEANS[name],
      dirs = of.flatMap(dirsOf),
      near = TEST.map((d) => Math.min(...dirs.map((s) => angleDeg(d, s))));
    const ref = avgViews(of.map(t)),
      m = t(name);
    const parts = BINS.slice(0, -1).map((b0, k) => {
      const idx = TEST.map((_, i) => i).filter(
        (i) => near[i] >= b0 && near[i] < BINS[k + 1] && ref[i] && m[i],
      );
      const r = idx.reduce((x, i) => x + m[i]!.tv, 0) / idx.reduce((x, i) => x + ref[i]!.tv, 0);
      return `${b0}–${BINS[k + 1]}° ${idx.length ? r.toFixed(4) : "-"} (${idx.length} views)`;
    });
    store.log(
      `T, ${name} against its members' mean, by angle to the nearest solve view: ${parts.join(", ")}`,
    );
  }

  // V and T2 for the means; members' are in the store
  for (const name of Object.keys(MEANS)) {
    const v = scoreViews(`${name} V`, M, fields.get(name)!, VAL);
    const mv = MEANS[name].map((r) => scoreViews(`${r} r V`, M, chosen[r], VAL));
    ratio(`V, ${name} against its members' mean`, avgViews(mv), v);
  }
  const onT2 = (n: string, c: Float64Array) => scoreViews(`${n} T2`, M, c, T2);
  const t2R: Record<string, Ratio> = {};
  for (const [name, of] of Object.entries(MEANS))
    t2R[name] = ratio(
      `T2, ${name} against its members' mean`,
      avgViews(of.map((r) => onT2(r, chosen[r]))),
      onT2(name, fields.get(name)!),
    );
  const union = MEANS.M64.flatMap(dirsOf);
  const sv = scoreViews("M64 on its 128 solve views", M, fields.get("M64")!, union);
  store.log(
    `M64: mean E on its ${union.length} solve views ${fmt(meanE(sv))} (invalid on ${invalid(sv).length}), ` +
      `on T ${fmt(meanE(t("M64")))}, ratio ${(meanE(t("M64")) / meanE(sv)).toFixed(3)}`,
  );

  // the rule
  const m64 = avgR.M64;
  const checks: [string, boolean][] = [
    ["M64 passes the validity cap", capOk("M64", MEANS.M64)],
    [`M64 against its members ≤ ${BAR} on T, interval below 1`, m64.r <= BAR && m64.ci[1] < 1],
    [`M64 against its members ≤ ${T2_BAR} on T2`, t2R.M64.r <= T2_BAR],
    ["M64 beats P64b on T", best.r < 1],
    [
      "M16ab, M16cd and M32 against their members all below 1",
      ["M16ab", "M16cd", "M32"].every((n) => avgR[n].r < 1),
    ],
    [`M32 against P64a ≤ ${JOINT_BAR}`, joint.r <= JOINT_BAR],
  ];
  for (const n of ["M16ab", "M16cd", "M16", "M32"]) capOk(n, MEANS[n]);
  for (const [what, ok] of checks) store.log(`rule: ${what}: ${ok ? "yes" : "NO"}`);
  const pursue = checks.every(([, ok]) => ok);
  const inRun = within.every((r) => r.r <= WITHIN_BAR);
  store.log(
    `part 1 verdict: ${pursue ? "averaging runs goes to part 2" : "averaging runs is dropped"}; ` +
      `within one run (W64a ${within[0].r.toFixed(4)}, W64b ${within[1].r.toFixed(4)}): ` +
      `${inRun ? "both gain 5% or more, so averaging within a run is planned" : "not pursued"}`,
  );

  // figures
  const names = [...FIXED, ...fields.keys()];
  const dp = dotPlot(
    names.map((n) => ({ name: n, mean: meanE(t(n)), se: 0, note: `${nBad(n)} invalid` })),
    {
      x: 10,
      y: 10,
      w: 640,
      title: `T4, paint ${PAINT}: mean E on T, stage B's chosen fields and their means`,
      xLabel: "mean blurred TV over T",
      refs: [{ x: mean(["P16a", "P16b", "P16c", "P16d"].map((n) => meanE(t(n)))), label: "P16 mean" }],
    },
  );
  saveFigure(`${DIR}/fig/${PK}-avg-fields`, svgDoc(660, dp.height + 20, [dp.svg]));
  const wa = basisField(A, chosen.P64a),
    wb = basisField(A, chosen.P64b);
  generalWidthMapFigure(
    `${DIR}/fig/${PK}-avg-widths`,
    `T4, paint ${PAINT}: widths of P64a, P64b and their mean`,
    sc.surfaces,
    pts,
    [
      { name: "P64a", field: wa },
      { name: "P64b", field: wb },
      { name: "M64", field: basisField(A, fields.get("M64")!) },
    ],
    sc.extent,
  );
  generalWidthMapFigure(
    `${DIR}/fig/${PK}-avg-difference`,
    `T4, paint ${PAINT}: P64a − P64b (px)`,
    sc.surfaces,
    pts,
    [{ name: "P64a − P64b", field: (p) => wa(p) - wb(p) }],
    sc.extent,
  );
  hemisphereFigure(
    `${DIR}/fig/${PK}-avg-hemisphere-T`,
    `T4, paint ${PAINT}: E on T per view, P64a, P64b and their mean`,
    TEST,
    [
      { name: "P64a", v: t("P64a"), solve: dirsOf("P64a") },
      { name: "P64b", v: t("P64b"), solve: dirsOf("P64b") },
      { name: "M64", v: t("M64"), solve: union },
    ],
  );
  const lp = linePlot([{ name: "mean E on T", x: [0, 0.25, 0.5, 0.75, 1], y: segE }], {
    x: 10,
    y: 10,
    w: 480,
    h: 300,
    title: `T4, paint ${PAINT}: E on T from P64a (t 0) to P64b (t 1), ${segViews.length} views`,
    xLabel: "t",
    yLabel: "mean blurred TV over T",
  });
  saveFigure(`${DIR}/fig/${PK}-avg-segment`, svgDoc(500, 330, [lp]));
}

describe.skipIf(!RUN)("solve-view study: stage C part 1 (WF_STUDY=views-avg)", () => {
  it("averages stage B's chosen fields and scores the means against their members", () => {
    if (!OUT) throw new Error("needs WF_OUT: stage B's, whose stored results it reads");
    if (SCENE !== "T4") throw new Error(`stage C is built for T4 only; VIEWS_SCENE is ${SCENE}`);
    runStudy(average);
  }, 604_800_000);
});
