import { arcPoint, between, KEEP_TOL } from "../../src/widthfield/general/arcs";
import type { CornerBisection, Ctx } from "../../src/widthfield/general/arcs";
import { projectToSurface } from "../../src/widthfield/general/mesh";
import type { GeneralOutline } from "../../src/widthfield/general/model";
import type { MaximaTrace, SeedTrace } from "../../src/widthfield/general/union";
import type { OrthoView, V3 } from "../../src/widthfield/outline";
import { linePlot, saveFigure, svgDoc, text } from "./plot";

/**
 * Lost cover, step 0 (`docs/plans/lost-cover.md`): for one overrunning corner() bisection (depth
 * −margin at lo), the depth searches at lo and hi traced, rerun with the snap off and from extra
 * seeds, the Hessian of f at own.p, a scan of D = max(other, 0) across the edge, and the class.
 * Runs after `view()` returns, on the same `GeneralOutline` (its union is still on this view).
 */

const HI = [
  [4, 5, 6],
  [5, 7, 8],
  [6, 8, 9],
];
const dist3 = (a: readonly number[], b: readonly number[]) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const e3 = (x: number) => (Number.isFinite(x) ? x.toExponential(3) : String(x));

/** f(y) = w(y) − |P(y) − q|, as `refineMax` computes it. */
function fAt(g: GeneralOutline, view: OrthoView, q: readonly number[], y: readonly number[]) {
  const { e1, e2 } = view;
  const P0 = y[0] * e1[0] + y[1] * e1[1] + y[2] * e1[2] - q[0],
    P1 = y[0] * e2[0] + y[1] * e2[1] + y[2] * e2[2] - q[1];
  return g.width.jet(y as unknown as V3)[0] - Math.hypot(P0, P1);
}

/** The eigenvalues of f's Riemannian Hessian on surface s at x (the formula in `refineMax`). */
export function hessianEig(
  g: GeneralOutline,
  view: OrthoView,
  s: number,
  q: readonly number[],
  x: readonly number[],
) {
  const { e1, e2 } = view;
  const Fj = g.surfaces[s].jet(x as unknown as V3),
    wj = g.width.jet(x as unknown as V3);
  const gl = Math.hypot(Fj[1], Fj[2], Fj[3]);
  const n = [Fj[1] / gl, Fj[2] / gl, Fj[3] / gl];
  const P0 = x[0] * e1[0] + x[1] * e1[1] + x[2] * e1[2] - q[0],
    P1 = x[0] * e2[0] + x[1] * e2[1] + x[2] * e2[2] - q[1];
  const r = Math.hypot(P0, P1);
  const u = [P0 / r, P1 / r];
  const v = [0, 1, 2].map((i) => u[0] * e1[i] + u[1] * e2[i]);
  const gf = [0, 1, 2].map((i) => wj[1 + i] - v[i]);
  const Hf = [0, 1, 2].map((i) =>
    [0, 1, 2].map((j) => wj[HI[i][j]] - (e1[i] * e1[j] + e2[i] * e2[j] - v[i] * v[j]) / r),
  );
  const nf = n[0] * gf[0] + n[1] * gf[1] + n[2] * gf[2];
  const a = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const an = a[0] * n[0] + a[1] * n[1] + a[2] * n[2];
  const t1 = [a[0] - an * n[0], a[1] - an * n[1], a[2] - an * n[2]];
  const l1 = Math.hypot(t1[0], t1[1], t1[2]);
  for (let i = 0; i < 3; i++) t1[i] /= l1;
  const t2 = [n[1] * t1[2] - n[2] * t1[1], n[2] * t1[0] - n[0] * t1[2], n[0] * t1[1] - n[1] * t1[0]];
  const T = [t1, t2];
  const A = T.map((ta) =>
    T.map((tb) => {
      let h = 0;
      for (let i = 0; i < 3; i++)
        for (let j = 0; j < 3; j++) h += ta[i] * (Hf[i][j] - (nf * Fj[HI[i][j]]) / gl) * tb[j];
      return h;
    }),
  );
  const m = (A[0][0] + A[1][1]) / 2,
    R = Math.hypot((A[0][0] - A[1][1]) / 2, A[0][1]);
  return { lo: m - R, hi: m + R, tangent: T, normal: n };
}

interface Found {
  f: number;
  p: number[];
  endDist: number;
  from: string;
  /** f at the start, for a vertex start. */
  fSeed?: number;
}

