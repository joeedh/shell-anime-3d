import type { AmbientBasis } from "../../src/widthfield/ambient";
import { basisField } from "../../src/widthfield/basis";
import type { V3 } from "../../src/widthfield/outline";
import { choleskySolve } from "../../src/widthfield/solve";
import { boundedStep } from "../../src/widthfield/solve/active_set";
import type { Row } from "../../src/widthfield/solve/active_set";
import { rng } from "../../src/widthfield/views";
import { digest, mean, SIGMA } from "./band";
import type { RunResult, SolveSettings, ViewParts } from "./band";
import type { sceneSetup } from "./general_setup";
import { linePlot, saveFigure, SERIES, svgDoc, text } from "./plot";
import { fmt, store } from "./study";

/**
 * Shared by the coupling study and its basin control (`docs/plans/width-field-coupling.md`): the
 * settings, the h = 60 fit of an h = 30 field, and the per-view gains with their verdict.
 */

export const BAND = 3;
/** A restart at h = 60 that gains less than this (relative) verifies a minimum. */
export const RESTART_TOL = 0.005;
export const MAX_ROUNDS = 4;
/** The material gain, as a mean log ratio (about 5%). */
export const BAR = 0.05;
/** Held-out views closer than this to a solve view (or its opposite) are left out (degrees). */
export const MIN_ANGLE = 10;
export const LONG: SolveSettings = { steps: 60, sigma: SIGMA, topologyLimit: Infinity };

export const angleDeg = (a: V3, b: V3) =>
  (Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * 180) / Math.PI;

export function logRun(key: string, r: RunResult) {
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
export function projection(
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

export interface Gains {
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
export function gains(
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

/** Per-view gain against view and against the angle to the nearest solve view. */
export function gainFigure(path: string, title: string, G: Gains) {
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
