import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { adjacentSettingsTab, bindMobileSettingsSwipe, finishSettingsSwipe, guardSettingsSwipeDeparture, revealSettingsTab, settingsSwipeDisplacement, SETTINGS_TABS } from "./mobile-settings-navigation.js";

class FakeElement {
  clientWidth = 100;
  scrollWidth = 100;
  overflowX = "visible";
  constructor(readonly selectors: string[] = [], readonly parentElement: FakeElement | null = null) {}
  closest(selector: string): FakeElement | null {
    return selector.split(",").some(value => this.selectors.includes(value.trim())) ? this : this.parentElement?.closest(selector) ?? null;
  }
  contains(element: FakeElement): boolean {
    return element === this || !!element.parentElement && this.contains(element.parentElement);
  }
}

function fixture() {
  const content = new FakeElement(), target = new FakeElement([], content), events = new EventTarget();
  const doc = { hidden: false, querySelector: vi.fn((_selector: string): object | null => null) };
  vi.stubGlobal("document", doc);
  vi.stubGlobal("Element", FakeElement);
  vi.stubGlobal("window", Object.assign(events, { getComputedStyle: (element: FakeElement) => ({ overflowX: element.overflowX }) }));
  const active = vi.fn(() => true), navigate = vi.fn();
  const dispose = bindMobileSettingsSwipe(content as unknown as HTMLElement, active, navigate);
  const touch = (x: number, y: number, node = target, identifier = 1) => ({ clientX: x, clientY: y, target: node, identifier });
  let time = 0;
  const dispatch = (type: string, touches: ReturnType<typeof touch>[], changedTouches = touches, cancelable = true) => {
    const event = Object.assign(new Event(type, { cancelable }), { touches, changedTouches });
    Object.defineProperty(event, "timeStamp", { value: time += 120 });
    events.dispatchEvent(event);
    return event;
  };
  const swipe = (a: ReturnType<typeof touch>, b: ReturnType<typeof touch>) => {
    dispatch("touchstart", [a]);
    return [dispatch("touchmove", [b]), dispatch("touchend", [], [b])];
  };
  const click = (detail = 1) => {
    const event = Object.assign(new Event("click", { cancelable: true }), { detail });
    Object.defineProperty(event, "timeStamp", { value: time + 1 });
    events.dispatchEvent(event);
    return event;
  };
  return { content, target, events, doc, active, navigate, dispose, touch, dispatch, swipe, click };
}

afterEach(() => vi.unstubAllGlobals());

