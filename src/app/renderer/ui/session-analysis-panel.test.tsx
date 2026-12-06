import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { SessionSummary } from "@shared/types.js";
import { SessionAnalysisPanel } from "./SessionAnalysisPanel.js";
import type { AnalysisStateView, SessionAnalysisView } from "./use-session-analysis.js";

const pdf = { fileName: "paper.pdf", bytes: 1000, sha256: "a".repeat(64) };
const session: SessionSummary = { id: "b".repeat(32), subjectId: "a".repeat(32), name: "Paper", createdAt: "", questionPdf: pdf, schemePdf: pdf, pairing: "unknown", pairingNote: null, pageRanges: { question: null, scheme: null } };
const state: AnalysisStateView = { runId: "run-current", status: "complete_with_failures", pagesDone: 40, pagesTotal: 40, pagesFailed: 2, modelCalls: 44, stale: false, staleReasons: [], promptChanged: false, pageStates: [], pageProgressSeq: 0, activePageKeys: { question: null, scheme: null }, failedPages: [
  { pageKey: "q:04", pageNumber: 4, slot: "question", error: "timeout" },
  { pageKey: "s:06", pageNumber: 6, slot: "scheme", error: "malformed_output" },
] };
function render(overrides: Partial<AnalysisStateView> = {}, blockReason: string | null = null, hasEstimate = true) {
  const analysis: SessionAnalysisView = { state: { ...state, ...overrides }, progress: null, loading: false, units: [], isActive: () => true, refresh: vi.fn(async () => {}), refreshUnits: vi.fn(async () => {}), loadEstimate: vi.fn(async () => {}), estimate: hasEstimate ? { key: JSON.stringify([session.subjectId, session.id, pdf.sha256, pdf.sha256, null, null]), error: null, value: { question: { pagesTotal: 20, pagesSelected: 20 }, scheme: { pagesTotal: 20, pagesSelected: 20 }, modelCalls: 40, timeMs: null, tokens: null, cost: null, basis: "pages_only" } } : null };
  return renderToStaticMarkup(createElement(SessionAnalysisPanel, { session, analysis, modelLabel: "test-model", blockReason, onConfigureModel: vi.fn(), hasProvider: true, removingSlot: null, onRemoveSlot: vi.fn(async () => {}), onSetSlot: vi.fn(async () => {}), onError: vi.fn(), onSessionChanged: vi.fn(async () => {}) }));
}

describe("retry-first analysis actions", () => {
  it("makes retry the only primary action and labels a fresh analysis explicitly", () => {
    const html = render();
    expect(html).toContain('class="primary-button analysis-retry-failed">Retry 2 failed pages</button>');
    expect(html).toContain('class="secondary-button">Analyze all again</button>');
    expect(html).toContain("Retry keeps successful pages");
    expect(html).not.toContain("Continue analysis");
  });
  it("does not need a full-paper estimate to retry an unchanged failed run", () => {
    const html = render({}, null, false);
    expect(html).toContain('class="primary-button analysis-retry-failed">Retry 2 failed pages</button>');
    expect(html).toMatch(/class="secondary-button" disabled=""[^>]*>Analyze all again<\/button>/);
  });
  it("keeps Continue primary for unfinished work, and retry primary when only failures remain after Stop", () => {
    expect(render({ status: "stopped", pagesDone: 20 })).toContain('class="primary-button">Continue analysis</button>');
    expect(render({ status: "stopped", pagesDone: 20 })).toContain('class="secondary-button analysis-retry-failed">Retry 2 failed pages</button>');
    expect(render({ status: "stopped" })).toContain('class="primary-button analysis-retry-failed">Retry 2 failed pages</button>');
    expect(render({ pagesDone: 20 })).toContain('class="primary-button">Continue analysis</button>');
  });
  it("offers model setup only for a model prerequisite and wraps filenames separately from actions", () => {
    const blocked = render({}, "Assign a vision model for this subject.");
    expect(blocked).toContain("Configure model");
    expect(blocked).toContain('title="paper.pdf"');
    expect(blocked).toContain('class="analysis-slot-actions"');
    expect(render({}, "Missing PDF")).not.toContain("Configure model");
    expect(render({ status: "running" }, "Assign a vision model for this subject.")).not.toContain("Configure model");
  });
  it("never offers recovery for stale evidence or live work, and respects unavailable models", () => {
    expect(render({ stale: true })).not.toContain("analysis-retry-failed");
    expect(render({ status: "running" })).not.toContain("analysis-retry-failed");
    expect(render({}, "No model available")).toMatch(/class="primary-button analysis-retry-failed" disabled=""[^>]*>Retry 2 failed pages<\/button>/);
  });
});
