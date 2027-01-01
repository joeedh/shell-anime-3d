import type { OrthoView } from "../outline";
import { KEEP_TOL, keptPieces } from "./arcs";
import { closeCorners, matchCorners } from "./corners";
import { measureArc } from "./resample";
import type { Arc, Corner, CornerBisection, Ctx, TailInfo } from "./arcs";
import { blurView } from "./blur";
import type { ViewBlur } from "./blur";
import { traceGenerator, vertexFrames } from "./contour";
import type { GeneratorLoop, VertexFrames } from "./contour";
import type { ImplicitShape } from "./implicit";
import type { TriMesh } from "./mesh";
import { relinkLoops } from "./relink";
import type { RelinkStats } from "./relink";
import { carryStats } from "./carry";
import type { CarryStats } from "./carry";
import { DiscUnion } from "./union";
import type { WidthJet } from "./width";

/**
 * The general outline model (`docs/plans/width-field-nonconvex.md`) for one width field over a
 * scene of closed surfaces: per view, the candidate curves of both generator roots on every
 * surface, trimmed to the boundary of the union of discs, split into arcs at corners, and
 * measured. The view's TV is the sum of its arcs' TVs; corners are reported beside it.
 */

export interface ViewOutline {
  valid: boolean;
  reason?: string;
  arcs: Arc[];
  corners: Corner[];
  tv: number;
  length: number;
  /** Candidate loops traced, and points that failed the dense trimming check. */
  loops: GeneratorLoop[];
  denseHidden: number;
  /** Swallowtails whose crossing was found geometrically (`general/swallowtail.ts`). */
  tails: number;
  tailInfo: TailInfo[];
  /** Tails found on hidden parts of loops and dropped (the depth test decides there). */
  tailsHidden: number;
  /** Cusp pairs whose crossing was not found (any loop, kept or not). */
  tailMisses: NonNullable<Ctx["stats"]>["missed"];
  /** With `traceTails`: `findTails`' cusp-pair decisions, and the corner cuts and re-cuts. */
  tailTrace?: string[];
  /** What carrying covers along did (`general/carry.ts`); absent on a view that failed early. */
  carry?: CarryStats;
  /**
   * Matched corners that turn outward (above +1e-9 rad). A union of discs has none, so each one
   * is a trimming error (a false tail, a mis-oriented loop). Logged, not made invalid.
   */
  outwardCorners: number;
  /** Ascents in the depth test that ended before a maximum (`DiscUnion.unfinished`); 0 expected. */
  unfinished: number;
  /** Repairs of the traced loops (`general/relink.ts`), over all surfaces and both σ. */
  relink: RelinkStats;
  /** The blurred metric (`general/blur.ts`), when `sigma` > 0. */
  blur?: ViewBlur;
  /** Seconds per stage. */
  time: { trace: number; trim: number; resample: number; check: number; blur: number };
}

export interface GeneralOptions {
  /** Arc-length spacing of the measured samples (px): at most ds, adapted when turn > 0. */
  ds: number;
  /** Bound on the normal's turn per sample (radians); 0 for uniform spacing (`Spacing`). */
  turn: number;
  /** Check every resampled point against the union (the dense trimming check). */
  denseCheck: boolean;
  /** Blur width of the metric (px); 0 for none. `blurParts` also reports the smooth and corner TVs. */
  sigma: number;
  blurParts: boolean;
  /** Trace tails, corner cuts and re-cuts (`ViewOutline.tailTrace`), for diagnosis. */
  traceTails: boolean;
  /** Diagnostics: an array that collects every corner() bisection (`CornerBisection`). */
  bisections?: CornerBisection[];
  /** Carry covers along (`general/carry.ts`); false only for A/B diagnostics. */
  carry?: boolean;
}

export const GENERAL_DEFAULTS: GeneralOptions = {
  ds: 0.125,
  turn: 0.003,
  denseCheck: true,
  sigma: 0,
  blurParts: false,
  traceTails: false,
};

export class GeneralOutline {
  readonly union: DiscUnion;
  readonly frames: VertexFrames[];

  constructor(
    readonly surfaces: ImplicitShape[],
    readonly meshes: TriMesh[],
    readonly width: WidthJet,
  ) {
    this.union = new DiscUnion(surfaces, meshes, width);
    this.frames = surfaces.map((s, i) => vertexFrames(s, meshes[i], width));
  }

