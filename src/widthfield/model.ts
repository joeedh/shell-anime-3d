import type { OrthoView } from "./outline";

/**
 * The outline model behind the solve (`docs/plans/width-field-nonconvex.md`, "The solve on the
 * general model"). It builds a view's outline from coefficients, rebuilds it after a step,
 * checks it, scores it and linearizes it. Two implementations: the support-function model on
 * radial shapes (`support_model.ts`) and the general model on implicit surfaces
 * (`general/solve_model.ts`).
 *
 * F is the model's per-coefficient context (a width field, or an outline built for one), made
 * once per trial and shared by the views; S is one view's state.
 */
export interface OutlineModel<F = unknown, S = unknown> {
  field(c: Float64Array): F;
  /** Cold start with the full check; null if the view is invalid. */
  start(f: F, view: OrthoView): S | null;
  /** Rebuild from a checkpoint key (`key`) of a state that passed its check. */
  restore(f: F, view: OrthoView, key: number): S;
  /** The view after a step, unchecked; null if it is invalid. */
  warm(f: F, s: S): S | null;
  /** Why `warm` gives null for this view at `f` (for logs; rebuilds the view). */
  reason?(f: F, s: S): string | undefined;
  /** The full check of a warm state: the state to keep, or null if it fails. */
  check(f: F, s: S): S | null;
  /** The view's TV term of E. */
  tv(s: S): number;
  linearize(s: S): ViewRows;
  /** What a checkpoint stores to rebuild the state (N for the support model). */
  key(s: S): number;
  /** Arcs and corners, for counting topology changes. */
  topology(s: S): string;
}

/**
 * A view's linearized TV: the differences Δκ'_i ≈ r_i + aᵢ·δc, with the rows aᵢ either dense
 * over `cols` (A is r.length × cols.length) or sparse (CSR, global ids), plus a term linear in
 * δc (corner motion), added to the view's TV as g·δc.
 */
export interface ViewRows {
  r: Float64Array;
  dense?: { A: Float64Array; cols: Int32Array };
  sparse?: { ptr: Int32Array; ids: Int32Array; val: Float64Array };
  linear?: { ids: Int32Array; val: Float64Array };
}
