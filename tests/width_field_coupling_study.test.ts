import { describe, it } from "vitest";
import { AmbientBasis } from "../src/widthfield/ambient";
import { basisField } from "../src/widthfield/basis";
import { earScene, fingersScene } from "../src/widthfield/general/shapes";
import type { Scene } from "../src/widthfield/general/shapes";
import { generalModel } from "../src/widthfield/general/solve_model";
import { orthoView } from "../src/widthfield/outline";
import type { V3 } from "../src/widthfield/outline";
import { choleskySolve } from "../src/widthfield/solve";
import type { SolveCheckpoint } from "../src/widthfield/solve";
import { boundedStep } from "../src/widthfield/solve/active_set";
import type { Row } from "../src/widthfield/solve/active_set";
import { hemisphereViews, rng, rotatedViews } from "../src/widthfield/views";
import { bandSolve, boundShares, common, digest, mean, SIGMA, viewParts } from "./harness/band";
import type { RunResult, SolveSettings, ViewParts } from "./harness/band";
import { generalOutlineFigure, generalWidthMapFigure, solveHistoryFigure } from "./harness/general_figures";
import { sceneSetup } from "./harness/general_setup";
import { linePlot, saveFigure, SERIES, svgDoc, text } from "./harness/plot";
import { fmt, OUT, readStore, runStudy, store } from "./harness/study";

/**
 * The coupling study (`docs/plans/width-field-coupling.md`, second version): at the chosen band
 * (b = 3 px), does refining the ambient spline from h = 60 to h = 30 lower held-out E by more
 * than 5%, and if so, is the gain across the gap?
 *
 * Per shape (T4, then T3) at paint 8:
 * 1. Pre-run checks on the band study's `b3-cont` end (read from WF_BAND).
 * 2. R60: restarts at h = 60 until one gains under 0.5%; its end is B60.
 * 3. B30: B60 refined to h = 30 (`AmbientBasis.refineTo`), LM at h = 30.
 * 4. Q60: B30's widths fitted at h = 60 inside the band, then LM at h = 60. H60 is the lower of
 *    B60 and Q60 in solve E.
 * 5. Scoring through the h = 30 model on held-out views (`rotatedViews(128, 7)` minus those
 *    within 10° of a solve view) and on the solve views; the residual w₃₀ − Π₆₀(w₃₀) in the gap
 *    zones; figures.
 * 6. B30b: H60 refined to h = 30, then LM at h = 30, scored against H60. This carries the
 *    verdict, since B60 can be a stall that Q60 escapes (T4: 1.352 → 1.002).
 *
 * Runs with WF_STUDY=coupling; WF_OUT (required) for the log, checkpoints and figures, WF_BAND
 * (required) for the band study's store, WF_BUDGET_MIN for a time budget. Resumes from
 * checkpoints. The runs are in sequence: each holds its data term's rows (about 1.2 GB on T4).
 */

const TOKENS = (process.env.WF_STUDY ?? "").split(/[,\s]+/);
const RUN = TOKENS.includes("coupling");
const DIR = OUT ?? "";
const BAND = 3;
const PAINTS = [8];
const LONG: SolveSettings = { steps: 60, sigma: SIGMA, topologyLimit: Infinity };
/** A restart at h = 60 that gains less than this (relative) verifies a minimum. */
const RESTART_TOL = 0.005;
const MAX_ROUNDS = 4;
/** The material gain, as a mean log ratio (about 5%). */
const BAR = 0.05;
/** Held-out views closer than this to a solve view (or its opposite) are left out (degrees). */
const MIN_ANGLE = 10;
const ZONE_D = [20, 40, 80];
/** Every ZONE_STRIDE-th sample is used for the gap zones, as queries and as targets. */
const ZONE_STRIDE = 29;

const angleDeg = (a: V3, b: V3) =>
  (Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * 180) / Math.PI;

