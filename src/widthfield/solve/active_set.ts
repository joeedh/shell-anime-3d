/**
 * Bounds on the data samples' widths for one solver step (`docs/plans/width-field-metric.md`,
 * §4). One step minimizes the step's quadratic model
 *
 *   q(δ) = ½ δᵀ M δ − rhsᵀ δ   subject to   lo_s ≤ w_s + b_sᵀ δ ≤ hi_s  for every sample s,
 *
 * with M the (damped) step matrix and b_s sample s's basis row. Widths are linear in the
 * coefficients, so a δ feasible here keeps every t·δ, t ∈ [0, 1], feasible as well.
 *
 * The dual active-set method of Goldfarb and Idnani (1983). Each bound is a constraint
 * nᵀδ ≥ c (n = b_s at a lower bound, −b_s at an upper; c puts the target `margin` inside the
 * bound). From the unconstrained minimizer δ₀ = M⁻¹ rhs, with an active set 𝒜 that is always
 * optimal for its own constraints (multipliers u ≥ 0):
 *
 * 1. Scan every sample for violated bounds. None: δ is optimal. Otherwise take p among them
 *    (the worst `batch` in order, each checked again before it is added; the method may add
 *    any violated bound).
 * 2. Move toward satisfying p while keeping 𝒜 as equalities: with y = M⁻¹ n_p,
 *    r = G⁻¹ N_𝒜ᵀ y (G = N_𝒜ᵀ M⁻¹ N_𝒜, the Schur complement) and z = y − M⁻¹ N_𝒜 r, step t
 *    along z while the multipliers move by t·(−r, 1).
 * 3. The full step makes p active: add it. If a multiplier in 𝒜 reaches 0 first, drop that
 *    constraint and continue toward p from there.
 *
 * A primal method (start feasible, add every bound touched on the way) was tried first: on
 * the T3 h = 30 trials it added 100–450 bounds and dropped nearly all of them, at one scan of
 * the 430k samples each (up to 178 s per trial). This method adds only bounds the optimum
 * needs, plus a few it drops again, so it needs about as many scans as the final active set
 * has bounds. M is factored once per step; each constraint costs one solve for its column of
 * M⁻¹ N_𝒜.
 */

export interface Row {
  ids: Int32Array;
  w: Float64Array;
}

export interface BoundedStepOptions {
  /** Held samples' targets sit this far inside their bounds (px). */
  margin: number;
  /** Cap on the bounds added. */
  maxIter: number;
  /**
   * Bounds tried per scan: the worst violated samples, each added only if still violated when
   * its turn comes (a check of one row). The method may add any violated bound, so this
   * changes the path, not the optimum. (Requiring rows that share no coefficient gave about one
   * add per scan: violations cluster.)
   */
  batch: number;
  /** Samples to try first, without a scan (the previous step's `held`). */
  warm?: number[];
}

export interface BoundedStep {
  delta: Float64Array;
  /**
   * "optimal"; "max-iterations" (δ is the last iterate, which may break bounds: the solver's
   * bound check then rejects it); "infeasible" (no δ meets the bounds).
   */
  status: "optimal" | "max-iterations" | "infeasible";
  /** Bounds added (several per scan of the samples, up to `batch`). */
  iterations: number;
  /** Scans of the samples. */
  scans: number;
  /** The samples whose bounds are active at the end (for `warm` on the next step). */
  held: number[];
  adds: number;
  /** Bounds dropped again. */
  releases: number;
  /** Samples held at the lower and upper bounds at the end. */
  atLo: number;
  atHi: number;
  /**
   * The optimality certificate: stationarity ‖M δ − rhs − Σ uᵢ nᵢ‖ / ‖rhs‖ over the held
   * bounds, the least multiplier (≥ 0), and the worst bound violation at δ (px). All three
   * small or nonnegative means optimal; the residual alone says nothing about feasibility.
   */
  kkt: { residual: number; minU: number; viol: number };
  /** Batched and fell back to one bound per scan (the batched run didn't finish). */
  fallback?: boolean;
  /** Seconds: factoring and solves, scanning the samples, and in all. */
  time: { solve: number; scan: number; total: number };
}

export const BOUNDED_DEFAULTS: BoundedStepOptions = { margin: 1e-7, maxIter: 20000, batch: 256 };

/** Lower-triangular Cholesky factor of a symmetric positive definite P × P matrix. */
export function choleskyFactor(M: Float64Array, P: number) {
  const L = new Float64Array(P * P);
  for (let i = 0; i < P; i++) {
    for (let j = 0; j <= i; j++) {
      let s = M[i * P + j];
      const ri = i * P,
        rj = j * P;
      for (let k = 0; k < j; k++) s -= L[ri + k] * L[rj + k];
      if (i === j) {
        if (!(s > 0)) throw new Error(`choleskyFactor: not positive definite at ${i} (${s})`);
        L[ri + i] = Math.sqrt(s);
      } else L[ri + j] = s / L[rj + j];
    }
  }
  return L;
}

