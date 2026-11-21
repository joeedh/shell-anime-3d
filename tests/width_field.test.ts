import { describe, expect, it } from "vitest";
import { Periodic } from "../src/widthfield/fourier";
import {
  envelopeCurvature,
  envelopeNormalShift,
  normalOffsetCurvature,
  normalOffsetNormalShift,
} from "../src/widthfield/envelope";
import {
  orthoView,
  supportCurvature,
  supportPoint,
  surfacePoint,
  unionInsideDepth,
  unionSupportCurve,
} from "../src/widthfield/outline";
import type { RadialShape, V3, WidthField } from "../src/widthfield/outline";
import { linearSupportTV, polylineCurvature, supportTV, totalVariation } from "../src/widthfield/metrics";
import { legendre, shCount, shEval, shField, shIndex } from "../src/widthfield/sh";
import { hemisphereViews, rng } from "../src/widthfield/views";
import { gaussianCurvature, minScaledCurvature, radialSH, randomShapeCoeffs } from "../src/widthfield/shapes";
import { checkView } from "../src/widthfield/validity";
import { unionRadialCurve } from "../src/widthfield/radial";
import { sphereBench } from "../src/widthfield/sphere";
import { bilinear, bspline, sampleLatLong } from "../src/widthfield/texfield";

/**
 * M0 of docs/plans/width-field.md on the sphere (ε = 0), orthographic. The brute-force
 * outline (support function of the union of discs, src/widthfield/outline.ts) is the truth;
 * the formulas and the two silhouette-offset models are checked against it.
 * WF_REPORT=1 prints the numbers that go into docs/width-field-math.md.
 */

const REPORT = !!process.env.WF_REPORT;
const RHO = 100;
const sphere: RadialShape = () => RHO;
const N = 256;
const K = 48;
const VIEW_Z = orthoView([0, 0, 1]);
const VIEW_OBLIQUE = orthoView([1, 1, 1]);
const TAU = 2 * Math.PI;

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Smooth, with a depth gradient and lateral variation; at least 3.79 px on the whole sphere. */
const smoothField: WidthField = ([x, y, z]) =>
  12 + (2 * (x ** 3 - 3 * x * y * y)) / RHO ** 3 + (8 * z) / RHO + (2 * x * z) / RHO ** 2;

const bench = sphereBench(RHO, N, K);
const { brute, silhouetteModel, contourWidth, fibreWidth } = bench;

/** Max errors of a model support function against the brute-force one, on the φ grid. */
function compare(model: Periodic, truth: Periodic) {
  let dH = 0,
    dk = 0,
    ddk = 0,
    kMax = 0,
    dkMax = 0;
  for (let j = 0; j < N; j++) {
    const phi = (TAU * j) / N;
    const a = supportCurvature(model, phi),
      b = supportCurvature(truth, phi);
    dH = Math.max(dH, Math.abs(model.eval(phi) - truth.eval(phi)));
    dk = Math.max(dk, Math.abs(a.kappa - b.kappa));
    ddk = Math.max(ddk, Math.abs(a.dkappa - b.dkappa));
    kMax = Math.max(kMax, Math.abs(b.kappa));
    dkMax = Math.max(dkMax, Math.abs(b.dkappa));
  }
  return { dH, kRel: dk / kMax, dkRel: ddk / dkMax };
}

const fmt = (x: number) => x.toExponential(2);

