import { appendFileSync, mkdirSync, writeFileSync } from "fs";
import { resolve } from "path";
import { describe, expect, it } from "vitest";
import { chordArc } from "../src/widthfield/general/arcs";
import { arcCurvature } from "../src/widthfield/general/resample";
import type { Arc, ArcPoint } from "../src/widthfield/general/arcs";
import { blurView, CORNER_C, kappaPrimeAt } from "../src/widthfield/general/blur";
import { blurNeed, blurRows } from "../src/widthfield/general/blur_rows";
import { sphere } from "../src/widthfield/general/implicit";
import { arcLinear, cornerRows } from "../src/widthfield/general/jacobian";
import type { ArcLinear } from "../src/widthfield/general/jacobian";
import { surfaceMesh } from "../src/widthfield/general/mesh";
import { GeneralOutline } from "../src/widthfield/general/model";
import { earScene, fingersScene, torusScene, twoSpheresScene } from "../src/widthfield/general/shapes";
import { basisWidth, constantWidth } from "../src/widthfield/general/width";
import { orthoView } from "../src/widthfield/outline";
import type { V3, WidthField } from "../src/widthfield/outline";
import { rotatedViews } from "../src/widthfield/views";
import { sceneSetup as setup } from "./harness/general_setup";
import { linePlot, saveFigure, SERIES, svgDoc } from "./harness/plot";

/**
 * The blurred metric (`docs/plans/width-field-metric.md`, §1–2, validation 1, 2, 3, 5, 6): corner
 * and smooth-curve values on analytic curves, the rows against central differences on T1–T4, the
 * rows' cost, E through swallowtail births, the contact jump, and E over a great circle of views.
 * Figures and numbers go to out/width-field/metric/blur/.
 */

const OUT = resolve(import.meta.dirname, "../out/width-field/metric/blur");
mkdirSync(OUT, { recursive: true });
writeFileSync(`${OUT}/results.txt`, "");
const note = (s: string) => {
  console.log(s);
  appendFileSync(`${OUT}/results.txt`, `${s}\n`);
};
const SIGMA = 0.5;
const DIAG = (process.env.WF_STUDY ?? "").includes("blurdiag");
const paintVar: WidthField = ([x, y, z]) => 6 + 2 * Math.sin(x / 35) * Math.cos(y / 45) + z / 40;

/** An arc from screen points and normal angles (the curve runs with its outside on the right). */
function curveArc(pts: { q: [number, number]; theta: number }[], closed: boolean): Arc {
  const ap = pts.map((p) => ({ p: [0, 0, 0] as V3, q: p.q, theta: p.theta }));
  return { surface: 0, sigma: 1, closed, pts: ap, ...arcCurvature(ap, closed) };
}

describe("blurred metric: analytic curves", () => {
  it("a circle has TV 0, isolated corners cost 0.968·Σ|α|/σ², an ellipse is within 1% of unblurred", () => {
    const circle = curveArc(
      Array.from({ length: 2000 }, (_, k) => {
        const t = (2 * Math.PI * k) / 2000;
        return { q: [30 * Math.cos(t), 30 * Math.sin(t)], theta: t };
      }),
      true,
    );
    // a 40 px square, counter-clockwise: four straight arcs, four corners of +π/2
    const side = (x0: number, y0: number, dx: number, dy: number, theta: number) =>
      curveArc(
        Array.from({ length: 161 }, (_, k) => ({ q: [x0 + (dx * k) / 160, y0 + (dy * k) / 160], theta })),
        false,
      );
    const square = [
      side(-20, -20, 40, 0, -Math.PI / 2),
      side(20, -20, 0, 40, 0),
      side(20, 20, -40, 0, Math.PI / 2),
      side(-20, 20, 0, -40, Math.PI),
    ];
    const ellipse = curveArc(
      Array.from({ length: 4000 }, (_, k) => {
        const t = (2 * Math.PI * k) / 4000;
        return {
          q: [60 * Math.cos(t), 30 * Math.sin(t)],
          theta: Math.atan2(60 * Math.sin(t), 30 * Math.cos(t)),
        };
      }),
      true,
    );
    for (const sigma of [0.25, 0.5, 1]) {
      const c = blurView([circle], sigma).tv;
      const sq = blurView(square, sigma, true);
      const want = (CORNER_C * 4 * (Math.PI / 2)) / sigma ** 2;
      const el = blurView([ellipse], sigma).tv;
      const elRel = (el - ellipse.tv) / ellipse.tv;
      note(
        `σ ${sigma}: circle TV ${c.toExponential(2)}; square ${sq.tv.toFixed(5)} vs ${want.toFixed(5)} (${(((sq.tv - want) / want) * 100).toFixed(4)}%), corner part ${sq.tvCorner.toFixed(5)}, smooth ${sq.tvSmooth.toExponential(2)}; ellipse ${el.toFixed(6)} vs unblurred ${ellipse.tv.toFixed(6)} (${(elRel * 100).toFixed(3)}%)`,
      );
      // rounding noise: about 1e-9 against a corner's 0.97·α/σ² of order 1
      expect(c).toBeLessThan(1e-6);
      expect(Math.abs(sq.tv - want) / want).toBeLessThan(0.01);
      if (sigma <= 0.5) expect(Math.abs(elRel)).toBeLessThan(0.01);
    }
  });
});

