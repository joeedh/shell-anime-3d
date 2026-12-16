import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import type { OrthoView, RadialShape, WidthField } from "../../src/widthfield/outline";
import { compareFields, SOLVE_DEFAULTS, solveWidthField } from "../../src/widthfield/solve";
import type { SolveCheckpoint, SolveOptions, SolveProblem } from "../../src/widthfield/solve";

/**
 * Shared machinery for the long width-field studies: a log written line by line, and
 * resumable units saved as JSON.
 *
 * With WF_OUT set to a directory, lines go to WF_OUT/log.txt as they are produced, and every
 * finished solve, every solve's latest grid check and every per-view comparison is saved
 * under WF_OUT/ckpt. A rerun with the same WF_OUT skips finished units and continues an
 * unfinished solve from its last check, with the same result as an uninterrupted run. With
 * WF_BUDGET_MIN, the run stops cleanly (`BudgetReached`) at the first checkpoint after that
 * many minutes.
 *
 * A run holds WF_OUT/run.lock (its PID) while it works. A second run on the same directory
 * refuses to start while that process is alive, since two writers would race on the same
 * checkpoints. A lock left by a crashed run (its PID no longer alive) is taken over.
 */

export const OUT = process.env.WF_OUT;
const BUDGET_MS = Number(process.env.WF_BUDGET_MIN ?? Infinity) * 60000;
const T0 = performance.now();

/** The study's TV options: the local estimator with the relaxed spectral tolerance. */
export const EVAL = { ...SOLVE_DEFAULTS, derivatives: "local" as const, tailTol: 1e-8 };

export const fmt = (x: number) => x.toExponential(3);
export const pct = (r: number) => `${r >= 1 ? "+" : ""}${((r - 1) * 100).toFixed(1)}%`;

export class BudgetReached extends Error {}

class Store {
  /** Reads checkpoints from another run's directory (read-only), e.g. G0's. */
  constructor(readonly dir = OUT) {}

  log(line: string) {
    console.log(line);
    if (this.dir) appendFileSync(join(this.dir, "log.txt"), `${new Date().toISOString()} ${line}\n`);
  }

  get<T>(key: string): T | undefined {
    if (!this.dir) return undefined;
    const f = join(this.dir, "ckpt", `${key}.json`);
    return existsSync(f) ? (JSON.parse(readFileSync(f, "utf-8")) as T) : undefined;
  }

  /** Sets an entry aside as `<key>.stale`, so it is no longer found under its key. */
  retire(key: string) {
    if (!this.dir) return;
    const f = join(this.dir, "ckpt", `${key}.json`);
    if (existsSync(f)) renameSync(f, join(this.dir, "ckpt", `${key}.stale.json`));
  }

  put(key: string, value: unknown) {
    if (this.dir) {
      const dir = join(this.dir, "ckpt");
      mkdirSync(dir, { recursive: true });
      const f = join(dir, `${key}.json`);
      // write then rename, so a crash never leaves a half-written checkpoint
      writeFileSync(`${f}.tmp`, JSON.stringify(value));
      renameSync(`${f}.tmp`, f);
    }
    if (performance.now() - T0 > BUDGET_MS) throw new BudgetReached();
  }
}

export const store = new Store();
export const readStore = (dir: string) => new Store(dir);

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** Runs a study body, logging a clean stop when the time budget runs out. */
export function runStudy(body: () => void) {
  const lock = OUT ? join(OUT, "run.lock") : undefined;
  if (OUT && lock) {
    mkdirSync(OUT, { recursive: true });
    const held = existsSync(lock) ? Number(readFileSync(lock, "utf-8")) : NaN;
    if (held && held !== process.pid && alive(held))
      throw new Error(
        `${OUT} is in use by process ${held}; stop it first (or delete run.lock if that PID is unrelated)`,
      );
    writeFileSync(lock, String(process.pid));
  }
  store.log(`start (budget ${process.env.WF_BUDGET_MIN ?? "none"} min, pid ${process.pid})`);
  try {
    body();
    store.log("done");
  } catch (e) {
    if (!(e instanceof BudgetReached)) throw e;
    store.log(`stopped: the ${process.env.WF_BUDGET_MIN} min budget is used up; rerun to resume`);
  } finally {
    if (lock) rmSync(lock, { force: true });
  }
}

/** How a solve ended; saved with it (absent from checkpoints written before it was added). */
export interface SolveStats {
  stop: string;
  rollbacks: number;
  /** Relative E change over the last 10 accepted steps (NaN if fewer). */
  dE10: number;
}

export type SolveArgs = Partial<SolveOptions> & Pick<SolveOptions, "L" | "lambda">;

/** A solve as a resumable unit: the finished coefficients, or continued from its last check. */
/**
 * `snapshots` lists accepted-step counts at which the coefficients are also kept, under
 * `${key}.at${n}` as `{ c }` (a grid check falls on every 5th step).
 */
