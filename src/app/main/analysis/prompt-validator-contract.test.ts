import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { visionPage, visionReply } from "../test-support/vision-page.js";
import { parseVisionPage } from "./page-validation.js";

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

const validate = (page: ReturnType<typeof sharedPage>) => parseVisionPage(visionReply(page), "question");
const placeholderError = { ok: false, code: "malformed_output", checkName: "question figure placeholders" };

describe("benchmark extraction contracts", () => {
  it("requires an explicit visual flag on new question fragments", () => {
    const wire = JSON.parse(visionReply(visionPage('question')));
    delete wire.units[0].requiresVisualGrading;
    expect(parseVisionPage(JSON.stringify(wire), 'question')).toMatchObject({ok:false, checkName:'unit.requiresVisualGrading'});
    wire.units[0].requiresVisualGrading = 'false';
    expect(parseVisionPage(JSON.stringify(wire), 'question').ok).toBe(false);
    wire.units[0].requiresVisualGrading = true;
    expect(parseVisionPage(JSON.stringify(wire), 'question')).toMatchObject({ok:true,value:{units:[{requiresVisualGrading:true}]}});
  });
  it("normalizes an explicit false stimulus flag but rejects a true flag on an answerable or marked unit", () => {
    const page = visionPage("question", { unitId: "4(b)" });
    const wire = JSON.parse(visionReply(page));
    wire.units[0].stimulusOnly = false;
    const result = parseVisionPage(JSON.stringify(wire), "question");
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.units[0]).not.toHaveProperty("stimulusOnly");
    wire.units[0].stimulusOnly = true;
    expect(parseVisionPage(JSON.stringify(wire), "question")).toMatchObject({ ok: false, checkName: "unit.stimulusOnly" });
    const root = visionPage("question", { unitId: "4", questionMarks: null, stimulusOnly: true });
    expect(parseVisionPage(visionReply(root), "question")).toMatchObject({ ok: true, value: { units: [{ stimulusOnly: true }] } });
    root.units[0]!.questionMarks = 1;
    expect(parseVisionPage(visionReply(root), "question")).toMatchObject({ ok: false, checkName: "unit.stimulusOnly" });
  });

  it("refuses an orphan sibling across multiple failed pages but admits one explicitly bounded gap provisionally", () => {
    const prior = visionPage("question", { unitId: "4(a)" });
    prior.openUnitAtPageEnd = null;
    const reply = visionReply(visionPage("question", { unitId: "(b)" }));
    const before = { page: prior, adjacent: false };
    expect(parseVisionPage(reply, "question", { before })).toMatchObject({ ok: false, checkName: "question sibling without parent" });
    expect(parseVisionPage(reply, "question", { before, singleFailedGap: true })).toMatchObject({ ok: true, value: { units: [{ unitId: "4(b)", provisionalFamily: true }] } });
  });
  it("distinguishes a new sibling after a closed unit from a Roman continuation or duplicate printed label", () => {
    const prior = visionPage("question", { unitId: "11(b)" });
    prior.openUnitAtPageEnd = null;
    const read = (unitId: string, isContinuation = false, adjacent = true) => parseVisionPage(
      visionReply(visionPage("question", { unitId, isContinuation })), "question", { before: { page: prior, adjacent } });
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
    const schemeText = members.map((n,i) => `P${i+1} Printed row ${i}${n === null ? "" : ` [${n}]`}`).join("\n") + (instruction ? `\n${instruction}` : "");
    const p = visionPage("scheme", { unitId, schemeText, schemeMaxMarks: marks });
    expect(parseVisionPage(visionReply(p), "scheme")).toMatchObject({ ok: true, value: { units: [{ unitId, schemeText, schemeMaxMarks: marks }] } });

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


describe("v3 scheme continuation total contract", () => {
  it("requires an exact adjacent open scheme identity, never a closed parent or another unit", () => {
    const prior = visionPage("scheme", { unitId: "4(b)" });
    const page = visionPage("scheme", { unitId: "4(b)", isContinuation: true });
    const reply = visionReply(page);
    expect(parseVisionPage(reply, "scheme", { before: { page: prior, adjacent: true } }).ok).toBe(true);
    expect(parseVisionPage(reply, "scheme", { before: { page: prior, adjacent: false } })).toMatchObject({ ok: false, checkName: "scheme continuation identity" });
    prior.openUnitAtPageEnd = null;
    expect(parseVisionPage(reply, "scheme", { before: { page: prior, adjacent: true } })).toMatchObject({ ok: false, checkName: "scheme continuation identity" });
    prior.openUnitAtPageEnd = "4(a)";
    expect(parseVisionPage(reply, "scheme", { before: { page: prior, adjacent: true } })).toMatchObject({ ok: false, checkName: "scheme continuation identity" });
  });

  it("requires canonical non-null scheme IDs and a whole null reply for unresolved identity", () => {
    const wire = JSON.parse(visionReply(visionPage("scheme", { unitId: "4(b)" })));
    wire.openUnitAtPageEnd = null;
    for (const id of [null, "(b)", "4 (b)", "4(b)(i)", "P1"]) {
      wire.units[0].unitId = id;
      expect(parseVisionPage(JSON.stringify(wire), "scheme")).toMatchObject({ ok: false, checkName: "unit.unitId" });
    }
    expect(parseVisionPage("null", "scheme")).toMatchObject({ ok: false, code: "empty_model_result" });
  });

  it("documents objective-only exclusion and accepts an empty scheme envelope without fabricating rows", () => {
    expect(prompt).toContain("Exclude objective multiple-choice answer keys explicitly identified as belonging to a different paper");
    const blank = { pageKind: "cover_or_blank", sectionHeading: null, openUnitAtPageEnd: null, units: [], parentTotals: [], confidence: 0.95 };
    expect(parseVisionPage(JSON.stringify(blank), "scheme")).toMatchObject({ ok: true, value: { units: [], parentTotals: [] } });
    const structured = visionPage("scheme", { unitId: "4(b)", schemeText: "A [1]" });
    expect(parseVisionPage(visionReply(structured), "scheme")).toMatchObject({ ok: true, value: { units: [{ schemeText: "A [1]" }] } });
  });
  it("documents only the six unit fields and page-level root totals", () => {
    expect(prompt).not.toContain("trailingParentTotal");
    expect(prompt).toContain("Each scheme unit must contain exactly six fields: `unitId`, `isContinuation`, `schemeMaxMarks`, `schemeText`, `box`, and `requiresVisualGrading`");
    expect(prompt).toContain("Whole-family totals belong only in the page-level `parentTotals` array");
  });
  it.each([["6(b)", "6", 3, 9], ["10(b)", "10", 2, 20]] as const)("accepts continued %s with separate root total", (unitId, root, maximum, total) => {
    const prior = visionPage("scheme", { unitId });
    const page = visionPage("scheme", { unitId, isContinuation: true, schemeMaxMarks: maximum, schemeText: "Printed continuation [1]" });
    page.openUnitAtPageEnd = null;
    page.parentTotals = [{ unitId: root, marks: total }];
    const neighbours = { before: { page: prior, adjacent: true } };
    const reply = visionReply(page);
    expect(parseVisionPage(reply, "scheme", neighbours)).toMatchObject({ ok: true, value: { parentTotals: page.parentTotals, units: [{ unitId, schemeMaxMarks: maximum, isContinuation: true }] } });
    const wire = JSON.parse(reply);
    expect(Object.keys(wire.units[0]).sort()).toEqual(["box", "isContinuation", "requiresVisualGrading", "schemeMaxMarks", "schemeText", "unitId"]);
    wire.units[0].trailingParentTotal = total;
    expect(parseVisionPage(JSON.stringify(wire), "scheme", neighbours)).toMatchObject({ ok: false, checkName: "scheme unit fields" });
  });
});
