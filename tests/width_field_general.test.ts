import { appendFileSync, mkdirSync, writeFileSync } from "fs";
import { resolve } from "path";
import { describe, expect, it } from "vitest";
import { AmbientBasis } from "../src/widthfield/ambient";
import { basisField } from "../src/widthfield/basis";
import {
  ellipsoid,
  radialImplicit,
  rotatedFrame,
  smoothUnion,
  sphere,
  surfaceCurvature,
  torus,
} from "../src/widthfield/general/implicit";
import type { ImplicitShape } from "../src/widthfield/general/implicit";
import {
  areaSamples,
  marchingTets,
  projectToSurface,
  surfaceMesh,
  traceSection,
} from "../src/widthfield/general/mesh";
import type { TriMesh } from "../src/widthfield/general/mesh";
import { earScene, fingersScene, testScenes } from "../src/widthfield/general/shapes";
import { orthoView } from "../src/widthfield/outline";
import type { V3 } from "../src/widthfield/outline";
import {
  bandShapeCoeffs,
  ellipsoidSH,
  radialSH,
  radialSHSpec,
  randomShapeCoeffs,
} from "../src/widthfield/shapes";
import { hemisphereViews, rotatedViews, sphereDirections } from "../src/widthfield/views";
import { shapesFigure } from "./harness/figures";
import { linePlot, saveFigure, SERIES, svgDoc, text } from "./harness/plot";

/**
 * The non-convex rung (`docs/plans/width-field-nonconvex.md`), build step 1: implicit shapes,
 * triangulation and area-weighted samples. Figures go to out/width-field/nonconvex/step1/.
 */

const OUT = resolve(import.meta.dirname, "../out/width-field/nonconvex/step1");
mkdirSync(OUT, { recursive: true });
writeFileSync(`${OUT}/results.txt`, "");
/** Measured numbers go to the console and to results.txt beside the figures. */
const note = (s: string) => {
  console.log(s);
  appendFileSync(`${OUT}/results.txt`, `${s}\n`);
};
const HI = [
  [4, 5, 6],
  [5, 7, 8],
  [6, 8, 9],
];

/** Largest error of the jet's gradient and Hessian against central differences of F and ∇F. */
function jetError(s: ImplicitShape, x: V3, h = 1e-4) {
  const j = s.jet(x);
  let eg = 0,
    eh = 0,
    scale = 0;
  for (let a = 0; a < 3; a++) {
    const xp = [...x] as [number, number, number],
      xm = [...x] as [number, number, number];
    xp[a] += h;
    xm[a] -= h;
    eg = Math.max(eg, Math.abs((s.F(xp) - s.F(xm)) / (2 * h) - j[1 + a]));
    const jp = s.jet(xp),
      jm = s.jet(xm);
    for (let b = 0; b < 3; b++) {
      eh = Math.max(eh, Math.abs((jp[1 + b] - jm[1 + b]) / (2 * h) - j[HI[a][b]]));
      scale = Math.max(scale, Math.abs(j[HI[a][b]]));
    }
  }
  return { F: Math.abs(j[0] - s.F(x)), grad: eg, hess: eh / scale };
}

/** Each directed edge once and its reverse once: closed, manifold and consistently wound. */
function topology(m: TriMesh) {
  const dir = new Map<string, number>();
  for (let t = 0; t < m.tri.length; t += 3)
    for (let e = 0; e < 3; e++) {
      const k = `${m.tri[t + e]},${m.tri[t + ((e + 1) % 3)]}`;
      dir.set(k, (dir.get(k) ?? 0) + 1);
    }
  let bad = 0;
  for (const [k, c] of dir) {
    const [a, b] = k.split(",");
    if (c !== 1 || dir.get(`${b},${a}`) !== 1) bad++;
  }
  const V = m.pos.length / 3,
    E = dir.size / 2,
    F = m.tri.length / 3;
  return { bad, euler: V - E + F };
}

