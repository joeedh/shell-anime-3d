import { readdirSync } from "fs";
import { join } from "path";
import { describe, it } from "vitest";
import { generatorAt, outlinePoint } from "../src/widthfield/general/contour";
import { GeneralOutline } from "../src/widthfield/general/model";
import type { ViewOutline } from "../src/widthfield/general/model";
import { earScene, fingersScene } from "../src/widthfield/general/shapes";
import { basisWidth } from "../src/widthfield/general/width";
import { orthoView } from "../src/widthfield/outline";
import { SIGMA } from "./harness/band";
import { generalOutlineFigure } from "./harness/general_figures";
import { sceneSetup } from "./harness/general_setup";
import { analyseOverrun, checkCarry } from "./harness/lost_cover";
import { placeLost } from "./harness/lost_trials";
import type { CornerBisection } from "../src/widthfield/general/arcs";
import { linePlot, saveFigure, svgDoc, text } from "./harness/plot";
import { OUT, readStore, runStudy, store } from "./harness/study";

/**
 * Corner closure, step 0 (`docs/plans/corner-closure.md`): both sides of each stored census
 * edge, rebuilt exactly and traced (corner cuts, re-cuts, tails), plus an s-ladder around each
 * edge with the arc ends' gap. No solves.
 *
 * WF_STUDY=corner-close; WF_OUT (required); WF_COUPLING (default views-t3-fix3) and CC_CENSUS
 * (default lost-census-fix3) are read only. CC_KEYS=regex limits the cases. CC_FIX=1 checks the
 * fix: a side that differs from the census is logged as changed and doesn't stop the run.
 *
 * CC_COVER=1 (`docs/plans/lost-cover.md`, step 0): every overrunning corner() bisection (depth
 * −margin at lo) on both sides is analysed (`harness/lost_cover.ts`), with a figure each; the
 * ladder is skipped.
 */

const RUN = (process.env.WF_STUDY ?? "").split(/[,\s]+/).includes("corner-close");
const COUPLING = process.env.WF_COUPLING ?? "out/width-field/views-t3-fix3";
const CENSUS = process.env.CC_CENSUS ?? "out/width-field/lost-census-fix3";
const LADDER = [1e-2, 1e-4, 1e-6];
/** CC_FIX=1: the code has the fix, so a side may differ from the census; it is logged, not counted. */
const FIX = process.env.CC_FIX === "1";
const COVER = process.env.CC_COVER === "1";
/** CC_COST=1: each side is also built with the carry off, and the costs and outlines compared. */
const COST = process.env.CC_COST === "1";

interface StoredSide {
  s: number;
  valid: boolean;
  reason?: string;
  arcs: number;
  corners: number;
  ends: [number, number, number, number][];
}
interface StoredCase {
  key: string;
  view: number;
  before?: StoredSide;
  after?: StoredSide;
}

/** Each open arc's end and the distance to the nearest open start (px). */
function gaps(o: ViewOutline) {
  const open = o.arcs.filter((a) => !a.closed);
  return open.map((a) => {
    const e = a.pts[a.pts.length - 1].q;
    return Math.min(...open.map((b) => Math.hypot(b.pts[0].q[0] - e[0], b.pts[0].q[1] - e[1])));
  });
}

const describeOutline = (o: ViewOutline) =>
  `${o.valid ? "valid" : o.reason}; ${o.arcs.length} arcs, ${o.corners.length} corners` +
  (o.corners.length
    ? ` (angles ${o.corners.map((c) => c.angle.toExponential(3)).join(", ")}; at ${o.corners.map((c) => `(${c.q[0].toFixed(12)}, ${c.q[1].toFixed(12)})`).join(", ")})`
    : "") +
  `; gaps ${gaps(o)
    .map((g) => g.toExponential(3))
    .join(", ")}`;

