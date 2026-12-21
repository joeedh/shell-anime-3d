import type { OrthoView, V3 } from "../outline";
import { generatorAt, refineGenerator } from "./contour";
import type { GeneratorLoop } from "./contour";
import type { ImplicitShape } from "./implicit";
import type { WidthJet } from "./width";

/**
 * Repairs traced generator loops (`docs/plans/outline-failures.md`, fix 2). Where two branches
 * pass within about a mesh edge of each other, marching triangles can link a point of one to a
 * point of the other, and refining the points can swap two neighbours.
 *
 * The tangent t = ∇F × ∇c gives every generator curve one direction, so each point has exactly
 * one successor and one predecessor. Links that follow t are kept. From each point left without
 * a successor, a walk along the exact curve finds it: the first traced point it meets.
 */

export interface RelinkStats {
  /** Links that don't follow the curve. */
  badLinks: number;
  /** Points with two successors or two predecessors: usually two swapped neighbours. */
  forks: number;
  /** Groups of loops kept as traced because a walk failed (at an exact saddle of c, say). */
  failed: number;
}

/** Points closer than this are one point (as in `keptPieces`). */
const SAME = 1e-7;
/** A sound link's chord is within this of the mean of its end tangents (unit vectors). */
const MAX_DEVIATION = 0.1;
/** Longest walk to the next traced point (px). */
const MAX_WALK = 40;

const sub = (a: readonly number[], b: readonly number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: readonly number[]) => Math.hypot(a[0], a[1], a[2]);

/** For each point, the first point of `pts` within SAME of it (itself if there is none). */
function firstCopies(pts: V3[]) {
  const first = pts.map((_, i) => i);
  const byX = pts.map((_, i) => i).sort((a, b) => pts[a][0] - pts[b][0]);
  for (let k = 0; k < byX.length; k++)
    for (let l = k + 1; l < byX.length && pts[byX[l]][0] - pts[byX[k]][0] <= SAME; l++) {
      const a = byX[k],
        b = byX[l];
      if (norm(sub(pts[a], pts[b])) <= SAME)
        first[Math.max(a, b)] = Math.min(first[Math.max(a, b)], first[Math.min(a, b)]);
    }
  return first;
}

/**
 * The loops with every point after its true predecessor. `loops` must be all the loops of one
 * surface and σ. Returned untouched when every link is sound, and when a walk fails: a partly
 * relinked set would leave open chains, and failures were seen only at exact saddles.
 */