function study() {
  const WF_BAND = process.env.WF_BAND;
  if (!WF_BAND) throw new Error("the coupling study needs WF_BAND (the band study's WF_OUT)");
  const bandStore = readStore(WF_BAND);
  const solveDirs = hemisphereViews(16);
  const views = solveDirs.map((d) => orthoView(d));
  const nearest = (d: V3) => Math.min(...solveDirs.map((s) => angleDeg(d, s)));
  const heldDirs = rotatedViews(128, 7).filter((d) => nearest(d) >= MIN_ANGLE);
  const held = heldDirs.map((d) => orthoView(d));
  store.log(`held-out views: ${heldDirs.length} of 128 at least ${MIN_ANGLE}° from every solve view`);
  for (const sc of [earScene(), fingersScene()]) {
    const tag = sc.name.split(" ")[0];
    const { meshes, parts, samples, A } = sceneSetup(sc);
    const A30 = new AmbientBasis(samples, 30);
    store.log(`${tag}: P ${A.P} at h = 60, ${A30.P} at h = 30; ${samples.n} samples`);
    const pts: V3[] = Array.from({ length: samples.n }, (_, i) => [
      samples.p[3 * i],
      samples.p[3 * i + 1],
      samples.p[3 * i + 2],
    ]);
    for (const paint of PAINTS) {
      const pk = `${tag}-p${paint}`;
      const solve = (key: string, B: AmbientBasis, c: ArrayLike<number>) =>
        bandSolve(key, sc, meshes, parts, B, paint, BAND, views, Float64Array.from(c), LONG);

      // 1. the stored h = 60 end
      const k0 = `${pk}-b${BAND}-cont`;
      const r0 = bandStore.get<RunResult>(k0);
      if (!r0) throw new Error(`${k0}: missing from WF_BAND`);
      if (r0.stop !== "converged-E") throw new Error(`${k0}: stopped on ${r0.stop}, not converged-E`);
      if (r0.coeffs.length !== A.P) throw new Error(`${k0}: ${r0.coeffs.length} coefficients, P is ${A.P}`);
      const ck = bandStore.get<SolveCheckpoint>(`${k0}.check`);
      store.log(
        `${k0}: ${r0.stop} after ${r0.iterations} steps, E ${fmt(r0.history.at(-1)!.E)}; last steps' ` +
          `stepRms ${r0.history
            .slice(-3)
            .map((h) => h.stepRms.toExponential(1))
            .join(", ")}; last check's LM μ ${ck?.lm ? ck.lm.mu.toExponential(1) : "?"} ` +
          `(at step ${ck?.accepted ?? "?"})`,
      );

      // 2. R60 rounds until a restart gains under RESTART_TOL
      let c60 = r0.coeffs,
        prevE = r0.history.at(-1)!.E;
      const rounds: { key: string; r: RunResult }[] = [];
      for (let k = 1; k <= MAX_ROUNDS; k++) {
        const key = `${pk}-R60-${k}`;
        const r = solve(key, A, c60);
        rounds.push({ key, r });
        const E0 = r.history[0].E,
          E1 = r.history.at(-1)!.E;
        const off = Math.abs(E0 - prevE) / prevE;
        store.log(
          `${key}: start E ${fmt(E0)} (stored ${fmt(prevE)}, off ${off.toExponential(1)})` +
            `${off > 1e-6 ? " — RE-EVALUATED E DIFFERS" : ""}; ${r.stop} after ${r.iterations} steps ` +
            `(${r.minutes.toFixed(1)} min), E ${fmt(E1)}, gain ${(((E0 - E1) / E0) * 100).toFixed(3)}%`,
        );
        c60 = r.coeffs;
        prevE = E1;
        if ((E0 - E1) / E0 < RESTART_TOL) break;
        if (k === MAX_ROUNDS) store.log(`${pk}: B60 NOT VERIFIED after ${MAX_ROUNDS} restarts`);
      }
      const B60 = Float64Array.from(c60),
        E60 = prevE;

      // 3. B30 from B60 refined
      const start30 = A.refineTo(A30, B60);
      const rB30 = solve(`${pk}-B30`, A30, start30);
      logRun(`${pk}-B30`, rB30);

      // 4. Q60: B30's widths fitted at h = 60 in the band, then LM at h = 60
      const fit = projection(pk, A, A30, rB30.coeffs, samples, pts, paint, B60);
      const rQ = solve(`${pk}-Q60`, A, fit.banded);
      logRun(`${pk}-Q60`, rQ);
      // H60: compared afresh on the solve views valid for both. A solve leaves out views invalid
      // at its start, so its E can be a mean over fewer views (T4's Q60 lost view 9).
      const M60 = generalModel({ surfaces: sc.surfaces, meshes, basis: A, sigma: SIGMA });
      const pick = (name: string, c: ArrayLike<number>) => {
        const key = `${pk}-pick-${name}-${digest(c)}`;
        let v = store.get<(ViewParts | null)[]>(key);
        if (!v) store.put(key, (v = viewParts(M60, Float64Array.from(c), views)));
        return v;
      };
      const pB = pick("B60", B60),
        pQ = pick("Q60", rQ.coeffs);
      const both = common([pB, pQ]);
      const EB = mean(both.map((i) => pB[i]!.tv)),
        EQ = mean(both.map((i) => pQ[i]!.tv));
      const H60 = EQ < EB ? Float64Array.from(rQ.coeffs) : B60;
      store.log(
        `${pk}: H60 is ${EQ < EB ? "Q60" : "B60"} (fresh mean TV over ${both.length} solve views valid for ` +
          `both: B60 ${EB.toPrecision(6)}, Q60 ${EQ.toPrecision(6)}; solve E: B60 ${fmt(E60)}, ` +
          `Q60 ${fmt(rQ.history.at(-1)!.E)})`,
      );

      // 5. scoring through the h = 30 model
      const M30 = generalModel({ surfaces: sc.surfaces, meshes, basis: A30, sigma: SIGMA });
      const fields = {
        B60: A.refineTo(A30, B60),
        Q60: A.refineTo(A30, rQ.coeffs),
        H60: A.refineTo(A30, H60),
        B30: Float64Array.from(rB30.coeffs),
      };
      const score = (name: keyof typeof fields, set: "held" | "solve") => {
        // H60 is stored under the field it is, so a changed pick can't reuse stale parts
        const nm = name === "H60" ? (EQ < EB ? "Q60" : "B60") : name;
        const key = `${pk}-${set}-${nm}-${digest(fields[nm])}`;
        let v = store.get<(ViewParts | null)[]>(key);
        if (!v) store.put(key, (v = viewParts(M30, fields[nm], set === "held" ? held : views)));
        return v;
      };
      const heldH = score("H60", "held"),
        heldB = score("B30", "held");
      const solveH = score("H60", "solve"),
        solveB = score("B30", "solve");
      // no verdict here: B30 started from B60, which can be a stall (step 6 has the verdict)
      const g = gains(`${pk} held-out, H60 → B30`, heldH, heldB, heldDirs.map(nearest), null);
      gains(`${pk} solve views, H60 → B30`, solveH, solveB, undefined, null);
      // the projection control on its own: how much of B30's gain an h = 60 field reaches
      gains(`${pk} held-out, B60 → Q60`, score("B60", "held"), score("Q60", "held"), undefined, null);
      gains(`${pk} held-out, B60 → B30`, score("B60", "held"), heldB, undefined, null);
      for (const [name, c, B] of [
        ["B60", B60, A],
        ["Q60", rQ.coeffs, A],
        ["B30", rB30.coeffs, A30],
      ] as const) {
        const sh = boundShares(B, Array.from(c), pts, paint, BAND);
        store.log(
          `${pk} ${name}: more than 2 px from paint ${(sh.far * 100).toFixed(1)}%, at lo ${sh.nLo}, at hi ${sh.nHi} ` +
            `(of ${sh.n}), worst violation ${sh.viol.toExponential(1)} px`,
        );
      }
      zones(pk, sc, samples, pts, A, A30, fit.free, rB30.coeffs);

      // figures
      const w30 = basisField(A30, Float64Array.from(rB30.coeffs)),
        wP = basisField(A, fit.free);
      generalWidthMapFigure(
        `${DIR}/fig/${pk}-widths`,
        `${sc.name}, paint ${paint}, b = ${BAND}: widths at h = 60 (H60) and h = 30 (B30)`,
        sc.surfaces,
        pts,
        [
          { name: "H60", field: basisField(A, H60) },
          { name: "B30", field: w30 },
        ],
        sc.extent,
      );
      generalWidthMapFigure(
        `${DIR}/fig/${pk}-residual`,
        `${sc.name}, paint ${paint}: |w₃₀ − Π₆₀(w₃₀)|, the part of B30 that h = 60 can't represent (px)`,
        sc.surfaces,
        pts,
        [{ name: "|r|", field: (p) => Math.abs(w30(p) - wP(p)) }],
        sc.extent,
      );
      solveHistoryFigure(`${DIR}/fig/${pk}-history`, `${sc.name}, paint ${paint}: E per step`, [
        ...rounds.map((x) => ({ name: x.key.slice(pk.length + 1), history: x.r.history })),
        { name: "B30", history: rB30.history },
        { name: "Q60", history: rQ.history },
      ]);
      gainFigure(`${DIR}/fig/${pk}-gains`, `${sc.name}, paint ${paint}: held-out gain, H60 → B30`, g);
      if (g.idx.length) {
        const best = g.idx[g.g.indexOf(Math.max(...g.g))],
          worst = g.idx[g.g.indexOf(Math.min(...g.g))];
        for (const [what, vi] of [
          ["largest gain", best],
          ["largest loss", worst],
        ] as const)
          for (const name of ["H60", "B30"] as const) {
            const f = M30.field(fields[name]);
            const o = f.view(held[vi], { denseCheck: true, sigma: SIGMA, blurParts: true });
            generalOutlineFigure(
              `${DIR}/fig/${pk}-held${vi}-${name}`,
              `${sc.name}, paint ${paint}, held-out view ${vi} (${what}), ${name}: blurred E ` +
                `${o.blur ? o.blur.tv.toFixed(4) : "invalid"}`,
              sc.surfaces,
              f.width,
              held[vi],
              o,
              sc.extent,
            );
          }
      }

      // 6. B30b: H60 refined to h = 30, then LM at h = 30. On T4, B60 was a stall (Q60 went 26%
      // lower), so H60 → B30 compared 20 steps of descent with 3 stalled ones; this is the verdict.
      const rB30b = solve(`${pk}-B30b`, A30, A.refineTo(A30, H60));
      logRun(`${pk}-B30b`, rB30b);
      const fB = Float64Array.from(rB30b.coeffs);
      const scoreB = (set: "held" | "solve") => {
        const key = `${pk}-${set}-B30b-${digest(fB)}`;
        let v = store.get<(ViewParts | null)[]>(key);
        if (!v) store.put(key, (v = viewParts(M30, fB, set === "held" ? held : views)));
        return v;
      };
      const convergedB = rB30b.stop === "converged-E" && rQ.stop === "converged-E";
      const gb = gains(
        `${pk} held-out, H60 → B30b`,
        heldH,
        scoreB("held"),
        heldDirs.map(nearest),
        convergedB,
      );
      gains(`${pk} solve views, H60 → B30b`, solveH, scoreB("solve"), undefined, null);
      gainFigure(`${DIR}/fig/${pk}-gains-b`, `${sc.name}, paint ${paint}: held-out gain, H60 → B30b`, gb);
      solveHistoryFigure(
        `${DIR}/fig/${pk}-history-b`,
        `${sc.name}, paint ${paint}: E per step, Q60 then B30b`,
        [
          { name: "Q60", history: rQ.history },
          { name: "B30b", history: rB30b.history },
        ],
      );
    }
  }
}

