import type { Choice } from "@shared/gradable-unit.js";
import { resistSwipe, shouldCommitSwipe } from "./useInteractiveSwipe.js";

export const CHOICE_SWIPE_DISTANCE = 48;

const CHOICE_DISTANCE = 39;

function quadrant(dx: number, dy: number): Choice {
  return dy < 0 ? dx < 0 ? "A" : "B" : dx < 0 ? "C" : "D";
}

/** Preview cones are deliberately wider than the commit cones. */
export function choiceGesturePreview(dx: number, dy: number, hasChosen = false) {
  const ax = Math.abs(dx), ay = Math.abs(dy), radius = Math.hypot(dx, dy);
  const approaching = radius >= 16 && ax >= ay * .5 && ax <= ay * 2 ? quadrant(dx, dy) : null;
  const vertical = !hasChosen && ax <= .6 * ay && ay > 12
    ? Math.min(1, (ay - 12) / (CHOICE_SWIPE_DISTANCE - 12)) : 0;
  return {
    approaching,
    approachProgress: approaching ? Math.min(1, (radius - 16) / (CHOICE_DISTANCE - 16)) : 0,
    upProgress: dy < 0 ? vertical : 0,
    downProgress: dy > 0 ? vertical : 0,
  };
}

export function choiceOrbOffset(dx: number, dy: number) {
  return { x: resistSwipe(dx * 0.4, 28), y: resistSwipe(dy * 0.5, 38) };
}

/** Letters commit during a slide. Only a letter-free release can navigate. */
export class ChoiceGesture {
  private lastChoice?: Choice;
  private choseLetter = false;
  get hasChosen() { return this.choseLetter; }
  private samples: { dy: number; time: number }[];
  moved = false;
  constructor(readonly id: number, readonly x: number, readonly y: number, time = 0) {
    this.samples = [{ dy: 0, time }];
  }

  private record(dy: number, time: number) {
    this.samples.push({ dy, time });
    while (this.samples[0]!.time < time - 100) this.samples.shift();
    return this.samples[0]!;
  }

  move(id: number, x: number, y: number, time = 0): Choice | undefined {
    if (id !== this.id) return;
    const dx = x - this.x, dy = y - this.y;
    this.record(dy, time);
    const ax = Math.abs(dx), ay = Math.abs(dy), radius = Math.hypot(dx, dy);
    if (radius > 12) this.moved = true;
    if (radius < 22) this.lastChoice = undefined;
    if (radius < CHOICE_DISTANCE || ax < 24 || ay < 24 || ax / ay < 0.62 || ax / ay > 1.62) return;
    const choice = quadrant(dx, dy);
    if (choice === this.lastChoice) return;
    this.lastChoice = choice;
    this.choseLetter = true;
    return choice;
  }

  end(id: number, x: number, y: number, time = 0, cancelled = false): "previous" | "next" | undefined {
    if (cancelled || id !== this.id || this.choseLetter) return;
    const dx = x - this.x, dy = y - this.y;
    if (Math.hypot(dx, dy) > 12) this.moved = true;
    if (!this.moved) return;
    if (Math.abs(dy) < 16 || Math.abs(dx) > 0.45 * Math.abs(dy)) return;
    const first = this.record(dy, time);
    const elapsed = time - first.time;
    const velocityY = elapsed > 0 ? (dy - first.dy) / elapsed : 0;
    if (shouldCommitSwipe(dy, velocityY, CHOICE_SWIPE_DISTANCE)) return dy < 0 ? "next" : "previous";
  }
}
