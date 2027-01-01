import type { V3 } from "../outline";
import type { ArcPoint, Ctx } from "./arcs";
import type { DiscMax, Start } from "./union";

/**
 * Carrying a cover along (`docs/plans/lost-cover.md`, the L2 fix). The depth search seeds its
 * ascents at mesh vertices that are discrete maxima of f, and a cover's hill can have no such
 * vertex at one q and one at the next, 1e-13 px away. A maximum moves continuously with q, so an
 * ascent started from a cover found nearby reaches it whatever the vertices do. f never falls
 * along an ascent, so a carried result above the noise that didn't snap to own certifies that q
 * is hidden.
 */

/** A carried result hides a point only above this: phantoms on own's flat ridge sit near 1e-13. */
export const CARRY_HIDE = 1e-11;
/** A maximum joins the carry only above this. */
export const CARRY_JOIN = 1e-9;
/** At most this many covers are carried through one bisection. */
export const CARRY_MAX = 8;
/** A carried result is a cover for the cut only if it ended this far from own.p (3D). */
export const COVER_FAR = 1e-2;

/** What the carry did in one view (reported in `ViewOutline.carry`). */
export interface CarryStats {
  /** Kept loop points flipped to hidden by a neighbour's cover, and loops whose orientation flipped. */
  flips: number;
  orientFlips: number;
  /** Edges hidden at both ends after a flip that could hold a lens (not searched). */
  lensEdges: number;
  /** Loops with tails and flips (tail crossings get no carried starts). */
  tailLoops: number;
  /** Bisection midpoints hidden by the carry, resets of a bracket, and insides the carry hides. */
  hidden: number;
  resets: number;
  insideHidden: number;
  /** Cuts whose cover came from the carry, and carried covers refused as too near own.p. */
  covers: number;
  nearOwn: number;
  /** Each flipped point and the carried maximum that hid it (for the over-hiding check). */
  flipped: { surface: number; q: [number, number]; p: V3; cover: Start; f: number }[];
}

export const carryStats = (): CarryStats => ({
  flips: 0,
  orientFlips: 0,
  lensEdges: 0,
  tailLoops: 0,
  hidden: 0,
  resets: 0,
  insideHidden: 0,
  covers: 0,
  nearOwn: 0,
  flipped: [],
});

const d3 = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The maxima that aren't own's (1e-5, as in `depth`) with f above CARRY_JOIN, as starts. */
export function startsFrom(maxima: readonly DiscMax[], surface: number, own: V3): Start[] {
  return maxima
    .filter((m) => m.f > CARRY_JOIN && !(m.surface === surface && d3(m.p, own) < 1e-5))
    .map((m) => ({ surface: m.surface, p: [m.p[0], m.p[1], m.p[2]] as V3 }));
}

interface Entry {
  id: number;
  st: Start;
  /** f at the entry's latest ascent. */
  f: number;
}

/** The covers carried through one corner bisection. */
export class Carry {
  private entries: Entry[] = [];
  private next = 0;
  /** The entry that hid the latest hi, never dropped by the cap. */
  decided = -1;

  constructor(
    private readonly ctx: Ctx,
    private readonly surface: number,
  ) {}

  get size() {
    return this.entries.length;
  }

  /** Adds starts, each moving an entry within 1e-4 on its surface or joining as a new one. */
  add(starts: readonly Start[], f = Infinity) {
    for (const st of starts) {
      const e = this.entries.find((x) => x.st.surface === st.surface && d3(x.st.p, st.p) < 1e-4);
      if (e) e.st = st;
      else this.entries.push({ id: this.next++, st, f });
    }
    while (this.entries.length > CARRY_MAX) {
      let k = -1;
      this.entries.forEach((x, i) => {
        if (x.id !== this.decided && (k < 0 || x.f < this.entries[k].f)) k = i;
      });
      this.entries.splice(k, 1);
    }
  }

  /**
   * Ascends from every entry at pt, moving each to its end unless it snapped to own. Returns the
   * highest unsnapped f and its entry, and the results.
   */
  run(pt: ArcPoint) {
    const r = this.ctx.union.fromStarts(
      pt.q,
      { surface: this.surface, p: pt.p },
      this.entries.map((e) => e.st),
    );
    let f = -Infinity,
      id = -1;
    r.forEach((x, i) => {
      const e = this.entries[i];
      if (x.snapped) return;
      e.st = { surface: x.surface, p: x.p };
      e.f = x.f;
      if (x.f > f) ((f = x.f), (id = e.id));
    });
    return { f, id, results: r };
  }
}
