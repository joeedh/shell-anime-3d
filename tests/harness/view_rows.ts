import type { ViewRows } from "../../src/widthfield/model";

/** A view's rows as functions: row values a·d, the linear term g·d, and the TV gradient. */
export function rowsOf(rows: ViewRows, P: number) {
  const { r } = rows;
  const n = r.length;
  const absr = Array.from(r, Math.abs).sort((a, b) => a - b);
  const eps = Math.max(1e-3 * absr[n >> 1], 1e-30);
  const dot = (d: Float64Array) => {
    const out = new Float64Array(n);
    if (rows.dense) {
      const { A, cols } = rows.dense;
      const nc = cols.length;
      for (let i = 0; i < n; i++) for (let a = 0; a < nc; a++) out[i] += A[i * nc + a] * d[cols[a]];
    }
    if (rows.sparse) {
      const { ptr, ids, val } = rows.sparse;
      for (let i = 0; i < n; i++) for (let a = ptr[i]; a < ptr[i + 1]; a++) out[i] += val[a] * d[ids[a]];
    }
    return out;
  };
  const lin = (d: Float64Array) => {
    let s = 0;
    if (rows.linear)
      for (let k = 0; k < rows.linear.ids.length; k++) s += rows.linear.val[k] * d[rows.linear.ids[k]];
    return s;
  };
  const grad = new Float64Array(P);
  const unit = new Float64Array(P);
  for (let j = 0; j < P; j++) {
    unit.fill(0);
    unit[j] = 1;
    const ad = dot(unit);
    let g = lin(unit);
    for (let i = 0; i < n; i++) g += Math.sign(r[i]) * ad[i];
    grad[j] = g;
  }
  let sumR = 0;
  for (const x of r) sumR += Math.abs(x);
  /** The linearized TV change at c + t d, and the IRLS curvature Σ u (a·d)². */
  const predicted = (d: Float64Array, t: number) => {
    const ad = dot(d);
    let s = t * lin(d);
    for (let i = 0; i < n; i++) s += Math.abs(r[i] + t * ad[i]) - Math.abs(r[i]);
    return s;
  };
  const curvature = (d: Float64Array) => {
    const ad = dot(d);
    let s = 0;
    for (let i = 0; i < n; i++) s += ad[i] ** 2 / (Math.abs(r[i]) + eps);
    return s;
  };
  return { n, eps, sumR, grad, slope: (d: Float64Array) => predicted(d, 1e-9) / 1e-9, predicted, curvature };
}

export const norm = (a: Float64Array) => Math.sqrt(a.reduce((s, x) => s + x * x, 0));
export const cosine = (a: Float64Array, b: Float64Array) =>
  a.reduce((s, x, j) => s + x * b[j], 0) / (norm(a) * norm(b));
export const axpy = (c: Float64Array, t: number, d: Float64Array) => c.map((x, j) => x + t * d[j]);
