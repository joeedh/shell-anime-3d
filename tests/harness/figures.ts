import { Periodic } from "../../src/widthfield/fourier";
import { orthoView, supportPoint, unionSupportCurve } from "../../src/widthfield/outline";
import type { OrthoView, RadialShape, SearchOptions, V3, WidthField } from "../../src/widthfield/outline";
import {
  colorBar,
  dotPlot,
  imagePanel,
  linePlot,
  renderShape,
  saveFigure,
  SERIES,
  svgDoc,
  text,
} from "./plot";
import type { ImplicitLike, Series } from "./plot";

/**
 * Study figures built on `plot.ts`: shapes, width maps, outlines with curvature, convergence
 * and paired-ratio summaries. Each writes `path.svg` (and `path.png` where Chrome exists).
 */

export interface NamedField {
  name: string;
  field: WidthField;
}

/** Standard view directions for shape and width figures. */
export const FIGURE_VIEWS: { name: string; d: V3 }[] = [
  { name: "oblique", d: [0.5, -0.6, 0.62] },
  { name: "edge-on", d: [1e-4, -1, 1e-4] },
  { name: "from the top", d: [1e-4, 1e-4, 1] },
  { name: "from below", d: [1e-4, 1e-4, -1] },
];

const S = 220;

/** Each shape shaded from every `FIGURE_VIEWS` direction, one row per shape. */
export function shapesFigure(
  path: string,
  shapes: { name: string; shape: RadialShape | readonly ImplicitLike[]; extent?: number }[],
  extent = 110,
) {
  const body: string[] = [];
  shapes.forEach((s, r) => {
    body.push(text(10, 40 + r * (S + 30) + S / 2, s.name, { bold: true }));
    FIGURE_VIEWS.forEach((v, c) =>
      body.push(
        imagePanel(
          renderShape(s.shape, orthoView(v.d), { size: S, extent: s.extent ?? extent }),
          170 + c * (S + 10),
          40 + r * (S + 30),
          v.name,
        ),
      ),
    );
  });
  return saveFigure(path, svgDoc(170 + FIGURE_VIEWS.length * (S + 10), 40 + shapes.length * (S + 30), body));
}

/** Width on the surface: one row per field, one column per view, one colour scale. */
export function widthMapFigure(
  path: string,
  title: string,
  shape: RadialShape,
  fields: NamedField[],
  extent = 110,
) {
  // the colour range: the fields' 2nd–98th percentiles over a direction sample
  const vals: number[] = [];
  for (let i = 0; i < 2000; i++) {
    const z = 1 - (2 * (i + 0.5)) / 2000,
      r = Math.sqrt(1 - z * z),
      a = i * 2.399963;
    const d: V3 = [r * Math.cos(a), r * Math.sin(a), z];
    const R = shape(d);
    for (const f of fields) vals.push(f.field([d[0] * R, d[1] * R, d[2] * R]));
  }
  vals.sort((a, b) => a - b);
  const lo = vals[Math.floor(0.02 * vals.length)],
    hi = Math.max(lo + 0.1, vals[Math.floor(0.98 * vals.length)]);
  const body: string[] = [text(10, 20, title, { bold: true, size: 14 })];
  fields.forEach((f, r) => {
    const y = 50 + r * (S + 30);
    body.push(text(10, y + S / 2, f.name, { bold: true }));
    FIGURE_VIEWS.forEach((v, c) =>
      body.push(
        imagePanel(
          renderShape(shape, orthoView(v.d), { size: S, extent, field: f.field, range: [lo, hi] }),
          170 + c * (S + 10),
          y,
          r === 0 ? v.name : undefined,
        ),
      ),
    );
  });
  const W = 170 + FIGURE_VIEWS.length * (S + 10);
  body.push(colorBar(W + 30, 50, Math.min(400, fields.length * (S + 30) - 30), lo, hi, "width (px)"));
  return saveFigure(path, svgDoc(W + 90, 50 + fields.length * (S + 30), body));
}

