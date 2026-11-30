import { execFileSync } from "child_process";
import { existsSync, mkdirSync, writeFileSync } from "fs";
import { dirname, resolve } from "path";
import { crc32, deflateSync } from "zlib";
import type { OrthoView, RadialShape, V3, WidthField } from "../../src/widthfield/outline";

/**
 * Figures for study runs: SVG documents (line plots, dot plots, image panels) and ray-cast
 * renders of radial shapes coloured by a width field. `saveFigure` writes the SVG and, when
 * Chrome is installed, a PNG rendered from it by headless Chrome.
 */

// ---------- PNG ----------

/** An RGBA image, 4 bytes per pixel, rows top to bottom. */
export interface Image {
  w: number;
  h: number;
  rgba: Uint8Array;
}

export function encodePNG(img: Image): Buffer {
  const { w, h, rgba } = img;
  const raw = Buffer.alloc((4 * w + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (4 * w + 1)] = 0; // filter: none
    Buffer.from(rgba.buffer, rgba.byteOffset + 4 * w * y, 4 * w).copy(raw, y * (4 * w + 1) + 1);
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------- colour ----------

const VIRIDIS = [
  [68, 1, 84],
  [59, 82, 139],
  [33, 145, 140],
  [94, 201, 98],
  [253, 231, 37],
];

/** Viridis-like ramp for t ∈ [0, 1] (clamped). */
export function ramp(t: number): [number, number, number] {
  const x = Math.min(1, Math.max(0, t)) * (VIRIDIS.length - 1);
  const i = Math.min(VIRIDIS.length - 2, Math.floor(x)),
    f = x - i;
  const a = VIRIDIS[i],
    b = VIRIDIS[i + 1];
  return [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1]), a[2] + f * (b[2] - a[2])];
}

/** Distinct series colours (Tableau 10). */
export const SERIES = [
  "#4e79a7",
  "#f28e2b",
  "#e15759",
  "#76b7b2",
  "#59a14f",
  "#edc948",
  "#b07aa1",
  "#ff9da7",
];

// ---------- ray-cast render ----------

export interface RenderOptions {
  /** Image size in pixels (square). */
  size: number;
  /** Half the side of the visible square, in shape units; default 1.1 × the largest radius. */
  extent?: number;
  /** Colour by this field over [lo, hi]; grey if absent. */
  field?: WidthField;
  range?: [number, number];
}

/** An implicit surface as the renderer needs it (`general/implicit.ts` shapes fit this). */
export interface ImplicitLike {
  F(p: V3): number;
  readonly bounds: readonly [V3, V3];
}

/**
 * Orthographic render from `view` (looking along −d), Lambert-shaded with a light from the upper
 * left, of a star-shaped surface or a list of implicit surfaces (their union). Each pixel's ray
 * is marched from the front until it enters the shape, then bisected. Radial shapes step a
 * quarter pixel; implicit ones step by half their F (near a signed distance), clamped to
 * [quarter pixel, 2 px] so thin parts are not skipped.
 */
