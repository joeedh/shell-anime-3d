import type { AmbientBasis } from "../../src/widthfield/ambient";
import { basisField } from "../../src/widthfield/basis";
import type { Scene } from "../../src/widthfield/general/shapes";
import { generalModel, generalProblem } from "../../src/widthfield/general/solve_model";
import type { OrthoView, V3 } from "../../src/widthfield/outline";
import { solveWidthField } from "../../src/widthfield/solve";
import type { SolveCheckpoint, SolveStep } from "../../src/widthfield/solve";
import { fmt, store } from "./study";

/**
 * The band study's solve and its per-view parts (`tests/width_field_band_study.test.ts`),
 * shared with the coupling study: a band solve saved and resumable under a store key, the
 * blurred TV's parts per view, and the share of samples at each bound.
 */

export const LAMBDA = 4.6e-5;
export const SIGMA = 0.5;
/** A sample counts as at a bound within this distance (px); the active set holds 1e-7 inside. */
export const AT_BOUND = 1e-4;

export interface ViewParts {
  tv: number;
  smooth: number;
  corner: number;
  corners: number;
  /** Corner pairs closer than 2σ along a loop. */
  close: number;
  /** Closed loops of the outline (absent in results saved before it was added). */
  loops?: number;
}

export interface RunResult {
  history: SolveStep[];
  stop: string;
  iterations: number;
  dropped: number[];
  topologyDropped: number[];
  minutes: number;
  coeffs: number[];
  /** Topology changes summed over the views (absent in runs from before it was saved). */
  topologyChanges?: number;
  /** Rollbacks after a failed grid check (absent in runs from before it was saved). */
  rollbacks?: number;
  /** E at the returned coefficients; `history.at(-1)` is a discarded iterate after a late rollback. */
  E?: number;
}

/** A solve's settings beyond the band: steps, σ and the topology limit (`SolveOptions`). */
export interface SolveSettings {
  steps: number;
  sigma: number;
  topologyLimit?: number;
  /** The stop on a small relative fall in E (default 1e-6). */
  tolE?: number;
  /** The data term's weight (default `LAMBDA`). */
  lambda?: number;
  /** Steps between grid checks (default `SOLVE_DEFAULTS.checkEvery`). */
  checkEvery?: number;
  /** A smoothness penalty weight·cᵀRc (`harness/smoothness.ts`); part of the leg key when set. */
  penalty?: { R: Float64Array; weight: number; digest: string };
}
export const SWEEP: SolveSettings = { steps: 20, sigma: SIGMA };

/** Blurred TV (σ = 0: the unblurred TV) and its parts per view (null where invalid). */
export function viewParts(
  M: ReturnType<typeof generalModel>,
  c: Float64Array,
  views: OrthoView[],
  sigma = SIGMA,
) {
  const f = M.field(c);
  return views.map((v): ViewParts | null => {
    const o = f.view(v, { denseCheck: true, sigma, blurParts: true });
    if (!o.valid) return null;
    if (!o.blur) return { tv: o.tv, smooth: NaN, corner: NaN, corners: o.corners.length, close: 0 };
    let close = 0;
    for (const lp of o.blur.loops) {
      const at: number[] = [];
      lp.corner.forEach((k, j) => k && at.push(lp.p[j]));
      if (at.length < 2) continue;
      for (let i = 0; i < at.length; i++) {
        const d = i + 1 < at.length ? at[i + 1] - at[i] : at[0] + lp.L - at[i];
        if (d < 2 * sigma) close++;
      }
    }
    return {
      tv: o.blur.tv,
      smooth: o.blur.tvSmooth,
      corner: o.blur.tvCorner,
      corners: o.corners.length,
      close,
      loops: o.blur.loops.length,
    };
  });
}

/** A short digest of coefficients (FNV-1a over their float64 bytes), to tie a cached result to its input. */
export function digest(c: ArrayLike<number>) {
  const b = new Uint8Array(Float64Array.from(c).buffer);
  let h = 0x811c9dc5;
  for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i], 0x01000193) >>> 0;
  return `${h.toString(16).padStart(8, "0")}-${c.length}`;
}

export const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / Math.max(1, x.length);

