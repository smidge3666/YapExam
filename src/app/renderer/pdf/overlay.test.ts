import { describe, expect, it } from "vitest";
import { emptyUnit } from "@shared/gradable-unit.js";
import type { Box } from "@shared/analysis.js";
import { boxesByPage, overlayHiddenReason } from "./overlay-evidence.js";

const top: Box = [0.15, 0.25, 0.4, 0.3];
const bottom: Box = [0.15, 0.7, 0.4, 0.2];
const unit = {
  ...emptyUnit("1(a)"),
  runId: "current",
  questionMarks: 2,
  schemeMaxMarks: 3,
  driftFlags: ["mark_mismatch"] as ["mark_mismatch"],
  fragments: [
    { pageKey: "q:02", box: bottom },
    { pageKey: "q:02", box: top },
    { pageKey: "q:03", box: top },
    { pageKey: "s:01", box: top },
  ],
};

describe("question fragments", () => {
  it("draws each fragment using its own box rather than the unit summary", () => {
    const index = boxesByPage([unit], { runId: "current", hidden: null });
    expect([...index.keys()]).toEqual([2, 3]);
    expect(index.get(2)?.map(({ box }) => box)).toEqual([top, bottom]);
    expect(index.get(3)).toMatchObject([
      { unitId: "1(a)", box: top, questionMarks: 2, schemeMaxMarks: 3, drift: ["mark_mismatch"] },
    ]);
  });

  it("does not draw without matching active evidence or in a stale or scheme view", () => {
    const units = [unit, { ...unit, runId: "old", unitId: "old unit" }, { ...emptyUnit("2"), runId: "current" }];
    const index = boxesByPage(units, { runId: "current", hidden: null });
    expect(index.get(2)?.map(({ unitId }) => unitId)).toEqual(["1(a)", "1(a)"]);
    expect(boxesByPage(units, { runId: null, hidden: null }).size).toBe(0);
    for (const hidden of ["stale", "scheme_viewer"] as const) {
      expect(boxesByPage(units, { runId: "current", hidden }).size).toBe(0);
    }
    expect(overlayHiddenReason({ slot: "scheme", status: "complete", hasRun: true })).toBe("scheme_viewer");
    expect(overlayHiddenReason({ slot: "question", status: "running", hasRun: true })).toBeNull();
    expect(overlayHiddenReason({ slot: "question", status: "stale", hasRun: true })).toBe("stale");
  });
});
