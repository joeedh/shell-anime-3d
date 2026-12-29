import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "vitest";
import { marchingTets, surfaceMesh } from "../src/widthfield/general/mesh";
import { generalModel } from "../src/widthfield/general/solve_model";
import { orthoView } from "../src/widthfield/outline";
import type { V3 } from "../src/widthfield/outline";
import { digest, SIGMA } from "./harness/band";
import type { RunResult } from "./harness/band";
import { generalOutlineFigure } from "./harness/general_figures";
import { sceneSetup } from "./harness/general_setup";
import { linePlot, saveFigure, SERIES, svgDoc } from "./harness/plot";
import { OUT, readStore, runStudy, store } from "./harness/study";
import { fixedSettings, legKey, PAINT, QUICK, scene, SCENE, SPECS, TOL_E } from "./harness/views_runs";

/**
 * Step 0 of `docs/plans/outline-failures-2.md`: build and trace times on the scene mesh and at half
 * its spacing, for the paint and P64a-fix3's first iterate on three of P64a's views, and an inventory
 * of P64a-fix3's path. Scoring only.
 *
 * Stage 1 (MC_STEP=path): every iterate of P64a-fix3's path on its 64 views, built as an LM trial
 * builds them, on both meshes; mismatches, the code-drift check against the logged mean TV, and the
 * lost trials' predicted drops.
 *
 * WF_STUDY=mesh-check, MC_STEP=time|path, VIEWS_SCENE=T3, WF_OUT. MC_P64: the views-t3-fix3 store
 * (read-only).
 */

const RUN = (process.env.WF_STUDY ?? "").split(/[,\s]+/).includes("mesh-check");
const P64_SRC = process.env.MC_P64 ?? "out/width-field/views-t3-fix3";
const VIEWS = [2, 32, 58];
const LEGS = ["b2", "b3", "r1", "r2", "r3"];
/** E agrees between the meshes if within this relative error plus 1e-6 (step 0: 6 digits). */
const E_REL = 1e-5;
const VERSION = "mc1";

function timing() {
  if (SCENE !== "T3" || QUICK) throw new Error("needs VIEWS_SCENE=T3 and VIEWS_QUICK unset");
  let peak = 0;
  const rss = () => {
    peak = Math.max(peak, process.memoryUsage().rss);
    return (peak / 2 ** 30).toFixed(2);
  };
  const sc = scene();
  const { meshes, samples, A } = sceneSetup(sc);
  const t0 = performance.now();
  // the basis and samples stay the scene mesh's; only the outline's mesh changes
  const half = sc.surfaces.map((s) => marchingTets(s, surfaceMesh(s).spacing / 2));
  const tri = (ms: typeof meshes) => ms.reduce((x, m) => x + m.tri.length / 3, 0);
  store.log(
    `meshes: scene ${tri(meshes)} triangles, half ${tri(half)} (built in ${((performance.now() - t0) / 1000).toFixed(1)} s); ` +
      `${samples.n} samples; rss ${rss()} GB`,
  );
  const models = {
    scene: generalModel({ surfaces: sc.surfaces, meshes, basis: A, sigma: SIGMA }),
    half: generalModel({ surfaces: sc.surfaces, meshes: half, basis: A, sigma: SIGMA }),
  };

  // P64a-fix3's path: steps, logged E and relative drops
  const spec = SPECS.P64a;
  if ("r" in spec) throw new Error("P64a is not a fixed-view run");
  const set = fixedSettings(spec.dirs, spec.lambda);
  const src = readStore(P64_SRC);
  let first: Float64Array | undefined;
  for (const leg of LEGS) {
    const key = legKey("P64a", leg, spec.dirs, set);
    const r = src.get<RunResult>(key);
    if (!r) {
      store.log(`P64a-fix3 ${leg}: not stored (${key})`);
      continue;
    }
    const E = r.history.map((h) => h.E);
    const rel = E.slice(1).map((e, i) => (E[i] - e) / E[i]);
    store.log(
      `P64a-fix3 ${leg}: ${r.iterations} steps, stop ${r.stop}, rollbacks ${r.rollbacks ?? "?"}; ` +
        `E ${E.map((e) => e.toFixed(4)).join(" ")}; relative drops above ${TOL_E}: ` +
        `${rel.filter((x) => x >= TOL_E).length} of ${rel.length}`,
    );
    if (leg === "b2") {
      const c = src.get<number[]>(`${key}.c1`);
      if (c) first = Float64Array.from(c);
    }
  }
  if (!first) throw new Error(`no b2 c1 iterate of P64a in ${P64_SRC}`);

  const fields = { paint: A.fit(() => PAINT), "P64a-fix3 b2 c1": first };
  for (const [name, c] of Object.entries(fields))
    for (const [mesh, M] of Object.entries(models)) {
      const tb = performance.now();
      const f = M.field(c);
      store.log(
        `${name} ${digest(c)} on ${mesh}: build ${((performance.now() - tb) / 1000).toFixed(1)} s, rss ${rss()} GB`,
      );
      for (const j of VIEWS)
        for (const denseCheck of [false, true]) {
          const tt = performance.now();
          const o = f.view(orthoView(spec.dirs[j] as V3), { denseCheck, sigma: SIGMA });
          const E = o.blur ? o.blur.tv : o.tv;
          store.log(
            `  P64a[${j}] denseCheck ${denseCheck}: ${o.valid ? `E ${E.toFixed(6)}, ${o.corners.length} corners` : `invalid (${o.reason})`}` +
              ` in ${((performance.now() - tt) / 1000).toFixed(1)} s, rss ${rss()} GB`,
          );
        }
    }
}

