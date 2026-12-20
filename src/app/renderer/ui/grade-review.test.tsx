import { AnswerDrafts } from "./answer-drafts.js";
import { gradePaperInk } from "./grade-paper-ink.js";
import { answerSheetFragment, HandwritingController } from "./handwriting.js";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { GradeRow } from "@shared/analysis.js";
import { E } from "@shared/errors.js";
import { type AppLanguage, GRADING_STRINGS } from "../i18n.js";
import { GradeReview, GradingControls, useGrading, resetDraftOverride, type GradingView, AnswerPanel } from "./AnswerPanel.js";
import { maximumConfirmationRequired, validSchemeEdit } from "./scheme-selection.js";
import { emptyUnit } from "@shared/gradable-unit.js";
import { UnitScheme } from "./SchemeMarkdown.js";
import { allocationLine } from "./mark-display.js";
import { validPrintedLabel } from "./question-repair.js";
import { STORAGE_KEYS } from "../storage.js";

it("shows only the current MCQ row and labels an unprinted practice point", () => {
  const unit = emptyUnit("unit");
  const marks = { status: "resolved" as const, maximum: 1, source: "practice" as const, questionMaximum: null,
    schemeMaximum: null, childrenMaximum: null, children: [], shared: false };
  unit.rubric = { contractVersion: 4, completeness: "complete", unitId: "unit", schemeText: "7. B\n8. A\n10. B/A", fragments: [], marks };
  unit.printedUnitId = "8.";
  unit.choice = { options: [{ id: "A", sources: ["question"] }], key: { id: "A", source: "scheme" } };
  const render = () => renderToStaticMarkup(createElement(UnitScheme, { unit, empty: "No scheme" }));
  expect(render()).toContain("8. <strong>A</strong>");
  expect(render()).not.toContain("7. B");
  expect(allocationLine(marks, "en")).toBe("Practice scoring · 1 point");
  unit.printedUnitId = "10.";
  delete unit.choice.key;
  expect(render()).toContain("10. B/A");
  expect(render()).not.toContain("8. A");
  delete unit.choice;
  expect(render()).toContain("<li>B</li><li>A</li><li>B/A</li>");
});

const row: GradeRow = {
  unitId: "1(a)", revision: 4, state: "committed", code: null,
  grade: {
    finalMarks: 2, awardedMarks: 2, schemeMaxMarks: 3,
    items: [
      { id: "M1", scope: "(i)", availableMarks: 1, awardedMarks: 1, reason: "Correct energy source." },
      { id: "M2", scope: null, availableMarks: 2, awardedMarks: 1, reason: "Carbon dioxide identified; chlorophyll missing." },
    ],
    confidence: { source: "grader_estimate", value: 0.8123 },
    route: { providerId: null, model: null, thinking: null }, gradingInputDigest: "private-digest", committedAt: 1,
  },
};
const render = (language: AppLanguage, revision = 4, gradeRow: GradeRow | undefined = row) =>
  renderToStaticMarkup(createElement(GradeReview, { row: gradeRow, revision, language }));