export interface CoverReport {
  cls: string;
  lines: string[];
}

/** A union depth call with the sink on, returning `other` and the trace. */
function traced(
  g: GeneralOutline,
  q: readonly [number, number],
  own: { surface: number; p: V3 },
  stop = Infinity,
) {
  const u = g.union;
  u.traceSink = [];
  const d = u.depth(q, own, stop);
  const tr: MaximaTrace = u.traceSink[0];
  u.traceSink = undefined;
  return { d, tr };
}

const seedLine = (x: SeedTrace) =>
  `v${x.v} fSeed ${e3(x.fSeed)} seedDist ${e3(x.seedDist)} → f ${x.f === null ? "null" : x.f.toExponential(6)} endDist ${e3(x.endDist)} ${x.exit} ${x.iters}${x.copy ? " copy" : ""}`;

/**
 * Analyses one overrunning bisection. Ascents from every vertex within R are the oracle
 * (`DiscUnion.near`, no f filter), with the snap off; the class follows the plan's order.
 */
export function analyseOverrun(
  g: GeneralOutline,
  view: OrthoView,
  b: CornerBisection,
  tag: string,
  fig?: string,
): CoverReport {
  const u = g.union,
    s = b.surface;
  const lines: string[] = [];
  const say = (x: string) => lines.push(`${tag}: ${x}`);
  const own = (pt: { p: V3 }) => ({ surface: s, p: pt.p });
  const lo = b.best,
    hi = b.hiPt;
  const dq = Math.hypot(hi.q[0] - lo.q[0], hi.q[1] - lo.q[1]),
    dp = dist3(hi.p, lo.p);
  say(
    `${b.end ? "start" : "end"} at ${b.at}: m lo ${b.lo} hi ${b.hi}; dLo ${e3(b.dLo)} dHi ${e3(b.dHi)}; ` +
      `|q_hi − q_lo| ${e3(dq)}, |p_hi − p_lo| ${e3(dp)}; lo q (${lo.q[0].toFixed(9)}, ${lo.q[1].toFixed(9)})`,
  );
  // production at lo and hi: the sign test (stopAbove) and the full call
  const loS = traced(g, lo.q, own(lo), KEEP_TOL),
    loF = traced(g, lo.q, own(lo)),
    hiS = traced(g, hi.q, own(hi), KEEP_TOL),
    hiF = traced(g, hi.q, own(hi));
  for (const [nm, t] of [
    ["lo sign test", loS],
    ["lo full", loF],
    ["hi sign test", hiS],
    ["hi full", hiF],
  ] as const) {
    say(
      `${nm}: other ${e3(t.d.other)}, D ${e3(t.d.D)}${t.tr.early ? `; early exit at v${t.tr.early.v} f ${e3(t.tr.early.f)}` : ""}; ${t.tr.seeds.length} seeds`,
    );
    for (const x of t.tr.seeds) say(`  ${nm} seed ${seedLine(x)}`);
  }
  // seeds at hi that aren't seeds at lo: which neighbour beats each at lo, and by how much
  const loVs = new Set(loF.tr.seeds.map((x) => x.v));
  for (const x of hiF.tr.seeds.filter((y) => !loVs.has(y.v))) {
    const L = g.union.vertexAt(x.v, lo.q),
      Hh = g.union.vertexAt(x.v, hi.q);
    const nb = L.nb.map((w) => {
      const a = g.union.vertexAt(w, lo.q),
        c = g.union.vertexAt(w, hi.q);
      return { w, dLo: a.f - L.f, dHi: c.f - Hh.f, inR: a.inR };
    });
    const top = nb.filter((n) => n.inR).sort((a, c) => c.dLo - a.dLo)[0];
    say(
      `hi seed v${x.v} not a seed at lo: f lo ${L.f.toExponential(12)} hi ${Hh.f.toExponential(12)}, inR ${L.inR}/${Hh.inR}; ` +
        `highest neighbour at lo v${top?.w} by ${e3(top?.dLo ?? NaN)} (at hi ${e3(top?.dHi ?? NaN)}); ` +
        `neighbours outside R ${nb.filter((n) => !n.inR).length} of ${nb.length}; ties ${nb.filter((n) => n.dLo === 0).length}`,
    );
  }
  // hi's other maximum (the cover the bisection saw), from the full call
  const hiOther = hiF.d.maxima
    .filter((m) => !(m.surface === s && dist3(m.p, hi.p) < 1e-5))
    .sort((a, c) => c.f - a.f)[0];
  const Dhi = Math.max(hiF.d.other, 0);
  // the Hessian at own.p, at lo
  const H = hessianEig(g, view, s, lo.q, lo.p);
  say(`Hessian of f at own.p (lo): ${e3(H.lo)}, ${e3(H.hi)}`);
  // snap off: production's seeds rerun, then the oracle and the extra seeds, all at lo
  const found: Found[] = [];
  const nonOwn = (p: readonly number[]) => dist3(p, lo.p) > 1e-5;
  const tryFrom = (from: string, x0: readonly number[], fSeed?: number) => {
    const x = [x0[0], x0[1], x0[2]];
    if (!projectToSurface(g.surfaces[s], x)) return;
    const r = u.ascend(s, lo.q, x, lo.p);
    if (r.f === null) return;
    found.push({ f: r.f, p: x, endDist: dist3(x, lo.p), from: `${from} (${r.exit} ${r.iters})`, fSeed });
  };
  const verts = u.near(lo.q);
  const byV = new Map(verts.map((n) => [n.v, n]));
  u.snap = false;
  try {
    // vertices are on the mesh, not the surface: production refines from them unprojected
    for (const x of loF.tr.seeds) {
      const y = [...byV.get(x.v)!.p];
      const r = u.ascend(s, lo.q, y, lo.p);
      if (r.f !== null)
        found.push({
          f: r.f,
          p: y,
          endDist: dist3(y, lo.p),
          from: `production seed v${x.v} (${r.exit} ${r.iters})`,
        });
    }
    const prodNonOwn = found.filter((x) => nonOwn(x.p));
    const nProd = found.length;
    for (const n of verts) {
      const y = [...n.p];
      const r = u.ascend(s, lo.q, y, lo.p);
      if (r.f !== null)
        found.push({
          f: r.f,
          p: y,
          endDist: dist3(y, lo.p),
          from: `vertex v${n.v} f ${e3(n.f)} (${r.exit} ${r.iters})`,
          fSeed: n.f,
        });
    }
    const nVert = found.length - nProd;
    for (const h of [1e-4, 1e-2])
      for (const [a, c] of [
        [1, 0],
        [0, 1],
        [-1, 0],
        [0, -1],
      ])
        tryFrom(
          `own.p + ${h} (${a}, ${c})`,
          [0, 1, 2].map((i) => lo.p[i] + h * (a * H.tangent[0][i] + c * H.tangent[1][i])),
        );
    for (const m of hiF.d.maxima) if (nonOwn(m.p)) tryFrom(`hi's maximum f ${e3(m.f)}`, m.p);
    // distinct non-own maxima at lo, clustered at 1e-6
    const distinct: Found[] = [];
    for (const x of found.filter((x) => nonOwn(x.p)).sort((a, c) => c.f - a.f))
      if (!distinct.some((y) => dist3(y.p, x.p) < 1e-6)) distinct.push(x);
    say(
      `snap off at lo: ${nProd} production seeds, ${nVert} vertices within R, 8 perturbed, hi's maxima; ` +
        `${distinct.length} distinct non-own maxima`,
    );
    for (const x of distinct.slice(0, 8))
      say(`  maximum f ${x.f.toExponential(9)} endDist ${e3(x.endDist)} from ${x.from}`);
    const near = (x: Found) => Math.abs(x.f - Dhi) <= 1e-3 && x.f > -u.margin;
    // L4: hi's other is own's flat hill: noise-level f, beyond the snap, joined to own.p by f ≥ −1e-11
    let pathMin = NaN;
    if (hiOther) {
      pathMin = Infinity;
      for (let k = 1; k < 20; k++) {
        const y = [0, 1, 2].map((i) => hi.p[i] + (k / 20) * (hiOther.p[i] - hi.p[i]));
        if (projectToSurface(g.surfaces[s], y)) pathMin = Math.min(pathMin, fAt(g, view, hi.q, y));
      }
      say(
        `hi's other: f ${hiOther.f.toExponential(9)} at ${e3(dist3(hiOther.p, hi.p))} from own.p; ` +
          `least f on the path to own.p ${e3(pathMin)}`,
      );
    }
    const stall = loF.tr.seeds.some((x) => x.exit === "stall");
    // L9: the maximum is reached only from vertices at f ≤ −margin, which production never seeds
    const reach = found.filter((x) => nonOwn(x.p) && near(x));
    const l9 = reach.length > 0 && reach.every((x) => x.fSeed !== undefined && x.fSeed <= -u.margin);
    const scan = scanEdge(g, view, b);
    say(`scan: ${scan.xs.length} points, ${scan.bad} Lipschitz violations of D (|ΔD| > |Δq| + 2e-12)`);
    let cls: string;
    if (dq > 1e-6 || dp > 1e-3) cls = "L6 branch jump";
    else if (hiOther && Math.abs(hiOther.f) <= 1e-11 && dist3(hiOther.p, hi.p) > 1e-3 && pathMin >= -1e-11)
      cls = "L4 phantom at hi";
    else if (H.hi >= -1e-9) cls = "L7 own not a strict maximum";
    else if (prodNonOwn.some(near)) cls = "L1 snap";
    else if (distinct.some(near)) cls = l9 ? "L9 thin rim" : "L2 no seed";
    else if (stall) cls = "L8 stall";
    else cls = "unexplained";
    say(`class: ${cls}`);
    if (fig) coverFigure(fig, tag, view, b, scan, distinct, hiF.d.maxima, Dhi);
    return { cls, lines };
  } finally {
    u.snap = true;
  }
}

