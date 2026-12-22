import { describe, it } from "vitest";
import { generalModel } from "../src/widthfield/general/solve_model";
import type { V3 } from "../src/widthfield/outline";
import { mean, SIGMA } from "./harness/band";
import type { RunResult, ViewParts } from "./harness/band";
import { sceneSetup } from "./harness/general_setup";
import { lostKeys } from "./harness/lost_trials";
import { OUT, readStore, runStudy, store } from "./harness/study";
import { invalid, ratioOfMeans, scoreViews, TEST } from "./harness/views";
import {
  averagedStart,
  fixedSettings,
  legKey,
  QUICK,
  scene,
  SCENE,
  SPECS,
  sumKey,
} from "./harness/views_runs";
import type { AvgStart, RunSummary } from "./harness/views_runs";

/**
 * Restarting a solve from an averaged field (`docs/plans/averaged-restart.md`): step 0 and the
 * comparisons. Scores at today's code into WF_OUT. Reads, never writes, the stores named below;
 * never reads score keys from the views-t3 store (those are scores made before the outline fixes).
 *
 * WF_STUDY=avg-restart, VIEWS_SCENE=T3. AR_MEMBERS (views-t3), AR_S (the S0–S3 store),
 * AR_P64 (the P64a rerun's store), AR_A (the A16/A64 store). A store or run that is missing
 * skips the comparisons that need it, with a log line.
 */

const RUN = (process.env.WF_STUDY ?? "").split(/[,\s]+/).includes("avg-restart");
const MEMBERS = process.env.AR_MEMBERS ?? "out/width-field/views-t3";
const S_SRC = process.env.AR_S ?? "out/width-field/view-sets-2b";
const P64_SRC = process.env.AR_P64 ?? "out/width-field/views-t3-fix3";
const A_SRC = process.env.AR_A ?? "out/width-field/avg-restart";
/** The floor on the S runs' sd in log: stage D's run scatter of 16-view runs on T3. */
const SD_FLOOR = 0.078;
/** An end within this of the start on T, with fewer accepted steps than STALL_STEPS, is a stall. */
const STALL_REL = 0.01;
const STALL_STEPS = 3;

const dirsOf = (run: string) => {
  const s = SPECS[run];
  if ("r" in s) throw new Error(`${run} has no fixed views`);
  return s;
};

