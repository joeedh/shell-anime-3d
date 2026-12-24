import type { V3 } from "../../src/widthfield/outline";
import { orthoView } from "../../src/widthfield/outline";
import type { generalModel } from "../../src/widthfield/general/solve_model";
import { hemisphereViews, rng, rotatedViews } from "../../src/widthfield/views";
import { digest, mean, viewParts } from "./band";
import type { ViewParts } from "./band";
import { angleDeg } from "./coupling";
import { ramp, saveFigure, svgDoc, text } from "./plot";
import { fmt, store } from "./study";
import type { readStore } from "./study";

/**
 * Shared by the solve-view study (`docs/plans/width-field-views.md`): its view sets, resumable
 * scores, and the statistic it decides on.
 */

/** The views the coupling study and its controls solved on. */
export const SOLVE16 = hemisphereViews(16);
/** The test views: never solved on, and not filtered by their angle to the solve views. */
export const TEST = rotatedViews(128, 23);
/** For following a solve and choosing a checkpoint, so that TEST is only used for ends. */
export const VAL = rotatedViews(64, 53);

/**
 * One direction `deg` away from each of `from`, at a seeded random azimuth, redrawn until the view
 * it was made from is also the nearest one (so `deg` is its distance from the whole set).
 */
export function offsetViews(from: V3[], deg: number, seed: number): V3[] {
  const r = rng(seed),
    t = (deg * Math.PI) / 180;
  return from.map((d, i) => {
    const a: V3 = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    const cross = (p: V3, q: V3): V3 => [
      p[1] * q[2] - p[2] * q[1],
      p[2] * q[0] - p[0] * q[2],
      p[0] * q[1] - p[1] * q[0],
    ];
    const u0 = cross(a, d),
      l = Math.hypot(...u0);
    const u: V3 = [u0[0] / l, u0[1] / l, u0[2] / l],
      v = cross(d, u);
    for (let k = 0; k < 1000; k++) {
      const z = 2 * Math.PI * r();
      const o = [0, 1, 2].map(
        (j) => Math.cos(t) * d[j] + Math.sin(t) * (Math.cos(z) * u[j] + Math.sin(z) * v[j]),
      ) as unknown as V3;
      if (from.every((e, j) => j === i || angleDeg(o, e) >= deg)) return o;
    }
    throw new Error(`no direction ${deg}° from view ${i} is nearer to it than to every other view`);
  });
}

/** The store key of a field's scores on a view set (`scoreViews`). */
export const scoreKey = (c: Float64Array, dirs: V3[]) =>
  `score-${digest(c)}-${digest(dirs.flatMap((d) => [...d]))}`;

/**
 * The blurred TV of a field on a view set, saved in chunks so a stopped run resumes. The key
 * is made of the digests of the coefficients and the directions, so a field is scored once
 * whatever it is called. `from` is another study's store, or a list of them, to read first (its scores must come
 * from the same outline code); `readOnly` throws instead of scoring.
 */
export function scoreViews(
  name: string,
  M: ReturnType<typeof generalModel>,
  c: Float64Array,
  dirs: V3[],
  chunk = 16,
  opts: { from?: ReturnType<typeof readStore> | ReturnType<typeof readStore>[]; readOnly?: boolean } = {},
): (ViewParts | null)[] {
  const key = scoreKey(c, dirs);
  // complete scores found in `from` (in order) are reused; new ones are written to this study's own store
  const from = opts.from === undefined ? [] : Array.isArray(opts.from) ? opts.from : [opts.from];
  const found = from.map((s) => s.get<(ViewParts | null)[]>(key)).find((v) => v && v.length >= dirs.length);
  const out = found ?? store.get<(ViewParts | null)[]>(key) ?? [];
  if (opts.readOnly && out.length < dirs.length)
    throw new Error(`${name}: no stored scores (${key}); not rescoring`);
  while (out.length < dirs.length) {
    const t0 = performance.now(),
      part = dirs.slice(out.length, out.length + chunk);
    out.push(
      ...viewParts(
        M,
        c,
        part.map((d) => orthoView(d)),
      ),
    );
    store.log(
      `${name}: ${out.length} of ${dirs.length} views scored (${((performance.now() - t0) / 1000 / part.length).toFixed(1)} s per view)`,
    );
    store.put(key, out);
  }
  return out;
}