/**
 * The union of two circles as two arcs and two corners, with one parameter t: circle 1's radius
 * grows by ρ·t and circle 2 moves by t·u. Its rows are exact (ε = ρ on circle 1, u·n on circle 2;
 * ε' = 0 and (u·T)/r₂), so this checks `cornerRows` and `blurRows` apart from `arcLinear`.
 */
function twoCircles(
  r1: number,
  r2: number,
  dist: number,
  t: number,
  rho: number,
  u: [number, number],
  N: number,
) {
  const c1 = [0, 0],
    c2 = [dist + t * u[0], t * u[1]];
  const R1 = r1 + rho * t;
  const ex = (c2[0] - c1[0]) / Math.hypot(c2[0] - c1[0], c2[1] - c1[1]),
    ey = (c2[1] - c1[1]) / Math.hypot(c2[0] - c1[0], c2[1] - c1[1]);
  const d = Math.hypot(c2[0] - c1[0], c2[1] - c1[1]);
  const a = (d * d + R1 * R1 - r2 * r2) / (2 * d),
    hh = Math.sqrt(R1 * R1 - a * a);
  const up = [c1[0] + a * ex - hh * ey, c1[1] + a * ey + hh * ex],
    lo = [c1[0] + a * ex + hh * ey, c1[1] + a * ey - hh * ex];
  const ang = (p: number[], c: number[]) => Math.atan2(p[1] - c[1], p[0] - c[0]);
  const circ = (c: number[], r: number, f0: number, f1: number, eps: (phi: number) => [number, number]) => {
    const pts: ArcPoint[] = [],
      e: [number, number][] = [];
    for (let k = 0; k <= N; k++) {
      const phi = f0 + ((f1 - f0) * k) / N;
      pts.push({ p: [0, 0, 0], q: [c[0] + r * Math.cos(phi), c[1] + r * Math.sin(phi)], theta: phi });
      e.push(eps(phi));
    }
    return { pts, e };
  };
  let f1u = ang(up, c1),
    f1l = ang(lo, c1);
  if (f1l < f1u) f1l += 2 * Math.PI;
  let f2l = ang(lo, c2),
    f2u = ang(up, c2);
  if (f2u < f2l) f2u += 2 * Math.PI;
  const A = circ(c1, R1, f1u, f1l, () => [rho, 0]);
  const B = circ(c2, r2, f2l, f2u, (phi) => [
    u[0] * Math.cos(phi) + u[1] * Math.sin(phi),
    (-u[0] * Math.sin(phi) + u[1] * Math.cos(phi)) / r2,
  ]);
  const arcs = [A, B].map(
    (x) => ({ surface: 0, sigma: 1, closed: false, pts: x.pts, ...arcCurvature(x.pts, false) }) as Arc,
  );
  // the linearization: ε, ε', κ, and δ of each interval by a central difference of the moved samples
  const lin: ArcLinear[] = [A, B].map((x, i) => {
    const moved = (h: number) =>
      x.pts.map((pt, k) => ({
        p: pt.p,
        q: [pt.q[0] + h * x.e[k][0] * Math.cos(pt.theta), pt.q[1] + h * x.e[k][0] * Math.sin(pt.theta)] as [
          number,
          number,
        ],
        theta: pt.theta - h * x.e[k][1],
      }));
    const hp = moved(1e-6),
      hm = moved(-1e-6);
    return {
      cols: Int32Array.from([0]),
      R: x.e.map((v) => Float64Array.from([v[0]])),
      E1: x.e.map((v) => Float64Array.from([v[1]])),
      G: [],
      kappa: x.pts.map(() => 1 / (i === 0 ? R1 : r2)),
      dL: x.pts
        .slice(1)
        .map((_, k) => Float64Array.from([(chordArc(hp[k], hp[k + 1]) - chordArc(hm[k], hm[k + 1])) / 2e-6])),
    };
  });
  return { arcs, lin, R1, f1u, f2l };
}

