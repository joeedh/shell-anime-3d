import type { V3, WidthField } from "./outline";

/**
 * Real orthonormal spherical harmonics, ∫_{S²} Y_lm Y_l'm' dA = δ_ll' δ_mm'. Coefficients are
 * stored at index l² + l + m, m = −l..l.
 *
 *   m > 0:  Y_lm = √2 K_lm P_l^m(cos θ) cos(mφ)
 *   m = 0:  Y_l0 = K_l0 P_l(cos θ)
 *   m < 0:  Y_lm = √2 K_l|m| P_l^|m|(cos θ) sin(|m|φ)
 *
 * with K_lm = √((2l+1)/(4π) · (l−m)!/(l+m)!), θ the polar angle from +z and φ = atan2(y, x).
 * P_l^m is built by the standard recurrence in l, which is stable for the degrees used here
 * (L ≤ 20 or so).
 */

export const shIndex = (l: number, m: number) => l * l + l + m;
export const shCount = (L: number) => (L + 1) * (L + 1);

/** All Y_lm for l ≤ L at a direction (normalized here). */
export function shEval(L: number, dir: V3, out = new Float64Array(shCount(L))) {
  const r = Math.hypot(dir[0], dir[1], dir[2]);
  const x = dir[2] / r;
  const s = Math.sqrt(Math.max(0, 1 - x * x));
  const phi = Math.atan2(dir[1], dir[0]);
  let pmm = 1; // P_m^m = (2m−1)!! sin^m θ, without the Condon–Shortley sign
  for (let m = 0; m <= L; m++) {
    if (m > 0) pmm *= (2 * m - 1) * s;
    const c = m === 0 ? 1 : Math.SQRT2;
    const cm = Math.cos(m * phi),
      sm = Math.sin(m * phi);
    // (l−m+1) P_{l+1}^m = (2l+1) x P_l^m − (l+m) P_{l−1}^m, starting from P_{m−1}^m = 0
    let prev = 0,
      cur = pmm;
    for (let l = m; l <= L; l++) {
      let k2 = (2 * l + 1) / (4 * Math.PI); // K_lm² = (2l+1)/(4π) · (l−m)!/(l+m)!
      for (let k = l - m + 1; k <= l + m; k++) k2 /= k;
      const v = c * Math.sqrt(k2) * cur;
      if (m === 0) out[shIndex(l, 0)] = v;
      else {
        out[shIndex(l, m)] = v * cm;
        out[shIndex(l, -m)] = v * sm;
      }
      const next = ((2 * l + 1) * x * cur - (l + m) * prev) / (l - m + 1);
      prev = cur;
      cur = next;
    }
  }
  return out;
}

/** Legendre polynomial P_l(x), for the addition theorem. */
export function legendre(l: number, x: number) {
  let p0 = 1,
    p1 = x;
  if (l === 0) return 1;
  for (let k = 2; k <= l; k++) {
    const p = ((2 * k - 1) * x * p1 - (k - 1) * p0) / k;
    p0 = p1;
    p1 = p;
  }
  return p1;
}

/** w(p) = Σ c_lm Y_lm(p/|p|): a field on any star-shaped surface, through its direction. */
export function shField(coeffs: ArrayLike<number>): WidthField {
  const L = Math.round(Math.sqrt(coeffs.length)) - 1;
  const buf = new Float64Array(shCount(L));
  return (p) => {
    shEval(L, p, buf);
    let s = 0;
    for (let i = 0; i < buf.length; i++) s += coeffs[i] * buf[i];
    return s;
  };
}