/** One band's solve, saved when done and resumable from its last grid check. */
export function bandSolve(
  key: string,
  sc: Scene,
  meshes: Parameters<typeof generalModel>[0]["meshes"],
  parts: Parameters<typeof generalProblem>[1],
  A: AmbientBasis,
  paint: number,
  band: number,
  views: OrthoView[],
  start: Float64Array,
  set: SolveSettings = SWEEP,
): RunResult {
  // A result or checkpoint is reused only if it was started from the same coefficients
  const from = digest(start),
    was = store.get<string>(`${key}.from`);
  const stale = was !== undefined && was !== from;
  if (stale) {
    store.log(`${key}: stored run started from ${was}, this start is ${from}; solving afresh`);
    // set aside before the new digest is written, or an interrupted run would find them again
    store.retire(key);
    store.retire(`${key}.check`);
  }
  if (was === undefined && store.get(key) !== undefined)
    store.log(`${key}: reusing a stored run whose start was not recorded`);
  const done = store.get<RunResult>(key);
  if (done) return done;
  store.put(`${key}.from`, from);
  const problem = generalProblem(
    { surfaces: sc.surfaces, meshes, sigma: set.sigma },
    parts,
    () => paint,
    views,
  );
  const resume = store.get<SolveCheckpoint>(`${key}.check`);
  if (resume) store.log(`${key}: resuming at iteration ${resume.it} (${resume.accepted} steps accepted)`);
  let accepted = resume?.accepted ?? 0;
  const t0 = performance.now();
  const sol = solveWidthField(problem, {
    L: 0,
    basis: A,
    lambda: set.lambda ?? LAMBDA,
    start,
    ridge: 1e-8,
    damping: 1e-10,
    tolE: set.tolE ?? 1e-6,
    // spread only when set: an undefined value would override the solver's default
    ...(set.checkEvery !== undefined ? { checkEvery: set.checkEvery } : {}),
    tolStep: 0,
    maxIter: set.steps,
    topologyLimit: set.topologyLimit,
    ...(set.penalty ? { penalty: { R: set.penalty.R, weight: set.penalty.weight } } : {}),
    activeSet: true,
    lm: true,
    band: band === Infinity ? undefined : band,
    onStep: (_, s, c) => {
      accepted++;
      const q = s.bounded;
      store.log(
        `${key} step ${accepted}: E ${fmt(s.E)}, TV ${fmt(s.tv)}, data ${s.data.toFixed(4)}, t ${s.t}` +
          (q
            ? `; QP ${q.status} ${q.iterations} adds in ${q.scans} scans, ${q.atLo} at lo, ${q.atHi} at hi, ${q.seconds.toFixed(2)} s` +
              (q.kkt
                ? `, KKT ${q.kkt.residual.toExponential(1)}, least u ${q.kkt.minU.toExponential(1)}, ` +
                  `violation ${q.kkt.viol.toExponential(1)}`
                : "") +
              (q.fallback ? ", fell back to batch 1" : "")
            : ""),
      );
      // the field after every step, for the held-out noise (validation 8)
      store.put(`${key}.c${accepted}`, Array.from(c));
    },
    // every LM trial, so a flat run shows whether steps were refused for E, bounds or lost views
    onTrial: (t) => {
      store.log(
        `${key} trial ${t.it}.${t.trial}: μ ${t.mu.toExponential(1)} ${t.outcome}` +
          (t.lost ? ` (${t.lostViews.map((l) => `view ${l.view}: ${l.reason ?? "?"}`).join("; ")})` : "") +
          (t.E !== undefined ? `, E ${t.from.toPrecision(9)} → ${t.E.toPrecision(9)}` : "") +
          `, predicted drop ${t.predicted.toExponential(2)}` +
          (t.gain !== undefined ? `, gain ${t.gain.toFixed(3)}` : ""),
      );
      // a lost trial's endpoints, for the validity-edge diagnostic (WF_STUDY=coupling-edge, LOST=)
      if (t.outcome === "lost" && t.c)
        store.put(`${key}.lost${t.it}.${t.trial}`, {
          start: Array.from(t.start),
          c: Array.from(t.c),
          views: t.lostViews.map((l) => l.view),
        });
    },
    checkpoint: {
      resume,
      save: (s) => store.put(`${key}.check`, s),
    },
  });
  const r: RunResult = {
    history: sol.history,
    stop: sol.stop,
    iterations: sol.iterations,
    dropped: sol.dropped,
    topologyDropped: sol.topologyDropped,
    minutes: (performance.now() - t0) / 60000,
    coeffs: Array.from(sol.coeffs),
    topologyChanges: sol.topologyChanges.reduce((a, [, n]) => a + n, 0),
    rollbacks: sol.rollbacks,
    E: sol.E,
  };
  store.put(key, r);
  return r;
}

/** Views valid in every list. */
export const common = (lists: (ViewParts | null)[][]) =>
  lists[0].map((_, i) => i).filter((i) => lists.every((l) => l[i] !== null));

export function boundShares(A: AmbientBasis, c: number[], pts: V3[], paint: number, band: number) {
  const w = basisField(A, Float64Array.from(c));
  const lo = band === Infinity ? 1 : Math.max(1, paint - band),
    hi = paint + band;
  let atLo = 0,
    atHi = 0,
    viol = 0,
    far = 0;
  for (const p of pts) {
    const x = w(p);
    if (x - lo < AT_BOUND) atLo++;
    if (hi - x < AT_BOUND) atHi++;
    if (Math.abs(x - paint) > 2) far++;
    viol = Math.max(viol, lo - x, x - hi);
  }
  const n = pts.length;
  return { atLo: atLo / n, atHi: atHi / n, far: far / n, viol, nLo: atLo, nHi: atHi, n };
}