describe("saved grade review", () => {
  it.each([["en", "Score"], ["ms", "Markah"]] as const)("renders mark decisions in %s", (lang, score) => {
    const html = render(lang);
    expect(html).toContain(score + ":");
    expect(html).toContain('data-testid="grade-score">2/3</strong>');
    expect(html).toContain("M1 · (i) · 1/1");
    expect(html).toContain("Correct energy source.");
    expect(html).toContain("Carbon dioxide identified; chlorophyll missing.");
    expect(html).not.toContain("private-digest");
  });
  it("renders correctness without an invented score or mark breakdown", () => {
    const grade = { ...row.grade!, choiceResult: { selected: "A", correct: "C" }, finalMarks: null,
      awardedMarks: null, effectiveMaximum: null, schemeMaxMarks: null, items: [] };
    const html = render("en", 4, { ...row, grade });
    expect(html).toContain("Incorrect");
    expect(html).not.toMatch(/null|0\/|grade-items/);
    expect(render("ms", 4, { ...row, grade })).toContain("Salah");
  });
  it("omits the denominator when the printed maximum is unknown", () => {
    const html = render("en", 4, { ...row, grade: { ...row.grade!, schemeMaxMarks: null } });
    expect(html).toContain('data-testid="grade-score">2</strong>');
  });
  it("uses the new saved denominator without changing legacy grades", () => {
    expect(render("en", 4, { ...row, grade: { ...row.grade!, schemeMaxMarks: null, effectiveMaximum: 4, maximumSource: "children" } })).toContain('data-testid="grade-score">2/4</strong>');
    expect(render("en", 4, { ...row, grade: { ...row.grade!, effectiveMaximum: null, maximumSource: "unknown" } })).toContain('data-testid="grade-score">2</strong>');
    expect(render("en", 4, { ...row, grade: { ...row.grade!, finalMarks: 0, effectiveMaximum: 0, maximumSource: "question" } })).toContain('data-testid="grade-score">0/0</strong>');
    expect(render("en")).toContain('data-testid="grade-score">2/3</strong>');
  });
  it("shows typed review reasons for the saved revision without a score or retry", () => {
    const blocked: GradeRow = { ...row, state: "ungraded", grade: null, code: E.GRADE_SCOPE };
    expect(render("en", 4, blocked)).toContain("Needs review");
    expect(render("en", 4, blocked)).toContain("View / fix the answer scheme");
    expect(render("en", 4, blocked)).not.toContain('data-testid="grade-score"');
    expect(render("en", 5, blocked)).toBe("");
    const choice = render("ms", 4, { ...blocked, code: E.GRADE_CHOICE });
    expect(choice).toContain("Perlu semakan");
    expect(choice).toContain("pilihan bahagian");
    expect(choice).not.toContain("baiki skema");
  });
  it("treats grader review and maximum conflicts as review even after failed dispatch", () => {
    for (const code of [E.GRADE_REVIEW, E.GRADE_MAXIMUM]) {
      for (const state of ["failed", "ungraded"] as const) {
        const pending = { ...row, state, code, grade: null };
        expect(render("en", 4, pending)).toContain("Needs review");
        expect(render("ms", 4, pending)).toContain("Perlu semakan");
        expect(render("en", 4, pending)).not.toContain('data-testid="grade-score"');
        expect(render("en", 5, pending)).toBe("");
      }
    }
  });
  it("shows only the persisted review reason for the current revision and escapes it", () => {
    const pending: GradeRow = { ...row, state: "failed", grade: null, code: E.GRADE_REVIEW, reviewReason: "Unreadable source <script>unsafe</script>" };
    expect(render("en", 4, pending)).toContain("Unreadable source &lt;script&gt;unsafe&lt;/script&gt;");
    expect(render("en", 4, pending)).not.toContain("<script>");
    expect(render("en", 5, pending)).toBe("");
    expect(render("en", 4, { ...pending, code: E.GRADE_MAXIMUM })).not.toContain("Unreadable source");
  });
  it("renders untrusted mark reasons as text rather than HTML", () => {
    const html = render("en", 4, { ...row, grade: { ...row.grade!, items: [{ id: "P1", scope: null, availableMarks: 1, awardedMarks: 0, reason: "<img src=x onerror=alert(1)>" }] } });
    expect(html).toContain("&lt;img");
    expect(html).not.toContain("<img");
  });
  it("keeps saved feedback across unsent draft edits; changing the saved revision hides it", () => {
    const saved = { revision: 4, text: "PRIVATE SUBMITTED WORDING" };
    const draft = { address: null, text: "draft before", formatId: null, proceeded: false, policyChanged: false };
    const before = render("en", saved.revision);
    const afterDraft = resetDraftOverride(draft, { text: "draft after" });
    expect(afterDraft.text).not.toBe(draft.text);
    expect(render("en", saved.revision)).toBe(before);
    expect(render("en", saved.revision + 1)).toBe("");
  });
  it("leaves Stop available but locks other grading actions during a batch", () => {
    const unit = emptyUnit(row.unitId);
    unit.choice = { options: [{ id: "A", sources: ["q"] }], key: { id: "A", source: "s" } };
    const nothing = async () => {};
    const grading: GradingView = {
      enabled: true, state: { running: true, rows: [row, { ...row, unitId: "other", state: "failed", grade: null }] },
      instant: true, setInstant() {}, markChoice: nothing, error: null,
      running: true, stopping: false, started: true, clearing: false, refresh() {}, run: nothing,
      runUnit: async () => null, stop: nothing, clear: nothing,
    };
    const html = renderToStaticMarkup(createElement(GradingControls, { grading, units: [unit], selectedUnitId: row.unitId }));
    expect(html).toContain('<button type="button" class="secondary-button">Stop</button>');
    expect(html).toMatch(/<input[^>]+role="switch"[^>]+disabled=""/);
    expect(html).toMatch(/<button[^>]+disabled="">Clear grade<\/button>/);
    expect(html).toMatch(/<button[^>]+disabled="">Retry<\/button>/);
  });
  it("hides missing, failed, pending or incomplete grades", () => {
    expect(renderToStaticMarkup(createElement(GradeReview, { row: undefined, revision: 4, language: "en" }))).toBe("");
    for (const state of ["failed", "uncertain", "admitted", "dispatched", "ungraded"] as const)
      expect(render("en", 4, { ...row, state })).toBe("");
    expect(render("en", 4, { ...row, grade: null })).toBe("");
  });

});