function logRun(key: string, r: RunResult) {
  const E0 = r.history[0].E,
    E1 = r.history.at(-1)!.E;
  const qs = r.history.flatMap((h) => (h.bounded ? [h.bounded] : []));
  const bad = qs.filter((q) => q.status !== "optimal").length;
  store.log(
    `${key}: ${r.stop} after ${r.iterations} steps (${r.minutes.toFixed(1)} min); E ${fmt(E0)} → ${fmt(E1)} ` +
      `(${(((E1 - E0) / E0) * 100).toFixed(2)}%); data ${r.history.at(-1)!.data.toFixed(4)}; ` +
      `${r.topologyChanges ?? "?"} topology changes; ${r.rollbacks ?? "?"} rollbacks; QP steps not optimal: ${bad} of ${qs.length}; ` +
      `views left out at the start: ${r.dropped.length ? r.dropped.join(", ") : "none"}`,
  );
}

/**
 * Π₆₀: B30's widths fitted at h = 60 by area-weighted least squares (`free`), and the same fit
 * held in the band by the bounded QP (`banded`), which starts Q60. Saved under `${pk}-fit`.
 *
 * Only the difference from `ref`, a known h = 60 field, is fitted. The ridge that keeps the normal
 * equations factorable acts on near-null coefficients (up to 3.7e5 on T4), and fitting the whole
 * field left a 5e-4 px error, +0.001 in E, even where h = 60 represents B30 exactly.
 */
