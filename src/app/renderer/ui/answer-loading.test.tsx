import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { emptyUnit } from "@shared/gradable-unit.js";
import { AnswerPanel, inkPreviewUrl, type GradingView } from "./AnswerPanel.js";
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
  it("places Write Mode beside the typed composer and exposes its pressed state", () => {
    vi.stubGlobal("window", { harness: {} });
    try {
      const grading: GradingView = { enabled: false, state: null, error: null, running: false,
        stopping: false, started: false, clearing: false, refresh: () => {}, run: async () => {}, runUnit: async () => null, stop: async () => {}, clear: async () => {} };
      const handwriting = new HandwritingController(); handwriting.setEnabled(true);
      const html = renderToStaticMarkup(<AnswerPanel address={{ subjectId: "subject", sessionId: "session", runId: "run", unitId: "1(a)" }}
        unit={emptyUnit("1(a)")} hasFormatter={false} visionBlocksNormalize={false} policyLanguage={null} policyKey="" close={() => {}} grading={grading} handwriting={handwriting} />);
      expect(html).toContain('class="composer-icon write-mode" aria-label="Write Mode" title="Write Mode" aria-pressed="true"');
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
});
