import { emptyUnit } from "@shared/gradable-unit.js";
import { describe, expect, it } from "vitest";
import { structuredGradingNeedsReview } from "./mark-display.js";
import { applyPageSettlements, projectPageMap } from "./page-map-state.js";
import type { AnalysisStateView, RunProgressView } from "./use-session-analysis.js";
import { DEFAULT_PAGE_MAP_PALETTE, resolvePageMapPalette, readPageMapOverrides, themePageMapPalette } from "./page-map-palette.js";

import { DEFAULT_THEME, THEME_PRESETS } from "./palette.js";

const state: AnalysisStateView = {
  runId: "current", status: "running", stale: false, staleReasons: [], promptChanged: false,
  pagesTotal: 4, pagesDone: 2, pagesFailed: 1, modelCalls: 3, failedPages: [],
  pageProgressSeq: 4, activePageKeys: { question: "q:05", scheme: null },
  pageStates: [
    { pageKey: "q:02", slot: "question", pageNumber: 2, status: "committed" },
    { pageKey: "q:04", slot: "question", pageNumber: 4, status: "failed" },
    { pageKey: "q:05", slot: "question", pageNumber: 5, status: "pending" },
    { pageKey: "s:01", slot: "scheme", pageNumber: 1, status: "pending" },
  ],
};
const progress: RunProgressView = {
  runId: "current", seq: 5, status: "running", pagesDone: 2, pagesTotal: 4, pagesFailed: 1, modelCalls: 3,
  currentPageKey: "q:04", currentPageKeys: { question: "q:04", scheme: "s:01" },
  remainingPages: { question: 1, scheme: 1 }, eta: null, settledPage: null,
  slowPages: { question: null, scheme: null }, pairing: "unknown", pairingCoverage: "none", pairingReasons: [],
};
const statuses = (result: ReturnType<typeof projectPageMap>) => result.map(cell => cell.status);
describe("physical page map", () => {
  it("uses each recorded page, including gaps, active retry and both slot lanes", () => {
    expect(statuses(projectPageMap("question", 6, null, state, null))).toEqual([
      "unselected", "committed", "unselected", "failed", "active", "unselected",
    ]);
    expect(statuses(projectPageMap("question", 6, null, state, progress))).toEqual([
      "unselected", "committed", "unselected", "active", "pending", "unselected",
    ]);
    expect(statuses(projectPageMap("scheme", 2, null, state, progress))).toEqual(["active", "unselected"]);
  });
  it("distinguishes Vision success from fully paired question pages without promoting failed, stale or unresolved pages", () => {
    const complete = { ...state, status: "complete" as const, activePageKeys: { question: null, scheme: null } };
    const marks = { status: "resolved" as const, maximum: 2, source: "agreement" as const, questionMaximum: 2, schemeMaximum: 2, childrenMaximum: null, children: [], shared: false };
    const unit = { ...emptyUnit("1"), runId: "current", marks, fragments: [{ pageKey: "q:02", fragmentId: "Q2.1", box: [0, 0, .5, .5] as [number, number, number, number] }],
      rubric: { contractVersion: 3 as const, unitId: "1", schemeText: "Example", fragments: [{pageKey: "s:01", pageNumber: 1, partIndex: 0}], completeness: "complete" as const, marks } };
    expect(statuses(projectPageMap("question", 6, null, complete, null, [unit]))[1]).toBe("paired");
    const unscored = { ...unit, choice: { options: [], key: { id: "A" as const, source: "s" } },
      marks: { ...marks, status: "unknown" as const, maximum: null, questionMaximum: null, schemeMaximum: null } };
    const written = { ...unit, marks: unscored.marks, maximumRequired: true };
    expect(statuses(projectPageMap("question", 6, null, complete, null, [written]))[1]).toBe("paired");
    expect(statuses(projectPageMap("question", 6, null, complete, null, [unscored]))[1]).toBe("paired");
    const required = { ...unscored, maximumRequired: true,
      rubric: { ...unit.rubric, contractVersion: 4 as const, marks: unscored.marks } };
    expect(statuses(projectPageMap("question", 6, null, complete, null, [required]))[1]).toBe("paired");
    expect(structuredGradingNeedsReview(required)).toBe(true);
    expect(statuses(projectPageMap("question", 6, null, complete, null, [unit, {...unit, unitId: "2", rubric: undefined}]))[1]).toBe("committed");
    expect(statuses(projectPageMap("question", 6, null, complete, null, [{...unit, runId: "old"}]))[1]).toBe("committed");
    expect(statuses(projectPageMap("question", 6, null, state, null, [unit]))[1]).toBe("committed");
    expect(statuses(projectPageMap("question", 6, null, {...complete, stale: true}, null, [unit]))[1]).toBe("pending");
    expect(statuses(projectPageMap("question", 6, null, complete, null, [{...unit, fragments: [{...unit.fragments[0]!, pageKey: "q:04"}]}]))[3]).toBe("failed");
  });
  it("replays newer settlements, ignores old runs, old sequences and unselected pages", () => {
    const merged = applyPageSettlements(state, [
      { runId: "old", seq: 999, page: { pageKey: "q:02", slot: "question", status: "failed" } },
      { runId: "current", seq: 3, page: { pageKey: "q:02", slot: "question", status: "failed" } },
      { runId: "current", seq: 5, page: { pageKey: "q:04", slot: "question", status: "committed" } },
      { runId: "current", seq: 6, page: { pageKey: "q:05", slot: "question", status: "failed" } },
      { runId: "current", seq: 7, page: { pageKey: "q:03", slot: "question", status: "committed" } },
    ]);
    expect(merged.pageStates.map(page => [page.pageKey, page.status])).toEqual([
      ["q:02", "committed"], ["q:04", "committed"], ["q:05", "failed"], ["s:01", "pending"],
    ]);
  });
  it("never paints old evidence on a stale file or changed range", () => {
    const stale = { ...state, stale: true };
    expect(statuses(projectPageMap("question", 6, "1, 3-4", stale, progress))).toEqual([
      "pending", "unselected", "pending", "pending", "unselected", "unselected",
    ]);
    expect(statuses(projectPageMap("question", 3, null, null, progress))).toEqual(["pending", "pending", "pending"]);
    expect(projectPageMap("question", 0, null, state, progress)).toEqual([]);
  });
  it("ignores an equal/older progress sequence when the durable read already knows no active page", () => {
    const stopped = { ...state, pageProgressSeq: 5, status: "stopped", activePageKeys: { question: null, scheme: null } };
    expect(statuses(projectPageMap("question", 6, null, stopped, progress))[3]).toBe("failed");
  });
  it("marks every concurrently active page in a slot when activePageKeysBySlot is present", () => {
    const parallel: RunProgressView = {
      ...progress,
      seq: 6,
      currentPageKeys: { question: "q:04", scheme: "s:01" },
      activePageKeysBySlot: { question: ["q:04", "q:05"], scheme: ["s:01"] },
    };
    expect(statuses(projectPageMap("question", 6, null, state, parallel))).toEqual([
      "unselected", "committed", "unselected", "active", "active", "unselected",
    ]);
    const fromState: AnalysisStateView = {
      ...state,
      pageProgressSeq: 6,
      activePageKeysBySlot: { question: ["q:04", "q:05"], scheme: ["s:01"] },
    };
    expect(statuses(projectPageMap("question", 6, null, fromState, null))).toEqual([
      "unselected", "committed", "unselected", "active", "active", "unselected",
    ]);
  });
  it("keeps validated custom colors and defaults invalid stored preferences", () => {
    expect(resolvePageMapPalette({ committed: "#ABCDEF", failed: "red", pending: null, unselected: "#000" })).toEqual({
      ...DEFAULT_PAGE_MAP_PALETTE, committed: "#abcdef",
    });
  });
});


