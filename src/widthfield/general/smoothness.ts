import type { AmbientBasis } from "../ambient";
import type { V3 } from "../outline";
import type { ImplicitShape } from "./implicit";
import type { SurfaceSamples } from "./mesh";

/**
 * Quadratic smoothness measures of a width field on the surface, as P × P matrices R with
 * D(c) = cᵀRc (`docs/plans/smoothness-penalty.md`). Each is an area integral over the samples,
 * divided by the total area, and intrinsic: it depends only on w on the surface, so the ambient
 * spline's off-surface freedom doesn't enter.
 *
 * - D0, variance: ∫ (w − w̄)² dA, w̄ the area mean. A control for plain shrinkage.
 * - D1, Dirichlet: ∫ |Π∇w|² dA, Π = I − nnᵀ.
 * - D2, surface Hessian: ∫ ‖Hess_S w‖²_F dA, with
 *
 *     Hess_S w = Π (∇²w) Π − (n·∇w) S,   S = Π ∇²F Π / |∇F|,
 *
 *   S the shape operator from the implicit function's jet (n = ∇F/|∇F|, outward). On a sphere
 *   of radius r, Hess_S x = −(x/r²) Π, so D2(x) = 2/(3r²); the −(n·∇w) S term cancels the
 *   normal derivative's part of ∇²w for any w that vanishes on the surface.
 */
export type SmoothnessKind = "D0" | "D1" | "D2";

/**
 * The matrix R of a smoothness measure on basis A, from per-surface samples (`parts[i]` on
 * `surfaces[i]`). Dense, P × P, symmetric positive semidefinite.
 */
export function smoothnessPenalty(
  A: AmbientBasis,
  parts: SurfaceSamples[],
  surfaces: ImplicitShape[],
  kind: SmoothnessKind,
): Float64Array {
  const P = A.P;
  const R = new Float64Array(P * P);
  const mean = kind === "D0" ? new Float64Array(P) : undefined;
  const rows = sampleRows(A, kind);
  eachSample(parts, surfaces, (surf, p, a) => {
    const { ids, v, m } = rows(surf, p);
    if (mean) for (let j = 0; j < 125; j++) mean[ids[j]] += a * v[j];
    for (let j = 0; j < 125; j++) {
      const row = ids[j] * P,
        oj = j * m;
      for (let k = 0; k < 125; k++) {
        const ok = k * m;
        let x = 0;
        for (let r = 0; r < m; r++) x += v[oj + r] * v[ok + r];
        R[row + ids[k]] += a * x;
      }
    }
  });
  if (mean) for (let i = 0; i < P; i++) for (let j = 0; j < P; j++) R[i * P + j] -= mean[i] * mean[j];
  return R;
}

/**
 * D1's or D2's integrand times the sample's area share, per sample (in `parts` order), for the
 * field c: where the measure sits. The values sum to cᵀRc.
 */
export function smoothnessDensity(
  A: AmbientBasis,
  parts: SurfaceSamples[],
  surfaces: ImplicitShape[],
  kind: "D1" | "D2",
  c: ArrayLike<number>,
): Float64Array {
  const out: number[] = [];
  const rows = sampleRows(A, kind);
  eachSample(parts, surfaces, (surf, p, a) => {
    const { ids, v, m } = rows(surf, p);
    let e = 0;
    for (let r = 0; r < m; r++) {
      let x = 0;
      for (let j = 0; j < 125; j++) x += c[ids[j]] * v[j * m + r];
      e += x * x;
    }
    out.push(a * e);
  });
  return Float64Array.from(out);
}

/** Calls f for every sample with its surface, point and share of the total area. */
function eachSample(
  parts: SurfaceSamples[],
  surfaces: ImplicitShape[],
  f: (surf: ImplicitShape, p: V3, a: number) => void,
) {
  let area = 0;
  for (const sm of parts) for (let i = 0; i < sm.n; i++) area += sm.w[i];
  parts.forEach((sm, si) => {
    for (let s = 0; s < sm.n; s++)
      f(surfaces[si], [sm.p[3 * s], sm.p[3 * s + 1], sm.p[3 * s + 2]], sm.w[s] / area);
  });
}

