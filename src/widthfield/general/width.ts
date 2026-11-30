import type { BasisD2 } from "../basis";
import type { V3 } from "../outline";
import type { Jet } from "./implicit";

/**
 * A width field with its gradient and Hessian in space, as a jet in the layout of
 * `implicit.ts`: [w, wx, wy, wz, wxx, wxy, wxz, wyy, wyz, wzz]. The general outline model needs
 * ∇w for the width-contour generator and ∇²w for the trimming search.
 */
export interface WidthJet {
  jet(p: V3): Jet;
}

export function constantWidth(c: number): WidthJet {
  return {
    jet: () => {
      const o = new Float64Array(10);
      o[0] = c;
      return o;
    },
  };
}

/** w = w0 + g·p. */
export function linearWidth(w0: number, g: V3): WidthJet {
  return {
    jet: (p) => {
      const o = new Float64Array(10);
      o[0] = w0 + g[0] * p[0] + g[1] * p[1] + g[2] * p[2];
      o[1] = g[0];
      o[2] = g[1];
      o[3] = g[2];
      return o;
    },
  };
}

/** w = Σ c_j B_j. */
export function basisWidth(basis: BasisD2, c: ArrayLike<number>): WidthJet {
  return {
    jet: (p) => {
      const { ids, w, g, H } = basis.weightsD2(p);
      const o = new Float64Array(10);
      for (let i = 0; i < ids.length; i++) {
        const k = c[ids[i]];
        o[0] += k * w[i];
        for (let a = 0; a < 3; a++) o[1 + a] += k * g[3 * i + a];
        for (let a = 0; a < 6; a++) o[4 + a] += k * H[6 * i + a];
      }
      return o;
    },
  };
}
