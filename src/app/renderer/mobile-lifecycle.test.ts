import { afterEach, describe, expect, it, vi } from "vitest";
import { dismissMobileDialog, installMobileLifecycle, installWebLifecycle, isMobileAppActive, mobileKeyboardInset, registerMobilePaper, registerMobilePractice, registerMobileShell } from "./mobile-lifecycle.js";

const modalSelector = ".modal-backdrop:not(.settings-backdrop)";
const repairSelector = ".answer-discard, .scheme-repair, .practice-context";

function fakeDialog(click = vi.fn(), disabled = false, hidden = false, busy = false) {
  return {
    click,
    element: {
      closest: () => hidden ? {} : null,
      getClientRects: () => [1],
      dataset: { mobileBackBlocked: String(busy) },
      querySelector: () => ({ click, disabled }),
    },
  };
}

function fakePlatform(mobile = true) {
  const elements = new Map<string, unknown[]>();
  const style = new Map<string, string>();
  const doc = Object.assign(new EventTarget(), {
    hidden: false,
    documentElement: {
      dataset: { mobile: mobile ? "true" : undefined },
      style: {
        setProperty: (name: string, value: string) => style.set(name, value),
        removeProperty: (name: string) => style.delete(name),
      },
    },
    querySelectorAll: (selector: string) => elements.get(selector) ?? [],
  });
  const viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0, scale: 1 });
  const win = Object.assign(new EventTarget(), {
    innerWidth: 390,
    innerHeight: 800,
    visualViewport: viewport,
    matchMedia(query: string) { return { matches: query === "(max-width: 767px)" && this.innerWidth <= 767 }; },
  });
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", win);
  const listeners = new Map<string, (event: never) => void>();
  const remove = vi.fn(async () => {});
  const addListener = vi.fn(async (name: string, callback: (event: never) => void) => {
    listeners.set(name, callback);
    return { remove };
  });
  const minimizeApp = vi.fn(async () => {});
  const app = { addListener, minimizeApp } as unknown as Parameters<typeof installMobileLifecycle>[0];
  const keyboard = { addListener } as unknown as Parameters<typeof installMobileLifecycle>[1];
  const fire = (name: string, data?: unknown) => listeners.get(name)?.(data as never);
  return { doc, win, viewport, elements, style, app, keyboard, addListener, minimizeApp, remove, fire };
}

afterEach(() => vi.unstubAllGlobals());

