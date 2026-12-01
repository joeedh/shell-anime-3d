import { appendFileSync, mkdirSync, writeFileSync } from "fs";
import { resolve } from "path";
import { describe, expect, it } from "vitest";
import { AmbientBasis } from "../src/widthfield/ambient";
import { basisField } from "../src/widthfield/basis";
import { generatorAt } from "../src/widthfield/general/contour";
import { ellipsoid, radialImplicit } from "../src/widthfield/general/implicit";
import type { ImplicitShape } from "../src/widthfield/general/implicit";
import { marchingTets, surfaceMesh } from "../src/widthfield/general/mesh";
import { GeneralOutline } from "../src/widthfield/general/model";
import type { ViewOutline } from "../src/widthfield/general/model";
import { earScene, fingersScene, torusScene, twoSpheresScene } from "../src/widthfield/general/shapes";
import type { Scene } from "../src/widthfield/general/shapes";
import { DiscUnion } from "../src/widthfield/general/union";
import { basisWidth, constantWidth, linearWidth } from "../src/widthfield/general/width";
import type { WidthJet } from "../src/widthfield/general/width";
import { orthoView } from "../src/widthfield/outline";
import type { OrthoView, RadialShape, V3, WidthField } from "../src/widthfield/outline";
import { curveTV, SOLVE_DEFAULTS } from "../src/widthfield/solve";
import type { RadialSpec } from "../src/widthfield/general/implicit";
import {
  bandShapeCoeffs,
  ellipsoidSH,
  minScaledCurvature,
  radialSH,
  radialSHSpec,
  randomShapeCoeffs,
} from "../src/widthfield/shapes";
import { checkView } from "../src/widthfield/validity";
import { rotatedViews } from "../src/widthfield/views";
import { generalOutlineFigure } from "./harness/general_figures";
import { linePlot, saveFigure, SERIES, svgDoc, text } from "./harness/plot";

/**
 * The non-convex rung (`docs/plans/width-field-nonconvex.md`), build step 2: the general
 * outline model and its validation tests 1–3 (TV only), plus its cost on T3. The full
 * equivalence (24 views) and completeness (20 views) runs need WF_STUDY=nonconvex; the default
 * run checks a few views of each. Figures and numbers go to out/width-field/nonconvex/step2/.
 */

const STUDY = (process.env.WF_STUDY ?? "").includes("nonconvex");
const OUT = resolve(import.meta.dirname, "../out/width-field/nonconvex/step2");
mkdirSync(OUT, { recursive: true });
writeFileSync(`${OUT}/results.txt`, "");
const note = (s: string) => {
  console.log(s);
  appendFileSync(`${OUT}/results.txt`, `${s}\n`);
};
const HI = [
  [4, 5, 6],
  [5, 7, 8],
  [6, 8, 9],
];
const held = rotatedViews(24, 7).map((d) => orthoView(d));

/** A scene's model at its plan mesh spacing. */
function model(sc: Scene, width: WidthJet) {
  return new GeneralOutline(
    sc.surfaces,
    sc.surfaces.map((s) => surfaceMesh(s).mesh),
    width,
  );
}

/** The two radial shapes of the equivalence test, convex. */
function radialCases() {
  const e = ellipsoidSH([2, 1, 1], 0.0096, bandShapeCoeffs(6, 1));
  return [
    { name: "prolate l6", shape: e.shape, spec: e.spec },
    {
      name: "L = 3",
      shape: radialSH(100, 0.1, randomShapeCoeffs(3, 1)),
      spec: radialSHSpec(100, 0.1, randomShapeCoeffs(3, 1)),
    },
  ] as { name: string; shape: RadialShape; spec: RadialSpec }[];
}

