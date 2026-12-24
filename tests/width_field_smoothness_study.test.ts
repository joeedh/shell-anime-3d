import { describe, it } from "vitest";
import type { SmoothnessKind } from "../src/widthfield/general/smoothness";
import { quadForm, smoothnessDensity, smoothnessPenalty } from "../src/widthfield/general/smoothness";
import { generalModel } from "../src/widthfield/general/solve_model";
import { digest, mean, SIGMA } from "./harness/band";
import { sceneSetup } from "./harness/general_setup";
import { OUT, readStore, runStudy, store } from "./harness/study";
import { invalid, meanE, scoreViews, TEST } from "./harness/views";
import { averagedStart, P16, PAINT, QUICK, scene, SCENE, sumKey } from "./harness/views_runs";
import type { RunSummary } from "./harness/views_runs";

/**
 * Step 0 of the smoothness-penalty plan (`docs/plans/smoothness-penalty.md`): D0, D1 and D2 of
 * the stored T3 fields beside their T scores, the gate per penalty, and the weight base from S0.
 * Reads, never writes, the stores named below.
 *
 * WF_STUDY=smoothness-0, VIEWS_SCENE=T3, WF_OUT. SM_MEMBERS (views-t3), SM_S (S0–S3),
 * SM_P64 (the P64a rerun), SM_A (A16, A64), SM_SCORES (the averaged-restart analysis, whose T
 * scores at today's code are reused).
 */

const RUN = (process.env.WF_STUDY ?? "").split(/[,\s]+/).includes("smoothness-0");
const MEMBERS = process.env.SM_MEMBERS ?? "out/width-field/views-t3";
const S_SRC = process.env.SM_S ?? "out/width-field/view-sets-2b";
const P64_SRC = process.env.SM_P64 ?? "out/width-field/views-t3-fix3";
const A_SRC = process.env.SM_A ?? "out/width-field/avg-restart-2";
const SCORES = process.env.SM_SCORES ?? "out/width-field/avg-restart-analysis-2";
/** A penalty's M16-to-members ratio must be at most this times D0's. */
const BEAT_D0 = 0.8;
const KINDS: SmoothnessKind[] = ["D0", "D1", "D2"];

/** Spearman's rank correlation (no ties expected). */
function spearman(x: number[], y: number[]) {
  const rank = (v: number[]) => {
    const o = v.map((_, i) => i).sort((a, b) => v[a] - v[b]);
    const r = new Array<number>(v.length);
    o.forEach((i, k) => (r[i] = k));
    return r;
  };
  const rx = rank(x),
    ry = rank(y),
    n = x.length;
  const d2 = rx.reduce((a, r, i) => a + (r - ry[i]) ** 2, 0);
  return 1 - (6 * d2) / (n * (n * n - 1));
}

