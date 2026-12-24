import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { SessionSummary } from "@shared/types.js";
import { SessionAnalysisPanel } from "./SessionAnalysisPanel.js";
import { structureAllowsUnits, type AnalysisStateView, type RunProgressView, type SessionAnalysisView } from "./use-session-analysis.js";
import { emptyUnit, type GradableUnit } from "@shared/gradable-unit.js";

const pdf = { fileName: "paper.pdf", bytes: 1000, sha256: "a".repeat(64) };
const session: SessionSummary = { id: "b".repeat(32), subjectId: "a".repeat(32), name: "Paper", createdAt: "", questionPdf: pdf, schemePdf: pdf, pairing: "unknown", pairingNote: null, pageRanges: { question: null, scheme: null } };
const state: AnalysisStateView = { runId: "run-current", status: "complete_with_failures", pagesDone: 40, pagesTotal: 40, pagesFailed: 2, modelCalls: 44, stale: false, staleReasons: [], promptChanged: false, pageStates: [], pageProgressSeq: 0, activePageKeys: { question: null, scheme: null }, failedPages: [
  { pageKey: "q:04", pageNumber: 4, slot: "question", error: "timeout" },
  { pageKey: "s:06", pageNumber: 6, slot: "scheme", error: "malformed_output" },
] };
function render(overrides: Partial<AnalysisStateView> = {}, blockReason: string | null = null, hasEstimate = true, units: GradableUnit[] = [], formatterBlockReason: string | null = null, progress: RunProgressView | null = null, sessionOverride: SessionSummary = session) {
  const analysis: SessionAnalysisView = { state: { ...state, ...overrides }, progress, loading: false, units, isActive: () => true, refresh: vi.fn(async () => {}), refreshUnits: vi.fn(async () => {}), loadEstimate: vi.fn(async () => {}), estimate: hasEstimate ? { key: JSON.stringify([session.subjectId, session.id, pdf.sha256, pdf.sha256, null, null]), error: null, value: { question: { pagesTotal: 20, pagesSelected: 20 }, scheme: { pagesTotal: 20, pagesSelected: 20 }, modelCalls: 40, timeMs: null, tokens: null, cost: null, basis: "pages_only" } } : null };
  return renderToStaticMarkup(createElement(SessionAnalysisPanel, { session: sessionOverride, analysis, modelLabel: "test-model", blockReason, formatterBlockReason, onConfigureModel: vi.fn(), hasProvider: true, removingSlot: null, onRemoveSlot: vi.fn(async () => {}), onSetSlot: vi.fn(async () => {}), onError: vi.fn(), onSessionChanged: vi.fn(async () => {}), onSelectReviewUnit: vi.fn() }));
}