export function cachedSolve(key: string, problem: SolveProblem, opt: SolveArgs, snapshots: number[] = []) {
  const done = store.get<{ coeffs: number[]; info: string; stats?: SolveStats }>(key);
  if (done)
    return {
      coeffs: Float64Array.from(done.coeffs),
      info: `${done.info} (finished earlier)`,
      stats: done.stats,
    };
  const resume = store.get<SolveCheckpoint>(`${key}.check`);
  if (resume) store.log(`${key}: resuming at iteration ${resume.it} (${resume.accepted} steps accepted)`);
  const t0 = performance.now();
  const r = solveWidthField(problem, {
    ...opt,
    checkpoint: {
      resume,
      save: (s) => {
        const h = s.history.at(-1)!;
        store.log(`${key}: check at step ${s.accepted}, E ${fmt(h.E)}, TV ${fmt(h.tv)}`);
        store.put(`${key}.check`, s);
        if (snapshots.includes(s.accepted)) store.put(`${key}.at${s.accepted}`, { c: s.c });
      },
    },
  });
  // relative E change over the last 10 accepted steps, to judge convergence at the cap
  const hs = r.history;
  const dE10 = hs.length > 10 ? (hs.at(-11)!.E - hs.at(-1)!.E) / hs.at(-1)!.E : NaN;
  const info =
    `${r.iterations} steps, ${r.stop}, ${r.rollbacks} rollbacks, ΔE/E over last 10 ${dE10.toExponential(1)}, ` +
    `last t ${hs.at(-1)!.t}, E ${fmt(r.E)}, data ${r.data.toFixed(3)}, ` +
    `${r.dropped.length} dropped, ` +
    `solve TV ${fmt(r.tv)} at N ${Math.min(...r.Ns)}–${Math.max(...r.Ns)}, ` +
    `${((performance.now() - t0) / 60000).toFixed(1)} min` +
    (resume ? " since resuming" : "");
  const stats: SolveStats = { stop: r.stop, rollbacks: r.rollbacks, dE10 };
  store.put(key, { coeffs: Array.from(r.coeffs), info, stats });
  return { coeffs: r.coeffs, info, stats };
}

/** compareFields one view at a time, each view a resumable unit. */
export function cachedCompare(
  key: string,
  shape: RadialShape,
  fields: WidthField[],
  views: OrthoView[],
  N: number,
  scale = EVAL.scale,
) {
  const perView: number[][] = fields.map(() => []);
  const kept: number[] = [];
  for (const [i, view] of views.entries()) {
    const k = `${key}.v${i}`;
    let r = store.get<{ valid: boolean; tvs: number[] }>(k);
    if (!r) {
      const c = compareFields(shape, fields, [view], { ...EVAL, scale }, N);
      r = { valid: c.valid === 1, tvs: c.perView.map((p) => p[0] ?? NaN) };
      store.put(k, r);
    }
    if (!r.valid) continue;
    r.tvs.forEach((v, f) => perView[f].push(v));
    kept.push(i);
  }
  const meanTV = perView.map((p) => p.reduce((a, b) => a + b, 0) / kept.length);
  store.log(`${key}: ${kept.length}/${views.length} views, mean TV ${meanTV.map(fmt).join(" / ")}`);
  return { meanTV, perView, valid: kept.length, kept };
}

/**
 * Held-out E per view, TV_v + λ·data, for the fields of a `cachedCompare` result. data is
 * each field's own mean squared deviation from the paint at the surface points of `dataDirs`
 * (the solve's data term), computed from the field itself.
 */
export function heldOutE(
  cmp: { perView: number[][] },
  fields: WidthField[],
  shape: RadialShape,
  paint: WidthField,
  dataDirs: readonly (readonly [number, number, number])[],
  lambda: number,
) {
  const pts = dataDirs.map((d) => {
    const r = shape(d);
    return [d[0] * r, d[1] * r, d[2] * r] as const;
  });
  const target = pts.map((p) => paint(p));
  const data = fields.map((f) => pts.reduce((s, p, i) => s + (f(p) - target[i]) ** 2, 0) / pts.length);
  const perView = cmp.perView.map((tvs, k) => tvs.map((tv) => tv + lambda * data[k]));
  return { perView, data };
}

/** Mean per-view ratio of field k to field 0 (the reference), with its standard error. */
export function paired(perView: number[][], k: number) {
  return pairedRatios(perView[k].map((v, i) => v / perView[0][i]));
}

export function pairedRatios(r: number[]) {
  const mean = r.reduce((a, b) => a + b) / r.length;
  const sd = Math.sqrt(r.reduce((a, b) => a + (b - mean) ** 2, 0) / (r.length - 1));
  return { mean, se: sd / Math.sqrt(r.length), sd };
}

/** Eigenvalues of a symmetric n × n matrix (row-major), largest first, by cyclic Jacobi. */
export function symEigenvalues(M: ArrayLike<number>, n: number) {
  const A = Float64Array.from(M);
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0,
      diag = 0;
    for (let p = 0; p < n; p++) {
      diag += A[p * n + p] ** 2;
      for (let q = p + 1; q < n; q++) off += A[p * n + q] ** 2;
    }
    if (off <= 1e-30 * diag) break;
    for (let p = 0; p < n; p++)
      for (let q = p + 1; q < n; q++) {
        const apq = A[p * n + q];
        if (apq === 0) continue;
        const theta = (A[q * n + q] - A[p * n + p]) / (2 * apq);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1),
          s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = A[k * n + p],
            akq = A[k * n + q];
          A[k * n + p] = c * akp - s * akq;
          A[k * n + q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = A[p * n + k],
            aqk = A[q * n + k];
          A[p * n + k] = c * apk - s * aqk;
          A[q * n + k] = s * apk + c * aqk;
        }
      }
  }
  return Array.from({ length: n }, (_, i) => A[i * n + i]).sort((a, b) => b - a);
}