function meshArea(m: TriMesh) {
  let A = 0;
  for (let t = 0; t < m.tri.length; t += 3) {
    const p = [0, 1, 2].map((e) => [0, 1, 2].map((a) => m.pos[3 * m.tri[t + e] + a]));
    const u = p[1].map((v, a) => v - p[0][a]),
      w = p[2].map((v, a) => v - p[0][a]);
    A += 0.5 * Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]);
  }
  return A;
}

/** Ellipsoid area by quadrature: u = cos θ by composite Simpson, φ by the periodic trapezoid rule. */
function ellipsoidArea(a: number, b: number, c: number) {
  const N = 4000,
    M = 400;
  let A = 0;
  for (let k = 0; k < M; k++) {
    const phi = (2 * Math.PI * k) / M;
    const q = b * b * Math.cos(phi) ** 2 + a * a * Math.sin(phi) ** 2;
    let s = 0;
    for (let i = 0; i <= N; i++) {
      const u = -1 + (2 * i) / N;
      const f = Math.sqrt((1 - u * u) * c * c * q + a * a * b * b * u * u);
      s += f * (i === 0 || i === N ? 1 : i % 2 ? 4 : 2);
    }
    A += ((s * 2) / (3 * N)) * ((2 * Math.PI) / M);
  }
  return A;
}

/**
 * Mean and Gaussian curvature along a section at chord step δ, and the largest change between
 * neighbours at δ and δ/2. A curvature that is continuous with a bounded derivative halves its
 * largest change when δ halves; a jump keeps it.
 */
function sectionJumps(s: ImplicitShape, x0: V3, plane: V3, length: number, step: number) {
  const run = (d: number) => {
    const pts = traceSection(s, x0, plane, d, Math.ceil(length / d));
    const c = pts.map((p) => surfaceCurvature(s.jet(p)));
    let dH = 0,
      dK = 0;
    for (let i = 1; i < c.length; i++) {
      dH = Math.max(dH, Math.abs(c[i].H - c[i - 1].H));
      dK = Math.max(dK, Math.abs(c[i].K - c[i - 1].K));
    }
    return { pts, c, dH, dK };
  };
  const a = run(step),
    b = run(step / 2);
  return { a, ratioH: a.dH / b.dH, ratioK: a.dK / b.dK };
}

/** A capsule (cylinder with spherical caps), C^{1,1} only: the negative control for `sectionJumps`. */
function capsule(L: number, r: number): ImplicitShape {
  const cyl = ellipsoid([1e9, r, r]);
  const caps = [sphere(r, [L, 0, 0]), sphere(r, [-L, 0, 0])];
  const pick = (x: V3) => (x[0] > L ? caps[0] : x[0] < -L ? caps[1] : cyl);
  return {
    bounds: [
      [-L - r - 1, -r - 1, -r - 1],
      [L + r + 1, r + 1, r + 1],
    ],
    F: (x) => pick(x).F(x),
    jet: (x) => pick(x).jet(x),
  };
}

/**
 * The fingers' screen gap in a view: the clearance (distance to the nearest projected surface
 * point) at the midpoint of the closest pair of projected points on the two fingers' outer
 * halves. The gap is open to a width w where the clearance exceeds w.
 */
function fingerClearance(s: ImplicitShape, m: TriMesh, dirs: V3[], xTip: number) {
  const P: V3[] = [],
    lab: number[] = [];
  for (let i = 0; i < m.pos.length / 3; i += 1) {
    const p: V3 = [m.pos[3 * i], m.pos[3 * i + 1], m.pos[3 * i + 2]];
    P.push(p);
    lab.push(p[0] > xTip && s.part ? s.part(p) : 0);
  }
  return dirs.map((d) => {
    const v = orthoView(d);
    const pr = P.map((p) => [
      p[0] * v.e1[0] + p[1] * v.e1[1] + p[2] * v.e1[2],
      p[0] * v.e2[0] + p[1] * v.e2[1] + p[2] * v.e2[2],
    ]);
    const A = pr.filter((_, i) => lab[i] === 1 && i % 3 === 0),
      B = pr.filter((_, i) => lab[i] === 2 && i % 3 === 0);
    let best = Infinity,
      mid = [0, 0];
    for (const a of A)
      for (const b of B) {
        const dd = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (dd < best) {
          best = dd;
          mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        }
      }
    let c = Infinity;
    for (const q of pr) c = Math.min(c, Math.hypot(q[0] - mid[0], q[1] - mid[1]));
    return c;
  });
}