/** The outline of a field in a view, sampled from its support function, with curvature and arc length. */
export function outlineCurve(
  shape: RadialShape,
  field: WidthField,
  view: OrthoView,
  search: SearchOptions,
  N = 2048,
  M = 2048,
) {
  const pts = unionSupportCurve(shape, field, view, N, search);
  const H = new Periodic(
    pts.map((p) => p.H),
    Math.floor(0.4 * N),
  );
  const x: number[] = [],
    y: number[] = [],
    kappa: number[] = [],
    s: number[] = [];
  let acc = 0;
  for (let j = 0; j < M; j++) {
    const phi = (2 * Math.PI * j) / M;
    const q = supportPoint(H, phi);
    const rho = H.eval(phi) + H.eval(phi, 2);
    x.push(q[0]);
    y.push(q[1]);
    kappa.push(1 / rho);
    s.push(acc);
    acc += (rho * 2 * Math.PI) / M;
  }
  return { x, y, kappa, s, length: acc };
}

/**
 * One view: every field's outline over the bare silhouette, a zoom around the point of highest
 * curvature of the first field, and κ against normalized arc length.
 */
export function outlineFigure(
  path: string,
  title: string,
  shape: RadialShape,
  fields: NamedField[],
  view: OrthoView,
  search: SearchOptions,
  zoom = 30,
) {
  const sil = outlineCurve(shape, () => 0, view, search);
  const curves = fields.map((f) => ({ name: f.name, ...outlineCurve(shape, f.field, view, search) }));
  const c0 = curves[0];
  let iMax = 0;
  for (let i = 0; i < c0.kappa.length; i++) if (c0.kappa[i] > c0.kappa[iMax]) iMax = i;
  const cx = c0.x[iMax],
    cy = c0.y[iMax];
  const outlines: Series[] = [
    {
      name: "surface silhouette",
      x: [...sil.x, sil.x[0]],
      y: [...sil.y, sil.y[0]],
      color: "#999",
      dash: true,
    },
    ...curves.map((c, k) => ({
      name: c.name,
      x: [...c.x, c.x[0]],
      y: [...c.y, c.y[0]],
      color: SERIES[k % SERIES.length],
    })),
  ];
  const body = [text(10, 20, title, { bold: true, size: 14 })];
  body.push(
    linePlot(outlines, {
      x: 0,
      y: 30,
      w: 420,
      h: 420,
      title: "outline",
      xLabel: "px",
      yLabel: "px",
      equal: true,
      legend: false,
    }),
  );
  body.push(
    linePlot(outlines, {
      x: 420,
      y: 30,
      w: 420,
      h: 420,
      title: `zoom on the sharpest point of ${c0.name}`,
      xLabel: "px",
      equal: true,
      xRange: [cx - zoom, cx + zoom],
      yRange: [cy - zoom, cy + zoom],
    }),
  );
  body.push(
    linePlot(
      curves.map((c, k) => ({
        name: c.name,
        x: c.s.map((v) => v / c.length),
        y: c.kappa,
        color: SERIES[k % SERIES.length],
      })),
      {
        x: 0,
        y: 460,
        w: 840,
        h: 300,
        title: "curvature along the outline",
        xLabel: "arc length / outline length",
        yLabel: "κ (1/px)",
      },
    ),
  );
  return saveFigure(path, svgDoc(850, 770, body));
}

/** E against accepted step for each solve, log scale, with an optional marker step. */
export function convergenceFigure(
  path: string,
  title: string,
  runs: { name: string; E: number[]; note?: string }[],
  mark?: number,
) {
  const series = runs.map((r, k) => ({
    name: r.note ? `${r.name} (${r.note})` : r.name,
    x: r.E.map((_, i) => i),
    y: r.E,
    color: SERIES[k % SERIES.length],
  }));
  const body = [
    linePlot(series, {
      x: 0,
      y: 0,
      w: 760,
      h: 420,
      title,
      xLabel: "accepted step",
      yLabel: "E",
      logY: true,
      vlines: mark !== undefined ? [{ x: mark, label: `step ${mark}` }] : [],
    }),
  ];
  return saveFigure(path, svgDoc(770, 430, body));
}

/** Paired ratios (in %) against a reference field, one block per shape. */
export function summaryFigure(
  path: string,
  title: string,
  blocks: { name: string; rows: { name: string; mean: number; se: number; note?: string }[] }[],
  bar = 0.5,
) {
  const body = [text(10, 20, title, { bold: true, size: 14 })];
  let y = 30;
  for (const b of blocks) {
    const d = dotPlot(b.rows, {
      x: 0,
      y,
      w: 820,
      title: b.name,
      xLabel: "held-out E against h* (%)",
      refs: [{ x: bar, label: `+${bar}%` }],
    });
    body.push(d.svg);
    y += d.height + 10;
  }
  return saveFigure(path, svgDoc(830, y, body));
}
