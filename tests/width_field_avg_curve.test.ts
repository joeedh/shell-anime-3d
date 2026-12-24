import { execSync } from "node:child_process";
import { describe, it } from "vitest";
import { quadForm } from "../src/widthfield/general/smoothness";
import { generalModel } from "../src/widthfield/general/solve_model";
import { digest, mean, SIGMA } from "./harness/band";
import type { ViewParts } from "./harness/band";
import { sceneSetup } from "./harness/general_setup";
import { cachedR } from "./harness/smoothness";
import { OUT, readStore, runStudy, store } from "./harness/study";
import { invalid, ratioOfMeans, scoreViews, TEST } from "./harness/views";
import { averagedStart, PAINT, QUICK, scene, SCENE, sumKey } from "./harness/views_runs";
import type { RunSummary } from "./harness/views_runs";

/**
 * How much averaging gives, and why (`docs/plans/averaging-curve.md`): T scores of every subset
 * mean of T3's four P16 fields, of each member pulled toward the paint, and of M16 pushed to its
 * members' variance; then pair distances, the quadratic model's checks and the shrinkage parabolas.
 *
 * WF_STUDY=avg-curve, VIEWS_SCENE=T3, WF_OUT. AC_MEMBERS (views-t3). AC_FROM: comma-separated
 * stores to read scores from (the parts, avg-restart-analysis-2, smoothness-0). AC_PART=i/n scores
 * every n-th new field from i and stops; without it, it scores what is missing and analyses.
 */

const RUN = (process.env.WF_STUDY ?? "").split(/[,\s]+/).includes("avg-curve");
const MEMBERS = process.env.AC_MEMBERS ?? "out/width-field/views-t3";
const FROM = (process.env.AC_FROM ?? "").split(",").filter(Boolean);
const PART = process.env.AC_PART;
const NAMES = ["P16a", "P16b", "P16c", "P16d"];
/** M16's digest and the step-0 T scores (`smoothness-penalty.md`), asserted before anything is read from them. */
const M16_DIGEST = "83485a4c-288";
const KNOWN_T: Record<string, number> = {
  M16: 5.1896,
  P16a: 6.2893,
  P16b: 5.9942,
  P16c: 5.9049,
  P16d: 5.4016,
  paint: 7.8844,
};
const SHRINK = [0.5, 0.8];

/** Subsets of 0..n−1 with k elements, in lexicographic order. */
function subsets(n: number, k: number): number[][] {
  if (k === 0) return [[]];
  const out: number[][] = [];
  for (let i = 0; i < n; i++)
    for (const s of subsets(n - i - 1, k - 1)) out.push([i, ...s.map((j) => j + i + 1)]);
  return out;
}

/** Least-squares parabola a + b s + c s² through the points; its minimum on [0, 1.5] and the residual RMS. */
function parabola(s: number[], e: number[]) {
  // normal equations for [a, b, c]
  const A = [0, 1, 2].map((r) => [0, 1, 2].map((c) => s.reduce((x, v) => x + v ** (r + c), 0)));
  const y = [0, 1, 2].map((r) => s.reduce((x, v, i) => x + v ** r * e[i], 0));
  // Gaussian elimination, 3 × 3
  for (let i = 0; i < 3; i++)
    for (let j = i + 1; j < 3; j++) {
      const f = A[j][i] / A[i][i];
      for (let k = i; k < 3; k++) A[j][k] -= f * A[i][k];
      y[j] -= f * y[i];
    }
  const q = [0, 0, 0];
  for (let i = 2; i >= 0; i--)
    q[i] = (y[i] - A[i].slice(i + 1).reduce((x, v, k) => x + v * q[i + 1 + k], 0)) / A[i][i];
  const at = (t: number) => q[0] + q[1] * t + q[2] * t * t;
  const vertex = q[2] > 0 ? -q[1] / (2 * q[2]) : NaN;
  const sStar = Number.isFinite(vertex) ? Math.min(1.5, Math.max(0, vertex)) : at(0) < at(1.5) ? 0 : 1.5;
  const res = Math.sqrt(mean(s.map((v, i) => (at(v) - e[i]) ** 2)));
  return { sStar, eStar: at(sStar), res, q };
}

