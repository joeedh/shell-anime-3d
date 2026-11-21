/**
 * Curvature of an outline built from discs centred on a planar base curve γ(s) (arclength s,
 * counterclockwise, curvature κ > 0 where convex, N the outward normal, T' = −κN, N' = κT).
 * The disc at s has radius h(s); primes are d/ds.
 *
 * The outline is the envelope of the discs:
 *
 *   q = γ + h·m,   m = −h'T + c·N,   c = √(1 − h'²),
 *
 * where m is the envelope's own unit normal (the envelope condition is (dq/ds)·m = 0, which
 * gives T·m = −h'). m is N rotated by −α with sin α = h', so its angle turns at
 * θ' = κ − α' = κ − h''/c. The tangent part of dq/ds is T·m⊥ + h·θ' = c + h·θ', hence
 *
 *   ρ_q = h + c / (κ − h''/c),     κ_q = (cκ − h'') / (c² + h(cκ − h'')).
 *
 * It needs |h'| < 1 (otherwise one disc contains its neighbours and there is no envelope)
 * and cκ − h'' > 0 (a convex outline; where it is negative the envelope folds into a
 * swallowtail and the union boundary is not the envelope).
 */

export function envelopeCurvature(k: number, h: number, dh: number, ddh: number) {
  const c = Math.sqrt(1 - dh * dh);
  const t = c * k - ddh;
  return t / (c * c + h * t);
}

/** Angle of the envelope normal m relative to the base normal N (negative for h' > 0). */
export function envelopeNormalShift(dh: number) {
  return -Math.asin(dh);
}

/**
 * Curvature of the normal-offset curve γ + h·N, with a = 1 + hκ, σ = |q'| = √(a² + h'²),
 * a' = h'κ + hκ'. This is NOT the outline: the envelope sits outside it by about h·h'²/2,
 * so the two curvatures differ at O(h'²) and their derivatives differ more.
 */
export function normalOffsetCurvature(k: number, dk: number, h: number, dh: number, ddh: number) {
  const a = 1 + h * k;
  const da = dh * k + h * dk;
  const s = Math.sqrt(a * a + dh * dh);
  return k / s - (a * ddh - dh * da) / (s * s * s);
}

/** Angle of the normal-offset curve's normal relative to N. */
export function normalOffsetNormalShift(k: number, h: number, dh: number) {
  return -Math.atan2(dh, 1 + h * k);
}
