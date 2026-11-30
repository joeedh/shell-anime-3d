import type { V3, WidthField } from "./outline";
import { shCount, shEval } from "./sh";

/**
 * A linear basis for the width field, w(p) = Σ_j c_j B_j(p). The solve needs only the sparse
 * values of the basis at a surface point: spherical harmonics are dense (every j), a vertex
 * basis touches the 12 or so control vertices around the point.
 */
export interface Basis {
  readonly P: number;
  weights(p: V3): { ids: ArrayLike<number>; w: ArrayLike<number> };
}

/** A basis whose functions have gradients and Hessians (the ambient spline's, for instance). */
export interface BasisD2 extends Basis {
  /** As `weights`, plus 3 gradient entries and 6 Hessian entries (xx, xy, xz, yy, yz, zz) per id. */
  weightsD2(p: V3): {
    ids: ArrayLike<number>;
    w: ArrayLike<number>;
    g: ArrayLike<number>;
    H: ArrayLike<number>;
  };
}

export function basisField(basis: Basis, c: ArrayLike<number>): WidthField {
  return (p) => {
    const { ids, w } = basis.weights(p);
    let s = 0;
    for (let i = 0; i < ids.length; i++) s += c[ids[i]] * w[i];
    return s;
  };
}

/**
 * Real spherical harmonics up to degree L, through the point's direction. The returned weights
 * are a scratch buffer reused by the next call (as the vertex basis's are): consume or copy.
 */
export function shBasis(L: number): Basis {
  const P = shCount(L);
  const ids = Int32Array.from({ length: P }, (_, i) => i);
  const buf = new Float64Array(P);
  return {
    P,
    weights: (p) => ({ ids, w: shEval(L, p, buf) }),
  };
}
