import { TestDomEventTarget } from "./test-dom-event-target.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bindPdfPinch, pinchZoom } from "./pdf-pinch.js";
import { createWheelZoom } from "./pdf-wheel-zoom.js";

afterEach(() => vi.unstubAllGlobals());

describe("mobile PDF pinch", () => {
  it("clamps to the existing zoom range", () => {
    expect(pinchZoom(1, .1)).toBe(.75);
    expect(pinchZoom(1, 1.37)).toBe(1.37);
    expect(pinchZoom(1, 4)).toBe(2);
  });

  it("allows one-finger scroll, scales the preview only during the pinch and commits once on release", () => {
    class FakeNode {}
    const target = new FakeNode();
    const events = new TestDomEventTarget();
    vi.stubGlobal("Node", FakeNode);
    vi.stubGlobal("window", events);
    const scroll = { contains: (node: FakeNode) => node === target };
    const style = {
      transform: "", transformOrigin: "",
      removeProperty(key: string) {
        if (key === "transform") this.transform = "";
        if (key === "transform-origin") this.transformOrigin = "";
      },
    };
    const stack = {
      style, querySelectorAll: () => [],
      getBoundingClientRect: () => ({ left: 0, top: 0 }),
    };
    const commit = vi.fn();
    const dispose = bindPdfPinch(scroll as unknown as HTMLElement, stack as unknown as HTMLElement, () => 1, commit);
    const touch = (identifier: number, clientX: number, clientY = 100) => ({ identifier, clientX, clientY, target });
    const event = (type: string, touches: ReturnType<typeof touch>[], changedTouches = touches) => {
      const e = Object.assign(new Event(type, { cancelable: true }), { touches, changedTouches });
      events.dispatchEvent(e);
      return e;
    };
    const a = touch(1, 100), b = touch(2, 200);
    expect(event("touchstart", [a]).defaultPrevented).toBe(false);
    expect(event("touchmove", [a]).defaultPrevented).toBe(false);
    expect(event("touchstart", [a, b], [b]).defaultPrevented).toBe(true);
    expect(event("touchmove", [a, touch(2, 250)]).defaultPrevented).toBe(true);
    expect(style.transform).toContain("scale(1.5)");
    expect(commit).not.toHaveBeenCalled();
    event("touchend", [a], [b]);
    expect(style.transform).toBe("");
    expect(commit).toHaveBeenCalledExactlyOnceWith(1.5);
    expect(event("touchmove", [a]).defaultPrevented).toBe(true);
    event("touchend", [], [a]);
    expect(commit).toHaveBeenCalledTimes(1);
    event("touchstart", [a]);
    event("touchstart", [a, b], [b]);
    event("touchmove", [a, touch(2, 300)]);
    event("touchcancel", [], [a, b]);
    expect(style.transform).toBe("");
    expect(commit).toHaveBeenCalledTimes(1);
    dispose();
    expect(event("touchstart", [a, b]).defaultPrevented).toBe(false);
  });
});

const wheel = (deltaY: number, timeStamp = 1, deltaMode = 0, ctrlKey = true) => ({ deltaY, deltaMode, timeStamp, ctrlKey });
it("normalizes pixel, line and page movement and ignores invalid or unmodified deltas", () => {
  const zoom = createWheelZoom();
  expect(zoom(1, wheel(-100), 500)).toBe(1.1);
  expect(zoom(1, wheel(-120), 500)).toBe(1.12);
  expect(zoom(1, wheel(1, 2, 1), 500)).toBe(.99);
  expect(zoom(1, wheel(1, 3, 2), 500)).toBe(.85);
  for (const e of [wheel(0), wheel(NaN), wheel(100, 1, 0, false)]) expect(zoom(1, e, 500)).toBe(1);
  expect(zoom(1.95, wheel(-120), 500)).toBe(2);
  expect(zoom(.55, wheel(120), 500)).toBe(.5);
});
it("accumulates trackpad substeps and resets at idle or direction changes", () => {
  const zoom = createWheelZoom();
  for (let i = 0; i < 19; i++) expect(zoom(2, wheel(.5, i), 500)).toBe(2);
  expect(zoom(2, wheel(.5, 19), 500)).toBe(1.99);
  expect(zoom(1, wheel(-9, 20), 500)).toBe(1);
  expect(zoom(1, wheel(9, 21), 500)).toBe(1);
  expect(zoom(1, wheel(9, 300), 500)).toBe(1);
  expect(zoom(1, wheel(1, 301), 500)).toBe(.99);
});