describe("analysis PDF slot actions", () => {
  it.each([
    ["en", "No marking-scheme entries matched", "Check the marking-scheme page range", "Review the marked source regions"],
    ["ms", "Tiada entri skema pemarkahan yang sepadan", "Semak julat halaman skema pemarkahan", "Semak kawasan yang ditandakan"],
  ])("distinguishes zero scheme matches from real review regions in %s", (language, missing, action, review) => {
    vi.stubGlobal("localStorage", {getItem: () => language});
    try {
      const units = [{...emptyUnit("q"), schemeRegions:[]}];
      const show = (reviewRegions: NonNullable<AnalysisStateView["structure"]>["reviewRegions"]) =>
        render({status:"complete", pagesFailed:0, failedPages:[], structure:{
          state:"review", code:null, canRetry:false, unitCount:1, reviewRegions,
        }}, null, true, units);
      const cover = show([]);
      expect(cover).toContain(missing);
      expect(cover).toContain(action);
      expect(cover).not.toContain(review);
      const conflict = show([{slot:"question", pageKey:"q:01", box:[.1,.1,.3,.2],
        fragmentId:"grid", reason:"identity_conflict", candidateUnitIds:["q"]}]);
      expect(conflict).toContain(review);
      expect(conflict).not.toContain(missing);
      const failedScheme = render({status:"complete_with_failures", pagesFailed:1,
        failedPages:[{pageKey:"s:01", pageNumber:1, slot:"scheme", error:"timeout"}],
        structure:{state:"review", code:null, canRetry:false, unitCount:1, reviewRegions:[]}}, null, true, units);
      expect(failedScheme).not.toContain(missing);
      expect(failedScheme).toContain(review);
    } finally { vi.unstubAllGlobals(); }
  });
  it("preserves desktop headings, file names and generic actions", () => {
    const html = render();
    expect(html).toContain('class="analysis-slot-label">Question paper</span>');
    expect(html).toContain('class="analysis-slot-label">Marking scheme</span>');
    expect(html.match(/>Replace file<\/button>/g)).toHaveLength(2);
    expect(html).not.toContain("Replace question paper");
  });
  it("uses specific mobile replacement actions with no duplicate role headings, while keeping filenames and remove warnings", () => {
    vi.stubGlobal("document", { documentElement: { dataset: { mobile: "true" } } });
    try {
      const html = render();
      expect(html).toContain(">Replace question paper</button>");
      expect(html).toContain(">Replace marking scheme</button>");
      expect(html).not.toContain("analysis-slot-label");
      expect(html).not.toContain(">Replace file</button>");
      expect(html.match(/title="paper.pdf"/g)).toHaveLength(2);
      expect(html).toContain('aria-label="Remove: Question paper"');
      expect(html).toContain('aria-label="Remove: Marking scheme"');
      expect(html).toContain("Analysis will need re-running.");
      const running = render({ status: "running" });
      expect(running).toMatch(/<button[^>]+disabled=""[^>]*>Replace question paper<\/button>/);
      expect(running).toMatch(/<button[^>]+disabled=""[^>]*>Replace marking scheme<\/button>/);
    } finally { vi.unstubAllGlobals(); }
  });
  it("offers import instead of replace for each missing slot", () => {
    vi.stubGlobal("document", { documentElement: { dataset: { mobile: "true" } } });
    try {
      const noQuestion = render({}, null, false, [], null, null, { ...session, questionPdf: null });
      expect(noQuestion).toContain(">Import question paper</button>");
      expect(noQuestion).not.toContain(">Replace question paper</button>");
      expect(noQuestion).not.toContain('aria-label="Remove: Question paper"');
      expect(noQuestion).toContain(">Replace marking scheme</button>");
      const noScheme = render({}, null, false, [], null, null, { ...session, schemePdf: null });
      expect(noScheme).toContain(">Import marking scheme</button>");
      expect(noScheme).not.toContain(">Replace marking scheme</button>");
      expect(noScheme).not.toContain('aria-label="Remove: Marking scheme"');
      expect(noScheme).toContain(">Replace question paper</button>");
    } finally { vi.unstubAllGlobals(); }
  });
});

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