describe("mobile Settings navigation", () => {
  it("visits all seven adjacent tabs without wrapping past either end", () => {
    expect(SETTINGS_TABS).toEqual(["general", "appearance", "models", "providers", "agents", "schemas", "debug"]);
    SETTINGS_TABS.forEach((tab, index) => {
      expect(adjacentSettingsTab(tab, 1)).toBe(SETTINGS_TABS[index + 1]);
      expect(adjacentSettingsTab(tab, -1)).toBe(SETTINGS_TABS[index - 1]);
    });
  });

  it.each([true, false])("reveals the selected tab in its strip with reduced motion=%s", reduced => {
    const scrollIntoView = vi.fn(), querySelector = vi.fn(() => ({ scrollIntoView }));
    revealSettingsTab({ querySelector } as unknown as HTMLElement, reduced);
    expect(querySelector).toHaveBeenCalledWith('[role="tab"][aria-selected="true"]');
    expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ inline: "center", block: "nearest", behavior: reduced ? "auto" : "smooth" });
  });

  it("tracks the finger one-to-one up to the full Settings page width", () => {
    expect(settingsSwipeDisplacement(-240, -1, 360)).toBe(-240);
    expect(settingsSwipeDisplacement(-360, -1, 360)).toBe(-360);
    expect(settingsSwipeDisplacement(-520, -1, 360)).toBe(-360);
    expect(settingsSwipeDisplacement(240, 1, 360)).toBe(240);
    expect(settingsSwipeDisplacement(-80, 1, 360)).toBe(0);
  });

  it("holds schema and agent swipes at the current page until discard is confirmed", () => {
    const navigate = vi.fn();
    const cleanDeparture = vi.fn((after: () => void) => after());
    expect(guardSettingsSwipeDeparture("schemas", cleanDeparture, navigate)).toBe(true);
    expect(navigate).not.toHaveBeenCalled();

    let confirmDiscard: (() => void) | undefined;
    const dirtyDeparture = vi.fn((after: () => void) => { confirmDiscard = after; });
    expect(guardSettingsSwipeDeparture("agents", dirtyDeparture, navigate)).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
    confirmDiscard?.();
    expect(navigate).toHaveBeenCalledExactlyOnceWith();

    const blockedDeparture = vi.fn();
    expect(guardSettingsSwipeDeparture("schemas", blockedDeparture, navigate)).toBe(false);
    expect(blockedDeparture).toHaveBeenCalledExactlyOnceWith(expect.any(Function));

    const unrelatedDeparture = vi.fn();
    expect(guardSettingsSwipeDeparture("providers", unrelatedDeparture, navigate)).toBe(true);
    expect(unrelatedDeparture).not.toHaveBeenCalled();
  });

  it("navigates before committed cleanup and restores the tab strip only on cancellation", () => {
    const order: string[] = [];
    finishSettingsSwipe(true, () => order.push("navigate"), restore => order.push(`clear:${restore}`));
    expect(order).toEqual(["navigate", "clear:false"]);
    order.length = 0;
    finishSettingsSwipe(false, () => order.push("navigate"), restore => order.push(`clear:${restore}`));
    expect(order).toEqual(["clear:true"]);
  });

  it("accepts horizontal swipes in both directions, never taps or vertical scrolling", () => {
    const f = fixture();
    expect(f.swipe(f.touch(220, 100), f.touch(100, 110)).every(e => e.defaultPrevented)).toBe(true);
    expect(f.swipe(f.touch(100, 100), f.touch(220, 110)).every(e => e.defaultPrevented)).toBe(true);
    expect(f.navigate.mock.calls).toEqual([[1], [-1]]);
    for (const [x, y] of [[101, 101], [108, 220], [160, 160], [120, 100]]) {
      f.swipe(f.touch(100, 100), f.touch(x!, y!));
    }
    expect(f.navigate.mock.calls).toEqual([[1], [-1]]);
    f.dispose();
  });

  it("never intercepts controls, CodeMirror, or a nested horizontal scroller", () => {
    const f = fixture();
    const scroller = new FakeElement([], f.content);
    scroller.scrollWidth = 300;
    scroller.overflowX = "auto";
    for (const node of [
      ...["input", "textarea", "select", '[role="slider"]', ".cm-editor", ".model-picker-menu", ".settings-help"].map(s => new FakeElement([s], f.content)),
      new FakeElement([], scroller), new FakeElement(),
    ]) {
      expect(f.swipe(f.touch(100, 100, node), f.touch(200, 100, node)).every(e => !e.defaultPrevented)).toBe(true);
    }
    expect(f.navigate).not.toHaveBeenCalled();
    f.dispose();
  });

  it("does not switch tabs while Settings help is open", () => {
    const f = fixture();
    f.doc.querySelector.mockImplementation(selector => selector.includes("[data-settings-help-open]") ? {} : null);
    expect(f.swipe(f.touch(100, 100), f.touch(220, 100)).every(e => !e.defaultPrevented)).toBe(true);
    expect(f.navigate).not.toHaveBeenCalled();
    f.dispose();
  });

  it("does not switch during vertical intent, multi-touch, dialogs, pause, or a disabled layout", () => {
    const f = fixture();
    f.dispatch("touchstart", [f.touch(100, 100)]);
    f.dispatch("touchmove", [f.touch(104, 120)]);
    expect(f.dispatch("touchmove", [f.touch(200, 100)]).defaultPrevented).toBe(false);
    f.dispatch("touchend", [], [f.touch(200, 100)]);
    f.dispatch("touchstart", [f.touch(100, 100)]);
    f.dispatch("touchmove", [f.touch(120, 100)]);
    f.dispatch("touchstart", [f.touch(120, 100), f.touch(150, 100, f.target, 2)]);
    f.dispatch("touchend", [], [f.touch(200, 100)]);
    f.doc.querySelector.mockReturnValueOnce({});
    f.swipe(f.touch(100, 100), f.touch(200, 100));
    f.active.mockReturnValueOnce(false);
    f.swipe(f.touch(100, 100), f.touch(200, 100));
    f.dispatch("touchstart", [f.touch(100, 100)]);
    f.events.dispatchEvent(new Event("yapexam:mobile-pause"));
    f.dispatch("touchend", [], [f.touch(200, 100)]);
    expect(f.navigate).not.toHaveBeenCalled();
    f.dispose();
  });

  it("suppresses a swipe compatibility click, not keyboard activation or a fresh tap", () => {
    const f = fixture();
    f.swipe(f.touch(100, 100), f.touch(200, 100));
    expect(f.click(0).defaultPrevented).toBe(false);
    expect(f.click().defaultPrevented).toBe(true);
    f.swipe(f.touch(100, 100), f.touch(200, 100));
    f.events.dispatchEvent(new Event("pointerdown"));
    expect(f.click().defaultPrevented).toBe(false);
    f.dispose();
  });

  it("wires Settings navigation through the existing guarded callbacks", () => {
    const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
    expect(app).toContain("if (next) setTab(next)");
    expect(app).toContain("settingsSwipeDisplacement(offset, direction, width)");
    expect(app).toContain("guardSettingsSwipeDeparture(originTab, schemaDeparture.current");
    expect(app).toContain("finishSettingsSwipe(didCommit");
    expect(app).toContain("flushSync(() => latestSettings.current.setTabAfterDeparture(destination!))");
    expect(app).toContain("if (window.matchMedia(\"(prefers-reduced-motion: reduce)\").matches) finish();");
    expect(app).toContain("if (tab !== settingsTab) guardSchema(() => openSettingsTab(tab))");
    expect(app).toContain("if (!settingsClosing) guardSchema(() => setSettingsClosing(true))");
    expect(app).toContain("if (!settingsClosing) flushSync(() => guardSchema(() => setSettingsClosing(true)))");
    const mobileCss = readFileSync(new URL("./mobile.css", import.meta.url), "utf8");
    expect(mobileCss).toMatch(/\.settings-pager > \.settings-content\[data-settings-page="adjacent"\]\s*\{\s*transform: translate3d\(calc\(var\(--settings-adjacent-start, 100%\) \+ var\(--settings-offset, 0px\)\), 0, 0\);/);
    expect(mobileCss).toContain("cubic-bezier(.22, 1, .36, 1)");
  });
});