describe("implicit shapes", () => {
  it("jets match finite differences", () => {
    const x: V3 = [23.1, -17.3, 9.7];
    const ear = ellipsoid([30, 12, 45], rotatedFrame([5, 3, 1], 2, -0.6));
    const cases: [string, ImplicitShape, V3][] = [
      ["rotated ellipsoid", ear, x],
      ["torus", torus(70, 30), [60, 30, 10]],
      ["smooth union", smoothUnion([sphere(20), ear], 1 / 8), x],
      [
        "radial prolate l6",
        radialImplicit(ellipsoidSH([2, 1, 1], 0.01, bandShapeCoeffs(6, 1)).spec),
        [80, 30, -20],
      ],
      ["radial L = 3", radialImplicit(radialSHSpec(100, 0.1, randomShapeCoeffs(3, 2))), [-50, 70, 40]],
    ];
    for (const [name, s, p] of cases) {
      const e = jetError(s, p);
      expect(e.F, name).toBeLessThan(1e-12);
      expect(e.grad, name).toBeLessThan(1e-8);
      expect(e.hess, name).toBeLessThan(1e-6);
    }
  });

  it("radial implicit shapes vanish on the radial surface", () => {
    for (const [shape, spec] of [
      [radialSH(100, 0.1, randomShapeCoeffs(3, 2)), radialSHSpec(100, 0.1, randomShapeCoeffs(3, 2))],
      (() => {
        const e = ellipsoidSH([2, 1, 1], 0.01, bandShapeCoeffs(6, 1));
        return [e.shape, e.spec] as const;
      })(),
    ] as const) {
      const F = radialImplicit(spec);
      let m = 0;
      for (const d of sphereDirections(300)) {
        const r = shape(d);
        m = Math.max(
          m,
          Math.abs(F.F([d[0] * r, d[1] * r, d[2] * r])),
          Math.abs(F.jet([d[0] * r, d[1] * r, d[2] * r])[0]),
        );
      }
      expect(m).toBeLessThan(1e-10);
    }
  });

  it("curvatures are exact on a sphere, a torus and an ellipsoid", () => {
    const s = surfaceCurvature(sphere(60).jet([0, 36, 48]));
    expect(s.H * 60).toBeCloseTo(1, 12);
    expect(s.K * 3600).toBeCloseTo(1, 12);
    // outer equator of the torus: 1/r around the tube, 1/(R + r) around the axis
    const t = surfaceCurvature(torus(70, 30).jet([100, 0, 0]));
    expect(t.k1).toBeCloseTo(1 / 30, 12);
    expect(t.k2).toBeCloseTo(1 / 100, 12);
    // tip of a 30 × 12 × 45 ellipsoid on its long axis: c/a² and c/b²
    const e = surfaceCurvature(ellipsoid([30, 12, 45]).jet([0, 0, 45]));
    expect(e.k1).toBeCloseTo(45 / 144, 10);
    expect(e.k2).toBeCloseTo(45 / 900, 10);
  });
});

