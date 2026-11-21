import { describe, expect, it } from "vitest";
import { Periodic } from "../src/widthfield/fourier";
import {
  envelopeCurvature,
  envelopeNormalShift,
  normalOffsetCurvature,
  normalOffsetNormalShift,
} from "../src/widthfield/envelope";
import { gridMax1, newtonMax1 } from "../src/widthfield/maximize";
import {
  discFamilySupport,
  orthoView,
  supportCurvature,
  supportPoint,
  surfacePoint,
  unionInsideDepth,
  unionSupportCurve,
} from "../src/widthfield/outline";
import type { OrthoView, RadialShape, V3, WidthField } from "../src/widthfield/outline";
import { polylineCurvature, supportTV, totalVariation } from "../src/widthfield/metrics";
import { unionRadialCurve } from "../src/widthfield/radial";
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

function brute(field: WidthField, view: OrthoView) {
  const pts = unionSupportCurve(sphere, field, view, N);
  return {
    pts,
    H: new Periodic(
      pts.map((p) => p.H),
      K,
    ),
  };
}

/** Outline of discs centred on the silhouette ρ(cosψ, sinψ) with radius h(ψ). */
function silhouetteModel(h: Periodic) {
  const center = (t: number) => [RHO * Math.cos(t), RHO * Math.sin(t)] as const;
  const radius = (t: number) => h.eval(t);
  const Hs = new Float64Array(N);
  for (let j = 0; j < N; j++) {
    const phi = (TAU * j) / N;
    Hs[j] = discFamilySupport(center, radius, phi, phi, 0.5).H;
  }
  return new Periodic(Hs, K);
}

/** Model A: h = w at the contour point (β = 0). */
function contourWidth(field: WidthField, view: OrthoView) {
  return Periodic.sample((psi) => field(surfacePoint(sphere, view, psi, 0)), N, K);
}

/** Model B: h = max over the depth fibre at screen angle ψ of (ρ cos β + w) − ρ. */
function fibreWidth(field: WidthField, view: OrthoView) {
  return Periodic.sample(
    (psi) => {
      const g = (beta: number) => RHO * Math.cos(beta) + field(surfacePoint(sphere, view, psi, beta));
      return newtonMax1(g, gridMax1(g, -1.3, 1.3, 53).x).f - RHO;
    },
    N,
    K,
  );
}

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
