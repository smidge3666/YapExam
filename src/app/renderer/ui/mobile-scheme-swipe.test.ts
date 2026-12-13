import { afterEach, describe, expect, it, vi } from "vitest";
import { bindMobileSchemeSwipe, commitsSchemeSwipe, schemeSwipePosition } from "./mobile-scheme-swipe.js";

class FakeElement {
  scrollWidth = 100;
  clientWidth = 100;
  overflowX = "visible";
  readonly attrs = new Map<string, string>();
  readonly styles = new Map<string, string>();
  readonly style = {
    setProperty: (key: string, value: string) => this.styles.set(key, value),
    removeProperty: (key: string) => this.styles.delete(key),
  };
  constructor(readonly selectors: string[], readonly parentElement: FakeElement | null = null) {}
  closest(selector: string): FakeElement | null {
    return selector.split(",").some(value => this.selectors.includes(value.trim())) ? this : this.parentElement?.closest(selector) ?? null;
  }
  contains(target: FakeElement): boolean { return target === this || !!target.parentElement && this.contains(target.parentElement); }
  querySelector() { return { offsetWidth: 300 }; }
  setAttribute(key: string, value: string) { this.attrs.set(key, value); }
  removeAttribute(key: string) { this.attrs.delete(key); }
}

function fixture(initialOpen = false) {
  vi.useFakeTimers();
  const events = new EventTarget();
  const host = new FakeElement([]);
  const paper = new FakeElement([], host);
  const querySelector = vi.fn((_selector: string): object | null => null);
  vi.stubGlobal("Element", FakeElement);
  vi.stubGlobal("document", { hidden: false, querySelector });
  vi.stubGlobal("window", Object.assign(events, { getComputedStyle: (element: FakeElement) => ({ overflowX: element.overflowX }) }));
  let open = initialOpen;
  const commit = vi.fn((value: boolean) => { open = value; });
  const preview = vi.fn();
  const available = vi.fn(() => true);
  const dispose = bindMobileSchemeSwipe(host as unknown as HTMLElement, { available, open: () => open, preview, commit, settleMs: () => 280 });
  const touch = (x: number, y = 100, target = paper, identifier = 1) => ({ clientX: x, clientY: y, target, identifier });
  const dispatch = (type: string, touches: ReturnType<typeof touch>[], changedTouches = touches, timeStamp = 100) => {
    const event = Object.assign(new Event(type, { cancelable: true }), { touches, changedTouches });
    Object.defineProperty(event, "timeStamp", { value: timeStamp });
    events.dispatchEvent(event);
    return event;
  };
  const start = (x = 150, target = paper) => dispatch("touchstart", [touch(x, 100, target)], undefined, 0);
  const move = (x: number, y = 100, target = paper) => dispatch("touchmove", [touch(x, y, target)], undefined, 200);
  const end = (x: number, target = paper) => dispatch("touchend", [], [touch(x, 100, target)], 400);
  return { host, paper, querySelector, preview, commit, available, start, move, end, dispatch, touch, dispose };
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("mobile marking scheme gesture", () => {
  it("opens from the middle and tracks actual displacement before committing", () => {
    const f = fixture();
    expect(f.start().defaultPrevented).toBe(false);
    expect(f.move(180).defaultPrevented).toBe(true);
    expect(f.host.styles.get("--scheme-swipe-x")).toBe("-270px");
    expect(f.preview).toHaveBeenCalledExactlyOnceWith(true);
    f.move(270);
    expect(f.host.styles.get("--scheme-swipe-x")).toBe("-180px");
    expect(f.commit).not.toHaveBeenCalled();
    f.end(270);
    expect(f.commit).toHaveBeenCalledExactlyOnceWith(true);
    expect(f.host.styles.get("--scheme-swipe-x")).toBe("0px");
    vi.advanceTimersByTime(280);
    expect(f.preview).toHaveBeenLastCalledWith(false);
    expect(f.host.attrs.has("data-scheme-gesture")).toBe(false);
    f.dispose();
  });

  it("closes on the opposite swipe and restores a short or cancelled gesture", () => {
    const f = fixture(true);
    f.start(250);
    f.move(210);
    expect(f.host.styles.get("--scheme-swipe-x")).toBe("-40px");
    f.end(210);
    expect(f.commit).not.toHaveBeenCalled();
    expect(f.host.styles.get("--scheme-swipe-x")).toBe("0px");
    vi.advanceTimersByTime(280);
    f.start(250);
    f.move(130);
    f.dispatch("touchcancel", [], [f.touch(130)]);
    expect(f.commit).not.toHaveBeenCalled();
    expect(f.host.styles.get("--scheme-swipe-x")).toBe("0px");
    vi.advanceTimersByTime(280);
    f.start(250);
    f.move(130);
    f.end(130);
    expect(f.commit).toHaveBeenCalledExactlyOnceWith(false);
    expect(f.host.styles.get("--scheme-swipe-x")).toBe("-300px");
    f.dispose();
  });

  it("yields to wrong-direction swipes, vertical scroll, microphone, drawing, and horizontal PDF panning", () => {
    const f = fixture();
    f.start(); expect(f.move(30).defaultPrevented).toBe(false); f.end(30);
    f.start(); expect(f.move(170, 220).defaultPrevented).toBe(false); f.end(170);
    for (const selector of [".floating-audio-orb", ".answer-sheet-canvas", ".controls-pane", ".pdf-toolbar", "[data-gesture-exclude]", "input"]) {
      const target = new FakeElement([selector], f.paper);
      f.start(150, target); expect(f.move(280, 100, target).defaultPrevented).toBe(false); f.end(280, target);
    }
    f.paper.scrollWidth = 300;
    f.paper.overflowX = "auto";
    f.start(); expect(f.move(280).defaultPrevented).toBe(false); f.end(280);
    f.paper.scrollWidth = 100;
    f.querySelector.mockReturnValue({});
    f.start(); expect(f.move(280).defaultPrevented).toBe(false); f.end(280);
    expect(f.commit).not.toHaveBeenCalled();
    expect(f.preview).not.toHaveBeenCalled();
    f.dispose();
  });

  it("cancels when a second finger joins or the application becomes unavailable", () => {
    const f = fixture();
    f.start();
    f.move(260);
    f.dispatch("touchstart", [f.touch(260), f.touch(80, 100, f.paper, 2)]);
    expect(f.host.styles.get("--scheme-swipe-x")).toBe("-300px");
    vi.advanceTimersByTime(280);
    f.start(); f.move(260);
    f.available.mockReturnValue(false);
    f.end(260);
    expect(f.commit).not.toHaveBeenCalled();
    expect(f.host.styles.get("--scheme-swipe-x")).toBe("-300px");
    f.dispose();
  });

  it("bounds displacement and distinguishes a fling from a slow short drag", () => {
    expect(schemeSwipePosition(true, 500, 300)).toBe(0);
    expect(schemeSwipePosition(false, -500, 300)).toBe(-300);
    expect(commitsSchemeSwipe(true, 25, .7, 300)).toBe(true);
    expect(commitsSchemeSwipe(true, 25, 0, 300)).toBe(false);
    expect(commitsSchemeSwipe(true, -120, -1, 300)).toBe(false);
  });
});
