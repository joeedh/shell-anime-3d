import type { RadialShape, V3 } from "./outline";

/**
 * A Float64 triangle mesh for the vertex-field rung (`docs/plans/width-field-vertex.md`),
 * independent of the app's `src/mesh/Mesh`.
 *
 * `icosphereHierarchy(level)` keeps every level: triangle t of level l has children
 * 4t..4t+3 at level l+1, so a direction is located by descending the hierarchy. Vertex
 * directions are shared across levels (a vertex keeps its index once created).
 */

export type Tri = [number, number, number];

export interface Icosphere {
  /** Unit vertex directions (all levels share one array; level l uses the first counts[l]). */
  dirs: V3[];
  /** tris[l] = triangles of level l, counterclockwise seen from outside. */
  tris: Tri[][];
  counts: number[];
}

export function icosphereHierarchy(level: number): Icosphere {
  const p = (1 + Math.sqrt(5)) / 2;
  const dirs: V3[] = [];
  for (const s1 of [-1, 1]) {
    for (const s2 of [-1, 1]) {
      dirs.push(unit([0, s1, s2 * p]), unit([s1, s2 * p, 0]), unit([s2 * p, 0, s1]));
    }
  }
  let T: Tri[] = [];
  const d2 = (a: V3, b: V3) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  const e = Math.min(...dirs.slice(1).map((v) => d2(dirs[0], v)));
  const near = (a: number, b: number) => Math.abs(d2(dirs[a], dirs[b]) - e) < 1e-9;
  for (let a = 0; a < 12; a++) {
    for (let b = a + 1; b < 12; b++) {
      for (let c = b + 1; c < 12; c++) {
        if (!near(a, b) || !near(b, c) || !near(a, c)) continue;
        const n = cross(sub(dirs[b], dirs[a]), sub(dirs[c], dirs[a]));
        T.push(dot(n, dirs[a]) > 0 ? [a, b, c] : [a, c, b]);
      }
    }
  }
  const tris: Tri[][] = [T];
  const counts = [dirs.length];
  for (let l = 0; l < level; l++) {
    const mids = new Map<number, number>();
    const mid = (a: number, b: number) => {
      const k = a < b ? a * 1e6 + b : b * 1e6 + a;
      let i = mids.get(k);
      if (i === undefined) {
        i = dirs.length;
        dirs.push(unit(add(dirs[a], dirs[b])));
        mids.set(k, i);
      }
      return i;
    };
    const T2: Tri[] = [];
    for (const [a, b, c] of T) {
      const ab = mid(a, b),
        bc = mid(b, c),
        ca = mid(c, a);
      T2.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
    }
    T = T2;
    tris.push(T);
    counts.push(dirs.length);
  }
  return { dirs, tris, counts };
}

/** True if direction d is inside the cone of triangle (a, b, c) (unit directions). */
export function inCone(d: V3, a: V3, b: V3, c: V3, slack = 0) {
  return dot(cross(a, b), d) >= -slack && dot(cross(b, c), d) >= -slack && dot(cross(c, a), d) >= -slack;
}

/** The finest-level triangle whose cone contains d, by descending the hierarchy. */
export function locate(ico: Icosphere, d: V3): number {
  const D = ico.dirs;
  let t = -1;
  const top = ico.tris[0];
  let best = -Infinity;
  for (let i = 0; i < top.length; i++) {
    const [a, b, c] = top[i];
    const m = Math.min(dot(cross(D[a], D[b]), d), dot(cross(D[b], D[c]), d), dot(cross(D[c], D[a]), d));
    if (m > best) {
      best = m;
      t = i;
    }
  }
  for (let l = 1; l < ico.tris.length; l++) {
    let bt = -1;
    best = -Infinity;
    for (let k = 0; k < 4; k++) {
      const ct = 4 * t + k;
      const [a, b, c] = ico.tris[l][ct];
      const m = Math.min(dot(cross(D[a], D[b]), d), dot(cross(D[b], D[c]), d), dot(cross(D[c], D[a]), d));
      if (m > best) {
        best = m;
        bt = ct;
      }
    }
    t = bt;
  }
  return t;
}

/** Control positions: each vertex direction moved onto the shape, v_i = R(d_i)·d_i. */
export function placeOnShape(dirs: readonly V3[], count: number, shape: RadialShape): V3[] {
  const out: V3[] = [];
  for (let i = 0; i < count; i++) {
    const d = dirs[i];
    const r = shape(d);
    out.push([d[0] * r, d[1] * r, d[2] * r]);
  }
  return out;
}

export function add(a: V3, b: V3): V3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}
export function sub(a: V3, b: V3): V3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
export function dot(a: V3, b: V3) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
export function cross(a: V3, b: V3): V3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
export function unit(a: V3): V3 {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
}
