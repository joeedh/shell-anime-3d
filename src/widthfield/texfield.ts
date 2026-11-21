import type { V3, WidthField } from "./outline";

/**
 * Width fields stored as a texture in latitude-longitude UV about the world z axis, the way a
 * UV sphere's paint map is: u = atan2(y, x)/2π (wraps), v = acos(z/|p|)/π (clamps at the
 * poles). Texel (i, j) sits at u = (i + ½)/nu, v = (j + ½)/nv.
 *
 * - `bilinear` is what the app's paint map does: C⁰, with slope jumps at texel edges.
 * - `bspline` is the uniform cubic B-spline over the same texels: C², so its second
 *   derivative is continuous and piecewise linear. It approximates rather than interpolates
 *   the texels.
 */
export interface LatLongTexture {
  nu: number;
  nv: number;
  /** nu·nv values, row j = v index. */
  texels: Float64Array;
}

export function latLongUV(p: V3): [number, number] {
  let u = Math.atan2(p[1], p[0]) / (2 * Math.PI);
  if (u < 0) u += 1;
  const r = Math.hypot(p[0], p[1], p[2]);
  return [u, Math.acos(Math.max(-1, Math.min(1, p[2] / r))) / Math.PI];
}

/** The texel centre's direction on the unit sphere. */
export function latLongDir(u: number, v: number): V3 {
  const th = 2 * Math.PI * u,
    ph = Math.PI * v;
  return [Math.sin(ph) * Math.cos(th), Math.sin(ph) * Math.sin(th), Math.cos(ph)];
}

/** Texture whose texels sample `f` at the texel centres on a sphere of radius `radius`. */
export function sampleLatLong(f: WidthField, nu: number, nv: number, radius: number): LatLongTexture {
  const texels = new Float64Array(nu * nv);
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const d = latLongDir((i + 0.5) / nu, (j + 0.5) / nv);
      texels[j * nu + i] = f([d[0] * radius, d[1] * radius, d[2] * radius]);
    }
  }
  return { nu, nv, texels };
}

function texel(t: LatLongTexture, i: number, j: number) {
  i = ((i % t.nu) + t.nu) % t.nu;
  j = Math.max(0, Math.min(t.nv - 1, j));
  return t.texels[j * t.nu + i];
}

export function bilinear(t: LatLongTexture): WidthField {
  return (p) => {
    const [u, v] = latLongUV(p);
    const x = u * t.nu - 0.5,
      y = v * t.nv - 0.5;
    const i = Math.floor(x),
      j = Math.floor(y);
    const fx = x - i,
      fy = y - j;
    const a = texel(t, i, j) * (1 - fx) + texel(t, i + 1, j) * fx;
    const b = texel(t, i, j + 1) * (1 - fx) + texel(t, i + 1, j + 1) * fx;
    return a * (1 - fy) + b * fy;
  };
}

/** Uniform cubic B-spline weights for taps i−1..i+2 at fraction f. */
function bsplineWeights(f: number): [number, number, number, number] {
  const g = 1 - f;
  return [
    (g * g * g) / 6,
    (3 * f * f * f - 6 * f * f + 4) / 6,
    (-3 * f * f * f + 3 * f * f + 3 * f + 1) / 6,
    (f * f * f) / 6,
  ];
}

export function bspline(t: LatLongTexture): WidthField {
  return (p) => {
    const [u, v] = latLongUV(p);
    const x = u * t.nu - 0.5,
      y = v * t.nv - 0.5;
    const i = Math.floor(x),
      j = Math.floor(y);
    const wx = bsplineWeights(x - i),
      wy = bsplineWeights(y - j);
    let s = 0;
    for (let b = 0; b < 4; b++) {
      let row = 0;
      for (let a = 0; a < 4; a++) row += wx[a] * texel(t, i - 1 + a, j - 1 + b);
      s += wy[b] * row;
    }
    return s;
  };
}
