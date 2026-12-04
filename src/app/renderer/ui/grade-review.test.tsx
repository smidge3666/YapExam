import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { GradeRow } from "@shared/analysis.js";
import { E } from "@shared/errors.js";
import type { AppLanguage } from "../i18n.js";
import { GradeReview, resetDraftOverride } from "./AnswerPanel.js";
import { allocationLine } from "./mark-display.js";
import { editCriterion } from "./scheme-selection.js";

const row: GradeRow = {
  unitId: "1(a)", revision: 4, state: "committed", code: null,
  grade: {
    finalMarks: 2, awardedMarks: 2, schemeMaxMarks: 3,
    criteria: [
      { id: "c1", points: 1, evidence: "PRIVATE SUBMITTED WORDING", keywords: [
        { id: "k1", expected: "Light energy", span: "PRIVATE SUBMITTED WORDING" },
        { id: "k2", expected: "chlorophyll", span: null },
      ] },
      { id: "c2", points: 1, evidence: null, keywords: [
        { id: "k3", expected: "Carbon dioxide", span: "another answer span" },
      ] },
    ],
    sectionPolicy: { sectionTag: "PRIVATE POLICY", lengthLimit: { maxWords: 777 } },
    lengthDeduction: null, confidence: { source: "grader_estimate", value: 0.8123 },
    route: { providerId: null, model: null, thinking: null }, gradingInputDigest: "private-digest", committedAt: 1,
  },
};
const render = (language: AppLanguage, revision = 4, gradeRow: GradeRow | undefined = row) =>
  renderToStaticMarkup(createElement(GradeReview, { row: gradeRow, revision, language }));
const group = (html: string, id: string) => html.match(new RegExp('data-testid="grade-keywords-' + id + '"[^>]*>(.*?)</div>'))?.[1];

describe("saved grade review", () => {
  it.each([
    ["en", "Score", "Keywords hit", "Keywords missed", "Model answer", "No model answer provided."],
    ["ms", "Markah", "Kata kunci tepat", "Kata kunci terlepas", "Jawapan model", "Tiada jawapan model disediakan."],
  ] as const)("renders only the saved feedback in %s", (lang, score, hit, missed, model, fallback) => {
    const html = render(lang);
    expect(html).toContain(score + ":");
    expect(html).toContain('data-testid="grade-score">2/3</strong>');
    expect(group(html, "hit")).toContain(hit);
    expect(group(html, "hit")).toContain("<li>Light energy</li>");
    expect(group(html, "hit")).toContain("<li>Carbon dioxide</li>");
    expect(group(html, "hit")).not.toContain("chlorophyll");
    expect(group(html, "missed")).toContain(missed);
    expect(group(html, "missed")).toContain("<li>chlorophyll</li>");
    expect(group(html, "missed")).not.toContain("Light energy");
    expect(html).toContain(model);
    expect(html).toContain('data-testid="grade-model-answer">' + fallback);
    for (const excluded of ["PRIVATE SUBMITTED WORDING", "another answer span", "PRIVATE POLICY", "777", "0.8123", "grader_estimate", "private-digest"])
      expect(html).not.toContain(excluded);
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
  it("keeps saved feedback across unsent draft edits; changing the saved revision hides it", () => {
    const saved = { revision: 4, text: "PRIVATE SUBMITTED WORDING" };
    const draft = { address: null, text: "draft before", formatId: null, proceeded: false, policyChanged: false };
    const before = render("en", saved.revision);
    const afterDraft = resetDraftOverride(draft, { text: "draft after" });
    expect(afterDraft.text).not.toBe(draft.text);
    expect(render("en", saved.revision)).toBe(before);
    expect(render("en", saved.revision + 1)).toBe("");
  });
  it("hides missing, failed, pending or incomplete grades", () => {
    expect(renderToStaticMarkup(createElement(GradeReview, { row: undefined, revision: 4, language: "en" }))).toBe("");
    for (const state of ["failed", "uncertain", "admitted", "dispatched", "ungraded"] as const)
      expect(render("en", 4, { ...row, state })).toBe("");
    expect(render("en", 4, { ...row, grade: null })).toBe("");
  });
  it("labels an empty keyword group without inferring terms", () => {
    const html = render("ms", 4, { ...row, grade: { ...row.grade!, criteria: [] } });
    expect(group(html, "hit")).toContain("Tiada");
    expect(group(html, "missed")).toContain("Tiada");
    expect(html).not.toContain("<li>");
  });
});

describe("allocation and repair evidence", () => {
  const marks = { maximum: 4, source: "children" as const, children: [{ label: "(i)", maxMarks: 1 }, { label: "(ii)", maxMarks: 3 }], shared: false, review: null };
  it("localises the known allocation and never guesses missing child marks", () => {
    expect(allocationLine(marks, "en")).toBe("4 marks · (i) 1, (ii) 3");
    expect(allocationLine(marks, "ms")).toBe("4 markah · (i) 1, (ii) 3");
    expect(allocationLine({ ...marks, maximum: null, source: "unknown", children: [{ label: "(i)", maxMarks: 1 }, { label: "(ii)", maxMarks: null }] }, "en")).toBe("Maximum unknown · (i) 1, (ii) —");
    expect(allocationLine({ ...marks, maximum: 3, source: "question", shared: true, children: [{ label: "(i)", maxMarks: null }, { label: "(ii)", maxMarks: null }] }, "en")).toBe("3 marks shared");
    const disagreement = { ...marks, maximum: 5, source: "scheme" as const, questionMaximum: 4, schemeMaximum: 5 };
    expect(allocationLine(disagreement, "en")).toBe("5 marks · (i) 1, (ii) 3 · Question: 4 marks · Scheme: 5 marks");
    expect(allocationLine(disagreement, "ms")).toBe("5 markah · (i) 1, (ii) 3 · Soalan: 4 markah · Skema: 5 markah");
  });
  it("cannot carry the original part onto changed rows", () => {
    const original = { id: "P1", text: "point", marks: 1, scope: "(ii)" };
    expect(editCriterion(original, { text: "point" })).toEqual(original);
    expect(editCriterion(original, { text: "different point" }).scope).toBeUndefined();
    expect(editCriterion(original, { marks: 2 }).scope).toBeUndefined();
    expect(original.scope).toBe("(ii)");
  });
});
