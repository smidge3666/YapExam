import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_HOLD_SHORTCUT } from "../voice/shortcut.js";
import { DEFAULT_DRAWING_SHORTCUTS } from "./drawing-shortcuts.js";
import type { OverlayBox } from "../pdf/overlay-evidence.js";
import { adjacentQuestion, DEFAULT_QUESTION_SHORTCUTS, questionAction, questionKeyAvailable, questionTargets, readQuestionShortcuts, resolveQuestionShortcuts, writeQuestionShortcuts } from "./question-navigation.js";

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
});
