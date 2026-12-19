import { earScene, fingersScene } from "../../src/widthfield/general/shapes";
import type { V3 } from "../../src/widthfield/outline";
import { hemisphereViews, rotatedViews } from "../../src/widthfield/views";
import { digest, LAMBDA, SIGMA } from "./band";
import type { RunResult, SolveSettings } from "./band";
import { store } from "./study";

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

export const cut = (d: V3[]) => (QUICK ? d.slice(0, 2) : d);
export const P16 = {
  a: hemisphereViews(16),
  b: rotatedViews(16, 61),
  c: rotatedViews(16, 67),
  d: rotatedViews(16, 71),
};
export type Arm = "P16" | "C" | "P32" | "P64" | "PL";
export type Spec = { arm: Arm; dirs: V3[]; lambda: number } | { arm: "C"; r: number };
const fixed = (arm: Arm, dirs: V3[], lambda = LAMBDA): Spec => ({ arm, dirs: cut(dirs), lambda });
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
}
export const sumKey = (run: string) => `${PK}-views-${run}-result${QUICK ? "-quick" : ""}`;

/** Settings of every leg of a fixed-view run; TOL_E is for 16 views and scales by 16/n. */
export const fixedSettings = (dirs: V3[], lambda: number): SolveSettings => ({
  steps: LEG_STEPS,
  sigma: SIGMA,
  topologyLimit: Infinity,
  tolE: TOL_E * (16 / dirs.length),
  lambda,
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
  return `${PK}-views-${run}-${name}-${tag}`;
}

/** A stored leg result, read without solving; throws if it is missing. */
export function storedLeg(run: string, name: string): RunResult {
  const spec = SPECS[run];
  const key =
    "r" in spec
      ? legKey(run, name, cDirs(spec.r, Number(name.replace("leg", ""))), cSettings)
      : legKey(run, name, spec.dirs, fixedSettings(spec.dirs, spec.lambda));
  const r = store.get<RunResult>(key);
  if (!r) throw new Error(`no stored leg ${key}`);
  return r;
}