/** D = max(other, 0) along the chord, log-spaced toward the edge, with the Lipschitz check. */
function scanEdge(g: GeneralOutline, view: OrthoView, b: CornerBisection) {
  const ctx: Ctx = { surfaces: g.surfaces, width: g.width, view, union: g.union };
  const edge = (b.lo + b.hi) / 2;
  const offs = [
    ...Array.from({ length: 20 }, (_, k) => -(10 ** (-3 - (k * 11) / 19))),
    0,
    ...Array.from({ length: 20 }, (_, k) => 10 ** (-14 + (k * 11) / 19)),
  ];
  const xs: number[] = [],
    ys: number[] = [],
    qs: [number, number][] = [];
  for (const o of offs) {
    const p = between(ctx, b.surface, b.sigma, b.inside.p, b.outside.p, edge + o);
    if (!p) continue;
    const pt = arcPoint(ctx, b.surface, b.sigma, p);
    const d = g.union.depth(pt.q, { surface: b.surface, p: pt.p }).other;
    xs.push(o === 0 ? 0 : Math.sign(o) * (15 + Math.log10(Math.abs(o))));
    ys.push(Math.max(d, 0));
    qs.push(pt.q);
  }
  let bad = 0;
  for (let i = 1; i < ys.length; i++)
    if (Math.abs(ys[i] - ys[i - 1]) > Math.hypot(qs[i][0] - qs[i - 1][0], qs[i][1] - qs[i - 1][1]) + 2e-12)
      bad++;
  return { xs, ys, bad };
}