describe("general outline: pieces", () => {
  it("the ambient spline's gradient and Hessian match finite differences", () => {
    const { shape } = ellipsoidSH([2, 1, 1], 0.0096, bandShapeCoeffs(6, 1));
    const A = new AmbientBasis(shape, 60);
    const W = basisWidth(
      A,
      A.fit(([x, y, z]) => 6 + 2 * Math.sin(x / 35) * Math.cos(y / 45) + z / 40),
    );
    const p: V3 = [100, 20, -30],
      j = W.jet(p),
      h = 1e-4;
    for (let a = 0; a < 3; a++) {
      const pp = [...p] as [number, number, number],
        pm = [...p] as [number, number, number];
      pp[a] += h;
      pm[a] -= h;
      const jp = W.jet(pp),
        jm = W.jet(pm);
      expect(Math.abs((jp[0] - jm[0]) / (2 * h) - j[1 + a])).toBeLessThan(1e-8);
      for (let b = 0; b < 3; b++)
        expect(Math.abs((jp[1 + b] - jm[1 + b]) / (2 * h) - j[HI[a][b]])).toBeLessThan(1e-9);
    }
  });

  it("the generator's gradient matches finite differences", () => {
    const s = fingersScene().surfaces[0];
    const W = linearWidth(6, [0.02, -0.03, 0.05]);
    const d: V3 = [0.3, -0.5, 0.8];
    const dl = Math.hypot(...d);
    const dn: V3 = [d[0] / dl, d[1] / dl, d[2] / dl];
    for (const sigma of [1, -1])
      for (const x of [
        [40, 30, 12],
        [-20, 10, -15],
      ] as V3[]) {
        const G = generatorAt(s, W, dn, sigma, x);
        const h = 1e-5;
        for (let a = 0; a < 3; a++) {
          const xp = [...x] as [number, number, number],
            xm = [...x] as [number, number, number];
          xp[a] += h;
          xm[a] -= h;
          const fd =
            (generatorAt(s, W, dn, sigma, xp, false).c - generatorAt(s, W, dn, sigma, xm, false).c) / (2 * h);
          expect(Math.abs(fd - G.grad[a])).toBeLessThan(1e-8);
        }
      }
  });

  it("the generator traces near a saddle of c (T4 ear, a view close to a beak-to-beak event)", () => {
    // ∇c is within 1° of ∇F at one mesh crossing here, so Newton from the interpolated start
    // steps 6 px; the edge-root fallback finds it. The 5 px loop beside the saddle is real: its
    // length converges with the mesh spacing (4.67, 4.95, 5.05, 5.06 px at 1.6, 1, 0.5, 0.25)
    const sc = earScene();
    const l = Math.hypot(-0.7839, 0.5454, 0.2969);
    const r = model(sc, constantWidth(1)).view(orthoView([-0.7839 / l, 0.5454 / l, 0.2969 / l]));
    expect(r.valid, r.reason).toBe(true);
    expect(r.loops.filter((g) => g.sigma === 1).length).toBe(3);
    expect(r.arcs.length).toBe(2);
  }, 120000);
});