export const meanE = (v: (ViewParts | null)[]) => mean(v.flatMap((p) => (p ? [p.tv] : [])));
export const invalid = (v: (ViewParts | null)[]) => v.flatMap((p, i) => (p ? [] : [i]));

export interface Ratio {
  /** Mean E of B over that of A, over the views valid in both. */
  r: number;
  ci: [number, number];
  n: number;
  /** The same ratio without the two views whose removal moves it most. */
  trimmed: number;
  influential: number[];
}

/** The ratio of mean E, B over A, paired by view, with a bootstrap 95% interval over the views. */
export function ratioOfMeans(label: string, A: (ViewParts | null)[], B: (ViewParts | null)[]): Ratio {
  const idx = A.flatMap((a, i) => (a && B[i] ? [i] : []));
  const a = idx.map((i) => A[i]!.tv),
    b = idx.map((i) => B[i]!.tv);
  const n = idx.length,
    sa = a.reduce((x, y) => x + y, 0),
    sb = b.reduce((x, y) => x + y, 0),
    r = sb / sa;
  const R = rng(13),
    boots: number[] = [];
  for (let k = 0; k < 10000; k++) {
    let x = 0,
      y = 0;
    for (let j = 0; j < n; j++) {
      const q = Math.floor(R() * n);
      x += a[q];
      y += b[q];
    }
    boots.push(y / x);
  }
  boots.sort((x, y) => x - y);
  const ci: [number, number] = [boots[250], boots[9749]];
  const worst = idx
    .map((_, j) => ({ j, d: Math.abs((sb - b[j]) / (sa - a[j]) - r) }))
    .sort((x, y) => y.d - x.d)
    .slice(0, 2)
    .map((x) => x.j);
  const trimmed = worst.reduce((x, j) => x - b[j], sb) / worst.reduce((x, j) => x - a[j], sa);
  const out = { r, ci, n, trimmed, influential: worst.map((j) => idx[j]) };
  store.log(
    `${label}: mean E ${fmt(sa / n)} → ${fmt(sb / n)}, ratio ${r.toFixed(4)} [${ci.map((x) => x.toFixed(4)).join(", ")}] ` +
      `over ${n} of ${A.length} views; ${trimmed.toFixed(4)} without views ${out.influential.join(", ")}`,
  );
  return out;
}

