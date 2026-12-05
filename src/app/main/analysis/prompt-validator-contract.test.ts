import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { visionPage } from "../test-support/vision-page.js";
import { parseVisionPage, zeroAnchors } from "./page-validation.js";
import { deriveAnalysis } from "./pairing.js";
import { initialPage } from "./page-task.js";
import type { PageUnit } from "@shared/analysis.js";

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
      for (const invalid of [null, "unreadable"]) {
        Object.assign(p.units[0]!.criteria[0]!, { marks: invalid });
        expect(parseVisionPage(JSON.stringify(p), "scheme")).toEqual({ ok: false, code: "null_mark_value", checkName: "criterion.marks" });
      }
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
