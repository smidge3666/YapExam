import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { emptyUnit } from "@shared/gradable-unit.js";
import { AnswerPanel, type GradingView } from "./AnswerPanel.js";

describe("answer composer loading", () => {
  it("uses the editor placeholder and a screen-reader-only status on initial question selection", () => {
    vi.stubGlobal("window", { harness: {} });
    try {
      const grading: GradingView = { enabled: false, state: null, error: null, running: false,
        stopping: false, started: false, refresh: () => {}, run: async () => {}, stop: async () => {} };
      const html = renderToStaticMarkup(<AnswerPanel
        address={{ subjectId: "subject", sessionId: "session", runId: "run", unitId: "1(a)" }}
        unit={emptyUnit("1(a)")} hasFormatter={false} visionBlocksNormalize={false}
        policyKey="" close={() => {}} grading={grading} />);
      expect(html).toContain('placeholder="Loading answer…"');
      expect(html).toContain('class="answer-status composer-sr-only">Loading answer…');
      expect(html).not.toContain('class="answer-status">');
      expect(html).toContain('rows="1"');
    } finally { vi.unstubAllGlobals(); }
  });
});