function cornerClose() {
  const cs = readStore(COUPLING),
    cen = readStore(CENSUS);
  const filter = process.env.CC_KEYS ? new RegExp(process.env.CC_KEYS) : undefined;
  const names = readdirSync(join(CENSUS, "ckpt"))
    .filter((f) => /^census\..*\.v\d+\.json$/.test(f))
    .map((f) => f.slice(0, -".json".length))
    .filter((k) => !filter || filter.test(k))
    .sort();
  store.log(`corner-close: ${names.length} stored cases in ${CENSUS}, coefficients from ${COUPLING}`);
  let scene: { sc: ReturnType<typeof earScene>; setup: ReturnType<typeof sceneSetup> } | undefined;
  let skipped = 0;
  const classes: string[] = [];
  for (const name of names) {
    const cse = cen.get<StoredCase>(name)!;
    const place = placeLost(cse.key);
    if (!place.dirs || place.unplaced) throw new Error(`${cse.key}: ${place.unplaced}`);
    if (place.h !== 60) throw new Error(`${cse.key}: h ${place.h}, only 60 is set up`);
    if (!scene) {
      const sc = [earScene(), fingersScene()].find((x) => x.name.split(" ")[0] === place.tag);
      if (!sc) throw new Error(`${cse.key}: no scene ${place.tag}`);
      scene = { sc, setup: sceneSetup(sc) };
    } else if (scene.sc.name.split(" ")[0] !== place.tag) throw new Error(`${cse.key}: one scene per run`);
    const { sc, setup } = scene;
    const A = setup.A;
    const lost = cs.get<{ start: number[]; c: number[]; views: number[] }>(cse.key);
    if (!lost) throw new Error(`${cse.key}: not in ${COUPLING}`);
    if (!cse.before || !cse.after) {
      store.log(`${name}: no edge stored, skipped`);
      continue;
    }
    const c0 = Float64Array.from(lost.start),
      c1 = Float64Array.from(lost.c);
    // copied from the census: s = 1 is the stored trial point exactly
    const at = (s: number) =>
      new GeneralOutline(
        sc.surfaces,
        setup.meshes,
        basisWidth(A, s === 1 ? c1 : c0.map((x, i) => x + s * (c1[i] - x))),
      );
    const view = orthoView(place.dirs[cse.view]);
    const build = (s: number, trace = false) => {
      const f = at(s);
      const bisections: CornerBisection[] | undefined = COVER ? [] : undefined;
      return {
        f,
        bisections,
        o: f.view(view, { denseCheck: false, sigma: SIGMA, traceTails: trace, bisections }),
      };
    };
    const tag = `${cse.key} v${cse.view}`;
    const sides: { name: string; stored: StoredSide; b: ReturnType<typeof build> }[] = [];
    let reproduced = true;
    for (const [sideName, stored] of [
      ["before", cse.before],
      ["after", cse.after],
    ] as const) {
      const b = build(stored.s, true);
      const ok =
        b.o.valid === stored.valid &&
        (b.o.reason ?? "") === (stored.reason ?? "") &&
        b.o.arcs.length === stored.arcs;
      if (!ok) reproduced = false;
      store.log(
        `${tag} ${sideName} (s ${stored.s}): ${describeOutline(b.o)}${ok ? "" : `; ${FIX ? "CHANGED from" : "DOES NOT REPRODUCE"} the stored ${stored.valid ? "valid" : stored.reason}, ${stored.arcs} arcs`}`,
      );
      for (const m of b.o.tailMisses)
        store.log(
          `${tag} ${sideName}: missed tail surface ${m.surface} σ ${m.sigma}, cusps ${m.c.map((x) => x.toFixed(1)).join(", ")}: ${m.reason}`,
        );
      for (const t of b.o.tailInfo)
        store.log(
          `${tag} ${sideName}: tail surface ${t.surface} σ ${t.sigma}, cusps ${t.c.join(", ")}, crossings ${t.t.join(", ")}, angle ${t.angle}`,
        );
      const lines = b.o.tailTrace ?? [];
      for (const l of lines) if (/^(corner|closeCorners):/.test(l)) store.log(`${tag} ${sideName}: ${l}`);
      store.log(`${tag} ${sideName}: ${lines.length} trace lines (all saved in ckpt cc.${name}.${sideName})`);
      store.put(`cc.${name}.${sideName}`, lines);
      sides.push({ name: sideName, stored, b });
      if (COST) {
        const cost = (carry: boolean) => {
          const f = at(stored.s),
            u = f.union;
          const t0 = performance.now();
          const o = f.view(view, { denseCheck: false, sigma: SIGMA, carry });
          return {
            o,
            t: (performance.now() - t0) / 1000,
            it: u.iterations,
            ref: u.refinements,
            starts: u.startAscents,
            unf: u.unfinished,
          };
        };
        const off = cost(false),
          on = cost(true);
        const same =
          off.o.valid === on.o.valid &&
          off.o.arcs.length === on.o.arcs.length &&
          off.o.corners.length === on.o.corners.length &&
          (off.o.tv === on.o.tv || (Number.isNaN(off.o.tv) && Number.isNaN(on.o.tv)));
        store.log(
          `${tag} ${sideName}: cost carry off/on: ${off.t.toFixed(2)}/${on.t.toFixed(2)} s, iterations ${off.it}/${on.it}, ` +
            `refinements ${off.ref}/${on.ref} (${on.starts} from starts), unfinished ${off.unf}/${on.unf}; ` +
            `outline ${same ? "identical" : `CHANGED: ${describeOutline(off.o)} → ${describeOutline(on.o)}`}`,
        );
      }
      if (COVER) {
        const c = b.o.carry;
        if (c) {
          const { flipped, ...counts } = c;
          store.log(`${tag} ${sideName}: carry ${JSON.stringify(counts)}`);
          const chk = checkCarry(b.f, view, b.bisections!, flipped, `${tag} ${sideName}`);
          for (const l of chk.lines) store.log(l);
          store.log(
            `${tag} ${sideName}: carry check: ${chk.atCorner} ends at their corner, ${chk.notAtCorner} not, ${chk.overHidden} possibly own's hill`,
          );
        }
        const over = b.bisections!.filter((x) => x.dLo === -b.f.union.margin);
        store.log(`${tag} ${sideName}: ${b.bisections!.length} bisections, ${over.length} overrun`);
        for (const [i, x] of over.entries()) {
          const t0 = performance.now();
          const r = analyseOverrun(
            b.f,
            view,
            x,
            `${tag} ${sideName} overrun ${i}`,
            OUT ? `${OUT}/fig/cover-${name}-${sideName}-${i}` : undefined,
          );
          for (const l of r.lines) store.log(l);
          store.log(
            `${tag} ${sideName} overrun ${i}: ${r.cls}; ${((performance.now() - t0) / 1000).toFixed(1)} s`,
          );
          classes.push(`${tag} ${sideName} ${x.end ? "start" : "end"} at ${x.at}: ${r.cls}`);
        }
      }
    }
    if (!reproduced && !FIX) skipped++;
    if (skipped > 2) throw new Error("more than 2 cases don't reproduce: the step stops (plan)");
    // the s-ladder, for the single-arc corner cases
    if (!COVER && cse.before.arcs === 1 && cse.after.arcs === 1) {
      const lo = cse.before.s,
        hi = cse.after.s;
      const rungs = [
        ...LADDER.map((d) => lo - d),
        lo,
        hi,
        ...[...LADDER].reverse().map((d) => hi + d),
      ].filter((s) => s >= 0 && s <= 1);
      // each rung's re-cut lines (m, the cover's distance) and the bisected ends' depth at lo
      for (const s of rungs) {
        const o = build(s, true).o;
        store.log(`${tag} ladder s ${s}: ${describeOutline(o)}`);
        for (const l of o.tailTrace ?? [])
          if (/^closeCorners:.*(re-cut|second pass|matched by)|^corner:.*no cover/.test(l))
            store.log(`${tag} ladder s ${s}: ${l}`);
      }
    }
    if (OUT) {
      for (const x of sides)
        generalOutlineFigure(
          `${OUT}/fig/cc-${name}-${x.name}`,
          `${tag}, ${x.name} the edge (s = ${x.stored.s.toPrecision(12)})`,
          sc.surfaces,
          x.b.f.width,
          view,
          x.b.o,
          sc.extent,
        );
      zoomFigure(`${OUT}/fig/cc-${name}-zoom`, tag, sides, view);
    }
  }
  if (COVER) {
    store.log(`corner-close: ${classes.length} overruns classified`);
    for (const c of classes) store.log(`class: ${c}`);
  }
  store.log(`corner-close: done; ${skipped} cases did not reproduce`);
}

