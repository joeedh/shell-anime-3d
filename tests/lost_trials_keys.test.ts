import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { lostReasons, placeLost } from "./harness/lost_trials";
import { cDirs, P16, SPECS } from "./harness/views_runs";

// Keys as the peer's stores hold them (2026-12-20); the census must place each with its views.
describe.skipIf(process.env.VIEWS_QUICK === "1")("lost-trial keys", () => {
  it("places solve-view, changing-view and coupling keys", () => {
    const p = placeLost("T3-p8-views-P16c-b3-bc7bcf53-52.lost5.2");
    expect(p.unplaced).toBeUndefined();
    expect([p.tag, p.leg, p.it, p.trial, p.h]).toEqual(["T3", "T3-p8-views-P16c-b3-bc7bcf53-52", 5, 2, 60]);
    expect(p.dirs).toEqual(P16.c);
    const q = placeLost("T3-p8-views-P64a-r1-9fd44997-196.lost0.2");
    expect(q.dirs).toEqual((SPECS.P64a as { dirs: unknown }).dirs);
    const c = placeLost("T4-p8-views-C1-leg2-e09d7595-52.lost1.0");
    expect(c.unplaced).toBeUndefined();
    expect(c.dirs).toEqual(cDirs(1, 2));
    expect(placeLost("T4-p8-views-P16a-b2-00000000-52.lost0.0").unplaced).toMatch(/digest/);
    const b = placeLost("T3-p8-B30.lost0.0");
    expect([b.study, b.h, b.dirs?.length]).toEqual(["B30", 30, 16]);
  });

  it("reads lost trials' reasons from the log, reasons with parentheses included", () => {
    const dir = mkdtempSync(join(tmpdir(), "lost-"));
    writeFileSync(
      join(dir, "log.txt"),
      [
        "2026-12-20T00:00:00.000Z T3-p8-views-P64a-b3-9fd44997-196 trial 0.1: μ 1.0e-3 lost (view 32: 1 arc ends without a matching start; view 58: refinement failed while trimming (2)), predicted drop 1.00e-2",
        "2026-12-20T00:00:01.000Z T3-p8-views-P64a-b3-9fd44997-196 trial 0.2: μ 2.0e-3 accepted, E 5.0 → 4.9, predicted drop 1.00e-2, gain 0.900",
      ].join("\n"),
    );
    const r = lostReasons(dir);
    expect(r.size).toBe(1);
    expect([...r.get("T3-p8-views-P64a-b3-9fd44997-196.lost0.1")!]).toEqual([
      [32, "1 arc ends without a matching start"],
      [58, "refinement failed while trimming (2)"],
    ]);
  });
});