function projection(
  pk: string,
  A: AmbientBasis,
  A30: AmbientBasis,
  c30: number[],
  samples: ReturnType<typeof sceneSetup>["samples"],
  pts: V3[],
  paint: number,
  ref: Float64Array,
) {
  // reused only if fitted to these B30 coefficients, against this reference
  const from = `${digest(c30)} ${digest(ref)}`;
  const done = store.get<{ free: number[]; banded: number[]; from?: string }>(`${pk}-fit`);
  if (done && done.from !== from)
    store.log(`${pk}-fit: stored fit is of ${done.from ?? "unrecorded"} B30, not ${from}; refitting`);
  else if (done) return { free: Float64Array.from(done.free), banded: Float64Array.from(done.banded) };
  const P = A.P,
    S = pts.length;
  const w30 = basisField(A30, Float64Array.from(c30));
  let W = 0;
  for (let s = 0; s < S; s++) W += samples.w[s];
  const M = new Float64Array(P * P);
  const target = Float64Array.from(pts, (p) => w30(p));
  const rows: Row[] = [];
  for (let s = 0; s < S; s++) {
    const { ids, w } = A.weights(pts[s]);
    const row = { ids: Int32Array.from(ids), w: Float64Array.from(w) };
    rows.push(row);
    const ws = samples.w[s] / W;
    for (let a = 0; a < 125; a++) {
      for (let b = 0; b < 125; b++) M[row.ids[a] * P + row.ids[b]] += ws * row.w[a] * row.w[b];
    }
  }
  let diag = 0;
  for (let a = 0; a < P; a++) diag += M[a * P + a] / P;
  for (let a = 0; a < P; a++) M[a * P + a] += 1e-13 * diag;
  const widths = (c: Float64Array) =>
    Float64Array.from(rows, (r) => r.ids.reduce((v, id, k) => v + r.w[k] * c[id], 0));
  // minus the gradient of the weighted squared residual, summed over the samples (no ridge)
  const descent = (at: Float64Array) => {
    const g = new Float64Array(P);
    for (let s = 0; s < S; s++)
      rows[s].ids.forEach((id, k) => (g[id] += (samples.w[s] / W) * rows[s].w[k] * (target[s] - at[s])));
    return g;
  };
  // the fit, then correction passes on what the ridge left behind
  const free = Float64Array.from(ref);
  for (let pass = 0; pass < 6; pass++)
    choleskySolve(M, descent(widths(free)), P).forEach((d, a) => (free[a] += d));
  const w = widths(free),
    g = descent(w);
  const lo = new Float64Array(S).fill(Math.max(1, paint - BAND)),
    hi = new Float64Array(S).fill(paint + BAND);
  const q = boundedStep(M, g, rows, w, lo, hi, P);
  const banded = Float64Array.from(free, (v, a) => v + q.delta[a]);
  let rms = 0,
    viol = 0;
  for (let s = 0; s < S; s++) {
    rms += (samples.w[s] / W) * (w[s] - target[s]) ** 2;
    const v = rows[s].ids.reduce((x, id, k) => x + rows[s].w[k] * banded[id], 0);
    viol = Math.max(viol, lo[s] - v, v - hi[s]);
  }
  store.log(
    `${pk}: Π₆₀(B30) RMS residual ${Math.sqrt(rms).toExponential(2)} px; banded fit: QP ${q.status}, ` +
      `${q.adds} adds, ${q.atLo} at lo, ${q.atHi} at hi, KKT ${q.kkt.residual.toExponential(1)}, ` +
      `least u ${q.kkt.minU.toExponential(1)}, worst violation ${viol.toExponential(1)} px`,
  );
  if (q.status !== "optimal" || viol > 1e-9) throw new Error(`${pk}: the banded fit is not feasible`);
  store.put(`${pk}-fit`, { free: Array.from(free), banded: Array.from(banded), from });
  return { free, banded };
}