function study() {
  if (SCENE !== "T3" || QUICK) throw new Error("needs VIEWS_SCENE=T3 and VIEWS_QUICK unset");
  let commit = "?";
  try {
    commit = execSync("git rev-parse --short HEAD").toString().trim();
  } catch {
    // not a git checkout
  }
  store.log(`avg-curve at ${commit}; reading scores from ${FROM.join(", ") || "nothing"}`);
  const sc = scene();
  const { meshes, parts, samples, A } = sceneSetup(sc);
  const M = generalModel({ surfaces: sc.surfaces, meshes, basis: A, sigma: SIGMA });
  const from = FROM.map((d) => readStore(d));
  const R0 = cachedR(A, parts, sc.surfaces, samples, "D0");
  const onT = (name: string, c: Float64Array, readOnly = false) =>
    scoreViews(`${name} T`, M, c, TEST, 16, { from, readOnly });

  // the members, M16 and the paint: read, never rescored, and checked against step 0
  const src = readStore(MEMBERS);
  const mem = NAMES.map((n) => {
    const s = src.get<RunSummary>(sumKey(n));
    if (!s) throw new Error(`no summary of ${n} in ${MEMBERS}`);
    return Float64Array.from(s.c);
  });
  const m16 = averagedStart({ means: NAMES, src: MEMBERS }).c;
  if (digest(m16) !== M16_DIGEST) throw new Error(`M16's digest is ${digest(m16)}, not ${M16_DIGEST}`);
  const paint = A.fit(() => PAINT);
  const lerp = (a: Float64Array, b: Float64Array, s: number) => a.map((x, i) => x + s * (b[i] - x));

  // the new fields, in a fixed order (AC_PART splits by index)
  const sub = (ix: number[]) => {
    const c = new Float64Array(A.P);
    for (const i of ix) for (let j = 0; j < c.length; j++) c[j] += mem[i][j] / ix.length;
    return c;
  };
  const t = Math.sqrt(mean(mem.map((c) => quadForm(R0, c))) / quadForm(R0, m16));
  const fields: { n: string; c: Float64Array }[] = [
    ...[2, 3].flatMap((k) =>
      subsets(4, k).map((ix) => ({ n: ix.map((i) => NAMES[i]).join("+"), c: sub(ix) })),
    ),
    ...NAMES.flatMap((n, i) => SHRINK.map((s) => ({ n: `${n} s${s}`, c: lerp(paint, mem[i], s) }))),
    { n: `M16 t${t.toFixed(3)}`, c: lerp(paint, m16, t) },
  ];
  if (PART) {
    const [i, n] = PART.split("/").map(Number);
    if (!(n > 0 && i >= 0 && i < n)) throw new Error(`AC_PART must be i/n, not ${PART}`);
    const mine = fields.filter((_, k) => k % n === i);
    store.log(`part ${PART}: ${mine.map((f) => f.n).join(", ")}`);
    for (const f of mine) onT(f.n, f.c);
    return;
  }

  const T: Record<string, (ViewParts | null)[]> = {};
  NAMES.forEach((n, i) => (T[n] = onT(n, mem[i], true)));
  T.M16 = onT("M16", m16, true);
  T.paint = onT("paint", paint, true);
  for (const [n, e] of Object.entries(KNOWN_T)) {
    const got = mean(T[n].flatMap((p) => (p ? [p.tv] : [])));
    if (Math.abs(got - e) > 1e-3) throw new Error(`${n}: T ${got} here, ${e} in step 0`);
  }
  for (const f of fields) T[f.n] = onT(f.n, f.c);
  const all = [
    ...NAMES.map((n, i) => ({ n, c: mem[i] })),
    { n: "M16", c: m16 },
    { n: "paint", c: paint },
    ...fields,
  ];
  for (const f of all) {
    let s = 0,
      W = 0;
    for (let k = 0; k < samples.n; k++) {
      const { ids, w } = A.weights([samples.p[3 * k], samples.p[3 * k + 1], samples.p[3 * k + 2]]);
      let x = 0;
      for (let i = 0; i < ids.length; i++) x += f.c[ids[i]] * w[i];
      s += samples.w[k] * x;
      W += samples.w[k];
    }
    store.log(
      `${f.n}: invalid on T [${invalid(T[f.n]).join(", ")}], D0 ${quadForm(R0, f.c).toExponential(4)}, ` +
        `mean width − ${PAINT} ${(s / W - PAINT).toFixed(4)} px`,
    );
  }

  // every E below is the mean over the views valid in every field
  const common = TEST.map((_, j) => j).filter((j) => all.every((f) => T[f.n][j]));
  const E = (n: string) => mean(common.map((j) => T[n][j]!.tv));
  const noBig = common.filter((j) => j !== 38 && j !== 25);
  const Et = (n: string) => mean(noBig.map((j) => T[n][j]!.tv));
  store.log(`analysis over ${common.length} of ${TEST.length} T views (valid in all ${all.length} fields)`);
  const key = (ix: number[]) => ix.map((i) => NAMES[i]).join("+");
  const Ek = (k: number, ix = [0, 1, 2, 3]) =>
    mean(
      subsets(ix.length, k).map((s) =>
        k === 4 ? E("M16") : k === 1 ? E(NAMES[ix[s[0]]]) : E(key(s.map((q) => ix[q]))),
      ),
    );

  // the k-curve against the quadratic curve fixed by E_1 and E_4
  const e1 = Ek(1),
    e4 = E("M16");
  const b = ((e1 - e4) * 4) / 3,
    a = e1 - b;
  for (const k of [1, 2, 3, 4]) {
    const vals = subsets(4, k).map((s) => (k === 4 ? e4 : k === 1 ? E(NAMES[s[0]]) : E(key(s))));
    store.log(
      `k = ${k}: mean ${mean(vals).toFixed(4)} (range ${Math.min(...vals).toFixed(4)}–${Math.max(...vals).toFixed(4)}), ` +
        `quadratic ${(a + b / k).toFixed(4)}, ratio to k = 1 ${(mean(vals) / e1).toFixed(4)}`,
    );
  }
  store.log(
    `quadratic limit E_∞ ${a.toFixed(4)} (${(a / e4).toFixed(4)} of M16); predicted E_8 ${(a + b / 8).toFixed(4)}`,
  );

  // pair distances d² = 2(E_i + E_j) − 4E_ij, and the model's predictions of the triples and M16
  const d2 = (i: number, j: number) => 2 * (E(NAMES[i]) + E(NAMES[j])) - 4 * E(key([i, j]));
  store.log(
    "pair distances d² (E's metric): " +
      subsets(4, 2)
        .map(([i, j]) => `${NAMES[i]}–${NAMES[j]} ${d2(i, j).toFixed(4)}`)
        .join(", "),
  );
  const predict = (ix: number[]) =>
    mean(ix.map((i) => E(NAMES[i]))) -
    subsets(ix.length, 2).reduce((x, [p, q]) => x + d2(ix[p], ix[q]), 0) / ix.length ** 2;
  for (const ix of [...subsets(4, 3), [0, 1, 2, 3]]) {
    const n = ix.length === 4 ? "M16" : key(ix);
    const p = predict(ix);
    store.log(
      `model check ${n}: predicted ${p.toFixed(4)}, scored ${E(n).toFixed(4)} (${((E(n) / p - 1) * 100).toFixed(2)}%)`,
    );
  }
  // leave one member out: the quadratic limit from that triple and its three singles
  for (let o = 0; o < 4; o++) {
    const ix = [0, 1, 2, 3].filter((i) => i !== o);
    const m1 = mean(ix.map((i) => E(NAMES[i]))),
      m3 = E(key(ix));
    const aa = (3 * m3 - m1) / 2;
    store.log(
      `without ${NAMES[o]}: E_1 ${m1.toFixed(4)}, E_3 ${m3.toFixed(4)}, quadratic limit ${aa.toFixed(4)} (${(aa / m3).toFixed(4)} of the triple)`,
    );
  }

  // shrinkage: a parabola per member through s = 0, 0.5, 0.8, 1, and the pooled best-shrink ratio
  const ss = [0, ...SHRINK, 1];
  const best: number[] = [],
    bestT: number[] = [];
  NAMES.forEach((n) => {
    const names = ["paint", ...SHRINK.map((s) => `${n} s${s}`), n];
    const p = parabola(ss, names.map(E)),
      pt = parabola(ss, names.map(Et));
    best.push(p.eStar);
    bestT.push(pt.eStar);
    store.log(
      `shrink ${n}: E at s = ${ss.join(", ")}: ${names.map((x) => E(x).toFixed(4)).join(", ")}; ` +
        `parabola minimum s* ${p.sStar.toFixed(3)}, E(s*) ${p.eStar.toFixed(4)} (residual ${p.res.toFixed(4)}); ` +
        `without views 38, 25: s* ${pt.sStar.toFixed(3)}`,
    );
    for (const s of SHRINK) {
      ratioOfMeans(`${n} s${s} against ${n}`, T[n], T[`${n} s${s}`]);
      ratioOfMeans(`${n} s${s} against M16`, T.M16, T[`${n} s${s}`]);
    }
  });
  const pooled = (xs: number[], ref: (n: string) => number) =>
    xs.reduce((x, y) => x + y, 0) / NAMES.reduce((x, n) => x + ref(n), 0);
  const G = pooled(best, E),
    Gt = pooled(bestT, Et);
  const m16r = e4 / e1,
    m16rt = Et("M16") / mean(NAMES.map(Et));
  // the best measured shrink per member, for comparison with the parabola's
  const measured = NAMES.map((n) => Math.min(...[...SHRINK.map((s) => `${n} s${s}`), n].map(E)));
  store.log(
    `shrinkage G (pooled best-shrink E over the members' E) ${G.toFixed(4)}, without views 38, 25 ${Gt.toFixed(4)}; ` +
      `best measured point ${pooled(measured, E).toFixed(4)}; M16 ${m16r.toFixed(4)}, without views 38, 25 ${m16rt.toFixed(4)}: ` +
      (G <= 0.92
        ? "a pull toward the paint gives most of the gain"
        : G >= 0.97
          ? "the gain is cancellation"
          : "both"),
  );
  for (let o = 0; o < 4; o++) {
    const keep = [0, 1, 2, 3].filter((i) => i !== o);
    const g = keep.reduce((x, i) => x + best[i], 0) / keep.reduce((x, i) => x + E(NAMES[i]), 0);
    store.log(`shrinkage G without ${NAMES[o]}: ${g.toFixed(4)}`);
  }

  // amplitude: M16 at its members' variance
  const inf = fields.at(-1)!.n;
  ratioOfMeans(`${inf} against M16`, T.M16, T[inf]);
  const memMean = TEST.map((_, j) =>
    NAMES.every((n) => T[n][j])
      ? ({ ...T[NAMES[0]][j]!, tv: mean(NAMES.map((n) => T[n][j]!.tv)) } as ViewParts)
      : null,
  );
  ratioOfMeans(`${inf} against the members' per-view mean`, memMean, T[inf]);
}

describe.skipIf(!RUN)("averaging curve (WF_STUDY=avg-curve)", () => {
  it("scores subset means and shrunk members of T3's P16 fields", () => {
    if (!OUT) throw new Error("needs WF_OUT");
    runStudy(study);
  }, 43_200_000);
});
