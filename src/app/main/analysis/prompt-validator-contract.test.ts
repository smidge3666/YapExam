import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { visionPage } from "../test-support/vision-page.js";
import { parseVisionPage, zeroAnchors } from "./page-validation.js";
import { deriveAnalysis } from "./pairing.js";
import { initialPage } from "./page-task.js";
import { rubricIssue } from "./rubric-capacity.js";
import { emptyUnit } from "@shared/gradable-unit.js";
import type { MarkGroup, PageUnit } from "@shared/analysis.js";

const prompt = readFileSync(new URL("../../../../resources/agents/vision.md", import.meta.url), "utf8");
const figureTag = '<figure id="fig_1"/>';

function sharedPage() {
  const page = visionPage("question", {
    unitId: "3(a)", questionText: `3(a) Inspect the diagram. ${figureTag}`, figureRefs: ["fig_1"],
  });
  page.figures.push({ id: "fig_1", caption: null, box: [0.1, 0.1, 0.3, 0.2], sharedAcrossUnits: true });
  page.units.push(
    ...visionPage("question", { unitId: "(b)", questionText: "(b) Give a reason." }).units,
    ...visionPage("question", { unitId: "(c)", questionText: "(c) Refer to the same diagram.", figureRefs: ["fig_1"] }).units,
  );
  page.openUnitAtPageEnd = "(c)";
  return page;
}

const validate = (page: ReturnType<typeof sharedPage>) => parseVisionPage(JSON.stringify(page), "question");
const placeholderError = { ok: false, code: "malformed_output", checkName: "question figure placeholders" };