describe("v4 structure controls", () => {
  const structure = (state: NonNullable<AnalysisStateView["structure"]>["state"], canRetry = false, code: string | null = null) => ({ state, canRetry, code, reviewRegions: [] });
  it("distinguishes extraction and structuring and disables recovery while active", () => {
    const extracting = render({ status: "running", structure: structure("extracting") });
    const structuring = render({ status: "running", structure: structure("structuring") });
    expect(extracting).not.toContain("Extracting pages");
    expect(extracting).toContain("analysis-stop");
    expect(structuring).toContain("Structuring paper");
    expect(structuring).toContain("after the paper structure is verified");
    expect(structuring).not.toContain("Retry structuring");
    expect(structuring).not.toContain("analysis-retry-failed");
  });
  it("shows structuring over an older Ready projection until the verified result commits", () => {
    const progress: RunProgressView = {
      runId: state.runId!, seq: 1, status: "running", structureState: "extracting",
      pagesDone: 40, pagesTotal: 40, pagesFailed: 1, modelCalls: 40, currentPageKey: null,
      currentPageKeys: { question: null, scheme: null }, remainingPages: { question: 0, scheme: 0 },
      eta: null, settledPage: null, slowPages: { question: null, scheme: null },
      pairing: "unknown", pairingCoverage: "partial", pairingReasons: [],
    };
    const prior = { status: "complete" as const, structure: { ...structure("ready"), unitCount: 1 } };
    for (const phase of ["extracting", "structuring"] as const) {
      const html = render(prior, null, true, [], null, { ...progress, structureState: phase,
        remainingPages: { question: phase === "extracting" ? 1 : 0, scheme: 0 } });
      expect(html.includes("Structuring paper")).toBe(phase === "structuring");
      expect(html).not.toContain(">Ready<");
      expect(html).toContain("analysis-stop");
    }
    const stopping = render(prior, null, true, [], null, { ...progress, status: "stopping", structureState: "structuring" });
    expect(stopping).toContain("Stopping");
    const stopped = render({ status: "stopped", structure: structure("interrupted") },
      null, true, [], null, { ...progress, status: "stopped", structureState: "interrupted" });
    expect(stopped).not.toContain(">Ready<");
    expect(stopped).not.toContain("Structuring paper");
    expect(render(prior)).toContain(">Ready<");
  });
  it("offers explicit structuring retry from a durable retryable review, even without a Vision estimate", () => {
    const review = render({ status: "complete", failedPages: [], structure: structure("review", true, "unknown_capacity") }, "No model available", false);
    expect(review).toContain("Needs review");
    expect(review).toContain("missing Formatter metadata");
    expect(review).toContain('class="primary-button">Retry structuring</button>');
    expect(review).toContain("Configure model");
    expect(render({ status: "complete", structure: structure("review", false, "oversize") })).not.toContain("Retry structuring");
    expect(render({ status: "complete", structure: structure("review", false, "oversize") })).toContain("Reduce the selected page scope");
  });
  it("blocks fresh analysis and structuring retry when Formatter is missing, independently of Vision", () => {
    const reason = "Assign a Formatter model for this subject.";
    const html = render({status:"not_started",runId:null,failedPages:[]}, null, true, [], reason);
    expect(html).toContain(reason);
    expect(html).not.toContain("Formatter not ready.");
    expect(html).toContain("Configure model");
    expect(html).toMatch(/class="primary-button" disabled=""[^>]*>Start analysis<\/button>/);
    const review = render({status:"complete",failedPages:[],structure:structure("review",true,"unknown_capacity")}, null, true, [], reason);
    expect(review).toMatch(/class="primary-button" disabled=""[^>]*>Retry structuring<\/button>/);
    expect(render({status:"not_started",runId:null,failedPages:[]})).not.toContain("Formatter model and provider configured.");
    expect(render({status:"complete",structure:structure("ready")})).not.toContain("Formatter model and provider configured.");
  });
  it("does not offer ordinary resume for an interrupted all-settled v4 run", () => {
    const interrupted = render({ status: "stopped", failedPages: [], structure: structure("interrupted", true, "interrupted") });
    expect(interrupted).toContain("Retry structuring");
    expect(interrupted).not.toContain("Continue analysis");
    expect(render({ status: "stopped", pagesDone: 20, structure: structure("interrupted") })).toContain("Continue analysis");
  });
  it("puts the map first, shows concurrent page states and puts Stop immediately below it", () => {
    const html = render({ status: "running", structure: structure("extracting"), pageStates: [
      { pageKey: "q:01", slot: "question", pageNumber: 1, status: "committed" },
      { pageKey: "q:02", slot: "question", pageNumber: 2, status: "failed" },
      { pageKey: "q:03", slot: "question", pageNumber: 3, status: "pending" },
      { pageKey: "q:04", slot: "question", pageNumber: 4, status: "pending" },
      { pageKey: "s:01", slot: "scheme", pageNumber: 1, status: "pending" },
    ], activePageKeysBySlot: { question: ["q:03"], scheme: ["s:01"] } });
    expect(html).toContain('data-status="committed" data-page="1"');
    expect(html).toContain('data-status="failed" data-page="2"');
    expect(html).toContain('data-status="active" data-page="3"');
    expect(html).toContain('data-status="pending" data-page="4"');
    expect(html).toContain('Marking scheme page 1: Scanning');
    expect(html).not.toContain('Page status legend');
    expect(html).toMatch(/<\/section><button[^>]+analysis-stop[^>]*>Stop<\/button>/);
    expect(html).not.toContain("analysis-progress");
    expect(html).not.toContain("Analysis in progress");
    expect(html.indexOf("analysis-scope-button")).toBeLessThan(html.indexOf("analysis-slots"));
    const idle = render({ status: "not_started", runId: null, failedPages: [] });
    expect(idle.indexOf("analysis-page-map")).toBeLessThan(idle.indexOf("Start analysis"));
    expect(idle.indexOf("Start analysis")).toBeLessThan(idle.indexOf("analysis-scope-button"));
    expect(idle.indexOf("analysis-scope-button")).toBeLessThan(idle.indexOf("analysis-slots"));
    expect(idle).not.toContain("analysis-stop");
  });
  it("masks provisional units, including a prior terminal projection during an accepted running push, while preserving legacy behavior", () => {
    for (const phase of ["extracting", "structuring", "interrupted"] as const) {
      expect(structureAllowsUnits({ ...state, structure: structure(phase) })).toBe(false);
    }
    for (const phase of ["ready", "review"] as const) {
      const value = { ...state, structure: structure(phase) };
      expect(structureAllowsUnits(value)).toBe(true);
      expect(structureAllowsUnits(value, { runId: state.runId!, status: "running" })).toBe(false);
      expect(structureAllowsUnits({ ...value, status: "stopping" })).toBe(false);
    }
    expect(structureAllowsUnits({ ...state, status: "running" })).toBe(true);
    expect(structureAllowsUnits(null, { runId: state.runId!, status: "complete", structureState: "ready" })).toBe(false);
    expect(structureAllowsUnits({ ...state, structure: structure("review") }, { runId: state.runId!, status: "complete", structureState: "structuring" })).toBe(false);
  });
  it("lists retained review units, including manually added units with no answer, by printed label", () => {
    const units = [{ ...emptyUnit("opaque-id"), printedUnitId: "問 α", structureReview: "manual_scheme_required" }];
    const review = render({ status: "complete", structure: structure("review") }, null, true, units);
    expect(review).toContain("問 α · Scheme required");
    expect(review).not.toContain("opaque-id");
    expect(render({ status: "running", structure: structure("structuring") }, null, true, units)).not.toContain("Scheme required");
  });
  it("lists grounded units with missing marks or incomplete rubrics for repair without requiring structureReview", () => {
    const unknown = { status: "unknown", maximum: null, source: "unknown", questionMaximum: null, schemeMaximum: null, childrenMaximum: null } as const;
    const incomplete = { ...emptyUnit("missing-scheme"), printedUnitId: "3(a)", rubric: {
      contractVersion: 4 as const, unitId: "missing-scheme", schemeText: "", fragments: [], completeness: "incomplete" as const, marks: unknown,
    } };
    const marksOnly = { ...emptyUnit("missing-marks"), printedUnitId: "3(b)", rubric: { ...incomplete.rubric, unitId: "missing-marks", completeness: "complete" as const } };
    const html = render({ status: "complete", structure: structure("review") }, null, true, [incomplete, marksOnly]);
    expect(html).toContain("3(a) · Scheme required");
    expect(html).toContain("3(b) · Needs review");
  });
  it("explains when every selected page failed Vision extraction instead of showing region review guidance", () => {
    const html = render({
      status: "complete_with_failures",
      pagesDone: 2,
      pagesTotal: 2,
      pagesFailed: 2,
      structure: { state: "review", code: "vision_failed", canRetry: false, unitCount: 0, reviewRegions: [] },
    });
    expect(html).toContain("Every selected page failed Vision extraction");
    expect(html).not.toContain("Review the marked source regions");
  });
});