describe("blurred metric: rows on two circles (exact linearization)", () => {
  it("the TV slope matches central differences to 0.1%", () => {
    let worst = 0;
    for (const [r1, r2, dist] of [
      [30, 25, 40],
      [6, 5, 7],
      [3, 2.5, 3.5],
    ])
      for (const [rho, u] of [
        [0.5, [0, 0]],
        [0, [1, 0]],
        [0, [0.3, 1]],
        [0.7, [-0.4, 0.8]],
      ] as [number, [number, number]][]) {
        const N = Math.ceil((r1 * 6) / 0.05);
        const { arcs, lin } = twoCircles(r1, r2, dist, 0, rho, u, N);
        const bl = blurView(arcs, SIGMA, false, 0);
        const cr = cornerRows(arcs, lin);
        const vr = blurRows(lin, cr, bl);
        let pred = 0;
        for (let i = 0; i < vr.r.length; i++) {
          let v = 0;
          for (let a = vr.sparse!.ptr[i]; a < vr.sparse!.ptr[i + 1]; a++) v += vr.sparse!.val[a];
          pred += Math.sign(vr.r[i]) * v;
        }
        const h = 1e-4;
        const E = (t: number) => blurView(twoCircles(r1, r2, dist, t, rho, u, N).arcs, SIGMA, false, 0).tv;
        const fd = (E(h) - E(-h)) / (2 * h);
        const rel = Math.abs(pred - fd) / Math.abs(fd);
        worst = Math.max(worst, rel);
        note(
          `two circles r ${r1}/${r2} at ${dist}, ρ ${rho}, u (${u.join(", ")}): E ${bl.tv.toFixed(6)}, corners ${cr.map((c) => c.angle.toFixed(4)).join(" ")}; slope rows ${pred.toExponential(5)}, FD ${fd.toExponential(5)} (${(rel * 100).toFixed(4)}%)`,
        );
      }
    expect(worst).toBeLessThan(1e-3);
  });
});

describe.skipIf(!DIAG)(
  "blurred metric: E along the rows test's direction on ear view 5 (WF_STUDY=blurdiag)",
  () => {
    it("escan: E(h), corners, tails and unrefined extrema", () => {
      const sc = earScene();
      const { meshes, A } = setup(sc);
      const c0 = A.fit(() => 6);
      let seed = 7;
      const r = () => {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647 - 0.5;
      };
      const dc = Float64Array.from({ length: A.P }, () => 0.02 * r());
      const view = orthoView(rotatedViews(20, 13)[5]);
      const hs = [-1, -0.75, -0.5, -0.375, -0.25, -0.125, 0, 0.125, 0.25, 0.375, 0.5, 0.75, 1];
      const Es: number[] = [];
      for (const h of hs) {
        const G = new GeneralOutline(
          sc.surfaces,
          meshes,
          basisWidth(
            A,
            c0.map((v, j) => v + h * dc[j]),
          ),
        );
        const o = G.view(view, { denseCheck: false, sigma: SIGMA });
        Es.push(o.valid ? o.blur!.tv : NaN);
        note(
          `ear view 5, h ${h}: ${o.valid ? `E ${o.blur!.tv.toFixed(9)}, ${o.blur!.loops.reduce((x, l) => x + l.x.length, 0)} row points, ${o.blur!.unrefined} unrefined` : `INVALID ${o.reason}`}; corners [${o.corners.map((c) => c.angle.toFixed(6)).join(" ")}], tails ${o.tails}, misses ${o.tailMisses.length}`,
        );
      }
      note(
        `ear view 5 differences: ${Es.slice(1)
          .map((e, i) => ((e - Es[i]) / (hs[i + 1] - hs[i])).toExponential(4))
          .join(" ")}`,
      );
    }, 1800000);
  },
);

