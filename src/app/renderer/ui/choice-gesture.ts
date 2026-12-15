import type { Choice } from "@shared/gradable-unit.js";

export type ChoiceAction = Choice | "previous" | "next";

/** One action per excursion. Dead space between lanes absorbs diagonal drift. */
export class ChoiceGesture {
  private locked = false;
  moved = false;
  constructor(readonly id: number, readonly x: number, readonly y: number) {}

  move(id: number, x: number, y: number): ChoiceAction | undefined {
    if (id !== this.id) return;
    const dx = x - this.x, dy = y - this.y;
    const ax = Math.abs(dx), ay = Math.abs(dy), radius = Math.hypot(dx, dy);
    if (radius > 12) this.moved = true;
    if (radius < 22) this.locked = false;
    if (this.locked || radius < 39) return;
    if (ay >= 48 && ax <= 0.4 * ay) {
      this.locked = true;
      return dy < 0 ? "previous" : "next";
    }
    if (ax < 24 || ay < 24 || ax / ay < 0.62 || ax / ay > 1.62) return;
    this.locked = true;
    return dy < 0 ? dx < 0 ? "A" : "B" : dx < 0 ? "C" : "D";
  }
}