describe("allocation and repair evidence", () => {
  it("accepts bounded Unicode printed labels independently of internal question IDs", () => {
    expect(validPrintedLabel("問題 α (ⅳ)")).toBe(true);
    expect(validPrintedLabel("Section B · A.1")).toBe(true);
    expect(validPrintedLabel(" ")).toBe(false);
    expect(validPrintedLabel("a\n1")).toBe(false);
    expect(validPrintedLabel("問".repeat(171))).toBe(false);
    expect(validPrintedLabel("a".repeat(512))).toBe(true);
    expect(validPrintedLabel("a".repeat(513))).toBe(false);
  });
  const marks = { maximum: 4, source: "children" as const, children: [{ label: "(i)", maxMarks: 1 }, { label: "(ii)", maxMarks: 3 }], shared: false, status: "resolved" as const, questionMaximum: null, schemeMaximum: null, childrenMaximum: 4 };
  it("localises the known allocation and never guesses missing child marks", () => {
    expect(allocationLine(marks, "en")).toBe("4 marks · (i) 1, (ii) 3");
    expect(allocationLine(marks, "ms")).toBe("4 markah · (i) 1, (ii) 3");
    expect(allocationLine({ ...marks, maximum: null, status: "unknown", source: "unknown", children: [{ label: "(i)", maxMarks: 1 }, { label: "(ii)", maxMarks: null }] }, "en")).toBe("Maximum unknown · (i) 1, (ii) —");
    expect(allocationLine({ ...marks, maximum: 3, source: "question", shared: true, children: [{ label: "(i)", maxMarks: null }, { label: "(ii)", maxMarks: null }] }, "en")).toBe("3 marks shared");
    const disagreement = { ...marks, maximum: null, status: "conflict" as const, source: "unknown" as const, questionMaximum: 4, schemeMaximum: 5 };
    expect(allocationLine(disagreement, "en")).toBe("Maximum conflict · (i) 1, (ii) 3 · Question: 4 · Scheme: 5 · Required parts: 4");
    expect(allocationLine(disagreement, "ms")).toBe("Markah maksimum bercanggah · (i) 1, (ii) 3 · Soalan: 4 · Skema: 5 · Bahagian wajib: 4");
  });
  it("shows child-only conflict and a manually confirmed allocation", () => {
    expect(allocationLine({ ...marks, status: "conflict", source: "unknown", maximum: null, schemeMaximum: 5 }, "en"))
      .toBe("Maximum conflict · (i) 1, (ii) 3 · Question: — · Scheme: 5 · Required parts: 4");
    expect(allocationLine({ ...marks, source: "manual", maximum: 5, questionMaximum: 4, schemeMaximum: 5 }, "en"))
      .toContain("5 marks · Manually confirmed");
  });
  it("requires explicit confirmation and a bounded integer for conflicting printed maxima", () => {
    const content = { schemeText: "M1 [1]", schemeMaxMarks: 5 };
    expect(maximumConfirmationRequired(marks, 5)).toBe(true);
    expect(maximumConfirmationRequired(undefined, 3, 2)).toBe(true);
    expect(maximumConfirmationRequired(undefined, 2, 2)).toBe(false);
    expect(maximumConfirmationRequired(undefined, null, 2)).toBe(false);
    expect(maximumConfirmationRequired(marks, 4)).toBe(false);
    expect(maximumConfirmationRequired({ ...marks, status: "conflict" }, 4)).toBe(true);
    expect(validSchemeEdit(content, true, false)).toBe(false);
    expect(validSchemeEdit(content, true, true)).toBe(true);
    expect(validSchemeEdit({ ...content, schemeMaxMarks: null }, true, true)).toBe(false);
    expect(validSchemeEdit({ ...content, schemeMaxMarks: 1001 }, false, true)).toBe(false);
    expect(validSchemeEdit({ ...content, schemeMaxMarks: 1.5 }, false, true)).toBe(false);
    expect(validSchemeEdit({ ...content, schemeMaxMarks: 0 }, false, false)).toBe(true);
    expect(validSchemeEdit({ ...content, schemeText: " " }, false, true)).toBe(false);
  });

});

