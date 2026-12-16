import { appendFileSync, mkdirSync, writeFileSync } from "fs";
import { resolve } from "path";
import { describe, expect, it } from "vitest";
import { surfaceMesh } from "../src/widthfield/general/mesh";
import { GeneralOutline } from "../src/widthfield/general/model";
import { earScene, fingersScene } from "../src/widthfield/general/shapes";
import { constantWidth } from "../src/widthfield/general/width";
import { orthoView } from "../src/widthfield/outline";
import { rotatedViews } from "../src/widthfield/views";
import { linePlot, saveFigure, SERIES, svgDoc } from "./harness/plot";

/**
 * Model validity at a swallowtail's birth (`docs/plans/width-field-metric.md`, §5): constant
 * widths at log-spaced offsets 1e-8 … 1e-1 px on both sides of two births. Every view is valid,
 * the corner count rises by one exactly at the birth, and the new corner opens like √(w − w₀).
 * Raw TV is not compared: it is unbounded at a birth (κ is, at a cusp), which is what the
 * blurred metric of §1 is for. Figures and numbers go to out/width-field/metric/swallowtail/.
 */

const OUT = resolve(import.meta.dirname, "../out/width-field/metric/swallowtail");
mkdirSync(OUT, { recursive: true });
writeFileSync(`${OUT}/results.txt`, "");
const note = (s: string) => {
  console.log(s);
  appendFileSync(`${OUT}/results.txt`, `${s}\n`);
};

/** Births found by bisection on the corner count (scratch births.ts, 2026-12-03). */
const BIRTHS = [
  { name: "T4 ear view 5", scene: earScene, view: rotatedViews(20, 13)[5], w0: 5.972000588366 },
  { name: "T3 fingers view 1", scene: fingersScene, view: rotatedViews(24, 7)[1], w0: 7.993081732065 },
  {
    name: "T3 fingers view 1 (first)",
    scene: fingersScene,
    view: rotatedViews(24, 7)[1],
    w0: 3.463744292514,
  },
];

describe("swallowtail births: the general outline stays valid", () => {
  for (const b of BIRTHS)
    it(`${b.name}, w₀ = ${b.w0}`, () => {
      const sc = b.scene();
      const meshes = sc.surfaces.map((s) => surfaceMesh(s).mesh);
      const view = orthoView(b.view);
      const at = (w: number) => new GeneralOutline(sc.surfaces, meshes, constantWidth(w)).view(view);
      const exps = [-1, -2, -3, -4, -5, -6, -7, -8];
      const rows: { d: number; valid: boolean; corners: number[] }[] = [];
      for (const sgn of [-1, 1])
        for (const e of exps) {
          const d = sgn * 10 ** e;
          const o = at(b.w0 + d);
          rows.push({ d, valid: o.valid, corners: o.corners.map((c) => c.angle) });
          note(
            `${b.name} w0 ${d > 0 ? "+" : "−"} 1e${e}: ${o.valid ? "valid" : `INVALID (${o.reason})`}, corners [${o.corners.map((c) => ((c.angle * 180) / Math.PI).toFixed(4)).join(" ")}]°, tails ${o.tails}, misses ${o.tailMisses.length}` +
              // inside each tail: points, kept points, least other depth (a visible "tail" goes negative)
              o.tailInfo
                .map(
                  (t) =>
                    `; tail inside ${t.interior.points}/${t.interior.kept} kept, least depth ${t.interior.minDepth.toExponential(2)}`,
                )
                .join(""),
          );
        }
      for (const r of rows) expect(r.valid).toBe(true);
      // one more corner above the birth than below it, at every offset up to 1e-3
      const near = rows.filter((r) => Math.abs(r.d) <= 1e-3);
      const below = near.filter((r) => r.d < 0).map((r) => r.corners.length);
      const above = near.filter((r) => r.d > 0).map((r) => r.corners.length);
      expect(new Set(below).size).toBe(1);
      expect(new Set(above).size).toBe(1);
      expect(above[0]).toBe(below[0] + 1);
      // the new corner: the smallest one above the birth; √ growth means a ratio of √10 a decade
      const small = near
        .filter((r) => r.d > 0)
        .map((r) => ({ d: r.d, a: Math.min(...r.corners.map(Math.abs)) }))
        .sort((x, y) => x.d - y.d);
      // from 1e-7 up: the bisected w₀ is a few 1e-9 off the true birth (T3 view 1: the corner at
      // +1e-8 fits √(d − 2e-9)), which moves the first decade's ratio to 3.6
      expect(small[0].a).toBeGreaterThan(0);
      for (let k = 1; k + 1 < small.length; k++) {
        const ratio = small[k + 1].a / small[k].a;
        note(
          `${b.name}: corner ${small[k].a.toExponential(3)} → ${small[k + 1].a.toExponential(3)} rad, ratio ${ratio.toFixed(3)} (√10 = 3.162)`,
        );
        expect(ratio).toBeGreaterThan(2.9);
        expect(ratio).toBeLessThan(3.4);
      }
      const tag = `${b.name.split(" ").slice(0, 3).join("-")}-${b.w0.toFixed(2)}`;
      saveFigure(
        `${OUT}/${tag}-corner`,
        svgDoc(720, 420, [
          linePlot(
            [
              {
                name: "new corner |angle| (rad)",
                x: small.map((s) => Math.log10(s.d)),
                y: small.map((s) => s.a),
                color: SERIES[0],
                points: true,
              },
              {
                name: "√(w − w₀) through the largest",
                x: small.map((s) => Math.log10(s.d)),
                y: small.map((s) => small[small.length - 1].a * Math.sqrt(s.d / small[small.length - 1].d)),
                color: SERIES[1],
                dash: true,
              },
            ],
            {
              x: 0,
              y: 0,
              w: 710,
              h: 410,
              logY: true,
              title: `${b.name}: the new swallowtail corner at w₀ + d`,
              xLabel: "log10 d (px)",
              yLabel: "|corner angle| (rad)",
            },
          ),
        ]),
      );
    }, 600000);
});