describe.skipIf(!DIAG)("blurred metric: point rows on two circles (WF_STUDY=blurdiag)", () => {
  it("δκ'_σ at each row point against a central difference at the same material point", () => {
    for (const [r1, r2, dist, rho, u] of [
      [30, 25, 40, 0.5, [0, 0]],
      [30, 25, 40, 0, [1, 0]],
    ] as [number, number, number, number, [number, number]][]) {
      const N = Math.ceil((r1 * 6) / 0.05);
      const g0 = twoCircles(r1, r2, dist, 0, rho, u, N);
      const bl = blurView(g0.arcs, SIGMA, false, 0);
      const variants: [string, ReturnType<typeof cornerRows>][] = [];
      const cr = cornerRows(g0.arcs, g0.lin);
      variants.push(["all", cr]);
      variants.push(["no slide", cr.map((c) => ({ ...c, dsA: new Map(), dsB: new Map() }))]);
      const lp = bl.loops[0];
      // the material φ of each row point, and its loop position at t
      const phis = Array.from(lp.x, (_, i) => {
        const e = lp.link[i],
          a = lp.arc[e],
          k = lp.idx[e];
        const pts = g0.arcs[a].pts;
        return { a, phi: pts[k].theta + lp.f[i] * (pts[k + 1].theta - pts[k].theta) };
      });
      const vAt = (t: number) => {
        const g = twoCircles(r1, r2, dist, t, rho, u, N);
        const b = blurView(g.arcs, SIGMA, false, 0).loops[0];
        const LA = g.arcs[0].length;
        return phis.map(({ a, phi }) => {
          // a material point moves along its normal: on the moved circle 2 its angle shifts by −t(u·T)/r₂
          const ph = a === 0 ? phi : phi - (t * (-u[0] * Math.sin(phi) + u[1] * Math.cos(phi))) / r2;
          let x = a === 0 ? g.R1 * (ph - g.f1u) : LA + r2 * (ph - g.f2l);
          x = ((x % b.L) + b.L) % b.L;
          return kappaPrimeAt(b, SIGMA, x);
        });
      };
      const h = 1e-4;
      const vp = vAt(h),
        vm = vAt(-h);
      const fd = vp.map((v, i) => (v - vm[i]) / (2 * h));
      const scale = Math.max(...fd.map(Math.abs));
      for (const [name, cc] of variants) {
        const vr = blurRows(g0.lin, cc, bl);
        const lin = vr.points.map((pr) => pr.val.reduce((x, v) => x + v, 0));
        note(
          `point rows, two circles r ${r1}/${r2}, ρ ${rho}, u (${u.join(", ")}), ${name}: max |δv| ${scale.toExponential(3)}`,
        );
        lin.forEach((v, i) => {
          const dc = Math.min(...[0, g0.arcs[0].length].map((c) => Math.abs(lp.x[i] - c)), lp.L - lp.x[i]);
          note(
            `  x ${lp.x[i].toFixed(3)} (corner ${dc.toFixed(3)} px away) v ${lp.v[i].toExponential(3)}: rows ${v.toExponential(4)}, FD ${fd[i].toExponential(4)}, diff ${(v - fd[i]).toExponential(2)}`,
          );
        });
      }
    }
  });
});

