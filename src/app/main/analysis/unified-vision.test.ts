import { describe, expect, it } from "vitest";
import type { PageAnalysis, PageUnit, PaperSlot } from "@shared/analysis.js";
import { visionPage } from "../test-support/vision-page.js";
import { initialPage } from "./page-task.js";
import { parseVisionPage } from "./page-validation.js";
import { deriveAnalysis } from "./pairing.js";
import { retagPage } from "./retag.js";
import { parseSchema } from "./schema-parser.js";

const runId = "test-run";
const parse = (value: unknown, slot: PaperSlot) => parseVisionPage(JSON.stringify(value), slot);
function page(slot: PaperSlot, n: number, unit: Partial<PageUnit>, sectionTag = "A"): PageAnalysis {
  const pageKey = `${slot === "question" ? "q" : "s"}:${String(n).padStart(2, "0")}`;
  return {
    ...initialPage({ slot, pageNumber: n, pageKey, runId }, 1),
    ...visionPage(slot, unit),
    sectionTag,
    status: "committed",
  };
}
const selected = { question: ["q:01", "q:02"], scheme: ["s:01", "s:02"] };
const criteria = [1, 2, 3].map((i) => ({
  id: `C${i}`,
  text: `<b>Point</b> ${i}\n<u>Translation</u> ${i}`,
  marks: 1,
}));
const choice: Partial<PageUnit> = {
  scoringRule: "any_k_of_n",
  schemeMaxMarks: 2,
  selectionInstruction: "Any two",
  criteria,
};

describe("unified reply validation", () => {
  it("preserves scoped allocations, including unknown, zero, and repeated labels", () => {
    const p = visionPage("question", { questionScope: {
      parentMaxMarks: null,
      children: [{ label: "(i)", maxMarks: 0 }, { label: "(ii)", maxMarks: null }, { label: "(ii)", maxMarks: 3 }],
      requirement: "required", instruction: "Answer all parts.",
    } });
    expect(parse(p, "question")).toEqual({ ok: true, value: p });
    const legacy = visionPage("question");
    expect(parse(legacy, "question")).toEqual({ ok: true, value: legacy });
    const checked = visionPage("question", { questionScope: { parentMaxMarks: 3, children: [], requirement: "unclear", instruction: null } });
    expect(parse(checked, "question")).toEqual({ ok: true, value: checked });
  });
  it("validates scope shape and routes unreadable allocations through the ordinary retry code", () => {
    const p = (fields: Record<string, unknown>) => {
      const page = visionPage("question");
      Object.assign(page.units[0]!, { questionScope: { parentMaxMarks: null, children: [], requirement: "required", instruction: null, ...fields } });
      return page;
    };
    for (const fields of [{ children: [{ label: "P1", maxMarks: 1 }] }, { children: [{ label: "(iiii)", maxMarks: 1 }] },
      { children: [{ label: "(i)", maxMarks: -1 }] }, { requirement: "all" }, { instruction: "" }, { parentMaxMarks: "3" }])
      expect(parse(p(fields), "question")).toMatchObject({ ok: false, code: "malformed_output" });
    expect(parse(p({ children: [{ label: "(ii)", maxMarks: "unreadable" }] }), "question"))
      .toEqual({ ok: false, code: "null_mark_value", checkName: "questionScope.child.maxMarks" });
    expect(parse(p({ parentMaxMarks: "unreadable" }), "question"))
      .toEqual({ ok: false, code: "null_mark_value", checkName: "questionScope.parentMaxMarks" });
  });
  it("preserves explicit scheme scope without inventing it for legacy rows", () => {
    const p = visionPage("scheme", { criteria: [
      { ...criteria[0]!, scope: "(i)" }, { ...criteria[1]!, scope: null },
      { ...criteria[2]!, scope: "parent" }, { id: "legacy", text: "Legacy", marks: 1 },
    ] });
    expect(parse(p, "scheme")).toEqual({ ok: true, value: p });
    Object.assign(p.units[0]!.criteria[0]!, { scope: "P1" });
    expect(parse(p, "scheme")).toMatchObject({ ok: false, checkName: "criterion.scope" });
  });
  it("accepts a printed selection cap independently of candidate marks and preserves anchors", () => {
    const reply = visionPage("scheme", choice);
    expect(parse(reply, "scheme")).toEqual({ ok: true, value: reply });
    expect(parse(visionPage("scheme", { ...choice, schemeMaxMarks: null }), "scheme").ok).toBe(true);
    for (const invalid of [{ selectionInstruction: null }, { schemeMaxMarks: -1 }, { schemeMaxMarks: "2" }])
      expect(parse(visionPage("scheme", { ...choice, ...invalid } as Partial<PageUnit>), "scheme").ok).toBe(
        false,
      );
  });
  it("refuses a non-normalized, zero-area or missing question box, child IDs and dangling figures", () => {
    for (const box of [
      null,
      [0, 0, 0, 1],
      [0.9, 0, 0.2, 1],
      [-1, 0, 1, 1],
      { x: 0, y: 0, width: 1, height: 1 },
    ]) {
      const p = visionPage("question");
      Object.assign(p.units[0]!, { box });
      expect(parse(p, "question").ok).toBe(false);
    }
    for (const fields of [
      { unitId: "1(c)(ii)" },
      { figureRefs: ["missing"] },
      { questionText: 'See <figure id="X"/>' },
    ])
      expect(parse(visionPage("question", fields), "question").ok).toBe(false);
    expect(parse(visionPage("question"), "scheme").ok).toBe(false);
  });
  it("distinguishes blank, empty, unreadable, and absent", () => {
    const blank = { ...visionPage("scheme"), pageKind: "cover_or_blank", openUnitAtPageEnd: null, units: [] };
    expect(parse(blank, "scheme").ok).toBe(true);
    for (const text of ["", "null", "{}"])
      expect(parseVisionPage(text, "scheme")).toEqual({ ok: false, code: "empty_model_result", checkName: "empty reply" });
    expect(parse({ ...blank, pageKind: "scheme" }, "scheme").ok).toBe(false);
    expect(parse(visionPage("scheme", { schemeMaxMarks: null }), "scheme").ok).toBe(true);
    const p = visionPage("scheme");
    Object.assign(p.units[0]!, { schemeMaxMarks: "unreadable" });
    expect(parse(p, "scheme")).toEqual({ ok: false, code: "null_mark_value", checkName: "unit.schemeMaxMarks" });
  });
  it("accepts a bilingual scheme table with parent IDs, open context and a separate family total", () => {
    const first = visionPage("scheme", { schemeMaxMarks: 2, criteria: [criteria[0]!] });
    first.units.push(
      ...visionPage("scheme", { unitId: "1(b)", schemeMaxMarks: 2, criteria: [criteria[1]!] }).units,
      ...visionPage("scheme", { unitId: "1(c)", schemeMaxMarks: null, criteria: [criteria[2]!] }).units,
    );
    first.openUnitAtPageEnd = "1(c)";
    const next = visionPage("scheme", { unitId: "1(c)", isContinuation: true, trailingParentTotal: 6 });
    expect(parse(first, "scheme")).toEqual({ ok: true, value: first });
    expect(parse(next, "scheme")).toEqual({ ok: true, value: next });
    Object.assign(first.units[2]!, { questionMarks: 1 });
    expect(parse(first, "scheme")).toEqual({ ok: false, code: "malformed_output", checkName: "scheme questionMarks must be null" });
    expect(parseVisionPage("not JSON (private reply)", "scheme")).toEqual({ ok: false, code: "malformed_output", checkName: "JSON syntax" });
  });
});

