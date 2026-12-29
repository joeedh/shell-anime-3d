import { describe, it } from "vitest";
import { marchingTets, surfaceMesh } from "../src/widthfield/general/mesh";
import { generalModel } from "../src/widthfield/general/solve_model";
import { orthoView } from "../src/widthfield/outline";
import type { V3 } from "../src/widthfield/outline";
import { digest, SIGMA } from "./harness/band";
import type { RunResult } from "./harness/band";
import { sceneSetup } from "./harness/general_setup";
import { readStore, runStudy, store } from "./harness/study";
import { fixedSettings, legKey, PAINT, QUICK, scene, SCENE, SPECS, TOL_E } from "./harness/views_runs";

/**
 * Step 0 of `docs/plans/outline-failures-2.md`: build and trace times on the scene mesh and at half
 * its spacing, for the paint and P64a-fix3's first iterate on three of P64a's views, and an inventory
 * of P64a-fix3's path. Scoring only.
 *
 * WF_STUDY=mesh-check, MC_STEP=time, VIEWS_SCENE=T3, WF_OUT. MC_P64: the views-t3-fix3 store (read-only).
 */

const RUN = (process.env.WF_STUDY ?? "").split(/[,\s]+/).includes("mesh-check");
const P64_SRC = process.env.MC_P64 ?? "out/width-field/views-t3-fix3";
const VIEWS = [2, 32, 58];
const LEGS = ["b2", "b3", "r1", "r2", "r3"];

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

describe.skipIf(!RUN)("mesh check (WF_STUDY=mesh-check)", () => {
  it("times the scene mesh against half spacing (MC_STEP=time)", () => {
    if (process.env.MC_STEP !== "time") throw new Error("only MC_STEP=time exists yet");
    runStudy(timing);
  }, 7_200_000);
});
