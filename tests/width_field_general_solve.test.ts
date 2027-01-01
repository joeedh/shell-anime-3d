import { appendFileSync, mkdirSync, writeFileSync } from "fs";
import { resolve } from "path";
import { describe, expect, it } from "vitest";
import { AmbientBasis } from "../src/widthfield/ambient";
import { basisField } from "../src/widthfield/basis";
import { arcCurvature } from "../src/widthfield/general/resample";
import type { Arc, ArcPoint } from "../src/widthfield/general/arcs";
import { generatorAt, outlinePoint, refineGenerator } from "../src/widthfield/general/contour";
import { radialImplicit } from "../src/widthfield/general/implicit";
import { arcDkRows, arcLinear, cornerRows, viewRows } from "../src/widthfield/general/jacobian";
import { surfaceMesh } from "../src/widthfield/general/mesh";
import { GeneralOutline } from "../src/widthfield/general/model";
import { earScene, fingersScene, torusScene, twoSpheresScene } from "../src/widthfield/general/shapes";
import { generalModel, generalProblem } from "../src/widthfield/general/solve_model";
import type { GeneralState } from "../src/widthfield/general/solve_model";
import { basisWidth } from "../src/widthfield/general/width";
import { orthoView, unionSupportCurve } from "../src/widthfield/outline";
import type { OrthoView, V3, WidthField } from "../src/widthfield/outline";
import { bandShapeCoeffs, ellipsoidSH } from "../src/widthfield/shapes";
import {
  curveTV,
  dampedStep,
  dataTerm,
  dataWidths,
  gaussNewtonStep,
  normalEquations,
  SOLVE_DEFAULTS,
  solveWidthField,
} from "../src/widthfield/solve";
import type { SampledProblem, SolveProblem } from "../src/widthfield/solve";
import { hemisphereViews, rotatedViews, sphereDirections } from "../src/widthfield/views";
import {
  generalOutlineFigure,
  generalWidthMapFigure,
  jacobianFigure,
  solveHistoryFigure,
} from "./harness/general_figures";
import { sceneSetup as setup } from "./harness/general_setup";
import { axpy, cosine, norm, rowsOf } from "./harness/view_rows";

/**
 * The non-convex rung (`docs/plans/width-field-nonconvex.md`), build step 3: the general model
 * behind the solve. The Jacobian against finite differences at material points (and the corner
 * motion), its cost, equivalence with the support model at fixed iterates, and short solves on
 * T3 and T4. WF_STUDY=nonconvex runs the solves on 32 views instead of 16. Figures and numbers
 * go to out/width-field/nonconvex/step3/.
 */

const STUDY = (process.env.WF_STUDY ?? "").includes("nonconvex");
const OUT = resolve(import.meta.dirname, "../out/width-field/nonconvex/step3");
mkdirSync(OUT, { recursive: true });
writeFileSync(`${OUT}/results.txt`, "");
const note = (s: string) => {
  console.log(s);
  appendFileSync(`${OUT}/results.txt`, `${s}\n`);
};
const LAMBDA = 4.6e-5;
const paintVar: WidthField = ([x, y, z]) => 6 + 2 * Math.sin(x / 35) * Math.cos(y / 45) + z / 40;

/**
 * The perturbed outline at an arc's material points: for each sample, the new candidate curve's
 * point on the old normal line q + τ m (a generator point on a plane across the old tangent,
 * moved until its outline point is on the line).
 */