describe("general outline: exact cases", () => {
  it("torus from the top at constant width: two circles, TV below 1e-7", () => {
    const sc = torusScene();
    const M = model(sc, constantWidth(6));
    const r = M.view(orthoView([1e-9, 2e-9, 1]));
    expect(r.valid, r.reason).toBe(true);
    expect(r.arcs.length).toBe(2);
    expect(r.corners.length).toBe(0);
    for (const a of r.arcs) {
      const R = a.kappa[0] > 0 ? 106 : 34;
      let e = 0;
      for (const p of a.pts) e = Math.max(e, Math.abs(Math.hypot(p.q[0], p.q[1]) - R));
      expect(e).toBeLessThan(1e-9);
      expect(a.closed).toBe(true);
      expect(a.tv).toBeLessThan(1e-7);
    }
    note(
      `torus from the top: TV ${r.tv.toExponential(2)}, arcs ${r.arcs.map((a) => a.length.toFixed(6)).join(", ")} px`,
    );
    generalOutlineFigure(
      `${OUT}/torus-top`,
      "T1 from the top, w = 6",
      sc.surfaces,
      M.width,
      orthoView([1e-9, 2e-9, 1]),
      r,
      sc.extent,
    );
  }, 120000);

  it("two spheres at constant width: corners at the closed form, TV below 1e-7", () => {
    const sc = twoSpheresScene();
    const M = model(sc, constantWidth(6));
    for (const d of [
      [0.3, -0.5, 0.8],
      [0.1, 0.7, 0.3],
      [-0.6, 0.2, 0.5],
    ] as V3[]) {
      const view = orthoView(d);
      const r = M.view(view);
      expect(r.valid, r.reason).toBe(true);
      expect(r.arcs.length).toBe(2);
      expect(r.corners.length).toBe(2);
      // in the screen the centres are ±c, the circles' radius 66; the corners are on the
      // perpendicular bisector at height √(66² − |c|²)
      const c = [40 * view.e1[0], 40 * view.e2[0]];
      const h = Math.sqrt(66 * 66 - c[0] * c[0] - c[1] * c[1]);
      const cl = Math.hypot(c[0], c[1]);
      const exact = [1, -1].map((s) => [(-s * c[1] * h) / cl, (s * c[0] * h) / cl]);
      for (const k of r.corners) {
        const e = Math.min(...exact.map((x) => Math.hypot(x[0] - k.q[0], x[1] - k.q[1])));
        expect(e).toBeLessThan(1e-6);
      }
      expect(r.tv).toBeLessThan(1e-7);
      note(
        `two spheres, view (${d.join(", ")}): corner error ${Math.max(...r.corners.map((k) => Math.min(...exact.map((x) => Math.hypot(x[0] - k.q[0], x[1] - k.q[1]))))).toExponential(2)} px, TV ${r.tv.toExponential(2)}`,
      );
    }
  }, 120000);

  it("two spheres with the width growing along their axis: TV converges with the sampling", () => {
    const sc = twoSpheresScene();
    const M = model(sc, linearWidth(6, [0.05, 0, 0]));
    const view = orthoView([0.3, -0.5, 0.8]);
    const coarse = M.view(view, { ds: 0.25 }),
      fine = M.view(view, { ds: 0.25 / 16 });
    expect(coarse.valid && fine.valid).toBe(true);
    const rel = coarse.tv / fine.tv - 1;
    note(
      `two spheres, w = 6 + 0.05x: TV ${coarse.tv.toExponential(5)} at 0.25 px, ${fine.tv.toExponential(5)} at 1/64 px (${(rel * 100).toFixed(4)}%)`,
    );
    expect(Math.abs(rel)).toBeLessThan(1e-3);
    generalOutlineFigure(
      `${OUT}/two-spheres-growing`,
      "T2, w = 6 + 0.05 x",
      sc.surfaces,
      M.width,
      view,
      coarse,
      sc.extent,
    );
  }, 300000);

  it("a plate whose top is wider than its bottom by more than its thickness: the σ = −1 root is on the outline", () => {
    // an oblate 30 × 30 × 3 plate; w steps from 1 (bottom) to 9 (top) across z = ±1.5, where the
    // faces are flat enough that |∇_S w| stays below 1
    const plate: ImplicitShape = ellipsoid([30, 30, 3]);
    const T = 0.5;
    const width: WidthJet = {
      jet: (p) => {
        const o = new Float64Array(10);
        const a = Math.tanh((p[2] - 1.5) / T),
          b = Math.tanh((p[2] + 1.5) / T);
        o[0] = 5 + 2 * (a + b);
        o[3] = (2 * (1 - a * a + (1 - b * b))) / T;
        o[9] = (-4 * (a * (1 - a * a) + b * (1 - b * b))) / (T * T);
        return o;
      },
    };
    const M = new GeneralOutline([plate], [surfaceMesh(plate, 1).mesh], width);
    const view = orthoView([0.05, 1, 0.02]);
    const r = M.view(view);
    expect(r.valid, r.reason).toBe(true);
    const neg = r.arcs.filter((a) => a.sigma < 0);
    note(
      `plate edge-on: ${r.arcs.length} arcs, ${neg.length} from σ = −1 (length ${neg.reduce((x, a) => x + a.length, 0).toFixed(1)} px), ${r.corners.length} corners`,
    );
    expect(neg.length).toBeGreaterThan(0);
    generalOutlineFigure(
      `${OUT}/plate-sigma-minus`,
      "plate edge-on, w 9 on top, 1 below",
      [plate],
      width,
      view,
      r,
      45,
      6,
    );
  }, 900000);
});

