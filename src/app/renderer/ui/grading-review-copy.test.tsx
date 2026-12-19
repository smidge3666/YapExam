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

it("maps saved answers to navigable grading states and skips structure reviews", () => {
  const states = ["full", "partial", "zero", "review", "answered", "unanswered"];
  const units = states.map((id, i) => ({ ...emptyUnit(id), printedUnitId: "Q" + i }));
  const rows: GradeRow[] = states.slice(0, 5).map((unitId, i) => ({
    unitId, revision: 1, state: i < 3 ? "committed" : "ungraded",
    grade: i < 3 ? { finalMarks: 2 - i, effectiveMaximum: 2 } as GradeRow["grade"] : null,
    code: i === 3 ? E.GRADE_REVIEW : null,
  }));
  const grading = { enabled: true, state: { running: false, rows } } as GradingView;
  const html = renderToStaticMarkup(<GradingControls grading={grading} onSelectUnit={vi.fn()} selectedUnitId="answered"
    units={[...units, { ...emptyUnit("excluded"), structureReview: "unresolved" }]} />);
  expect(html).toContain("grading-progress-bar");
  expect(html).toContain("5/6 answered · 3 graded");
  const grid = html.split('class="grading-question-grid"')[1]!;
  states.forEach((status, i) => expect(grid).toMatch(new RegExp('<button[^>]*data-grade="' + status + '"[^>]*>Q' + i + '</button>')));
  expect(grid).toMatch(/data-grade="answered"[^>]*aria-current="true"/);
  expect(grid).not.toContain("excluded");
});

it.each([null, E.GRADE_REVIEW])("hides question progress without grading state (error %s)", error => {
  const grading = { enabled: true, state: null, error } as GradingView;
  const html = renderToStaticMarkup(<GradingControls grading={grading} units={[emptyUnit("1")]} />);
  expect(html).not.toContain("grading-progress-bar");
  expect(html).not.toContain("grading-question-grid");
});
