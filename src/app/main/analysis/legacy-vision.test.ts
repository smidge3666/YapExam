import { describe, expect, it } from "vitest";
import type { PageAnalysis, PageUnit, PaperSlot } from "@shared/analysis.js";
import { visionPage, visionReply } from "../test-support/vision-page.js";
import { initialPage } from "./page-task.js";
import { parseVisionPage } from "./page-validation.js";
import { deriveAnalysis } from "./pairing.js";
import { printedSectionTag } from "./schema-context.js";

const runId = "test-run";
const parse = (value: unknown, slot: PaperSlot) => parseVisionPage(visionReply(value as import("@shared/analysis.js").VisionPage, slot), slot);
function page(slot: PaperSlot, n: number, unit: Partial<PageUnit>, sectionHeading = "BAHAGIAN A"): PageAnalysis {
  const pageKey = `${slot === "question" ? "q" : "s"}:${String(n).padStart(2, "0")}`;
  return {
    ...initialPage({ slot, pageNumber: n, pageKey, runId }, 1),
    ...visionPage(slot, unit),
    sectionHeading,
    sectionTag: printedSectionTag(sectionHeading),
    status: "committed",
  };
}
const selected = { question: ["q:01", "q:02"], scheme: ["s:01", "s:02"] };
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

});

describe("question paper numbering", () => {
  const question = (unitId: string, fields: Partial<PageUnit> = {}) => visionPage("question", { unitId, ...fields });
  const before = { page: question("4(a)"), adjacent: true };
  const validate = (p: ReturnType<typeof question>, neighbours = { before }) =>
    parseVisionPage(visionReply(p), "question", neighbours);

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
    page("scheme", 1, { schemeText: "P1 **Point** [1]\nAny two", schemeMaxMarks: 2 }),
    { ...page("scheme", 2, { isContinuation: true, schemeText: "P2 Point [1]\nP3 Point [1]", schemeMaxMarks: null }), openUnitAtPageEnd: null, parentTotals: [{unitId: "1", marks: 9}] },
  ];
  it("stitches in physical order; a whole-family total never becomes a child cap or a graded root", () => {
    const result = deriveAnalysis(runId, selected, [...pages].reverse());
    expect(result.parentTotalMarks).toEqual({ "1": 9 });
    expect(result.units).toMatchObject([{unitId: "1(a)", questionText: "start\ncontinued", questionMarks: 2, rubric: { marks: { schemeMaximum: 2 }, schemeText: "P1 **Point** [1]\nAny two\nP2 Point [1]\nP3 Point [1]", completeness: "complete" },
      fragments: [{ pageKey: "q:01" }, { pageKey: "q:02" }]}]);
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
    const summary = { ...page("scheme", 2, {}), units: [], openUnitAtPageEnd: null, parentTotals: [{unitId: "1", marks: 9}] };
    const result = deriveAnalysis(runId, selected, [...pages.slice(0, 3), summary]);
    expect(result.units.map(u => u.unitId)).toEqual(["1(a)"]);
    expect(result.parentTotalMarks).toEqual({ "1": 9 });
  });
  it("distinguishes missing counterparts from missing values", () => {
    const result = deriveAnalysis(runId, { question: ["q:01"], scheme: ["s:01"] }, [
      pages[0]!,
      { ...page("scheme", 1, { unitId: "2", schemeMaxMarks: 4 }), openUnitAtPageEnd: null },
    ]);
    expect(result.units).toMatchObject([
      { driftFlags: ["question_only"], marks: { schemeMaximum: null } },
      { driftFlags: ["scheme_only"], questionMarks: null, box: null, rubric: { marks: { schemeMaximum: 4 } } },
    ]);
  });
  it("compares the full normalized printed heading without mutating page evidence", () => {
    const scheme = { ...pages[2]!, sectionHeading: "Other\n SECTION   B " };
    const result = deriveAnalysis(runId, selected, [pages[0]!, pages[1]!, scheme, pages[3]!]);
    expect(result.pairing).toMatchObject({ status: "suspicious", reasons: ["section_mismatch"] });
    expect(scheme.sectionHeading).toBe("Other\n SECTION   B ");
    expect(scheme.sectionTag).toBe("bahagian a");
    const same = { ...pages[2]!, sectionHeading: "  Bahagian   A ", sectionTag: "stale-fixture" };
    expect(deriveAnalysis(runId, selected, [pages[0]!,pages[1]!,same,pages[3]!]).pairing.status).toBe("paired");
    expect(same.sectionTag).toBe("stale-fixture");
  });
});

describe("minimal scheme wire", () => {
  const row = { unitId: "2(d)", isContinuation: false, schemeMaxMarks: 2, box: [0.1,0.2,0.8,0.3], requiresVisualGrading: false, schemeText: "M1: **3** [1]\nM2: <u>10 g</u> [1]\n[UNREADABLE]" };
  const page = { pageKind: "scheme", sectionHeading: null, openUnitAtPageEnd: null, units: [row], parentTotals: [{ unitId: "2", marks: 4 }], confidence: 0.9 };
  const parse = (p: unknown) => parseVisionPage(JSON.stringify(p), "scheme");

  it("preserves verbatim text and independent parent totals", () => {
    expect(parse(page)).toMatchObject({ ok: true, value: { units: [row], parentTotals: page.parentTotals } });
  });
  it("requires explicit classification and a valid crop", () => {
    for (const invalid of [{...row, requiresVisualGrading: undefined}, {...row, requiresVisualGrading: 'false'}, {...row, box: undefined}, {...row, box: [0,0,0,1]}, {...row, box:[0.8,0,0.4,1]}])
      expect(parse({...page, units:[invalid]}).ok).toBe(false);
  });
  it("rejects legacy fields, fractional marks and orphan continuation", () => {
    for (const unit of [{ ...row, criteria: [] }, { ...row, schemeMaxMarks: 1.5 }, { ...row, isContinuation: true }]) {
      expect(parse({ ...page, units: [unit] }).ok).toBe(false);
    }
    expect(parse({ ...page, figures: [] }).ok).toBe(false);
    expect(parse({ ...page, pageKind: "cover_or_blank" }).ok).toBe(false);
  });
});
