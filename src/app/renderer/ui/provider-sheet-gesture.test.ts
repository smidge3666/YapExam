import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PiNativeSettings } from "./PiNativeSettings.js";
import { bindProviderSheetGesture, useProviderSheetGesture } from "./useProviderSheetGesture.js";

vi.mock("./useProviderSheetGesture.js", async importOriginal => ({
  ...await importOriginal<typeof import("./useProviderSheetGesture.js")>(),
  useProviderSheetGesture: vi.fn(),
}));

class Target extends EventTarget {
  constructor(readonly selector = "", readonly parentElement: Target | null = null) { super(); }
  scrollHeight = 100; clientHeight = 100;
  closest(selectors: string): Target | null {
    return selectors.split(",").some(selector => selector.trim() === this.selector) ? this : this.parentElement?.closest(selectors) ?? null;
  }
  contains(target: Target): boolean { return target === this || !!target.parentElement && this.contains(target.parentElement); }
}
class Dialog extends Target {
  open = true; offsetHeight = 400;
  attrs = new Map<string, string>(); values = new Map<string, string>();
  setAttribute(name: string, value: string) { this.attrs.set(name, value); }
  removeAttribute(name: string) { this.attrs.delete(name); }
  style = { setProperty: (name: string, value: string) => this.values.set(name, value), removeProperty: (name: string) => this.values.delete(name) };
}
function fixture(prepare = vi.fn<() => boolean | Promise<boolean>>(() => true)) {
  vi.useFakeTimers();
  const win = Object.assign(new EventTarget(), { matchMedia: () => ({ matches: false }), getComputedStyle: () => ({ overflowY: "auto" }) });
  vi.stubGlobal("window", win); vi.stubGlobal("document", { hidden: false }); vi.stubGlobal("Element", Target);
  const dialog = new Dialog(), header = new Target(".modal-header", dialog);
  const dismiss = vi.fn();
  const dispose = bindProviderSheetGesture(dialog as unknown as HTMLDialogElement, () => true, dismiss, prepare);
  const touch = (y: number, target = header) => ({ clientX: 100, clientY: y, target, identifier: 1 });
  const dispatch = (type: string, time: number, touches: ReturnType<typeof touch>[], changedTouches = touches) => {
    const event = Object.assign(new Event(type, { cancelable: true }), { touches, changedTouches });
    Object.defineProperty(event, "timeStamp", { value: time });
    win.dispatchEvent(event);
    return event;
  };
  const drag = (distance: number, target = header) => {
    dispatch("touchstart", 0, [touch(100, target)]);
    dispatch("touchmove", 200, [touch(100 + distance, target)]);
  };
  const release = (distance: number, target = header) => dispatch("touchend", 400, [], [touch(100 + distance, target)]);
  return { dialog, dismiss, prepare, drag, release, dispose, header };
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("mobile provider sheet", () => {
  it("tracks a partial drag and settles back without invoking dismissal", async () => {
    const f = fixture();
    f.drag(40);
    expect(f.dialog.values.get("--provider-drag")).toBe("40px");
    f.release(40);
    expect(f.dialog.values.get("--provider-drag")).toBe("0px");
    await vi.runAllTimersAsync();
    expect(f.prepare).not.toHaveBeenCalled();
    expect(f.dismiss).not.toHaveBeenCalled();
    f.dispose();
  });
  it("slides out synchronously from the idle Pi native provider inventory", () => {
    renderToStaticMarkup(createElement(PiNativeSettings, {
      initialId: null, providers: [], onChanged: async () => {}, onClose: vi.fn(),
    }));
    const prepare = vi.mocked(useProviderSheetGesture).mock.lastCall?.[3];
    expect(prepare).toBeDefined();
    expect(prepare!()).toBe(true);
    const f = fixture(vi.fn(prepare!));
    f.drag(150); f.release(150);
    expect(f.dialog.attrs.get("data-sheet-motion")).toBe("settle");
    expect(f.dialog.values.get("--provider-drag")).toBe("448px");
    expect(f.dismiss).not.toHaveBeenCalled();
    vi.advanceTimersByTime(239);
    expect(f.dismiss).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(f.dismiss).toHaveBeenCalledOnce();
    f.dispose();
  });
  it("only dismisses after the authentication cancellation gate accepts", async () => {
    let resolve!: (accepted: boolean) => void;
    const f = fixture(vi.fn(() => new Promise<boolean>(r => { resolve = r; })));
    f.drag(150); f.release(150);
    expect(f.prepare).toHaveBeenCalledOnce();
    expect(f.dialog.attrs.has("data-sheet-motion")).toBe(false);
    expect(f.dialog.values.has("--provider-drag")).toBe(false);
    expect(f.dismiss).not.toHaveBeenCalled();
    resolve(true);
    await Promise.resolve();
    expect(f.dialog.attrs.get("data-sheet-motion")).toBe("settle");
    expect(f.dialog.values.get("--provider-drag")).toBe("448px");
    expect(f.dismiss).not.toHaveBeenCalled();
    await vi.runAllTimersAsync();
    expect(f.dismiss).toHaveBeenCalledOnce();
    f.dispose();
  });
  it("ignores late approval after external close and reopen", async () => {
    let resolve!: (accepted: boolean) => void;
    const f = fixture(vi.fn(() => new Promise<boolean>(r => { resolve = r; })));
    f.drag(150); f.release(150);
    f.dialog.open = false;
    f.dialog.dispatchEvent(new Event("close"));
    f.dialog.open = true;
    resolve(true);
    await vi.runAllTimersAsync();
    expect(f.dismiss).not.toHaveBeenCalled();
    expect(f.dialog.attrs.has("data-sheet-motion")).toBe(false);
    f.dispose();
  });
  it("restores the modal on cancellation failure", async () => {
    const f = fixture(vi.fn(async () => false));
    f.drag(150); f.release(150);
    await vi.runAllTimersAsync();
    expect(f.dialog.attrs.has("data-sheet-motion")).toBe(false);
    expect(f.dismiss).not.toHaveBeenCalled();
    f.dispose();
  });
  it("leaves input and nested scrollable content to native handling", async () => {
    const f = fixture();
    const input = new Target("input", f.header);
    const scroller = new Target(".panel-body", f.dialog); scroller.scrollHeight = 300;
    for (const target of [input, scroller]) { f.drag(150, target); f.release(150, target); }
    await vi.runAllTimersAsync();
    expect(f.prepare).not.toHaveBeenCalled();
    f.dispose();
  });
});