interface Gains {
  /** Views used (indices into the view list) and their gains. */
  idx: number[];
  g: number[];
  angle?: number[];
  mean: number;
  se: number;
  ci: [number, number];
}

/**
 * Per-view gains g_v = log((E_H + ε)/(E_B + ε)), ε = 5% of the H60 mean, over views valid in
 * both fields whose topology matches (same loop count, corner count within 1: births add one
 * corner, contacts change loops or remove two). The decision as in the plan.
 */
function gains(
  label: string,
  H: (ViewParts | null)[],
  B: (ViewParts | null)[],
  angle: number[] | undefined,
  /** Whether both runs converged; null for a comparison that decides nothing. */
  converged: boolean | null,
): Gains {
  const valid = H.map((_, i) => i).filter((i) => H[i] && B[i]);
  const eps = 0.05 * mean(valid.map((i) => H[i]!.tv));
  const same = (i: number) =>
    (H[i]!.loops ?? 0) === (B[i]!.loops ?? 0) && Math.abs(H[i]!.corners - B[i]!.corners) <= 1;
  const idx = valid.filter(same),
    changed = valid.filter((i) => !same(i));
  const g = idx.map((i) => Math.log((H[i]!.tv + eps) / (B[i]!.tv + eps)));
  const n = g.length,
    m = mean(g);
  const sd = Math.sqrt(g.reduce((a, x) => a + (x - m) ** 2, 0) / Math.max(1, n - 1)),
    se = sd / Math.sqrt(n);
  const sorted = [...g].sort((a, b) => a - b);
  const med = n ? (sorted[(n - 1) >> 1] + sorted[n >> 1]) / 2 : NaN;
  const r = rng(13);
  const boots: number[] = [];
  for (let k = 0; k < 10000; k++) {
    let s = 0;
    for (let j = 0; j < n; j++) s += g[Math.floor(r() * n)];
    boots.push(s / n);
  }
  boots.sort((a, b) => a - b);
  const ci: [number, number] = [boots[250], boots[9749]];
  const up = Math.max(m + 2 * se, ci[1]),
    dn = Math.min(m - 2 * se, ci[0]);
  const verdict =
    converged === null
      ? "(no verdict)"
      : !converged
        ? "undecided (unconverged)"
        : up < BAR
          ? "h = 60 holds"
          : dn > BAR
            ? "h = 60 fails"
            : `undecided (about ${Math.ceil((2 * sd) / Math.abs(m - BAR)) ** 2} views would decide it at this SD)`;
  const pc = (x: number) => `${(x * 100).toFixed(2)}%`;
  const mH = mean(idx.map((i) => H[i]!.tv)),
    mB = mean(idx.map((i) => B[i]!.tv));
  store.log(
    `${label}: ${n} views compared (${valid.length} valid in both, ${changed.length} with topology changed), ` +
      `ε ${fmt(eps)}; mean gain ${pc(m)} ± ${pc(se)} (SE), SD ${pc(sd)}, median ${pc(med)}, bootstrap 95% ` +
      `[${pc(ci[0])}, ${pc(ci[1])}]; mean E ${fmt(mH)} → ${fmt(mB)} (${pc(1 - mB / mH)}); ${verdict}`,
  );
  if (changed.length)
    store.log(
      `${label}: topology changed in views ${changed
        .map(
          (i) =>
            `${i} (loops ${H[i]!.loops}→${B[i]!.loops}, corners ${H[i]!.corners}→${B[i]!.corners}, E ${H[i]!.tv.toFixed(3)}→${B[i]!.tv.toFixed(3)})`,
        )
        .join(", ")}`,
    );
  const low = valid.filter((i) => H[i]!.tv < eps || B[i]!.tv < eps);
  if (low.length) store.log(`${label}: views with E below ε: ${low.join(", ")}`);
  if (angle && n > 2) {
    const a = idx.map((i) => angle[i]),
      ma = mean(a);
    const cov = a.reduce((s, x, j) => s + (x - ma) * (g[j] - m), 0),
      va = a.reduce((s, x) => s + (x - ma) ** 2, 0);
    store.log(`${label}: slope of gain against angle to the nearest solve view ${pc(cov / va)} per degree`);
  }
  return { idx, g, angle: angle && idx.map((i) => angle[i]), mean: m, se, ci };
}