describe("question paper numbering", () => {
  const question = (unitId: string, fields: Partial<PageUnit> = {}) => visionPage("question", { unitId, ...fields });
  const before = { page: question("4(a)"), adjacent: true };
  const validate = (p: ReturnType<typeof question>, neighbours = { before }) =>
    parseVisionPage(JSON.stringify(p), "question", neighbours);

  it("keeps a Roman continuation, then qualifies the new sibling and its open pointer", () => {
    // Physical p.8 of the same Biology paper starts with 4(a)(iii), then (b).
    const p = question("4(a)", { questionText: "(iii) State one use of the product.", isContinuation: true });
    p.units.push(...question("(b)").units);
    p.openUnitAtPageEnd = "(b)";
    expect(validate(p)).toMatchObject({ ok: true, value: { openUnitAtPageEnd: "4(b)", units: [
      { unitId: "4(a)", isContinuation: true }, { unitId: "4(b)", isContinuation: false },
    ] } });
  });

  it("allows the next printed number but not a restart, duplicate, skip or spurious continuation", () => {
    expect(validate(question("5"))).toMatchObject({ ok: true });
    for (const p of [question("1"), question("4"), question("4(a)"), question("6(a)"),
      question("5", { isContinuation: true }), { ...question("(c)"), openUnitAtPageEnd: "1" }]) {
      expect(validate(p)).toMatchObject({ ok: false, code: "malformed_output" });
    }
    const p = question("5");
    p.units.push(...question("6").units, ...question("3(b)").units);
    expect(validate(p)).toMatchObject({ ok: false, checkName: "question number order" });
  });

  it("uses distant pages only as ordering bounds, including a following page on repair", () => {
    const bounds = { before: { ...before, adjacent: false }, after: { page: question("10"), adjacent: true } };
    expect(validate(question("9"), bounds)).toMatchObject({ ok: true });
    for (const id of ["(b)", "1", "10", "11"]) expect(validate(question(id), bounds).ok).toBe(false);
    expect(parse(question("(b)"), "question").ok).toBe(false);
    expect(parse(question("2", { questionText: "(b) State one reason." }), "question").ok).toBe(false);
  });
});

