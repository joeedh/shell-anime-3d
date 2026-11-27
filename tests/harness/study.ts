import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "fs";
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

/** Runs a study body, logging a clean stop when the time budget runs out. */
export function runStudy(body: () => void) {
  if (OUT) mkdirSync(OUT, { recursive: true });
  store.log(`start (budget ${process.env.WF_BUDGET_MIN ?? "none"} min)`);
  try {
    body();
    store.log("done");
  } catch (e) {
    if (!(e instanceof BudgetReached)) throw e;
    store.log(`stopped: the ${process.env.WF_BUDGET_MIN} min budget is used up; rerun to resume`);
  }
}

export type SolveArgs = Partial<SolveOptions> & Pick<SolveOptions, "L" | "lambda">;

/** A solve as a resumable unit: the finished coefficients, or continued from its last check. */
export function cachedSolve(key: string, problem: SolveProblem, opt: SolveArgs) {
  const done = store.get<{ coeffs: number[]; info: string }>(key);
  if (done) return { coeffs: Float64Array.from(done.coeffs), info: `${done.info} (finished earlier)` };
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
      },
    },
  });
  // relative E change over the last 10 accepted steps, to judge convergence at the cap
  const hs = r.history;
  const dE10 = hs.length > 10 ? (hs.at(-11)!.E - hs.at(-1)!.E) / hs.at(-1)!.E : NaN;
  const info =
    `${r.iterations} steps, ${r.stop}, ΔE/E over last 10 ${dE10.toExponential(1)}, ${r.dropped.length} dropped, ` +
    `solve TV ${fmt(r.tv)} at N ${Math.min(...r.Ns)}–${Math.max(...r.Ns)}, ` +
    `${((performance.now() - t0) / 60000).toFixed(1)} min` +
    (resume ? " since resuming" : "");
  store.put(key, { coeffs: Array.from(r.coeffs), info });
  return { coeffs: r.coeffs, info };
}

/** compareFields one view at a time, each view a resumable unit. */
export function cachedCompare(key: string, shape: RadialShape, fields: WidthField[], views: OrthoView[], N: number) {
  const perView: number[][] = fields.map(() => []);
  const kept: number[] = [];
  for (const [i, view] of views.entries()) {
    const k = `${key}.v${i}`;
    let r = store.get<{ valid: boolean; tvs: number[] }>(k);
    if (!r) {
      const c = compareFields(shape, fields, [view], EVAL, N);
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

/** Mean per-view ratio of field k to field 0 (the reference), with its standard error. */
export function paired(perView: number[][], k: number) {
  return pairedRatios(perView[k].map((v, i) => v / perView[0][i]));
}

export function pairedRatios(r: number[]) {
  const mean = r.reduce((a, b) => a + b) / r.length;
  const sd = Math.sqrt(r.reduce((a, b) => a + (b - mean) ** 2, 0) / (r.length - 1));
  return { mean, se: sd / Math.sqrt(r.length), sd };
}