export function renderShape(
  shape: RadialShape | readonly ImplicitLike[],
  view: OrthoView,
  opt: RenderOptions,
): Image {
  const { size } = opt;
  let rMax = 0,
    f: (p: V3) => number,
    inside: (p: V3) => boolean;
  if (typeof shape === "function") {
    for (let i = 0; i < 4000; i++) {
      const z = 1 - (2 * (i + 0.5)) / 4000,
        r = Math.sqrt(1 - z * z),
        a = i * 2.399963;
      rMax = Math.max(rMax, shape([r * Math.cos(a), r * Math.sin(a), z]));
    }
    inside = (p) => {
      const l = Math.hypot(p[0], p[1], p[2]);
      return l === 0 || l <= shape([p[0] / l, p[1] / l, p[2] / l]);
    };
    f = (p) => {
      const l = Math.hypot(p[0], p[1], p[2]) || 1e-12;
      return l - shape([p[0] / l, p[1] / l, p[2] / l]);
    };
  } else {
    for (const s of shape)
      for (let c = 0; c < 8; c++)
        rMax = Math.max(rMax, Math.hypot(...[0, 1, 2].map((a) => s.bounds[(c >> a) & 1][a])));
    f = (p) => {
      let m = Infinity;
      for (const s of shape) m = Math.min(m, s.F(p));
      return m;
    };
    inside = (p) => f(p) < 0;
  }
  const radial = typeof shape === "function";
  const ext = opt.extent ?? 1.1 * rMax;
  const px = (2 * ext) / size;
  const rgba = new Uint8Array(size * size * 4);
  const { e1, e2, d } = view;
  const light = norm([
    -0.4 * e1[0] + 0.5 * e2[0] + 0.77 * d[0],
    -0.4 * e1[1] + 0.5 * e2[1] + 0.77 * d[1],
    -0.4 * e1[2] + 0.5 * e2[2] + 0.77 * d[2],
  ]);
  const at = (u: number, v: number, t: number): V3 => [
    u * e1[0] + v * e2[0] + t * d[0],
    u * e1[1] + v * e2[1] + t * d[1],
    u * e1[2] + v * e2[2] + t * d[2],
  ];
  const step = px / 4;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = -ext + (x + 0.5) * px,
        v = ext - (y + 0.5) * px;
      const o = 4 * (y * size + x);
      let hit = NaN;
      if (u * u + v * v <= rMax * rMax) {
        const tMax = Math.sqrt(rMax * rMax - u * u - v * v);
        let t = tMax,
          dt = step;
        for (; t >= -tMax; t -= dt) {
          if (radial) {
            if (inside(at(u, v, t))) break;
          } else {
            const F = f(at(u, v, t));
            if (F < 0) break;
            dt = Math.min(2, Math.max(step, 0.5 * F));
          }
        }
        if (t >= -tMax) {
          let hi = t + dt,
            lo = t;
          for (let k = 0; k < 20; k++) {
            const m = (hi + lo) / 2;
            if (inside(at(u, v, m))) lo = m;
            else hi = m;
          }
          hit = lo;
        }
      }
      if (Number.isNaN(hit)) {
        rgba.set([255, 255, 255, 255], o);
        continue;
      }
      const p = at(u, v, hit);
      const e = 1e-3 * rMax;
      const n = norm([
        f([p[0] + e, p[1], p[2]]) - f([p[0] - e, p[1], p[2]]),
        f([p[0], p[1] + e, p[2]]) - f([p[0], p[1] - e, p[2]]),
        f([p[0], p[1], p[2] + e]) - f([p[0], p[1], p[2] - e]),
      ]);
      const shade = 0.35 + 0.65 * Math.max(0, n[0] * light[0] + n[1] * light[1] + n[2] * light[2]);
      let c: [number, number, number] = [200, 200, 200];
      if (opt.field) {
        const [lo, hi] = opt.range ?? [0, 10];
        c = ramp((opt.field(p) - lo) / (hi - lo));
      }
      rgba.set([c[0] * shade, c[1] * shade, c[2] * shade, 255], o);
    }
  return { w: size, h: size, rgba };
}

