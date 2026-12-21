// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { GradeRow } from "@shared/analysis.js";
import type { PluginContext } from "@shared/plugin-sdk.js";
import { emptyUnit } from "@shared/gradable-unit.js";
import { GradingControls, type GradingView } from "./AnswerPanel.js";
import { flagGradesForAnki } from "../plugins/anki.js";
import { flag } from "../../../plugins/core/anki/library.js";

vi.mock("../../../plugins/core/anki/library.js", () => ({ flag: vi.fn() }));
afterEach(() => { vi.unstubAllGlobals(); });

const rows = [0, 1, 2, null, 0].map((finalMarks, i) => ({
  unitId: String(i), revision: 3, state: i === 4 ? "ungraded" : "committed",
  grade: { finalMarks, effectiveMaximum: 2, gradingInputDigest: "digest", committedAt: 8,
    choiceResult: i === 3 ? { selected: "B", correct: "A" } : undefined },
})) as GradeRow[];

it("offers separate Anki batches only when enabled and counts committed verdicts", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const grading = { enabled: true, state: { rows } } as GradingView;
  const units = rows.map(row => emptyUnit(row.unitId));
  const save = vi.fn(async (_batch: GradeRow[]) => {});
  const buttons = () => container.querySelectorAll<HTMLButtonElement>(".anki-grade-actions button");
  try {
    await act(() => root.render(<GradingControls grading={grading} units={units} />));
    expect(buttons()).toHaveLength(0);
    await act(() => root.render(<GradingControls grading={grading} units={units} onFlagAnki={save} />));
    expect(buttons()[0]?.textContent).toContain("(2)");
    await act(async () => buttons()[0]!.click());
    await act(() => buttons()[1]!.click());
    expect(buttons()).toHaveLength(3);
    expect(buttons()[2]?.textContent).toContain("Flag all partial marks (1)");
    await act(async () => buttons()[2]!.click());
    expect(buttons()).toHaveLength(2);
    expect(save.mock.calls.map(([batch]) => batch.map(r => r.unitId))).toEqual([["0", "3"], ["1"]]);
    await act(() => root.render(<GradingControls grading={grading} units={[units[2]!]} onFlagAnki={save} />));
    expect(buttons()).toHaveLength(0);
  } finally { await act(() => root.unmount()); }
});

it("keeps saving after a stale grade and reports duplicates separately", async () => {
  const capture = vi.fn(async ({ unitId }) => unitId === "1" ? { ok: false, error: { message: "stale" } }
    : { ok: true, value: { key: unitId } });
  vi.stubGlobal("harness", { "plugins:ankiCapture": capture });
  vi.mocked(flag).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  const showToast = vi.fn(), progress = vi.fn();
  const run = { subjectId: "s", sessionId: "p", runId: "r" };
  await flagGradesForAnki({ ui: { showToast } } as unknown as PluginContext, run, rows.slice(0, 3), progress, "en");
  expect(capture).toHaveBeenCalledWith({ ...run, unitId: "0", expectedGrade: { revision: 3, digest: "digest", committedAt: 8 } });
  expect(flag).toHaveBeenCalledTimes(2);
  expect(progress.mock.calls).toEqual([[1], [2], [3]]);
  expect(showToast).toHaveBeenCalledWith("Anki · 1 saved · 1 already flagged · 1 failed", "error");
});