describe("union-of-discs outline on a sphere", () => {
  it("constant width: a circle of radius ρ + w", () => {
    const { H } = brute(() => 5, VIEW_Z);
    for (let j = 0; j < 16; j++) {
      const c = supportCurvature(H, (TAU * j) / 16);
      expect(Math.abs(H.eval((TAU * j) / 16) - (RHO + 5))).toBeLessThan(1e-9);
      expect(Math.abs(c.kappa * (RHO + 5) - 1)).toBeLessThan(1e-10);
      expect(Math.abs(c.dkappa)).toBeLessThan(1e-12);
    }
  });

  it("depth ramp: exact reach gain and generating point against R·w₁²/2 and w₁·R", () => {
    // w = w0 + g·(p·d): H = w0 + ρ√(1+g²) and p* = ρ(n + g d)/√(1+g²) exactly
    const rows: string[] = [];
    for (const g of [0.05, 0.1, 0.2, 0.4]) {
      const { pts } = brute((p) => 4 + g * dot(p, VIEW_Z.d), VIEW_Z);
      const s = Math.sqrt(1 + g * g);
      for (const sp of pts) {
        expect(Math.abs(sp.H - (4 + RHO * s))).toBeLessThan(1e-9);
        expect(Math.abs(sp.depth - (RHO * g) / s)).toBeLessThan(1e-6);
      }
      const gain = pts[0].H - 4 - RHO;
      const gainRatio = gain / ((RHO * g * g) / 2);
      const shiftRatio = pts[0].depth / (g * RHO);
      expect(Math.abs(gainRatio - (2 * (s - 1)) / (g * g))).toBeLessThan(1e-8);
      rows.push(
        `| ${g} | ${gain.toFixed(4)} | ${gainRatio.toFixed(4)} | ${pts[0].depth.toFixed(3)} | ${shiftRatio.toFixed(4)} |`,
      );
    }
    if (REPORT)
      console.log(["| w₁ | gain px | gain / (R·w₁²/2) | t* px | t* / (w₁·R) |", ...rows].join("\n"));
  });

  it("in-plane gradient: not a circle beyond first order", () => {
    // w = w0 + g·p: H(φ) = w0 + ρ|n(φ) + g|, which is not c·n + r for g ≠ 0
    const g: V3 = [0.1, 0, 0.05];
    const { H } = brute((p) => 4 + dot(p, g), VIEW_Z);
    let rhoMin = Infinity,
      rhoMax = -Infinity;
    for (let j = 0; j < N; j++) {
      const phi = (TAU * j) / N;
      const exact = 4 + RHO * Math.hypot(Math.cos(phi) + g[0], Math.sin(phi) + g[1], g[2]);
      expect(Math.abs(H.eval(phi) - exact)).toBeLessThan(1e-9);
      const r = supportCurvature(H, phi).rho;
      rhoMin = Math.min(rhoMin, r);
      rhoMax = Math.max(rhoMax, r);
    }
    if (REPORT)
      console.log(
        `in-plane gradient |g_xy| = 0.1, g_z = 0.05: ρ_q from ${rhoMin.toFixed(3)} to ${rhoMax.toFixed(3)} px`,
      );
    expect(rhoMax - rhoMin).toBeGreaterThan(0.1);
  });

  it("support points lie on the union boundary", () => {
    const { H } = brute(smoothField, VIEW_Z);
    for (let j = 0; j < 32; j++) {
      const q = supportPoint(H, (TAU * j) / 32);
      expect(Math.abs(unionInsideDepth(sphere, smoothField, VIEW_Z, q))).toBeLessThan(1e-8);
    }
  });

  it("the spectrum of H has decayed by the truncation", () => {
    const { H } = brute(smoothField, VIEW_OBLIQUE);
    expect(H.tail(K - 8)).toBeLessThan(1e-11);
  });
});

describe("curvature of discs on the silhouette", () => {
  it("the envelope formula matches the brute-force curvature; the normal-offset formula does not", () => {
    const h = contourWidth(smoothField, VIEW_Z);
    const Hm = silhouetteModel(h);
    const k = 1 / RHO;
    let envErr = 0,
      offErr = 0,
      kMax = 0,
      slope = 0;
    for (let j = 0; j < 64; j++) {
      const psi = (TAU * j) / 64;
      const hv = h.eval(psi),
        dh = h.eval(psi, 1) / RHO,
        ddh = h.eval(psi, 2) / RHO ** 2;
      slope = Math.max(slope, Math.abs(dh));
      const truthEnv = supportCurvature(Hm, psi + envelopeNormalShift(dh)).kappa;
      envErr = Math.max(envErr, Math.abs(envelopeCurvature(k, hv, dh, ddh) - truthEnv));
      const truthOff = supportCurvature(Hm, psi + normalOffsetNormalShift(k, hv, dh)).kappa;
      offErr = Math.max(offErr, Math.abs(normalOffsetCurvature(k, 0, hv, dh, ddh) - truthOff));
      kMax = Math.max(kMax, truthEnv);
    }
    if (REPORT) {
      console.log(
        `max |h'| ${slope.toFixed(3)}: envelope formula κ_q error ${fmt(envErr / kMax)}, ` +
          `normal-offset formula ${fmt(offErr / kMax)} (relative to max κ_q)`,
      );
    }
    expect(envErr / kMax).toBeLessThan(1e-8);
    expect(offErr).toBeGreaterThan(1e3 * envErr);
  });
});

