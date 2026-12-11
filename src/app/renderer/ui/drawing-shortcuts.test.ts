import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_HOLD_SHORTCUT, isDrawingUndoShortcut, readHoldShortcut } from "../voice/shortcut.js";
import { DEFAULT_DRAWING_SHORTCUTS, drawingAction, drawingShortcutBlocked, readDrawingShortcuts, resolveDrawingShortcuts, voiceUsesDrawingKey, writeDrawingShortcuts } from "./drawing-shortcuts.js";

const key = (name: string, extra: Partial<KeyboardEvent> = {}) => ({ key: name, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, getModifierState: () => false, ...extra }) as KeyboardEvent;
afterEach(() => vi.unstubAllGlobals());

describe("drawing shortcuts", () => {
  it("matches the configured tools and fixed Ctrl+Z without consuming native chords or composition", () => {
    const bindings = { pen: "4", eraser: "r" };
    expect(drawingAction(key("4"), bindings)).toBe("pen");
    expect(drawingAction(key("r"), bindings)).toBe("eraser");
    expect(drawingAction(key("p"), bindings)).toBeNull();
    expect(drawingAction(key("z", { ctrlKey: true }), bindings)).toBe("undo");
    for (const e of [key("r", { ctrlKey: true }), key("r", { altKey: true }), key("r", { shiftKey: true }), key("z", { metaKey: true }), key("z", { ctrlKey: true, shiftKey: true }), key("4", { isComposing: true }), key("4", { getModifierState: name => name === "AltGraph" })]) {
      expect(drawingAction(e, bindings)).toBeNull();
    }
  });
  it("repairs duplicate or invalid persisted keys without stealing an existing voice shortcut", () => {
    expect(resolveDrawingShortcuts(null, DEFAULT_HOLD_SHORTCUT)).toEqual(DEFAULT_DRAWING_SHORTCUTS);
    expect(resolveDrawingShortcuts({ pen: "p", eraser: "p" }, DEFAULT_HOLD_SHORTCUT)).toEqual(DEFAULT_DRAWING_SHORTCUTS);
    const voice = { ...DEFAULT_HOLD_SHORTCUT, key: "p" };
    const resolved = resolveDrawingShortcuts({ pen: "p", eraser: "Escape" }, voice);
    expect(resolved.pen).not.toBe("p");
    expect(resolved.eraser).not.toBe(resolved.pen);
    expect(voiceUsesDrawingKey(voice, "p")).toBe(true);
    expect(voiceUsesDrawingKey({ ...voice, ctrlKey: true }, "p")).toBe(false);
    expect(isDrawingUndoShortcut({ ...voice, key: "z", ctrlKey: true })).toBe(true);
    expect(isDrawingUndoShortcut({ ...voice, key: "z", ctrlKey: true, shiftKey: true })).toBe(false);
  });
  it("persists custom keys, handles corrupt data and reserves legacy voice Ctrl+Z", () => {
    const values = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => values.get(k), setItem: (k: string, v: string) => values.set(k, v) });
    writeDrawingShortcuts({ pen: "7", eraser: "f" });
    expect(readDrawingShortcuts(DEFAULT_HOLD_SHORTCUT)).toEqual({ pen: "7", eraser: "f" });
    values.set("yapexam-drawing-shortcuts", "broken");
    expect(readDrawingShortcuts(DEFAULT_HOLD_SHORTCUT)).toEqual(DEFAULT_DRAWING_SHORTCUTS);
    values.set("yapexam-hold-shortcut", JSON.stringify({ ...DEFAULT_HOLD_SHORTCUT, key: "z", ctrlKey: true }));
    expect(readHoldShortcut()).toEqual(DEFAULT_HOLD_SHORTCUT);
  });
  it("leaves events to editors, modal dialogs and prevented or inert surfaces", () => {
    class FakeElement {
      constructor(readonly match = false, readonly isContentEditable = false) {}
      closest() { return this.match ? this : null; }
    }
    vi.stubGlobal("Element", FakeElement);
    vi.stubGlobal("HTMLElement", FakeElement);
    let modal: string | null = null;
    vi.stubGlobal("document", { querySelector: (selector: string) => modal && selector.split(",").map(part => part.trim()).includes(modal) ? {} : null });
    const host = new FakeElement() as unknown as HTMLElement;
    const target = (match: boolean, editable = false) => new FakeElement(match, editable) as unknown as EventTarget;
    expect(drawingShortcutBlocked(key("p", { target: target(false) }), host)).toBe(false);
    expect(drawingShortcutBlocked(key("p", { target: target(true) }), host)).toBe(true);
    expect(drawingShortcutBlocked(key("p", { target: target(false, true) }), host)).toBe(true);
    expect(drawingShortcutBlocked(key("p", { defaultPrevented: true }), host)).toBe(true);
    expect(drawingShortcutBlocked(key("p"), new FakeElement(true) as unknown as HTMLElement)).toBe(true);
    modal = '[aria-modal="true"]';
    expect(drawingShortcutBlocked(key("p"), host)).toBe(true);
    modal = 'dialog[open]';
    expect(drawingShortcutBlocked(key("p"), host)).toBe(true);
  });
});