function materialPoints(G: GeneralOutline, view: OrthoView, arc: Arc): ArcPoint[] {
  const surf = G.surfaces[arc.surface];
  return arc.pts.map((pt) => {
    const T = [-Math.sin(pt.theta), Math.cos(pt.theta)];
    const t3 = [0, 1, 2].map((i) => T[0] * view.e1[i] + T[1] * view.e2[i]) as unknown as V3;
    const x = [...pt.p];
    let tau = 0,
      prev: [number, number] | undefined,
      res: ArcPoint | undefined;
    for (let it = 0; it < 30; it++) {
      const p0 = [0, 1, 2].map((i) => pt.p[i] + tau * t3[i]) as unknown as V3;
      if (!refineGenerator(surf, G.width, view, arc.sigma, x, { n: t3, p0 }))
        throw new Error("material point");
      const o = outlinePoint(
        generatorAt(surf, G.width, view.d, arc.sigma, x as unknown as V3, false),
        view,
        x as unknown as V3,
      );
      res = { p: [...x] as unknown as V3, q: o.q, theta: o.theta };
      const e = (o.q[0] - pt.q[0]) * T[0] + (o.q[1] - pt.q[1]) * T[1];
      if (Math.abs(e) < 1e-13) break;
      const slope = prev && prev[0] !== tau ? (e - prev[1]) / (tau - prev[0]) : 1;
      prev = [tau, e];
      tau -= e / slope;
    }
    return res!;
  });
}

const rng = (seed: number) => () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647 - 0.5;
};

describe("general solve: Jacobian", () => {
  it("δκ' matches finite differences at material points, and corners move as linearized", () => {
    for (const sc of [torusScene(), twoSpheresScene(), fingersScene(), earScene()]) {
      const { meshes, A } = setup(sc);
      const c0 = A.fit(paintVar);
      const r = rng(7);
      // δw of about 0.01 px RMS: well inside the linear range (the differences scale exactly)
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
      const G0 = at(0),
        Gp = at(1),
        Gm = at(-1);
      rotatedViews(3, 13).forEach((d, k) => {
        const view = orthoView(d);
        const o = G0.view(view, { ds: 0.5, turn: 0, denseCheck: false });
        expect(o.valid, `${sc.name} view ${k}: ${o.reason}`).toBe(true);
        const geo = { surfaces: sc.surfaces, width: G0.width, view };
        let err = 0,
          scale = 0;
        o.arcs.forEach((arc, ai) => {
          const G = arcDkRows(arc, A, geo);
          const dp = arcCurvature(materialPoints(Gp, view, arc), arc.closed).dk,
            dm = arcCurvature(materialPoints(Gm, view, arc), arc.closed).dk;
          const lin = G.map((row) => [...row].reduce((x, [id, v]) => x + v * dc[id], 0));
          const fd = dp.map((v, i) => (v - dm[i]) / 2);
          lin.forEach((v, i) => {
            err = Math.max(err, Math.abs(v - fd[i]));
            scale = Math.max(scale, Math.abs(fd[i]));
          });
          if (sc.name.startsWith("T3") && k === 1 && ai === 1)
            jacobianFigure(
              `${OUT}/jacobian-T3-view1`,
              `T3 fingers, view 1, arc 2: δκ' at material points (0.5 px)`,
              arc.s,
              lin,
              fd,
            );
        });
        // corners: δq and δα against finite differences of the re-solved corners
        const op = Gp.view(view, { ds: 0.5, turn: 0, denseCheck: false }),
          om = Gm.view(view, { ds: 0.5, turn: 0, denseCheck: false });
        const ev = (row: Map<number, number>) => [...row].reduce((x, [id, v]) => x + v * dc[id], 0);
        let qErr = 0,
          aErr = 0;
        const cr = cornerRows(
          o.arcs,
          o.arcs.map((a) => arcLinear(a, A, geo)),
        );
        for (const c of cr) {
          const near = (cs: { q: [number, number]; angle: number }[]) =>
            cs.reduce((b, x) =>
              Math.hypot(x.q[0] - c.q[0], x.q[1] - c.q[1]) < Math.hypot(b.q[0] - c.q[0], b.q[1] - c.q[1])
                ? x
                : b,
            );
          const cp = near(op.corners),
            cm = near(om.corners);
          const fq = [(cp.q[0] - cm.q[0]) / 2, (cp.q[1] - cm.q[1]) / 2],
            fa = (cp.angle - cm.angle) / 2;
          qErr = Math.max(qErr, Math.hypot(ev(c.dqx) - fq[0], ev(c.dqy) - fq[1]) / Math.hypot(fq[0], fq[1]));
          aErr = Math.max(aErr, Math.abs(ev(c.dangle) - fa) / Math.max(Math.abs(fa), 1e-7));
        }
        // the whole view's TV at the default spacing, resampled, against the rows' prediction
        // (reported, not tested; the checks above pin uniform 0.5 px to compare at fixed points)
        const od = G0.view(view, { denseCheck: false });
        const vr = viewRows(od.arcs, A, geo);
        let pred = 0;
        for (let i = 0; i < vr.r.length; i++) {
          let v = 0;
          for (let a = vr.sparse!.ptr[i]; a < vr.sparse!.ptr[i + 1]; a++)
            v += vr.sparse!.val[a] * dc[vr.sparse!.ids[a]];
          pred += Math.sign(vr.r[i]) * v;
        }
        for (let a = 0; a < vr.linear!.ids.length; a++) pred += vr.linear!.val[a] * dc[vr.linear!.ids[a]];
        const fdTV = (Gp.view(view, { denseCheck: false }).tv - Gm.view(view, { denseCheck: false }).tv) / 2;
        note(
          `${sc.name} view ${k}: ${o.arcs.length} arcs, ${cr.length} corners; δκ' relative error ${(err / scale).toExponential(2)}; corner δq ${qErr.toExponential(2)}, δα ${aErr.toExponential(2)}; dTV rows ${pred.toExponential(3)} vs resampled ${fdTV.toExponential(3)} (TV ${od.tv.toExponential(3)})`,
        );
        expect(err / scale, `${sc.name} view ${k}`).toBeLessThan(5e-4);
        if (cr.length > 0) {
          expect(qErr, `${sc.name} view ${k}`).toBeLessThan(1e-3);
          expect(aErr, `${sc.name} view ${k}`).toBeLessThan(1e-3);
        }
      });
    }
  }, 3600000);

  it("costs at most 0.3 s per view on T3 (the support model's 0.09 s, 3×)", () => {
    const sc = fingersScene();
    const { meshes, A } = setup(sc);
    const G = new GeneralOutline(sc.surfaces, meshes, basisWidth(A, A.fit(paintVar)));
    let t = 0,
      rows = 0,
      nnz = 0;
    const views = rotatedViews(8, 13);
    for (const d of views) {
      const view = orthoView(d);
      const o = G.view(view, { denseCheck: false });
      const t0 = performance.now();
      const vr = viewRows(o.arcs, A, { surfaces: sc.surfaces, width: G.width, view });
      t += (performance.now() - t0) / 1000;
      rows += vr.r.length;
      nnz += vr.sparse!.ids.length;
    }
    note(
      `Jacobian cost on T3: ${(t / views.length).toFixed(3)} s per view, ${(rows / views.length).toFixed(0)} rows, ${(nnz / rows).toFixed(0)} nonzeros per row`,
    );
    expect(t / views.length).toBeLessThan(0.3);
  }, 600000);
});