describe("benchmark extraction contracts", () => {
  it("distinguishes a new sibling after a closed unit from a Roman continuation or duplicate printed label", () => {
    const prior = visionPage("question", { unitId: "11(b)" });
    prior.openUnitAtPageEnd = null;
    const read = (unitId: string, isContinuation = false, adjacent = true) => parseVisionPage(
      JSON.stringify(visionPage("question", { unitId, isContinuation })), "question", { before: { page: prior, adjacent } });
    expect(read("(c)")).toMatchObject({ ok: true, value: { units: [{ unitId: "11(c)" }] } });
    expect(read("(b)")).toMatchObject({ ok: false, checkName: "repeated or reversed question unit" });
    expect(read("(c)", false, false)).toMatchObject({ ok: false, checkName: "question sibling without parent" });
    expect(read("11(b)", true)).toMatchObject({ ok: false, checkName: "question continuation identity" });
    prior.openUnitAtPageEnd = "11(b)";
    expect(read("11(b)", true).ok).toBe(true);
    expect(read("11(b)", true, false).ok).toBe(false);
    expect(read("(ii)", true)).toMatchObject({ ok: false, checkName: "unit.unitId" });
    expect(read("11(b)(ii)", true).ok).toBe(false);
  });

  it.each([
    ["Kelantan s:05", "4(b)", 3, [1,1,1,1,1,null], "Max 3m"],
    ["Kelantan s:10", "11(b)", 2, [1,1,1,null], "Max 2"],
    ["Selangor s:03", "3(b)", 3, [null,null,null], null],
    ["Selangor s:11", "9(b)", null, [null,null], null], // P5/P6, no new mark cell
    ["Selangor s:14", "11(d)", 5, [null,null,null,null,null], null],
    ["Selangor s:15", "11(e)", 8, Array(12).fill(null), "atau"],
    ["N9 s:04", "3(c)", 2, [1,null,1,1], "F + 1P"],
    ["N9 s:09", "7(d)", 2, [1,1,1,null], "Mana-mana 2P / Any 2P"],
  ] as const)("retains %s merged/capped rows without guessing a split", (_page, unitId, marks, members, instruction) => {
    const group: MarkGroup = { id: "cell", kind: "unresolved", marks, scope: null, instruction,
      rows: members.map((n,i) => ({ id: "P"+(i+1), text: "Printed row "+i, marks: n })) };
    const p = visionPage("scheme", { unitId, criteria: [], schemeMaxMarks: null, markGroups: [group] });
    const parsed = parseVisionPage(JSON.stringify(p), "scheme");
    expect(parsed).toMatchObject({ ok: true, value: p });
    expect(rubricIssue({ ...emptyUnit(unitId), markGroups: [group], scoringRule: "sum_all", questionText: "Task" })).toBe("group_unresolved");
    expect(prompt).toContain("Use unresolved when membership");
  });

  it("flags Selangor 6(c) even on a finalized partial run when s:08 supplies words but not the third award", () => {
    const make = (slot: "question" | "scheme", n: number, fields: Partial<PageUnit>) => {
      const pageKey = (slot === "question" ? "q" : "s") + ":" + String(n).padStart(2,"0");
      return { ...initialPage({ runId: "r", slot, pageNumber: n, pageKey }, 1),
        ...visionPage(slot, { unitId: "6(c)", ...fields }), status: "committed" as const };
    };
    const q = make("question", 11, { questionMarks: 3 });
    const start = make("scheme", 7, { schemeMaxMarks: 3, criteria: [
      { id: "P1", text: "Reactivity", marks: 1 }, { id: "P2", text: "Radius", marks: 1 }] });
    const tail = make("scheme", 8, { isContinuation: true, schemeMaxMarks: null, criteria: [],
      continuedCriterionText: "Attraction is <u>stronger</u>." });
    const selected = { question: [q.pageKey], scheme: ["s:03", start.pageKey, tail.pageKey] };
    const result = deriveAnalysis("r", selected, [q,start,tail]);
    expect(result.pairing).toMatchObject({ status: "unknown", coverage: "partial" });
    expect(result.units[0]).toMatchObject({ driftFlags: ["rubric_undercoverage"], schemeMaxMarks: 3,
      questionMarks: 3, criteria: [{ id: "P1", marks: 1 }, { id: "P2", marks: 1 }] });
  });

  it("disambiguates restarted page-local numeric row IDs only across connected distinct Roman scopes", () => {
    const page = (n: number, scope: string) => ({ ...initialPage({ runId: "r", slot: "scheme", pageKey: `s:0${n}`, pageNumber: n }, 1),
      ...visionPage("scheme", { unitId: "8(a)", isContinuation: n > 1, criteria: [{ id: "1", marks: 1, text: `row ${n}`, scope }] }), status: "committed" as const });
    const a = page(1, "(i)"), b = page(2, "(ii)");
    const ids = () => deriveAnalysis("r", { question: [], scheme: [a.pageKey,b.pageKey] }, [a,b]).units[0]!.criteria.map(r => r.id);
    expect(ids()).toEqual(["(i):1", "(ii):1"]);
    expect(a.units[0]!.criteria[0]!.id).toBe("1");
    b.units[0]!.criteria[0]!.scope = "(i)";
    expect(ids()).toEqual(["1", "1"]);
    b.units[0]!.criteria[0]!.scope = "(ii)"; a.openUnitAtPageEnd = null;
    expect(ids()).toEqual(["1", "1"]);
  });
  it("requires the supplied translation to be the exact complete suffix of the scored row", () => {
    const row = { id: "a", marks: 1, text: "panas\n<b>hot</b>", translation: "<b>hot</b>" };
    const parse = () => parseVisionPage(JSON.stringify(visionPage("scheme", { criteria: [row] })), "scheme");
    expect(parse()).toMatchObject({ ok: true, value: { units: [{ criteria: [row] }] } });
    row.translation = "hot";
    expect(parse()).toMatchObject({ ok: false, checkName: "criterion.translation" });
  });
  it("compares awardable capacity, not the raw sum of candidates or a copied cap", () => {
    const points = Array.from({length: 5}, (_,i) => ({id: "P"+i, text: "Aspect and reason "+i, marks: 1}));
    const u = { ...emptyUnit("9(b)"), criteria: points, scoringRule: "sum_all" as const, questionMarks: 10 };
    expect(rubricIssue(u)).toBe("rubric_undercoverage");
    expect(u.schemeMaxMarks).toBeNull();
    expect(rubricIssue({ ...u, criteria: points.map(p => ({ ...p, marks: 2 })) })).toBeNull();
    expect(rubricIssue({ ...u, scoringRule: "any_k_of_n", selectionInstruction: "Any 3", questionMarks: 4 })).toBe("rubric_undercoverage");
    expect(rubricIssue({ ...u, scoringRule: "any_k_of_n", selectionInstruction: "Any 3", questionMarks: 3 })).toBeNull();
  });

  it("keeps Selangor s:07's six translated anchors as one award, not six rows", () => {
    const prev = visionPage("scheme", { unitId: "5(c)", criteria: [{ id: "rubber", text: "Rubber comparison", marks: 2, scope: "(iii)" }] });
    const tail = visionPage("scheme", { unitId: "5(c)", isContinuation: true, criteria: [], schemeMaxMarks: null,
      continuedCriterionText: Array.from({ length: 6 }, (_,i) => i < 3 ? "<b>Synthetic rubber</b>" : "<b>Natural rubber</b>").join("\n") });
    const result = parseVisionPage(JSON.stringify(tail), "scheme", { before: { page: prev, adjacent: true } });
    expect(result).toMatchObject({ ok: true, value: { units: [{ criteria: [], schemeMaxMarks: null }] } });
    if (result.ok) expect(result.value.units[0]!.continuedCriterionText?.match(/<b>/g)).toHaveLength(6);
  });

  it("rejects each wrong-slot field by name without rejecting a total in the transcription", () => {
    const q = visionPage("question", { unitId: "1(c)", questionText: "1(c) Explain. Total: 6" });
    expect(parseVisionPage(JSON.stringify(q), "question").ok).toBe(true);
    for (const [field, value] of Object.entries({ questionText: null, schemeMaxMarks: 6, trailingParentTotal: 6,
      scoringRule: "sum_all", criteria: [{ id: "x", text: "answer", marks: 2 }], selectionInstruction: "Any 2" })) {
      const page = structuredClone(q);
      Object.assign(page.units[0]!, { [field]: value });
      expect(parseVisionPage(JSON.stringify(page), "question")).toMatchObject({ ok: false, checkName: `question slot: ${field}` });
    }
    expect(prompt).toContain('`trailingParentTotal: null`, `scoringRule: "unknown"`, `selectionInstruction: null`');
  });

  it("keeps both credits per pair, distinguishes joint awards and never fabricates a parent cap", () => {
    const aspects = Array.from({ length: 5 }, (_, i) => `Aspect ${i + 1}`);
    const split = aspects.flatMap(a => [a, `Reason for ${a}`].map(text => ({ id: text, text, marks: 1 })));
    const joint = aspects.map(text => ({ id: text, text: `${text} with justification`, marks: 2 }));
    for (const criteria of [split, joint]) {
      const p = visionPage("scheme", { unitId: "9(b)", schemeMaxMarks: null, criteria });
      const read = parseVisionPage(JSON.stringify(p), "scheme");
      expect(read).toMatchObject({ ok: true, value: p });
      if (read.ok) expect(read.value.units[0]!.criteria.reduce((n, c) => n + c.marks, 0)).toBe(10);
      Object.assign(p.units[0]!.criteria[0]!, { marks: null });
      expect(parseVisionPage(JSON.stringify(p), "scheme")).toMatchObject({ ok: true, value: { units: [
        { markGroups: [{ kind: "unresolved", marks: null }] },
      ] } });
      Object.assign(p.units[0]!.criteria[0]!, { marks: "unreadable" });
      expect(parseVisionPage(JSON.stringify(p), "scheme")).toEqual({ ok: false, code: "null_mark_value", checkName: "criterion.marks" });
    }
    expect(prompt).toContain("five pairs = ten 1-mark points");
  });

  it("preserves a translated split row before the next family without a second award or child cap", () => {
    const part = (n: number, overrides: Partial<PageUnit>) => ({
      ...initialPage({ slot: "scheme", runId: "run", pageKey: `s:0${n}`, pageNumber: n }, 1),
      ...visionPage("scheme", overrides), status: "committed" as const,
    });
    const prior = part(7, { unitId: "6(c)", schemeMaxMarks: 3, criteria: [{ id: "P3", text: "lebih kuat", marks: 1 }] });
    const tail = "Attraction in <b>T</b> is <u>stronger</u>.";
    const next = part(8, { unitId: "6(c)", isContinuation: true, continuedCriterionText: tail,
      trailingParentTotal: 9, schemeMaxMarks: null, criteria: [] });
    next.units.push(...visionPage("scheme", { unitId: "7(a)", criteria: [{ id: "P1", text: "Mercury", marks: 1 }] }).units);
    next.openUnitAtPageEnd = null;
    const parse = (adjacent: boolean) => parseVisionPage(JSON.stringify(next), "scheme", { before: { page: prior, adjacent } });
    const read = parse(true);
    expect(read.ok).toBe(true);
    if (!read.ok) throw new Error(read.checkName);
    expect(zeroAnchors(read.value)).toBe(false);
    const result = deriveAnalysis("run", { question: [], scheme: [prior.pageKey, next.pageKey] }, [prior, { ...next, ...read.value }]);
    expect(result.units[0]).toMatchObject({ unitId: "6(c)", criteria: [{ id: "P3", marks: 1, text: `lebih kuat\n${tail}` }], schemeMaxMarks: 3 });
    expect(result.parentTotalMarks).toEqual({ "6": 9 });
    expect(prior.units[0]!.criteria[0]!.text).toBe("lebih kuat");
    expect(parse(false).ok).toBe(false);
    expect(parseVisionPage(JSON.stringify(next), "scheme").ok).toBe(false);
    prior.units[0]!.criteria[0]!.id = "P2";
    next.units[0]!.continuedCriterionId = "P3";
    const mismatch = deriveAnalysis("run", { question: [], scheme: [prior.pageKey, next.pageKey] }, [prior,next]);
    expect(mismatch.units[0]).toMatchObject({ driftFlags: ["group_unresolved"], criteria: [{ id: "P2", text: "lebih kuat" }],
      markGroups: [{ rows: [{ id: "P3", text: tail, marks: null }] }] });
    prior.openUnitAtPageEnd = null;
    expect(parse(true).ok).toBe(false);
    prior.openUnitAtPageEnd = "6(c)";
    next.units[0]!.isContinuation = false;
    expect(parse(true).ok).toBe(false);
    next.units[0]!.isContinuation = true;
    prior.units[0]!.criteria = [];
    expect(parse(true).ok).toBe(false);
    expect(prompt).toContain("Do not skip a leading continuation");
    expect(prompt).toContain("<u>stronger</u>");
  });
});

