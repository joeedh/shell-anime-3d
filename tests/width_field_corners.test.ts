import { execSync } from "node:child_process";
import { describe, it } from "vitest";
import { basisField } from "../src/widthfield/basis";
import { generalModel } from "../src/widthfield/general/solve_model";
import { orthoView } from "../src/widthfield/outline";
import type { V3 } from "../src/widthfield/outline";
import { digest, mean, SIGMA } from "./harness/band";
import type { RunResult, ViewParts } from "./harness/band";
import { BANDS, bandWidths, classifyCorners, gapProne } from "./harness/corners";
import type { ClassedCorner } from "./harness/corners";
import { generalOutlineFigure } from "./harness/general_figures";
import { sceneSetup } from "./harness/general_setup";
import { linePlot, saveFigure, SERIES, svgDoc, text } from "./harness/plot";
import { OUT, readStore, runStudy, store } from "./harness/study";
import { hemisphereFigure, TEST } from "./harness/views";
import {
  averagedStart,
  fixedSettings,
  legKey,
  P16,
  PAINT,
  QUICK,
  scene,
  SCENE,
  SPECS,
  sumKey,
} from "./harness/views_runs";
import type { RunSummary } from "./harness/views_runs";

/**
 * Finger-gap contacts (`docs/plans/corner-anatomy.md`): the paint and every chosen field traced on
 * all T views and on the runs' own solve views, corners classified by part, gap contacts counted;
 * the width along the fingers; the P16a and P16d paths on the views where gap contacts appear.
 * Scoring only.
 *
 * WF_STUDY=corners, VIEWS_SCENE=T3, WF_OUT. CA_MEMBERS: the views-t3 store (read-only).
 */

const RUN = (process.env.WF_STUDY ?? "").split(/[,\s]+/).includes("corners");
const MEMBERS = process.env.CA_MEMBERS ?? "out/width-field/views-t3";
const RUNS = ["P16a", "P16b", "P16c", "P16d", "P64a", "P64b"];
const PATHS = ["P16a", "P16d"];
const LEGS = ["b2", "b3", "r1", "r2", "r3"];
const M16_DIGEST = "83485a4c-288";
/** Mean E on T: step 0 for the P16 runs (today's code), view-sets 1a for P64a, P64b (c6b337c). */
const T_E: Record<string, number> = {
  P16a: 6.2893,
  P16b: 5.9942,
  P16c: 5.9049,
  P16d: 5.4016,
  P64a: 5.825,
  P64b: 4.97,
};
/** At most this many T views per path (those where P16a or P16d gains most gap contacts). */
const PATH_T = 10;
/** Part of every trace key: a change to the classifier must not reuse stored classes. */
const VERSION = "corners2";

interface Trace {
  valid: boolean;
  reason?: string;
  tv: number;
  corners: ClassedCorner[];
}
const gaps = (t: Trace) => t.corners.filter((c) => c.gap);

/** P(X ≤ k) for X ~ Binomial(n, p). */
function binomLE(k: number, n: number, p: number) {
  let s = 0,
    term = (1 - p) ** n;
  for (let i = 0; i <= k; i++) {
    s += term;
    term *= ((n - i) / (i + 1)) * (p / (1 - p));
  }
  return Math.min(1, s);
}