/** Per-view E over the hemisphere, seen from above (equal-area), with the solve views as crosses. */
export function hemisphereFigure(
  path: string,
  title: string,
  dirs: V3[],
  panels: { name: string; v: (ViewParts | null)[]; solve: V3[] }[],
) {
  const R = 150,
    W = 2 * R + 30;
  const top = Math.max(...panels.flatMap((p) => p.v.map((x) => x?.tv ?? 0)));
  const at = (d: V3, x0: number): [number, number] => {
    const s = d[2] < 0 ? -1 : 1,
      k = R / Math.sqrt(1 + s * d[2]);
    return [x0 + s * d[0] * k, 60 + R - s * d[1] * k];
  };
  const body = [text(10, 20, title, { bold: true, size: 14 })];
  panels.forEach((p, k) => {
    const x0 = 15 + R + k * W;
    body.push(text(x0, 48, `${p.name}: mean ${meanE(p.v).toFixed(3)}`, { anchor: "middle" }));
    body.push(`<circle cx="${x0}" cy="${60 + R}" r="${R}" fill="none" stroke="#999"/>`);
    dirs.forEach((d, i) => {
      const [x, y] = at(d, x0),
        e = p.v[i];
      const fill = e ? `rgb(${ramp(e.tv / top).join(",")})` : "#e15759";
      body.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="8" fill="${fill}"/>`);
    });
    for (const d of p.solve) {
      const [x, y] = at(d, x0);
      body.push(
        `<path d="M${(x - 4).toFixed(1)} ${(y - 4).toFixed(1)}l8 8m0 -8l-8 8" stroke="#e15759" stroke-width="2"/>`,
      );
    }
  });
  body.push(
    text(
      10,
      2 * R + 85,
      `dark = 0, bright = ${top.toFixed(2)}; crosses are the solve views, red dots invalid`,
    ),
  );
  return saveFigure(path, svgDoc(panels.length * W + 10, 2 * R + 100, body));
}

/** Two-sided 95% points of Student's t; between tabulated df the smaller df's (wider) is used. */
const T975: [number, number][] = [
  [1, 12.706],
  [2, 4.303],
  [3, 3.182],
  [4, 2.776],
  [5, 2.571],
  [6, 2.447],
  [7, 2.365],
  [8, 2.306],
  [9, 2.262],
  [10, 2.228],
  [12, 2.179],
  [15, 2.131],
  [20, 2.086],
  [30, 2.042],
];
export const t975 = (df: number) =>
  df > 30 ? 1.96 : T975.reduce((q, [d, t]) => (d <= df ? t : q), T975[0][1]);

export interface RunLevel {
  /** exp of the difference of mean log E per run, arm over baseline. */
  r: number;
  ci: [number, number];
  /** Pooled within-arm sd of log E per run, and its degrees of freedom. */
  s: number;
  df: number;
  views: number;
  verdict: "helps" | "doesn't help" | "undecided" | "too few runs";
}

/**
 * The stage B statistic: each run's log mean E over the views valid in every field given, an
 * arm's effect as the difference of run means against the baseline, and a t interval whose scatter
 * is pooled over every arm in `pool` (lists of runs' per-view scores, the baseline among them).
 * Views in `exclude` are left out.
 */
export function runLevel(
  label: string,
  base: (ViewParts | null)[][],
  arm: (ViewParts | null)[][],
  pool: (ViewParts | null)[][][],
  bar = 0.95,
  exclude: number[] = [],
): RunLevel {
  const all = [...base, ...arm, ...pool.flat()];
  const idx = all[0].map((_, i) => i).filter((i) => !exclude.includes(i) && all.every((v) => v[i] !== null));
  const y = (v: (ViewParts | null)[]) => Math.log(mean(idx.map((i) => v[i]!.tv)));
  let ss = 0,
    df = 0;
  for (const g of pool) {
    const ys = g.map(y),
      m = mean(ys);
    ss += ys.reduce((a, x) => a + (x - m) ** 2, 0);
    df += g.length - 1;
  }
  const d = mean(arm.map(y)) - mean(base.map(y));
  const s = df > 0 ? Math.sqrt(ss / df) : NaN;
  const h = df > 0 ? t975(df) * s * Math.sqrt(1 / arm.length + 1 / base.length) : NaN;
  const ci: [number, number] = [Math.exp(d - h), Math.exp(d + h)];
  const r = Math.exp(d);
  const verdict =
    df < 1 || !arm.length || !base.length
      ? "too few runs"
      : r > bar
        ? "doesn't help"
        : ci[1] < 1
          ? "helps"
          : "undecided";
  store.log(
    `${label}: ${arm.length} runs against ${base.length}, ratio ${r.toFixed(4)} [${ci.map((x) => x.toFixed(4)).join(", ")}] ` +
      `over ${idx.length} views; run scatter ${(s * 100).toFixed(1)}% (df ${df}); ${verdict}`,
  );
  return { r, ci, s, df, views: idx.length, verdict };
}