describe("Vision prompt / figure validation contract", () => {
  it("documents shared links, non-shared placement, and page-local IDs", () => {
    expect(prompt).toContain("sharedAcrossUnits: true");
    expect(prompt).toContain("A shared figure reference does not require a duplicate inline placeholder");
    expect(prompt).toContain("non-shared figure references must have an inline placeholder");
    expect(prompt).toContain("Every inline placeholder must use an existing page figure ID also listed in that unit's `figureRefs`");
  });

  it("accepts a shared figure placed in 3(a) and linked without a duplicate tag in 3(c)", () => {
    const page = sharedPage();
    const result = validate(page);
    expect(result).toMatchObject({ ok: true, value: { openUnitAtPageEnd: "3(c)", units: [
      { unitId: "3(a)", questionText: page.units[0]!.questionText, figureRefs: ["fig_1"] },
      { unitId: "3(b)", figureRefs: [] },
      { unitId: "3(c)", questionText: page.units[2]!.questionText, figureRefs: ["fig_1"] },
    ], figures: page.figures } });
  });

  it("also accepts a shared reference with an explicit inline placement", () => {
    const page = sharedPage();
    page.units[2]!.questionText += ` ${figureTag}`;
    expect(validate(page).ok).toBe(true);
  });

  it("still requires inline placement for a non-shared figure", () => {
    const page = sharedPage();
    page.figures[0]!.sharedAcrossUnits = false;
    expect(validate(page)).toEqual(placeholderError);
    page.units[2]!.questionText += ` ${figureTag}`;
    expect(validate(page).ok).toBe(true);
  });

  it("rejects a dangling figureRefs ID even on a shared-diagram page", () => {
    const page = sharedPage();
    page.units[2]!.figureRefs = ["missing"];
    expect(validate(page)).toEqual({ ok: false, code: "malformed_output", checkName: "dangling figure reference" });
  });

  it("rejects an unknown inline ID, even when there is a valid shared link", () => {
    const page = sharedPage();
    page.units[2]!.questionText += ' <figure id="missing"/>';
    expect(validate(page)).toEqual(placeholderError);
  });

  it("rejects an inline ID that exists on the page but is absent from the unit's refs", () => {
    const page = sharedPage();
    page.units[1]!.questionText += ` ${figureTag}`;
    expect(validate(page)).toEqual(placeholderError);
  });

  it("rejects malformed inline syntax even for a valid shared figure", () => {
    const page = sharedPage();
    page.units[2]!.questionText += ' <figure id="fig_1">';
    expect(validate(page)).toEqual(placeholderError);
  });

  it("retains duplicate-ID and duplicate-reference checks", () => {
    const duplicateFigure = sharedPage();
    duplicateFigure.figures.push({ ...duplicateFigure.figures[0]! });
    expect(validate(duplicateFigure)).toEqual({ ok: false, code: "malformed_output", checkName: "duplicate figure ID" });
    const duplicateRef = sharedPage();
    duplicateRef.units[2]!.figureRefs.push("fig_1");
    expect(validate(duplicateRef)).toEqual({ ok: false, code: "malformed_output", checkName: "duplicate figure reference" });
  });
});
