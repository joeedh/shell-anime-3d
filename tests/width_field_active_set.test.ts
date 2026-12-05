import { describe, expect, it } from "vitest";
import { boundedStep } from "../src/widthfield/solve/active_set";
import type { Row } from "../src/widthfield/solve/active_set";

/**
 * The bounded step (`docs/plans/width-field-metric.md`, §4) on small random QPs: the result is
 * feasible, satisfies the KKT conditions, and no feasible point lowers the quadratic model.
 */

function rng(seed: number) {
  let x = seed >>> 0;
  return () => {
    x = (x * 1664525 + 1013904223) >>> 0;
    return x / 2 ** 32;
  };
}

/** A random problem shaped like the ambient spline's: cells of shared ids, nonnegative rows. */
function problem(seed: number, P: number, cells: number, perCell: number, idsPerCell: number) {
  const r = rng(seed);
  const A = Float64Array.from({ length: P * P }, () => r() - 0.5);
  const M = new Float64Array(P * P);
  for (let i = 0; i < P; i++)
    for (let j = 0; j < P; j++) {
      let s = i === j ? 0.05 : 0;
      for (let k = 0; k < P; k++) s += A[k * P + i] * A[k * P + j];
      M[i * P + j] = s;
    }
  // a large unconstrained step: the bounds are what stop it
  const rhs = Float64Array.from({ length: P }, () => 20 * (r() - 0.5));
  const rows: Row[] = [];
  for (let c = 0; c < cells; c++) {
    const ids = new Set<number>();
    while (ids.size < idsPerCell) ids.add(Math.floor(r() * P));
    const idArr = Int32Array.from([...ids].sort((a, b) => a - b));
    for (let k = 0; k < perCell; k++) {
      const w = Float64Array.from(idArr, () => r());
      const sum = w.reduce((x, v) => x + v, 0);
      rows.push({ ids: idArr, w: w.map((v) => v / sum) });
    }
  }
  const S = rows.length;
  const w = Float64Array.from({ length: S }, () => 2 + 4 * r());
  return { M, rhs, rows, w, S, P };
}

const bdot = (row: Row, d: ArrayLike<number>) => row.ids.reduce((x, id, k) => x + row.w[k] * d[id], 0);

function q(M: Float64Array, rhs: Float64Array, d: Float64Array, P: number) {
  let v = 0;
  for (let i = 0; i < P; i++) {
    let row = 0;
    for (let j = 0; j < P; j++) row += M[i * P + j] * d[j];
    v += 0.5 * d[i] * row - rhs[i] * d[i];
  }
  return v;
}

describe("bounded step", () => {
  for (const [name, band] of [
    ["lower bound only", false],
    ["two-sided band", true],
  ] as const)
    it(`is feasible and optimal (${name})`, () => {
      for (let seed = 1; seed <= 6; seed++) {
        const { M, rhs, rows, w, S, P } = problem(seed, 14, 30, 8, 5);
        const lo = Float64Array.from(w, (x) => Math.min(x, band ? x - 1.5 : 1));
        const hi = Float64Array.from(w, (x) => (band ? x + 1.5 : Infinity));
        // margin 0: with the default margin, held samples sit just inside and q is optimal
        // for the tightened bounds, not these
        const res = boundedStep(M, rhs, rows, w, lo, hi, P, { margin: 0 });
        expect(res.status).toBe("optimal");
        const v = rows.map((r, s) => w[s] + bdot(r, res.delta));
        for (let s = 0; s < S; s++) {
          expect(v[s]).toBeGreaterThanOrEqual(lo[s] - 1e-9);
          expect(v[s]).toBeLessThanOrEqual(hi[s] + 1e-9);
        }
        // the bounds bind: the unconstrained step would leave them
        expect(res.atLo + res.atHi).toBeGreaterThan(0);
        // no feasible point nearby or far lowers q: directional derivatives toward random
        // feasible points are nonnegative (q is convex, so this is optimality)
        const g = new Float64Array(P);
        for (let i = 0; i < P; i++) {
          for (let j = 0; j < P; j++) g[i] += M[i * P + j] * res.delta[j];
          g[i] -= rhs[i];
        }
        const r = rng(seed + 100);
        let tested = 0;
        for (let k = 0; k < 100000 && tested < 200; k++) {
          const scale = 10 ** (-4 + 3 * r());
          const x = Float64Array.from(res.delta, (d) => d + scale * (r() - 0.5));
          if (!rows.every((row, s) => w[s] + bdot(row, x) >= lo[s] && w[s] + bdot(row, x) <= hi[s])) continue;
          tested++;
          let dd = 0;
          for (let i = 0; i < P; i++) dd += g[i] * (x[i] - res.delta[i]);
          expect(dd).toBeGreaterThan(-1e-8 * scale);
        }
        expect(tested).toBeGreaterThan(20);
        // and the zero step is never better
        expect(q(M, rhs, res.delta, P)).toBeLessThan(0);
      }
    });

  it("restores feasibility from a slightly infeasible start", () => {
    const { M, rhs, rows, w, P } = problem(9, 14, 30, 8, 5);
    const lo = Float64Array.from(w, (x, s) => (s % 7 === 0 ? x + 1e-6 : 1));
    const hi = Float64Array.from(w, () => Infinity);
    const res = boundedStep(M, rhs, rows, w, lo, hi, P);
    rows.forEach((r, s) => expect(w[s] + bdot(r, res.delta)).toBeGreaterThanOrEqual(lo[s] - 1e-9));
  });

  it("reaches the same optimum with any batch size and with a warm start", () => {
    for (let seed = 1; seed <= 6; seed++) {
      const { M, rhs, rows, w, P } = problem(seed, 14, 30, 8, 5);
      const lo = Float64Array.from(w, (x) => x - 1.5);
      const hi = Float64Array.from(w, (x) => x + 1.5);
      const ref = boundedStep(M, rhs, rows, w, lo, hi, P, { margin: 0, batch: 1 });
      const qRef = q(M, rhs, ref.delta, P);
      for (const opt of [{ batch: 256 }, { batch: 256, warm: ref.held }, { batch: 4, warm: [0, 1, 2, 3] }]) {
        const res = boundedStep(M, rhs, rows, w, lo, hi, P, { margin: 0, ...opt });
        expect(res.status).toBe("optimal");
        expect(res.kkt.residual).toBeLessThan(1e-8);
        expect(res.kkt.minU).toBeGreaterThanOrEqual(0);
        expect(Math.abs(q(M, rhs, res.delta, P) - qRef)).toBeLessThan(1e-9 * Math.abs(qRef));
        // warm from the optimum's own set: a scan or a few (order can make a held bound slack when tried)
        if (opt.warm === ref.held) expect(res.scans).toBeLessThan(ref.scans);
      }
    }
  });
});