describe("blurred metric: rows", () => {
  it("each view's TV slope matches central differences to 2% (T1–T4, 3 views each, and ear view 5)", () => {
    const cases: { sc: ReturnType<typeof torusScene>; paint: WidthField; views: V3[]; tag: string }[] = [
      { sc: torusScene(), paint: paintVar, views: rotatedViews(3, 13), tag: "var" },
      { sc: twoSpheresScene(), paint: paintVar, views: rotatedViews(3, 13), tag: "var" },
      { sc: fingersScene(), paint: paintVar, views: rotatedViews(3, 13), tag: "var" },
      { sc: earScene(), paint: paintVar, views: rotatedViews(3, 13), tag: "var" },
      { sc: earScene(), paint: () => 6, views: [rotatedViews(20, 13)[5]], tag: "6 px, view 5 of 20" },
    ];
    const rng = (seed: number) => () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647 - 0.5;
    };
    let worst = 0;
    for (const { sc, paint, views, tag } of cases) {
      const { meshes, A } = setup(sc);
      const c0 = A.fit(paint);
      const r = rng(7);
      const dc = Float64Array.from({ length: A.P }, () => 0.02 * r());
      const at = (h: number) =>
        new GeneralOutline(
          sc.surfaces,
          meshes,
          basisWidth(
            A,
            c0.map((v, j) => v + h * dc[j]),
          ),
        );
      const G0 = at(0);
      const Gs = new Map<number, GeneralOutline>();
      const E = (h: number, view: ReturnType<typeof orthoView>) => {
        if (!Gs.has(h)) Gs.set(h, at(h));
        const o = Gs.get(h)!.view(view, { denseCheck: false, sigma: SIGMA });
        return o.valid ? o.blur!.tv : NaN;
      };
      views.forEach((d, k) => {
        const view = orthoView(d);
        const o = G0.view(view, { denseCheck: false, sigma: SIGMA });
        expect(o.valid, `${sc.name} view ${k}: ${o.reason}`).toBe(true);
        const geo = { surfaces: sc.surfaces, width: G0.width, view };
        // as the solve takes them: only the samples the rows read
        const need = blurNeed(o.arcs, o.blur!);
        const lin = o.arcs.map((a, i) => arcLinear(a, A, geo, { need: need[i], G: false }));
        const vr = blurRows(lin, cornerRows(o.arcs, lin), o.blur!);
        let pred = 0;
        for (let i = 0; i < vr.r.length; i++) {
          let v = 0;
          for (let a = vr.sparse!.ptr[i]; a < vr.sparse!.ptr[i + 1]; a++)
            v += vr.sparse!.val[a] * dc[vr.sparse!.ids[a]];
          pred += Math.sign(vr.r[i]) * v;
        }
        const fd1 = (E(1, view) - E(-1, view)) / 2,
          fd2 = (E(0.5, view) - E(-0.5, view)) / 1;
        const rel = Math.abs(pred - fd2) / Math.max(Math.abs(fd2), 1e-12);
        worst = Math.max(worst, rel);
        note(
          `${sc.name} (${tag}) view ${k}: E ${o.blur!.tv.toFixed(5)}, ${o.corners.length} corners, ${vr.r.length} rows; slope rows ${pred.toExponential(4)}, FD h=1 ${fd1.toExponential(4)}, h=0.5 ${fd2.toExponential(4)}; rel ${(rel * 100).toFixed(3)}%`,
        );
      });
    }
    note(`rows: worst slope error ${(worst * 100).toFixed(3)}%`);
    expect(worst).toBeLessThan(0.02);
  }, 3600000);

  it("cost per view on T3 (outline excluded): arcLinear, corner rows and blurred rows", () => {
    const sc = fingersScene();
    const { meshes, A } = setup(sc);
    const G = new GeneralOutline(sc.surfaces, meshes, basisWidth(A, A.fit(paintVar)));
    const t = { lin: 0, rows: 0, blur: 0 };
    let rows = 0,
      nnz = 0;
    const views = rotatedViews(8, 13);
    for (const d of views) {
      const view = orthoView(d);
      const o = G.view(view, { denseCheck: false, sigma: SIGMA });
      t.blur += o.time.blur;
      let t0 = performance.now();
      const need = blurNeed(o.arcs, o.blur!);
      const lin = o.arcs.map((a, i) =>
        arcLinear(a, A, { surfaces: sc.surfaces, width: G.width, view }, { need: need[i], G: false }),
      );
      t.lin += (performance.now() - t0) / 1000;
      t0 = performance.now();
      const vr = blurRows(lin, cornerRows(o.arcs, lin), o.blur!);
      t.rows += (performance.now() - t0) / 1000;
      rows += vr.r.length;
      nnz += vr.sparse!.ids.length;
    }
    const n = views.length;
    note(
      `cost on T3 per view: forward blur ${(t.blur / n).toFixed(3)} s; Jacobian ${((t.lin + t.rows) / n).toFixed(3)} s (arcLinear ${(t.lin / n).toFixed(3)}, blurred rows ${(t.rows / n).toFixed(3)}); ${(rows / n).toFixed(0)} rows, ${(nnz / rows).toFixed(0)} nonzeros per row`,
    );
    expect((t.lin + t.rows) / n).toBeLessThan(0.3);
  }, 600000);
});

/** Births found by bisection on the corner count (as in width_field_swallowtail.test.ts). */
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

