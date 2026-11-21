import type { Periodic } from "./fourier";
import { supportCurvature } from "./outline";
import type { V2 } from "./outline";

/**
 * Discrete curvature and total variation on a closed counterclockwise polyline.
 *
 * - κ at vertex j is the turning angle there over the mean of its two edge lengths.
 * - κ' on edge j is (κ_{j+1} − κ_j) / |e_j|.
 * - TV(κ) = Σ |κ_{j+1} − κ_j|, TV(κ') = Σ |κ'_{j+1} − κ'_j|.
 *
 * On a smooth curve these converge to ∫|κ'| ds and ∫|κ''| ds as the spacing shrinks. A jump in
 * κ adds a fixed amount to TV(κ) but about 2·jump/Δs to TV(κ'), so TV(κ') grows like N. A
 * corner (a turn that does not shrink with the spacing) makes κ ≈ turn/Δs, so TV(κ) grows
 * like N and TV(κ') like N². The growth rate with N is how a kink shows up.
 */
export function polylineCurvature(q: readonly V2[]) {
  const n = q.length;
  const len = new Float64Array(n);
  const kappa = new Float64Array(n);
  const turn = new Float64Array(n);
  for (let j = 0; j < n; j++) {
    const a = q[j],
      b = q[(j + 1) % n];
    len[j] = Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  for (let j = 0; j < n; j++) {
    const p = q[(j - 1 + n) % n],
      c = q[j],
      x = q[(j + 1) % n];
    const e0 = [c[0] - p[0], c[1] - p[1]],
      e1 = [x[0] - c[0], x[1] - c[1]];
    turn[j] = Math.atan2(e0[0] * e1[1] - e0[1] * e1[0], e0[0] * e1[0] + e0[1] * e1[1]);
    kappa[j] = turn[j] / (0.5 * (len[(j - 1 + n) % n] + len[j]));
  }
  const dkappa = new Float64Array(n);
  for (let j = 0; j < n; j++) dkappa[j] = (kappa[(j + 1) % n] - kappa[j]) / len[j];
  return { len, turn, kappa, dkappa };
}

export function totalVariation(x: ArrayLike<number>) {
  let s = 0;
  for (let j = 0; j < x.length; j++) s += Math.abs(x[(j + 1) % x.length] - x[j]);
  return s;
}

/** TV(κ_q) and TV(κ_q') of a smooth convex outline from its support function, on M angles. */
export function supportTV(H: Periodic, M = 4096) {
  const k = new Float64Array(M),
    dk = new Float64Array(M);
  for (let j = 0; j < M; j++) {
    const c = supportCurvature(H, (2 * Math.PI * j) / M);
    k[j] = c.kappa;
    dk[j] = c.dkappa;
  }
  return { tvK: totalVariation(k), tvDk: totalVariation(dk) };
}

/**
 * First-order TV(κ_q') of the outline with support function H = ρ0 + W(φ):
 * κ_q ≈ 1/ρ0 − (W + W'')/ρ0², so κ_q' ≈ −(W' + W''')/ρ0³ (ds = ρ0 dφ). The factor
 * k²(k² − 1) on harmonic k makes it blind to k = 0 and 1 and grow as k⁴. Also returns
 * ρ0 / max|W + W''|, the amplitude multiplier at which the outline stops being convex.
 */
export function linearSupportTV(W: Periodic, rho0: number, M = 2048) {
  const dk = new Float64Array(M);
  let peak = 0;
  for (let j = 0; j < M; j++) {
    const phi = (2 * Math.PI * j) / M;
    dk[j] = -(W.eval(phi, 1) + W.eval(phi, 3)) / rho0 ** 3;
    peak = Math.max(peak, Math.abs(W.eval(phi) + W.eval(phi, 2)));
  }
  return { tvDk: totalVariation(dk), convexLimit: peak > 0 ? rho0 / peak : Infinity };
}
