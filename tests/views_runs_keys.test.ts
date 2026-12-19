import { describe, expect, it } from "vitest";
import { legKey, PK, SCENE, SPECS, sumKey, fixedSettings } from "./harness/views_runs";

// Stage D added VIEWS_SCENE; with it unset, the T4 store's keys must be what stages B and C wrote.
describe.skipIf(process.env.VIEWS_SCENE !== undefined || process.env.VIEWS_QUICK === "1")(
  "solve-view study keys",
  () => {
    it("keeps T4's keys when VIEWS_SCENE is unset", () => {
      expect(SCENE).toBe("T4");
      expect(PK).toBe("T4-p8");
      expect(sumKey("P16a")).toBe("T4-p8-views-P16a-result");
      const s = SPECS.P16a;
      if ("r" in s) throw new Error("P16a is a fixed-view run");
      expect(legKey("P16a", "b2", s.dirs, fixedSettings(s.dirs, s.lambda))).toBe(
        "T4-p8-views-P16a-b2-83dd598e-52",
      );
    });
  },
);
