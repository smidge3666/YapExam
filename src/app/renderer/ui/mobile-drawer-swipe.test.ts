import { afterEach, describe, expect, it, vi } from "vitest";
import { SWIPE_SETTLE } from "./useInteractiveSwipe.js";
import { bindMobileDrawerSwipe } from "./mobile-drawer-swipe.js";

class FakeElement {
  scrollWidth = 100;
  clientWidth = 100;
  overflowX = "visible";
  left = 0;
  constructor(readonly selectors: string[], readonly parentElement: FakeElement | null = null) {}
  getBoundingClientRect() { return { left: this.left }; }
  matches(selector: string): boolean { return selector.split(",").some(value => this.selectors.includes(value.trim())); }
  closest(selector: string): FakeElement | null { return this.matches(selector) ? this : this.parentElement?.closest(selector) ?? null; }
}

function fixture(collapsed = true, shellLeft = 0, visual = false, reduced = false) {
  const events = new EventTarget();
  const shell = new FakeElement([".app-shell"]);
  shell.left = shellLeft;
  const main = new FakeElement([], shell);
  const sidebar = new FakeElement(["#app-sidebar"], shell);
  const backdrop = new FakeElement([".mobile-drawer-backdrop"], shell);
  const attrs = new Map<string, string>(), styles = new Map<string, string>();
  const frame = { setAttribute: (k: string, v: string) => attrs.set(k, v), removeAttribute: (k: string) => attrs.delete(k),
    style: { setProperty: (k: string, v: string) => styles.set(k, v), removeProperty: (k: string) => styles.delete(k) },
    querySelector: () => ({ offsetWidth: 300 }) };
  let changed: (() => void) | undefined;
  vi.stubGlobal("MutationObserver", class {
    constructor(callback: () => void) { changed = callback; }
    observe() {}
    disconnect() { changed = undefined; }
  });
  const document = { hidden: false, querySelector: vi.fn((selector: string): object | null => visual && selector === ".app-frame" ? frame : null) };
  vi.stubGlobal("Element", FakeElement);
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", Object.assign(events, { matchMedia: () => ({ matches: reduced }), getComputedStyle: (element: FakeElement) => ({ overflowX: element.overflowX }) }));
  const getCollapsed = vi.fn((): boolean | null => collapsed);
  const setOpen = vi.fn((open: boolean) => { collapsed = !open; changed?.(); });
  const externalState = (value: boolean) => { collapsed = value; changed?.(); };
  const dispose = bindMobileDrawerSwipe(getCollapsed, setOpen);
  const touch = (clientX: number, clientY = 100, target = main, identifier = 1) => ({ clientX, clientY, target, identifier });
  let time = 0;
  const dispatch = (type: string, touches: ReturnType<typeof touch>[], changedTouches = touches, cancelable = true) => {
    const event = Object.assign(new Event(type, { cancelable }), { touches, changedTouches });
    Object.defineProperty(event, "timeStamp", { value: time += 120 });
    events.dispatchEvent(event);
    return event;
  };
  const swipe = (a: ReturnType<typeof touch>, b: ReturnType<typeof touch>) => ({
    start: dispatch("touchstart", [a]),
    move: dispatch("touchmove", [b]),
    end: dispatch("touchend", [], [b]),
  });
  const click = (detail = 1) => {
    const event = Object.assign(new Event("click", { cancelable: true }), { detail });
    Object.defineProperty(event, "timeStamp", { value: time + 1 });
    events.dispatchEvent(event);
    return event;
  };
  return { events, document, main, sidebar, backdrop, touch, dispatch, swipe, click, getCollapsed, setOpen, dispose, attrs, styles, externalState };
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("mobile sidebar drawer swipe", () => {
  it("clamps both drag directions and settles without overshoot", () => {
    const f = fixture(true, 0, true);
    f.dispatch("touchstart", [f.touch(10)]);
    f.dispatch("touchmove", [f.touch(410)]);
    expect(f.styles.get("--drawer-progress")).toBe("1");
    f.dispatch("touchend", [], [f.touch(410)]);
    expect(f.styles.get("--drawer-ease")).toBe(SWIPE_SETTLE);
    const [, y1, , y2] = SWIPE_SETTLE.slice("cubic-bezier(".length, -1).split(",").map(Number);
    expect(y1).toBeLessThanOrEqual(1);
    expect(y2).toBeLessThanOrEqual(1);
    f.dispatch("touchstart", [f.touch(410, 100, f.backdrop)]);
    f.dispatch("touchmove", [f.touch(10, 100, f.backdrop)]);
    expect(f.styles.get("--drawer-progress")).toBe("0");
    f.dispose();
  });

  it("opens from the middle and closes from the drawer or backdrop", () => {
    const f = fixture();
    const a = f.touch(150);
    const result = f.swipe(a, f.touch(240, 110));
    expect(result.start.defaultPrevented).toBe(false);
    expect(result.move.defaultPrevented).toBe(true);
    expect(result.end.defaultPrevented).toBe(true);
    expect(f.setOpen).toHaveBeenCalledExactlyOnceWith(true);
    f.swipe(f.touch(200, 100, f.sidebar), f.touch(100, 100, f.sidebar));
    expect(f.setOpen.mock.calls).toEqual([[true], [false]]);
    f.swipe(a, f.touch(250));
    f.swipe(f.touch(360, 100, f.backdrop), f.touch(260, 100, f.backdrop));
    expect(f.setOpen.mock.calls).toEqual([[true], [false], [true], [false]]);
    f.dispose();
  });

  it("allows swipes over buttons and drawer rows without activating them or stealing taps", () => {
    const f = fixture();
    const tile = new FakeElement([], new FakeElement(["button"], f.main));
    const start = f.touch(260, 200, tile), end = f.touch(355, 200, tile);
    expect(f.swipe(start, start).end.defaultPrevented).toBe(false);
    expect(f.click().defaultPrevented).toBe(false);
    expect(f.swipe(start, f.touch(265, 320, tile)).move.defaultPrevented).toBe(false);
    const picker = new FakeElement(["button", ".model-picker-menu"], f.main);
    expect(f.swipe(f.touch(260, 200, picker), end).move.defaultPrevented).toBe(false);
    expect(f.swipe(start, end).move.defaultPrevented).toBe(true);
    expect(f.click().defaultPrevented).toBe(true);
    const row = new FakeElement(["button"], f.sidebar);
    expect(f.swipe(f.touch(240, 200, row), f.touch(100, 200, row)).move.defaultPrevented).toBe(true);
    expect(f.setOpen.mock.calls).toEqual([[true], [false]]);
    f.dispose();
  });

  it("clears a stale settle immediately when external Back closes the drawer", () => {
    vi.useFakeTimers();
    const f = fixture(true, 0, true);
    f.swipe(f.touch(100), f.touch(240));
    expect(f.attrs.get("data-drawer-motion")).toBe("settle");
    expect(f.styles.get("--drawer-progress")).toBe("1");
    f.externalState(true);
    expect(f.attrs.has("data-drawer-motion")).toBe(false);
    expect(f.styles.has("--drawer-progress")).toBe(false);
    vi.runAllTimers();
    expect(f.setOpen).toHaveBeenCalledExactlyOnceWith(true);
    f.dispose();
  });
  it("clears the reduced-motion settle at zero delay", () => {
    vi.useFakeTimers();
    const f = fixture(true, 0, true, true);
    f.swipe(f.touch(100), f.touch(240));
    vi.advanceTimersByTime(0);
    expect(f.attrs.has("data-drawer-motion")).toBe(false);
    expect(f.styles.has("--drawer-progress")).toBe(false);
    f.dispose();
  });
  it("leaves taps, vertical scroll, diagonal movement and wrong-direction swipes alone", () => {
    const f = fixture();
    for (const [a, b] of [
      [f.touch(10), f.touch(10)],
      [f.touch(10), f.touch(40, 210)],
      [f.touch(10), f.touch(85, 175)],
      [f.touch(20), f.touch(0)],
    ]) {
      const result = f.swipe(a!, b!);
      expect(result.move.defaultPrevented).toBe(false);
      expect(result.end.defaultPrevented).toBe(false);
    }
    f.swipe(f.touch(10), f.touch(65));
    expect(f.setOpen).not.toHaveBeenCalled();
    f.dispose();
  });

  it.each(['[data-active-panel="controls"]', '[data-active-panel="scheme"]', '[data-panel-gesture="drag"]'])("never opens behind a paper pane %s", selector => {
    const f = fixture();
    f.document.querySelector.mockImplementation(query => query.includes(selector) ? {} : null);
    expect(f.swipe(f.touch(120), f.touch(250)).move.defaultPrevented).toBe(false);
    expect(f.setOpen).not.toHaveBeenCalled();
    f.dispose();
  });

  it.each([".mobile-pdf-menu", ".model-picker-menu", ".subject-session-options", ".paper-session-options"])("does not claim swipes from %s or its contents", selector => {
    const f = fixture();
    const target = new FakeElement([], new FakeElement([selector], f.main));
    const result = f.swipe(f.touch(10, 100, target), f.touch(120, 100, target));
    expect(result.move.defaultPrevented).toBe(false);
    expect(result.end.defaultPrevented).toBe(false);
    expect(f.setOpen).not.toHaveBeenCalled();
    f.dispose();
  });

  it("claims incremental horizontal intent before native scrolling, but preserves taps and the open threshold", () => {
    const f = fixture();
    const at = (dx: number) => f.touch(10 + dx);
    expect(f.dispatch("touchstart", [at(0)]).defaultPrevented).toBe(false);
    expect(f.dispatch("touchmove", [at(4)]).defaultPrevented).toBe(false);
    expect(f.dispatch("touchend", [], [at(4)]).defaultPrevented).toBe(false);
    expect(f.click().defaultPrevented).toBe(false);
    f.dispatch("touchstart", [at(0)]);
    expect(f.dispatch("touchmove", [at(4)]).defaultPrevented).toBe(false);
    const earlyClaim = f.dispatch("touchmove", [at(7)]).defaultPrevented;
    expect(earlyClaim).toBe(true);
    // Model native scrolling making later moves noncancelable if the early move was not claimed.
    expect(f.dispatch("touchmove", [at(100)], [at(100)], earlyClaim).defaultPrevented).toBe(true);
    expect(f.setOpen).not.toHaveBeenCalled();
    expect(f.dispatch("touchend", [], [at(100)]).defaultPrevented).toBe(true);
    expect(f.setOpen).toHaveBeenCalledExactlyOnceWith(true);
    f.dispose();
  });

  it("yields to incremental vertical and diagonal scrolling before the native slop", () => {
    const f = fixture();
    for (const [dx, dy] of [[0, 7], [7, 7]] as const) {
      const at = (x: number, y: number) => f.touch(10 + x, 100 + y);
      f.dispatch("touchstart", [at(0, 0)]);
      expect(f.dispatch("touchmove", [at(dx * 4 / 7, dy * 4 / 7)]).defaultPrevented).toBe(false);
      expect(f.dispatch("touchmove", [at(dx, dy)]).defaultPrevented).toBe(false);
      // Even a later cancelable horizontal move must not reclaim this gesture.
      expect(f.dispatch("touchmove", [at(60, 0)]).defaultPrevented).toBe(false);
      expect(f.dispatch("touchend", [], [at(60, 0)]).defaultPrevented).toBe(false);
    }
    expect(f.setOpen).not.toHaveBeenCalled();
    f.dispose();
  });

  it("always opens from the left, including a paper with a safe-area inset", () => {
    const f = fixture(true, 44);
    expect(f.swipe(f.touch(180), f.touch(60)).move.defaultPrevented).toBe(false);
    expect(f.swipe(f.touch(100), f.touch(220)).move.defaultPrevented).toBe(true);
    f.swipe(f.touch(260, 100, f.sidebar), f.touch(150, 100, f.sidebar));
    expect(f.setOpen.mock.calls).toEqual([[true], [false]]);
    f.dispose();
  });

  it("does not turn a vertical scroll into a drawer swipe later in the gesture", () => {
    const f = fixture();
    f.dispatch("touchstart", [f.touch(10)]);
    expect(f.dispatch("touchmove", [f.touch(12, 120)]).defaultPrevented).toBe(false);
    expect(f.dispatch("touchmove", [f.touch(130)]).defaultPrevented).toBe(false);
    f.dispatch("touchend", [], [f.touch(130)]);
    expect(f.setOpen).not.toHaveBeenCalled();
    f.dispose();
  });

  it("aborts when a second finger starts, even after horizontal intent was detected", () => {
    const f = fixture();
    f.dispatch("touchstart", [f.touch(10)]);
    expect(f.dispatch("touchmove", [f.touch(25)]).defaultPrevented).toBe(true);
    const second = f.touch(100, 100, f.main, 2);
    expect(f.dispatch("touchstart", [f.touch(25), second], [second]).defaultPrevented).toBe(false);
    expect(f.dispatch("touchmove", [f.touch(80), second]).defaultPrevented).toBe(false);
    f.dispatch("touchend", [f.touch(80)], [second]);
    f.dispatch("touchmove", [f.touch(130)]);
    f.dispatch("touchend", [], [f.touch(130)]);
    expect(f.setOpen).not.toHaveBeenCalled();
    expect(f.click().defaultPrevented).toBe(true);
    f.dispose();
  });

  it("does not claim ink, orb, editable or answer-sheet targets", () => {
    const f = fixture();
    const targets = ["input", ".floating-audio-orb", '.pdf-viewer[data-writing="true"]', ".answer-sheet-canvas", "[data-gesture-exclude]", ".scheme-selecting"]
      .map(selector => new FakeElement([selector], f.main));
    for (const target of targets) {
      const result = f.swipe(f.touch(10, 100, target), f.touch(100, 100, target));
      expect(result.move.defaultPrevented).toBe(false);
      expect(result.end.defaultPrevented).toBe(false);
    }
    expect(f.setOpen).not.toHaveBeenCalled();
    f.dispose();
  });

  it("does not open during a pen stroke, even if the touch starts outside the ink surface", () => {
    const f = fixture();
    const pen = (type: string) => f.events.dispatchEvent(Object.assign(new Event(type), { pointerType: "pen", pointerId: 3 }));
    pen("pointerdown");
    expect(f.swipe(f.touch(10), f.touch(110)).move.defaultPrevented).toBe(false);
    pen("pointerup");
    f.swipe(f.touch(10), f.touch(110));
    expect(f.setOpen).toHaveBeenCalledExactlyOnceWith(true);
    f.dispose();
  });

  it("preserves nested horizontal scrolling even at the opening edge or inside the drawer", () => {
    const f = fixture();
    const scroller = new FakeElement([], f.main);
    scroller.scrollWidth = 300;
    scroller.overflowX = "auto";
    const target = new FakeElement([], scroller);
    expect(f.swipe(f.touch(40, 100, target), f.touch(140, 100, target)).move.defaultPrevented).toBe(false);
    expect(f.swipe(f.touch(10, 100, target), f.touch(100, 100, target)).move.defaultPrevented).toBe(false);
    expect(f.setOpen).not.toHaveBeenCalled();
    f.swipe(f.touch(10), f.touch(110));
    const drawerScroller = new FakeElement([], f.sidebar);
    drawerScroller.scrollWidth = 300;
    drawerScroller.overflowX = "auto";
    expect(f.swipe(f.touch(150, 100, drawerScroller), f.touch(50, 100, drawerScroller)).move.defaultPrevented).toBe(false);
    expect(f.setOpen).toHaveBeenCalledExactlyOnceWith(true);
    f.dispose();
  });

  it("does not act while a modal, disabled layout or other blocking state is present", () => {
    const f = fixture();
    f.document.querySelector.mockReturnValueOnce({});
    f.swipe(f.touch(10), f.touch(110));
    f.getCollapsed.mockReturnValueOnce(null);
    f.swipe(f.touch(10), f.touch(110));
    f.dispatch("touchstart", [f.touch(10)]);
    f.dispatch("touchmove", [f.touch(30)]);
    f.document.querySelector.mockReturnValueOnce({});
    f.dispatch("touchend", [], [f.touch(100)]);
    expect(f.setOpen).not.toHaveBeenCalled();
    f.dispose();
  });

  it("blocks drawer gestures during Draw Mode even outside the writing surface", () => {
    const f = fixture();
    f.document.querySelector.mockImplementation(selector => selector.includes('.pdf-viewer[data-writing="true"]') ? {} : null);
    expect(f.swipe(f.touch(10), f.touch(110)).move.defaultPrevented).toBe(false);
    expect(f.setOpen).not.toHaveBeenCalled();
    f.dispose();
  });

  it("clears unfinished gestures on cancellation, blur, pause and teardown", () => {
    const f = fixture();
    for (const type of ["touchcancel", "blur", "yapexam:mobile-pause"]) {
      f.dispatch("touchstart", [f.touch(10)]);
      f.dispatch("touchmove", [f.touch(30)]);
      f.events.dispatchEvent(new Event(type));
      expect(f.dispatch("touchend", [], [f.touch(100)]).defaultPrevented).toBe(false);
    }
    f.dispatch("touchstart", [f.touch(10)]);
    f.dispose();
    expect(f.dispatch("touchmove", [f.touch(100)]).defaultPrevented).toBe(false);
    expect(f.setOpen).not.toHaveBeenCalled();
  });

  it("suppresses the compatibility click after a claimed swipe but permits the next real tap and keyboard activation", () => {
    const f = fixture();
    const downstream = vi.fn();
    f.events.addEventListener("click", downstream);
    f.swipe(f.touch(10), f.touch(110));
    expect(f.click(0).defaultPrevented).toBe(false);
    expect(f.click().defaultPrevented).toBe(true);
    expect(downstream).toHaveBeenCalledTimes(1);
    f.swipe(f.touch(180, 100, f.sidebar), f.touch(80, 100, f.sidebar));
    f.events.dispatchEvent(new Event("pointerdown"));
    expect(f.click().defaultPrevented).toBe(false);
    expect(downstream).toHaveBeenCalledTimes(2);
    f.dispose();
  });
});