describe("theme-aware page status colors", () => {
  const mocha = { name: "Catppuccin Mocha", ...THEME_PRESETS["Catppuccin Mocha"]! };
  const latte = { name: "Catppuccin Latte", ...THEME_PRESETS["Catppuccin Latte"]! };
  it("uses six distinct theme colors for all eleven presets", () => {
    for (const [name, palette] of Object.entries(THEME_PRESETS)) {
      const colors = themePageMapPalette({ name, ...palette });
      expect(new Set(Object.values(colors)).size).toBe(6);
      expect(colors.pending).toBe(palette.muted);
      expect(colors.unselected).toBe(palette.panel);
    }
    expect(themePageMapPalette(mocha)).toMatchObject({ paired: "#a6e3a1", failed: "#f38ba8", active: "#f9e2af" });
    expect(themePageMapPalette(latte)).toMatchObject({ paired: "#40a02b", failed: "#d20f39", active: "#df8e1d" });
  });
  it("preserves explicit overrides on theme change and resets to current theme", () => {
    const custom = readPageMapOverrides({ version: 2, overrides: { committed: "#2563eb" } });
    expect(resolvePageMapPalette(custom, mocha)).toEqual({ ...themePageMapPalette(mocha), committed: "#2563eb" });
    expect(resolvePageMapPalette(custom, latte)).toEqual({ ...themePageMapPalette(latte), committed: "#2563eb" });
    expect(resolvePageMapPalette({}, latte)).toEqual(themePageMapPalette(latte));
  });
  it("migrates only non-default legacy values", () => {
    expect(readPageMapOverrides({ committed: "#2563eb", failed: "#123456", active: "#d97706", pending: "#64748b", unselected: "#d1d5db" })).toEqual({ failed: "#123456" });
    expect(readPageMapOverrides(null)).toEqual({});
    expect(resolvePageMapPalette({}, DEFAULT_THEME)).toEqual(DEFAULT_PAGE_MAP_PALETTE);
  });
});