/** The support model's TV at N = 8192 (the local estimator) and the general model's, per view. */
function equivalence(c: ReturnType<typeof radialCases>[number], width: "const" | "h60", views: OrthoView[]) {
  const surf = radialImplicit(c.spec);
  let wj: WidthJet = constantWidth(6),
    wf: WidthField = () => 6;
  if (width === "h60") {
    const A = new AmbientBasis(c.shape, 60);
    const k = A.fit(([x, y, z]) => 6 + 2 * Math.sin(x / 35) * Math.cos(y / 45) + z / 40);
    wj = basisWidth(A, k);
    wf = basisField(A, k);
  }
  const M = new GeneralOutline([surf], [marchingTets(surf, 2)], wj);
  return views.map((view) => {
    const g = M.view(view);
    // the support model describes only a convex outline; its own check says where it applies
    const chk = checkView(c.shape, wf, view, {
      N: 8192,
      maxN: 8192,
      search: SOLVE_DEFAULTS.search,
      tailTol: 1e-8,
      jumpFactor: 4,
      insideSamples: 8,
      scale: 100,
    });
    const pts = chk.pts;
    const s = curveTV(pts, Math.floor(0.4 * 8192), "local");
    return { g, s, pts, rel: g.tv / s.tv - 1, M, view, supportValid: chk.valid, reasons: chk.reasons };
  });
}

describe("general outline: equivalence with the support model on convex radial shapes", () => {
  it("radial shapes are convex", () => {
    for (const c of radialCases()) expect(minScaledCurvature(c.shape, 100), c.name).toBeGreaterThan(0);
  }, 120000);

  const quick: [number, "const" | "h60", number[]][] = [
    [0, "const", [0, 1]],
    [0, "h60", [2]],
    [1, "h60", [0]],
  ];
  const full: [number, "const" | "h60", number[]][] = [0, 1].flatMap((i) =>
    (["const", "h60"] as const).map((w): [number, "const" | "h60", number[]] => [
      i,
      w,
      held.map((_, k) => k),
    ]),
  );
  it("per-view TV within 0.1% of the support model at N = 8192", () => {
    const cases = radialCases();
    let worst = 0,
      skipped = 0,
      total = 0;
    for (const [ci, w, vs] of STUDY ? full : quick) {
      total += vs.length;
      const res = equivalence(
        cases[ci],
        w,
        vs.map((k) => held[k]),
      );
      res.forEach((r, k) => {
        expect(r.g.valid, r.g.reason).toBe(true);
        const tag = r.supportValid ? "" : ` (support invalid: ${r.reasons.join(", ")}; not compared)`;
        note(
          `${cases[ci].name}, ${w}, view ${vs[k]}: general ${r.g.tv.toExponential(5)}, support ${r.s.tv.toExponential(5)}, ${(r.rel * 100).toFixed(4)}%${tag}`,
        );
        if (r.supportValid) worst = Math.max(worst, Math.abs(r.rel));
        else skipped++;
      });
      if (ci === 0 && w === "h60") equivalenceFigure(res[0], cases[ci].name);
    }
    note(
      `equivalence: worst |difference| ${(worst * 100).toFixed(4)}%; ${skipped} of ${total} views not compared (support model invalid)`,
    );
    expect(worst).toBeLessThan(1e-3);
    expect(skipped).toBeLessThan(total / 4);
  }, 3600000);
});

