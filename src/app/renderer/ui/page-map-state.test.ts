import { describe, expect, it } from "vitest";
import { applyPageSettlements, projectPageMap } from "./page-map-state.js";
import type { AnalysisStateView, RunProgressView } from "./use-session-analysis.js";
import { DEFAULT_PAGE_MAP_PALETTE, resolvePageMapPalette } from "./page-map-palette.js";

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
  it("keeps validated custom colors and defaults invalid stored preferences", () => {
    expect(resolvePageMapPalette({ committed: "#ABCDEF", failed: "red", pending: null, unselected: "#000" })).toEqual({
      ...DEFAULT_PAGE_MAP_PALETTE, committed: "#abcdef",
    });
  });
});