describe("silhouette-offset models against brute force", () => {
  it("sampling at the generating point removes the R·w₁²/2 error", () => {
    const rows: string[] = [];
    for (const [name, view] of [
      ["view z", VIEW_Z],
      ["oblique", VIEW_OBLIQUE],
    ] as const) {
      const { H } = brute(smoothField, view);
      const a = compare(silhouetteModel(contourWidth(smoothField, view)), H);
      const b = compare(silhouetteModel(fibreWidth(smoothField, view)), H);

      // model A's position error against the predicted R·w₁²/2, w₁ = ∂w/∂depth at the contour
      let predErr = 0,
        predMax = 0;
      const HA = silhouetteModel(contourWidth(smoothField, view));
      for (let j = 0; j < N; j++) {
        const phi = (TAU * j) / N;
        const p0 = surfacePoint(sphere, view, phi, 0);
        const e = 1e-4;
        const w1 =
          (smoothField([p0[0] + e * view.d[0], p0[1] + e * view.d[1], p0[2] + e * view.d[2]]) -
            smoothField([p0[0] - e * view.d[0], p0[1] - e * view.d[1], p0[2] - e * view.d[2]])) /
          (2 * e);
        const pred = (RHO * w1 * w1) / 2;
        predMax = Math.max(predMax, pred);
        predErr = Math.max(predErr, Math.abs(H.eval(phi) - HA.eval(phi) - pred));
      }
      rows.push(
        `| ${name} | A: contour | ${a.dH.toFixed(4)} | ${fmt(a.kRel)} | ${fmt(a.dkRel)} |`,
        `| ${name} | B: fibre max | ${b.dH.toFixed(4)} | ${fmt(b.kRel)} | ${fmt(b.dkRel)} |`,
      );
      if (REPORT)
        console.log(
          `${name}: max R·w₁²/2 = ${predMax.toFixed(3)} px, |A error − prediction| ≤ ${predErr.toFixed(4)} px`,
        );
      expect(b.dH).toBeLessThan(0.05 * a.dH);
      expect(b.dkRel).toBeLessThan(0.2 * a.dkRel);
      expect(predErr).toBeLessThan(0.15 * predMax);
    }
    if (REPORT) {
      console.log(
        [
          "| view | model | max position error px | max κ_q error (rel.) | max κ_q' error (rel.) |",
          ...rows,
        ].join("\n"),
      );
    }
  });
});

describe("total variation of κ_q' on the sphere", () => {
  // the texture is the smooth field sampled at 64 x 32 lat-long texel centres (about 10 px)
  const view = orthoView([1, 0.4, 0.3]);
  const tex = sampleLatLong(smoothField, 64, 32, RHO);
  const Ns = REPORT ? [512, 1024, 2048, 4096, 8192] : [512, 1024];
  const tv = (field: WidthField, n: number) => {
    const c = polylineCurvature(unionRadialCurve(sphere, field, view, n));
    let concave = 0;
    for (const t of c.turn) if (t < 0) concave++;
    return { tvK: totalVariation(c.kappa), tvDk: totalVariation(c.dkappa), concave };
  };
  const rows: string[] = [];
  const report = (name: string, r: ReturnType<typeof tv>[]) =>
    rows.push(`| ${name} | ${r.map((x) => `${fmt(x.tvK)} / ${fmt(x.tvDk)} / ${x.concave}`).join(" | ")} |`);

  it("constant width: zero", () => {
    const r = tv(() => 12, 512);
    expect(r.tvK).toBeLessThan(1e-9);
    expect(r.tvDk).toBeLessThan(1e-9);
  });

  it("smooth field: the polyline TV matches the spectral one from the support function", () => {
    const H = new Periodic(
      unionSupportCurve(sphere, smoothField, view, N).map((p) => p.H),
      K,
    );
    const ref = supportTV(H);
    const r = Ns.map((n) => tv(smoothField, n));
    report("analytic", r);
    if (REPORT) console.log(`spectral reference: TV(κ_q) ${fmt(ref.tvK)}, TV(κ_q') ${fmt(ref.tvDk)}`);
    expect(Math.abs(r[0].tvK / ref.tvK - 1)).toBeLessThan(1e-3);
    expect(Math.abs(r[0].tvDk / ref.tvDk - 1)).toBeLessThan(1e-2);
    expect(r[0].concave).toBe(0);
  });

  it("cubic B-spline texture (C²): TV(κ_q) converged, TV(κ_q') bounded", () => {
    const r = Ns.map((n) => tv(bspline(tex), n));
    report("B-spline", r);
    expect(Math.abs(r[1].tvK / r[0].tvK - 1)).toBeLessThan(1e-3);
    expect(r[1].tvDk / r[0].tvDk).toBeLessThan(1.7);
    expect(r[1].concave).toBe(0);
  });

  it("bilinear texture (C⁰): TV(κ_q) grows like N and TV(κ_q') like N²", () => {
    const r = Ns.map((n) => tv(bilinear(tex), n));
    report("bilinear", r);
    expect(r[1].tvK / r[0].tvK).toBeGreaterThan(1.8);
    expect(r[1].tvDk / r[0].tvDk).toBeGreaterThan(3.5);
    if (REPORT) {
      console.log(
        [
          `| field | ${Ns.map((n) => `N = ${n}`).join(" | ")} |`,
          ...rows,
          "(each cell: TV(κ_q) / TV(κ_q') / concave vertices)",
        ].join("\n"),
      );
    }
  });
});