/** Both sides' candidate curves, arcs and arc ends around the valid side's first arc end. */
function zoomFigure(
  path: string,
  tag: string,
  sides: { name: string; b: { f: GeneralOutline; o: ViewOutline } }[],
  view: ReturnType<typeof orthoView>,
) {
  const first = sides[0].b.o.arcs.find((a) => !a.closed) ?? sides[1].b.o.arcs.find((a) => !a.closed);
  if (!first) return;
  const c = first.pts[first.pts.length - 1].q;
  const body = [text(10, 20, `${tag}: zoom on the arc ends, both sides`, { bold: true, size: 14 })];
  const colors = [
    ["#9ab", "#1f77b4"],
    ["#dba", "#d62728"],
  ];
  for (const [zi, R] of [1.5, 0.15].entries()) {
    const series = sides.flatMap((x, k) => [
      ...x.b.o.loops.map((l, li) => ({
        name: li === 0 ? `${x.name}: candidates` : "",
        x: l.p.map(
          (p) =>
            outlinePoint(
              generatorAt(x.b.f.surfaces[l.surface], x.b.f.width, view.d, l.sigma, p, false),
              view,
              p,
            ).q[0],
        ),
        y: l.p.map(
          (p) =>
            outlinePoint(
              generatorAt(x.b.f.surfaces[l.surface], x.b.f.width, view.d, l.sigma, p, false),
              view,
              p,
            ).q[1],
        ),
        color: colors[k][0],
        dash: k === 1,
      })),
      ...x.b.o.arcs.map((a, ai) => ({
        name: ai === 0 ? `${x.name}: arcs` : "",
        x: a.pts.map((p) => p.q[0]),
        y: a.pts.map((p) => p.q[1]),
        color: colors[k][1],
        dash: k === 1,
      })),
      {
        name: `${x.name}: arc starts and ends`,
        x: x.b.o.arcs.filter((a) => !a.closed).flatMap((a) => [a.pts[0].q[0], a.pts[a.pts.length - 1].q[0]]),
        y: x.b.o.arcs.filter((a) => !a.closed).flatMap((a) => [a.pts[0].q[1], a.pts[a.pts.length - 1].q[1]]),
        color: colors[k][1],
        points: true,
      },
    ]);
    body.push(
      linePlot(series, {
        x: 10 + zi * 560,
        y: 40,
        w: 540,
        h: 540,
        title: `±${R} px around (${c[0].toFixed(3)}, ${c[1].toFixed(3)})`,
        xLabel: "px",
        equal: true,
        xRange: [c[0] - R, c[0] + R],
        yRange: [c[1] - R, c[1] + R],
      }),
    );
  }
  saveFigure(path, svgDoc(1140, 600, body));
}

describe.skipIf(!RUN)("corner closure step 0 (WF_STUDY=corner-close)", () => {
  it("traces both sides of each stored census edge", () => {
    if (!OUT) throw new Error("needs WF_OUT");
    runStudy(cornerClose);
  }, 7_200_000);
});
