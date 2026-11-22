import { Periodic } from "./fourier";
import { supportCurvature, supportPoint, unionInsideDepth, unionSupportCurve } from "./outline";
import type { OrthoView, RadialShape, SearchOptions, SupportPoint, WidthField } from "./outline";
import { gaussianCurvature } from "./shapes";

/**
 * Per-view validity filter for the support-function outline. The support function describes
 * the outline only where the outline is convex and the generating point moves continuously.
 * A view fails if any of these holds:
 *
 * - `spectrum`: H's spectrum has not decayed to 1e-10 by harmonic K − 8 even at `maxN`
 *   samples. N starts at `N` and doubles while it has not (K = 0.4 N): a smooth outline only
 *   needs more samples, but a jump of the maximizer (the hull bridging a concave part) puts a
 *   kink in H', whose spectrum decays algebraically and never resolves.
 *   Truncating an unresolved spectrum also corrupts the support points, so the other checks
 *   need it resolved first.
 * - `jump`: one step of the generating point between neighbouring samples is more than
 *   `jumpFactor` times the larger of the steps on either side. Smooth fast motion (a flat
 *   region) has neighbours of similar length; a jump does not.
 * - `concave`: ρ_q = H + H'' ≤ 0 somewhere, so the support curve folds.
 * - `inside`: a sampled outline point lies strictly inside some disc (bridged by the hull).
 * - `saddle`: the surface has K < 0 at some generating point.
 */
export interface ViewCheck {
  valid: boolean;
  reasons: string[];
  /** The sample count that resolved the spectrum (or maxN). */
  N: number;
  pts: SupportPoint[];
  H: Periodic;
  minRho: number;
  tail: number;
  jumpRatio: number;
  minK: number;
  maxInside: number;
}

export interface CheckOptions {
  /** Starting sample count; doubled up to maxN until the spectrum is resolved. */
  N: number;
  maxN: number;
  search: SearchOptions;
  jumpFactor: number;
  insideSamples: number;
  /** Length scale (px) for the relative tolerances. */
  scale: number;
  /**
   * Spectral tail tolerance (relative to `scale`), default 1e-10. A vertex field's H''' may
   * jump, so its spectrum decays like k⁻⁴ and needs about 1e-8; a hull-bridging kink (k⁻²)
   * still fails that by orders of magnitude.
   */
  tailTol?: number;
}

export function checkView(
  shape: RadialShape,
  field: WidthField,
  view: OrthoView,
  opt: CheckOptions,
): ViewCheck {
  let N = opt.N,
    pts: SupportPoint[],
    H: Periodic,
    tail: number;
  for (;;) {
    pts = unionSupportCurve(shape, field, view, N, opt.search);
    const K = Math.floor(0.4 * N);
    H = new Periodic(
      pts.map((p) => p.H),
      K,
    );
    tail = H.tail(K - 8) / opt.scale;
    if (tail <= (opt.tailTol ?? 1e-10) || N >= opt.maxN) break;
    N *= 2;
  }
  const reasons: string[] = [];
  if (tail > (opt.tailTol ?? 1e-10)) reasons.push("spectrum");

  const steps = pts.map((p, j) => {
    const q = pts[(j + 1) % pts.length].p;
    return Math.hypot(q[0] - p.p[0], q[1] - p.p[1], q[2] - p.p[2]);
  });
  let jumpRatio = 0;
  for (let j = 0; j < steps.length; j++) {
    const side = Math.max(steps[(j - 1 + steps.length) % steps.length], steps[(j + 1) % steps.length]);
    jumpRatio = Math.max(jumpRatio, steps[j] / side);
  }
  if (jumpRatio > opt.jumpFactor) reasons.push("jump");

  let minRho = Infinity;
  for (let j = 0; j < 4 * N; j++) minRho = Math.min(minRho, supportCurvature(H, (Math.PI * j) / (2 * N)).rho);
  if (minRho <= 0) reasons.push("concave");

  let maxInside = -Infinity;
  for (let j = 0; j < opt.insideSamples; j++) {
    const q = supportPoint(H, (2 * Math.PI * j) / opt.insideSamples);
    maxInside = Math.max(maxInside, unionInsideDepth(shape, field, view, q, opt.search));
  }
  if (maxInside > 1e-6 * opt.scale) reasons.push("inside");

  let minK = Infinity;
  for (let j = 0; j < pts.length; j += 4)
    minK = Math.min(minK, gaussianCurvature(shape, pts[j].p) * opt.scale ** 2);
  if (minK < 0) reasons.push("saddle");

  return { valid: reasons.length === 0, reasons, N, pts, H, minRho, tail, jumpRatio, minK, maxInside };
}
