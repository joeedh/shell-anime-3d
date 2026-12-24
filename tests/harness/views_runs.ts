import { earScene, fingersScene } from "../../src/widthfield/general/shapes";
import type { V3 } from "../../src/widthfield/outline";
import { hemisphereViews, rng, rotatedViews } from "../../src/widthfield/views";
import { digest, LAMBDA, SIGMA } from "./band";
import type { RunResult, SolveSettings } from "./band";
import { readStore, store } from "./study";

/**
 * The runs of the solve-view study's stage B (`docs/plans/width-field-views.md`): their view
 * sets, settings and store keys. Shared by the stage B test, which solves them, and stage C,
 * which reads their stored results; changing anything here changes the keys.
 */

export const QUICK = process.env.VIEWS_QUICK === "1";
export const PAINT = 8;
const SCENES = { T4: earScene, T3: () => fingersScene() };
/** The study's scene, from VIEWS_SCENE: T4 when unset (stages B and C), or T3 (stage D). */
export const SCENE = (process.env.VIEWS_SCENE ?? "T4") as keyof typeof SCENES;
if (!Object.hasOwn(SCENES, SCENE)) throw new Error(`VIEWS_SCENE must be T4 or T3, not ${SCENE}`);
export const scene = () => SCENES[SCENE]();
/** Every store key's prefix; built from the tag, so T4's keys are what they were before stage D. */
export const PK = `${SCENE}-p${PAINT}`;
/** The stop on a small relative fall in E, at 16 views. */
export const TOL_E = 1e-3;
/** A restart that lowers solve-view E by less than this (at 16 views) ends a fixed-view run. */
export const GATE = 0.005;
export const MAX_RESTARTS = 2;
export const LEG_STEPS = QUICK ? 1 : 20;
export const C_LEGS = 8;
export const C_STEPS = QUICK ? 1 : 3;
export const LAMBDA_X = 300;

/** The second test set: confirms helping arms, never used to choose. */
export const T2 = rotatedViews(128, 47);

/** The penalty step 0 picked. CLAUDENOTE: set from step 0's "gate: run" line. */
const PEN_KIND: "D1" | "D2" = "D2";

export const cut = (d: V3[]) => (QUICK ? d.slice(0, 2) : d);
/** The mean of the views study's four T3 P16 chosen fields; the store is AR_MEMBERS, as in the analysis. */
const AVG16: AvgStart = {
  means: ["P16a", "P16b", "P16c", "P16d"],
  src: process.env.AR_MEMBERS ?? "out/width-field/views-t3",
};

export const P16 = {
  a: hemisphereViews(16),
  b: rotatedViews(16, 61),
  c: rotatedViews(16, 67),
  d: rotatedViews(16, 71),
};
export type Arm = "P16" | "C" | "P32" | "P64" | "PL" | "S" | "A" | "R";
/** A start other than the paint: each coefficient times 1 + scale·u, u uniform in [−1, 1]. */
export type Perturb = { seed: number; scale: number };
/** A start averaged from other runs' chosen fields, read from the store at `src`. */
export type AvgStart = { means: string[]; src: string };
/** A smoothness penalty at μ times `PEN_BASE[kind]` (`harness/smoothness.ts`). */
export type PenaltyOpt = { kind: "D1" | "D2"; mu: number };
/** How a fixed-view run starts, how many restarts it gets beyond MAX_RESTARTS, and its penalty. */
export type StartOpts = { perturb?: Perturb; start?: AvgStart; extraRestarts?: number; penalty?: PenaltyOpt };
export type Spec = ({ arm: Arm; dirs: V3[]; lambda: number } & StartOpts) | { arm: "C"; r: number };
const fixed = (arm: Arm, dirs: V3[], lambda = LAMBDA, opts: StartOpts = {}): Spec => ({
  arm,
  dirs: cut(dirs),
  lambda,
  ...opts,
});

/** A view set rotated by `deg` about a seeded random axis (Rodrigues). */
export function rotateSet(dirs: V3[], deg: number, seed: number): V3[] {
  const r = rng(seed);
  const z = 2 * r() - 1,
    phi = 2 * Math.PI * r(),
    q = Math.sqrt(1 - z * z);
  const k: V3 = [q * Math.cos(phi), q * Math.sin(phi), z];
  const t = (deg * Math.PI) / 180,
    c = Math.cos(t),
    s = Math.sin(t);
  return dirs.map((v) => {
    const kv = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
    const x: V3 = [k[1] * v[2] - k[2] * v[1], k[2] * v[0] - k[0] * v[2], k[0] * v[1] - k[1] * v[0]];
    return [0, 1, 2].map((i) => v[i] * c + x[i] * s + k[i] * kv * (1 - c)) as unknown as V3;
  });
}

