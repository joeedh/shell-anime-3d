import type { BasisD2 } from "../basis";
import type { OutlineModel } from "../model";
import type { OrthoView, V3 } from "../outline";
import type { SampledProblem } from "../solve";
import type { ImplicitShape } from "./implicit";
import { blurNeed, blurRows } from "./blur_rows";
import { arcLinear, cornerRows, viewRows } from "./jacobian";
import type { SurfaceSamples, TriMesh } from "./mesh";
import { GENERAL_DEFAULTS, GeneralOutline } from "./model";
import type { ViewOutline } from "./model";
import { basisWidth } from "./width";
import type { WidthJet } from "./width";
import type { WidthField } from "../outline";

/**
 * The general outline model as the solve's `OutlineModel`. A trial's context is a
 * `GeneralOutline` for its coefficients (the disc union and vertex frames, shared by the views).
 * Every state is built from scratch: tracing needs no previous state, so warm and cold starts
 * differ only in the dense trimming check, which runs at the start and in `check`.
 */

export interface GeneralState {
  view: OrthoView;
  out: ViewOutline;
  tv: number;
  /** The width field the outline was built with (the linearization needs its jet). */
  width: WidthJet;
}

export interface GeneralModelOptions {
  surfaces: ImplicitShape[];
  meshes: TriMesh[];
  basis: BasisD2;
  /** Weight of the corner term β·Σ|α| (turning angles); 0 in this rung. */
  beta?: number;
  /** Arc-length spacing of the samples (px), and the turn bound that adapts it (`Spacing`). */
  ds?: number;
  turn?: number;
  /** Blur width of the metric (px, `general/blur.ts`); 0 for the unblurred TV. */
  sigma?: number;
}

export function generalModel(o: GeneralModelOptions): OutlineModel<GeneralOutline, GeneralState> {
  const beta = o.beta ?? 0,
    ds = o.ds ?? GENERAL_DEFAULTS.ds,
    turn = o.turn ?? GENERAL_DEFAULTS.turn,
    sigma = o.sigma ?? 0;
  const state = (view: OrthoView, out: ViewOutline, width: WidthJet): GeneralState => ({
    view,
    out,
    width,
    tv: (out.blur ? out.blur.tv : out.tv) + beta * out.corners.reduce((x, c) => x + Math.abs(c.angle), 0),
  });
  const build = (f: GeneralOutline, view: OrthoView, denseCheck: boolean) => {
    const out = f.view(view, { ds, turn, denseCheck, sigma });
    return out.valid ? state(view, out, f.width) : null;
  };
  return {
    field: (c) => new GeneralOutline(o.surfaces, o.meshes, basisWidth(o.basis, c)),
    start: (f, view) => build(f, view, true),
    restore(f, view) {
      const s = build(f, view, true);
      if (!s) throw new Error("generalModel.restore: a checked view is invalid on rebuild");
      return s;
    },
    warm: (f, s) => build(f, s.view, false),
    reason: (f, s) => f.view(s.view, { ds, turn, denseCheck: false, sigma }).reason,
    check: (f, s) => (f.hiddenCount(s.view, s.out.arcs) === 0 ? s : null),
    tv: (s) => s.tv,
    linearize(s) {
      const geo = { surfaces: o.surfaces, width: s.width, view: s.view };
      if (!s.out.blur) return viewRows(s.out.arcs, o.basis, geo, beta);
      const need = blurNeed(s.out.arcs, s.out.blur);
      const lin = s.out.arcs.map((a, i) => arcLinear(a, o.basis, geo, { need: need[i], G: false }));
      const { r, sparse } = blurRows(lin, cornerRows(s.out.arcs, lin), s.out.blur);
      return { r, sparse };
    },
    key: () => 0,
    topology: (s) => `${s.out.arcs.length} arcs, ${s.out.corners.length} corners`,
  };
}

/** A solve problem on implicit surfaces: area-weighted samples as the data, the general model. */
export function generalProblem(
  o: Omit<GeneralModelOptions, "basis">,
  samples: SurfaceSamples[],
  paint: WidthField,
  views: OrthoView[],
): SampledProblem {
  const p: V3[] = [],
    weight: number[] = [];
  for (const sm of samples)
    for (let i = 0; i < sm.n; i++) {
      p.push([sm.p[3 * i], sm.p[3 * i + 1], sm.p[3 * i + 2]]);
      weight.push(sm.w[i]);
    }
  return {
    paint,
    views,
    samples: { p, weight },
    model: (basis) => generalModel({ ...o, basis: basis as BasisD2 }) as OutlineModel,
  };
}