/**
 * The gap zones Z_D: samples within D of a sample of another blend part (the part with the
 * smallest F), and the subset facing it. Reported per D: the zone's share of the area and of
 * ∫r² dA, r = w₃₀ − Π₆₀(w₃₀). Every ZONE_STRIDE-th sample, as queries and as targets.
 */
function zones(
  pk: string,
  sc: Scene,
  samples: ReturnType<typeof sceneSetup>["samples"],
  pts: V3[],
  A: AmbientBasis,
  A30: AmbientBasis,
  free: Float64Array,
  c30: number[],
) {
  if (!sc.parts) throw new Error(`${sc.name}: no blend parts`);
  const w30 = basisField(A30, Float64Array.from(c30)),
    wP = basisField(A, free);
  const q: number[] = [];
  for (let s = 0; s < pts.length; s += ZONE_STRIDE) q.push(s);
  const label = q.map((s) => {
    let best = 0;
    sc.parts!.forEach((p, k) => {
      if (p.F(pts[s]) < sc.parts![best].F(pts[s])) best = k;
    });
    return best;
  });
  let area = 0,
    r2 = 0;
  const zA = ZONE_D.map(() => 0),
    zR = ZONE_D.map(() => 0),
    fA = ZONE_D.map(() => 0),
    fR = ZONE_D.map(() => 0);
  q.forEach((s, j) => {
    let d2 = Infinity,
      t = -1;
    for (let k = 0; k < q.length; k++) {
      if (label[k] === label[j]) continue;
      const p = pts[q[k]];
      const dd = (p[0] - pts[s][0]) ** 2 + (p[1] - pts[s][1]) ** 2 + (p[2] - pts[s][2]) ** 2;
      if (dd < d2) ((d2 = dd), (t = q[k]));
    }
    const wa = samples.w[s],
      rr = wa * (w30(pts[s]) - wP(pts[s])) ** 2;
    area += wa;
    r2 += rr;
    if (t < 0) return;
    const n = [samples.nrm[3 * s], samples.nrm[3 * s + 1], samples.nrm[3 * s + 2]];
    const facing =
      n[0] * (pts[t][0] - pts[s][0]) + n[1] * (pts[t][1] - pts[s][1]) + n[2] * (pts[t][2] - pts[s][2]) > 0;
    ZONE_D.forEach((D, k) => {
      if (d2 >= D * D) return;
      zA[k] += wa;
      zR[k] += rr;
      if (facing) ((fA[k] += wa), (fR[k] += rr));
    });
  });
  const pc = (x: number) => `${(x * 100).toFixed(1)}%`;
  store.log(
    `${pk}: ∫r² dA / area = ${fmt(r2 / area)} px² (RMS ${Math.sqrt(r2 / area).toFixed(4)} px), ${q.length} samples`,
  );
  ZONE_D.forEach((D, k) =>
    store.log(
      `${pk}: Z${D}: ${pc(zA[k] / area)} of the area, ${pc(zR[k] / r2)} of ∫r² (ratio ${(zR[k] / r2 / (zA[k] / area)).toFixed(2)}); ` +
        `facing ${pc(fA[k] / area)} of the area, ${pc(fR[k] / r2)} of ∫r²` +
        (D === 40 ? ` — ${zR[k] / r2 >= (2 * zA[k]) / area ? "across the gap" : "general refinement"}` : ""),
    ),
  );
}