describe("spherical-harmonic fields on the sphere (step 4)", () => {
  const view = orthoView([1, 0.4, 0.3]);

  /** w0 + a·f, with f a random unit-RMS combination of the degree-l harmonics. */
  const shRandom = (l: number, seed: number, a: number, w0: number): WidthField => {
    const r = rng(seed);
    const c = new Float64Array(shCount(l));
    let s2 = 0;
    for (let m = -l; m <= l; m++) {
      c[shIndex(l, m)] = 2 * r() - 1;
      s2 += c[shIndex(l, m)] ** 2;
    }
    const k = (a * Math.sqrt(4 * Math.PI)) / Math.sqrt(s2);
    for (let m = -l; m <= l; m++) c[shIndex(l, m)] *= k;
    c[0] += w0 * Math.sqrt(4 * Math.PI);
    return shField(c);
  };

  it("the harmonics are orthonormal and satisfy the addition theorem", () => {
    const L = 8;
    const { xs, ws } = gaussLegendre(L + 2);
    const nphi = 2 * L + 2;
    const C = shCount(L);
    const G = new Float64Array(C * C);
    for (let i = 0; i < xs.length; i++) {
      for (let j = 0; j < nphi; j++) {
        const z = xs[i],
          s = Math.sqrt(1 - z * z),
          ph = (TAU * j) / nphi;
        const y = shEval(L, [s * Math.cos(ph), s * Math.sin(ph), z]);
        const wgt = (ws[i] * TAU) / nphi;
        for (let a = 0; a < C; a++) for (let b = 0; b < C; b++) G[a * C + b] += wgt * y[a] * y[b];
      }
    }
    for (let a = 0; a < C; a++)
      for (let b = 0; b < C; b++) expect(Math.abs(G[a * C + b] - (a === b ? 1 : 0))).toBeLessThan(1e-12);

    const p: V3 = [0.3, -0.5, 0.81],
      q: V3 = [-0.7, 0.2, 0.4];
    const yp = shEval(L, p),
      yq = shEval(L, q);
    const cosg = dot(p, q) / Math.hypot(...p) / Math.hypot(...q);
    for (let l = 0; l <= L; l++) {
      let s = 0;
      for (let m = -l; m <= l; m++) s += yp[shIndex(l, m)] * yq[shIndex(l, m)];
      expect(Math.abs(s - ((2 * l + 1) / (4 * Math.PI)) * legendre(l, cosg))).toBeLessThan(1e-12);
    }
  });

  it("linearization: δH = δw(p*) and δρ_q = (1 + ∂²) δw(p*), with O(t) error", () => {
    const delta = shRandom(4, 7, 1, 0);
    const b0 = brute(smoothField, view);
    const dP = new Periodic(
      b0.pts.map((p) => delta(p.p)),
      K,
    );
    const errs = [0.1, 0.01].map((t) => {
      const b1 = brute((p) => smoothField(p) + t * delta(p), view);
      let eH = 0,
        eR = 0,
        mR = 0;
      for (let j = 0; j < N; j++) {
        const phi = (TAU * j) / N;
        eH = Math.max(eH, Math.abs((b1.H.eval(phi) - b0.H.eval(phi)) / t - dP.eval(phi)));
        const dr = (b1.H.eval(phi) + b1.H.eval(phi, 2) - b0.H.eval(phi) - b0.H.eval(phi, 2)) / t;
        const pr = dP.eval(phi) + dP.eval(phi, 2);
        eR = Math.max(eR, Math.abs(dr - pr));
        mR = Math.max(mR, Math.abs(pr));
      }
      return { t, eH, eRel: eR / mR };
    });
    if (REPORT)
      for (const e of errs)
        console.log(`t = ${e.t}: δH error ${fmt(e.eH)} px per px, δρ_q error ${fmt(e.eRel)} (rel.)`);
    expect(errs[1].eH).toBeLessThan(2e-3);
    expect(errs[0].eH / errs[1].eH).toBeGreaterThan(8);
    expect(errs[0].eRel / errs[1].eRel).toBeGreaterThan(8);
  });

  it("degree 1 costs nothing to first order: its TV(κ_q') grows like a²", () => {
    const tv = (l: number, a: number) => supportTV(brute(shRandom(l, 11 + l, a, 6), view).H).tvDk;
    const r1 = tv(1, 2) / tv(1, 1),
      r2 = tv(2, 2) / tv(2, 1);
    if (REPORT)
      console.log(
        `TV(κ_q') ratio for a = 2 vs 1 px RMS: degree 1 ${r1.toFixed(3)}, degree 2 ${r2.toFixed(3)}`,
      );
    expect(Math.abs(r1 - 4)).toBeLessThan(0.05);
    expect(Math.abs(r2 - 2)).toBeLessThan(0.05);
  });

  it("first-order cost per degree, averaged over views", () => {
    const views = hemisphereViews(32).map((d) => orthoView(d));
    const rho0 = RHO + 6;
    const rows: string[] = [];
    let prev = 0;
    for (let l = 0; l <= 10; l++) {
      let tvSum = 0,
        limit = Infinity,
        n = 0;
      for (let k = 0; k < 3; k++) {
        const f = shRandom(l, 100 + 7 * l + k, 1, 0);
        for (const v of views) {
          // a degree-l field restricted to a great circle has harmonics k ≤ l only
          const W = Periodic.sample((psi) => f(surfacePoint(sphere, v, psi, 0)), 64, 12);
          const r = linearSupportTV(W, rho0, 512);
          tvSum += r.tvDk;
          limit = Math.min(limit, r.convexLimit);
          n++;
        }
      }
      const mean = tvSum / n;
      rows.push(
        `| ${l} | ${fmt(mean)} | ${l >= 2 ? fmt(mean / (l * l * (l * l - 1))) : "-"} | ${l >= 2 ? limit.toFixed(2) : "-"} |`,
      );
      if (l <= 1) expect(mean).toBeLessThan(1e-12);
      else expect(mean).toBeGreaterThan(prev);
      prev = mean;
    }
    if (REPORT) {
      console.log(
        ["| l | mean TV(κ_q') per px RMS | / l²(l²−1) | convex up to px RMS |", ...rows].join("\n"),
      );
    }
  });
});