/** The start of a fixed-view run: the paint, or the paint perturbed (`Perturb`). */
export function perturbed(paint: Float64Array, p?: Perturb): Float64Array {
  if (!p) return paint;
  const r = rng(p.seed);
  return paint.map((x) => x * (1 + p.scale * (2 * r() - 1)));
}
export const SPECS: Record<string, Spec> = {
  P16a: fixed("P16", P16.a),
  P16b: fixed("P16", P16.b),
  P16c: fixed("P16", P16.c),
  P16d: fixed("P16", P16.d),
  C1: { arm: "C", r: 1 },
  C2: { arm: "C", r: 2 },
  P32a: fixed("P32", [...P16.a, ...P16.b]),
  P32b: fixed("P32", [...P16.c, ...P16.d]),
  P64a: fixed("P64", [...P16.a, ...P16.b, ...P16.c, ...P16.d]),
  P64b: fixed("P64", rotatedViews(64, 37)),
  P64c: fixed("P64", rotatedViews(64, 43)),
  P64d: fixed("P64", rotatedViews(64, 73)),
  PLa: fixed("PL", P16.a, LAMBDA * LAMBDA_X),
  PLb: fixed("PL", P16.b, LAMBDA * LAMBDA_X),
  // the same set with small changes (`docs/plans/view-sets.md`, stage 2): own arm, own WF_OUT
  S0: fixed("S", P16.a),
  S1: fixed("S", rotateSet(P16.a, 2, 211)),
  S2: fixed("S", P16.a, LAMBDA, { perturb: { seed: 223, scale: 1e-3 } }),
  S3: fixed("S", rotateSet(P16.a, 5, 211)),
  // solves from the mean of T3's P16 fields (`docs/plans/averaged-restart.md`): own arm, own WF_OUT
  A16: fixed("A", P16.a, LAMBDA, { start: AVG16, extraRestarts: 1 }),
  A64: fixed("A", [...P16.a, ...P16.b, ...P16.c, ...P16.d], LAMBDA, { start: AVG16, extraRestarts: 1 }),
  // P16a's set from the paint with a smoothness penalty (`docs/plans/smoothness-penalty.md`); R0 is the μ = 0 check
  R0: fixed("R", P16.a, LAMBDA, { penalty: { kind: PEN_KIND, mu: 0 } }),
  R01: fixed("R", P16.a, LAMBDA, { penalty: { kind: PEN_KIND, mu: 0.1 } }),
  R1: fixed("R", P16.a, LAMBDA, { penalty: { kind: PEN_KIND, mu: 1 } }),
  R10: fixed("R", P16.a, LAMBDA, { penalty: { kind: PEN_KIND, mu: 10 } }),
};
/** The views of leg k of changing-view run r. */
export const cDirs = (r: number, k: number) => cut(rotatedViews(16, 100 + 8 * (r - 1) + k));

/** What a run leaves in the store, so later invocations can analyse it without its solves. */
export interface RunSummary {
  chosen: string;
  c: number[];
  last: number[];
  /** The chosen field's mean E on its own solve views (fixed-view runs only). */
  solveE?: number;
  /** For a run with an averaged start: the pick with the start as a candidate too. */
  withStart?: { chosen: string; c: number[] };
}

/**
 * The mean of other runs' chosen fields (`AvgStart`), read from their store. Throws on a missing
 * run, and unless the scene is T3 and quick mode is off (the keys would not match).
 */
export function averagedStart(st: AvgStart): { c: Float64Array; note: string } {
  if (SCENE !== "T3" || QUICK)
    throw new Error("an averaged start needs VIEWS_SCENE=T3 and VIEWS_QUICK unset");
  const src = readStore(st.src);
  const sums = st.means.map((n) => {
    const s = src.get<RunSummary>(sumKey(n));
    if (!s) throw new Error(`averaged start: no summary of ${n} in ${st.src}`);
    return { n, s };
  });
  const c = new Float64Array(sums[0].s.c.length);
  for (const { s } of sums) for (let i = 0; i < c.length; i++) c[i] += s.c[i] / sums.length;
  return {
    c,
    note: `mean of ${sums.map(({ n, s }) => `${n} ${s.chosen}`).join(", ")} from ${st.src}, digest ${digest(c)}`,
  };
}
export const sumKey = (run: string) => `${PK}-views-${run}-result${QUICK ? "-quick" : ""}`;

/** Settings of every leg of a fixed-view run; TOL_E is for 16 views and scales by 16/n. */
export const fixedSettings = (
  dirs: V3[],
  lambda: number,
  penalty?: SolveSettings["penalty"],
): SolveSettings => ({
  steps: LEG_STEPS,
  sigma: SIGMA,
  topologyLimit: Infinity,
  tolE: TOL_E * (16 / dirs.length),
  lambda,
  ...(penalty ? { penalty } : {}),
});
export const cSettings: SolveSettings = {
  steps: C_STEPS,
  sigma: SIGMA,
  topologyLimit: Infinity,
  tolE: TOL_E,
  lambda: LAMBDA,
  checkEvery: 1,
};

/** A leg's store key: the run, the leg and a digest of its views and settings. */
export function legKey(run: string, name: string, dirs: V3[], set: SolveSettings) {
  const tag = digest([
    ...dirs.flatMap((d) => [...d]),
    set.tolE ?? 0,
    set.lambda ?? 0,
    set.steps,
    set.checkEvery ?? 0,
  ]);
  // a penalty's weight and R are appended only when set, so every earlier key is unchanged
  const pen = set.penalty ? `-pen${digest([set.penalty.weight])}-${set.penalty.digest}` : "";
  return `${PK}-views-${run}-${name}-${tag}${pen}`;
}

/** A stored leg result, read without solving; throws if it is missing. */
export function storedLeg(run: string, name: string, penalty?: SolveSettings["penalty"]): RunResult {
  const spec = SPECS[run];
  if (!("r" in spec) && spec.penalty && spec.penalty.mu !== 0 && !penalty)
    throw new Error(`storedLeg: ${run} has a penalty; pass its setting (penaltySetting)`);
  const key =
    "r" in spec
      ? legKey(run, name, cDirs(spec.r, Number(name.replace("leg", ""))), cSettings)
      : legKey(run, name, spec.dirs, fixedSettings(spec.dirs, spec.lambda, penalty));
  const r = store.get<RunResult>(key);
  if (!r) throw new Error(`no stored leg ${key}`);
  return r;
}