describe("general solve: adaptive spacing on T4's near-cusp views", () => {
  it("TV changes < 1% when the spacing halves, and the rows' slope matches a resampled central difference to 10%", () => {
    // views 0, 1, 2, 10, 11 of 16 have near-cusps (uniform 0.25 px got their slopes wrong in
    // sign); 3, 6 and 15 are controls. At the starting width 6, along a fixed random direction.
    const sc = earScene();
    const { meshes, parts, A } = setup(sc);
    const views = hemisphereViews(16).map((d) => orthoView(d));
    const c0 = A.fit(() => 6);
    const data = dataTerm(
      generalProblem({ surfaces: sc.surfaces, meshes }, parts, () => 6, views),
      A,
      false,
    );
    const next = rng(7);
    const d = Float64Array.from({ length: A.P }, next);
    let m = 0;
    for (const x of dataWidths(data, d)) m = Math.max(m, Math.abs(x));
    const h = 0.01 / m;
    const M = generalModel({ surfaces: sc.surfaces, meshes, basis: A });
    const half = generalModel({ surfaces: sc.surfaces, meshes, basis: A, ds: 0.0625, turn: 0.0015 });
    const [f0, fp, fm] = [0, h, -h].map((t) => M.field(c0.map((x, j) => x + t * d[j])));
    let worstTV = 0,
      worstSlope = 0;
    for (const k of [0, 1, 2, 10, 11, 3, 6, 15]) {
      const s = M.warm(f0, { view: views[k] } as GeneralState)!;
      const s2 = half.warm(f0, s)!;
      const sp = M.warm(fp, s)!,
        sm = M.warm(fm, s)!;
      const n = s.out.arcs.reduce((x, a) => x + a.pts.length, 0);
      const tvRel = Math.abs(s2.tv - s.tv) / s.tv;
      const rows = rowsOf(M.linearize(s), A.P).slope(d),
        fd = (sp.tv - sm.tv) / (2 * h);
      const slopeRel = Math.abs(rows - fd) / Math.abs(fd);
      worstTV = Math.max(worstTV, tvRel);
      worstSlope = Math.max(worstSlope, slopeRel);
      note(
        `T4 view ${k} (${M.topology(s)}): TV ${s.tv.toFixed(5)}, ${n} samples, halved spacing ${(tvRel * 100).toFixed(4)}%; slope rows ${rows.toExponential(4)}, central difference ${fd.toExponential(4)} (${(slopeRel * 100).toFixed(2)}%)`,
      );
    }
    note(
      `adaptive spacing: worst TV change ${(worstTV * 100).toFixed(4)}%, worst slope ${(worstSlope * 100).toFixed(2)}%`,
    );
    expect(worstTV).toBeLessThan(0.01);
    expect(worstSlope).toBeLessThan(0.1);
  }, 1200000);
});

