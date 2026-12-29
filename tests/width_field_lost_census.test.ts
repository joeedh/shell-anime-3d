import { describe, it } from "vitest";
import { AmbientBasis } from "../src/widthfield/ambient";
import { GeneralOutline } from "../src/widthfield/general/model";
import type { ViewOutline } from "../src/widthfield/general/model";
import { earScene, fingersScene } from "../src/widthfield/general/shapes";
import { basisWidth } from "../src/widthfield/general/width";
import { orthoView } from "../src/widthfield/outline";
import type { OrthoView } from "../src/widthfield/outline";
import { digest, SIGMA } from "./harness/band";
import { generalOutlineFigure } from "./harness/general_figures";
import { sceneSetup } from "./harness/general_setup";
import { lostKeys, lostReasons, placeLost } from "./harness/lost_trials";
import type { LostTrial } from "./harness/lost_trials";
import { loopHealth } from "./harness/outline_diag";
import { OUT, readStore, runStudy, store } from "./harness/study";

/**
 * Census of lost LM trials (`docs/plans/outline-failures.md`, stage 1).
 *
 * For every `*.lost<it>.<trial>` entry in WF_COUPLING's store (read only) and every view it
 * lost: build the outline along c(s) = start + s·(trial − start) at 17 points, bisect the
 * last valid → invalid bracket before s = 1, describe both sides of that edge and class it.
 * Each case is saved under `census.<key>.v<view>` in WF_OUT, so a rerun skips finished cases
 * and WF_BUDGET_MIN works. CENSUS_KEYS=regex limits the keys; CENSUS_FIGS=0 skips figures.
 *
 * WF_STUDY=lost-census; WF_COUPLING (required) is the store to read; WF_OUT (required).
 */

const RUN = (process.env.WF_STUDY ?? "").split(/[,\s]+/).includes("lost-census");
const SWEEP = 16;
const HALVINGS = 36;

interface Side {
  s: number;
  valid: boolean;
  reason?: string;
  arcs: number;
  corners: number;
  tails: number;
  hidden: number;
  missed: number;
  outward: number;
  /** Traced loop segments that loop health flags (|t·u| < 0.3 at an end, or reversing). */
  health: number;
  /** Each found tail as "surface/σ cusps → crossing", rounded to half a loop point. */
  /** Absent in cases stored before fix 1. */
  unfinished?: number;
  /** Bad links, forks and failed groups; absent in cases stored before fix 2. */
  relink?: [number, number, number];
  tailSig: string[];
  missSig: string[];
  /** Open arcs' ends, to see an arc reverse across the edge. */
  ends: [number, number, number, number][];
}

interface Case {
  key: string;
  view: number;
  group: string;
  logged?: string;
  /** The reason at the trial point itself (s = 1, the stored coefficients exactly). */
  atTrial: string;
  /** Valid (1) or not (0) at s = k/16. */
  sweep: string;
  edges: number;
  before?: Side;
  after?: Side;
  classes: string[];
  notes: string[];
}

const half = (x: number) => (Math.round(x * 2) / 2).toFixed(1);

function side(s: number, o: ViewOutline, f: GeneralOutline, view: OrthoView): Side {
  return {
    s,
    valid: o.valid,
    reason: o.reason,
    arcs: o.arcs.length,
    corners: o.corners.length,
    tails: o.tails,
    hidden: o.tailsHidden,
    missed: o.tailMisses.length,
    outward: o.outwardCorners,
    unfinished: o.unfinished,
    relink: [o.relink.badLinks, o.relink.forks, o.relink.failed],
    health: loopHealth("", o, f, view, false),
    tailSig: (o.tailInfo ?? [])
      .map((t) => `${t.surface}/${t.sigma} ${t.c.map(half).join(",")} → ${t.t.map(half).join(",")}`)
      .sort(),
    missSig: o.tailMisses.map((m) => `${m.surface}/${m.sigma} ${m.c.map(half).join(",")}`).sort(),
    ends: o.arcs
      .filter((a) => !a.closed)
      .map((a) => {
        const p = a.pts[0].q,
          q = a.pts[a.pts.length - 1].q;
        return [p[0], p[1], q[0], q[1]];
      }),
  };
}

const REFINE = /refinement failed/;