/** Solves L Lᵀ x = b in place. */
export function choleskyApply(L: Float64Array, x: Float64Array, P: number) {
  for (let i = 0; i < P; i++) {
    let s = x[i];
    const ri = i * P;
    for (let k = 0; k < i; k++) s -= L[ri + k] * x[k];
    x[i] = s / L[ri + i];
  }
  for (let i = P - 1; i >= 0; i--) {
    let s = x[i];
    for (let k = i + 1; k < P; k++) s -= L[k * P + i] * x[k];
    x[i] = s / L[i * P + i];
  }
  return x;
}

const dot = (r: Row, d: ArrayLike<number>) => {
  let v = 0;
  for (let k = 0; k < r.ids.length; k++) v += r.w[k] * d[r.ids[k]];
  return v;
};

/** A bound as a constraint nᵀδ ≥ c, n = side·b_s (side +1 lower, −1 upper); y = M⁻¹ n. */
interface Con {
  s: number;
  side: number;
  c: number;
  y: Float64Array;
}

/** One run of the dual active-set method (`boundedStep`). */
function boundedRun(
  M: Float64Array,
  rhs: Float64Array,
  rows: Row[],
  w: Float64Array,
  lo: Float64Array,
  hi: Float64Array,
  P: number,
  options: Partial<BoundedStepOptions> = {},
): BoundedStep {
  const o = { ...BOUNDED_DEFAULTS, ...options };
  const t0 = performance.now();
  let tSolve = 0,
    tScan = 0;
  const S = rows.length;
  let ts = performance.now();
  const L = choleskyFactor(M, P);
  const delta = choleskyApply(L, Float64Array.from(rhs), P);
  tSolve += performance.now() - ts;

  const con = (s: number, side: number): Con => {
    const t = performance.now();
    const y = new Float64Array(P);
    const r = rows[s];
    for (let k = 0; k < r.ids.length; k++) y[r.ids[k]] += side * r.w[k];
    choleskyApply(L, y, P);
    tSolve += performance.now() - t;
    const c = side > 0 ? lo[s] + o.margin - w[s] : w[s] - hi[s] + o.margin;
    return { s, side, c, y };
  };
  const nDot = (k: Con, v: ArrayLike<number>) => k.side * dot(rows[k.s], v);
  const active: Con[] = [];
  const u: number[] = [];
  const inA = new Uint8Array(S);

  let adds = 0,
    releases = 0,
    scans = 0;
  let status: BoundedStep["status"] = "max-iterations";
  /** Makes bound (p, side) active (Goldfarb–Idnani steps 2–3); false if the QP is infeasible. */
  const add = (p: number, side: number) => {
    const np = con(p, side);
    const yy = nDot(np, np.y);
    let sp = nDot(np, delta) - np.c;
    let up = 0;
    for (;;) {
      ts = performance.now();
      const k = active.length;
      const r = new Float64Array(k);
      let nz = yy;
      if (k > 0) {
        const G = new Float64Array(k * k);
        for (let i = 0; i < k; i++)
          for (let j = 0; j <= i; j++) G[i * k + j] = G[j * k + i] = nDot(active[i], active[j].y);
        let mx = 0;
        for (let i = 0; i < k; i++) mx = Math.max(mx, G[i * k + i]);
        for (let i = 0; i < k; i++) G[i * k + i] += 1e-13 * mx; // coincident samples
        const a = Float64Array.from(active, (ki) => nDot(ki, np.y));
        r.set(choleskyApply(choleskyFactor(G, k), Float64Array.from(a), k));
        for (let i = 0; i < k; i++) nz -= a[i] * r[i];
      }
      // the step that makes p active (t2), and the first multiplier to reach 0 (t1)
      let t1 = Infinity,
        l = -1;
      for (let i = 0; i < k; i++) if (r[i] > 0 && u[i] / r[i] < t1) [t1, l] = [u[i] / r[i], i];
      const t2 = nz > 1e-14 * yy ? -sp / nz : Infinity;
      const t = Math.min(t1, t2);
      tSolve += performance.now() - ts;
      if (t === Infinity) return false;
      if (t2 < Infinity) {
        for (let a = 0; a < P; a++) {
          let z = np.y[a];
          for (let i = 0; i < k; i++) z -= r[i] * active[i].y[a];
          delta[a] += t * z;
        }
        sp += t * nz;
      }
      for (let i = 0; i < k; i++) u[i] -= t * r[i];
      up += t;
      if (t === t2) {
        active.push(np);
        u.push(up);
        inA[p] = 1;
        adds++;
        return true;
      }
      inA[active[l].s] = 0;
      active.splice(l, 1);
      u.splice(l, 1);
      releases++;
    }
  };
  /** The side of sample s's violated bound at the current δ (0 if none). */
  const violated = (s: number, tau: number) => {
    const v = w[s] + dot(rows[s], delta);
    return lo[s] - v > tau ? 1 : v - hi[s] > tau ? -1 : 0;
  };
  /** Adds the candidates still violated, in order; false if the QP is infeasible. */
  const addAll = (cands: number[], tau = 1e-12) => {
    for (const s of cands) {
      if (inA[s] || adds >= o.maxIter) continue;
      const side = violated(s, tau);
      if (side !== 0 && !add(s, side)) return false;
    }
    return true;
  };

  // the previous step's active bounds first, without a scan
  if (o.warm && !addAll(o.warm.filter((s) => s >= 0 && s < S))) status = "infeasible";
  while (status !== "infeasible" && adds < o.maxIter) {
    // scan: the violated bounds; add the worst `batch`, each re-checked just before it is added
    ts = performance.now();
    scans++;
    const viol: number[] = [],
      amt: number[] = [];
    for (let s = 0; s < S; s++) {
      if (inA[s]) continue;
      const v = w[s] + dot(rows[s], delta);
      const x = Math.max(lo[s] - v, v - hi[s]);
      if (x > 1e-12) (viol.push(s), amt.push(x));
    }
    tScan += performance.now() - ts;
    if (viol.length === 0) {
      status = "optimal";
      break;
    }
    const order = viol.map((_, i) => i).sort((a, b) => amt[b] - amt[a]);
    const pick = order.slice(0, o.batch).map((i) => viol[i]);
    // only bounds still violated by a tenth of this scan's worst: slightly violated ones are
    // mostly near-duplicates of held bounds, which make G nearly singular and the method cycle
    if (!addAll(pick, Math.max(1e-12, 0.1 * amt[order[0]]))) status = "infeasible";
  }
  // the optimality certificate: M δ − rhs − Σ u_i n_i = 0 with every u_i ≥ 0
  const g = new Float64Array(P);
  for (let a = 0; a < P; a++) {
    let v = -rhs[a];
    for (let k = 0; k < P; k++) v += M[a * P + k] * delta[k];
    g[a] = v;
  }
  active.forEach((k, i) => {
    const r = rows[k.s];
    for (let q = 0; q < r.ids.length; q++) g[r.ids[q]] -= u[i] * k.side * r.w[q];
  });
  let gn = 0,
    rn = 0;
  for (let a = 0; a < P; a++) ((gn += g[a] * g[a]), (rn += rhs[a] * rhs[a]));
  // and feasibility: the worst bound violation at δ (a scan; 0 when the last scan found none)
  let viol = 0;
  if (status !== "optimal")
    for (let s = 0; s < S; s++) {
      const v = w[s] + dot(rows[s], delta);
      viol = Math.max(viol, lo[s] - v, v - hi[s]);
    }
  const kkt = { residual: Math.sqrt(gn / rn), minU: u.length ? Math.min(...u) : 0, viol };
  let atLo = 0,
    atHi = 0;
  const held: number[] = [];
  for (const k of active) {
    held.push(k.s);
    if (k.side > 0) atLo++;
    else atHi++;
  }
  return {
    delta,
    status,
    iterations: adds,
    scans,
    held,
    adds,
    releases,
    atLo,
    atHi,
    kkt,
    time: { solve: tSolve / 1000, scan: tScan / 1000, total: (performance.now() - t0) / 1000 },
  };
}

