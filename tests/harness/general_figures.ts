import type { Arc } from "../../src/widthfield/general/arcs";
import { generatorAt, outlinePoint } from "../../src/widthfield/general/contour";
import type { ImplicitShape } from "../../src/widthfield/general/implicit";
import type { ViewOutline } from "../../src/widthfield/general/model";
import type { WidthJet } from "../../src/widthfield/general/width";
import type { OrthoView } from "../../src/widthfield/outline";
import { imagePanel, linePlot, renderShape, saveFigure, SERIES, svgDoc, text } from "./plot";
import type { Series } from "./plot";

/**
 * Figures for the general outline model (`docs/plans/width-field-nonconvex.md`, "Figures"):
 * the shaded surface with the outline's arcs over it, the candidate curves with the hidden
 * parts, a zoom on the sharpest point, and κ along each arc.
 */

const n2 = (v: number) => v.toFixed(2);

/** Candidate outline points of every traced loop, hidden parts included, in loop order. */
function candidates(surfaces: ImplicitShape[], width: WidthJet, view: OrthoView, r: ViewOutline) {
  return r.loops.map((l) =>
    l.p.map(
      (p) => outlinePoint(generatorAt(surfaces[l.surface], width, view.d, l.sigma, p, false), view, p).q,
    ),
  );
}

/** The arc with the largest |κ| and the index of that point. */
function sharpest(arcs: Arc[]) {
  let best = { a: 0, i: 0, k: -1 };
  arcs.forEach((a, ai) =>
    a.kappa.forEach((k, i) => {
      if (Math.abs(k) > best.k) best = { a: ai, i, k: Math.abs(k) };
    }),
  );
  return best;
}

export function generalOutlineFigure(
  path: string,
  title: string,
  surfaces: ImplicitShape[],
  width: WidthJet,
  view: OrthoView,
  r: ViewOutline,
  extent = 110,
  zoom = 15,
) {
  const S = 420;
  const body = [
    text(10, 20, title, { bold: true, size: 14 }),
    text(
      10,
      38,
      r.valid
        ? `${r.arcs.length} arcs, ${r.corners.length} corners, TV(κ') ${r.tv.toExponential(3)}, length ${r.length.toFixed(1)} px`
        : `invalid: ${r.reason}`,
    ),
  ];
  // the shaded surface with the arcs and corners drawn over it, in the render's pixel frame
  const img = renderShape(surfaces, view, { size: S, extent });
  const x0 = 0,
    y0 = 60,
    px = (2 * extent) / S;
  const X = (u: number) => x0 + (u + extent) / px,
    Y = (v: number) => y0 + (extent - v) / px;
  body.push(imagePanel(img, x0, y0, "surface, outline (colour), corners (red)"));
  r.arcs.forEach((a, k) => {
    const pts = a.pts.map((p) => `${n2(X(p.q[0]))},${n2(Y(p.q[1]))}`);
    if (a.closed) pts.push(pts[0]);
    body.push(
      `<polyline points="${pts.join(" ")}" fill="none" stroke="${SERIES[k % SERIES.length]}" stroke-width="1.5"/>`,
    );
  });
  for (const c of r.corners)
    body.push(
      `<circle cx="${n2(X(c.q[0]))}" cy="${n2(Y(c.q[1]))}" r="3.5" fill="none" stroke="red" stroke-width="1.5"/>`,
    );
  // candidate curves with the kept arcs over them
  const cand = candidates(surfaces, width, view, r);
  const series: Series[] = [
    ...cand.map((c, k) => ({
      name: k === 0 ? "candidate curves" : "",
      x: [...c.map((q) => q[0]), c[0][0]],
      y: [...c.map((q) => q[1]), c[0][1]],
      color: "#bbb",
    })),
    ...r.arcs.map((a, k) => ({
      name: `arc ${k + 1}${a.sigma < 0 ? " (σ = −1)" : ""}`,
      x: a.pts.map((p) => p.q[0]),
      y: a.pts.map((p) => p.q[1]),
      color: SERIES[k % SERIES.length],
    })),
    {
      name: "corners",
      x: r.corners.map((c) => c.q[0]),
      y: r.corners.map((c) => c.q[1]),
      color: "red",
      points: true,
    },
  ];
  body.push(
    linePlot(series, {
      x: S + 10,
      y: 50,
      w: 430,
      h: 430,
      title: "candidates and kept arcs",
      xLabel: "px",
      equal: true,
      xRange: [-extent, extent],
      yRange: [-extent, extent],
      legend: false,
    }),
  );
  if (r.arcs.length > 0) {
    const sh = sharpest(r.arcs);
    const q = r.arcs[sh.a].pts[sh.i].q;
    body.push(
      linePlot(series, {
        x: S + 450,
        y: 50,
        w: 430,
        h: 430,
        title: `zoom on the sharpest point (|κ| = ${sh.k.toFixed(3)})`,
        xLabel: "px",
        equal: true,
        xRange: [q[0] - zoom, q[0] + zoom],
        yRange: [q[1] - zoom, q[1] + zoom],
      }),
    );
    body.push(
      linePlot(
        r.arcs.map((a, k) => ({
          name: `arc ${k + 1}`,
          x: a.s,
          y: a.kappa,
          color: SERIES[k % SERIES.length],
        })),
        {
          x: 0,
          y: 500,
          w: 640,
          h: 300,
          title: "κ along each arc",
          xLabel: "arc length (px)",
          yLabel: "κ (1/px)",
        },
      ),
    );
    body.push(
      linePlot(
        r.arcs.map((a, k) => ({ name: `arc ${k + 1}`, x: a.s, y: a.dk, color: SERIES[k % SERIES.length] })),
        {
          x: 650,
          y: 500,
          w: 640,
          h: 300,
          title: "κ' along each arc",
          xLabel: "arc length (px)",
          yLabel: "κ' (1/px²)",
        },
      ),
    );
  }
  return saveFigure(path, svgDoc(1300, 810, body));
}