/** Per-view gain against view and against the angle to the nearest solve view. */
function gainFigure(path: string, title: string, G: Gains) {
  const flat = (x0: number, x1: number, y: number, name: string, color: string, dash = false) => ({
    name,
    x: [x0, x1],
    y: [y, y],
    color,
    dash,
  });
  const ref = (x0: number, x1: number) => [
    flat(x0, x1, G.mean, "mean", SERIES[1]),
    flat(x0, x1, G.mean - 2 * G.se, "mean ± 2 SE", SERIES[1], true),
    flat(x0, x1, G.mean + 2 * G.se, "", SERIES[1], true),
    flat(x0, x1, BAR, "5% bar", SERIES[3]),
  ];
  const n = G.idx.length;
  const body = [
    text(10, 20, title, { bold: true, size: 14 }),
    linePlot(
      [{ name: "g_v", x: G.idx, y: G.g, color: SERIES[0], points: true }, ...ref(0, Math.max(1, ...G.idx))],
      {
        x: 0,
        y: 30,
        w: 640,
        h: 280,
        title: `per-view log gain (${n} views)`,
        xLabel: "held-out view",
        yLabel: "log(E60/E30)",
        legend: true,
      },
    ),
  ];
  if (G.angle)
    body.push(
      linePlot(
        [
          { name: "g_v", x: G.angle, y: G.g, color: SERIES[0], points: true },
          ...ref(MIN_ANGLE, Math.max(...G.angle)),
        ],
        {
          x: 0,
          y: 330,
          w: 640,
          h: 280,
          title: "gain against distance from the solve views",
          xLabel: "angle to the nearest solve view (°)",
          yLabel: "log(E60/E30)",
        },
      ),
    );
  saveFigure(path, svgDoc(650, 630, body));
}

/**
 * The E jump at Q60's start (WF_STUDY=coupling-jump, after the study has run): Π₆₀(B30) is
 * within 0.0005 px RMS of B30, yet its E is 1.300 against B30's 1.352. Per solve view, the blurred
 * TV, corners and loops at B60, B30 and Π₆₀(B30), each freshly evaluated, and how far apart their
 * widths are at the samples. A view whose TV differs while the widths barely do is a jump.
 */
