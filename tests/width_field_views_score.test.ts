import { describe, it } from "vitest";
import type { AmbientBasis } from "../src/widthfield/ambient";
import { earScene } from "../src/widthfield/general/shapes";
import { generalModel } from "../src/widthfield/general/solve_model";
import { mean, SIGMA } from "./harness/band";
import type { RunResult, ViewParts } from "./harness/band";
import { angleDeg } from "./harness/coupling";
import { sceneSetup } from "./harness/general_setup";
import { linePlot, saveFigure, SERIES, svgDoc, text } from "./harness/plot";
import { fmt, OUT, readStore, runStudy, store } from "./harness/study";
import {
  hemisphereFigure,
  invalid,
  meanE,
  offsetViews,
  ratioOfMeans,
  scoreViews,
  SOLVE16,
  TEST,
} from "./harness/views";

/**
 * Stage A of the solve-view study (`docs/plans/width-field-views.md`) on T4, paint 8, h = 60:
 * scores stored fields, solves nothing.
 *
 * 1. The ends on the test views and the 16 solve views.
 * 2. The distance test: E at 2–14° from each solve view.
 * 3. Learning curves: checkpoints along R60-1 and Y60-1 on every second test view.
 *
 * WF_STUDY=views-score; WF_OUT (required) for the log, scores and figures; and, only read:
 * WF_BAND (b3-cont), WF_COUPLING_OLD (old Q60), WF_COUPLING (R60), WF_BASIN (Y60, X60).
 * VIEWS_QUICK=1 scores 2 views per set, for a smoke test.
 */

const RUN = (process.env.WF_STUDY ?? "").split(/[,\s]+/).includes("views-score");
const QUICK = process.env.VIEWS_QUICK === "1";
const DIR = OUT ?? "";
const PAINT = 8;
const PK = `T4-p${PAINT}`;
const ANGLES = [2, 4, 7, 10, 14];
/** Accepted steps scored along each path, besides its start and end. */
const STEPS = { R60: [2, 5, 9, 13], Y60: [2, 5, 8, 11] };