function norm(a: V3): V3 {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

// ---------- SVG ----------

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const n2 = (x: number) => (Math.abs(x) < 1e-9 ? "0" : x.toFixed(2));

export function text(
  x: number,
  y: number,
  s: string,
  opt: { size?: number; anchor?: string; bold?: boolean; rotate?: boolean } = {},
) {
  const tr = opt.rotate ? ` transform="rotate(-90 ${n2(x)} ${n2(y)})"` : "";
  return `<text x="${n2(x)}" y="${n2(y)}" font-family="sans-serif" font-size="${opt.size ?? 12}" text-anchor="${opt.anchor ?? "start"}"${opt.bold ? ' font-weight="bold"' : ""}${tr}>${esc(s)}</text>`;
}

export function svgDoc(w: number, h: number, body: string[]) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="white"/>${body.join("")}</svg>`;
}

/** An image panel at (x, y) with a caption above it. */
export function imagePanel(img: Image, x: number, y: number, caption?: string) {
  const data = encodePNG(img).toString("base64");
  return (
    (caption ? text(x + img.w / 2, y - 5, caption, { anchor: "middle" }) : "") +
    `<image x="${x}" y="${y}" width="${img.w}" height="${img.h}" href="data:image/png;base64,${data}"/>`
  );
}

/** A vertical colour bar for `ramp` over [lo, hi], with a label. */
export function colorBar(x: number, y: number, h: number, lo: number, hi: number, label: string) {
  const stops = VIRIDIS.map(
    (c, i) => `<stop offset="${i / (VIRIDIS.length - 1)}" stop-color="rgb(${c.join(",")})"/>`,
  ).join("");
  const id = `cb${Math.round(x)}_${Math.round(y)}`;
  return (
    `<defs><linearGradient id="${id}" x1="0" y1="1" x2="0" y2="0">${stops}</linearGradient></defs>` +
    `<rect x="${x}" y="${y}" width="14" height="${h}" fill="url(#${id})" stroke="#444"/>` +
    text(x + 18, y + 10, hi.toFixed(2), { size: 11 }) +
    text(x + 18, y + h, lo.toFixed(2), { size: 11 }) +
    text(x - 6, y + h / 2, label, { size: 11, anchor: "middle", rotate: true })
  );
}

export interface Series {
  name: string;
  x: ArrayLike<number>;
  y: ArrayLike<number>;
  color?: string;
  dash?: boolean;
  /** Draw markers instead of a line. */
  points?: boolean;
}

export interface PlotOptions {
  x: number;
  y: number;
  w: number;
  h: number;
  title?: string;
  xLabel?: string;
  yLabel?: string;
  logY?: boolean;
  /** Keep the x and y scales equal (for outlines). */
  equal?: boolean;
  xRange?: [number, number];
  yRange?: [number, number];
  /** Vertical marker lines with labels. */
  vlines?: { x: number; label: string }[];
  legend?: boolean;
}

/** A line plot with axes, ticks and a legend, as SVG elements. */
export function linePlot(series: Series[], o: PlotOptions): string {
  const ty = (v: number) => (o.logY ? Math.log10(v) : v);
  let [x0, x1] = o.xRange ?? [Infinity, -Infinity];
  let [y0, y1] = o.yRange ? [ty(o.yRange[0]), ty(o.yRange[1])] : [Infinity, -Infinity];
  if (!o.xRange || !o.yRange)
    for (const s of series)
      for (let i = 0; i < s.x.length; i++) {
        const yv = ty(s.y[i]);
        if (!Number.isFinite(yv)) continue;
        if (!o.xRange) ((x0 = Math.min(x0, s.x[i])), (x1 = Math.max(x1, s.x[i])));
        if (!o.yRange) ((y0 = Math.min(y0, yv)), (y1 = Math.max(y1, yv)));
      }
  if (x1 <= x0) x1 = x0 + 1;
  if (y1 <= y0) y1 = y0 + 1;
  if (!o.yRange) {
    const pad = 0.05 * (y1 - y0);
    ((y0 -= pad), (y1 += pad));
  }
  const L = o.x + 62,
    T = o.y + (o.title ? 24 : 8),
    W = o.w - 62 - 10,
    H = o.h - (o.title ? 24 : 8) - 42;
  let sx = W / (x1 - x0),
    sy = H / (y1 - y0);
  if (o.equal) {
    const s = Math.min(sx, sy);
    const cx = (x0 + x1) / 2,
      cy = (y0 + y1) / 2;
    ((sx = s), (sy = s));
    ((x0 = cx - W / 2 / s), (x1 = cx + W / 2 / s), (y0 = cy - H / 2 / s), (y1 = cy + H / 2 / s));
  }
  const X = (v: number) => L + (v - x0) * sx;
  const Y = (v: number) => T + H - (ty(v) - y0) * sy;
  const Yt = (v: number) => T + H - (v - y0) * sy;
  const out: string[] = [];
  const clip = `clip${Math.round(o.x)}_${Math.round(o.y)}`;
  out.push(
    `<defs><clipPath id="${clip}"><rect x="${L}" y="${T}" width="${W}" height="${H}"/></clipPath></defs>`,
  );
  out.push(`<rect x="${L}" y="${T}" width="${W}" height="${H}" fill="none" stroke="#888"/>`);
  if (o.title) out.push(text(o.x + o.w / 2, o.y + 15, o.title, { anchor: "middle", bold: true, size: 13 }));
  for (const t of ticks(x0, x1, 6)) {
    out.push(`<line x1="${n2(X(t))}" y1="${T + H}" x2="${n2(X(t))}" y2="${T + H + 4}" stroke="#888"/>`);
    out.push(`<line x1="${n2(X(t))}" y1="${T}" x2="${n2(X(t))}" y2="${T + H}" stroke="#eee"/>`);
    out.push(text(X(t), T + H + 16, fmtTick(t), { anchor: "middle", size: 11 }));
  }
  for (const t of o.logY ? logTicks(y0, y1) : ticks(y0, y1, 5)) {
    out.push(`<line x1="${L - 4}" y1="${n2(Yt(t))}" x2="${L}" y2="${n2(Yt(t))}" stroke="#888"/>`);
    out.push(`<line x1="${L}" y1="${n2(Yt(t))}" x2="${L + W}" y2="${n2(Yt(t))}" stroke="#eee"/>`);
    const label = o.logY ? (10 ** t).toExponential(0).replace("e+", "e") : fmtTick(t);
    out.push(text(L - 6, Yt(t) + 4, label, { anchor: "end", size: 11 }));
  }
  if (o.xLabel) out.push(text(L + W / 2, T + H + 34, o.xLabel, { anchor: "middle" }));
  if (o.yLabel) out.push(text(o.x + 14, T + H / 2, o.yLabel, { anchor: "middle", rotate: true }));
  for (const vl of o.vlines ?? []) {
    out.push(
      `<line x1="${n2(X(vl.x))}" y1="${T}" x2="${n2(X(vl.x))}" y2="${T + H}" stroke="#999" stroke-dasharray="4 3"/>`,
    );
    out.push(text(X(vl.x) + 3, T + 12, vl.label, { size: 10 }));
  }
  series.forEach((s, k) => {
    const c = s.color ?? SERIES[k % SERIES.length];
    if (s.points) {
      for (let i = 0; i < s.x.length; i++)
        if (Number.isFinite(ty(s.y[i])))
          out.push(
            `<circle cx="${n2(X(s.x[i]))}" cy="${n2(Y(s.y[i]))}" r="2.5" fill="${c}" clip-path="url(#${clip})"/>`,
          );
      return;
    }
    let d = "",
      pen = false;
    for (let i = 0; i < s.x.length; i++) {
      if (!Number.isFinite(ty(s.y[i]))) {
        pen = false;
        continue;
      }
      d += `${pen ? "L" : "M"}${n2(X(s.x[i]))} ${n2(Y(s.y[i]))}`;
      pen = true;
    }
    out.push(
      `<path d="${d}" fill="none" stroke="${c}" stroke-width="1.4"${s.dash ? ' stroke-dasharray="5 3"' : ""} clip-path="url(#${clip})"/>`,
    );
  });
  if (o.legend !== false && series.length > 1) {
    const lw = 12 + 7 * Math.max(...series.map((s) => s.name.length)) + 28;
    const lx = L + W - lw - 6,
      ly = T + 6;
    out.push(
      `<rect x="${lx}" y="${ly}" width="${lw}" height="${16 * series.length + 6}" fill="white" fill-opacity="0.85" stroke="#ccc"/>`,
    );
    series.forEach((s, k) => {
      const c = s.color ?? SERIES[k % SERIES.length];
      const yy = ly + 14 + 16 * k;
      out.push(
        `<line x1="${lx + 6}" y1="${yy - 4}" x2="${lx + 26}" y2="${yy - 4}" stroke="${c}" stroke-width="2"${s.dash ? ' stroke-dasharray="5 3"' : ""}/>`,
      );
      out.push(text(lx + 32, yy, s.name, { size: 11 }));
    });
  }
  return out.join("");
}

/** Horizontal dot plot: one row per item, mean ± se, with optional reference lines. */
export function dotPlot(
  rows: { name: string; mean: number; se: number; note?: string }[],
  o: {
    x: number;
    y: number;
    w: number;
    title?: string;
    xLabel?: string;
    refs?: { x: number; label: string }[];
  },
) {
  const rowH = 22,
    L = o.x + 150,
    W = o.w - 150 - 90,
    T = o.y + (o.title ? 26 : 8),
    H = rowH * rows.length;
  let x0 = Math.min(0, ...rows.map((r) => r.mean - r.se), ...(o.refs ?? []).map((r) => r.x));
  let x1 = Math.max(0, ...rows.map((r) => r.mean + r.se), ...(o.refs ?? []).map((r) => r.x));
  const pad = 0.08 * (x1 - x0 || 1);
  ((x0 -= pad), (x1 += pad));
  const X = (v: number) => L + ((v - x0) / (x1 - x0)) * W;
  const out: string[] = [];
  if (o.title) out.push(text(o.x + o.w / 2, o.y + 16, o.title, { anchor: "middle", bold: true, size: 13 }));
  out.push(`<rect x="${L}" y="${T}" width="${W}" height="${H}" fill="none" stroke="#888"/>`);
  for (const t of ticks(x0, x1, 6)) {
    out.push(`<line x1="${n2(X(t))}" y1="${T}" x2="${n2(X(t))}" y2="${T + H}" stroke="#eee"/>`);
    out.push(text(X(t), T + H + 15, fmtTick(t), { anchor: "middle", size: 11 }));
  }
  for (const r of o.refs ?? []) {
    out.push(
      `<line x1="${n2(X(r.x))}" y1="${T}" x2="${n2(X(r.x))}" y2="${T + H}" stroke="#c44" stroke-dasharray="4 3"/>`,
    );
    out.push(text(X(r.x) + 3, T - 3, r.label, { size: 10 }));
  }
  rows.forEach((r, k) => {
    const yy = T + rowH * k + rowH / 2;
    out.push(text(L - 8, yy + 4, r.name, { anchor: "end", size: 12 }));
    out.push(
      `<line x1="${n2(X(r.mean - r.se))}" y1="${yy}" x2="${n2(X(r.mean + r.se))}" y2="${yy}" stroke="#333" stroke-width="1.5"/>`,
    );
    out.push(`<circle cx="${n2(X(r.mean))}" cy="${yy}" r="4" fill="#4e79a7"/>`);
    if (r.note) out.push(text(L + W + 8, yy + 4, r.note, { size: 11 }));
  });
  if (o.xLabel) out.push(text(L + W / 2, T + H + 32, o.xLabel, { anchor: "middle" }));
  return { svg: out.join(""), height: T - o.y + H + 40 };
}

function ticks(a: number, b: number, n: number) {
  const raw = (b - a) / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const out: number[] = [];
  for (let t = Math.ceil(a / step) * step; t <= b + 1e-9 * step; t += step)
    out.push(Math.abs(t) < step * 1e-9 ? 0 : t);
  return out;
}

/** Ticks for a log axis, in log10 units: decades, plus 2× and 5× when the range is short. */
function logTicks(a: number, b: number) {
  const mult = b - a < 1.5 ? [1, 2, 5] : [1];
  const out: number[] = [];
  for (let e = Math.floor(a); e <= Math.ceil(b); e++)
    for (const m of mult) {
      const t = e + Math.log10(m);
      if (t >= a && t <= b) out.push(t);
    }
  return out;
}

function fmtTick(t: number) {
  if (t === 0) return "0";
  const a = Math.abs(t);
  if (a >= 1e4 || a < 1e-3) return t.toExponential(0);
  return String(Number(t.toPrecision(4)));
}

// ---------- output ----------

const CHROME = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((p) => existsSync(p));

/**
 * Writes `path.svg` and, if Chrome or Edge is installed, `path.png` rendered from it at the
 * SVG's size. Returns the paths written.
 */
export function saveFigure(path: string, svg: string): string[] {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.svg`, svg);
  const out = [`${path}.svg`];
  const m = /width="(\d+)" height="(\d+)"/.exec(svg);
  if (CHROME && m) {
    try {
      const abs = resolve(`${path}.svg`).replace(/\\/g, "/");
      const url = `file:///${abs.replace(/^\/+/, "")}`;
      execFileSync(
        CHROME,
        [
          "--headless=new",
          "--disable-gpu",
          "--hide-scrollbars",
          `--window-size=${m[1]},${m[2]}`,
          `--screenshot=${resolve(`${path}.png`)}`,
          url,
        ],
        { stdio: "ignore", timeout: 60000 },
      );
      if (existsSync(`${path}.png`)) out.push(`${path}.png`);
    } catch {
      // no PNG; the SVG is still there
    }
  }
  return out;
}