function step0() {
  if (SCENE !== "T3" || QUICK) throw new Error("needs VIEWS_SCENE=T3 and VIEWS_QUICK unset");
  const sc = scene();
  const { meshes, parts, samples, A } = sceneSetup(sc);
  const M = generalModel({ surfaces: sc.surfaces, meshes, basis: A, sigma: SIGMA });
  const scores = readStore(SCORES);

  // R per kind, cached under the samples' digest and h
  const tag = `${digest(samples.p)}-${digest(samples.w)}-h${A.h}`;
  const R = Object.fromEntries(
    KINDS.map((k) => {
      const key = `smooth-R-${k}-${tag}`;
      let r = store.get<number[]>(key);
      if (!r) {
        const t0 = performance.now();
        r = Array.from(smoothnessPenalty(A, parts, sc.surfaces, k));
        store.put(key, r);
        store.log(`${k}: R built in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
      }
      const m = Float64Array.from(r);
      store.log(`${k}: R digest ${digest(m)}`);
      return [k, m];
    }),
  ) as Record<SmoothnessKind, Float64Array>;

  // the fields
  const sum = (src: string, run: string) => {
    const s = readStore(src).get<RunSummary>(sumKey(run));
    if (!s) throw new Error(`no summary of ${run} in ${src}`);
    return Float64Array.from(s.c);
  };
  const avg = averagedStart({ means: ["P16a", "P16b", "P16c", "P16d"], src: MEMBERS });
  const fields: { n: string; c: Float64Array }[] = [
    { n: "paint", c: A.fit(() => PAINT) },
    { n: "M16", c: avg.c },
    ...["P16a", "P16b", "P16c", "P16d"].map((n) => ({ n, c: sum(MEMBERS, n) })),
    ...["S0", "S1", "S2", "S3"].map((n) => ({ n, c: sum(S_SRC, n) })),
    { n: "P64a", c: sum(P64_SRC, "P64a") },
    { n: "A16", c: sum(A_SRC, "A16") },
    { n: "A64", c: sum(A_SRC, "A64") },
  ];
  store.log(`step 0: M16 is the ${avg.note}`);

  const width = (c: Float64Array) => {
    let s = 0,
      W = 0;
    for (let k = 0; k < samples.n; k++) {
      const { ids, w } = A.weights([samples.p[3 * k], samples.p[3 * k + 1], samples.p[3 * k + 2]]);
      let x = 0;
      for (let i = 0; i < ids.length; i++) x += c[ids[i]] * w[i];
      s += samples.w[k] * x;
      W += samples.w[k];
    }
    return s / W;
  };
  const rows = fields.map(({ n, c }) => {
    const t = scoreViews(`${n} T`, M, c, TEST, 16, { from: scores });
    const D = Object.fromEntries(KINDS.map((k) => [k, quadForm(R[k], c)])) as Record<SmoothnessKind, number>;
    const r = { n, c, T: meanE(t), bad: invalid(t).length, D, w: width(c) - PAINT };
    store.log(
      `${n}: T ${r.T.toFixed(4)} (${r.bad} invalid), D0 ${D.D0.toExponential(4)}, D1 ${D.D1.toExponential(4)}, ` +
        `D2 ${D.D2.toExponential(4)}, mean width − ${PAINT} ${r.w.toFixed(4)} px, non-constant RMS ${Math.sqrt(D.D0).toFixed(4)} px`,
    );
    return r;
  });
  const get = (n: string) => rows.find((r) => r.n === n)!;
  const mem = ["P16a", "P16b", "P16c", "P16d"].map(get),
    m16 = get("M16");

  // the gate
  const ratio = (k: SmoothnessKind) => m16.D[k] / mean(mem.map((m) => m.D[k]));
  const r0 = ratio("D0");
  store.log(`gate: D0 ratio M16 / mean of members ${r0.toFixed(4)}`);
  const pass: { k: SmoothnessKind; rel: number }[] = [];
  for (const k of ["D1", "D2"] as const) {
    const rk = ratio(k);
    const below = mem.every((m) => m16.D[k] < m.D[k]);
    const beats = rk <= BEAT_D0 * r0;
    const aUp = ["A16", "A64"].every((n) => get(n).D[k] > m16.D[k]);
    const ok = below && beats && aUp;
    store.log(
      `gate ${k}: ratio ${rk.toFixed(4)} (${(rk / r0).toFixed(3)} of D0's); below every member ${below}; ` +
        `at most ${BEAT_D0} of D0's ${beats}; A16 and A64 above M16 ${aUp} ` +
        `(A16 ${(get("A16").D[k] / m16.D[k]).toFixed(3)}, A64 ${(get("A64").D[k] / m16.D[k]).toFixed(3)} of M16): ` +
        (ok ? "PASS" : "FAIL"),
    );
    if (ok) pass.push({ k, rel: rk / r0 });
  }
  const pick = pass.sort((a, b) => a.rel - b.rel)[0];
  store.log(pick ? `gate: run ${pick.k}` : "gate: NEITHER PASSES; no runs");

  // descriptive: Spearman over the solved fields, with S0–S3 and P16a as one point
  const group = ["S0", "S1", "S2", "S3", "P16a"].map(get);
  const pts = [
    ...["M16", "P16b", "P16c", "P16d", "P64a", "A16", "A64"].map((n) => ({ T: get(n).T, D: get(n).D })),
    {
      T: mean(group.map((g) => g.T)),
      D: Object.fromEntries(KINDS.map((k) => [k, mean(group.map((g) => g.D[k]))])) as Record<
        SmoothnessKind,
        number
      >,
    },
  ];
  for (const k of KINDS)
    store.log(
      `descriptive: Spearman of ${k} with T over ${pts.length} points: ${spearman(
        pts.map((p) => p.D[k]),
        pts.map((p) => p.T),
      ).toFixed(3)}`,
    );

  // descriptive: where D1 and D2 sit, by the nearest part (palm, finger 1, finger 2)
  const names = ["palm", "finger 1", "finger 2"];
  const near = Array.from({ length: samples.n }, (_, k) => {
    const p = [samples.p[3 * k], samples.p[3 * k + 1], samples.p[3 * k + 2]] as const;
    const F = sc.parts!.map((q) => q.F([p[0], p[1], p[2]]));
    return F.indexOf(Math.min(...F));
  });
  for (const k of ["D1", "D2"] as const)
    for (const f of [m16, ...mem]) {
      const d = smoothnessDensity(A, parts, sc.surfaces, k, f.c);
      const by = [0, 0, 0];
      d.forEach((x, i) => (by[near[i]] += x));
      const tot = by.reduce((a, b) => a + b, 0);
      store.log(
        `${k} of ${f.n} by part: ` +
          names.map((nm, i) => `${nm} ${((100 * by[i]) / tot).toFixed(1)}%`).join(", "),
      );
    }

  // the weight base: S0's fall in solve-view TV from the paint, and its D
  const s0 = get("S0"),
    paint = get("paint");
  const solve = (n: string, c: Float64Array) =>
    meanE(scoreViews(`${n} solve`, M, c, P16.a, 16, { from: readStore(S_SRC) }));
  const e0 = solve("paint", paint.c),
    e1 = solve("S0", s0.c);
  store.log(
    `weight base: S0 solve-view TV ${e0.toFixed(4)} → ${e1.toFixed(4)} (fall ${(e0 - e1).toFixed(4)})`,
  );
  for (const k of ["D1", "D2"] as const)
    store.log(
      `weight base ${k}: ΔTV / D(S0) = ${((e0 - e1) / s0.D[k]).toExponential(6)}; ` +
        `T change from the paint for S0 ${Math.log(s0.T / paint.T).toFixed(4)}, solve-view ${Math.log(e1 / e0).toFixed(4)} (logs)`,
    );
}

describe.skipIf(!RUN)("smoothness penalty step 0 (WF_STUDY=smoothness-0)", () => {
  it("scores the stored T3 fields' smoothness and applies the gate", () => {
    if (!OUT) throw new Error("needs WF_OUT");
    runStudy(step0);
  }, 21_600_000);
});