function score() {
  const from = (k: string) => {
    const v = process.env[k];
    if (!v) throw new Error(`stage A needs ${k}`);
    return readStore(v);
  };
  const band = from("WF_BAND"),
    old = from("WF_COUPLING_OLD"),
    coupling = from("WF_COUPLING"),
    basin = from("WF_BASIN");
  const sc = earScene();
  const { meshes, A } = sceneSetup(sc);
  const M = generalModel({ surfaces: sc.surfaces, meshes, basis: A, sigma: SIGMA });

  const fit = (c: number[] | undefined, what: string, B: AmbientBasis = A) => {
    if (!c) throw new Error(`${what} is missing`);
    if (c.length !== B.P) throw new Error(`${what}: ${c.length} coefficients, P is ${B.P}`);
    return Float64Array.from(c);
  };
  const end = (st: typeof band, key: string) => fit(st.get<RunResult>(key)?.coeffs, `${key} in ${st.dir}`);
  const step = (st: typeof band, key: string, k: number) =>
    fit(st.get<number[]>(`${key}.c${k}`), `${key}.c${k} in ${st.dir}`);
  const last = (st: typeof band, key: string) => {
    const k = [4, 3, 2, 1].find((n) => st.get(`${key}-${n}`));
    if (!k) throw new Error(`${key} is not in ${st.dir}`);
    return end(st, `${key}-${k}`);
  };
  const F = {
    paint: A.fit(() => PAINT),
    "b3-cont": end(band, `${PK}-b3-cont`),
    B60: last(coupling, `${PK}-R60`),
    "old Q60": end(old, `${PK}-Q60`),
    Y60: last(basin, `${PK}-basin-Y60`),
    X60: last(basin, `${PK}-basin-X60`),
  };
  type Name = keyof typeof F;
  const names = Object.keys(F) as Name[];
  // the checkpoints, loaded before any scoring so that a missing one stops the run at once
  const paths = [
    {
      name: "R60-1",
      from: "b3-cont" as Name,
      end: end(coupling, `${PK}-R60-1`),
      n: coupling.get<RunResult>(`${PK}-R60-1`)!.iterations,
      at: STEPS.R60.map((k) => ({ k, c: step(coupling, `${PK}-R60-1`, k) })),
    },
    {
      name: "Y60-1",
      from: "old Q60" as Name,
      end: end(basin, `${PK}-basin-Y60-1`),
      n: basin.get<RunResult>(`${PK}-basin-Y60-1`)!.iterations,
      at: STEPS.Y60.map((k) => ({ k, c: step(basin, `${PK}-basin-Y60-1`, k) })),
    },
  ];
  for (const p of paths)
    if (Math.max(...p.at.map((x) => x.k)) >= p.n) throw new Error(`${p.name} has only ${p.n} steps`);

  const cut = <T>(d: T[]) => (QUICK ? d.slice(0, 2) : d);
  const solve = cut(SOLVE16),
    test = cut(TEST);
  const nearest = test.map((d) => Math.min(...SOLVE16.map((s) => angleDeg(d, s))));
  const run = (name: string, c: Float64Array, dirs: typeof TEST) =>
    scoreViews(name.replace(/\s/g, "-"), M, c, dirs);

  // 1. the ends
  const onSolve = {} as Record<Name, (ViewParts | null)[]>,
    onTest = {} as Record<Name, (ViewParts | null)[]>;
  for (const n of names) {
    onSolve[n] = run(`${n}-solve16`, F[n], solve);
    onTest[n] = run(`${n}-T`, F[n], test);
    const s = meanE(onSolve[n]),
      t = meanE(onTest[n]);
    const fall = Math.log(meanE(onSolve.paint) / s),
      carried = Math.log(meanE(onTest.paint) / t);
    store.log(
      `${n}: mean E ${fmt(s)} on the 16 solve views, ${fmt(t)} on T` +
        (n === "paint"
          ? ""
          : `; ${((carried / fall) * 100).toFixed(0)}% of the fall in log E carries over to T`) +
        `; invalid: solve [${invalid(onSolve[n]).join(", ")}], T [${invalid(onTest[n]).join(", ")}]`,
    );
  }
  for (const n of names) if (n !== "Y60") ratioOfMeans(`T, ${n} → Y60`, onTest[n], onTest.Y60);

  // 2. E against distance from the solve views
  const dist: { name: Name; y: number[] }[] = (["paint", "B60", "Y60"] as Name[]).map((n) => ({
    name: n,
    y: [
      meanE(onSolve[n]),
      ...ANGLES.map((a) => meanE(run(`${n}-off${a}`, F[n], cut(offsetViews(SOLVE16, a, 100 + a))))),
    ],
  }));
  for (const d of dist) {
    const t = meanE(onTest[d.name]);
    store.log(
      `${d.name}: mean E at ${[0, ...ANGLES].join(", ")}° from the solve views: ${d.y.map(fmt).join(", ")}; T ${fmt(t)}` +
        // the paint has no gap to speak of, so its shares would be noise
        (d.name === "paint"
          ? ""
          : `; share of the gap to T: ${d.y.map((y) => `${(((y - d.y[0]) / (t - d.y[0])) * 100).toFixed(0)}%`).join(", ")}`),
    );
  }
  // room above the lines for the legend
  const top = 1.5 * Math.max(...dist.flatMap((d) => [...d.y, meanE(onTest[d.name])]));
  saveFigure(
    `${DIR}/fig/${PK}-views-distance`,
    svgDoc(650, 330, [
      text(10, 20, `T4, paint ${PAINT}: E against distance from the 16 solve views`, {
        bold: true,
        size: 14,
      }),
      linePlot(
        dist.flatMap((d, k) => [
          { name: d.name, x: [0, ...ANGLES], y: d.y, color: SERIES[k] },
          {
            name: `${d.name}, mean over T`,
            x: [0, 14],
            y: [0, 1].map(() => meanE(onTest[d.name])),
            color: SERIES[k],
            dash: true,
          },
        ]),
        {
          x: 0,
          y: 30,
          w: 640,
          h: 290,
          xLabel: "angle from the solve view (°)",
          yLabel: "mean E",
          yRange: [0, top],
          legend: true,
        },
      ),
    ]),
  );
  hemisphereFigure(
    `${DIR}/fig/${PK}-views-hemisphere`,
    `T4, paint ${PAINT}: E over the test views`,
    test,
    (["paint", "B60", "Y60", "X60"] as Name[]).map((n) => ({ name: n, v: onTest[n], solve: SOLVE16 })),
  );
  // how each field does on the test views near the solve views and far from them
  for (const n of names) {
    const bins = [0, 5, 10, 15, 20, 90];
    const in_ = (lo: number, hi: number) => onTest[n].filter((_, i) => nearest[i] >= lo && nearest[i] < hi);
    store.log(
      `${n}: mean E on T by angle to the nearest solve view: ` +
        bins
          .slice(1)
          .map((hi, k) => {
            const v = in_(bins[k], hi);
            return `${bins[k]}–${hi}° ${v.length ? fmt(meanE(v)) : "–"} (${v.length})`;
          })
          .join(", "),
    );
  }

  // 3. learning curves, on every second test view
  const H = test.filter((_, i) => i % 2 === 0);
  const plots = paths.map((p, k) => {
    const pts = [{ k: 0, c: F[p.from] }, ...p.at, { k: p.n, c: p.end }].map(({ k: s, c }) => ({
      s,
      solve: meanE(run(`${p.name}-c${s}-solve16`, c, solve)),
      // the start was scored on all of T above
      test: meanE(s === 0 ? onTest[p.from].filter((_, i) => i % 2 === 0) : run(`${p.name}-c${s}-half`, c, H)),
    }));
    store.log(
      `${p.name}: step, E on the solve views, E on half of T: ` +
        pts.map((x) => `${x.s}: ${fmt(x.solve)}, ${fmt(x.test)}`).join("; "),
    );
    const best = pts.reduce((a, b) => (b.test < a.test ? b : a));
    store.log(
      `${p.name}: lowest on half of T at step ${best.s} of ${p.n}; mean of the path ${fmt(mean(pts.map((x) => x.test)))}`,
    );
    return linePlot(
      [
        { name: "16 solve views", x: pts.map((x) => x.s), y: pts.map((x) => x.solve), color: SERIES[0] },
        { name: "64 test views", x: pts.map((x) => x.s), y: pts.map((x) => x.test), color: SERIES[1] },
      ],
      {
        x: 0,
        y: 30 + 290 * k,
        w: 640,
        h: 280,
        title: `${p.name}, from ${p.from}`,
        xLabel: "accepted step",
        yLabel: "mean E",
        legend: true,
      },
    );
  });
  saveFigure(
    `${DIR}/fig/${PK}-views-learning`,
    svgDoc(650, 620, [
      text(10, 20, `T4, paint ${PAINT}: does a solve keep helping views it doesn't see?`, {
        bold: true,
        size: 14,
      }),
      ...plots,
    ]),
  );
}

describe.skipIf(!RUN)("solve-view study, stage A (WF_STUDY=views-score)", () => {
  it("scores the stored T4 fields on views away from the solve views", () => {
    if (!OUT) throw new Error("needs WF_OUT (its log, scores and figures)");
    runStudy(score);
  }, 86_400_000);
});
