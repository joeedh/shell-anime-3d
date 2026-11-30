import { AmbientBasis } from "../../src/widthfield/ambient";
import { areaSamples, surfaceMesh } from "../../src/widthfield/general/mesh";
import type { SurfaceSamples } from "../../src/widthfield/general/mesh";
import type { Scene } from "../../src/widthfield/general/shapes";

/** One scene's meshes, its area samples (all surfaces together) and the h = 60 ambient spline. */
export function sceneSetup(sc: Scene) {
  const meshes = sc.surfaces.map((s) => surfaceMesh(s).mesh);
  const parts = sc.surfaces.map((s, i) => areaSamples(s, meshes[i]));
  const cat = (k: "p" | "nrm" | "w") => Float64Array.from(parts.flatMap((p) => Array.from(p[k])));
  const samples: SurfaceSamples = {
    n: parts.reduce((x, p) => x + p.n, 0),
    p: cat("p"),
    nrm: cat("nrm"),
    w: cat("w"),
  };
  return { meshes, parts, samples, A: new AmbientBasis(samples, 60) };
}