/** The scan, and the maxima at lo (snap off) and at hi on the screen. */
function coverFigure(
  path: string,
  tag: string,
  view: OrthoView,
  b: CornerBisection,
  scan: { xs: number[]; ys: number[]; bad: number },
  atLo: Found[],
  atHi: { p: V3; f: number }[],
  Dhi: number,
) {
  const { xs, ys, bad } = scan;
  const pr = (p: readonly number[]) => [
    p[0] * view.e1[0] + p[1] * view.e1[1] + p[2] * view.e1[2],
    p[0] * view.e2[0] + p[1] * view.e2[1] + p[2] * view.e2[2],
  ];
  const own = pr(b.best.p);
  const body = [
    text(
      10,
      20,
      `${tag}: D = max(other, 0) across the edge (${bad} Lipschitz violations); D at hi ${e3(Dhi)}`,
      {
        bold: true,
        size: 14,
      },
    ),
    linePlot([{ name: "D", x: xs, y: ys, color: "#1f77b4", points: true }], {
      x: 10,
      y: 40,
      w: 540,
      h: 420,
      title: "D along the chord; x = ±(15 + log10 |m − edge|)",
      xLabel: "signed log offset",
    }),
    linePlot(
      [
        { name: "own.p (lo)", x: [own[0]], y: [own[1]], color: "#000", points: true },
        {
          name: "maxima at lo, snap off",
          x: atLo.map((x) => pr(x.p)[0]),
          y: atLo.map((x) => pr(x.p)[1]),
          color: "#2ca02c",
          points: true,
        },
        {
          name: "maxima at hi",
          x: atHi.map((x) => pr(x.p)[0]),
          y: atHi.map((x) => pr(x.p)[1]),
          color: "#d62728",
          points: true,
        },
      ],
      {
        x: 570,
        y: 40,
        w: 540,
        h: 420,
        title: "generator points, screen projection",
        xLabel: "px",
        equal: true,
      },
    ),
  ];
  saveFigure(path, svgDoc(1120, 480, body));
}

