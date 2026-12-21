import { afterEach, describe, expect, it, vi } from "vitest";
import { bindInteractiveSwipe, resistSwipe, shouldCommitSwipe } from "./useInteractiveSwipe.js";

class Target extends EventTarget {
  contains(node: Target) { return this === node; }
}
function fixture(axis: "x" | "y" = "x", followDetachedTarget = false) {
  const window = new EventTarget(), target = new Target();
  vi.stubGlobal("Element", Target);
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", { hidden: false });
  const start = vi.fn(() => true), move = vi.fn(), end = vi.fn(), enabled = vi.fn(() => true);
  const dispose = bindInteractiveSwipe(window as unknown as Window, { axis, followDetachedTarget, enabled, allow: () => true, start, move, end });
  const touch = (x: number, y: number, identifier = 1) => ({ clientX: x, clientY: y, identifier, target });
  const dispatch = (type: string, time: number, touches: ReturnType<typeof touch>[], changedTouches = touches, cancelable = true) => {
    const event = Object.assign(new Event(type, { cancelable }), { touches, changedTouches });
    Object.defineProperty(event, "timeStamp", { value: time });
    window.dispatchEvent(event);
    return event;
  };
  return { window, start, move, end, enabled, dispose, touch, dispatch };
}
afterEach(() => vi.unstubAllGlobals());

describe("shared interactive mobile swipe", () => {
  it("tracks every signed movement including a partial reversal", () => {
    const f = fixture();
    f.dispatch("touchstart", 0, [f.touch(200, 100)]);
    expect(f.dispatch("touchmove", 10, [f.touch(195, 100)]).defaultPrevented).toBe(false);
    expect(f.dispatch("touchmove", 20, [f.touch(180, 100)]).defaultPrevented).toBe(true);
    f.dispatch("touchmove", 80, [f.touch(100, 100)]);
    f.dispatch("touchmove", 120, [f.touch(170, 100)]);
    expect(f.start).toHaveBeenCalledExactlyOnceWith(-1);
    expect(f.move.mock.calls).toEqual([[-20], [-100], [-30]]);
    f.dispatch("touchend", 240, [], [f.touch(170, 100)]);
    expect(f.end).toHaveBeenCalledExactlyOnceWith({ offset: -30, velocity: 0, cancelled: false });
    f.dispose();
  });
  it("completes a claimed swipe on non-cancelable touchend", () => {
    const f = fixture();
    f.dispatch("touchstart", 0, [f.touch(200, 100)]);
    expect(f.dispatch("touchmove", 20, [f.touch(100, 100)]).defaultPrevented).toBe(true);
    expect(f.dispatch("touchend", 200, [], [f.touch(90, 100)], false).defaultPrevented).toBe(false);
    expect(f.end).toHaveBeenCalledExactlyOnceWith({ offset: -110, velocity: 0, cancelled: false });
    f.dispose();
  });
  it("cancels once when the touched PDF box is removed during a swipe", () => {
    const f = fixture("y", true);
    const touch = f.touch(50, 100);
    f.dispatch("touchstart", 0, [touch]);
    f.dispatch("touchmove", 20, [f.touch(50, 150)]);
    touch.target.dispatchEvent(new Event("touchcancel"));
    f.dispatch("touchend", 80, [], [f.touch(50, 180)]);
    expect(f.end).toHaveBeenCalledExactlyOnceWith({ offset: 50, velocity: 0, cancelled: true });
    f.dispose();
  });
  it("measures a recent fling instead of the whole drag", () => {
    const f = fixture("y");
    f.dispatch("touchstart", 0, [f.touch(50, 50)]);
    f.dispatch("touchmove", 400, [f.touch(50, 60)]);
    f.dispatch("touchmove", 420, [f.touch(50, 100)]);
    f.dispatch("touchend", 430, [], [f.touch(50, 110)]);
    const result = f.end.mock.calls[0]![0];
    expect(result.velocity).toBeCloseTo(50 / 30);
    expect(shouldCommitSwipe(result.offset, result.velocity, 100)).toBe(true);
    expect(shouldCommitSwipe(60, 0, 100)).toBe(false);
    expect(shouldCommitSwipe(60, -2, 100)).toBe(false);
    expect(shouldCommitSwipe(6, 5, 100)).toBe(false);
    f.dispose();
  });
  it.each(["touchcancel", "blur", "yapexam:mobile-pause", "second-finger", "disabled", "pen"])("cancels an admitted drag on %s", reason => {
    const f = fixture();
    f.dispatch("touchstart", 0, [f.touch(150, 100)]);
    f.dispatch("touchmove", 20, [f.touch(80, 100)]);
    if (reason === "second-finger") f.dispatch("touchstart", 40, [f.touch(80, 100), f.touch(90, 100, 2)]);
    else if (reason === "disabled") { f.enabled.mockReturnValue(false); f.dispatch("touchmove", 40, [f.touch(60, 100)]); }
    else if (reason === "pen") f.window.dispatchEvent(Object.assign(new Event("pointerdown"), { pointerType: "pen", pointerId: 3 }));
    else f.window.dispatchEvent(new Event(reason));
    f.dispatch("touchend", 70, [], [f.touch(60, 100)]);
    expect(f.end).toHaveBeenCalledExactlyOnceWith({ offset: -70, velocity: 0, cancelled: true });
    f.dispose();
  });
  it("bounds overscroll and keeps direct movement before the limit", () => {
    expect(resistSwipe(40, 100)).toBe(40);
    expect(resistSwipe(-40, 100)).toBe(-40);
    expect(resistSwipe(200, 100)).toBeGreaterThan(100);
    expect(resistSwipe(2000, 100)).toBeLessThan(125);
    expect(resistSwipe(-200, 100)).toBe(-resistSwipe(200, 100));
  });
});