describe("blurred metric: swallowtail births", () => {
  for (const b of BIRTHS)
    it(`${b.name}: E and dE/dw continuous through w₀ = ${b.w0}`, () => {
      const sc = b.scene();
      const meshes = sc.surfaces.map((s) => surfaceMesh(s).mesh);
      const view = orthoView(b.view);
      const at = (w: number) =>
        new GeneralOutline(sc.surfaces, meshes, constantWidth(w)).view(view, {
          sigma: SIGMA,
          blurParts: true,
        });
      const step = 0.005,
        K = 10;
      const ws: number[] = [],
        Es: number[] = [],
        sm: number[] = [],
        co: number[] = [],
        nc: number[] = [];
      for (let k = -K; k <= K; k++) {
        const w = b.w0 + k * step + step / 2; // half a step off, so no sample sits on the birth
        const o = at(w);
        expect(o.valid, `w ${w}: ${o.reason}`).toBe(true);
        ws.push(w);
        Es.push(o.blur!.tv);
        sm.push(o.blur!.tvSmooth);
        co.push(o.blur!.tvCorner);
        nc.push(o.corners.length);
      }
      const slope = Es.slice(1, -1).map((_, i) => (Es[i + 2] - Es[i]) / (2 * step));
      const ds = slope.slice(1).map((s, i) => Math.abs(s - slope[i]));
      const med = [...ds].sort((x, y) => x - y)[Math.floor(ds.length / 2)];
      const big = Math.max(...ds);
      // near the birth on a log scale: E against the offset
      const near = [-1e-2, -1e-3, -1e-4, -1e-5, -1e-6, 1e-6, 1e-5, 1e-4, 1e-3, 1e-2].map((d) => ({
        d,
        E: at(b.w0 + d).blur!.tv,
      }));
      note(
        `${b.name}: E ${Es[0].toFixed(5)} … ${Es[Es.length - 1].toFixed(5)}, corners ${nc[0]} → ${nc[nc.length - 1]}; slopes ${slope[0].toFixed(4)} … ${slope[slope.length - 1].toFixed(4)}; largest slope change ${big.toExponential(3)}, median ${med.toExponential(3)} (ratio ${(big / med).toFixed(2)}); near w₀: ${near.map((x) => `${x.d > 0 ? "+" : "−"}${Math.abs(x.d).toExponential(0)} ${x.E.toFixed(6)}`).join(", ")}`,
      );
      const tag = `${b.name.split(" ").slice(0, 3).join("-")}-${b.w0.toFixed(2)}`;
      saveFigure(
        `${OUT}/birth-${tag}`,
        svgDoc(720, 420, [
          linePlot(
            [
              { name: "E (σ 0.5)", x: ws, y: Es, color: SERIES[0], points: true },
              { name: "smooth part alone", x: ws, y: sm, color: SERIES[1] },
              { name: "corners alone", x: ws, y: co, color: SERIES[2] },
            ],
            {
              x: 0,
              y: 0,
              w: 710,
              h: 410,
              title: `${b.name}: blurred E through a swallowtail's birth`,
              xLabel: "constant width w (px)",
              yLabel: "TV(κ'_σ)",
              vlines: [{ x: b.w0, label: "birth" }],
            },
          ),
        ]),
      );
      expect(big / med).toBeLessThan(3);
      // continuity at the birth itself
      expect(Math.abs(near[5].E - near[4].E)).toBeLessThan(1e-3 * near[4].E);
    }, 1800000);
});

describe("blurred metric: contact", () => {
  it("two spheres touching: the jump equals the vanishing corners' blurred cost, E continuous either side", () => {
    const view = orthoView([0, 0, 1]);
    const xs = [...Array.from({ length: 33 }, (_, k) => 64 + k * 0.125), 65.99, 66.01].sort((a, b) => a - b);
    const rows = xs.map((x0) => {
      const surfaces = [sphere(60, [-x0, 0, 0]), sphere(60, [x0, 0, 0])];
      const meshes = surfaces.map((s) => surfaceMesh(s).mesh);
      const o = new GeneralOutline(surfaces, meshes, constantWidth(6)).view(view, { sigma: SIGMA });
      expect(o.valid, `x0 ${x0}: ${o.reason}`).toBe(true);
      return { x0, E: o.blur!.tv, corners: o.corners.map((c) => c.angle) };
    });
    for (const r of rows)
      note(
        `contact x0 ${r.x0.toFixed(3)}: E ${r.E.toFixed(5)}, corners [${r.corners.map((a) => a.toFixed(4)).join(" ")}]`,
      );
    const lo = rows.find((r) => r.x0 === 65.99)!,
      hi = rows.find((r) => r.x0 === 66.01)!;
    const want = (CORNER_C * lo.corners.reduce((x, a) => x + Math.abs(a), 0)) / SIGMA ** 2;
    note(`contact jump ${(lo.E - hi.E).toFixed(5)}, vanishing corners' cost ${want.toFixed(5)}`);
    expect(Math.abs(lo.E - hi.E - want) / want).toBeLessThan(0.01);
    // either side: E follows the corners continuously (their angle goes to π like √(66 − x₀), so E
    // steepens), and is 0 once the circles separate
    for (const r of rows) {
      const pred = (CORNER_C * r.corners.reduce((x, a) => x + Math.abs(a), 0)) / SIGMA ** 2;
      if (r.x0 < 66) expect(Math.abs(r.E - pred) / pred, `x0 ${r.x0}`).toBeLessThan(0.01);
      else expect(r.E, `x0 ${r.x0}`).toBeLessThan(1e-6);
    }
    saveFigure(
      `${OUT}/contact-spheres`,
      svgDoc(720, 420, [
        linePlot(
          [
            {
              name: "E (σ 0.5)",
              x: rows.map((r) => r.x0),
              y: rows.map((r) => r.E),
              color: SERIES[0],
              points: true,
            },
          ],
          {
            x: 0,
            y: 0,
            w: 710,
            h: 410,
            title: "Two spheres (r 60, w 6) at ±x₀, seen along z: E across the contact at x₀ = 66",
            xLabel: "x₀ (px)",
            yLabel: "TV(κ'_σ)",
            vlines: [{ x: 66, label: "contact" }],
          },
        ),
      ]),
    );
  }, 1800000);
});

