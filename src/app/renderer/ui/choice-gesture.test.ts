import { expect, it } from "vitest";
import { ChoiceGesture } from "./choice-gesture.js";

it("requires a neutral return before and after navigation in one hold", () => {
  const g = new ChoiceGesture(1, 100, 100);
  expect(g.move(2, 150, 50)).toBeUndefined();
  expect(g.moved).toBe(false);
  expect(g.move(1, 150, 50)).toBe("B");
  expect(g.move(1, 100, 165)).toBeUndefined();
  for (const [dx, dy, action] of [[0,55,"next"],[-42,42,"C"],[0,-60,"previous"],[-40,-40,"A"],[45,45,"D"]] as const) {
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
  expect(g.move(1, 0, 55)).toBe("next");
  expect(g.move(1, 50, 50)).toBeUndefined();
});
it("ignores jitter, ambiguous diagonals and horizontal swipes", () => {
  const g = new ChoiceGesture(1, 0, 0);
  expect(g.move(1, 5, -7)).toBeUndefined();
  expect(g.moved).toBe(false);
  expect(g.move(1, -130, 10)).toBeUndefined();
  expect(g.move(1, 30, 60)).toBeUndefined();
  expect(g.moved).toBe(true);
});
