import { expect, it } from "vitest";
import type { GradeRow } from "@shared/analysis.js";
import { choiceAnswerRevision, emptyUnit } from "@shared/gradable-unit.js";
import { savedChoiceGrade } from "./AnswerPanel.js";
import { ChoiceGesture, choiceGesturePreview, choiceOrbOffset } from "./choice-gesture.js";

it.each([
  [-55, 300, "next"], [60, 300, "previous"],
  [-26, 40, "next"], [26, 40, "previous"],
  [-26, 300, undefined], [-15, 20, undefined],
] as const)("checks vertical travel %i at release after %i ms", (dy, time, direction) => {
  const g = new ChoiceGesture(1, 100, 100, 1000);
  expect(g.move(1, 100, 100 + dy, 1020)).toBeUndefined();
  expect(g.moved).toBe(true);
  expect(g.end(1, 100, 100 + dy, 1000 + time)).toBe(direction);
});

it.each([
  [-36, "next"], [36, "previous"],
] as const)("commits a %i px flick first seen on release", (dy, direction) => {
  const g = new ChoiceGesture(1, 100, 100);
  expect(g.end(1, 100, 100 + dy, 30)).toBe(direction);
  expect(g.moved).toBe(true);
});

it("recognises a flick after only tap-sized movement before release", () => {
  const g = new ChoiceGesture(1, 0, 0);
  g.move(1, 0, -10, 15);
  expect(g.moved).toBe(false);
  expect(g.end(1, 0, -36, 30)).toBe("next");
  expect(g.moved).toBe(true);
});

it("ignores large release coordinates on cancellation", () => {
  const g = new ChoiceGesture(1, 0, 0);
  expect(g.end(1, 0, -80, 30, true)).toBeUndefined();
  expect(g.moved).toBe(false);
});

it("ignores other pointers, cancellation, return to centre and off-axis releases", () => {
  const g = new ChoiceGesture(1, 100, 100);
  expect(g.move(2, 150, 50)).toBeUndefined();
  expect(g.moved).toBe(false);
  expect(g.move(1, 100, 40, 20)).toBeUndefined();
  expect(g.end(2, 100, 40, 40)).toBeUndefined();
  expect(g.end(1, 100, 40, 40, true)).toBeUndefined();
  expect(g.end(1, 130, 40, 40)).toBeUndefined();
  expect(g.end(1, 100, 98, 40)).toBeUndefined();
});

it("keeps taps within 12px eligible to pin", () => {
  const g = new ChoiceGesture(1, 0, 0);
  g.move(1, 0, 12, 10);
  expect(g.moved).toBe(false);
  expect(g.end(1, 0, 12, 20)).toBeUndefined();
});

it("damps both axes symmetrically and limits large drags", () => {
  expect(choiceOrbOffset(0, 0)).toEqual({ x: 0, y: 0 });
  expect(choiceOrbOffset(50, -50)).toEqual({ x: 20, y: -25 });
  const { x, y } = choiceOrbOffset(10000, 10000);
  expect(choiceOrbOffset(-10000, -10000)).toEqual({ x: -x, y: -y });
  expect(x).toBeGreaterThan(28);
  expect(x).toBeLessThan(35);
  expect(y).toBeGreaterThan(38);
  expect(y).toBeLessThan(47.5);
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
  expect(g.move(1, 0, 55)).toBeUndefined();
  expect(g.end(1, 0, 55)).toBeUndefined();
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

it.each([[-1,-1,"A"], [1,-1,"B"], [-1,1,"C"], [1,1,"D"]] as const)(
  "previews quadrant %s,%s before committing %s", (x, y, choice) => {
    const preview = (d: number) => choiceGesturePreview(x * d, y * d);
    expect(preview(11)).toMatchObject({ approaching: null, approachProgress: 0 });
    expect(preview(12).approaching).toBe(choice);
    expect(preview(12).approachProgress).toBeLessThan(preview(24).approachProgress);
    expect(preview(24).approachProgress).toBeLessThan(1);
    expect(preview(40).approachProgress).toBe(1);
  });

it("previews vertical swipes only until the first letter of a hold", () => {
  const gesture = new ChoiceGesture(1, 0, 0);
  expect(gesture.hasChosen).toBe(false);
  expect(choiceGesturePreview(0, -12).upProgress).toBe(0);
  expect(choiceGesturePreview(18, -30).upProgress).toBe(.5);
  expect(choiceGesturePreview(19, -30).upProgress).toBe(0);
  expect(choiceGesturePreview(0, 30).downProgress).toBe(.5);
  expect(choiceGesturePreview(0, 60).downProgress).toBe(1);
  expect(choiceGesturePreview(0, -48).upProgress).toBe(1);
  expect(gesture.move(1, 22, 22)).toBeUndefined();
  expect(gesture.hasChosen).toBe(false);
  expect(gesture.move(1, 30, 30)).toBe("D");
  gesture.move(1, 0, 0);
  expect(gesture.hasChosen).toBe(true);
  expect(choiceGesturePreview(0, -60, gesture.hasChosen).upProgress).toBe(0);
  expect(choiceGesturePreview(0, 60, gesture.hasChosen).downProgress).toBe(0);
});