/** The oracle at q: snap-off ascents from every vertex within R; the highest maximum beyond `far` of own.p. */
export function oracleTop(
  g: GeneralOutline,
  q: readonly [number, number],
  own: { surface: number; p: V3 },
  far = 1e-2,
) {
  const u = g.union;
  let top: { f: number; p: number[]; surface: number } | undefined;
  u.snap = false;
  try {
    for (const n of u.near(q)) {
      const y = [...n.p];
      const r = u.ascend(n.surface, q, y, n.surface === own.surface ? own.p : undefined);
      if (r.f === null || (n.surface === own.surface && dist3(y, own.p) <= far)) continue;
      if (!top || r.f > top.f) top = { f: r.f, p: y, surface: n.surface };
    }
  } finally {
    u.snap = true;
  }
  return top;
}

/** The least f at q on the straight path from a to b, projected onto surface s (20 samples). */
export function pathMin(
  g: GeneralOutline,
  view: OrthoView,
  s: number,
  q: readonly number[],
  a: readonly number[],
  b: readonly number[],
) {
  let m = Infinity;
  for (let k = 1; k < 20; k++) {
    const y = [0, 1, 2].map((i) => a[i] + (k / 20) * (b[i] - a[i]));
    if (projectToSurface(g.surfaces[s], y)) m = Math.min(m, fAt(g, view, q, y));
  }
  return m;
}

/**
 * The carry's checks (`docs/plans/lost-cover.md`, the final design): at each bisection the carry
 * touched, the oracle at `best` (no cover above 1e-9 beyond 1e-2 of own.p: the end is at its
 * corner) and at the hi point (its cover is a separate hill: the path from own.p dips below
 * −1e-11); and the same path test for every point the carry flipped.
 */
export function checkCarry(
  g: GeneralOutline,
  view: OrthoView,
  bis: CornerBisection[],
  flipped: { surface: number; q: [number, number]; p: V3; cover: { surface: number; p: V3 }; f: number }[],
  tag: string,
) {
  const lines: string[] = [];
  let atCorner = 0,
    notAtCorner = 0,
    overHidden = 0;
  for (const b of bis) {
    if (!b.carried && !b.resets) continue;
    const s = b.surface;
    const lo = oracleTop(g, b.best.q, { surface: s, p: b.best.p });
    const hi = oracleTop(g, b.hiPt.q, { surface: s, p: b.hiPt.p }, 1e-5);
    const path = hi ? pathMin(g, view, s, b.hiPt.q, b.hiPt.p, hi.p) : NaN;
    const ok = !lo || lo.f <= 1e-9;
    if (ok) atCorner++;
    else notAtCorner++;
    if (hi && !(path < -1e-11)) overHidden++;
    lines.push(
      `${tag}: carried bisection, ${b.end ? "start" : "end"} at ${b.at}: ${b.carried} midpoints hidden by the carry, ${b.resets} resets; ` +
        `dLo ${e3(b.dLo)} dHi ${e3(b.dHi)}; end (${b.best.q[0].toFixed(9)}, ${b.best.q[1].toFixed(9)}); ` +
        `oracle at lo ${lo ? `f ${e3(lo.f)} at ${e3(dist3(lo.p, b.best.p))}` : "none"}${ok ? "" : " (NOT AT THE CORNER)"}; ` +
        `oracle at hi ${hi ? `f ${e3(hi.f)} at ${e3(dist3(hi.p, b.hiPt.p))}, least f on the path ${e3(path)}` : "none"}` +
        (hi && !(path < -1e-11) ? " (OWN'S HILL?)" : ""),
    );
  }
  for (const x of flipped) {
    const path = pathMin(g, view, x.cover.surface, x.q, x.p, x.cover.p);
    if (!(path < -1e-11)) overHidden++;
    lines.push(
      `${tag}: flipped (${x.q[0].toFixed(6)}, ${x.q[1].toFixed(6)}) by f ${e3(x.f)} at ${e3(dist3(x.p, x.cover.p))}, least f on the path ${e3(path)}` +
        (path < -1e-11 ? "" : " (OWN'S HILL?)"),
    );
  }
  return { lines, atCorner, notAtCorner, overHidden };
}
