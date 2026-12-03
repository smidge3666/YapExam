import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { GradeRow } from "@shared/analysis.js";
import type { AppLanguage } from "../i18n.js";
import { GradeReview, resetDraftOverride } from "./AnswerPanel.js";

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