function analysis() {
  if (SCENE !== "T3" || QUICK) throw new Error("needs VIEWS_SCENE=T3 and VIEWS_QUICK unset");
  const sc = scene();
  const { meshes, samples, A } = sceneSetup(sc);
  const M = generalModel({ surfaces: sc.surfaces, meshes, basis: A, sigma: SIGMA });
  const T = TEST;
  const onT = (name: string, c: Float64Array, from?: ReturnType<typeof readStore>) =>
    scoreViews(`${name} T`, M, c, T, 16, { from });
  const avgSpec = (dirsOf("A16") as { start?: AvgStart }).start!;
  const members = readStore(MEMBERS);

  // step 0: T3's averaging ratio, and the start's validity on both solve sets (today's code)
  const avg = averagedStart({ ...avgSpec, src: MEMBERS });
  store.log(`step 0: M16 is the ${avg.note}`);
  const mem = avgSpec.means.map((n) => {
    const s = members.get<RunSummary>(sumKey(n))!;
    return { n, c: Float64Array.from(s.c) };
  });
  const memT = mem.map((m) => onT(m.n, m.c));
  const m16T = onT("M16", avg.c);
  const memMean: (ViewParts | null)[] = T.map((_, j) =>
    memT.every((v) => v[j]) ? ({ ...memT[0][j]!, tv: mean(memT.map((v) => v[j]!.tv)) } as ViewParts) : null,
  );
  store.log(
    `step 0: invalid on T: M16 [${invalid(m16T).join(", ")}]; ` +
      mem.map((m, i) => `${m.n} [${invalid(memT[i]).join(", ")}]`).join("; "),
  );
  ratioOfMeans("step 0: M16 against its members' per-view mean on T", memMean, m16T);
  for (const run of ["A16", "A64"]) {
    const bad = invalid(scoreViews(`M16 on ${run}'s solve views`, M, avg.c, dirsOf(run).dirs as V3[]));
    store.log(
      `step 0: M16 on ${run}'s solve views: ${bad.length ? `INVALID on [${bad.join(", ")}]` : "valid on all"}`,
    );
  }

  // the other runs, where their stores have them
  const summary = (src: string, run: string) => {
    const s = readStore(src).get<RunSummary>(sumKey(run));
    if (!s) store.log(`no summary of ${run} in ${src}; comparisons with it skipped`);
    return s;
  };
  const S = ["S0", "S1", "S2", "S3"].flatMap((n) => {
    const s = summary(S_SRC, n);
    return s ? [{ n, v: onT(n, Float64Array.from(s.c), readStore(S_SRC)) }] : [];
  });
  const p64 = summary(P64_SRC, "P64a");
  const p64T = p64 ? onT("P64a rerun", Float64Array.from(p64.c), readStore(P64_SRC)) : undefined;
  if (p64T) ratioOfMeans("M16 against the P64a rerun on T", p64T, m16T);
  for (const x of S) ratioOfMeans(`M16 against ${x.n} on T`, x.v, m16T);

  const aStore = readStore(A_SRC),
    lost = lostKeys(A_SRC);
  for (const run of ["A16", "A64"]) {
    const s = summary(A_SRC, run);
    if (!s) continue;
    const c = Float64Array.from(s.c);
    const v = onT(`${run} chosen`, c, aStore);
    store.log(
      `${run}: chosen ${s.chosen} (leg ends only); with its start too: ${s.withStart?.chosen ?? "-"}`,
    );
    const r16 = ratioOfMeans(`${run} against M16 on T`, m16T, v);
    // per leg: accepted steps and lost trials, to tell a stall from a result
    const spec = dirsOf(run);
    const set = fixedSettings(spec.dirs, spec.lambda);
    const legs = ["b3", "r1", "r2", "r3"].flatMap((name) => {
      const key = legKey(run, name, spec.dirs, set);
      const r = aStore.get<RunResult>(key);
      return r ? [{ name, r, lost: lost.filter((k) => k.startsWith(`${key}.lost`)).length }] : [];
    });
    store.log(
      `${run} legs: ` +
        legs
          .map(({ name, r, lost: l }) => `${name} ${r.stop}, ${r.iterations} accepted, ${l} lost trials`)
          .join("; "),
    );
    const steps = legs.reduce((x, l) => x + l.r.iterations, 0);
    if (Math.abs(r16.r - 1) < STALL_REL && steps < STALL_STEPS)
      store.log(`${run}: STALL: within ${STALL_REL * 100}% of M16 after ${steps} accepted steps`);
    if (run === "A64" && p64T) ratioOfMeans("A64 against the P64a rerun on T (description)", p64T, v);
    if (run === "A16" && S.length) {
      const common = T.map((_, j) => j).filter((j) => v[j] && S.every((x) => x.v[j]));
      const e = (u: (ViewParts | null)[]) => Math.log(mean(common.map((j) => u[j]!.tv)));
      const ls = S.map((x) => e(x.v)),
        m = mean(ls);
      const sd = S.length > 1 ? Math.sqrt(ls.reduce((a, x) => a + (x - m) ** 2, 0) / (S.length - 1)) : 0;
      const use = Math.max(sd, SD_FLOOR),
        d = e(v) - m;
      const verdict = d < -2 * use ? "better" : d > 2 * use ? "worse" : "no different";
      store.log(
        `A16 against ${S.map((x) => x.n).join(", ")} over ${common.length} T views: log ratio to their mean ${d.toFixed(4)}, ` +
          `their sd ${sd.toFixed(4)} (used ${use.toFixed(4)}${use > sd ? ", the floor" : ""}): ${verdict}`,
      );
    }
    // where the end went: width-space RMS to M16 and to each member
    const rms = (a: Float64Array, b: Float64Array) => {
      let ss = 0,
        ws = 0;
      for (let k = 0; k < samples.n; k++) {
        const { ids, w } = A.weights([samples.p[3 * k], samples.p[3 * k + 1], samples.p[3 * k + 2]]);
        let d = 0;
        for (let i = 0; i < ids.length; i++) d += (a[ids[i]] - b[ids[i]]) * w[i];
        ss += samples.w[k] * d * d;
        ws += samples.w[k];
      }
      return Math.sqrt(ss / ws);
    };
    store.log(
      `${run}: width RMS to M16 ${rms(c, avg.c).toFixed(4)} px; to the members ` +
        mem.map((m) => `${m.n} ${rms(c, m.c).toFixed(4)}`).join(", ") +
        ` px; M16 to the members ` +
        mem.map((m) => `${m.n} ${rms(avg.c, m.c).toFixed(4)}`).join(", ") +
        " px",
    );
  }
}

describe.skipIf(!RUN)("averaged restart (WF_STUDY=avg-restart)", () => {
  it("scores the mean of T3's P16 fields and compares solves from it", () => {
    if (!OUT) throw new Error("needs WF_OUT");
    runStudy(analysis);
  }, 43_200_000);
});
