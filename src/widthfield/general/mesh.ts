import type { V3 } from "../outline";
import { surfaceCurvature } from "./implicit";
import type { ImplicitShape } from "./implicit";

/**
 * Triangulation and area-weighted samples of an implicit surface
 * (`docs/plans/width-field-nonconvex.md`, "Surface sampling").
 *
 * Marching tetrahedra on a uniform grid, each cube split into the six Kuhn tetrahedra around its
 * main diagonal (consistent between neighbouring cubes, so there are no cracks, and no case
 * tables). Edge crossings are shared through a map keyed by the edge's two grid nodes, then
 * Newton-projected onto F = 0.
 */

export interface TriMesh {
  /** Vertex positions, xyz packed. */
  pos: Float64Array;
  /** Triangles as vertex index triples, wound so the normal points outward. */
  tri: Int32Array;
}

/** Newton projection onto F = 0 along the gradient, in place. False if it did not converge. */
export function projectToSurface(shape: ImplicitShape, x: number[], tol = 1e-11, maxIter = 30) {
  for (let it = 0; it < maxIter; it++) {
    const j = shape.jet(x as unknown as V3);
    const g2 = j[1] * j[1] + j[2] * j[2] + j[3] * j[3];
    const s = j[0] / g2;
    x[0] -= s * j[1];
    x[1] -= s * j[2];
    x[2] -= s * j[3];
    if (Math.abs(j[0]) < tol) return true;
  }
  return Math.abs(shape.F(x as unknown as V3)) < 1e3 * tol;
}

// the Kuhn tetrahedra of a unit cube: corners by bit (x = 1, y = 2, z = 4), 0 → 7 through
// every order of the three axes
const PERMS = [
  [1, 2, 4],
  [1, 4, 2],
  [2, 1, 4],
  [2, 4, 1],
  [4, 1, 2],
  [4, 2, 1],
];
const TETS = PERMS.map(([a, b]) => [0, a, a | b, 7]);

export function marchingTets(shape: ImplicitShape, spacing: number): TriMesh {
  const [lo, hi] = shape.bounds;
  const n = [0, 1, 2].map((a) => Math.ceil((hi[a] - lo[a]) / spacing) + 1);
  // centre the grid on the box so the result does not depend on where the box starts
  const o = [0, 1, 2].map((a) => (lo[a] + hi[a]) / 2 - ((n[a] - 1) * spacing) / 2);
  const nx = n[0],
    ny = n[1],
    nz = n[2];
  const node = (i: number, j: number, k: number) => (k * ny + j) * nx + i;
  const at = (id: number): [number, number, number] => {
    const i = id % nx,
      j = Math.floor(id / nx) % ny,
      k = Math.floor(id / (nx * ny));
    return [o[0] + i * spacing, o[1] + j * spacing, o[2] + k * spacing];
  };
  const F = new Float64Array(nx * ny * nz);
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        let v = shape.F([o[0] + i * spacing, o[1] + j * spacing, o[2] + k * spacing]);
        // a node exactly on the surface counts as outside, so no crossing sits on a node
        if (Math.abs(v) < 1e-9 * spacing) v = 1e-9 * spacing;
        F[node(i, j, k)] = v;
      }
  // mid: each crossing's edge midpoint. The midpoints form the section of a tet by the linear
  // function that is ±1 on its nodes (same signs, same cycle), so their polygon gives the winding
  // without degenerating when a crossing sits near a node or projection tilts a sliver
  const pos: number[] = [],
    mid: number[] = [],
    tri: number[] = [];
  const edges = new Map<number, number>();
  // a Kuhn edge runs from its lower node by a 0/1 step on each axis, so (lower node, step bits)
  // names it. lo·N + hi would pass 2^53 on fine grids, where keys collide and the mesh cracks
  const nxy = nx * ny;
  const vertex = (a: number, b: number) => {
    const lo = Math.min(a, b),
      dd = Math.abs(b - a),
      dz = Math.floor(dd / nxy),
      dy = Math.floor((dd - dz * nxy) / nx),
      dx = dd - dz * nxy - dy * nx;
    const key = lo * 8 + dx + 2 * dy + 4 * dz;
    let v = edges.get(key);
    if (v !== undefined) return v;
    const pa = at(a),
      pb = at(b);
    const t = F[a] / (F[a] - F[b]);
    const x = [pa[0] + t * (pb[0] - pa[0]), pa[1] + t * (pb[1] - pa[1]), pa[2] + t * (pb[2] - pa[2])];
    mid.push((pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, (pa[2] + pb[2]) / 2);
    if (!projectToSurface(shape, x)) throw new Error(`marchingTets: projection failed near ${pa.join(", ")}`);
    v = pos.length / 3;
    pos.push(x[0], x[1], x[2]);
    edges.set(key, v);
    return v;
  };
  const corner = new Int32Array(8);
  /**
   * The polygon of crossings vs (3 or 4, in cycle order), wound so its normal points from the
   * tet's inside nodes toward its outside ones. The normal is the vector area of the edge
   * midpoints' polygon; a quad gets one decision for both triangles.
   */
  const emit = (vs: number[], ins: number[], out: number[]) => {
    const P = (v: number) => [mid[3 * v], mid[3 * v + 1], mid[3 * v + 2]];
    const nrm = [0, 0, 0];
    for (let i = 0; i < vs.length; i++) {
      const a = P(vs[i]),
        b = P(vs[(i + 1) % vs.length]);
      nrm[0] += a[1] * b[2] - a[2] * b[1];
      nrm[1] += a[2] * b[0] - a[0] * b[2];
      nrm[2] += a[0] * b[1] - a[1] * b[0];
    }
    const ci = [0, 0, 0],
      co = [0, 0, 0];
    for (const v of ins) at(v).forEach((x, a) => (ci[a] += x / ins.length));
    for (const v of out) at(v).forEach((x, a) => (co[a] += x / out.length));
    const s = nrm[0] * (co[0] - ci[0]) + nrm[1] * (co[1] - ci[1]) + nrm[2] * (co[2] - ci[2]);
    const o = s >= 0 ? vs : [...vs].reverse();
    tri.push(o[0], o[1], o[2]);
    if (o.length === 4) tri.push(o[0], o[2], o[3]);
  };
  for (let k = 0; k + 1 < nz; k++)
    for (let j = 0; j + 1 < ny; j++)
      for (let i = 0; i + 1 < nx; i++) {
        let neg = 0;
        for (let c = 0; c < 8; c++) {
          corner[c] = node(i + (c & 1), j + ((c >> 1) & 1), k + ((c >> 2) & 1));
          if (F[corner[c]] < 0) neg++;
        }
        if (neg === 0 || neg === 8) continue;
        for (const t of TETS) {
          const ins = t.filter((c) => F[corner[c]] < 0).map((c) => corner[c]);
          const out = t.filter((c) => F[corner[c]] >= 0).map((c) => corner[c]);
          if (ins.length === 0 || out.length === 0) continue;
          if (ins.length === 1 || out.length === 1) {
            const [one, three] = ins.length === 1 ? [ins[0], out] : [out[0], ins];
            emit(
              three.map((b) => vertex(one, b)),
              ins,
              out,
            );
          } else {
            // two inside, two outside: the crossings form a quad a0b0, a0b1, a1b1, a1b0
            emit(
              [
                vertex(ins[0], out[0]),
                vertex(ins[0], out[1]),
                vertex(ins[1], out[1]),
                vertex(ins[1], out[0]),
              ],
              ins,
              out,
            );
          }
        }
      }
  return { pos: Float64Array.from(pos), tri: Int32Array.from(tri) };
}

