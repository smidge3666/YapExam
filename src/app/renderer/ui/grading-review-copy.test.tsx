import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { E } from "@shared/errors.js";
import { emptyUnit } from "@shared/gradable-unit.js";
import type { GradeRow } from "@shared/analysis.js";
import { GRADING_STRINGS } from "../i18n.js";
import { STORAGE_KEYS } from "../storage.js";
import { AnswerPanel, GradeReview, GradingControls, type GradingView } from "./AnswerPanel.js";

it.each(["en", "ms"] as const)("keeps grading review copy consistent across paper surfaces (%s)", language => {
  vi.stubGlobal("localStorage", { getItem: (key: string) => key === STORAGE_KEYS.appLanguage ? language : null });
  vi.stubGlobal("window", { harness: {} });
  try {
    const unit = { ...emptyUnit("fixture"), printedUnitId: "4" };
    const row: GradeRow = { unitId: unit.unitId, revision: 1, state: "ungraded", code: E.GRADE_REVIEW, grade: null };
    const grading: GradingView = { enabled: true, instant: false, setInstant: vi.fn(), markChoice: vi.fn(),
      state: { running: false, rows: [row] }, error: null, running: false, stopping: false, started: false,
      clearing: false, refresh: vi.fn(), run: vi.fn(), runUnit: vi.fn(), stop: vi.fn(), clear: vi.fn() };
    const neutral = GRADING_STRINGS[language].faults[E.GRADE_REVIEW];
    expect(neutral).not.toMatch(/the grader|pemeriksa/i);
    expect(renderToStaticMarkup(<GradingControls grading={grading} units={[unit]} />)).toContain(neutral);
    expect(renderToStaticMarkup(<GradeReview row={row} revision={1} language={language} />)).toContain(neutral);
    expect(renderToStaticMarkup(<AnswerPanel address={{ subjectId: "subject", sessionId: "session", runId: "run", unitId: unit.unitId }}
      unit={unit} hasFormatter={false} visionBlocksNormalize={false} policyLanguage={null} policyKey="" close={vi.fn()} grading={grading} />)).toContain(neutral);
  } finally { vi.unstubAllGlobals(); }
});