/**
 * Per sample, the 125 basis functions' rows of the measure: m = 1 value (D0), 3 tangential
 * gradient entries (D1) or 9 surface-Hessian entries (D2) each, so the integrand of w = Σ c_j B_j
 * is |Σ c_j v_j|². The returned buffers are reused by the next call.
 */
function sampleRows(A: AmbientBasis, kind: SmoothnessKind) {
  const m = kind === "D0" ? 1 : kind === "D1" ? 3 : 9;
  const v = new Float64Array(125 * m);
  const ids = new Int32Array(125);
  const Pi = new Float64Array(9),
    S = new Float64Array(9),
    T = new Float64Array(9);
  return (surf: ImplicitShape, p: V3) => {
    const n = frame(surf, p, Pi, S, kind === "D2");
    const { ids: id, w, g, H } = A.weightsD2(p);
    ids.set(id);
    for (let j = 0; j < 125; j++) {
      const o = j * m;
      if (kind === "D0") {
        v[o] = w[j];
        continue;
      }
      const gx = g[3 * j],
        gy = g[3 * j + 1],
        gz = g[3 * j + 2];
      if (kind === "D1") {
        for (let r = 0; r < 3; r++) v[o + r] = Pi[3 * r] * gx + Pi[3 * r + 1] * gy + Pi[3 * r + 2] * gz;
        continue;
      }
      // Π H Π − (n·g) S, H from the 6 packed entries (xx, xy, xz, yy, yz, zz)
      const h = H.subarray(6 * j, 6 * j + 6);
      const Hm = [h[0], h[1], h[2], h[1], h[3], h[4], h[2], h[4], h[5]];
      for (let r = 0; r < 3; r++)
        for (let c = 0; c < 3; c++) {
          let x = 0;
          for (let k = 0; k < 3; k++) x += Hm[3 * r + k] * Pi[3 * k + c];
          T[3 * r + c] = x;
        }
      const ng = n[0] * gx + n[1] * gy + n[2] * gz;
      for (let r = 0; r < 3; r++)
        for (let c = 0; c < 3; c++) {
          let x = 0;
          for (let k = 0; k < 3; k++) x += Pi[3 * r + k] * T[3 * k + c];
          v[o + 3 * r + c] = x - ng * S[3 * r + c];
        }
    }
    return { ids, v, m };
  };
}

/** Π = I − nnᵀ at p into Pi, and (with `shape`) the shape operator Π ∇²F Π / |∇F| into S. Returns n. */
function frame(surf: ImplicitShape, p: V3, Pi: Float64Array, S: Float64Array, shape: boolean): V3 {
  const j = surf.jet(p);
  const gl = Math.hypot(j[1], j[2], j[3]);
  const n: V3 = [j[1] / gl, j[2] / gl, j[3] / gl];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) Pi[3 * r + c] = (r === c ? 1 : 0) - n[r] * n[c];
  if (shape) {
    const Fh = [j[4], j[5], j[6], j[5], j[7], j[8], j[6], j[8], j[9]];
    const T = new Float64Array(9);
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 3; c++) {
        let x = 0;
        for (let k = 0; k < 3; k++) x += Fh[3 * r + k] * Pi[3 * k + c];
        T[3 * r + c] = x;
      }
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 3; c++) {
        let x = 0;
        for (let k = 0; k < 3; k++) x += Pi[3 * r + k] * T[3 * k + c];
        S[3 * r + c] = x / gl;
      }
  }
  return n;
}

/** cᵀRc. */
export function quadForm(R: Float64Array, c: ArrayLike<number>) {
  const P = c.length;
  let e = 0;
  for (let i = 0; i < P; i++) {
    let x = 0;
    for (let j = 0; j < P; j++) x += R[i * P + j] * c[j];
    e += c[i] * x;
  }
  return e;
}
