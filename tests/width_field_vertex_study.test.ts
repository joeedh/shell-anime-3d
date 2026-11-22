import { describe, it } from "vitest";
import { basisField, shBasis } from "../src/widthfield/basis";
import type { Basis } from "../src/widthfield/basis";
import { orthoView } from "../src/widthfield/outline";
import type { OrthoView, RadialShape, V3, WidthField } from "../src/widthfield/outline";
import { shCount, shIndex } from "../src/widthfield/sh";
import { radialSH, randomShapeCoeffs } from "../src/widthfield/shapes";
import {
  compareFields,
  dataTerm,
  dataWidths,
  SOLVE_DEFAULTS,
  solveWidthField,
} from "../src/widthfield/solve";
import { unit } from "../src/widthfield/trimesh";
import { VertexBasis } from "../src/widthfield/vertexfield";
import { hemisphereViews, rng, rotatedViews, sphereDirections } from "../src/widthfield/views";

/**
 * The vertex-field rung's experiments (docs/plans/width-field-vertex.md, revisions): E1
 * projection, E2 solve, E3 extraordinary vertices. Several hours of CPU; runs only with
 * WF_STUDY set. Rows are printed as they finish.
 *
 * All TV here is the local (finite-difference) estimator at matched N per view
 * (`compareFields`), the same for both bases.
 */

const RHO = 100;
const LAMBDA = 4.6e-5;
const EVAL = { ...SOLVE_DEFAULTS, derivatives: "local" as const, tailTol: 1e-8 };
const f3 = (x: number) => x.toExponential(2);

const m0Field: WidthField = ([x, y, z]) =>
  12 + (2 * (x ** 3 - 3 * x * y * y)) / RHO ** 3 + (8 * z) / RHO + (2 * x * z) / RHO ** 2;

/** 6 px plus a 1 px RMS degree-2 detail: no content at any mesh scale. */
function lowField(): WidthField {
  const r = rng(41);
  const c = new Float64Array(shCount(2));
  let s2 = 0;
  for (let m = -2; m <= 2; m++) {
    c[shIndex(2, m)] = 2 * r() - 1;
    s2 += c[shIndex(2, m)] ** 2;
  }
  for (let m = -2; m <= 2; m++) c[shIndex(2, m)] *= Math.sqrt(4 * Math.PI) / Math.sqrt(s2);
  c[0] = 6 * Math.sqrt(4 * Math.PI);
  return basisField(shBasis(2), c);
}

/** Least-squares projection of a field onto a basis at the data samples. */
function project(shape: RadialShape, f: WidthField, basis: Basis, dataDirs: V3[]) {
  const data = dataTerm({ shape, paint: f, views: [], dataDirs }, basis);
  return data.project!;
}

/** RMS of f − g at directions on the surface. */
function rmsDiff(shape: RadialShape, f: WidthField, g: WidthField, dirs: V3[]) {
  let s = 0;
  for (const d of dirs) {
    const r = shape(d);
    const p: V3 = [d[0] * r, d[1] * r, d[2] * r];
    s += (f(p) - g(p)) ** 2;
  }
  return Math.sqrt(s / dirs.length);
}

/** Angle from a view's contour great circle to the nearest of the 12 valence-5 vertices. */
function evDistance(view: OrthoView, vb: VertexBasis) {
  let m = Infinity;
  for (let i = 0; i < 12; i++) {
    const d = unit(vb.X[i]);
    m = Math.min(m, Math.abs(Math.asin(d[0] * view.d[0] + d[1] * view.d[1] + d[2] * view.d[2])));
  }
  return m;
}