function jump() {
  const views = hemisphereViews(16).map((d) => orthoView(d));
  for (const sc of [earScene(), fingersScene()]) {
    const tag = sc.name.split(" ")[0];
    const pk = `${tag}-p8`;
    const fit = store.get<{ free: number[]; banded: number[] }>(`${pk}-fit`);
    const rB30 = store.get<RunResult>(`${pk}-B30`);
    const rounds = [1, 2, 3, 4].map((k) => store.get<RunResult>(`${pk}-R60-${k}`)).filter((r) => r);
    if (!fit || !rB30 || !rounds.length) {
      store.log(`${pk} jump: B60, B30 or the fit is not in the store; skipped`);
      continue;
    }
    const { meshes, samples, A } = sceneSetup(sc);
    const A30 = new AmbientBasis(samples, 30);
    const M60 = generalModel({ surfaces: sc.surfaces, meshes, basis: A, sigma: SIGMA });
    const M30 = generalModel({ surfaces: sc.surfaces, meshes, basis: A30, sigma: SIGMA });
    const B60 = Float64Array.from(rounds.at(-1)!.coeffs),
      B30 = Float64Array.from(rB30.coeffs),
      Pi = Float64Array.from(fit.banded);
    // widths at the samples: RMS (area-weighted) and largest gap between each pair
    const wB60 = basisField(A, B60),
      wB30 = basisField(A30, B30),
      wPi = basisField(A, Pi);
    const gap = (f: (p: V3) => number, g: (p: V3) => number) => {
      let rms = 0,
        W = 0,
        mx = 0;
      for (let s = 0; s < samples.n; s++) {
        const p: V3 = [samples.p[3 * s], samples.p[3 * s + 1], samples.p[3 * s + 2]];
        const d = f(p) - g(p);
        rms += samples.w[s] * d * d;
        W += samples.w[s];
        mx = Math.max(mx, Math.abs(d));
      }
      return `RMS ${Math.sqrt(rms / W).toExponential(1)}, max ${mx.toExponential(1)} px`;
    };
    store.log(`${pk} jump: widths B30 − B60 ${gap(wB30, wB60)}; Π₆₀(B30) − B30 ${gap(wPi, wB30)}`);
    const parts = {
      B60: viewParts(M60, B60, views),
      B30: viewParts(M30, B30, views),
      Pi: viewParts(M60, Pi, views),
    };
    const sum = (v: (ViewParts | null)[]) => {
      const ok = v.filter((p) => p !== null);
      return `${mean(ok.map((p) => p.tv)).toPrecision(6)} (${ok.length} views)`;
    };
    store.log(
      `${pk} jump: mean TV over valid solve views (fresh): B60 ${sum(parts.B60)}, ` +
        `B30 ${sum(parts.B30)}, Π₆₀(B30) ${sum(parts.Pi)}`,
    );
    const show = (p: ViewParts | null) =>
      p ? `TV ${p.tv.toPrecision(5)} (${p.corners} corners, ${p.loops} loops, ${p.close} close)` : "invalid";
    views.forEach((_, i) => {
      const a = parts.B60[i],
        b = parts.B30[i],
        c = parts.Pi[i];
      const tvs = [a, b, c].map((p) => (p ? p.tv : NaN));
      const spread = (Math.max(...tvs) - Math.min(...tvs)) / Math.min(...tvs);
      const flag = !(spread < 0.01) ? " ← differs" : "";
      store.log(`${pk} jump view ${i}: B60 ${show(a)}; B30 ${show(b)}; Π ${show(c)}${flag}`);
    });
  }
}

const JUMP = TOKENS.includes("coupling-jump");

describe.skipIf(!JUMP)("coupling study: the E jump at Q60's start (WF_STUDY=coupling-jump)", () => {
  it("compares B60, B30 and Π₆₀(B30) per solve view", () => {
    if (!OUT) throw new Error("needs WF_OUT (the coupling study's store)");
    runStudy(jump);
  }, 7_200_000);
});

describe.skipIf(!RUN)("width field coupling study (WF_STUDY=coupling)", () => {
  it("compares h = 30 against h = 60 at b = 3 on T4 and T3", () => {
    if (!OUT) throw new Error("the coupling study needs WF_OUT (its log, checkpoints and figures)");
    runStudy(study);
  }, 172_800_000);
});