describe("general solve: equivalence at fixed iterates (prolate l6, h = 60)", () => {
  it("E within 0.1% of the support model at steps 0, 5, 10, 20; the general linearization holds along both steps", () => {
    const e = ellipsoidSH([2, 1, 1], 0.0096, bandShapeCoeffs(6, 1));
    const A = new AmbientBasis(e.shape, 60);
    const views = hemisphereViews(8).map((d) => orthoView(d));
    const dataDirs = sphereDirections(2000);
    const problem: SolveProblem = { shape: e.shape, paint: paintVar, views, dataDirs };
    const opts = {
      L: 0,
      basis: A,
      lambda: LAMBDA,
      derivatives: "local" as const,
      tailTol: 1e-8,
      start: A.fit(paintVar),
      ridge: 1e-8,
      damping: 1e-10,
      minN: 1024,
      tolE: 1e-6,
      tolStep: 0,
      maxIter: 20,
      activeSet: true,
      lm: true,
      keepIterates: true,
    };
    const sol = solveWidthField(problem, opts);
    note(
      `support solve: ${sol.stop} after ${sol.iterations} steps, E ${sol.history[0].E.toExponential(4)} → ${sol.E.toExponential(4)}`,
    );
    expect(sol.iterates!.length).toBeGreaterThan(20);
    // the general model on the same surface, the same basis and the same data points
    const surf = radialImplicit(e.spec);
    const meshes = [surfaceMesh(surf).mesh];
    const data = dataTerm(problem, A, false);
    const pts: V3[] = dataDirs.map((d) => {
      const r = e.shape(d);
      return [d[0] * r, d[1] * r, d[2] * r];
    });
    const general: SampledProblem = {
      paint: paintVar,
      views,
      samples: { p: pts, weight: pts.map(() => 1) },
      model: (basis) => generalModel({ surfaces: [surf], meshes, basis: basis as AmbientBasis }),
    };
    const dataE = (c: Float64Array) => {
      const w = dataWidths(data, c);
      let s = 0;
      for (let i = 0; i < data.S; i++) s += (w[i] - data.paint[i]) ** 2;
      return (LAMBDA * s) / data.S;
    };
    let worst = 0;
    for (const k of [0, 5, 10, 20]) {
      const c = sol.iterates![k];
      const f = basisField(A, c);
      let tvS = 0;
      for (const v of views)
        tvS += curveTV(
          unionSupportCurve(e.shape, f, v, 4096, SOLVE_DEFAULTS.search),
          Math.floor(0.4 * 4096),
          "local",
        ).tv;
      const G = new GeneralOutline([surf], meshes, basisWidth(A, c));
      let tvG = 0;
      for (const v of views) {
        const o = G.view(v);
        expect(o.valid, o.reason).toBe(true);
        tvG += o.tv;
      }
      const ES = tvS / views.length + dataE(c),
        EG = tvG / views.length + dataE(c);
      const rel = (EG - ES) / ES;
      worst = Math.max(worst, Math.abs(rel));
      note(
        `step ${k}: E support (N = 4096) ${ES.toExponential(5)}, general ${EG.toExponential(5)}, ${(rel * 100).toFixed(4)}%`,
      );
    }
    expect(worst).toBeLessThan(1e-3);
    // The steps from step 5. The support model's rows overstate TV changes along some directions
    // (along the general step, 5× on one view: width_field_general_compare.test.ts), so its step
    // is no reference. Instead: the TV gradients agree per view, the general model predicts the
    // true E along both steps, and its own step lowers E at least as much.
    const c5 = sol.iterates![5];
    const nS = normalEquations(problem, { ...opts, minN: 4096, maxN: 4096 }, c5);
    const nG = normalEquations(general, opts, c5);
    expect(nS.invalid + nG.invalid).toBe(0);
    const gRows = nG.states.map((st) => rowsOf(nG.model.linearize(st.s), A.P));
    // The support rows are no reference for the gradient either: at the bounded solver's step 5
    // they overstate the support TV's own slope 2.3× along one direction on view 3. So the
    // general rows are checked against central differences of both models' TVs, along the
    // support gradient, the general gradient and their difference (h = 0.01).
    const tvS = (c: Float64Array, v: number) =>
      curveTV(
        unionSupportCurve(e.shape, basisField(A, c), views[v], 4096, SOLVE_DEFAULTS.search),
        Math.floor(0.4 * 4096),
        "local",
      ).tv;
    const tvG = (c: Float64Array, v: number) => {
      const o = new GeneralOutline([surf], meshes, basisWidth(A, c)).view(views[v]);
      return o.valid ? o.tv : NaN;
    };
    const fdH = 0.01;
    let worstOwn = 0,
      worstRef = 0;
    nS.states.forEach((st, k) => {
      const a = rowsOf(nS.model.linearize(st.s), A.P).grad,
        b = gRows[k].grad;
      note(
        `view ${k}: TV gradient cosine general/support rows ${cosine(a, b).toFixed(6)}, length ratio ${(norm(b) / norm(a)).toFixed(4)}`,
      );
      const diff = b.map((x, i) => x - a[i]);
      for (const [name, d] of [
        ["support", a],
        ["general", b],
        ["difference", diff],
      ] as const) {
        const u = d.map((x) => x / norm(d));
        let rowG = 0;
        for (let i = 0; i < A.P; i++) rowG += b[i] * u[i];
        const fd = (tv: typeof tvS) => (tv(axpy(c5, fdH, u), k) - tv(axpy(c5, -fdH, u), k)) / (2 * fdH);
        const fdG = fd(tvG),
          fdS = fd(tvS);
        // errors relative to the general gradient's length on this view
        const own = Math.abs(rowG - fdG) / norm(b),
          ref = Math.abs(rowG - fdS) / norm(b);
        worstOwn = Math.max(worstOwn, own);
        worstRef = Math.max(worstRef, ref);
        note(
          `  along the ${name} gradient: general rows ${rowG.toExponential(4)}, FD general ${fdG.toExponential(4)}, FD support ${fdS.toExponential(4)}`,
        );
      }
    });
    /** The true E at c5 + tδ by the general model, and its linearized prediction. */
    const along = (d: Float64Array, t: number) => {
      const e = nG.at(axpy(c5, t, d));
      if (e.failed) return undefined;
      let gap = 0;
      gRows.forEach((x, k) => (gap += nG.model.tv(nG.states[k].s) + x.predicted(d, t) - e.tvs[k]));
      return { E: e.E!, lin: e.E! + gap / gRows.length };
    };
    const steps: [string, Float64Array][] = [
      ["support", dampedStep(nS).delta],
      ["general", dampedStep(nG).delta],
    ];
    // The long step is the largest t ≤ 1 at which both steps' outlines warm-start: an undamped
    // step can go past a topology change, which is not a failure of the linearization.
    const tLong = [1, 0.5, 0.25].find((t) => steps.every(([, d]) => along(d, t)));
    note(`long step at t = ${tLong}`);
    expect(tLong).toBeDefined();
    let worstPred = 0;
    const end: Record<string, number> = {};
    for (const [name, d] of steps)
      for (const t of [...new Set([0.25, tLong!])]) {
        const x = along(d, t)!;
        expect(x).toBeDefined();
        const rel = (x.lin - x.E) / x.E;
        worstPred = Math.max(worstPred, Math.abs(rel));
        if (t === tLong) end[name] = x.E;
        note(
          `${name} step from step 5, t = ${t}: E ${x.E.toExponential(5)} (from ${nG.E.toExponential(5)}), linearized ${x.lin.toExponential(5)} (${(rel * 100).toFixed(3)}%)`,
        );
      }
    note(
      `step 5: general rows against FD of the general TV off by ${(worstOwn * 100).toFixed(2)}%, of the support TV ${(worstRef * 100).toFixed(2)}% (of the gradient's length), worst E prediction ${(worstPred * 100).toFixed(3)}%`,
    );
    expect(worstOwn).toBeLessThan(0.05);
    expect(worstRef).toBeLessThan(0.25);
    expect(worstPred).toBeLessThan(0.02);
    expect(end.general).toBeLessThanOrEqual(end.support);
  }, 7200000);
});