describe("triangulation and samples", () => {
  it("meshes are closed, consistently wound and have the right topology", () => {
    for (const sc of testScenes())
      for (const s of sc.surfaces) {
        const m = marchingTets(s, 2);
        const t = topology(m);
        expect(t.bad, sc.name).toBe(0);
        expect(t.euler, sc.name).toBe(sc.name.startsWith("T1") ? 0 : 2);
      }
  }, 60000);

  it("areas match the analytic areas to 1e-3", () => {
    const cases: [string, ImplicitShape, number][] = [
      ["sphere", sphere(60), 4 * Math.PI * 3600],
      ["ellipsoid", ellipsoid([30, 12, 45]), ellipsoidArea(30, 12, 45)],
      ["torus", torus(70, 30), 4 * Math.PI * Math.PI * 70 * 30],
    ];
    for (const [name, s, A] of cases) {
      const { mesh } = surfaceMesh(s);
      const sm = areaSamples(s, mesh);
      let a = 0;
      for (let i = 0; i < sm.n; i++) a += sm.w[i];
      note(
        `area ${name}: mesh ${(meshArea(mesh) / A - 1).toExponential(2)}, samples ${(a / A - 1).toExponential(2)}`,
      );
      expect(Math.abs(a / A - 1), name).toBeLessThan(1e-3);
    }
  }, 60000);

  it("samples lie on the surface with unit outward normals", () => {
    const s = sphere(60, [5, -3, 2]);
    const sm = areaSamples(s, marchingTets(s, 2));
    for (let i = 0; i < sm.n; i++) {
      const p: V3 = [sm.p[3 * i], sm.p[3 * i + 1], sm.p[3 * i + 2]];
      expect(Math.abs(s.F(p))).toBeLessThan(1e-9);
      const r = [p[0] - 5, p[1] + 3, p[2] - 2].map((v) => v / 60);
      expect(sm.nrm[3 * i] * r[0] + sm.nrm[3 * i + 1] * r[1] + sm.nrm[3 * i + 2] * r[2]).toBeCloseTo(1, 9);
    }
  }, 120000);

  it("the mesh spacing is at most half the smallest radius of curvature", () => {
    // the sharpest points, found by a dense search (0.5 px mesh): the finger tips, and a point
    // near the top of the ear. The blend moves and rounds both (T3 3.27 → 3.395 px, T4 3.2 → 3.845).
    for (const [sc, tip] of [
      [fingersScene(), [92.5, 34, 0]],
      [earScene(), [68.9, -21.62, 43.89]],
    ] as const) {
      const s = sc.surfaces[0];
      const x = [...tip];
      expect(projectToSurface(s, x)).toBe(true);
      const c = surfaceCurvature(s.jet(x as unknown as V3));
      const rMin = 1 / Math.max(Math.abs(c.k1), Math.abs(c.k2));
      const r = surfaceMesh(s);
      note(
        `${sc.name}: spacing ${r.spacing.toFixed(3)}, measured smallest radius ${r.minRadius.toFixed(3)}, at the tip ${rMin.toFixed(3)}`,
      );
      expect(r.spacing, sc.name).toBeLessThanOrEqual(0.5 * rMin * 1.01);
    }
  }, 120000);
});

