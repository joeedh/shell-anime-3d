import { describe, it } from "vitest";
import { basisWidth } from "../src/widthfield/general/width";
import { arcPoint, matchCorners } from "../src/widthfield/general/arcs";
import { generatorAt } from "../src/widthfield/general/contour";
import type { Arc } from "../src/widthfield/general/arcs";
import { GeneralOutline } from "../src/widthfield/general/model";
import type { ViewOutline } from "../src/widthfield/general/model";
import { AmbientBasis } from "../src/widthfield/ambient";
import { earScene, fingersScene } from "../src/widthfield/general/shapes";
import { orthoView } from "../src/widthfield/outline";
import type { OrthoView } from "../src/widthfield/outline";
import { hemisphereViews } from "../src/widthfield/views";
import { SIGMA } from "./harness/band";
import type { RunResult } from "./harness/band";
import { generalOutlineFigure } from "./harness/general_figures";
import { sceneSetup } from "./harness/general_setup";
import { OUT, readStore, runStudy, store } from "./harness/study";

/**
 * The validity edge behind T4's LM stall (`docs/plans/width-field-coupling.md`, Results): every
 * LM trial from B60 loses view 3, 9 or 10 to "arc ends without a matching start", and
 * Π₆₀(B30), 0.0036 px from B60 at most, is invalid on view 9.
 *
 * Along c(s) = B60 + s·(Π₆₀(B30) − B60), bisect s to the edge of view 9's validity and log
 * the outline on both sides: every open arc's ends, the unmatched end and its nearest start,
 * and the corners, with an outline figure each side.
 *
 * WF_STUDY=coupling-edge; WF_COUPLING (required) is the coupling study's store, read only;
 * WF_OUT (required) for this run's log and figures. VIEWS overrides the views (default 9).
 * SWEEP=n instead sweeps s ∈ [0, 1] in n steps: E, validity (dense check off and on), arcs.
 * LOST=key (e.g. T4-p8-R60-1.lost1.0, written by the trial log) instead takes c(s) along that
 * lost LM trial, from the step's start to the trial, and its lost views unless VIEWS is set.
 * NEAR=x,y picks where loop vertices are listed; by default, at the invalid side's unmatched ends.
 */

const RUN = (process.env.WF_STUDY ?? "").split(/[,\s]+/).includes("coupling-edge");

