/**
 * A real trigonometric series fitted to N equispaced samples of a 2π-periodic function:
 *
 *   f(φ) = a₀ + Σ_{k=1..K} (a_k cos kφ + b_k sin kφ),   φ_j = 2πj/N.
 *
 * Derivatives of the series are exact, so a smooth (analytic) f gets spectrally accurate
 * derivatives from its samples. Sample noise is amplified by k^m in the m-th derivative, so a
 * K below N/2 drops the top of the spectrum where that amplification is worst.
 */
export class Periodic {
  readonly a: Float64Array;
  readonly b: Float64Array;

  constructor(samples: ArrayLike<number>, K = Math.floor((samples.length - 1) / 2)) {
    const N = samples.length;
    this.a = new Float64Array(K + 1);
    this.b = new Float64Array(K + 1);
    for (let k = 0; k <= K; k++) {
      let sa = 0,
        sb = 0;
      for (let j = 0; j < N; j++) {
        const ang = (2 * Math.PI * ((j * k) % N)) / N;
        sa += samples[j] * Math.cos(ang);
        sb += samples[j] * Math.sin(ang);
      }
      this.a[k] = ((k === 0 ? 1 : 2) * sa) / N;
      this.b[k] = k === 0 ? 0 : (2 * sb) / N;
    }
  }

  static sample(f: (phi: number) => number, N: number, K?: number) {
    const s = new Float64Array(N);
    for (let j = 0; j < N; j++) s[j] = f((2 * Math.PI * j) / N);
    return new Periodic(s, K);
  }

  /** The m-th derivative at φ: d^m/dφ^m cos kφ = k^m cos(kφ + mπ/2), and likewise sin. */
  eval(phi: number, m = 0) {
    let s = m === 0 ? this.a[0] : 0;
    const shift = (m * Math.PI) / 2;
    for (let k = 1; k < this.a.length; k++) {
      const km = k ** m;
      s += km * (this.a[k] * Math.cos(k * phi + shift) + this.b[k] * Math.sin(k * phi + shift));
    }
    return s;
  }

  /** Largest coefficient magnitude from harmonic k0 up: how far the spectrum has decayed. */
  tail(k0: number) {
    let t = 0;
    for (let k = k0; k < this.a.length; k++) t = Math.max(t, Math.hypot(this.a[k], this.b[k]));
    return t;
  }
}
