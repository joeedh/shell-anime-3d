/**
 * Maximizers for smooth functions of one or two variables: a grid search for the start, then
 * Newton's method on central finite differences with a backtracking line search.
 *
 * Accuracy: with step h the gradient error is about h²·f'''/6, which moves the stationary
 * point by that over f''. The maximum value is off by the square of that, so h = 1e-4 gives
 * values accurate to roundoff for the support functions here.
 */

export interface Max1 {
  x: number;
  f: number;
}

export interface Max2 {
  x: number;
  y: number;
  f: number;
}

export function gridMax1(f: (x: number) => number, x0: number, x1: number, n: number): Max1 {
  let best: Max1 = { x: x0, f: -Infinity };
  for (let i = 0; i < n; i++) {
    const x = x0 + ((x1 - x0) * i) / (n - 1);
    const v = f(x);
    if (v > best.f) best = { x, f: v };
  }
  return best;
}

export function gridMax2(
  f: (x: number, y: number) => number,
  x0: number,
  x1: number,
  nx: number,
  y0: number,
  y1: number,
  ny: number,
): Max2 {
  let best: Max2 = { x: x0, y: y0, f: -Infinity };
  for (let i = 0; i < nx; i++) {
    const x = x0 + ((x1 - x0) * i) / (nx - 1);
    for (let j = 0; j < ny; j++) {
      const y = y0 + ((y1 - y0) * j) / (ny - 1);
      const v = f(x, y);
      if (v > best.f) best = { x, y, f: v };
    }
  }
  return best;
}

export function newtonMax1(f: (x: number) => number, x: number, h = 1e-4, iters = 50): Max1 {
  let fx = f(x);
  for (let it = 0; it < iters; it++) {
    const fp = f(x + h),
      fm = f(x - h);
    const g = (fp - fm) / (2 * h);
    const c = (fp - 2 * fx + fm) / (h * h);
    // a Newton step where f is concave, otherwise a gradient step scaled by |f''|
    const d = c < 0 ? -g / c : g / Math.max(Math.abs(c), 1e-12);
    let t = 1,
      moved = false;
    for (let k = 0; k < 40; k++, t *= 0.5) {
      const fn = f(x + t * d);
      if (fn >= fx) {
        x += t * d;
        fx = fn;
        moved = true;
        break;
      }
    }
    if (!moved || Math.abs(t * d) < 1e-13) break;
  }
  return { x, f: fx };
}

export function newtonMax2(
  f: (x: number, y: number) => number,
  x: number,
  y: number,
  h = 1e-4,
  iters = 50,
): Max2 {
  let fx = f(x, y);
  for (let it = 0; it < iters; it++) {
    const fpx = f(x + h, y),
      fmx = f(x - h, y),
      fpy = f(x, y + h),
      fmy = f(x, y - h);
    const fpp = f(x + h, y + h),
      fpm = f(x + h, y - h),
      fmp = f(x - h, y + h),
      fmm = f(x - h, y - h);
    const gx = (fpx - fmx) / (2 * h),
      gy = (fpy - fmy) / (2 * h);
    const hxx = (fpx - 2 * fx + fmx) / (h * h),
      hyy = (fpy - 2 * fx + fmy) / (h * h),
      hxy = (fpp - fpm - fmp + fmm) / (4 * h * h);
    const det = hxx * hyy - hxy * hxy;
    let dx: number, dy: number;
    if (hxx < 0 && det > 0) {
      dx = -(hyy * gx - hxy * gy) / det;
      dy = -(hxx * gy - hxy * gx) / det;
    } else {
      const s = 1 / Math.max(Math.abs(hxx), Math.abs(hyy), 1e-12);
      dx = gx * s;
      dy = gy * s;
    }
    let t = 1,
      moved = false;
    for (let k = 0; k < 40; k++, t *= 0.5) {
      const fn = f(x + t * dx, y + t * dy);
      if (fn >= fx) {
        x += t * dx;
        y += t * dy;
        fx = fn;
        moved = true;
        break;
      }
    }
    if (!moved || Math.hypot(t * dx, t * dy) < 1e-13) break;
  }
  return { x, y, f: fx };
}

/**
 * Golden-section maximum on [a, b] for a unimodal f, which may have kinks (piecewise-smooth
 * fields). 50 iterations shrink the bracket by 0.618^50 ≈ 4e-11.
 */
export function goldenMax1(f: (x: number) => number, a: number, b: number, iters = 50): Max1 {
  const r = (Math.sqrt(5) - 1) / 2;
  let c = b - r * (b - a),
    d = a + r * (b - a);
  let fc = f(c),
    fd = f(d);
  for (let i = 0; i < iters; i++) {
    if (fc >= fd) {
      b = d;
      d = c;
      fd = fc;
      c = b - r * (b - a);
      fc = f(c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + r * (b - a);
      fd = f(d);
    }
  }
  return fc >= fd ? { x: c, f: fc } : { x: d, f: fd };
}

/**
 * Global maximum of a piecewise-smooth f on [x0, x1]: every local maximum of an n-point grid
 * is refined by golden section within its two neighbouring cells, and the best is kept.
 * Refining only the best grid point picks the wrong peak near a tie, such as at an outline
 * corner where two branches of discs reach equally far.
 */
export function multiMax1(f: (x: number) => number, x0: number, x1: number, n: number, iters = 50): Max1 {
  const xs = new Float64Array(n),
    fs = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    xs[i] = x0 + ((x1 - x0) * i) / (n - 1);
    fs[i] = f(xs[i]);
  }
  let best: Max1 = { x: x0, f: -Infinity };
  for (let i = 0; i < n; i++) {
    const left = i > 0 ? fs[i - 1] : -Infinity,
      right = i < n - 1 ? fs[i + 1] : -Infinity;
    if (!(fs[i] > -Infinity) || fs[i] < left || fs[i] < right) continue;
    const m = goldenMax1(f, xs[Math.max(0, i - 1)], xs[Math.min(n - 1, i + 1)], iters);
    const cand = m.f >= fs[i] ? m : { x: xs[i], f: fs[i] };
    if (cand.f > best.f) best = cand;
  }
  return best;
}