const hooks = vi.hoisted(() => ({ current: null as null | {
  layout: Array<() => unknown>; effects: Array<() => unknown>; writes: unknown[];
} }));
vi.mock("react", async importOriginal => {
  const actual = await importOriginal<typeof import("react")>();
  return { ...actual,
    useRef: (initial: unknown) => hooks.current ? { current: initial } : actual.useRef(initial),
    useState: (initial: unknown) => hooks.current ?
      [initial, (value: unknown) => hooks.current!.writes.push(value)] : actual.useState(initial),
    useCallback: (callback: () => void, deps: readonly unknown[]) =>
      hooks.current ? callback : actual.useCallback(callback, deps),
    useLayoutEffect: (effect: () => void, deps: readonly unknown[]) =>
      hooks.current ? hooks.current.layout.push(effect) : actual.useLayoutEffect(effect, deps),
    useEffect: (effect: () => void, deps: readonly unknown[]) =>
      hooks.current ? hooks.current.effects.push(effect) : actual.useEffect(effect, deps),
  };
});

it.each(["rejected reply","exception","busy comparison"])("recovers grading from %s", async scenario => {
  vi.useFakeTimers();
  const capture: NonNullable<typeof hooks.current> = { layout: [], effects: [], writes: [] };
  hooks.current = capture;
  const state = vi.fn().mockResolvedValueOnce({ ok:true, value:{ running:true, rows:[] } });
  if (scenario === "exception") state.mockRejectedValueOnce(Error("test failure"));
  else state.mockResolvedValueOnce({ ok:false, error:{ code:E.GRADE_RESPONSE } });
  const startUnit = vi.fn().mockResolvedValue({ ok:false,error:{ code:E.GRADE_BUSY } });
  vi.stubGlobal("window",{ harness:{ "grading:state":state, "grading:startUnit":startUnit } });
  try {
    const address = { subjectId:"subject", sessionId:"session", runId:"run" };
    const grading = useGrading(address);
    capture.layout.forEach(effect => effect());
    capture.effects.forEach(effect => effect());
    await vi.advanceTimersByTimeAsync(750);
    await vi.advanceTimersByTimeAsync(1500);
    expect(state).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
    // This reaches main only if the failed read released the running latch.
    await grading.markChoice("1",1);
    expect(startUnit).toHaveBeenCalledWith({...address,unitId:"1",expectedAnswerRevision:1,choiceOnly:true});
    expect(capture.writes).not.toContainEqual({ address, code:E.GRADE_BUSY });
  } finally {
    hooks.current = null;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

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

it("shows drawn tiles and progress, enables grading without saved answers and exposes preparation errors", () => {
  const grading = { enabled: true, state: { running: false, rows: [] as GradeRow[] } } as GradingView;
  const props = { grading, units: [emptyUnit("a")], detectedInkUnitIds: new Set(["a"]) };
  const html = renderToStaticMarkup(<GradingControls {...props} />);
  expect(html).toContain("0/1 answered · 1 drawn · 0 graded");
  expect(html).toContain('data-grade="drawn" title="Drawn — will be saved when grading"');
  expect(html).toMatch(/<button type="button" class="primary-button">Grade/);
  expect(html).not.toContain("No saved answers");
  const busy = renderToStaticMarkup(<GradingControls {...props} preparingInk={{ current: 1, total: 2 }} />);
  expect(busy).toContain("Preparing drawn answers (1/2)");
  expect(busy).toContain(">Stop</button>");
  expect(renderToStaticMarkup(<GradingControls {...props} prepareError="Failed" />)).toContain('role="alert">Failed');
});

it.each(["success", "conflict", "fatal", "export", "abort"])("prepares paper ink before grading (%s)", async scenario => {
  const capture: NonNullable<typeof hooks.current> = { layout: [], effects: [], writes: [] };
  hooks.current = capture;
  const run = { subjectId: "subject", sessionId: "session", runId: "run" };
  const controller = new AbortController();
  const start = vi.fn().mockResolvedValue({ ok: true, value: { running: false, rows: [] } });
  const save = vi.fn().mockResolvedValue({ ok: true, value: { revision: 1, draftRevision: 4 } });
  if (scenario === "fatal" || scenario === "conflict") save.mockResolvedValueOnce({ ok: false,
    error: { code: scenario === "conflict" ? E.ANSWER_CONFLICT : E.ANSWER_STALE } });
  const sheet = { fragment: answerSheetFragment("a"), points: [{ x: .2, y: .2 }] };
  vi.stubGlobal("window", { harness: {
    "answer:draftGet": async ({ unitId }: { unitId: string }) => ({ ok: true, value: {
      revision: 3, structureRevision: "s", text: "preserve", ink: unitId === "a" ? [sheet] : [],
    } }),
    "handwriting:save": save, "grading:start": start,
  } });
  try {
    const grading = useGrading(run);
    capture.layout.forEach(effect => effect());
    const handwriting = new HandwritingController();
    const drafts = new AnswerDrafts(window.harness);
    drafts.subscribeSync((id, value) => handwriting.syncDraft(id, value.ink));
    const entries = ["a", "b"].map(unitId => ({ unitId, strokes: [{
      ...sheet, fragment: { ...sheet.fragment, unitId, pageNumber: 1 },
    }] }));
    handwriting.registerBatchExporter(async (merged, emit) => {
      expect(merged[0]?.strokes).toEqual([...entries[0]!.strokes, sheet]);
      if (scenario === "export") throw new Error("export");
      if (scenario === "abort") controller.abort();
      for (const { unitId } of merged) await emit(unitId, new ArrayBuffer(1));
    });
    const task = gradePaperInk(entries, run, handwriting, drafts, controller.signal, vi.fn(), grading.run);
    if (scenario === "success" || scenario === "conflict") {
      await task;
      expect(save).toHaveBeenCalledTimes(2);
      expect(save.mock.calls[0]![0]).toMatchObject({ unitId: "a", expectedRevision: 0, submittedDraftRevision: 3 });
      expect(save.mock.calls[1]![0]).toMatchObject({ unitId: "b", expectedRevision: 0 });
      expect(save.mock.calls[1]![0]).not.toHaveProperty("submittedDraftRevision");
      expect(start).toHaveBeenCalledWith(run);
      expect(save.mock.invocationCallOrder[1]).toBeLessThan(start.mock.invocationCallOrder[0]!);
      expect(drafts.peek({ ...run, unitId: "a" })).toMatchObject({ text: "preserve", ink: scenario === "success" ? [] : [sheet] });
    } else {
      await expect(task).rejects.toThrow();
      expect(start).not.toHaveBeenCalled();
      expect(save).toHaveBeenCalledTimes(scenario === "fatal" ? 1 : 0);
    }
  } finally { hooks.current = null; vi.unstubAllGlobals(); }
});
