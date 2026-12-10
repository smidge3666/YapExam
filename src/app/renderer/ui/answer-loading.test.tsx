import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { emptyUnit } from "@shared/gradable-unit.js";
import { AnswerPanel, ReadOnlyAnswerPanel, GradingControls, inkPreviewUrl, type GradingView } from "./AnswerPanel.js";
import { HandwritingController } from "./handwriting.js";

describe("answer composer loading", () => {
  it("uses the editor placeholder and a screen-reader-only status on initial question selection", () => {
    vi.stubGlobal("window", { harness: {} });
    try {
      const grading: GradingView = { enabled: false, state: null, error: null, running: false,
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
      const grading: GradingView = { enabled: false, state: null, error: null, running: false,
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
  it("disables the grading batch and removes per-unit retry when only a structure-blocked answer remains", () => {
    const unit = { ...emptyUnit("opaque-123"), printedUnitId: "問題 α", structureReview: "identity_conflict" };
    const grading: GradingView = { enabled: true, state: { running: false, rows: [{ unitId: unit.unitId, revision: 1, state: "failed", grade: null, code: null }] }, error: null, running: false,
      stopping: false, started: false, clearing: false, refresh: () => {}, run: async () => {}, runUnit: async () => null, stop: async () => {}, clear: async () => {} };
    const html = renderToStaticMarkup(<GradingControls grading={grading} units={[unit]} selectedUnitId={unit.unitId} runId="run" />);
    expect(html).toContain("問題 α");
    expect(html).toContain('class="primary-button" disabled=""');
    expect(html).not.toContain('class="secondary-button"');
  });
});
