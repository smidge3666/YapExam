import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyUnit } from "@shared/gradable-unit.js";
import type { ReviewRegion } from "@shared/analysis.js";
import type { SessionSummary } from "@shared/types.js";
import type { ViewerOverlayInput } from "./PdfViewer.js";
import { QuestionPaper } from "./QuestionPaper.js";

const mocked = vi.hoisted(() => ({ start: vi.fn(), viewer: vi.fn() }));
vi.mock("./question-repair.js", () => ({ useQuestionRepair: () => ({ active: false, start: mocked.start, selection: undefined, cancel: vi.fn(), restore: vi.fn() }) }));
vi.mock("./PdfViewer.js", () => ({ PdfViewer: (props: { overlay?: ViewerOverlayInput; actions?: ReactNode }) => { mocked.viewer(props); return <>{props.actions}</>; } }));

const session: SessionSummary = { id: "b".repeat(32), subjectId: "a".repeat(32), name: "Paper", createdAt: "", questionPdf: { fileName: "paper.pdf", bytes: 1000, sha256: "a".repeat(64) }, schemePdf: null, pairing: "unknown", pairingNote: null, pageRanges: { question: null, scheme: null } };
const region: ReviewRegion = { fragmentId: "raw", slot: "question", pageKey: "q:01", box: [0, 0, 1, 1], reason: "unknown_capacity", candidateUnitIds: [] };
function render(overlay: ViewerOverlayInput) {
  const onPanelChange = vi.fn();
  const html = renderToStaticMarkup(<QuestionPaper subjectId={session.subjectId} session={session} activePanel={null} onPanelChange={onPanelChange} controls={null} onError={vi.fn()} overlay={overlay} onRepairChanged={vi.fn(async () => {})} />);
  const props = mocked.viewer.mock.lastCall?.[0] as { overlay: ViewerOverlayInput; actions: ReactNode };
  return { html, props, onPanelChange };
}

beforeEach(() => vi.clearAllMocks());
describe("question paper review activation", () => {
  it.each([["unknown_capacity", "unknown_capacity"], ["validation", "invalid_structure"], ["validation", "stale_digest"]])("ignores %s (%s) quarantine but preserves the explicit Select question action", (code, reason) => {
    const { html, props, onPanelChange } = render({ units: [], runId: "run", status: "complete", structure: { state: "review", code, canRetry: true, reviewRegions: [{...region, reason}] } });
    expect(html).toContain("Select question");
    expect(props.overlay.onReviewRepair).toBeUndefined();
    props.overlay.onReviewRepair?.("raw");
    expect(mocked.start).not.toHaveBeenCalled();
    expect(onPanelChange).not.toHaveBeenCalled();
    const actions = props.actions;
    if (!isValidElement<{ children: ReactNode }>(actions)) throw new Error("Missing toolbar");
    const button = Children.toArray(actions.props.children).find(node => isValidElement<{ children: ReactNode }>(node) && node.type === "button" && node.props.children === "Select question");
    if (!isValidElement<{ onClick: () => void }>(button)) throw new Error("Missing manual selection action");
    button.props.onClick();
    expect(mocked.start).toHaveBeenCalledExactlyOnceWith(null);
  });
  it("still activates a genuine review region and passes ordinary selection through unchanged", () => {
    const onSelect = vi.fn();
    const unit = { ...emptyUnit("verified"), runId: "run" };
    const { props } = render({ units: [unit], runId: "run", status: "complete", onSelect, structure: { state: "review", code: "validation", canRetry: false, reviewRegions: [{ ...region, reason: "identity_conflict", candidateUnitIds: [unit.unitId] }] } });
    props.overlay.onReviewRepair?.("raw");
    expect(mocked.start).toHaveBeenCalledExactlyOnceWith(unit.unitId);
    props.overlay.onSelect?.(unit.unitId);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(unit.unitId);
  });
  it("keeps global quarantine inert alongside an intentionally repairable conflict", () => {
    const unit = { ...emptyUnit("verified"), runId: "run" };
    const conflict = { ...region, fragmentId: "conflict", reason: "identity_conflict", candidateUnitIds: [unit.unitId] };
    const { props, onPanelChange } = render({ units: [unit], runId: "run", status: "complete", structure: { state: "review", code: "validation", canRetry: false, reviewRegions: [{ ...region, reason: "stale_digest" }, conflict] } });
    expect(props.overlay.onReviewRepair).toBeDefined();
    props.overlay.onReviewRepair?.("raw");
    expect(mocked.start).not.toHaveBeenCalled();
    expect(onPanelChange).not.toHaveBeenCalled();
    props.overlay.onReviewRepair?.("conflict");
    expect(mocked.start).toHaveBeenCalledExactlyOnceWith(unit.unitId);
  });
});
