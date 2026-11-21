/**
 * Radix-2 complex FFT and spectral derivatives of real periodic samples.
 *
 * `spectralDerivatives` matches `Periodic` exactly: Periodic keeps cos/sin harmonics 0..K,
 * which are the complex harmonics −K..K, so zeroing |k| > K and multiplying by (ik)^m gives
 * the same values at the sample points as `new Periodic(x, K).eval(φ_j, m)`. It costs
 * O(N log N) per column instead of O(N·K).
 */

/** In-place FFT of (re, im), length a power of two. `inverse` includes the 1/N. */
export function fft(re: Float64Array, im: Float64Array, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang),
      wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1,
        ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k,
          b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci,
          ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i++) {
      re[i] /= n;
      im[i] /= n;
    }
  }
}

/**
 * Derivatives of orders `orders` (0 = the truncated series itself) of real samples x at the
 * sample points, keeping harmonics |k| ≤ K. N = x.length must be a power of two, K < N/2.
 */
export function spectralDerivatives(
  x: ArrayLike<number>,
  K: number,
  orders: readonly number[],
): Float64Array[] {
  const n = x.length;
  const re = Float64Array.from(x),
    im = new Float64Array(n);
  fft(re, im);
  return orders.map((m) => {
    const r = new Float64Array(n),
      i = new Float64Array(n);
    for (let j = 0; j < n; j++) {
      const k = j <= n / 2 ? j : j - n;
      if (Math.abs(k) > K) continue;
      // multiply by (ik)^m = k^m · i^m
      const km = k ** m;
      const q = m % 4;
      const a = re[j] * km,
        b = im[j] * km;
      if (q === 0) {
        r[j] = a;
        i[j] = b;
      } else if (q === 1) {
        r[j] = -b;
        i[j] = a;
      } else if (q === 2) {
        r[j] = -a;
        i[j] = -b;
      } else {
        r[j] = b;
        i[j] = -a;
      }
    }
    fft(r, i, true);
    return r;
  });
}