/** κ' from both models against the outline normal angle, and their difference. */
function equivalenceFigure(r: ReturnType<typeof equivalence>[number], name: string) {
  const a = r.g.arcs[0];
  const unwrap = (t: number[]) => {
    const o = [t[0]];
    for (let i = 1; i < t.length; i++)
      o.push(o[i - 1] + Math.atan2(Math.sin(t[i] - t[i - 1]), Math.cos(t[i] - t[i - 1])));
    return o.map((v) => ((v % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI));
  };
  const th = unwrap(a.pts.map((p) => p.theta));
  const N = r.pts.length;
  const phi = Array.from({ length: N }, (_, j) => (2 * Math.PI * j) / N);
  // the general model's κ' at the support angles, by linear interpolation in θ
  const order = th.map((t, i) => [t, a.dk[i]]).sort((x, y) => x[0] - y[0]);
  const at = (p: number) => {
    let lo = 0,
      hi = order.length - 1;
    if (p <= order[0][0] || p >= order[hi][0]) return NaN;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (order[m][0] <= p) lo = m;
      else hi = m;
    }
    const f = (p - order[lo][0]) / (order[hi][0] - order[lo][0]);
    return order[lo][1] + f * (order[hi][1] - order[lo][1]);
  };
  const diff = phi.map((p, j) => at(p) - r.s.dk[j]);
  const body = [
    text(10, 20, `Equivalence on the ${name}, h = 60 field, one held-out view`, { bold: true, size: 14 }),
    linePlot(
      [
        { name: "support model, N = 8192", x: phi, y: Array.from(r.s.dk), color: SERIES[0] },
        {
          name: "general model, 0.25 px",
          x: order.map((o) => o[0]),
          y: order.map((o) => o[1]),
          color: SERIES[1],
          dash: true,
        },
      ],
      {
        x: 0,
        y: 30,
        w: 900,
        h: 330,
        title: "κ' against the outline normal angle",
        xLabel: "normal angle (rad)",
        yLabel: "κ' (1/px²)",
      },
    ),
    linePlot([{ name: "general − support", x: phi, y: diff, color: SERIES[2] }], {
      x: 0,
      y: 370,
      w: 900,
      h: 280,
      title: `difference (TV: general ${r.g.tv.toExponential(4)}, support ${r.s.tv.toExponential(4)}, ${(r.rel * 100).toFixed(4)}%)`,
      xLabel: "normal angle (rad)",
      yLabel: "Δκ' (1/px²)",
    }),
  ];
  saveFigure(`${OUT}/equivalence`, svgDoc(910, 660, body));
}

/**
 * Completeness by a different method: the sign of D(q) on a 0.5 px screen grid, from an
 * independent 1 px mesh (vertex maxima, refined by Newton where the sign is in doubt). Every sign
 * change must lie within 0.05 px of a model arc, and D must vanish (below 1e-6 px) on the arcs.
 */
function completeness(sc: Scene, width: WidthJet, view: OrthoView, r: ViewOutline) {
  const U = new DiscUnion(
    sc.surfaces,
    sc.surfaces.map((s) => marchingTets(s, 1)),
    width,
  );
  U.setView(view);
  const h = 0.5,
    E = sc.extent,
    n = Math.round((2 * E) / h) + 1;
  const D = new Float64Array(n * n);
  const exact = (q: [number, number]) => U.depth(q).D;
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const q: [number, number] = [-E + i * h, -E + j * h];
      // a vertex above 0.05 ends the search (inside for certain); otherwise every local maximum
      // was refined and D is exact. No maximum above −margin means outside by more than that.
      const d = U.depth(q, undefined, 0.05).D;
      D[j * n + i] = d === -Infinity ? -U.margin : d;
    }
  // arcs as segments in a bucket grid, for distance queries
  const segs: number[][] = [];
  for (const a of r.arcs) {
    const p = a.pts.map((x) => x.q);
    for (let i = 0; i + 1 < p.length; i++) segs.push([p[i][0], p[i][1], p[i + 1][0], p[i + 1][1]]);
    if (a.closed) segs.push([p[p.length - 1][0], p[p.length - 1][1], p[0][0], p[0][1]]);
  }
  const dist = (x: number, y: number) => {
    let m = Infinity;
    for (const [ax, ay, bx, by] of segs) {
      const dx = bx - ax,
        dy = by - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
      m = Math.min(m, Math.hypot(ax + t * dx - x, ay + t * dy - y));
    }
    return m;
  };
  const exactD = new Map<number, number>();
  const exactAt = (i: number, j: number) => {
    let v = exactD.get(j * n + i);
    if (v === undefined) {
      const d = exact([-E + i * h, -E + j * h]);
      v = d === -Infinity ? -U.margin : d;
      exactD.set(j * n + i, v);
    }
    return v;
  };
  const misses: [number, number][] = [];
  let crossings = 0,
    worst = 0;
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++)
      for (const [di, dj] of [
        [1, 0],
        [0, 1],
      ]) {
        if (i + di >= n || j + dj >= n) continue;
        if (D[j * n + i] > 0 === D[(j + dj) * n + i + di] > 0) continue;
        // the grid pass only settles signs (an early exit records a lower bound, not D), so both
        // ends of a crossing get the exact D before interpolating
        // D has a kink at a corner (the max of two discs' depths), where linear interpolation is
        // off by up to ~0.1 px on this grid; regula falsi (Illinois) on the exact D finds the root
        let a = exactAt(i, j),
          b = exactAt(i + di, j + dj),
          ta = 0,
          tb = 1,
          t = a / (a - b);
        const at = (s: number): [number, number] => [-E + (i + s * di) * h, -E + (j + s * dj) * h];
        for (let it = 0, side = 0; it < 40 && (tb - ta) * h > 1e-5; it++) {
          t = (ta * b - tb * a) / (b - a);
          const d = Math.max(exact(at(t)), -U.margin);
          if (Math.abs(d) < 1e-9) break;
          if (d > 0 === a > 0) {
            ((ta = t), (a = d));
            if (side === -1) b /= 2;
            side = -1;
          } else {
            ((tb = t), (b = d));
            if (side === 1) a /= 2;
            side = 1;
          }
        }
        crossings++;
        const [x, y] = at(t);
        const e = dist(x, y);
        worst = Math.max(worst, e);
        if (e > 0.05) misses.push([x, y]);
      }
  let onArc = 0;
  for (const a of r.arcs)
    for (let i = 0; i < a.pts.length; i += 10) onArc = Math.max(onArc, Math.abs(exact(a.pts[i].q)));
  const nearCorner = misses.map((m) =>
    Math.min(...r.corners.map((c) => Math.hypot(c.q[0] - m[0], c.q[1] - m[1]))),
  );
  return { crossings, worst, misses, nearCorner, onArc };
}

