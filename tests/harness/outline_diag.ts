import type { GeneralOutline, ViewOutline } from "../../src/widthfield/general/model";
import { generatorAt } from "../../src/widthfield/general/contour";
import type { OrthoView } from "../../src/widthfield/outline";
import { store } from "./study";

/** Outline diagnostics shared by the validity-edge tool and the lost-trial census. */

/**
 * Traced loop segments whose chord does not follow the generator: |t·u| below 0.3 at either
 * end (t the generator's unit tangent, u the unit chord), or a chord that reverses the previous
 * one (u·u_prev < 0: a zigzag through a single stray vertex, T4 view 3 at 5c6b161).
 */
export function loopHealth(
  tag: string,
  o: ViewOutline,
  f: GeneralOutline,
  view: OrthoView,
  log = true,
): number {
  let total = 0;
  for (const [li, l] of o.loops.entries()) {
    const tangent = (p: readonly number[]) => {
      const G = generatorAt(f.surfaces[l.surface], f.width, view.d, l.sigma, p as [number, number, number]);
      const a = [G.F[1], G.F[2], G.F[3]],
        b = G.grad;
      const t = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const tl = Math.hypot(t[0], t[1], t[2]);
      return t.map((x) => x / tl);
    };
    const ts = l.p.map(tangent);
    let bad = 0;
    const n = l.p.length;
    for (let i = 0; i < n; i++) {
      const a = l.p[i],
        b = l.p[(i + 1) % n];
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const L = Math.hypot(d[0], d[1], d[2]);
      const ca = Math.abs(ts[i][0] * d[0] + ts[i][1] * d[1] + ts[i][2] * d[2]) / L,
        cb = Math.abs(ts[(i + 1) % n][0] * d[0] + ts[(i + 1) % n][1] * d[1] + ts[(i + 1) % n][2] * d[2]) / L;
      const pa = l.p[(i - 1 + n) % n];
      const dp = [a[0] - pa[0], a[1] - pa[1], a[2] - pa[2]];
      const rev = (dp[0] * d[0] + dp[1] * d[1] + dp[2] * d[2]) / (Math.hypot(dp[0], dp[1], dp[2]) * L);
      if (Math.min(ca, cb) >= 0.3 && rev >= 0) continue;
      if (bad++ >= 20 || !log) continue;
      const qa = [
          a[0] * view.e1[0] + a[1] * view.e1[1] + a[2] * view.e1[2],
          a[0] * view.e2[0] + a[1] * view.e2[1] + a[2] * view.e2[2],
        ],
        qb = [
          b[0] * view.e1[0] + b[1] * view.e1[1] + b[2] * view.e1[2],
          b[0] * view.e2[0] + b[1] * view.e2[1] + b[2] * view.e2[2],
        ];
      store.log(
        `${tag}: loop ${li} segment ${i}→${(i + 1) % n}: L ${L.toExponential(3)}, projected chord ${Math.hypot(qb[0] - qa[0], qb[1] - qa[1]).toExponential(3)}, ` +
          `|t·u| ${ca.toExponential(2)}, ${cb.toExponential(2)}, u·u_prev ${rev.toFixed(3)}; p ${a.map((x) => x.toFixed(5)).join(", ")} → ${b.map((x) => x.toFixed(5)).join(", ")}`,
      );
    }
    total += bad;
    if (log) store.log(`${tag}: loop ${li}: ${bad} of ${n} segments with |t·u| < 0.3 at an end or reversing`);
  }
  return total;
}

/** The ends of open arcs that are more than 1e-6 px from every open arc's start. */
export function unmatchedEnds(o: ViewOutline): [number, number][] {
  const open = o.arcs.filter((a) => !a.closed);
  return open
    .map((a) => a.pts[a.pts.length - 1].q)
    .filter((e) => open.every((b) => Math.hypot(b.pts[0].q[0] - e[0], b.pts[0].q[1] - e[1]) > 1e-6));
}