/** The classes of one edge; a case can have several (the plan's "Stage 1"). */
function classify(b: Side, a: Side): string[] {
  const out: string[] = [];
  const bad = b.valid ? a : b;
  if (REFINE.test(bad.reason ?? "")) out.push("refine");
  if (/^loops:/.test(bad.reason ?? "")) out.push("blur");
  // tails are compared only when both sides got past trimming (a failure zeroes the counts)
  const past = (x: Side) => !REFINE.test(x.reason ?? "");
  if (
    past(b) &&
    past(a) &&
    (b.tails !== a.tails ||
      b.hidden !== a.hidden ||
      b.tailSig.join("|") !== a.tailSig.join("|") ||
      b.missSig.join("|") !== a.missSig.join("|"))
  )
    out.push("tail");
  if (b.health > 0 || a.health > 0) out.push("stray");
  // an open arc whose start and end swap across the edge; an arc whose own ends meet (one arc
  // closed by a corner) matches itself both ways, so it can't show a swap
  const near = (x: number, y: number, u: number, v: number) => Math.hypot(x - u, y - v) < 1e-3;
  const swapped = (e: Side["ends"][number], g: Side["ends"][number]) =>
    near(e[0], e[1], g[2], g[3]) && near(e[2], e[3], g[0], g[1]) && !near(e[0], e[1], e[2], e[3]);
  if (b.ends.some((e) => a.ends.some((g) => swapped(e, g)))) out.push("orient");
  if (!out.length) out.push("other");
  return out;
}