describe("mobile lifecycle", () => {
  it("consumes a single layer in deterministic order and minimizes from Home only", () => {
    const platform = fakePlatform();
    const log: string[] = [];
    const modal = fakeDialog(vi.fn(() => {
      log.push("dialog");
      platform.elements.delete(modalSelector);
    }));
    platform.elements.set(modalSelector, [modal.element]);
    let panel = true, drawer = true, settings = true, session = true, otherView = true;
    const unregisterPaper = registerMobilePaper({
      closePanel: () => { if (!panel) return false; panel = false; log.push("panel"); return true; },
      pause: vi.fn(),
    });
    const unregisterShell = registerMobileShell({
      closeDrawerOrSettings: () => {
        if (drawer) { drawer = false; log.push("drawer"); return true; }
        if (settings) { settings = false; log.push("settings"); return true; }
        return false;
      },
      leaveSession: () => { if (!session) return false; session = false; log.push("session"); return true; },
      goHome: () => { if (!otherView) return false; otherView = false; log.push("home"); return true; },
    });
    const dispose = installMobileLifecycle(platform.app, platform.keyboard);
    try {
      for (const layer of ["dialog", "drawer", "settings", "panel", "session", "home"]) {
        platform.fire("backButton");
        expect(log.at(-1)).toBe(layer);
        if (layer === "drawer" || layer === "settings") expect(panel).toBe(true);
        expect(platform.minimizeApp).not.toHaveBeenCalled();
      }
      expect(log).toEqual(["dialog", "drawer", "settings", "panel", "session", "home"]);
      platform.fire("backButton");
      expect(platform.minimizeApp).toHaveBeenCalledTimes(1);
    } finally {
      dispose(); unregisterPaper(); unregisterShell();
    }
  });

  it.each([
    ".plugin-tool-menu-toggle[aria-expanded='true']",
    ".subject-session-menu-toggle[aria-expanded='true']",
    ".mobile-pdf-menu-toggle[aria-expanded='true']",
    ".practice-card-menu-toggle[aria-expanded='true']",
    ".model-picker-trigger[aria-expanded='true']",
  ])("dismisses an open %s before leaving the current view", selector => {
    const p = fakePlatform();
    const click = vi.fn(() => p.elements.delete(selector));
    p.elements.set(selector, [{ closest: () => null, getClientRects: () => [1], click }]);
    expect(dismissMobileDialog(p.doc as unknown as Document)).toBe(true);
    expect(click).toHaveBeenCalledTimes(1);
    expect(dismissMobileDialog(p.doc as unknown as Document)).toBe(false);
  });

  it("dismisses a standalone picker inside the active dialog before the dialog itself", () => {
    const p = fakePlatform();
    const selector = ".model-picker-trigger[aria-expanded='true']";
    const close = vi.fn(() => p.elements.delete(selector));
    const picker = { closest: () => null, getClientRects: () => [1], click: close };
    const dialog = fakeDialog();
    p.elements.set(selector, [picker]);
    p.elements.set("dialog[open]", [{...dialog.element, contains: (element: unknown) => element === picker}]);
    expect(dismissMobileDialog(p.doc as unknown as Document)).toBe(true);
    expect(close).toHaveBeenCalledOnce();
    expect(dialog.click).not.toHaveBeenCalled();
    expect(dismissMobileDialog(p.doc as unknown as Document)).toBe(true);
    expect(dialog.click).toHaveBeenCalledOnce();
  });

  it("returns from phone Practice detail through navigation, consuming Back until the draft save completes", () => {
    const p = fakePlatform();
    const goHome = vi.fn(() => true);
    const unregisterShell = registerMobileShell({ closeDrawerOrSettings: () => false, leaveSession: () => false, goHome });
    const navigate = vi.fn();
    const unregisterPractice = registerMobilePractice(navigate);
    const dispose = installMobileLifecycle(p.app, p.keyboard);
    try {
      p.fire("backButton");
      expect(navigate).toHaveBeenCalledExactlyOnceWith(null);
      expect(goHome).not.toHaveBeenCalled();
      // The detail stays mounted while its existing asynchronous draft save settles.
      p.fire("backButton");
      expect(navigate).toHaveBeenCalledTimes(2);
      expect(goHome).not.toHaveBeenCalled();
      p.win.innerWidth = 800;
      p.fire("backButton");
      expect(navigate).toHaveBeenCalledTimes(2);
      expect(goHome).toHaveBeenCalledTimes(1);
      p.win.innerWidth = 390;
      unregisterPractice();
      p.fire("backButton");
      expect(goHome).toHaveBeenCalledTimes(2);
      expect(navigate).toHaveBeenCalledTimes(2);
    } finally { dispose(); unregisterPractice(); unregisterShell(); }
  });

  it("dismisses the topmost visible modal; a disabled cancel or busy dialog consumes Back", () => {
    const p = fakePlatform();
    const underneath = fakeDialog();
    const hidden = fakeDialog(vi.fn(), false, true);
    const busy = fakeDialog(vi.fn(), false, false, true);
    const disabled = fakeDialog(vi.fn(), true);
    const native = fakeDialog();
    const doc = p.doc as unknown as Document;
    p.elements.set(modalSelector, [underneath.element, hidden.element]);
    p.elements.set("dialog[open]", [native.element]);
    expect(dismissMobileDialog(doc)).toBe(true);
    expect(native.click).toHaveBeenCalledTimes(1);
    expect(underneath.click).not.toHaveBeenCalled();
    p.elements.delete("dialog[open]");
    p.elements.set(modalSelector, [underneath.element, disabled.element, hidden.element]);
    expect(dismissMobileDialog(doc)).toBe(true);
    expect(disabled.click).not.toHaveBeenCalled();
    expect(underneath.click).not.toHaveBeenCalled();
    p.elements.set(modalSelector, [underneath.element, busy.element]);
    expect(dismissMobileDialog(doc)).toBe(true);
    expect(busy.click).not.toHaveBeenCalled();
    p.elements.delete(modalSelector);
    p.elements.set(repairSelector, [underneath.element]);
    expect(dismissMobileDialog(doc)).toBe(true);
    expect(underneath.click).toHaveBeenCalledTimes(1);
    p.elements.clear();
    expect(dismissMobileDialog(doc)).toBe(false);
  });

  it("consumes Back on a busy native card dialog rather than its underlying closing overlay", () => {
    const p = fakePlatform();
    const cancel = vi.fn();
    const dialog = fakeDialog(cancel, true, false, true);
    const underlying = fakeDialog();
    p.elements.set("dialog[open]", [dialog.element]);
    p.elements.set(modalSelector, [underlying.element]);
    const doc = p.doc as unknown as Document;
    expect(dismissMobileDialog(doc)).toBe(true);
    expect(cancel).not.toHaveBeenCalled();
    expect(underlying.click).not.toHaveBeenCalled();
    const ready = fakeDialog(cancel);
    p.elements.set("dialog[open]", [ready.element]);
    expect(dismissMobileDialog(doc)).toBe(true);
    expect(cancel).toHaveBeenCalledOnce();
    expect(underlying.click).not.toHaveBeenCalled();
  });

  it("dismisses Settings help before allowing Back to unwind Settings", () => {
    const p = fakePlatform();
    const dispatchEvent = vi.fn();
    p.elements.set("[data-settings-help-open]", [{ getClientRects: () => [1], closest: () => null, dispatchEvent }]);
    expect(dismissMobileDialog(p.doc as unknown as Document)).toBe(true);
    expect(dispatchEvent.mock.calls[0]?.[0].type).toBe("yapexam:settings-help-dismiss");
  });

  it("flushes drafts and releases voice on inactive transition, deduping visibility and native events", () => {
    const p = fakePlatform();
    const flushDrafts = vi.fn(async () => true);
    const stopStreaming = vi.fn(async () => {});
    const pauseEvent = vi.fn();
    p.win.addEventListener("yapexam:mobile-pause", pauseEvent);
    const unregister = registerMobilePaper({
      closePanel: () => false,
      pause: async () => { await Promise.all([stopStreaming(), flushDrafts()]); },
    });
    const dispose = installMobileLifecycle(p.app, p.keyboard);
    try {
      p.fire("appStateChange", { isActive: false });
      expect(flushDrafts).toHaveBeenCalledTimes(1);
      expect(stopStreaming).toHaveBeenCalledTimes(1);
      expect(pauseEvent).toHaveBeenCalledTimes(1);
      expect(isMobileAppActive()).toBe(false);
      p.doc.hidden = true;
      p.doc.dispatchEvent(new Event("visibilitychange"));
      p.fire("appStateChange", { isActive: false });
      expect(flushDrafts).toHaveBeenCalledTimes(1);
      p.fire("appStateChange", { isActive: true });
      expect(isMobileAppActive()).toBe(false);
      p.doc.hidden = false;
      p.doc.dispatchEvent(new Event("visibilitychange"));
      expect(isMobileAppActive()).toBe(true);
      p.doc.hidden = true;
      p.doc.dispatchEvent(new Event("visibilitychange"));
      expect(flushDrafts).toHaveBeenCalledTimes(2);
      expect(stopStreaming).toHaveBeenCalledTimes(2);
    } finally { dispose(); unregister(); }
  });

  it("uses native and visual viewport keyboard occlusion without double-counting adjustResize", async () => {
    const p = fakePlatform();
    const dispose = installMobileLifecycle(p.app, p.keyboard);
    const inset = () => p.style.get("--mobile-keyboard-inset");
    try {
      expect(mobileKeyboardInset(300, 600, 800, 100)).toBe(100);
      expect(inset()).toBe("0px");
      p.fire("keyboardWillShow", { keyboardHeight: 300 });
      expect(inset()).toBe("300px");
      p.win.innerHeight = 500;
      p.viewport.height = 500;
      p.win.dispatchEvent(new Event("resize"));
      expect(inset()).toBe("0px");
      p.fire("keyboardWillHide");
      p.win.innerHeight = 800;
      p.viewport.height = 800;
      p.win.dispatchEvent(new Event("resize"));
      p.viewport.height = 550;
      p.viewport.dispatchEvent(new Event("resize"));
      expect(inset()).toBe("250px");
      p.viewport.scale = 2;
      p.viewport.dispatchEvent(new Event("resize"));
      expect(inset()).toBe("0px");
    } finally { dispose(); }
    // Late native listener-registration promises are cleaned up too.
    await Promise.resolve();
    await Promise.resolve();
    expect(p.remove).toHaveBeenCalledTimes(4);
    expect(inset()).toBeUndefined();
  });

  it("does not touch native plugins on desktop", () => {
    const p = fakePlatform(false);
    const dispose = installMobileLifecycle(p.app, p.keyboard);
    expect(p.addListener).not.toHaveBeenCalled();
    dispose();
  });
});

it.each([false, true])("pauses the web paper on blur, hide or departure with mobile=%s", mobile => {
  const { doc, win } = fakePlatform(mobile);
  Object.assign(doc.documentElement.dataset, { platform: "web" });
  win.matchMedia = () => Object.assign(new EventTarget(), { matches: mobile });
  const dispose = installWebLifecycle();
  const pause = vi.fn();
  const event = vi.fn();
  win.addEventListener("yapexam:mobile-pause", event);
  const remove = registerMobilePaper({ closePanel: () => false, pause });
  try {
    win.dispatchEvent(new Event("blur"));
    expect(pause).toHaveBeenCalledOnce();
    win.dispatchEvent(new Event("focus"));
    doc.hidden = true;
    doc.dispatchEvent(new Event("visibilitychange"));
    win.dispatchEvent(new Event("pagehide"));
    expect(pause).toHaveBeenCalledTimes(2);
    expect(isMobileAppActive()).toBe(false);
    doc.hidden = false;
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(isMobileAppActive()).toBe(true);
    win.dispatchEvent(new Event("pagehide"));
    expect(pause).toHaveBeenCalledTimes(3);
    expect(event).toHaveBeenCalledTimes(3);
  } finally { remove(); dispose(); }
});
