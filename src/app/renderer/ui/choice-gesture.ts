import type { Choice } from "@shared/gradable-unit.js";

export type ChoiceAction = Choice | "previous" | "next";

/** Letters can change during a slide. Only a fresh move from centre can navigate. */
export class ChoiceGesture {
  private last?: ChoiceAction;
  moved = false;
  constructor(readonly id: number, readonly x: number, readonly y: number) {}

  move(id: number, x: number, y: number): ChoiceAction | undefined {
    if (id !== this.id) return;
    const dx = x - this.x, dy = y - this.y;
    const ax = Math.abs(dx), ay = Math.abs(dy), radius = Math.hypot(dx, dy);
    if (radius > 12) this.moved = true;
    if (radius < 22) this.last = undefined;
    if (radius < 39 || this.last === "previous" || this.last === "next") return;
    if (ay >= 48 && ax <= 0.4 * ay) {
      if (this.last) return;
      this.last = dy < 0 ? "previous" : "next";
      return this.last;
    }
    if (ax < 24 || ay < 24 || ax / ay < 0.62 || ax / ay > 1.62) return;
    const choice = dy < 0 ? dx < 0 ? "A" : "B" : dx < 0 ? "C" : "D";
    if (choice === this.last) return;
    this.last = choice;
    return choice;
  }
}
