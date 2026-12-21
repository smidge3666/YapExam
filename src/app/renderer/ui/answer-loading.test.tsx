import { TestDomEventTarget } from "./test-dom-event-target.js";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { GradeRow } from "@shared/analysis.js";
import { choiceAnswerRevision, emptyUnit } from "@shared/gradable-unit.js";
import { savedChoiceGrade, AnswerPanel, ReadOnlyAnswerPanel, GradingControls, inkPreviewUrl, bindDiscardEscape, VoicePipelineNotice, type GradingView } from "./AnswerPanel.js";
import { HandwritingController } from "./handwriting.js";
import { E } from "@shared/errors.js";
import type { VoicePipelineEvent } from "@shared/voice.js";

describe("answer composer loading", () => {
  it("dismisses discard on Escape, consumes the key and removes its listener on cleanup", () => {
    const events = new TestDomEventTarget();
    vi.stubGlobal("window", events);
    const dismiss = vi.fn();
    const otherShortcut = vi.fn();
    const unbind = bindDiscardEscape(dismiss);
    events.addEventListener("keydown", otherShortcut);
    const press = (key: string) => events.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key }));
    try {
      expect(press("Enter")).toBe(true);
      expect(dismiss).not.toHaveBeenCalled();
      expect(otherShortcut).toHaveBeenCalledTimes(1);
      expect(press("Escape")).toBe(false);
      expect(dismiss).toHaveBeenCalledTimes(1);
      expect(otherShortcut).toHaveBeenCalledTimes(1);
      unbind();
      expect(press("Escape")).toBe(true);
      expect(dismiss).toHaveBeenCalledTimes(1);
      expect(otherShortcut).toHaveBeenCalledTimes(2);
    } finally { unbind(); vi.unstubAllGlobals(); }
  });
  it("hides cancelled pipeline events and explains an unavailable Retry", () => {
    const event: VoicePipelineEvent = { subjectId: "subject", sessionId: "session", runId: "run", unitId: "1(a)",
      eventSeq: 1, state: "failed", draftRevision: 3, code: E.ANSWER_ROUTE };
    const props = { hasText: true, busy: false, retry: vi.fn() };
    const reason = "Assign a Formatter model in Settings to use Normalize.";
    const failed = renderToStaticMarkup(<VoicePipelineNotice pipeline={event} {...props} normalizeReason={reason} />);
    expect(failed).toContain('data-state="failed"');
    expect(failed).toContain(`disabled="" title="${reason}"`);
    expect(failed).toContain('>Retry</button>');
    const available = renderToStaticMarkup(<VoicePipelineNotice pipeline={event} {...props} />);
    expect(available).not.toContain('disabled=""');
    expect(available).toContain('>Retry</button>');
    const cancelled = renderToStaticMarkup(<VoicePipelineNotice pipeline={{ ...event, state: "cancelled", code: null }} {...props} />);
    expect(cancelled).toBe("");
  });
  it("uses the editor placeholder and a screen-reader-only status on initial question selection", () => {
    vi.stubGlobal("window", { harness: {} });
    try {
      const grading: GradingView = { instant: false, setInstant: vi.fn(), markChoice: vi.fn(), enabled: false, state: null, error: null, running: false,
        stopping: false, started: false, clearing: false, refresh: () => {}, run: async () => {}, runUnit: async () => null, stop: async () => {}, clear: async () => {} };
      const html = renderToStaticMarkup(<AnswerPanel
        address={{ subjectId: "subject", sessionId: "session", runId: "run", unitId: "1(a)" }}
        unit={emptyUnit("1(a)")} hasFormatter={false} visionBlocksNormalize={false}
        policyLanguage={null} policyKey="" close={() => {}} grading={grading} />);
      expect(html).toContain('placeholder="Loading answer…"');
      expect(html).toContain('class="answer-status composer-sr-only">Loading answer…');
      expect(html).not.toContain('class="answer-status">');
      expect(html).toContain('rows="1"');
      expect(html).toMatch(/class="composer-icon primary-button answer-send" disabled=""/);
      expect(html).toMatch(/class="composer-icon hold-to-talk"[^>]*disabled=""/);
    } finally { vi.unstubAllGlobals(); }
  });
  it("does not duplicate global Draw mode in the question composer", () => {
    vi.stubGlobal("window", { harness: {} });
    try {
      const grading: GradingView = { instant: false, setInstant: vi.fn(), markChoice: vi.fn(), enabled: false, state: null, error: null, running: false,
        stopping: false, started: false, clearing: false, refresh: () => {}, run: async () => {}, runUnit: async () => null, stop: async () => {}, clear: async () => {} };
      const handwriting = new HandwritingController(); handwriting.setEnabled(true);
      const html = renderToStaticMarkup(<AnswerPanel address={{ subjectId: "subject", sessionId: "session", runId: "run", unitId: "1(a)" }}
        unit={emptyUnit("1(a)")} hasFormatter={false} visionBlocksNormalize={false} policyLanguage={null} policyKey="" close={() => {}} grading={grading} handwriting={handwriting} />);
      expect(html).not.toContain('write-mode');
      expect(html).not.toContain('Draw mode');
      expect(html).toContain('placeholder="Loading answer…"');
      expect(html).not.toContain('Save without grading');
    } finally { vi.unstubAllGlobals(); }
  });
  it("encodes an in-memory preview without truncating chunks or requiring a CSP exception", () => {
    const bytes = new Uint8Array(70001); for (let i = 0; i < bytes.length; i++) bytes[i] = i % 256;
    const url = inkPreviewUrl(bytes.buffer);
    expect(url.startsWith('data:image/png;base64,')).toBe(true);
    expect(Buffer.from(url.split(',')[1]!, 'base64')).toEqual(Buffer.from(bytes));
  });
  it("exposes a retained unit's arbitrary printed label and a read-only answer surface, without capture or send controls", () => {
    const unit = { ...emptyUnit("opaque-123"), printedUnitId: "問題 α (ⅳ)", structureReview: "identity_conflict" };
    const html = renderToStaticMarkup(<ReadOnlyAnswerPanel unit={unit} address={{ subjectId: "subject", sessionId: "session", runId: "run", unitId: unit.unitId }} close={() => {}} />);
    expect(html).toContain("問題 α (ⅳ)");
    expect(html).toContain("saved answer is retained and read-only");
    expect(html).not.toContain("opaque-123");
    expect(html).not.toContain("hold-to-talk");
    expect(html).not.toContain("answer-send");
    expect(html).not.toContain("answer-normalize");
    const manual = renderToStaticMarkup(<ReadOnlyAnswerPanel unit={{ ...unit, structureReview: "manual_scheme_required" }} address={{ subjectId: "subject", sessionId: "session", runId: "run", unitId: unit.unitId }} close={() => {}} />);
    expect(manual).toContain("Link the marking scheme using scheme repair");
  });
  it.each([
    ["notStarted", "Run paper analysis first."],
    ["active", "Stop or finish paper analysis before grading."],
    [undefined, "Grading is not available for the current analysis."],
  ] as const)("explains disabled grading (%s) without offering grading actions", (analysisPending, expected) => {
    const grading: GradingView = { instant: false, setInstant: vi.fn(), markChoice: vi.fn(), enabled: false,
      state: null, error: null, running: false, stopping: false, started: false, clearing: false,
      refresh: vi.fn(), run: vi.fn(), runUnit: vi.fn(), stop: vi.fn(), clear: vi.fn() };
    const html = renderToStaticMarkup(<GradingControls grading={grading} analysisPending={analysisPending} />);
    expect(html).toContain(expected);
    expect(html).not.toContain("<button");
  });
  it("shows zero only after a committed MCQ and ignores grades on pending rows", () => {
    const units = ["a", "b"].map(id => ({ ...emptyUnit(id), choice: { options: [], key: { id: "A" as const, source: "s" } } }));
    const render = (committed: boolean) => {
      const grading: GradingView = { instant: false, setInstant: vi.fn(), markChoice: vi.fn(), enabled: true,
        state: { running: false, rows: units.map(({ unitId }) => ({
          unitId, revision: 1, state: committed && unitId === "a" ? "committed" : "ungraded", code: null,
          grade: { finalMarks: null, awardedMarks: null, effectiveMaximum: null, schemeMaxMarks: null,
            confidence: null, items: [], route: { providerId: null, model: null, thinking: null },
            choiceResult: { selected: unitId === "a" ? "B" : "A", correct: "A" }, gradingInputDigest: "fixture", committedAt: 1 },
        })) }, error: null, running: false, stopping: false, started: false, clearing: false,
        refresh: vi.fn(), run: vi.fn(), runUnit: vi.fn(), stop: vi.fn(), clear: vi.fn() };
      return renderToStaticMarkup(<GradingControls grading={grading} units={units} />);
    };
    expect(render(false)).not.toContain('class="mcq-score"');
    expect(render(true)).toMatch(/class="mcq-score"[^>]*>MCQ · 0\/2 correct/);
  });
  it("keeps unscored correctness separate from numeric MCQ marks", () => {
    const units = ["a", "b"].map(id => ({ ...emptyUnit(id), choice: { options: [], key: { id: "A" as const, source: "s" } } }));
    const grading: GradingView = { instant: false, setInstant: vi.fn(), markChoice: vi.fn(), enabled: true,
      state: { running: false, rows: units.map(({ unitId }, index) => ({
        unitId, revision: 1, state: "committed", code: null, grade: {
          finalMarks: index ? 2 : null, awardedMarks: index ? 2 : null, effectiveMaximum: index ? 2 : null,
          schemeMaxMarks: null, confidence: null, items: [], route: { providerId: null, model: null, thinking: null },
          choiceResult: { selected: "A", correct: "A" }, gradingInputDigest: "fixture", committedAt: 1,
        },
      })) }, error: null, running: false, stopping: false, started: false, clearing: false,
      refresh: vi.fn(), run: vi.fn(), runUnit: vi.fn(), stop: vi.fn(), clear: vi.fn() };
    const html = renderToStaticMarkup(<GradingControls grading={grading} units={units} />);
    expect(html).toContain("MCQ · 2/2 correct");
    const mixed = [...units, { ...units[0]!, unitId: "unanswered" }, emptyUnit("written")];
    expect(renderToStaticMarkup(<GradingControls grading={grading} units={mixed} />)).toContain("MCQ · 2/3 correct");
    expect(html).toContain("1 correct of 1 unscored");
    expect(html).toContain("2/2 graded marks");
    expect(html).not.toContain("null");
  });
  it("counts unanswered unkeyed MCQs and counts an answered review only once", () => {
    const units = ["a", "b"].map(id => ({ ...emptyUnit(id), choice: { options: [] } }));
    const grading: GradingView = { instant: false, setInstant: vi.fn(), markChoice: vi.fn(), enabled: true, state: { running: false, rows: [
      { unitId: "a", revision: 1, state: "ungraded", grade: null, code: E.GRADE_REVIEW },
    ] }, error: null, running: false, stopping: false, started: false, clearing: false,
      refresh: vi.fn(), run: vi.fn(), runUnit: vi.fn(), stop: vi.fn(), clear: vi.fn() };
    const html = renderToStaticMarkup(<GradingControls grading={grading} units={units} />);
    expect(html).toContain("1 unanswered · 2 need review");
    expect(html).toContain("Show MCQ marks instantly");
    expect(html).not.toContain('checked=""');
  });
  it("disables the grading batch and removes per-unit retry when only a structure-blocked answer remains", () => {
    const unit = { ...emptyUnit("opaque-123"), printedUnitId: "問題 α", structureReview: "identity_conflict" };
    const grading: GradingView = { instant: false, setInstant: vi.fn(), markChoice: vi.fn(), enabled: true, state: { running: false, rows: [{ unitId: unit.unitId, revision: 1, state: "failed", grade: null, code: null }] }, error: null, running: false,
      stopping: false, started: false, clearing: false, refresh: () => {}, run: async () => {}, runUnit: async () => null, stop: async () => {}, clear: async () => {} };
    const html = renderToStaticMarkup(<GradingControls grading={grading} units={[unit]} selectedUnitId={unit.unitId} runId="run" />);
    expect(html).toContain("問題 α");
    expect(html).not.toContain("Show MCQ marks instantly");
    expect(html).toContain('class="primary-button" disabled=""');
    expect(html).not.toContain('class="secondary-button"');
  });
});

it("does not reuse the old score after a fresh letter is saved without immediate grading", () => {
  const unit = emptyUnit("choice-item");
  unit.choice = { options: [{ id: "A", sources: ["q"] }, { id: "B", sources: ["q"] }], key: { id: "A", source: "s" } };
  const row: GradeRow = {
    unitId: unit.unitId, revision: 1, state: "committed", code: null, grade: {
      choiceResult: { selected: "A", correct: "A" }, finalMarks: 1, schemeMaxMarks: 1, awardedMarks: 1,
      items: [], confidence: null, gradingInputDigest: "fixture", committedAt: 1,
      route: { providerId: null, model: null, thinking: null },
    },
  };
  const saved = { inputBasis: "choice" as const, choiceRevision: choiceAnswerRevision(unit), revision: 1, text: "A" };
  expect(savedChoiceGrade([row], unit, saved, false)).toBe(row.grade);
  expect(savedChoiceGrade([row], unit, saved, true)).toBeUndefined();
  expect(savedChoiceGrade([row], unit, { ...saved, revision: 2, text: "B" }, false)).toBeUndefined();
});