/**
 * The bounded step: minimizes ½δᵀMδ − rhsᵀδ with lo ≤ w + Bδ ≤ hi at the samples. The
 * current widths need not be within the bounds. A batched run that hits a quarter of `maxIter`
 * is redone with one bound per scan (the plain method), which does finish.
 */
export function boundedStep(
  M: Float64Array,
  rhs: Float64Array,
  rows: Row[],
  w: Float64Array,
  lo: Float64Array,
  hi: Float64Array,
  P: number,
  options: Partial<BoundedStepOptions> = {},
): BoundedStep {
  const o = { ...BOUNDED_DEFAULTS, ...options };
  if (o.batch <= 1) return boundedRun(M, rhs, rows, w, lo, hi, P, o);
  // the batched run gets a quarter of the cap: a batched run that needs more is likely cycling
  const r = boundedRun(M, rhs, rows, w, lo, hi, P, { ...o, maxIter: Math.ceil(o.maxIter / 4) });
  if (r.status !== "max-iterations") return r;
  const r1 = boundedRun(M, rhs, rows, w, lo, hi, P, { ...o, batch: 1, warm: undefined });
  const t = (k: keyof BoundedStep["time"]) => r.time[k] + r1.time[k];
  return { ...r1, fallback: true, time: { solve: t("solve"), scan: t("scan"), total: t("total") } };
}