function study() {
  if (SCENE !== "T3" || QUICK) throw new Error("needs VIEWS_SCENE=T3 and VIEWS_QUICK unset");
  let commit = "?";
  try {
    commit = execSync("git rev-parse --short HEAD").toString().trim();
  } catch {
    // not a git checkout
  }
  store.log(`corners at ${commit}; members from ${MEMBERS}, read-only`);
  const sc = scene();
  const parts = sc.parts!;
  const { meshes, samples, A } = sceneSetup(sc);
  const M = generalModel({ surfaces: sc.surfaces, meshes, basis: A, sigma: SIGMA });
  const src = readStore(MEMBERS);
  const fields = new Map<string, ReturnType<typeof M.field>>();
  const fieldOf = (c: Float64Array) => {
    const k = digest(c);
    if (!fields.has(k)) {
      // GeneralOutline holds the disc union; keep a few, not every path iterate
      if (fields.size > 8) fields.delete(fields.keys().next().value!);
      fields.set(k, M.field(c));
    }
    return fields.get(k)!;
  };
  const outline = (c: Float64Array, d: V3) =>
    fieldOf(c).view(orthoView(d), { denseCheck: true, sigma: SIGMA, blurParts: true });
  // one field on one view, classified and saved, so a stopped run resumes
  const trace = (label: string, c: Float64Array, d: V3): Trace => {
    const key = `${VERSION}-${digest(c)}-${digest([...d])}`;
    const got = store.get<Trace>(key);
    if (got) return got;
    const t0 = performance.now();
    const o = outline(c, d);
    const t: Trace = {
      valid: o.valid,
      reason: o.reason,
      tv: o.blur ? o.blur.tv : o.tv,
      corners: o.valid ? classifyCorners(o, parts) : [],
    };
    store.put(key, t);
    store.log(
      `${label}: ${t.valid ? `TV ${t.tv.toFixed(3)}` : `invalid (${t.reason})`}; ` +
        t.corners
          .map(
            (k) =>
              `${k.gap ? "gap" : k.cls} ${k.angle.toFixed(1)}° at x ${k.x.toFixed(1)}` +
              (k.margin < 3 ? " (part margin < 3)" : ""),
          )
          .join(", ") +
        ` (${((performance.now() - t0) / 1000).toFixed(1)} s)`,
    );
    return t;
  };

  // the fields: paint, chosen fields, M16
  const paint = A.fit(() => PAINT);
  const chosen: Record<string, Float64Array> = {};
  for (const r of RUNS) {
    const s = src.get<RunSummary>(sumKey(r));
    if (!s) throw new Error(`no summary of ${r} in ${MEMBERS}`);
    chosen[r] = Float64Array.from(s.c);
    store.log(`${r}: chosen ${s.chosen}, digest ${digest(chosen[r])}`);
  }
  const m16 = averagedStart({ means: RUNS.slice(0, 4), src: MEMBERS }).c;
  if (digest(m16) !== M16_DIGEST) throw new Error(`M16's digest is ${digest(m16)}, not ${M16_DIGEST}`);
  chosen.M16 = m16;
  const spec = (r: string) => {
    const s = SPECS[r];
    if ("r" in s) throw new Error(`${r} is not a fixed-view run`);
    return s;
  };

  // A. the paint on T and on every run's own views
  const prone = TEST.map((_, j) => j).filter((j) => gapProne(TEST[j]));
  const pT = TEST.map((d, j) => trace(`paint T${j}`, paint, d));
  const withGap = TEST.map((_, j) => j).filter((j) => gaps(pT[j]).length);
  store.log(
    `T: ${prone.length} gap-prone views; the paint has gap contacts on ${withGap.length} ` +
      `(${withGap.filter((j) => prone.includes(j)).length} of them gap-prone): ${withGap.map((j) => `T${j}`).join(", ")}; ` +
      `invalid at the paint [${pT.flatMap((t, j) => (t.valid ? [] : [j])).join(", ")}]`,
  );
  const pOwn: Record<string, Trace[]> = {};
  for (const r of RUNS) pOwn[r] = spec(r).dirs.map((d, i) => trace(`paint ${r}[${i}]`, paint, d));

  // C. width along the fingers
  const bands = (name: string, c: Float64Array) => {
    const b = bandWidths(parts, samples, basisField(A, c), PAINT);
    store.log(
      `${name} width − ${PAINT} by x band ${BANDS.map(([lo, hi]) => `${lo}–${hi}`).join(", ")}: ` +
        `inner ${b.inner.map((x) => x.toFixed(2)).join(", ")}; outer ${b.outer.map((x) => x.toFixed(2)).join(", ")}; ` +
        `inner range ${b.innerRange.toFixed(2)}`,
    );
    return b;
  };
  const names = [...RUNS, "M16"];
  const B: Record<string, ReturnType<typeof bands>> = {};
  for (const n of names) B[n] = bands(n, chosen[n]);

  // B. every field on all of T and (runs) on its own views: gains in gap contacts against the paint
  const gain = (t: Trace, p: Trace) => (t.valid && p.valid ? gaps(t).length - gaps(p).length : null);
  const fT: Record<string, Trace[]> = {};
  const summed: Record<string, number> = {};
  const pooled = { ownN: 0, ownK: 0, tN: 0, tK: 0 };
  for (const n of names) {
    fT[n] = TEST.map((d, j) => trace(`${n} T${j}`, chosen[n], d));
    const g = TEST.map((_, j) => gain(fT[n][j], pT[j]));
    const inv = fT[n].flatMap((t, j) => (t.valid ? [] : [j]));
    const onProne = prone.filter((j) => g[j] !== null);
    const up = onProne.filter((j) => g[j]! > 0);
    const offUp = TEST.map((_, j) => j).filter((j) => !prone.includes(j) && g[j] !== null && g[j]! > 0);
    summed[n] = g.reduce<number>((x, v) => x + (v ?? 0), 0);
    store.log(
      `${n} on T: net gap gain ${summed[n]}; gap-prone views gaining ${up.length} of ${onProne.length} ` +
        `[${up.map((j) => `T${j} +${g[j]}`).join(", ")}]; non-prone views gaining ${offUp.length}; ` +
        `invalid [${inv.join(", ")}]; mean TV ${mean(fT[n].filter((t) => t.valid).map((t) => t.tv)).toFixed(3)}`,
    );
    if (n === "M16") continue;
    // the run's own views: does the solve keep its own gap-prone views from gaining contacts?
    const dirs = spec(n).dirs;
    const own = dirs.map((d, i) => trace(`${n} own ${n}[${i}]`, chosen[n], d));
    const ownProne = dirs.map((_, i) => i).filter((i) => gapProne(dirs[i]));
    const og = ownProne.map((i) => gain(own[i], pOwn[n][i]));
    const ok = ownProne.filter((_, k) => og[k] !== null);
    const oUp = ownProne.filter((_, k) => og[k] !== null && og[k]! > 0);
    const rT = up.length / Math.max(1, onProne.length);
    store.log(
      `${n} own views: gap-prone ${ownProne.length} [${ownProne.join(", ")}], gaining ${oUp.length} of ${ok.length} ` +
        `[${oUp.join(", ")}]; at T's rate ${rT.toFixed(3)}, P(≤ ${oUp.length}) = ${binomLE(oUp.length, ok.length, rT).toFixed(3)}`,
    );
    if (n.startsWith("P16")) {
      pooled.ownN += ok.length;
      pooled.ownK += oUp.length;
      pooled.tN += onProne.length;
      pooled.tK += up.length;
    }
  }
  const rT = pooled.tK / Math.max(1, pooled.tN);
  store.log(
    `pooled over P16a–d: own gap-prone views gaining ${pooled.ownK} of ${pooled.ownN}, T gap-prone views ` +
      `${pooled.tK} of ${pooled.tN} (rate ${rT.toFixed(3)}); P(own ≤ ${pooled.ownK} at T's rate) = ` +
      `${binomLE(pooled.ownK, pooled.ownN, rT).toFixed(4)}`,
  );
  // the six runs: net gap gain on T against T E (description; P64 T values are from c6b337c)
  const rank = (xs: number[]) =>
    xs.map((x) => xs.filter((y) => y < x).length + (xs.filter((y) => y === x).length + 1) / 2);
  const rs = rank(RUNS.map((r) => summed[r])),
    rt = rank(RUNS.map((r) => T_E[r]));
  const mr = mean(rs),
    mt = mean(rt);
  const cov = rs.reduce((x, v, i) => x + (v - mr) * (rt[i] - mt), 0);
  const sd = (v: number[], m: number) => Math.sqrt(v.reduce((x, y) => x + (y - m) ** 2, 0));
  store.log(
    `Spearman(net gap gain on T, T E) over the six runs: ${(cov / (sd(rs, mr) * sd(rt, mt))).toFixed(3)} ` +
      "(P64a and P64b's T E from c6b337c)",
  );

  // D. the paths, on the T views where P16a or P16d gains most and on the run's own gap-prone views
  const pathT = prone
    .map((j) => ({ j, g: Math.max(gain(fT.P16a[j], pT[j]) ?? 0, gain(fT.P16d[j], pT[j]) ?? 0) }))
    .filter((v) => v.g > 0)
    .sort((a, b) => b.g - a.g || a.j - b.j)
    .slice(0, PATH_T)
    .map((v) => v.j);
  store.log(`path views on T: [${pathT.join(", ")}]`);
  const curves: {
    run: string;
    s: { x: number; y: number; name: string }[];
    bounds: { x: number; label: string }[];
  }[] = [];
  for (const run of PATHS) {
    const { dirs, lambda } = spec(run);
    const set = fixedSettings(dirs, lambda);
    const views = [
      ...pathT.map((j) => ({ name: `T${j}`, d: TEST[j] })),
      ...dirs.flatMap((d, i) => (gapProne(d) ? [{ name: `${run}[${i}]`, d }] : [])),
    ];
    const pts: { x: number; y: number; name: string }[] = [],
      bounds: { x: number; label: string }[] = [];
    let cum = 0;
    for (const leg of LEGS) {
      const key = legKey(run, leg, dirs, set);
      const r = src.get<RunResult>(key);
      if (!r) {
        if (leg === "b2" || leg === "b3") throw new Error(`no stored leg ${key}`);
        break;
      }
      for (let n = 1; n <= r.iterations; n++) {
        const c = src.get<number[]>(`${key}.c${n}`);
        if (!c) throw new Error(`no stored iterate ${key}.c${n}`);
        const cf = Float64Array.from(c);
        const counts = views.map((v) => {
          const t = trace(`${run} ${leg} c${n} ${v.name}`, cf, v.d);
          for (const k of gaps(t)) pts.push({ x: cum + n, y: k.x, name: v.name });
          return `${v.name} ${t.valid ? gaps(t).length : "-"}`;
        });
        store.log(`${run} ${leg} c${n} (step ${cum + n}): gap contacts ${counts.join(", ")}`);
        if (n === r.iterations) bands(`${run} ${leg} end`, cf);
      }
      cum += r.iterations;
      bounds.push({ x: cum, label: `${leg} end` });
    }
    curves.push({ run, s: pts, bounds });
  }

  // figures
  const fig = `${OUT}/fig`;
  const centres = BANDS.map(([lo, hi]) => (lo + hi) / 2);
  saveFigure(
    `${fig}/T3-corners-bands`,
    svgDoc(780, 470, [
      linePlot(
        names.flatMap((n, k) => [
          { name: `${n} inner`, x: centres, y: B[n].inner, color: SERIES[k % SERIES.length] },
          { name: `${n} outer`, x: centres, y: B[n].outer, color: SERIES[k % SERIES.length], dash: true },
        ]),
        {
          x: 0,
          y: 0,
          w: 770,
          h: 460,
          title: "T3: width − 8 along the fingers, inner sides (solid) and outer sides (dashed)",
          xLabel: "x (band centre)",
          yLabel: "mean width − 8 (px)",
        },
      ),
    ]),
  );
  const asParts = (v: (number | null)[]) =>
    v.map((x): ViewParts | null =>
      x === null ? null : { tv: x, smooth: 0, corner: 0, corners: 0, close: 0 },
    );
  const gainOf = (n: string) =>
    TEST.map((_, j) => (prone.includes(j) ? Math.max(0, gain(fT[n][j], pT[j]) ?? 0) : 0));
  hemisphereFigure(
    `${fig}/T3-corners-map`,
    "T3: gap contacts of the paint on T, and gap contacts gained by P16a, P16d and P64b (red: invalid)",
    TEST,
    [
      { name: "paint", v: asParts(pT.map((t) => (t.valid ? gaps(t).length : null))), solve: [] },
      { name: "P16a gain", v: asParts(gainOf("P16a")), solve: P16.a },
      { name: "P16d gain", v: asParts(gainOf("P16d")), solve: P16.d },
      { name: "P64b gain", v: asParts(gainOf("P64b")), solve: spec("P64b").dirs },
    ],
  );
  // outlines on the two T views where P16a's TV exceeds P16d's most
  const top = TEST.map((_, j) => ({ j, d: fT.P16a[j].tv - fT.P16d[j].tv }))
    .filter((v) => fT.P16a[v.j].valid && fT.P16d[v.j].valid)
    .sort((a, b) => b.d - a.d)
    .slice(0, 2);
  for (const { j } of top)
    for (const n of ["paint", "P16a", "P16d", "P64b"]) {
      const c = n === "paint" ? paint : chosen[n];
      const o = outline(c, TEST[j]);
      const k = o.valid ? classifyCorners(o, parts) : [];
      generalOutlineFigure(
        `${fig}/T3-corners-T${j}-${n}`,
        `T3 T${j}, ${n}: ${k.map((x) => `${x.gap ? "gap" : x.cls} ${x.angle.toFixed(0)}° at x ${x.x.toFixed(0)}`).join(", ") || "no corners"}`,
        sc.surfaces,
        fieldOf(c).width,
        orthoView(TEST[j]),
        o,
      );
    }
  const body = [
    text(10, 20, "T3: x of every gap contact along each path (legs end to end)", { bold: true, size: 14 }),
  ];
  curves.forEach((cv, k) => {
    const vnames = [...new Set(cv.s.map((p) => p.name))];
    body.push(
      linePlot(
        vnames.map((v, i) => {
          const p = cv.s.filter((q) => q.name === v);
          return {
            name: v,
            x: p.map((q) => q.x),
            y: p.map((q) => q.y),
            color: SERIES[i % SERIES.length],
            points: true,
          };
        }),
        {
          x: 0,
          y: 30 + k * 360,
          w: 760,
          h: 340,
          title: `${cv.run}: gap contact x per step, on the path T views and its own gap-prone views`,
          xLabel: "accepted step",
          yLabel: "contact x (px)",
          vlines: cv.bounds,
        },
      ),
    );
  });
  saveFigure(`${fig}/T3-corners-paths`, svgDoc(770, 40 + curves.length * 360, body));
}

describe.skipIf(!RUN)("finger-gap contacts (WF_STUDY=corners)", () => {
  it("classifies the corners of the paint, the chosen fields and two paths on T3", () => {
    if (!OUT) throw new Error("needs WF_OUT");
    runStudy(study);
  }, 43_200_000);
});