describe("general solve: short solves on T3 and T4", () => {
  it("E falls at least 5% in 20 steps with at most 10% of views dropped; a cold start reproduces E", () => {
    const runs: {
      name: string;
      history: { E: number; tv: number; data: number; t: number; stepRms: number }[];
    }[] = [];
    // checked after both shapes have run, so a failure on T3 doesn't hide T4
    const results: { name: string; iterations: number; drop: number; lost: number; coldRel: number }[] = [];
    // SOLVE_SHAPES=T3 or T4 runs one shape per process, to hold less memory
    const only = process.env.SOLVE_SHAPES?.split(",");
    const scenes = [fingersScene(), earScene()].filter((x) => !only || only.includes(x.name.split(" ")[0]));
    for (const sc of scenes) {
      const { meshes, parts, samples, A } = setup(sc);
      const views = hemisphereViews(STUDY ? 32 : 16).map((d) => orthoView(d));
      const paint: WidthField = () => 6;
      const problem = generalProblem({ surfaces: sc.surfaces, meshes }, parts, paint, views);
      const opts = {
        L: 0,
        basis: A,
        lambda: LAMBDA,
        start: A.fit(paint),
        ridge: 1e-8,
        damping: 1e-10,
        tolE: 1e-6,
        tolStep: 0,
        maxIter: 20,
        activeSet: true,
        lm: true,
        keepIterates: true,
        onStep: (it: number, s: { E: number; tv: number; data: number }) =>
          note(
            `  ${sc.name} step ${it + 1}: E ${s.E.toExponential(4)}, TV ${s.tv.toExponential(4)}, data ${s.data.toExponential(3)}`,
          ),
      };
      const t0 = performance.now();
      const sol = solveWidthField(problem, opts);
      const secs = (performance.now() - t0) / 1000;
      const E0 = sol.history[0].E;
      const drop = (E0 - sol.E) / E0;
      const lost = sol.dropped.length + sol.topologyDropped.length;
      // the end state re-evaluated from a cold start on the views the solve kept
      const kept = views.filter((_, i) => !sol.dropped.includes(i) && !sol.topologyDropped.includes(i));
      const cold = gaussNewtonStep({ ...problem, views: kept }, opts, sol.coeffs);
      const coldRel = (cold.E - sol.E) / sol.E;
      // corner counts at the start and the end, per view
      const M = generalModel({ surfaces: sc.surfaces, meshes, basis: A });
      const f0 = M.field(sol.start),
        f1 = M.field(sol.coeffs);
      let changed = 0;
      const perView = kept.map((v) => {
        const a = M.start(f0, v),
          b = M.start(f1, v);
        if (a && b && a.out.corners.length !== b.out.corners.length) changed++;
        return { v, a, b };
      });
      note(
        `${sc.name}: ${sol.stop} after ${sol.iterations} steps in ${secs.toFixed(0)} s; E ${E0.toExponential(4)} → ${sol.E.toExponential(4)} (−${(drop * 100).toFixed(1)}%); TV ${sol.history[0].tv.toExponential(3)} → ${sol.tv.toExponential(3)}; dropped ${sol.dropped.length} at the start, ${sol.topologyDropped.length} for topology, of ${views.length}; ${changed} kept views changed corner count; cold-start E ${(coldRel * 100).toFixed(4)}%; rollbacks ${sol.rollbacks}`,
      );
      runs.push({ name: sc.name, history: sol.history });
      // the arcs/corners of each view dropped for topology, at every iterate
      for (const i of sol.topologyDropped) {
        const counts = (sol.iterates ?? []).map((c) => {
          const a = M.start(M.field(c), views[i]);
          return a ? `${a.out.arcs.length}/${a.out.corners.length}` : "invalid";
        });
        note(`  ${sc.name} view ${i} dropped for topology; arcs/corners per iterate: ${counts.join(" ")}`);
      }
      // figures: the width before and after, and the view whose TV fell most
      const pts: V3[] = Array.from({ length: samples.n }, (_, i) => [
        samples.p[3 * i],
        samples.p[3 * i + 1],
        samples.p[3 * i + 2],
      ]);
      generalWidthMapFigure(
        `${OUT}/${sc.name.split(" ")[0]}-width`,
        `${sc.name}: width before and after 20 steps`,
        sc.surfaces,
        pts,
        [
          { name: "start", field: basisField(A, sol.start) },
          { name: "after the solve", field: basisField(A, sol.coeffs) },
        ],
        sc.extent,
      );
      const best = perView
        .filter((x) => x.a && x.b)
        .reduce(
          (b, x) => (x.a!.tv - x.b!.tv > b.a!.tv - b.b!.tv ? x : b),
          perView.find((x) => x.a && x.b)!,
        );
      if (best) {
        const tag = sc.name.split(" ")[0];
        generalOutlineFigure(
          `${OUT}/${tag}-best-start`,
          `${sc.name}, the view whose TV fell most: start`,
          sc.surfaces,
          f0.width,
          best.v,
          best.a!.out,
          sc.extent,
        );
        generalOutlineFigure(
          `${OUT}/${tag}-best-end`,
          `${sc.name}, the same view after the solve`,
          sc.surfaces,
          f1.width,
          best.v,
          best.b!.out,
          sc.extent,
        );
      }
      results.push({ name: sc.name, iterations: sol.iterations, drop, lost: lost / views.length, coldRel });
    }
    solveHistoryFigure(
      `${OUT}/solve-history`,
      "Short solves on the general model (6 px paint, λ = 4.6e-5, h = 60)",
      runs,
    );
    for (const x of results) {
      expect.soft(x.iterations, x.name).toBeGreaterThan(0);
      expect.soft(x.drop, x.name).toBeGreaterThanOrEqual(0.05);
      expect.soft(x.lost, x.name).toBeLessThanOrEqual(0.1);
      expect.soft(Math.abs(x.coldRel), x.name).toBeLessThan(1e-3);
    }
  }, 14400000);
});
