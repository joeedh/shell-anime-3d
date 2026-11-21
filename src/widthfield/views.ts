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
