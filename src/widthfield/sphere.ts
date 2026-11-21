import { Periodic } from "./fourier";
import { gridMax1, newtonMax1 } from "./maximize";
import { discFamilySupport, surfacePoint, unionSupportCurve } from "./outline";
import type { OrthoView, RadialShape, WidthField } from "./outline";

/**
 * The sphere test bed of M0: a sphere of radius ρ px, N outline angles, support functions
 * truncated at K harmonics. It gives the brute-force outline and the two silhouette-offset
 * models, all as support functions in the normal angle.
 *
 * - Model A puts discs of radius w(contour point) on the silhouette: the first-order model.
 * - Model B uses the fibre maximum max_β (ρ cos β + w(ψ, β)) − ρ, i.e. w at the generating
 *   point along the depth direction.
 */
export function sphereBench(rho: number, N = 256, K = 48) {
  const shape: RadialShape = () => rho;
  const TAU = 2 * Math.PI;

  const brute = (field: WidthField, view: OrthoView) => {
    const pts = unionSupportCurve(shape, field, view, N);
    return {
      pts,
      H: new Periodic(
        pts.map((p) => p.H),
        K,
      ),
    };
  };

  /** Outline of discs centred on the silhouette ρ(cosψ, sinψ) with radius h(ψ). */
  const silhouetteModel = (h: Periodic) => {
    const center = (t: number) => [rho * Math.cos(t), rho * Math.sin(t)] as const;
    const radius = (t: number) => h.eval(t);
    const Hs = new Float64Array(N);
    for (let j = 0; j < N; j++) {
      const phi = (TAU * j) / N;
      Hs[j] = discFamilySupport(center, radius, phi, phi, 0.5).H;
    }
    return new Periodic(Hs, K);
  };

  const contourWidth = (field: WidthField, view: OrthoView) =>
    Periodic.sample((psi) => field(surfacePoint(shape, view, psi, 0)), N, K);

  const fibreWidth = (field: WidthField, view: OrthoView) =>
    Periodic.sample(
      (psi) => {
        const g = (beta: number) => rho * Math.cos(beta) + field(surfacePoint(shape, view, psi, beta));
        return newtonMax1(g, gridMax1(g, -1.3, 1.3, 53).x).f - rho;
      },
      N,
      K,
    );

  return {
    rho,
    N,
    K,
    shape,
    brute,
    silhouetteModel,
    contourWidth,
    fibreWidth,
    modelA: (field: WidthField, view: OrthoView) => silhouetteModel(contourWidth(field, view)),
    modelB: (field: WidthField, view: OrthoView) => silhouetteModel(fibreWidth(field, view)),
  };
}