/**
 * The largest |principal curvature| on the surface: over the vertices, then refined on a
 * projected barycentric grid over the triangles around the 32 sharpest vertices that are local
 * maxima, since a vertex can miss a sharp tip by up to a spacing.
 */
export function maxCurvature(shape: ImplicitShape, mesh: TriMesh) {
  const kAt = (x: number[]) => {
    const c = surfaceCurvature(shape.jet(x as unknown as V3));
    return Math.max(Math.abs(c.k1), Math.abs(c.k2));
  };
  const nv = mesh.pos.length / 3,
    tri = mesh.tri;
  const kv = new Float64Array(nv),
    ring = new Float64Array(nv);
  let m = 0;
  for (let v = 0; v < nv; v++)
    m = Math.max(m, (kv[v] = kAt([mesh.pos[3 * v], mesh.pos[3 * v + 1], mesh.pos[3 * v + 2]])));
  for (let t = 0; t < tri.length; t += 3)
    for (let e = 0; e < 3; e++) {
      const a = tri[t + e],
        b = tri[t + ((e + 1) % 3)];
      ring[a] = Math.max(ring[a], kv[b]);
      ring[b] = Math.max(ring[b], kv[a]);
    }
  const peaks = new Set(
    Array.from({ length: nv }, (_, v) => v)
      .filter((v) => kv[v] >= ring[v])
      .sort((a, b) => kv[b] - kv[a])
      .slice(0, 32),
  );
  const G = 8;
  for (let t = 0; t < tri.length; t += 3) {
    const vs = [tri[t], tri[t + 1], tri[t + 2]];
    if (!vs.some((v) => peaks.has(v))) continue;
    for (let i = 0; i <= G; i++)
      for (let j = 0; i + j <= G; j++) {
        const b = [i / G, j / G, 1 - (i + j) / G];
        const x = [0, 1, 2].map(
          (a) =>
            b[0] * mesh.pos[3 * vs[0] + a] + b[1] * mesh.pos[3 * vs[1] + a] + b[2] * mesh.pos[3 * vs[2] + a],
        );
        if (projectToSurface(shape, x)) m = Math.max(m, kAt(x));
      }
  }
  return m;
}