describe("blurred metric: smoothness in view direction", () => {
  it("E over a great circle of 64 views on T3 and T4 at w = 6, blurred against unblurred (reported)", () => {
    for (const sc of [fingersScene(), earScene()]) {
      const meshes = sc.surfaces.map((s) => surfaceMesh(s).mesh);
      const G = new GeneralOutline(sc.surfaces, meshes, constantWidth(6));
      const tilt = (30 * Math.PI) / 180;
      const phis: number[] = [],
        Eb: number[] = [],
        Eu: number[] = [];
      let invalid = 0;
      for (let k = 0; k < 64; k++) {
        const phi = (2 * Math.PI * k) / 64;
        const o = G.view(
          orthoView([Math.cos(phi), Math.sin(phi) * Math.cos(tilt), Math.sin(phi) * Math.sin(tilt)]),
          {
            denseCheck: false,
            sigma: SIGMA,
          },
        );
        if (!o.valid) {
          invalid++;
          continue;
        }
        phis.push((phi * 180) / Math.PI);
        Eb.push(o.blur!.tv);
        Eu.push(o.tv);
      }
      // the largest change between neighbouring views, relative to the mean over the circle
      // (ratios mislead where E is near 0, as on T4 views dominated by the head's circle)
      const ratio = (y: number[]) => {
        const mean = y.reduce((a, b) => a + b, 0) / y.length;
        return Math.max(...y.slice(1).map((v, i) => Math.abs(v - y[i]))) / mean;
      };
      note(
        `${sc.name} great circle: ${invalid} invalid of 64; largest neighbour change / mean: blurred ${ratio(Eb).toFixed(3)}, unblurred ${ratio(Eu).toFixed(3)}; blurred E ${Math.min(...Eb).toFixed(3)} … ${Math.max(...Eb).toFixed(3)}`,
      );
      saveFigure(
        `${OUT}/views-${sc.name.split(" ")[0]}`,
        svgDoc(720, 420, [
          linePlot(
            [
              { name: "blurred E (σ 0.5)", x: phis, y: Eb, color: SERIES[0], points: true },
              { name: "unblurred TV", x: phis, y: Eu, color: SERIES[1], points: true },
            ],
            {
              x: 0,
              y: 0,
              w: 710,
              h: 410,
              logY: true,
              title: `${sc.name}, w = 6: TV over a great circle of views (tilted 30°)`,
              xLabel: "φ (degrees)",
              yLabel: "TV",
            },
          ),
        ]),
      );
    }
  }, 3600000);
});

describe("blurred metric: a T3 loop at three σ (figure)", () => {
  it("κ'_σ along T3 view 1's outline at σ 0.25, 0.5, 1", () => {
    const sc = fingersScene();
    const meshes = sc.surfaces.map((s) => surfaceMesh(s).mesh);
    const o = new GeneralOutline(sc.surfaces, meshes, constantWidth(6)).view(
      orthoView(rotatedViews(24, 7)[1]),
      {
        denseCheck: false,
        sigma: 0.5,
      },
    );
    expect(o.valid).toBe(true);
    const lp = o.blur!.loops.reduce((a, b) => (b.L > a.L ? b : a));
    const xs = Array.from({ length: Math.ceil(lp.L / 0.05) }, (_, k) => k * 0.05);
    const series = [0.25, 0.5, 1].map((s, i) => ({
      name: `σ ${s}`,
      x: xs,
      y: xs.map((x) => kappaPrimeAt(lp, s, x)),
      color: SERIES[i],
    }));
    saveFigure(
      `${OUT}/kappa-T3-view1`,
      svgDoc(1200, 420, [
        linePlot(series, {
          x: 0,
          y: 0,
          w: 1190,
          h: 410,
          title: `T3 view 1 (w 6): κ'_σ along its longest loop (${lp.L.toFixed(0)} px, ${lp.corner.reduce((x, c) => x + c, 0)} corners)`,
          xLabel: "loop arc length (px)",
          yLabel: "κ'_σ (1/px²)",
        }),
      ]),
    );
  }, 600000);
});

