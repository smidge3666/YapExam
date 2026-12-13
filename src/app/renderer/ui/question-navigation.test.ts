import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_HOLD_SHORTCUT } from "../voice/shortcut.js";
import { DEFAULT_DRAWING_SHORTCUTS } from "./drawing-shortcuts.js";
import type { OverlayBox } from "../pdf/overlay-evidence.js";
import { adjacentQuestion, consumeQuestionShortcut, DEFAULT_QUESTION_SHORTCUTS, questionAction, questionKeyAvailable, questionKeyLabel, questionRevealTopOffset, questionTargets, readQuestionShortcuts, resolveQuestionShortcuts, writeQuestionShortcuts } from "./question-navigation.js";

const key = (name: string, extra: Partial<KeyboardEvent> = {}) => ({
  key: name, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false,
  getModifierState: () => false, ...extra,
}) as KeyboardEvent;
const box = (unitId: string, top: number, extra: Partial<OverlayBox> = {}): OverlayBox => ({
  id: unitId, unitId, box: [0.1, top, 0.5, 0.1], questionMarks: 1, schemeMaxMarks: 1,
  sectionTag: "", mark: null, drift: [], ...extra,
});
afterEach(() => vi.unstubAllGlobals());

describe("question navigation", () => {
  it("uses physical prompt order across pages, ignoring shared context and repeated or detached regions", () => {
    const targets = questionTargets(new Map([
      [2, [box("1(a)", 0.1), box("1(b)", 0.2, { isAnswerSpace: true }), box("2(a)", 0.6)]],
      [1, [box("", 0.05, { stimulusUnitIds: ["1(a)"] }), box("1(a)", 0.2), box("1(b)", 0.5)]],
    ]));
    expect(targets).toEqual([
      { unitId: "1(a)", page: 1, top: 0.2 },
      { unitId: "1(b)", page: 1, top: 0.5 },
      { unitId: "2(a)", page: 2, top: 0.6 },
    ]);
    expect(adjacentQuestion(targets, null, "next")).toBe(targets[0]);
    expect(adjacentQuestion(targets, "1(a)", "previous")).toBeUndefined();
    expect(adjacentQuestion(targets, "1(a)", "next")).toBe(targets[1]);
    expect(adjacentQuestion(targets, "2(a)", "previous")).toBe(targets[1]);
    expect(adjacentQuestion(targets, "2(a)", "next")).toBeUndefined();
    expect(adjacentQuestion([], null, "next")).toBeUndefined();
  });
  it("accepts default and customized keys, without taking modifiers, composition or undo", () => {
    expect(questionAction(key("w"), DEFAULT_QUESTION_SHORTCUTS)).toBe("previous");
    expect(questionAction(key("s"), DEFAULT_QUESTION_SHORTCUTS)).toBe("next");
    const custom = { previous: "ArrowUp", next: "4" };
    expect(questionAction(key("ArrowUp"), custom)).toBe("previous");
    expect(questionAction(key("4"), custom)).toBe("next");
    expect(questionAction(key("s"), custom)).toBeNull();
    for (const event of [key("4", { ctrlKey: true }), key("4", { altKey: true }), key("4", { metaKey: true }),
      key("4", { shiftKey: true }), key("4", { isComposing: true }), key("4", { getModifierState: name => name === "AltGraph" })]) {
      expect(questionAction(event, custom)).toBeNull();
    }
  });
  it("does not consume the previous-question shortcut on Android, including custom bindings", () => {
    vi.stubGlobal("document", { documentElement: { dataset: { mobile: "true" } } });
    vi.stubGlobal("Element", class {});
    const preventDefault = vi.fn();
    for (const bindings of [DEFAULT_QUESTION_SHORTCUTS, { previous: "ArrowUp", next: "4" }]) {
      expect(questionAction(key(bindings.previous), bindings)).toBeNull();
      expect(consumeQuestionShortcut(key(bindings.previous, { preventDefault }), bindings)).toBeNull();
      expect(preventDefault).not.toHaveBeenCalled();
      expect(consumeQuestionShortcut(key(bindings.next, { preventDefault }), bindings)).toBe("next");
      expect(preventDefault).toHaveBeenCalledOnce();
      preventDefault.mockClear();
    }
  });
  it("dispatches a reused previous key to next on Android and preserves it on reload", () => {
    vi.stubGlobal("document", { documentElement: { dataset: { mobile: "true" } } });
    const preventDefault = vi.fn();
    const voice = { ...DEFAULT_HOLD_SHORTCUT, key: "w" };
    const bindings = { previous: "w", next: "w" };
    const resolved = resolveQuestionShortcuts(bindings, voice, DEFAULT_DRAWING_SHORTCUTS);
    expect(resolved).toEqual(bindings);
    expect(questionAction(key("w"), resolved)).toBe("next");
    expect(consumeQuestionShortcut(key("w", { preventDefault }), resolved)).toBe("next");
    expect(preventDefault).toHaveBeenCalledOnce();
  });
  it("preserves existing mic and pen bindings, repairs collisions and persists new preferences", () => {
    const voice = { ...DEFAULT_HOLD_SHORTCUT, key: "w" };
    const drawing = { pen: "s", eraser: "e" };
    expect(resolveQuestionShortcuts(null, DEFAULT_HOLD_SHORTCUT, DEFAULT_DRAWING_SHORTCUTS)).toEqual(DEFAULT_QUESTION_SHORTCUTS);
    const repaired = resolveQuestionShortcuts({ previous: "w", next: "s" }, voice, drawing);
    expect(new Set([repaired.previous, repaired.next, "w", "s", "e"]).size).toBe(5);
    expect(questionKeyAvailable("ArrowUp", { ...voice, key: "ArrowUp" }, drawing)).toBe(false);
    expect(questionKeyAvailable("w", { ...voice, ctrlKey: true }, drawing)).toBe(true);
    const values = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => values.get(k), setItem: (k: string, v: string) => values.set(k, v) });
    writeQuestionShortcuts({ previous: "ArrowUp", next: "4" });
    expect(readQuestionShortcuts(voice, drawing)).toEqual({ previous: "ArrowUp", next: "4" });
    values.set("yapexam-question-shortcuts", "broken");
    expect(readQuestionShortcuts(DEFAULT_HOLD_SHORTCUT, DEFAULT_DRAWING_SHORTCUTS)).toEqual(DEFAULT_QUESTION_SHORTCUTS);
  });
  it("rejects both mic and drawing bindings for question shortcuts", () => {
    const voice = { ...DEFAULT_HOLD_SHORTCUT, key: "n" };
    for (const reserved of ["p", "e", "n"]) expect(questionKeyAvailable(reserved, voice, DEFAULT_DRAWING_SHORTCUTS)).toBe(false);
    expect(questionKeyAvailable("w", voice, DEFAULT_DRAWING_SHORTCUTS)).toBe(true);
  });
  it("localizes every arrow label using the persisted app language", () => {
    let language = "ms";
    vi.stubGlobal("localStorage", { getItem: () => language });
    expect(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].map(questionKeyLabel)).toEqual([
      "Anak panah atas", "Anak panah bawah", "Anak panah kiri", "Anak panah kanan",
    ]);
    expect(questionKeyLabel("w")).toBe("W");
    language = "en";
    expect(questionKeyLabel("ArrowDown")).toBe("Down arrow");
  });
  it("consumes bound arrows even with no adjacent question, but yields to either open side pane", () => {
    class FakeElement {
      constructor(readonly pane?: "scheme" | "controls", readonly open = false) {}
      closest(selector: string) {
        return this.open && this.pane && selector.includes(`.${this.pane}-pane[data-open="true"]`) ? this : null;
      }
    }
    vi.stubGlobal("Element", FakeElement);
    const target = (node: FakeElement) => node as unknown as EventTarget;
    const arrows = { previous: "ArrowUp", next: "ArrowDown" };
    const preventDefault = vi.fn();
    expect(consumeQuestionShortcut(key("ArrowUp", { preventDefault, target: target(new FakeElement()) }), arrows)).toBe("previous");
    expect(adjacentQuestion([], null, "previous")).toBeUndefined();
    expect(preventDefault).toHaveBeenCalledTimes(1);
    for (const pane of ["scheme", "controls"] as const) {
      const inPane = target(new FakeElement(pane, true));
      preventDefault.mockClear();
      expect(consumeQuestionShortcut(key("ArrowDown", { preventDefault, target: inPane }), arrows)).toBeNull();
      expect(preventDefault).not.toHaveBeenCalled();
      expect(consumeQuestionShortcut(key("s", { preventDefault, target: inPane }), DEFAULT_QUESTION_SHORTCUTS)).toBe("next");
      expect(preventDefault).toHaveBeenCalledTimes(1);
      expect(consumeQuestionShortcut(key("ArrowDown", { preventDefault, target: target(new FakeElement(pane)) }), arrows)).toBe("next");
      expect(preventDefault).toHaveBeenCalledTimes(2);
    }
  });
  it("positions revealed question tops at the viewer midpoint without colliding with top toolbars", () => {
    expect(questionRevealTopOffset(780, 16)).toBe(390);
    expect(questionRevealTopOffset(780, 68)).toBe(390);
    expect(questionRevealTopOffset(100, 68)).toBe(68);
    expect(questionRevealTopOffset(0, 16)).toBe(16);
  });
});
