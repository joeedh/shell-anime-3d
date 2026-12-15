import { describe, it } from "vitest";
import { basisWidth } from "../src/widthfield/general/width";
import { arcPoint, matchCorners } from "../src/widthfield/general/arcs";
import type { Arc } from "../src/widthfield/general/arcs";
import { GeneralOutline } from "../src/widthfield/general/model";
import type { ViewOutline } from "../src/widthfield/general/model";
import { earScene } from "../src/widthfield/general/shapes";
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
 */

const RUN = (process.env.WF_STUDY ?? "").split(/[,\s]+/).includes("coupling-edge");

function edge() {
  const src = process.env.WF_COUPLING;
  if (!src) throw new Error("needs WF_COUPLING (the coupling study's WF_OUT)");
  const cs = readStore(src);
  const sc = earScene();
  const pk = "T4-p8";
  const rounds = [1, 2, 3, 4].map((k) => cs.get<RunResult>(`${pk}-R60-${k}`)).filter((r) => r);
  const fit = cs.get<{ free: number[]; banded: number[] }>(`${pk}-fit`);
  if (!rounds.length || !fit) throw new Error(`${pk}: R60 or the fit is not in ${src}`);
  const B60 = Float64Array.from(rounds.at(-1)!.coeffs),
    Pi = Float64Array.from(fit.banded);
  const { meshes, A } = sceneSetup(sc);
  const views = hemisphereViews(16).map((d) => orthoView(d));
  const at = (s: number) => {
    const c = B60.map((v, i) => v + s * (Pi[i] - v));
    return new GeneralOutline(sc.surfaces, meshes, basisWidth(A, c));
  };
  // with denseCheck off, as LM's warm start builds it
  const outline = (s: number, v: number) => at(s).view(views[v], { denseCheck: false, sigma: SIGMA });
  const vs = (process.env.VIEWS ?? "9").split(",").map(Number);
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
    for (const [name, s] of [
      ["before", lo],
      ["after", hi],
    ] as const) {
      const o = outline(s, v);
      describeOutline(`view ${v} ${name} (s ${s.toPrecision(12)})`, o, at(s), views[v]);
      generalOutlineFigure(
        `${OUT}/fig/T4-edge-view${v}-${name}`,
        `T4 view ${v}, ${name} the validity edge (s = ${s.toPrecision(6)})`,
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

/** Every open arc's ends, the ends that match no start, and the corners. */
function describeOutline(tag: string, o: ViewOutline, f: GeneralOutline, view: OrthoView) {
  store.log(
    `${tag}: ${o.valid ? "valid" : `invalid (${o.reason})`}; ${o.arcs.length} arcs, ${o.corners.length} corners, ` +
      `${o.tails} tails (${o.tailsHidden} hidden, ${o.tailMisses.length} missed)`,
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
  // the loop vertices near the gap (NEAR, in view coordinates) and their other depth: a
  // visible stretch with no vertex in it is invisible to the trimming
  const near = (process.env.NEAR ?? "59.807,34.869").split(",").map(Number);
  const ctx = { surfaces: f.surfaces, width: f.width, view, union: f.union };
  for (const [li, l] of o.loops.entries())
    l.p.forEach((p, k) => {
      const pt = arcPoint(ctx, l.surface, l.sigma, p);
      const d = Math.hypot(pt.q[0] - near[0], pt.q[1] - near[1]);
      if (d > 1.5) return;
      const { other } = f.union.depth(pt.q, { surface: l.surface, p });
      store.log(
        `${tag}: loop ${li} vertex ${k} at ${fmtQ(pt.q)} (${d.toFixed(3)} px from NEAR), generator point ` +
          `${p.map((x) => x.toFixed(4)).join(", ")}: other depth ${other.toExponential(3)}`,
      );
    });
  const { corners } = matchCorners(o.arcs);
  for (const c of corners)
    store.log(`${tag}: corner at ${fmtQ(c.q)}, turning ${((c.angle * 180) / Math.PI).toFixed(3)}°`);
}

describe.skipIf(!RUN)("coupling study: the validity edge on T4 view 9 (WF_STUDY=coupling-edge)", () => {
  it("bisects B60 → Π₆₀(B30) to the edge and describes both sides", () => {
    if (!OUT) throw new Error("needs WF_OUT");
    runStudy(edge);
  }, 7_200_000);
});