function edge() {
  const src = process.env.WF_COUPLING;
  if (!src) throw new Error("needs WF_COUPLING (the coupling study's WF_OUT)");
  const cs = readStore(src);
  const lostKey = process.env.LOST;
  // a lost key names its scene and stage (T3-p8-B30.lost0.0); B30 and B30b are h = 30 fields
  const [, tag, stage] = /^(T\d)-p\d+-([^.]+)\./.exec(lostKey ?? "T4-p8-R60.") ?? [];
  const sc = [earScene(), fingersScene()].find((x) => x.name.split(" ")[0] === tag);
  if (!sc) throw new Error(`${lostKey}: no scene ${tag}`);
  const pk = "T4-p8";
  // c(0) and c(1): a lost trial's start and trial point, or B60 and Π₆₀(B30)
  let B60: Float64Array, Pi: Float64Array;
  let lost: { start: number[]; c: number[]; views: number[] } | undefined;
  if (lostKey) {
    lost = cs.get<{ start: number[]; c: number[]; views: number[] }>(lostKey);
    if (!lost) throw new Error(`${lostKey} is not in ${src}`);
    B60 = Float64Array.from(lost.start);
    Pi = Float64Array.from(lost.c);
    store.log(`${lostKey}: the step from its start to the trial, lost views ${lost.views.join(", ")}`);
  } else {
    const rounds = [1, 2, 3, 4].map((k) => cs.get<RunResult>(`${pk}-R60-${k}`)).filter((r) => r);
    const fit = cs.get<{ free: number[]; banded: number[] }>(`${pk}-fit`);
    if (!rounds.length || !fit) throw new Error(`${pk}: R60 or the fit is not in ${src}`);
    B60 = Float64Array.from(rounds.at(-1)!.coeffs);
    Pi = Float64Array.from(fit.banded);
  }
  const { meshes, samples, A: A60 } = sceneSetup(sc);
  const A = stage.startsWith("B30") ? new AmbientBasis(samples, 30) : A60;
  if (B60.length !== A.P) throw new Error(`${lostKey}: ${B60.length} coefficients, the basis has ${A.P}`);
  const views = hemisphereViews(16).map((d) => orthoView(d));
  const at = (s: number) => {
    const c = B60.map((v, i) => v + s * (Pi[i] - v));
    return new GeneralOutline(sc.surfaces, meshes, basisWidth(A, c));
  };
  // with denseCheck off, as LM's warm start builds it
  const outline = (s: number, v: number) =>
    at(s).view(views[v], { denseCheck: false, sigma: SIGMA, traceTails: true });
  const vs = process.env.VIEWS ? process.env.VIEWS.split(",").map(Number) : (lost?.views ?? [9]);
  // SWEEP=n: E, validity and arc count at n + 1 points of s ∈ [0, 1], dense check off and on
  const nSweep = Number(process.env.SWEEP ?? 0);
  for (const v of nSweep > 0 ? vs : []) {
    let prev: number | undefined,
      worst = 0,
      invalid = 0;
    for (let k = 0; k <= nSweep; k++) {
      const s = k / nSweep;
      const f = at(s);
      const off = f.view(views[v], { denseCheck: false, sigma: SIGMA }),
        on = f.view(views[v], { denseCheck: true, sigma: SIGMA });
      const E = off.valid && off.blur ? off.blur.tv : NaN;
      if (!off.valid || !on.valid) invalid++;
      if (prev !== undefined && Number.isFinite(E)) worst = Math.max(worst, Math.abs(E - prev) / prev);
      if (Number.isFinite(E)) prev = E;
      store.log(
        `view ${v} sweep s ${s.toFixed(4)}: E ${E.toPrecision(9)}, ${off.arcs.length} arcs, ` +
          `${off.corners.length} corners; dense check off ${off.valid ? "valid" : off.reason}, ` +
          `on ${on.valid ? "valid" : on.reason}`,
      );
    }
    store.log(
      `view ${v} sweep: ${invalid} of ${nSweep + 1} invalid; largest jump between neighbours ${(worst * 100).toFixed(4)}%`,
    );
  }
  for (const v of nSweep > 0 ? [] : vs) {
    const o0 = outline(0, v),
      o1 = outline(1, v);
    store.log(`view ${v}: s = 0 ${o0.valid ? "valid" : o0.reason}; s = 1 ${o1.valid ? "valid" : o1.reason}`);
    if (o0.valid === o1.valid) continue;
    let lo = 0,
      hi = 1;
    for (let k = 0; k < 40; k++) {
      const m = (lo + hi) / 2;
      if (outline(m, v).valid === o0.valid) lo = m;
      else hi = m;
    }
    store.log(`view ${v}: the edge is at s ≈ ${lo.toPrecision(12)} (bracket ${(hi - lo).toExponential(1)})`);
    const sides = [
      ["before", lo, outline(lo, v)],
      ["after", hi, outline(hi, v)],
    ] as const;
    // where to list loop vertices: NEAR, else the invalid side's unmatched ends
    const bad = sides.find((x) => !x[2].valid)![2];
    const near: [number, number][] = process.env.NEAR
      ? [process.env.NEAR.split(",").map(Number) as [number, number]]
      : unmatchedEnds(bad);
    for (const [name, s, o] of sides) {
      describeOutline(`view ${v} ${name} (s ${s.toPrecision(12)})`, o, at(s), views[v], near);
      generalOutlineFigure(
        `${OUT}/fig/${tag}-edge${lostKey ? `-${lostKey}` : ""}-view${v}-${name}`,
        `${tag} view ${v}, ${name} the validity edge (s = ${s.toPrecision(6)})`,
        sc.surfaces,
        at(s).width,
        views[v],
        o,
        sc.extent,
      );
    }
  }
}

const fmtQ = (q: [number, number]) => `(${q[0].toFixed(5)}, ${q[1].toFixed(5)})`;

/**
 * Traced loop segments whose chord does not follow the generator: |t·u| below 0.3 at either
 * end (t the generator's unit tangent, u the unit chord), or a chord that reverses the previous
 * one (u·u_prev < 0: a zigzag through a single stray vertex, T4 view 3 at 5c6b161).
 */
