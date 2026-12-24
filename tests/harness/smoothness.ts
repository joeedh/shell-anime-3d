import type { AmbientBasis } from "../../src/widthfield/ambient";
import type { ImplicitShape } from "../../src/widthfield/general/implicit";
import type { SurfaceSamples } from "../../src/widthfield/general/mesh";
import { smoothnessPenalty } from "../../src/widthfield/general/smoothness";
import type { SmoothnessKind } from "../../src/widthfield/general/smoothness";
import { digest } from "./band";
import { store } from "./study";

/**
 * The smoothness penalty of `docs/plans/smoothness-penalty.md` as a solve setting: R cached in
 * the study's store, and the weight in units of S0's solve-view TV gain.
 */

/**
 * ΔTV_S0 / D(c_S0) per penalty, from step 0 (`WF_STUDY=smoothness-0`, "weight base" lines):
 * at μ = 1 the penalty on S0's field equals S0's fall in solve-view TV from the paint.
 * CLAUDENOTE: fill in from step 0's log before any R run; undefined throws.
 */
export const PEN_BASE: Partial<Record<"D1" | "D2", number>> = {};

/** The penalty as `SolveSettings.penalty`: the matrix, its weight and R's digest (for the leg key). */
export interface PenaltySetting {
  R: Float64Array;
  weight: number;
  digest: string;
}

/** R of a penalty on this scene, built once and kept in the store under the samples' digest and h. */
export function cachedR(
  A: AmbientBasis,
  parts: SurfaceSamples[],
  surfaces: ImplicitShape[],
  samples: SurfaceSamples,
  kind: SmoothnessKind,
) {
  const key = `smooth-R-${kind}-${digest(samples.p)}-${digest(samples.w)}-h${A.h}`;
  let r = store.get<number[]>(key);
  if (!r) {
    const t0 = performance.now();
    r = Array.from(smoothnessPenalty(A, parts, surfaces, kind));
    store.put(key, r);
    store.log(`${kind}: R built in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  }
  const R = Float64Array.from(r);
  store.log(`${kind}: R digest ${digest(R)}`);
  return R;
}

/** The setting for μ on a penalty kind; undefined at μ = 0, so a μ = 0 run is an unpenalised solve. */
export function penaltySetting(kind: "D1" | "D2", mu: number, R: Float64Array): PenaltySetting | undefined {
  if (mu === 0) return undefined;
  const base = PEN_BASE[kind];
  if (base === undefined) throw new Error(`PEN_BASE.${kind} is not set; run step 0 first`);
  return { R, weight: mu * base, digest: digest(R) };
}
