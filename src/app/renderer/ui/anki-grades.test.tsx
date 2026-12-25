// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { GradeRow } from "@shared/analysis.js";
import type { PluginContext } from "@shared/plugin-sdk.js";
import { emptyUnit } from "@shared/gradable-unit.js";
import { GradingControls, type AnkiGradeBatch, type GradingView } from "./AnswerPanel.js";
import { flagGradesForAnki, flagUnitsForAnki } from "../plugins/anki.js";
import { flag } from "../../../plugins/core/anki/library.js";

vi.mock("../../../plugins/core/anki/library.js", () => ({ flag: vi.fn() }));
afterEach(() => { vi.unstubAllGlobals(); });

const rows = [0, 1, 2, null, 0].map((finalMarks, i) => ({
  unitId: String(i), revision: 3, state: i === 4 ? "ungraded" : "committed",
  grade: { finalMarks, effectiveMaximum: 2, gradingInputDigest: "digest", committedAt: 8,
    choiceResult: i === 3 ? { selected: "B", correct: "A" } : undefined },
})) as GradeRow[];

it("offers Anki wrong, partial and flag-all batches and switches primary to Flag all when none are wrong", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const grading = { enabled: true, state: { rows } } as GradingView;
  const units = rows.map(row => emptyUnit(row.unitId));
  const save = vi.fn(async (_batch: AnkiGradeBatch) => {});
  const buttons = () => container.querySelectorAll<HTMLButtonElement>(".anki-grade-actions:not(.practice-grade-actions) button");
  try {
    await act(() => root.render(<GradingControls grading={grading} units={units} />));
    expect(buttons()).toHaveLength(0);
    await act(() => root.render(<GradingControls grading={grading} units={units} onFlagAnki={save} />));
    expect(buttons()[0]?.textContent).toContain("Flag all wrong (2)");
    await act(async () => buttons()[0]!.click());
    await act(() => buttons()[1]!.click());
    expect(buttons()).toHaveLength(4);
    expect(buttons()[2]?.textContent).toContain("Flag all partial marks (1)");
    expect(buttons()[3]?.textContent).toContain("Flag all (5)");
    await act(async () => buttons()[2]!.click());
    expect(buttons()).toHaveLength(2);
    await act(() => buttons()[1]!.click());
    await act(async () => buttons()[3]!.click());
    expect(save.mock.calls.map(([batch]) => batch.kind === "all"
      ? { kind: "all", ids: batch.unitIds }
      : { kind: "grades", ids: batch.rows.map(r => r.unitId) })).toEqual([
      { kind: "grades", ids: ["0", "3"] },
      { kind: "grades", ids: ["1"] },
      { kind: "all", ids: ["0", "1", "2", "3", "4"] },
    ]);
    await act(() => root.render(<GradingControls grading={grading} units={[units[2]!]} onFlagAnki={save} />));
    expect(buttons()).toHaveLength(2);
    expect(buttons()[0]?.textContent).toContain("Anki · Flag all (1)");
    await act(async () => buttons()[0]!.click());
    expect(save).toHaveBeenLastCalledWith({ kind: "all", unitIds: ["2"] });
  } finally { await act(() => root.unmount()); }
});

it("offers Practice wrong, partial and save-all batches with summary status", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const grading = { enabled: true, state: { rows } } as GradingView;
  const units = rows.map(row => emptyUnit(row.unitId));
  const savePractice = vi.fn(async (unitIds: string[]) => ({ saved: unitIds.length, existing: 1, failed: 0 }));
  const buttons = () => container.querySelectorAll<HTMLButtonElement>(".practice-grade-actions button");
  try {
    await act(() => root.render(<GradingControls grading={grading} units={units} runId="r1" onSavePractice={savePractice} />));
    expect(buttons()[0]?.textContent).toContain("Practice · Save all wrong (2)");
    await act(async () => buttons()[0]!.click());
    expect(container.textContent).toContain("Practice · 2 saved · 1 already saved · 0 failed");
    await act(() => buttons()[1]!.click());
    expect(buttons()).toHaveLength(4);
    expect(buttons()[2]?.textContent).toContain("Save all partial marks (1)");
    expect(buttons()[3]?.textContent).toContain("Save all (5)");
    await act(async () => buttons()[3]!.click());
    expect(savePractice.mock.calls).toEqual([[["0", "3"]], [["0", "1", "2", "3", "4"]]]);
    expect(container.textContent).toContain("Practice · 5 saved · 1 already saved · 0 failed");
    await act(() => root.render(<GradingControls grading={grading} units={[units[2]!]} runId="r2" onSavePractice={savePractice} />));
    expect(container.textContent).not.toContain("Practice · 5 saved");
    expect(buttons()[0]?.textContent).toContain("Practice · Save all (1)");
    await act(async () => buttons()[0]!.click());
    expect(savePractice).toHaveBeenLastCalledWith(["2"]);
  } finally { await act(() => root.unmount()); }
});

it("submits frozen grade checks and grade-free flag-all selections to Anki", async () => {
  const submit = vi.fn(async () => ({ ok: true, value: 2 }));
  vi.stubGlobal("harness", { "plugins:ankiSubmit": submit });
  const showToast = vi.fn();
  const ctx = { ui: { showToast } } as unknown as PluginContext;
  const run = { subjectId: "s", sessionId: "p", runId: "r" };
  for (const length of [2, 1]) {
    const selected = structuredClone(rows.slice(0, length));
    const work = flagGradesForAnki(ctx, run, selected);
    selected[0]!.grade!.committedAt = 9;
    expect(submit).toHaveBeenLastCalledWith({ ...run, rows: selected.map(({ unitId }) => ({
      unitId, expectedGrade: { revision: 3, digest: "digest", committedAt: 8 },
    })) });
    await work;
  }
  await flagUnitsForAnki(ctx, run, ["0", "2"]);
  expect(submit).toHaveBeenLastCalledWith({ ...run, rows: [{ unitId: "0" }, { unitId: "2" }] });
  expect(submit).toHaveBeenCalledTimes(3);
  expect(flag).not.toHaveBeenCalled();
  expect(showToast).toHaveBeenCalledWith("Anki · Queued 2", "success");
});