function loopHealth(tag: string, o: ViewOutline, f: GeneralOutline, view: OrthoView) {
  for (const [li, l] of o.loops.entries()) {
    const tangent = (p: readonly number[]) => {
      const G = generatorAt(f.surfaces[l.surface], f.width, view.d, l.sigma, p as [number, number, number]);
      const a = [G.F[1], G.F[2], G.F[3]],
        b = G.grad;
      const t = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const tl = Math.hypot(t[0], t[1], t[2]);
      return t.map((x) => x / tl);
    };
    const ts = l.p.map(tangent);
    let bad = 0;
    const n = l.p.length;
    for (let i = 0; i < n; i++) {
      const a = l.p[i],
        b = l.p[(i + 1) % n];
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const L = Math.hypot(d[0], d[1], d[2]);
      const ca = Math.abs(ts[i][0] * d[0] + ts[i][1] * d[1] + ts[i][2] * d[2]) / L,
        cb = Math.abs(ts[(i + 1) % n][0] * d[0] + ts[(i + 1) % n][1] * d[1] + ts[(i + 1) % n][2] * d[2]) / L;
      const pa = l.p[(i - 1 + n) % n];
      const dp = [a[0] - pa[0], a[1] - pa[1], a[2] - pa[2]];
      const rev = (dp[0] * d[0] + dp[1] * d[1] + dp[2] * d[2]) / (Math.hypot(dp[0], dp[1], dp[2]) * L);
      if (Math.min(ca, cb) >= 0.3 && rev >= 0) continue;
      if (bad++ >= 20) continue;
      const qa = [
          a[0] * view.e1[0] + a[1] * view.e1[1] + a[2] * view.e1[2],
          a[0] * view.e2[0] + a[1] * view.e2[1] + a[2] * view.e2[2],
        ],
        qb = [
          b[0] * view.e1[0] + b[1] * view.e1[1] + b[2] * view.e1[2],
          b[0] * view.e2[0] + b[1] * view.e2[1] + b[2] * view.e2[2],
        ];
      store.log(
        `${tag}: loop ${li} segment ${i}→${(i + 1) % n}: L ${L.toExponential(3)}, projected chord ${Math.hypot(qb[0] - qa[0], qb[1] - qa[1]).toExponential(3)}, ` +
          `|t·u| ${ca.toExponential(2)}, ${cb.toExponential(2)}, u·u_prev ${rev.toFixed(3)}; p ${a.map((x) => x.toFixed(5)).join(", ")} → ${b.map((x) => x.toFixed(5)).join(", ")}`,
      );
    }
    store.log(`${tag}: loop ${li}: ${bad} of ${n} segments with |t·u| < 0.3 at an end or reversing`);
  }
}

/** The ends of open arcs that are more than 1e-6 px from every open arc's start. */
function unmatchedEnds(o: ViewOutline): [number, number][] {
  const open = o.arcs.filter((a) => !a.closed);
  return open
    .map((a) => a.pts[a.pts.length - 1].q)
    .filter((e) => open.every((b) => Math.hypot(b.pts[0].q[0] - e[0], b.pts[0].q[1] - e[1]) > 1e-6));
}