/**
 * The mesh at the plan's spacing: at most half the smallest radius of curvature, and at most
 * `maxSpacing`. The curvature is measured at the vertices, which miss the sharpest point by up
 * to a spacing, so the mesh is rebuilt until the spacing stops shrinking by more than 2%.
 */
export function surfaceMesh(shape: ImplicitShape, maxSpacing = 2) {
  let spacing = maxSpacing,
    mesh = marchingTets(shape, spacing),
    kMax = maxCurvature(shape, mesh);
  for (let pass = 0; pass < 4 && 0.5 / kMax < 0.98 * spacing; pass++) {
    spacing = 0.5 / kMax;
    mesh = marchingTets(shape, spacing);
    kMax = Math.max(kMax, maxCurvature(shape, mesh));
  }
  return { mesh, spacing, minRadius: 1 / kMax };
}

/** Area-weighted surface samples: points on the surface, their outward normals and their areas. */
export interface SurfaceSamples {
  n: number;
  p: Float64Array;
  nrm: Float64Array;
  w: Float64Array;
}

/**
 * Samples from a mesh: each triangle is split `levels` times into four, the new corners
 * projected onto the surface, and each piece gives one sample at its projected centroid weighted
 * by its flat area. The flat area of a piece of size s under curvature κ is short by O(s²κ²),
 * so each level cuts the area error by about 4.
 */
export function areaSamples(shape: ImplicitShape, mesh: TriMesh, levels = 1): SurfaceSamples {
  const p: number[] = [],
    nrm: number[] = [],
    w: number[] = [];
  const proj = (x: number[]) => {
    if (!projectToSurface(shape, x)) throw new Error(`areaSamples: projection failed near ${x.join(", ")}`);
    return x;
  };
  const mid = (a: number[], b: number[]) => proj([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]);
  const leaf = (a: number[], b: number[], c: number[]) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
      v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const area =
      0.5 * Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
    if (area === 0) return;
    const x = proj([(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3]);
    const j = shape.jet(x as unknown as V3);
    const gl = Math.hypot(j[1], j[2], j[3]);
    p.push(x[0], x[1], x[2]);
    nrm.push(j[1] / gl, j[2] / gl, j[3] / gl);
    w.push(area);
  };
  const split = (a: number[], b: number[], c: number[], l: number) => {
    if (l === 0) return leaf(a, b, c);
    const ab = mid(a, b),
      bc = mid(b, c),
      ca = mid(c, a);
    split(a, ab, ca, l - 1);
    split(ab, b, bc, l - 1);
    split(ca, bc, c, l - 1);
    split(ab, bc, ca, l - 1);
  };
  const V = (i: number) => [mesh.pos[3 * i], mesh.pos[3 * i + 1], mesh.pos[3 * i + 2]];
  for (let t = 0; t < mesh.tri.length; t += 3)
    split(V(mesh.tri[t]), V(mesh.tri[t + 1]), V(mesh.tri[t + 2]), levels);
  return { n: w.length, p: Float64Array.from(p), nrm: Float64Array.from(nrm), w: Float64Array.from(w) };
}

/**
 * A curve on the surface, in the plane through x0 with normal `plane`: `count` points at chord
 * spacing about `step`, each corrected onto the surface within the plane. For sampling
 * curvature across a blend.
 */
export function traceSection(shape: ImplicitShape, x0: V3, plane: V3, step: number, count: number): V3[] {
  const pl = Math.hypot(plane[0], plane[1], plane[2]);
  const np = [plane[0] / pl, plane[1] / pl, plane[2] / pl];
  const correct = (x: number[]) => {
    for (let it = 0; it < 30; it++) {
      const j = shape.jet(x as unknown as V3);
      const gn = j[1] * np[0] + j[2] * np[1] + j[3] * np[2];
      const g = [j[1] - gn * np[0], j[2] - gn * np[1], j[3] - gn * np[2]];
      const s = j[0] / (g[0] * g[0] + g[1] * g[1] + g[2] * g[2]);
      for (let a = 0; a < 3; a++) x[a] -= s * g[a];
      if (Math.abs(j[0]) < 1e-12) return;
    }
    throw new Error(`traceSection: correction failed near ${x.join(", ")}`);
  };
  const x = [x0[0], x0[1], x0[2]];
  correct(x);
  const out: V3[] = [[x[0], x[1], x[2]]];
  for (let i = 1; i < count; i++) {
    const j = shape.jet(x as unknown as V3);
    const t = [np[1] * j[3] - np[2] * j[2], np[2] * j[1] - np[0] * j[3], np[0] * j[2] - np[1] * j[1]];
    const tl = Math.hypot(t[0], t[1], t[2]);
    for (let a = 0; a < 3; a++) x[a] += (step * t[a]) / tl;
    correct(x);
    out.push([x[0], x[1], x[2]]);
  }
  return out;
}
