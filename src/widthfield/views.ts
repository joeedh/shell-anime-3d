import type { V3 } from "./outline";

/**
 * n view directions spread evenly over the upper hemisphere (z ≥ 0) by a Fibonacci spiral.
 * Under orthographic projection D and −D give mirrored outlines with the same curvature, so a
 * hemisphere covers every view.
 */
export function hemisphereViews(n: number): V3[] {
  const golden = Math.PI * (3 - Math.sqrt(5));
  const out: V3[] = [];
  for (let i = 0; i < n; i++) {
    const z = 1 - (i + 0.5) / n;
    const r = Math.sqrt(1 - z * z);
    out.push([r * Math.cos(golden * i), r * Math.sin(golden * i), z]);
  }
  return out;
}

/** A small deterministic generator (mulberry32) for reproducible random fields in tests. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** n directions over the whole sphere: the hemisphere set and its antipodes. */
export function sphereDirections(n: number): V3[] {
  const h = hemisphereViews(n);
  return [...h, ...h.map((d): V3 => [-d[0], -d[1], -d[2]])];
}

/**
 * The hemisphere set of n views under a fixed random rotation (seeded). Held-out views use
 * this: hemisphereViews(n) reuses one azimuth sequence for every n, so an unrotated held-out
 * set has views within a few degrees of solve views near the pole.
 */
export function rotatedViews(n: number, seed: number): V3[] {
  const r = rng(seed);
  // a uniform random rotation from a random unit quaternion (Shoemake)
  const u1 = r(),
    u2 = 2 * Math.PI * r(),
    u3 = 2 * Math.PI * r();
  const a = Math.sqrt(1 - u1),
    b = Math.sqrt(u1);
  const [x, y, z, w] = [a * Math.sin(u2), a * Math.cos(u2), b * Math.sin(u3), b * Math.cos(u3)];
  const rot = (v: V3): V3 => {
    // v' = q v q*
    const tx = 2 * (y * v[2] - z * v[1]),
      ty = 2 * (z * v[0] - x * v[2]),
      tz = 2 * (x * v[1] - y * v[0]);
    return [
      v[0] + w * tx + (y * tz - z * ty),
      v[1] + w * ty + (z * tx - x * tz),
      v[2] + w * tz + (x * ty - y * tx),
    ];
  };
  return hemisphereViews(n).map(rot);
}
