import { expect, it } from "vitest";
import type { GradeRow } from "@shared/analysis.js";
import { choiceAnswerRevision, emptyUnit } from "@shared/gradable-unit.js";
import { savedChoiceGrade } from "./AnswerPanel.js";
import { ChoiceGesture } from "./choice-gesture.js";

it("requires a neutral return before and after navigation in one hold", () => {
  const g = new ChoiceGesture(1, 100, 100);
  expect(g.move(2, 150, 50)).toBeUndefined();
  expect(g.moved).toBe(false);
  expect(g.move(1, 150, 50)).toBe("B");
  expect(g.move(1, 100, 165)).toBeUndefined();
  for (const [dx, dy, action] of [[0,-55,"next"],[-42,42,"C"],[0,60,"previous"],[-40,-40,"A"],[45,45,"D"]] as const) {
    expect(g.move(1, 103, 105)).toBeUndefined();
    expect(g.move(1, 100+dx, 100+dy)).toBe(action);
    expect(g.move(1, 100+dx, 100+dy)).toBeUndefined();
  }
});
it("slides directly between letters without navigating across the arrows or repeating a choice", () => {
  const g = new ChoiceGesture(1, 0, 0);
  expect(g.move(1, -50, -50)).toBe("A");
  expect(g.move(1, 0, -50)).toBeUndefined();
  expect(g.move(1, -50, -50)).toBeUndefined();
  expect(g.move(1, 50, -50)).toBe("B");
  expect(g.move(1, 50, 0)).toBeUndefined();
  expect(g.move(1, 50, 50)).toBe("D");
  expect(g.move(1, 0, 50)).toBeUndefined();
  expect(g.move(1, -50, 50)).toBe("C");
  expect(g.move(1, -50, -50)).toBe("A");
  expect(g.move(1, 0, 0)).toBeUndefined();
  expect(g.move(1, 0, -55)).toBe("next");
  expect(g.move(1, 50, 50)).toBeUndefined();
});
it("does not reuse the old score after a fresh letter is saved without immediate grading", () => {
  const unit = emptyUnit("choice-item");
  unit.choice = { options: [{ id: "A", sources: ["q"] }, { id: "B", sources: ["q"] }], key: { id: "A", source: "s" } };
  const row: GradeRow = {
    unitId: unit.unitId, revision: 1, state: "committed", code: null, grade: {
      choiceResult: { selected: "A", correct: "A" }, finalMarks: 1, schemeMaxMarks: 1, awardedMarks: 1,
      items: [], confidence: null, gradingInputDigest: "fixture", committedAt: 1,
      route: { providerId: null, model: null, thinking: null },
    },
  };
  const g = new ChoiceGesture(1, 0, 0);
  expect(g.move(1, 50, -50)).toBe("B");
  const saved = { inputBasis: "choice" as const, choiceRevision: choiceAnswerRevision(unit), revision: 1, text: "A" };
  expect(savedChoiceGrade([row], unit, saved, false)).toBe(row.grade);
  expect(savedChoiceGrade([row], unit, saved, true)).toBeUndefined();
  expect(savedChoiceGrade([row], unit, { ...saved, revision: 2, text: "B" }, false)).toBeUndefined();
});
it("ignores jitter, ambiguous diagonals and horizontal swipes", () => {
  const g = new ChoiceGesture(1, 0, 0);
  expect(g.move(1, 5, -7)).toBeUndefined();
  expect(g.moved).toBe(false);
  expect(g.move(1, -130, 10)).toBeUndefined();
  expect(g.move(1, 30, 60)).toBeUndefined();
  expect(g.moved).toBe(true);
});