describe.skipIf(!DIAG)("blurred metric: diagnosing the rows' slope (WF_STUDY=blurdiag)", () => {
  it("per loop, per corner term, row stride and resampling spacing", () => {
    const rng = (seed: number) => () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647 - 0.5;
    };
    for (const { sc, ks } of [
      { sc: fingersScene(), ks: [0, 1, 2] },
      { sc: twoSpheresScene(), ks: [0] },
    ]) {
      const { meshes, A } = setup(sc);
      const c0 = A.fit(paintVar);
      const r = rng(7);
      const dc = Float64Array.from({ length: A.P }, () => 0.02 * r());
      const G = (h: number) =>
        new GeneralOutline(
          sc.surfaces,
          meshes,
          basisWidth(
            A,
            c0.map((v, j) => v + h * dc[j]),
          ),
        );
      const G0 = G(0),
        Gp = G(0.5),
        Gm = G(-0.5);
      const views = rotatedViews(3, 13);
      for (const k of ks) {
        const view = orthoView(views[k]);
        const o = G0.view(view, { denseCheck: false });
        const geo = { surfaces: sc.surfaces, width: G0.width, view };
        const lin = o.arcs.map((a) => arcLinear(a, A, geo));
        const cr = cornerRows(o.arcs, lin);
        const slope = (
          vr: { r: Float64Array; sparse?: { ptr: Int32Array; ids: Int32Array; val: Float64Array } },
          from = 0,
          to = vr.r.length,
        ) => {
          let pred = 0;
          for (let i = from; i < to; i++) {
            let v = 0;
            for (let a = vr.sparse!.ptr[i]; a < vr.sparse!.ptr[i + 1]; a++)
              v += vr.sparse!.val[a] * dc[vr.sparse!.ids[a]];
            pred += Math.sign(vr.r[i]) * v;
          }
          return pred;
        };
        note(
          `${sc.name} view ${k}: ${o.arcs.length} arcs (${o.arcs.map((a) => `${a.closed ? "closed" : "open"} ${a.pts.length}`).join(", ")})`,
        );
        for (const c of cr)
          note(
            `  corner arc ${c.a} → ${c.b} at (${c.q[0].toFixed(2)}, ${c.q[1].toFixed(2)}): α ${c.angle.toFixed(4)}, κA ${c.kA.toExponential(3)}, κB ${c.kB.toExponential(3)}; δα ${[...c.dangle].reduce((x, [id, v]) => x + v * dc[id], 0).toExponential(3)}, δsA ${[...c.dsA].reduce((x, [id, v]) => x + v * dc[id], 0).toExponential(3)}, δsB ${[...c.dsB].reduce((x, [id, v]) => x + v * dc[id], 0).toExponential(3)}`,
          );
        // the FD at three spacings, total and per loop
        const spacings = [
          { name: "default", ds: 0.125, turn: 0.003 },
          { name: "fine", ds: 0.0625, turn: 0.0015 },
          { name: "uniform 0.125", ds: 0.125, turn: 0 },
        ];
        for (const sp of spacings) {
          const b = (g: GeneralOutline) => {
            const oo = g.view(view, { denseCheck: false, ds: sp.ds, turn: sp.turn });
            return blurView(oo.arcs, SIGMA);
          };
          const b0 = b(G0),
            bp = b(Gp),
            bm = b(Gm);
          const per = b0.loops.map((l) => {
            const near = (bb: typeof b0) =>
              bb.loops.reduce((x, y) => (Math.abs(y.L - l.L) < Math.abs(x.L - l.L) ? y : x));
            return `L ${l.L.toFixed(2)} (${l.corner.reduce((x, c) => x + c, 0)} corners) FD ${(near(bp).tv - near(bm).tv).toExponential(4)}`;
          });
          note(`  FD ${sp.name}: total ${(bp.tv - bm.tv).toExponential(4)}; ${per.join("; ")}`);
        }
        // rows: per loop, with and without each corner term, at stride 8 and extrema only
        for (const stride of [8, 0]) {
          const bl = blurView(o.arcs, SIGMA, false, stride);
          const variants: [string, typeof cr][] = [
            ["all", cr],
            ["no slide", cr.map((c) => ({ ...c, dsA: new Map(), dsB: new Map() }))],
            ["no δα", cr.map((c) => ({ ...c, dangle: new Map() }))],
          ];
          for (const [name, cc] of variants) {
            const t0 = performance.now();
            const vr = blurRows(lin, cc, bl);
            const ms = performance.now() - t0;
            let from = 0;
            const per = bl.loops.map((l) => {
              const to = from + l.x.length;
              const p = slope(vr, from, to);
              from = to;
              return `L ${l.L.toFixed(2)} ${p.toExponential(4)}`;
            });
            note(
              `  rows stride ${stride} ${name}: ${vr.r.length} rows, ${ms.toFixed(0)} ms; total ${slope(vr).toExponential(4)}; ${per.join("; ")}`,
            );
          }
        }
      }
    }
  }, 3600000);
});