export function relinkLoops(
  surf: ImplicitShape,
  width: WidthJet,
  view: OrthoView,
  loops: GeneratorLoop[],
  stats?: RelinkStats,
): GeneratorLoop[] {
  if (!loops.length) return loops;
  const { surface, sigma } = loops[0];
  const tangent = (p: V3) => {
    const G = generatorAt(surf, width, view.d, sigma, p);
    const [, ax, ay, az] = G.F,
      b = G.grad;
    const t = [ay * b[2] - az * b[1], az * b[0] - ax * b[2], ax * b[1] - ay * b[0]];
    const l = norm(t);
    return [t[0] / l, t[1] / l, t[2] / l];
  };
  const P = loops.flatMap((l) => l.p);
  const N = P.length;
  const T = P.map(tangent);
  const first = firstCopies(P);

  // the links, each directed along the curve
  const out: number[][] = P.map(() => []),
    into: number[][] = P.map(() => []);
  let badLinks = 0,
    off = 0;
  for (const l of loops) {
    const ids = l.p.map((_, k) => first[off + k]);
    off += l.p.length;
    const ring = ids.filter((id, k) => id !== ids[(k + 1) % ids.length]);
    ring.forEach((i, k) => {
      const j = ring[(k + 1) % ring.length];
      if (i === j) return;
      const u = sub(P[j], P[i]),
        L = norm(u);
      const s = Math.sign(dot(u, T[i]));
      const mean = [T[i][0] + T[j][0], T[i][1] + T[j][1], T[i][2] + T[j][2]],
        ml = norm(mean);
      const off = norm([0, 1, 2].map((a) => (s * u[a]) / L - mean[a] / ml));
      if (!(dot(T[i], T[j]) > 0 && off <= MAX_DEVIATION)) {
        badLinks++;
        return;
      }
      const [a, b] = s > 0 ? [i, j] : [j, i];
      out[a].push(b);
      into[b].push(a);
    });
  }
  const forks = out.filter((x) => x.length > 1).length + into.filter((x) => x.length > 1).length;
  if (stats) {
    stats.badLinks += badLinks;
    stats.forks += forks;
  }
  if (!badLinks && !forks) return loops;

  const succ = new Int32Array(N).fill(-1),
    pred = new Int32Array(N).fill(-1);
  /** How far the walk that found this point's predecessor came; a kept link's is not known. */
  const reach = new Float64Array(N).fill(Infinity);
  for (let i = 0; i < N; i++)
    if (out[i].length === 1 && into[out[i][0]].length === 1) {
      succ[i] = out[i][0];
      pred[out[i][0]] = i;
    }

  /** The first traced point after point a on the exact curve, and the distance to it. */
  const walk = (a: number): { b: number; len: number } | null => {
    let x: V3 = P[a],
      t = T[a],
      h = 0.25,
      len = 0;
    while (len < MAX_WALK) {
      const p0: V3 = [x[0] + h * t[0], x[1] + h * t[1], x[2] + h * t[2]];
      const y = [...p0] as [number, number, number];
      let ty = t,
        turn = 0;
      let ok = refineGenerator(surf, width, view, sigma, y, { n: t as unknown as V3, p0 });
      if (ok) {
        ty = tangent(y);
        const c = dot(t, ty);
        turn = Math.acos(Math.min(1, c));
        ok = c > 0.98 && norm(sub(y, p0)) < 0.25 * h;
      }
      if (!ok) {
        h /= 2;
        if (h < 1e-6) return null;
        continue;
      }
      const d = sub(y, x),
        L = norm(d);
      let best = -1,
        at = Infinity;
      for (let i = 0; i < N; i++) {
        if (first[i] !== i || (i === a && len === 0)) continue;
        const r = sub(P[i], x),
          s = dot(r, d) / L;
        if (!(s > 0 && s <= L + 1e-9 && s < at)) continue;
        // on this step of the curve: within its sagitta of the chord, and running the same way
        const away = norm([0, 1, 2].map((k) => r[k] - (s * d[k]) / L));
        if (away <= (L * turn) / 2 + SAME && dot(T[i], t) > 0.9) {
          at = s;
          best = i;
        }
      }
      if (best >= 0) return { b: best, len: len + at };
      len += L;
      x = y;
      t = ty;
      h = Math.min(0.5, 1.5 * h);
    }
    return null;
  };
  const todo: number[] = [];
  for (let i = 0; i < N; i++) if (first[i] === i && succ[i] < 0) todo.push(i);
  while (todo.length) {
    const a = todo.pop()!;
    const w = walk(a);
    // A point found twice keeps the nearer predecessor, and the other walks again. Its walk
    // must now meet something sooner, so two walks as long as each other are a contradiction.
    if (!w || w.len >= reach[w.b]) {
      if (stats) stats.failed++;
      return loops;
    }
    const old = pred[w.b];
    if (old >= 0) {
      succ[old] = -1;
      todo.push(old);
    }
    succ[a] = w.b;
    pred[w.b] = a;
    reach[w.b] = w.len;
  }

  const seen = new Uint8Array(N);
  const res: GeneratorLoop[] = [];
  for (let i = 0; i < N; i++) {
    if (first[i] !== i || seen[i]) continue;
    const p: V3[] = [];
    for (let k = i; !seen[k]; k = succ[k]) {
      seen[k] = 1;
      p.push(P[k]);
    }
    if (p.length >= 3) res.push({ surface, sigma, p });
  }
  return res;
}