  view(view: OrthoView, opt: Partial<GeneralOptions> = {}): ViewOutline {
    const o = { ...GENERAL_DEFAULTS, ...opt };
    const relink: RelinkStats = { badLinks: 0, forks: 0, failed: 0 };
    const unfinished0 = this.union.unfinished;
    const time = { trace: 0, trim: 0, resample: 0, check: 0, blur: 0 };
    // with traceTails, a view that fails still returns what was traced before the failure
    const tailTrace: string[] | undefined = o.traceTails ? [] : undefined;
    const fail = (reason: string, loops: GeneratorLoop[] = []): ViewOutline => ({
      valid: false,
      reason,
      arcs: [],
      corners: [],
      tv: NaN,
      length: NaN,
      loops,
      denseHidden: 0,
      tails: 0,
      tailInfo: [],
      tailsHidden: 0,
      tailMisses: [],
      outwardCorners: 0,
      relink,
      unfinished: this.union.unfinished - unfinished0,
      time,
      tailTrace,
    });
    let t = performance.now();
    const lap = () => {
      const n = performance.now(),
        d = (n - t) / 1000;
      t = n;
      return d;
    };
    const loops: GeneratorLoop[] = [];
    for (let s = 0; s < this.surfaces.length; s++)
      for (const sigma of [1, -1]) {
        const l = traceGenerator(
          this.surfaces[s],
          s,
          this.meshes[s],
          this.width,
          view,
          sigma,
          this.frames[s],
        );
        if (!l) return fail(`generator refinement failed (surface ${s}, σ = ${sigma})`);
        loops.push(...relinkLoops(this.surfaces[s], this.width, view, l, relink));
      }
    time.trace = lap();
    this.union.setView(view);
    const ctx: Ctx = {
      surfaces: this.surfaces,
      width: this.width,
      view,
      union: this.union,
      noCarry: o.carry === false,
      stats: {
        tails: 0,
        hidden: 0,
        found: [],
        missed: [],
        trace: tailTrace,
        bisections: o.bisections,
        carry: carryStats(),
      },
    };
    const pieces: { loop: GeneratorLoop; piece: ReturnType<typeof keptPieces> }[] = [];
    for (const loop of loops) {
      const piece = keptPieces(ctx, loop);
      if (!piece) return fail("refinement failed while trimming", loops);
      pieces.push({ loop, piece });
    }
    closeCorners(
      ctx,
      pieces.flatMap(({ loop, piece }) =>
        piece!.map((pc) => ({ surface: loop.surface, sigma: loop.sigma, piece: pc })),
      ),
    );
    time.trim = lap();
    const arcs: Arc[] = [];
    for (const { loop, piece } of pieces)
      for (const pc of piece!) {
        const a = measureArc(ctx, loop.surface, loop.sigma, pc, { ds: o.ds, turn: o.turn });
        if (!a) return fail("refinement failed while resampling", loops);
        arcs.push(a);
      }
    time.resample = lap();
    const denseHidden = o.denseCheck ? this.hiddenCount(view, arcs) : 0;
    time.check = lap();
    const { corners, unmatched } = matchCorners(arcs);
    const res: ViewOutline = {
      valid: true,
      arcs,
      corners,
      tv: arcs.reduce((x, a) => x + a.tv, 0),
      length: arcs.reduce((x, a) => x + a.length, 0),
      loops,
      denseHidden,
      tails: ctx.stats!.tails,
      tailInfo: ctx.stats!.found,
      tailsHidden: ctx.stats!.hidden,
      tailMisses: ctx.stats!.missed,
      tailTrace: ctx.stats!.trace,
      carry: ctx.stats!.carry,
      outwardCorners: corners.filter((c) => c.angle > 1e-9).length,
      relink,
      unfinished: this.union.unfinished - unfinished0,
      time,
    };
    if (unmatched > 0)
      return { ...res, valid: false, reason: `${unmatched} arc ends without a matching start` };
    if (denseHidden > 0)
      return { ...res, valid: false, reason: `${denseHidden} resampled points are hidden` };
    if (o.sigma > 0) {
      res.blur = blurView(arcs, o.sigma, o.blurParts);
      time.blur = lap();
      if (res.blur.problem) return { ...res, valid: false, reason: `loops: ${res.blur.problem}` };
    }
    return res;
  }

  /** The dense trimming check: interior arc points that another disc covers. */
  hiddenCount(view: OrthoView, arcs: Arc[]) {
    this.union.setView(view);
    let n = 0;
    for (const a of arcs)
      for (let i = 1; i + 1 < a.pts.length; i++) {
        const pt = a.pts[i];
        if (this.union.depth(pt.q, { surface: a.surface, p: pt.p }, KEEP_TOL).other > KEEP_TOL) n++;
      }
    return n;
  }
}