describe.runIf(!!process.env.WF_STUDY)("vertex-field rung study", () => {
  const views = hemisphereViews(32).map((d) => orthoView(d));
  const held = rotatedViews(24, 7).map((d) => orthoView(d));
  const dataDirs = sphereDirections(2000);
  const heldDirs = (() => {
    const h = rotatedViews(1500, 3);
    return [...h, ...h.map((d): V3 => [-d[0], -d[1], -d[2]])];
  })();

  it(
    "E1, E2, E3",
    () => {
      const e1: string[] = [];
      const e2: string[] = [];
      const e3: { dist: number; ratio: number }[] = [];
      for (const eps of [0.1, 0.2]) {
        const shape = radialSH(RHO, eps, randomShapeCoeffs(2, 1));
        const bases = [1, 2, 3].map((l) => new VertexBasis(shape, l));
        for (const [name, paint] of [
          ["6 px", (() => 6) as WidthField],
          ["M0 field", m0Field],
        ] as const) {
          const problem = { shape, paint, views, dataDirs };
          let t0 = performance.now();
          const spec = solveWidthField(problem, { L: 8, lambda: LAMBDA });
          const specField = basisField(shBasis(8), spec.coeffs);
          console.log(
            `ε ${eps} ${name}: spectral L = 8 solve ${((performance.now() - t0) / 60000).toFixed(1)} min`,
          );

          // E1: projections of the paint, a degree-2 field and the spectral solution
          const sources: [string, WidthField][] = [
            ["paint", paint],
            ["degree 2", lowField()],
            ["spectral solution", specField],
          ];
          for (const [sname, src] of sources) {
            if (name === "6 px" && sname === "paint") continue; // a constant is reproduced exactly
            const projected = bases.map((b) => basisField(b, project(shape, src, b, dataDirs)));
            const cmp = compareFields(shape, [src, ...projected], held, EVAL);
            const rms = projected.map((p) => rmsDiff(shape, src, p, heldDirs));
            e1.push(
              `| ${eps} | ${name} | ${sname} | ${f3(cmp.meanTV[0])} | ` +
                [0, 1, 2]
                  .map(
                    (k) => `${rms[k].toExponential(1)} / ${(cmp.meanTV[k + 1] / cmp.meanTV[0]).toFixed(2)}`,
                  )
                  .join(" | ") +
                ` | ${cmp.valid} |`,
            );
            console.log(e1.at(-1));
          }

          // E2: vertex solves at levels 2 and 3
          const solved: WidthField[] = [];
          const info: string[] = [];
          for (const b of bases.slice(1)) {
            t0 = performance.now();
            const r = solveWidthField(problem, {
              L: 0,
              basis: b,
              lambda: LAMBDA,
              derivatives: "local",
              tailTol: 1e-8,
            });
            solved.push(basisField(b, r.coeffs));
            const ws = dataWidths(dataTerm(problem, b), r.coeffs);
            let rp = 0;
            ws.forEach((w, s) => (rp += (w - problem.paint(surfacePoint(shape, dataDirs[s]))) ** 2));
            info.push(
              `L${b.level}: ${r.iterations} steps, ${r.stop}, data RMS ${Math.sqrt(rp / ws.length).toFixed(3)} px, ` +
                `${((performance.now() - t0) / 60000).toFixed(1)} min`,
            );
            console.log(`ε ${eps} ${name}: vertex ${info.at(-1)}`);
          }
          const constant: WidthField = () => 6;
          const mean = name === "6 px" ? 6 : meanOver(shape, paint, dataDirs);
          const base: WidthField = name === "6 px" ? constant : () => mean;
          const cmp = compareFields(shape, [base, specField, ...solved], held, EVAL);
          e2.push(
            `| ${eps} | ${name} | ${f3(cmp.meanTV[0])} | ${f3(cmp.meanTV[1])} | ${f3(cmp.meanTV[2])} | ${f3(cmp.meanTV[3])} | ` +
              `${cmp.valid} | ${info.join("; ")} |`,
          );
          console.log(e2.at(-1));

          // E3: per-view ratio of the level-3 vertex solution to the spectral one, against the
          // contour's distance to the nearest valence-5 vertex
          cmp.perView[3].forEach((tv, k) => {
            e3.push({ dist: evDistance(held[cmp.kept[k]], bases[2]), ratio: tv / cmp.perView[1][k] });
          });
        }
      }
      console.log(
        [
          "E1 | ε | paint | source | source TV | level 1: RMS px / TV ratio | level 2 | level 3 | views |",
          ...e1,
        ].join("\n"),
      );
      console.log(
        [
          "E2 | ε | paint | constant TV | spectral L8 TV | vertex L2 TV | vertex L3 TV | views | runs |",
          ...e2,
        ].join("\n"),
      );
      // E3: Spearman rank correlation and a binned summary
      const rank = (xs: number[]) => {
        const idx = xs.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]);
        const r = new Array<number>(xs.length);
        idx.forEach(([, i], k) => (r[i] = k));
        return r;
      };
      const rd = rank(e3.map((e) => e.dist)),
        rr = rank(e3.map((e) => e.ratio));
      const n = e3.length;
      let d2 = 0;
      for (let i = 0; i < n; i++) d2 += (rd[i] - rr[i]) ** 2;
      const rho = 1 - (6 * d2) / (n * (n * n - 1));
      const bins = [0, 0.02, 0.05, 0.1, 0.2, 1];
      const rows = bins.slice(0, -1).map((lo, k) => {
        const sel = e3.filter((e) => e.dist >= lo && e.dist < bins[k + 1]).map((e) => e.ratio);
        const med = sel.sort((a, b) => a - b)[sel.length >> 1];
        return `| ${lo}–${bins[k + 1]} rad | ${sel.length} | ${sel.length ? med.toFixed(2) : "-"} |`;
      });
      console.log(
        [
          `E3 Spearman ρ = ${rho.toFixed(3)} over ${n} views`,
          "| distance | views | median ratio |",
          ...rows,
        ].join("\n"),
      );
    },
    12 * 3600 * 1000,
  );
});

function surfacePoint(shape: RadialShape, d: V3): V3 {
  const r = shape(d);
  return [d[0] * r, d[1] * r, d[2] * r];
}

function meanOver(shape: RadialShape, f: WidthField, dirs: V3[]) {
  let s = 0;
  for (const d of dirs) s += f(surfacePoint(shape, d));
  return s / dirs.length;
}