interface Trace {
  valid: boolean;
  reason?: string;
  E: number;
  /** |angle| of every corner, radians. */
  angles: number[];
}

const DEG = Math.PI / 180;
/** A corner of at least 1° on one mesh with no partner of at least 0.5° on the other: hysteresis. */
const cornerMismatch = (a: number[], b: number[]) => {
  const n = (x: number[], lo: number) => x.filter((v) => v >= lo * DEG).length;
  return n(a, 1) > n(b, 0.5) || n(b, 1) > n(a, 0.5);
};
const meanOf = (xs: number[]) => (xs.length ? xs.reduce((x, v) => x + v, 0) / xs.length : NaN);

function path() {
  if (SCENE !== "T3" || QUICK) throw new Error("needs VIEWS_SCENE=T3 and VIEWS_QUICK unset");
  const sc = scene();
  const { meshes, A } = sceneSetup(sc);
  const half = sc.surfaces.map((s) => marchingTets(s, surfaceMesh(s).spacing / 2));
  const models = {
    scene: generalModel({ surfaces: sc.surfaces, meshes, basis: A, sigma: SIGMA }),
    half: generalModel({ surfaces: sc.surfaces, meshes: half, basis: A, sigma: SIGMA }),
  };
  const spec = SPECS.P64a;
  if ("r" in spec) throw new Error("P64a is not a fixed-view run");
  const dirs = spec.dirs as V3[];
  const set = fixedSettings(spec.dirs, spec.lambda);
  const src = readStore(P64_SRC);
  store.log(`mesh-check path on P64a-fix3 from ${P64_SRC}, read-only`);

  // one field on all views on one mesh; one field is held at a time
  const traceAll = (mesh: "scene" | "half", c: Float64Array, views: number[]) => {
    const keyOf = (j: number) => `${VERSION}-${mesh}-${digest(c)}-${digest([...dirs[j]])}`;
    let f: ReturnType<typeof models.scene.field> | undefined;
    return views.map((j): Trace => {
      const got = store.get<Trace>(keyOf(j));
      if (got) return got;
      f ??= models[mesh].field(c);
      const t0 = performance.now();
      const o = f.view(orthoView(dirs[j]), { denseCheck: false, sigma: SIGMA });
      const t: Trace = {
        valid: o.valid,
        reason: o.reason,
        E: o.valid ? (o.blur ? o.blur.tv : o.tv) : NaN,
        angles: o.valid ? o.corners.map((k) => Math.abs(k.angle)) : [],
      };
      const s = (performance.now() - t0) / 1000;
      if (s > 30) store.log(`slow trace: ${mesh} ${digest(c)} P64a[${j}] took ${s.toFixed(1)} s`);
      store.put(keyOf(j), t);
      return t;
    });
  };
  const agree = (a: number, b: number) => Math.abs(a - b) <= E_REL * Math.abs(b) + 1e-6;

  interface Row {
    label: string;
    /** Mean TV over the scene-valid views (the drift check), and over the views valid on both. */
    sceneAll: number;
    scene: number;
    half: number;
    logged: number;
    /** Views with a mismatch at this iterate. */
    mm: number[];
  }
  const rows: Row[] = [];
  const mismatchViews = new Set<number>();
  const worst = new Map<number, { label: string; c: Float64Array; size: number; validity: boolean }>();
  const keys: string[] = [];
  let prevEnd: Float64Array = A.fit(() => PAINT);
  for (const leg of LEGS) {
    const key = legKey("P64a", leg, spec.dirs, set);
    const r = src.get<RunResult>(key);
    if (!r) break;
    keys.push(key);
    if ((r.rollbacks ?? 0) > 0) throw new Error(`${key} has rollbacks; its c<n> don't pair with history`);
    const from = src.get<string>(`${key}.from`);
    if (from !== undefined && from !== digest(prevEnd))
      throw new Error(`${key} started from ${from}, not the previous end ${digest(prevEnd)}`);
    const out = new Set([...r.dropped, ...r.topologyDropped]);
    const views = dirs.map((_, j) => j).filter((j) => !out.has(j));
    // c0 of a later leg is the previous leg's last iterate: logged only, as the dense-start check
    for (let n = 0; n <= r.iterations; n++) {
      let c = prevEnd;
      if (n > 0) {
        const got = src.get<number[]>(`${key}.c${n}`);
        if (!got) throw new Error(`no stored iterate ${key}.c${n}`);
        c = Float64Array.from(got);
      }
      const label = `${leg} c${n}`;
      const a = traceAll("scene", c, views),
        b = traceAll("half", c, views);
      const both = views.map((_, i) => i).filter((i) => a[i].valid && b[i].valid);
      const mm = views.flatMap((j, i) => {
        const why: string[] = [];
        if (a[i].valid !== b[i].valid)
          why.push(`valid on ${a[i].valid ? "scene" : "half"} only (${a[i].reason ?? b[i].reason})`);
        else if (a[i].valid) {
          if (!agree(a[i].E, b[i].E)) why.push(`E ${a[i].E.toFixed(6)} against ${b[i].E.toFixed(6)}`);
          if (cornerMismatch(a[i].angles, b[i].angles))
            why.push(
              `corners ${a[i].angles.map((v) => (v / DEG).toFixed(2)).join("/")} against ` +
                `${b[i].angles.map((v) => (v / DEG).toFixed(2)).join("/")}`,
            );
        }
        return why.length ? [{ j, i, why }] : [];
      });
      const sceneInvalid = views.filter((_, i) => !a[i].valid);
      const row: Row = {
        label,
        sceneAll: meanOf(views.flatMap((_, i) => (a[i].valid ? [a[i].E] : []))),
        scene: meanOf(both.map((i) => a[i].E)),
        half: meanOf(both.map((i) => b[i].E)),
        logged: r.history[n]?.tv ?? NaN,
        mm: mm.map((m) => m.j),
      };
      const dup = n === 0 && leg !== "b2";
      if (!dup) {
        rows.push(row);
        for (const m of mm) {
          mismatchViews.add(m.j);
          const validity = a[m.i].valid !== b[m.i].valid;
          const size = validity ? 0 : Math.abs(a[m.i].E - b[m.i].E);
          const w = worst.get(m.j);
          if (!w || (validity && !w.validity) || (validity === w.validity && size > w.size))
            worst.set(m.j, { label, c, size, validity });
        }
      }
      store.log(
        `${label}${dup ? " (the previous leg's end; dense start logged)" : ""}: ${views.length} views, ` +
          `valid on both ${both.length}, invalid on the scene mesh [${sceneInvalid.join(", ")}]; mean TV scene ` +
          `${row.sceneAll.toFixed(6)} (all scene-valid), ${row.scene.toFixed(6)} and half ${row.half.toFixed(6)} ` +
          `(valid on both), logged ${Number.isFinite(row.logged) ? row.logged.toFixed(6) : "-"}; ` +
          `mismatches ${mm.length}${mm.length ? `: ${mm.map((m) => `P64a[${m.j}] ${m.why.join(", ")}`).join("; ")}` : ""}`,
      );
    }
    prevEnd = Float64Array.from(r.coeffs);
  }

  // steps the half mesh would refuse: the logged step fell, the half mesh's mean rose, and a
  // mismatched view sits at one end (agreeing views match to 6 digits, so noise can't do it)
  const refused = rows.slice(1).flatMap((q, k) => {
    const p = rows[k];
    const mmEnds = new Set([...p.mm, ...q.mm]);
    return q.logged < p.logged && q.half >= p.half && mmEnds.size ? [`${p.label} → ${q.label}`] : [];
  });
  const drift = Math.max(
    0,
    ...rows.filter((q) => Number.isFinite(q.logged)).map((q) => Math.abs(q.sceneAll - q.logged) / q.logged),
  );
  store.log(
    `path: ${rows.length} iterates; mismatches on ${mismatchViews.size} distinct views ` +
      `[${[...mismatchViews].sort((x, y) => x - y).join(", ")}]; steps the half mesh would refuse ${refused.length}` +
      `${refused.length ? ` [${refused.join("; ")}]` : ""}; largest relative drift from the logged mean TV ${drift.toExponential(3)}`,
  );

  // the lost trials of these legs, deduplicated (a resumed run can log a trial twice)
  const lost = new Map<string, number>();
  const f = join(P64_SRC, "log.txt");
  if (existsSync(f))
    for (const l of readFileSync(f, "utf-8").split("\n"))
      for (const key of keys) {
        const m = new RegExp(
          `^\\S+ ${key} trial (\\d+)\\.(\\d+): μ \\S+ lost .*predicted drop (\\S+)\\s*$`,
        ).exec(l);
        if (m) lost.set(`${key} ${m[1]}.${m[2]}`, Number(m[3]));
      }
  store.log(
    `lost trials on these legs: ${lost.size}${[...lost].map(([k, d]) => `; ${k} predicted drop ${d.toExponential(2)}`).join("")}`,
  );

  if (!OUT) return;
  const fig = `${OUT}/fig`;
  const x = rows.map((_, i) => i);
  saveFigure(
    `${fig}/T3-mesh-check-path`,
    svgDoc(780, 470, [
      linePlot(
        [
          { name: "scene mesh", x, y: rows.map((q) => q.scene), color: SERIES[0], points: true },
          { name: "half spacing", x, y: rows.map((q) => q.half), color: SERIES[1], dash: true },
          { name: "logged", x, y: rows.map((q) => q.logged), color: SERIES[2], points: true },
        ],
        {
          x: 0,
          y: 0,
          w: 770,
          h: 460,
          title:
            "T3 P64a-fix3: mean TV over the views valid on both meshes, per iterate (b2, b3, r1 end to end)",
          xLabel: "iterate",
          yLabel: "mean TV",
        },
      ),
    ]),
  );
  // the 4 largest mismatches, on both meshes
  const top = [...worst]
    .sort(([, p], [, q]) => Number(q.validity) - Number(p.validity) || q.size - p.size)
    .slice(0, 4)
    .map(([j, w]) => ({ j, ...w }));
  for (const w of top)
    for (const mesh of ["scene", "half"] as const) {
      const fld = models[mesh].field(w.c);
      const o = fld.view(orthoView(dirs[w.j]), { denseCheck: false, sigma: SIGMA });
      generalOutlineFigure(
        `${fig}/T3-mesh-check-${w.label.replace(" ", "-")}-v${w.j}-${mesh}`,
        `T3 P64a-fix3 ${w.label}, P64a[${w.j}], ${mesh}: ${o.valid ? `TV ${(o.blur ? o.blur.tv : o.tv).toFixed(4)}, ${o.corners.length} corners` : `invalid (${o.reason})`}`,
        sc.surfaces,
        fld.width,
        orthoView(dirs[w.j]),
        o,
      );
    }
}

describe.skipIf(!RUN)("mesh check (WF_STUDY=mesh-check)", () => {
  it("times the meshes (MC_STEP=time) or checks P64a-fix3's path (MC_STEP=path)", () => {
    const step = process.env.MC_STEP;
    if (step === "time") runStudy(timing);
    else if (step === "path") {
      if (!OUT) throw new Error("needs WF_OUT");
      runStudy(path);
    } else throw new Error("MC_STEP must be time or path");
  }, 43_200_000);
});