describe("test scenes", () => {
  it("curvature is continuous across every blend, and the check catches a capsule", () => {
    const fingers = fingersScene().surfaces[0],
      ear = earScene().surfaces[0];
    const sections: { name: string; s: ImplicitShape; x0: V3; plane: V3; length: number }[] = [
      {
        name: "T3 through finger axis (y = 34)",
        s: fingers,
        x0: [-20, 34, 30],
        plane: [0, 1, 0],
        length: 520,
      },
      { name: "T3 hand plane (z = 0)", s: fingers, x0: [20, 0, 0], plane: [0, 0, 1], length: 900 },
      { name: "T4 ear plane (z = 0)", s: ear, x0: [60, -60, 0], plane: [0, 0, 1], length: 640 },
      { name: "control: capsule", s: capsule(40, 14), x0: [0, 0, 20], plane: [0, 1, 0], length: 160 },
    ];
    const res = sections.map((c) => ({ ...c, r: sectionJumps(c.s, c.x0, c.plane, c.length, 0.1) }));
    for (const c of res) {
      note(
        `${c.name}: halving the step divides the largest ΔH by ${c.r.ratioH.toFixed(3)}, ΔK by ${c.r.ratioK.toFixed(3)}`,
      );
      if (c.name.startsWith("control")) expect(c.r.ratioH, c.name).toBeLessThan(1.2);
      else {
        expect(c.r.ratioH, c.name).toBeGreaterThan(1.8);
        expect(c.r.ratioK, c.name).toBeGreaterThan(1.8);
      }
    }
    // figure: H and K against arc length on each section
    const body = [
      text(10, 20, "Curvature along sections across the blends (step 0.1 px)", { bold: true, size: 14 }),
    ];
    res.forEach((c, i) => {
      const s = c.r.a.pts.map((_, k) => k * 0.1);
      body.push(
        linePlot(
          [
            { name: "mean curvature H", x: s, y: c.r.a.c.map((v) => v.H), color: SERIES[0] },
            { name: "κ₁", x: s, y: c.r.a.c.map((v) => v.k1), color: SERIES[1], dash: true },
            { name: "κ₂", x: s, y: c.r.a.c.map((v) => v.k2), color: SERIES[2], dash: true },
          ],
          {
            x: (i % 2) * 560,
            y: 30 + Math.floor(i / 2) * 330,
            w: 550,
            h: 320,
            title: `${c.name}: ΔH ratio ${c.r.ratioH.toFixed(2)}`,
            xLabel: "arc length (px)",
            yLabel: "1/px",
          },
        ),
      );
    });
    saveFigure(`${OUT}/blend-curvature`, svgDoc(1120, 30 + 2 * 330, body));
  }, 120000);

  it("the fingers' gap is open to 6 px in at least half the solve and held-out views", () => {
    const s = fingersScene().surfaces[0];
    // the gap stays open in 3D: F > 0 midway between the fingers
    expect(s.F([32.5, 0, 0])).toBeGreaterThan(4);
    const m = marchingTets(s, 2);
    const solve = fingerClearance(s, m, hemisphereViews(32), 32.5),
      held = fingerClearance(s, m, rotatedViews(24, 7), 32.5);
    const open = (c: number[]) => c.filter((v) => v > 6).length / c.length;
    note(
      `fingers' gap open to 6 px: ${open(solve).toFixed(2)} of solve views, ${open(held).toFixed(2)} of held-out views`,
    );
    expect(open(solve)).toBeGreaterThanOrEqual(0.5);
    expect(open(held)).toBeGreaterThanOrEqual(0.5);
    const sorted = (c: number[]) => [...c].sort((a, b) => a - b);
    const svg = linePlot(
      [
        {
          name: "32 solve views",
          x: solve.map((_, i) => i / (solve.length - 1)),
          y: sorted(solve),
          color: SERIES[0],
          points: true,
        },
        {
          name: "24 held-out views",
          x: held.map((_, i) => i / (held.length - 1)),
          y: sorted(held),
          color: SERIES[1],
          points: true,
        },
        { name: "w = 6 px", x: [0, 1], y: [6, 6], color: "#999", dash: true },
      ],
      {
        x: 0,
        y: 0,
        w: 640,
        h: 380,
        title: "T3: clearance between the fingers, sorted",
        xLabel: "fraction of views",
        yLabel: "clearance (px)",
        yRange: [0, 30],
      },
    );
    saveFigure(`${OUT}/fingers-gap`, svgDoc(650, 390, [svg]));
  }, 120000);

  it("the ambient spline built from samples reproduces quartics on T3 and T4", () => {
    const f = (p: V3) =>
      6 + 0.02 * p[0] - 0.01 * p[1] + 1e-4 * p[0] * p[2] - 2e-6 * p[0] * p[0] * p[1] + 1e-8 * p[1] ** 4;
    for (const sc of [fingersScene(), earScene()]) {
      const s = sc.surfaces[0];
      const { mesh } = surfaceMesh(s);
      const sm = areaSamples(s, mesh);
      const A = new AmbientBasis(sm, 60);
      const w = basisField(A, A.fit(f));
      let e = 0;
      for (let i = 0; i < mesh.pos.length / 3; i++) {
        const p: V3 = [mesh.pos[3 * i], mesh.pos[3 * i + 1], mesh.pos[3 * i + 2]];
        e = Math.max(e, Math.abs(w(p) - f(p)));
      }
      note(`${sc.name}: ambient P = ${A.P}, largest fit error over the vertices ${e.toExponential(2)} px`);
      // the fit's ridge (1e-13 of the mean diagonal) leaves about 1e-6 px on the thin parts
      expect(e, sc.name).toBeLessThan(1e-5);
    }
  }, 600000);

  it("figure: the test scenes", () => {
    shapesFigure(
      `${OUT}/shapes`,
      testScenes().map((sc) => ({ name: sc.name, shape: sc.surfaces, extent: sc.extent })),
    );
  }, 300000);
});