function census() {
  const src = process.env.WF_COUPLING;
  if (!src) throw new Error("needs WF_COUPLING (the store whose lost trials are read)");
  const cs = readStore(src);
  const filter = process.env.CENSUS_KEYS ? new RegExp(process.env.CENSUS_KEYS) : undefined;
  const figs = process.env.CENSUS_FIGS !== "0";
  const keys = lostKeys(src).filter((k) => !filter || filter.test(k));
  const reasons = lostReasons(src);
  store.log(`census of ${src}: ${keys.length} lost trials, ${reasons.size} with logged reasons`);
  const scenes = new Map<string, { sc: ReturnType<typeof earScene>; setup: ReturnType<typeof sceneSetup> }>();
  const bases = new Map<string, AmbientBasis>();
  const cases: Case[] = [];
  const skipped: string[] = [];
  for (const key of keys) {
    const place: LostTrial = placeLost(key);
    if (place.unplaced || !place.dirs) {
      skipped.push(`${key}: ${place.unplaced}`);
      store.log(`${key}: skipped, ${place.unplaced}`);
      continue;
    }
    const lost = cs.get<{ start: number[]; c: number[]; views: number[] }>(key)!;
    // a start that is neither the leg's start nor an accepted step is from an older, stale solve
    const from = digest(lost.start);
    let current = cs.get<string>(`${place.leg}.from`) === from;
    for (let n = 1; !current && cs.get(`${place.leg}.c${n}`); n++)
      current = digest(cs.get<number[]>(`${place.leg}.c${n}`)!) === from;
    for (const v of lost.views) {
      const ck = `census.${key}.v${v}`;
      const done = store.get<Case>(ck);
      if (done) {
        // classes are recomputed, so a corrected rule applies to finished cases too
        if (done.before && done.after) done.classes = classify(done.before, done.after);
        cases.push(done);
        continue;
      }
      if (!scenes.has(place.tag)) {
        const sc = [earScene(), fingersScene()].find((x) => x.name.split(" ")[0] === place.tag);
        if (!sc) throw new Error(`${key}: no scene ${place.tag}`);
        scenes.set(place.tag, { sc, setup: sceneSetup(sc) });
      }
      const { sc, setup } = scenes.get(place.tag)!;
      const bk = `${place.tag}-${place.h}`;
      if (!bases.has(bk)) bases.set(bk, place.h === 60 ? setup.A : new AmbientBasis(setup.samples, place.h));
      const A = bases.get(bk)!;
      if (lost.c.length !== A.P)
        throw new Error(`${key}: ${lost.c.length} coefficients, the basis has ${A.P}`);
      const c0 = Float64Array.from(lost.start),
        c1 = Float64Array.from(lost.c);
      // s = 1 is the stored trial point exactly, not start + 1·(trial − start)
      const at = (s: number) =>
        new GeneralOutline(
          sc.surfaces,
          setup.meshes,
          basisWidth(A, s === 1 ? c1 : c0.map((x, i) => x + s * (c1[i] - x))),
        );
      const view = orthoView(place.dirs[v]);
      // as LM's validity check builds it (dense check off)
      const build = (s: number, trace = false) => {
        const f = at(s);
        return { f, o: f.view(view, { denseCheck: false, sigma: SIGMA, traceTails: trace }) };
      };
      const t0 = performance.now();
      const ok: boolean[] = [];
      const trialOut = build(1).o;
      for (let k = 0; k < SWEEP; k++) ok.push(build(k / SWEEP).o.valid);
      ok.push(trialOut.valid);
      let edges = 0;
      for (let k = 1; k <= SWEEP; k++) if (ok[k - 1] !== ok[k]) edges++;
      const cse: Case = {
        key,
        view: v,
        group: `${place.leg}.it${place.it}.v${v}`,
        logged: reasons.get(key)?.get(v),
        atTrial: trialOut.valid ? "valid" : (trialOut.reason ?? "?"),
        sweep: ok.map((x) => (x ? "1" : "0")).join(""),
        edges,
        classes: [],
        notes: [],
      };
      if (!current) cse.notes.push("start is from an older solve of this leg");
      if (cse.logged === undefined) cse.notes.push("no logged reason");
      else if (cse.logged !== cse.atTrial) cse.notes.push("the trial point's reason differs from the log");
      // the last valid → invalid bracket before s = 1
      let k = SWEEP;
      while (k > 0 && !ok[k]) k--;
      if (ok[SWEEP]) cse.classes.push("valid now");
      else if (!ok[k]) cse.classes.push("start invalid");
      else {
        let lo = k / SWEEP,
          hi = (k + 1) / SWEEP;
        for (let h = 0; h < HALVINGS; h++) {
          const m = (lo + hi) / 2;
          if (build(m).o.valid) lo = m;
          else hi = m;
        }
        const b = build(lo, true),
          a = build(hi, true);
        cse.before = side(lo, b.o, b.f, view);
        cse.after = side(hi, a.o, a.f, view);
        cse.classes = classify(cse.before, cse.after);
        if (cse.after.reason !== cse.atTrial)
          cse.notes.push("the edge's reason differs from the trial point's");
        if (figs && OUT)
          for (const [name, x] of [
            ["before", b],
            ["after", a],
          ] as const)
            generalOutlineFigure(
              `${OUT}/fig/census-${key}-v${v}-${name}`,
              `${key} view ${v}, ${name} the edge (s = ${(name === "before" ? lo : hi).toPrecision(8)})`,
              sc.surfaces,
              x.f.width,
              view,
              x.o,
              sc.extent,
            );
      }
      const fmtSide = (x?: Side) =>
        x
          ? `${x.valid ? "valid" : x.reason}; ${x.arcs} arcs, ${x.corners} corners, tails ${x.tails}/${x.hidden} hidden/${x.missed} missed, ${x.outward} outward, ${x.health} flagged segments` +
            (x.unfinished ? `, ${x.unfinished} unfinished ascents` : "") +
            (x.relink ? `, relink ${x.relink.join("/")} bad links/forks/failed` : "")
          : "-";
      store.log(
        `${key} view ${v}: [${cse.classes.join(", ")}] edge ${cse.before ? cse.before.s.toPrecision(10) : "-"}; ` +
          `sweep ${cse.sweep} (${edges} edges); at the trial: ${cse.atTrial}; logged: ${cse.logged ?? "-"}` +
          (cse.notes.length ? `; ${cse.notes.join("; ")}` : "") +
          `; ${((performance.now() - t0) / 1000).toFixed(0)} s`,
      );
      store.log(`  before: ${fmtSide(cse.before)}`);
      store.log(`  after: ${fmtSide(cse.after)}`);
      // a side that fails while trimming returns no tail statistics
      const sig = (x: Side) =>
        REFINE.test(x.reason ?? "") && !x.tailSig.length ? "(trimming failed)" : x.tailSig.join("; ");
      if (cse.before && cse.after && cse.before.tailSig.join("|") !== cse.after.tailSig.join("|"))
        store.log(`  tails: ${sig(cse.before)} ⇒ ${sig(cse.after)}`);
      store.put(ck, cse);
      cases.push(cse);
    }
  }
  // the table: class set × reason at the trial, raw cases and distinct (leg, iteration, view)
  const rows = new Map<string, { n: number; groups: Set<string>; keys: string[] }>();
  for (const c of cases) {
    const r = `${c.classes.join("+")} | ${c.atTrial}`;
    const row = rows.get(r) ?? { n: 0, groups: new Set(), keys: [] };
    row.n++;
    row.groups.add(c.group);
    row.keys.push(`${c.key} v${c.view}`);
    rows.set(r, row);
  }
  store.log(
    `census: ${cases.length} cases in ${new Set(cases.map((c) => c.group)).size} groups; ${skipped.length} keys skipped`,
  );
  for (const [r, row] of [...rows].sort((x, y) => y[1].groups.size - x[1].groups.size)) {
    store.log(`census row: ${r}: ${row.n} cases, ${row.groups.size} groups`);
    for (const k of row.keys) store.log(`    ${k}`);
  }
  for (const s of skipped) store.log(`census skipped: ${s}`);
}

describe.skipIf(!RUN)("lost-trial census (WF_STUDY=lost-census)", () => {
  it("bisects every lost trial's view to its validity edge and classes the edge", () => {
    if (!OUT) throw new Error("needs WF_OUT");
    runStudy(census);
  }, 43_200_000);
});