describe("grouping and pairing", () => {
  const pages = [
    page("question", 1, { questionText: "start", questionMarks: null }),
    page("question", 2, { questionText: "continued", isContinuation: true }),
    page("scheme", 1, { ...choice, criteria: criteria.slice(0, 1) }),
    page("scheme", 2, {
      isContinuation: true,
      criteria: criteria.slice(1),
      trailingParentTotal: 9,
      schemeMaxMarks: null,
    }),
  ];
  it("stitches in physical order; a whole-family total never becomes a child cap or a graded root", () => {
    const result = deriveAnalysis(runId, selected, [...pages].reverse());
    expect(result.pairing.status).toBe("paired");
    expect(result.parentTotalMarks).toEqual({ "1": 9 });
    expect(result.units).toMatchObject([
      {
        unitId: "1(a)",
        questionText: "start\ncontinued",
        questionMarks: 2,
        schemeMaxMarks: 2,
        criteria,
        scoringRule: "any_k_of_n",
        selectionInstruction: "Any two",
        driftFlags: [],
        fragments: [{ pageKey: "q:01" }, { pageKey: "q:02" }],
      },
    ]);
  });
  it("adds split (i) and (ii) question allocations to 1(c) and ignores an unmarked continuation", () => {
    const fragments = [
      page("question", 1, { unitId: "1(c)", questionText: "(i) First part [1 mark]", questionMarks: 1 }),
      page("question", 2, { unitId: "1(c)", questionText: "(ii) Second part [1 mark]", questionMarks: 1, isContinuation: true }),
      page("question", 3, { unitId: "1(c)", questionText: "Finish second part", questionMarks: null, isContinuation: true }),
    ];
    const result = deriveAnalysis(runId, { question: ["q:01", "q:02", "q:03"], scheme: [] }, fragments.reverse());
    expect(result.units).toMatchObject([{
      unitId: "1(c)",
      questionMarks: 2,
      questionText: "(i) First part [1 mark]\n(ii) Second part [1 mark]\nFinish second part",
      fragments: [{ pageKey: "q:01" }, { pageKey: "q:02" }, { pageKey: "q:03" }],
    }]);
  });
  it("keeps a separate numbered summary row as parent metadata", () => {
    const summary = page("scheme", 2, {
      unitId: "1",
      criteria: [],
      schemeMaxMarks: null,
      trailingParentTotal: 9,
    });
    const result = deriveAnalysis(runId, selected, [...pages.slice(0, 3), summary]);
    expect(result.units.map((u) => u.unitId)).toEqual(["1(a)"]);
    expect(result.parentTotalMarks).toEqual({ "1": 9 });
  });
  it("flags pair disagreement only on complete coverage, and observed rubric deficits even on partial coverage", () => {
    const changed = [pages[0]!, pages[1]!, page("scheme", 1, { schemeMaxMarks: 7 }, "B"), pages[3]!];
    const full = deriveAnalysis(runId, selected, changed);
    expect(full.pairing.status).toBe("suspicious");
    expect(full.units[0]?.driftFlags).toEqual(["mark_mismatch", "section_mismatch", "rubric_undercoverage"]);
    for (const partial of [
      changed.slice(0, 3),
      changed.slice(2),
      [],
      [...changed.slice(0, 3), { ...changed[3]!, status: "failed" as const }],
    ]) {
      const result = deriveAnalysis(runId, selected, partial);
      expect(result.pairing.status).toBe("unknown");
      expect(result.units.flatMap((u) => u.driftFlags)).toEqual(partial.some(p => p.slot === "question") ? ["rubric_undercoverage"] : []);
    }
  });
  it("distinguishes missing counterparts from missing values", () => {
    const result = deriveAnalysis(runId, { question: ["q:01"], scheme: ["s:01"] }, [
      pages[0]!,
      page("scheme", 1, { unitId: "2", trailingParentTotal: 4, schemeMaxMarks: null }),
    ]);
    expect(result.units).toMatchObject([
      { driftFlags: ["question_only"], schemeMaxMarks: null, criteria: [] },
      { driftFlags: ["scheme_only"], questionMarks: null, box: null, schemeMaxMarks: 4 },
    ]);
  });
  it("re-tags from raw heading lines with no mutation; section-only drift makes pairing suspicious", () => {
    const schema = parseSchema(
      "---\nschema_id: test\ndisplay_name: Test\nsections:\n  - id: B\n    heading_pattern: Section B\n---",
    );
    if (!schema.ok) throw Error(schema.message);
    const scheme = { ...pages[2]!, sectionHeading: "Other\n SECTION   B " };
    const result = deriveAnalysis(runId, selected, [
      pages[0]!,
      pages[1]!,
      retagPage(scheme, schema.schema),
      pages[3]!,
    ]);
    expect(result.pairing).toMatchObject({ status: "suspicious", reasons: ["section_mismatch"] });
    expect(scheme.sectionTag).toBe("A");
  });
});
