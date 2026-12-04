import { describe, expect, it } from "vitest";
import type { PageAnalysis, PageUnit, PaperSlot, QuestionScope } from "@shared/analysis.js";
import { visionPage } from "../test-support/vision-page.js";
import { initialPage } from "./page-task.js";
import { deriveAnalysis } from "./pairing.js";
import { resolveMarks } from "./marks.js";

const runId = "scoped-marks";
const unitId = "5(b)";
const child = (label: string, maxMarks: number | null) => ({ label, maxMarks });
const scope = (overrides: Partial<QuestionScope> = {}): QuestionScope => ({
  parentMaxMarks: null, children: [child("(i)", 1), child("(ii)", 3)],
  requirement: "required", instruction: "Answer all the questions.", ...overrides,
});
function page(slot: PaperSlot, n: number, unit: Partial<PageUnit>, open: string | null = null): PageAnalysis {
  const pageKey = `${slot === "question" ? "q" : "s"}:${String(n).padStart(2, "0")}`;
  return { ...initialPage({ slot, pageNumber: n, pageKey, runId }, 1),
    ...visionPage(slot, { unitId, ...unit }), status: "committed", sectionTag: "A", openUnitAtPageEnd: open };
}
const naming = { id: "F1", text: "Ecdysis", marks: 1, scope: "(i)" };
const points = [1, 2, 3, 4].map(n => ({ id: `P${n}`, text: `Explanation ${n}`, marks: 1, scope: "(ii)" }));
const q = (s = scope(), n = 10) => page("question", n, { questionMarks: 4, questionScope: s });
const scheme = (criteria = [naming, ...points], cap: number | null = null) => page("scheme", 9, { schemeMaxMarks: cap, criteria });
function joined(pages: PageAnalysis[]) {
  const selected = { question: pages.filter(p => p.slot === "question").map(p => p.pageKey), scheme: pages.filter(p => p.slot === "scheme").map(p => p.pageKey) };
  return resolveMarks(deriveAnalysis(runId, selected, pages).units.find(u => u.unitId === unitId)!);
}

describe("scoped printed maximum", () => {
  it("joins the verified 1+3 shape, retaining the later selection rule and eligible continuation row", () => {
    const s1 = page("scheme", 9, { schemeMaxMarks: null, criteria: [naming, ...points.slice(0, 3)] }, unitId);
    const s2 = page("scheme", 10, { isContinuation: true, schemeMaxMarks: null,
      criteria: [{ ...points[3]!, scope: null }], scoringRule: "any_k_of_n", selectionInstruction: "Mana-mana 3P\nAny 3P", trailingParentTotal: 12 });
    const result = joined([q(), s1, s2]);
    expect(result.marks).toEqual({ maximum: 4, source: "children", children: scope().children, shared: false, review: null });
    expect(result.scoringRule).toBe("any_k_of_n");
    expect(result.selectionInstruction).toBe("Mana-mana 3P\nAny 3P");
    expect(result.criteria.at(-1)?.scope).toBe("(ii)");
    expect(s2.units[0]?.criteria[0]?.scope).toBeNull();
    expect(result.fragments).toHaveLength(1);
    expect(result.schemeMaxMarks).toBeNull();
  });
  it("joins equivalent bilingual family rules on separate committed pages but refuses conflicting rules", () => {
    const s1 = page("scheme", 9, { schemeMaxMarks: null, criteria: [naming, ...points.slice(0, 3)], scoringRule: "any_k_of_n", selectionInstruction: "Mana-mana 3P" }, unitId);
    const s2 = page("scheme", 10, { isContinuation: true, schemeMaxMarks: null,
      criteria: [{ ...points[3]!, scope: null }], scoringRule: "any_k_of_n", selectionInstruction: "Any 3P" });
    expect(joined([q(), s1, s2])).toMatchObject({ scoringRule: "any_k_of_n", selectionInstruction: "Mana-mana 3P\nAny 3P" });
    expect(joined([q(), s1, { ...s2, units: [{ ...s2.units[0]!, selectionInstruction: "Any 2P" }] }]).scoringRule).toBe("unknown");
  });
  it("prioritizes an active scheme cap, then explicit question cap, without adding the breakdown", () => {
    const question = q(scope({ parentMaxMarks: 5 }));
    expect(joined([question, scheme(undefined, 6)]).marks).toMatchObject({ maximum: 6, source: "scheme", children: scope().children });
    expect(joined([question, scheme()]).marks).toMatchObject({ maximum: 5, source: "question" });
    expect(joined([q(scope({ parentMaxMarks: 3, children: [child("(i)", null), child("(ii)", null)] })), scheme()]).marks)
      .toMatchObject({ maximum: 3, source: "question", shared: true });
  });
  it("counts repeat labels once and preserves explicit zero", () => {
    const first = page("question", 10, { questionScope: scope({ children: [child("(i)", 0)] }) }, unitId);
    const next = page("question", 11, { isContinuation: true, questionScope: scope({ children: [child("(i)", 0), child("(ii)", 3)] }) });
    expect(joined([first, next, scheme()]).marks).toMatchObject({ maximum: 3, children: [child("(i)", 0), child("(ii)", 3)] });
  });
  it("does not infer missing, optional, open or legacy allocations", () => {
    expect(joined([q(scope({ children: [child("(i)", 1), child("(ii)", null)] })), scheme()]).marks).toMatchObject({ maximum: null, review: null });
    expect(joined([q(scope({ requirement: "optional" })), scheme()]).marks).toMatchObject({ maximum: null, review: "choice" });
    expect(joined([q(scope({ requirement: "optional", parentMaxMarks: 3 })), scheme()]).marks).toMatchObject({ maximum: 3, review: "choice" });
    const open = page("question", 10, { questionScope: scope() }, unitId);
    const legacy = page("question", 11, { isContinuation: true });
    expect(joined([open, scheme()]).marks?.maximum).toBeNull();
    expect(joined([open, legacy, scheme()]).marks?.maximum).toBeNull();
    expect(joined([page("question", 10, {}), page("scheme", 9, { schemeMaxMarks: null })]).marks).toBeUndefined();
    const omitted = page("question", 10, { questionText: "5(b)(i) Name the process.\n(ii) Explain it.",
      questionScope: scope({ children: [child("(i)", 1)] }) });
    expect(joined([omitted, scheme()]).marks?.maximum).toBeNull();
  });
  it("uses an applicable printed section instruction across contiguous evidence only", () => {
    const cover = { ...page("question", 9, {}), units: [], sectionInstruction: "Answer all the questions." };
    const question = q(scope({ instruction: null }));
    expect(joined([cover, question, scheme()]).marks?.maximum).toBe(4);
    expect(joined([question, scheme()]).marks?.maximum).toBeNull();
    expect(joined([{ ...cover, sectionHeading: "B" }, question, scheme()]).marks?.maximum).toBeNull();
  });
  it("blocks unresolved child membership and conflicting child evidence; preserves legacy grade rules", () => {
    expect(joined([q(), scheme([{ ...naming, scope: null as unknown as string }, ...points])]).marks?.review).toBe("scope");
    expect(joined([q(scope({ children: [...scope().children, child("(i)", 2)] })), scheme()]).marks).toMatchObject({ maximum: null, review: "scope" });
    const first = page("scheme", 9, { schemeMaxMarks: 3, criteria: [naming] }, unitId);
    const next = page("scheme", 10, { isContinuation: true, schemeMaxMarks: 4, criteria: points });
    expect(joined([q(), first, next]).marks).toMatchObject({ maximum: 4, source: "children" });
  });
});