/** Every open arc's ends, the ends that match no start, the loop vertices near `near`, the corners. */
function describeOutline(
  tag: string,
  o: ViewOutline,
  f: GeneralOutline,
  view: OrthoView,
  near: [number, number][],
) {
  store.log(
    `${tag}: ${o.valid ? "valid" : `invalid (${o.reason})`}; ${o.arcs.length} arcs, ${o.corners.length} corners, ` +
      `${o.tails} tails (${o.tailsHidden} hidden, ${o.tailMisses.length} missed), ${o.outwardCorners} outward corners`,
  );
  const open = o.arcs.filter((a) => !a.closed);
  const id = (a: Arc) => o.arcs.indexOf(a);
  for (const a of open) {
    const p0 = a.pts[0].q,
      p1 = a.pts[a.pts.length - 1].q;
    store.log(
      `${tag}: arc ${id(a)} (surface ${a.surface}, σ ${a.sigma}): ${a.pts.length} points, length ` +
        `${a.length.toExponential(4)} px, ${fmtQ(p0)} → ${fmtQ(p1)}`,
    );
  }
  for (const a of open) {
    const e = a.pts[a.pts.length - 1].q;
    let bd = Infinity,
      best = -1;
    for (const b of open) {
      const d = Math.hypot(b.pts[0].q[0] - e[0], b.pts[0].q[1] - e[1]);
      if (d < bd) [bd, best] = [d, id(b)];
    }
    if (bd > 1e-6)
      store.log(
        `${tag}: arc ${id(a)}'s end is unmatched; nearest start arc ${best}, ${bd.toExponential(3)} px`,
      );
  }
  // the generator loops, and the discs that reach each open arc's ends (who covers the cut)
  for (const [i, l] of o.loops.entries())
    store.log(`${tag}: loop ${i} (surface ${l.surface}, σ ${l.sigma}): ${l.p.length} points`);
  loopHealth(tag, o, f, view);
  // where each open arc's ends sit on the loops: the nearest loop vertex (by generator point)
  for (const a of open)
    for (const [end, pt] of [
      ["start", a.pts[0]],
      ["end", a.pts[a.pts.length - 1]],
    ] as const) {
      let best = { li: -1, k: -1, d: Infinity };
      for (const [li, l] of o.loops.entries()) {
        if (l.surface !== a.surface || l.sigma !== a.sigma) continue;
        l.p.forEach((p, k) => {
          const d = Math.hypot(p[0] - pt.p[0], p[1] - pt.p[1], p[2] - pt.p[2]);
          if (d < best.d) best = { li, k, d };
        });
      }
      store.log(
        `${tag}: arc ${id(a)} ${end} is nearest loop ${best.li} vertex ${best.k} (${best.d.toExponential(2)})`,
      );
    }
  // swallowtails: positions T on the refined loop (n points), cusps, crossing, corner angle
  for (const t of o.tailInfo ?? [])
    store.log(
      `${tag}: tail on surface ${t.surface} σ ${t.sigma}, refined loop of ${t.n}: cusps ${t.c.map((x) => x.toFixed(4)).join(", ")}, ` +
        `crossing at T ${t.t.map((x) => x.toFixed(4)).join(", ")}, angle ${((t.angle * 180) / Math.PI).toFixed(3)}°; inside ${t.interior.points} points, ${t.interior.kept} kept, least depth ${t.interior.minDepth.toExponential(3)}`,
    );
  for (const line of o.tailTrace ?? []) store.log(`${tag}: findTails: ${line}`);
  for (const m of o.tailMisses)
    store.log(
      `${tag}: missed tail on surface ${m.surface} σ ${m.sigma}: cusps ${m.c.map((x) => x.toFixed(4)).join(", ")}, ` +
        `${m.reason}, gap ${m.gap.toExponential(2)} px`,
    );
  f.union.setView(view);
  for (const a of open)
    for (const [end, pt] of [
      ["start", a.pts[0]],
      ["end", a.pts[a.pts.length - 1]],
    ] as const) {
      const { other, maxima } = f.union.depth(pt.q, { surface: a.surface, p: pt.p });
      const ms = maxima
        .map(
          (m) =>
            `surface ${m.surface} f ${m.f.toExponential(3)} at ${m.p.map((x) => x.toFixed(4)).join(", ")}`,
        )
        .join("; ");
      store.log(
        `${tag}: arc ${id(a)} ${end}, generator point ${pt.p.map((x) => x.toFixed(4)).join(", ")}: ` +
          `other depth ${other.toExponential(3)}; maxima: ${ms}`,
      );
    }
  // the loop vertices near the gap (in view coordinates) and their other depth: a visible
  // stretch with no vertex in it is invisible to the trimming
  const ctx = { surfaces: f.surfaces, width: f.width, view, union: f.union };
  for (const [li, l] of o.loops.entries())
    l.p.forEach((p, k) => {
      const pt = arcPoint(ctx, l.surface, l.sigma, p);
      const ds = near.map((n) => Math.hypot(pt.q[0] - n[0], pt.q[1] - n[1]));
      const d = Math.min(...ds);
      if (d > 1.5) return;
      const { other } = f.union.depth(pt.q, { surface: l.surface, p });
      store.log(
        `${tag}: loop ${li} vertex ${k} at ${fmtQ(pt.q)} (${d.toFixed(3)} px from ${fmtQ(near[ds.indexOf(d)])}), generator point ` +
          `${p.map((x) => x.toFixed(4)).join(", ")}: other depth ${other.toExponential(3)}`,
      );
    });
  const { corners } = matchCorners(o.arcs);
  for (const c of corners)
    store.log(`${tag}: corner at ${fmtQ(c.q)}, turning ${((c.angle * 180) / Math.PI).toFixed(3)}°`);
}

describe.skipIf(!RUN)("coupling study: a validity edge on T4 (WF_STUDY=coupling-edge)", () => {
  it("bisects B60 → Π₆₀(B30), or a lost LM trial, to the edge and describes both sides", () => {
    if (!OUT) throw new Error("needs WF_OUT");
    runStudy(edge);
  }, 7_200_000);
});