describe("general outline: completeness on the non-convex scenes", () => {
  const scenes = () => [torusScene(), fingersScene(), earScene()];
  it("every boundary crossing of the union lies on a model arc", () => {
    for (const sc of scenes()) {
      const width = constantWidth(6);
      const M = model(sc, width);
      const vs = STUDY ? rotatedViews(20, 13) : rotatedViews(3, 13);
      vs.forEach((d, k) => {
        const view = orthoView(d);
        const r = M.view(view);
        expect(r.valid, `${sc.name} view ${k}: ${r.reason}`).toBe(true);
        const c = completeness(sc, width, view, r);
        note(
          `${sc.name} view ${k}: ${r.arcs.length} arcs, ${r.corners.length} corners; ${c.crossings} grid crossings, farthest from an arc ${c.worst.toFixed(4)} px, ${c.misses.length} misses; |D| on arcs ≤ ${c.onArc.toExponential(2)}`,
        );
        c.misses.forEach((m, i) =>
          note(
            `  miss at (${m[0].toFixed(3)}, ${m[1].toFixed(3)}), ${c.nearCorner[i].toFixed(3)} px from a corner`,
          ),
        );
        if (k < 2)
          generalOutlineFigure(
            `${OUT}/${sc.name.split(" ")[0]}-view${k}`,
            `${sc.name}, view ${k}, w = 6`,
            sc.surfaces,
            width,
            view,
            r,
            sc.extent,
          );
        expect(c.misses.length, `${sc.name} view ${k}`).toBe(0);
        expect(c.onArc, `${sc.name} view ${k}`).toBeLessThan(1e-6);
      });
    }
  }, 7200000);
});

describe("general outline: cost on T3", () => {
  it("per view against the support model's baseline (warm 0.71 s, full 8.9 s; limits 3×)", () => {
    const sc = fingersScene();
    const M = model(sc, constantWidth(6));
    const vs = held.slice(0, 8);
    let warm = 0,
      full = 0,
      samples = 0;
    for (const view of vs) {
      const a = M.view(view, { denseCheck: false });
      warm += a.time.trace + a.time.trim + a.time.resample;
      const b = M.view(view);
      full += b.time.trace + b.time.trim + b.time.resample + b.time.check;
      samples += b.arcs.reduce((x, c) => x + c.pts.length, 0);
    }
    warm /= vs.length;
    full /= vs.length;
    note(
      `T3 cost per view (8 views, ${(samples / vs.length).toFixed(0)} outline samples): warm (trace, trim, resample) ${warm.toFixed(2)} s, full (with the dense check) ${full.toFixed(2)} s`,
    );
    expect(warm).toBeLessThan(2.1);
    expect(full).toBeLessThan(27);
  }, 600000);
});