/** Gauss–Legendre nodes and weights on [−1, 1]. */
function gaussLegendre(n: number) {
  const xs: number[] = [],
    ws: number[] = [];
  for (let i = 0; i < n; i++) {
    let x = Math.cos((Math.PI * (i + 0.75)) / (n + 0.5));
    let dp = 0;
    for (let it = 0; it < 100; it++) {
      let p0 = 1,
        p1 = x;
      for (let k = 2; k <= n; k++) {
        const p = ((2 * k - 1) * x * p1 - (k - 1) * p0) / k;
        p0 = p1;
        p1 = p;
      }
      dp = (n * (x * p1 - p0)) / (x * x - 1);
      const dx = p1 / dp;
      x -= dx;
      if (Math.abs(dx) < 1e-16) break;
    }
    xs.push(x);
    ws.push(2 / ((1 - x * x) * dp * dp));
  }
  return { xs, ws };
}

describe("radial shapes R = ρ(1 + ε·g), g of degree 2 (step 5)", () => {
  const search = { span: 0.8, betaMax: 1.3, gridPsi: 25, gridBeta: 41 };
  const coeffs = randomShapeCoeffs(2, 1);
  const views = hemisphereViews(16).map((d) => orthoView(d));
  const check = (shape: RadialShape, field: WidthField, view: (typeof views)[number], inside = 8) =>
    checkView(shape, field, view, {
      N: 256,
      maxN: 2048,
      search,
      jumpFactor: 4,
      insideSamples: inside,
      scale: RHO,
    });

  it("Gaussian curvature: 1/ρ² on a sphere, a²/(b²c²) at an ellipsoid's axis", () => {
    expect(Math.abs(gaussianCurvature(sphere, [0.3, 0.4, 0.5]) * RHO * RHO - 1)).toBeLessThan(1e-5);
    const ell: RadialShape = (d) => 1 / Math.hypot(d[0] / 300, d[1] / 200, d[2] / 100);
    expect(Math.abs((gaussianCurvature(ell, [1, 0, 0]) * 200 ** 2 * 100 ** 2) / 300 ** 2 - 1)).toBeLessThan(
      1e-4,
    );
  });

  it("the convexity bound for this degree-2 shape is near the pressure test's 0.24", () => {
    let lo = 0,
      hi = 1;
    for (let it = 0; it < 16; it++) {
      const m = (lo + hi) / 2;
      if (minScaledCurvature(radialSH(RHO, m, coeffs), RHO, 500) > 0) lo = m;
      else hi = m;
    }
    if (REPORT) console.log(`degree-2 shape (seed 1): convex up to ε = ${lo.toFixed(3)}`);
    expect(lo).toBeGreaterThan(0.2);
    expect(lo).toBeLessThan(0.3);
  });

  it("constant width offsets the support function exactly, and the linearization holds at ε = 0.2", () => {
    const shape = radialSH(RHO, 0.2, coeffs);
    const view = views[0];
    const base = unionSupportCurve(shape, () => 0, view, 128, search);
    const six = unionSupportCurve(shape, () => 6, view, 128, search);
    for (let j = 0; j < 128; j++) expect(Math.abs(six[j].H - base[j].H - 6)).toBeLessThan(1e-9);

    const delta: WidthField = ([x, y, z]) => (x * y - 0.5 * z * z) / RHO ** 2;
    const b0 = unionSupportCurve(shape, smoothField, view, 64, search);
    const err = (t: number) => {
      const b1 = unionSupportCurve(shape, (p) => smoothField(p) + t * delta(p), view, 64, search);
      let e = 0;
      for (let j = 0; j < 64; j++) e = Math.max(e, Math.abs((b1[j].H - b0[j].H) / t - delta(b0[j].p)));
      return e;
    };
    const e1 = err(0.1),
      e2 = err(0.01);
    expect(e2).toBeLessThan(1e-3);
    expect(e1 / e2).toBeGreaterThan(8);
  });

  it("the validity filter passes a convex view and rejects a concave one at ε = 0.3", () => {
    const shape = radialSH(RHO, 0.3, coeffs);
    const good = check(shape, smoothField, views[0]);
    const bad = check(shape, smoothField, views[1], 0);
    expect(good.valid).toBe(true);
    expect(bad.reasons).toContain("jump");
    expect(bad.reasons).toContain("concave");
  });

  it.runIf(REPORT)(
    "ε sweep over 16 views (report only)",
    () => {
      const rows: string[] = [];
      for (const eps of [0, 0.05, 0.1, 0.2, 0.3]) {
        const shape = radialSH(RHO, eps, coeffs);
        let valid = 0,
          tvC = 0,
          tvS = 0,
          firstOrder = 0,
          maxN = 0;
        const why: Record<string, number> = {};
        for (const v of views) {
          const base = check(shape, () => 0, v, 0);
          const cc = check(shape, () => 6, v, 0);
          const cs = check(shape, smoothField, v);
          for (const r of cs.reasons) why[r] = (why[r] ?? 0) + 1;
          if (!(cs.valid && cc.valid)) continue;
          valid++;
          maxN = Math.max(maxN, cs.N);
          tvC += supportTV(cc.H).tvDk;
          tvS += supportTV(cs.H).tvDk;
          // first-order model: the base support function plus w at the base generating point
          if (base.N === cs.N) {
            for (let j = 0; j < cs.N; j++) {
              firstOrder = Math.max(
                firstOrder,
                Math.abs(cs.pts[j].H - base.pts[j].H - smoothField(base.pts[j].p)),
              );
            }
          }
        }
        const reasons = Object.entries(why)
          .map(([k, n]) => `${k} ${n}`)
          .join(", ");
        rows.push(
          `| ${eps} | ${valid}/16 | ${reasons || "-"} | ${maxN} | ${fmt(tvC / valid)} | ${fmt(tvS / valid)} | ${firstOrder.toFixed(2)} |`,
        );
      }
      console.log(
        [
          "| ε | valid views | failures (smooth field) | N needed | TV(κ_q') w = 6 | TV(κ_q') smooth | first-order error px |",
          ...rows,
        ].join("\n"),
      );
    },
    600000,
  );
});
