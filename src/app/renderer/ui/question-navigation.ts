import { readStored, STORAGE_KEYS, writeStored } from "../storage.js";
import { isMobile } from "../mobile-lifecycle.js";
import { currentAppLanguage } from "../i18n.js";
import { shortcutFromKey, type HoldShortcut } from "../voice/shortcut.js";
import { DRAWING_KEYS, voiceUsesDrawingKey, type DrawingShortcuts } from "./drawing-shortcuts.js";
import type { OverlayBox } from "../pdf/overlay-evidence.js";

export type QuestionShortcuts = { previous: string; next: string };
export const DEFAULT_QUESTION_SHORTCUTS: QuestionShortcuts = { previous: "w", next: "s" };
export const QUESTION_KEYS = [...DRAWING_KEYS, "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
const MALAY_ARROWS: Record<string, string> = { ArrowUp: "Anak panah atas", ArrowDown: "Anak panah bawah", ArrowLeft: "Anak panah kiri", ArrowRight: "Anak panah kanan" };
export const questionKeyLabel = (key: string) => key.startsWith("Arrow")
  ? currentAppLanguage() === "ms" ? MALAY_ARROWS[key] ?? key : key.slice(5) + " arrow"
  : key.toUpperCase();

export function questionKeyAvailable(key: string, voice: HoldShortcut, drawing: DrawingShortcuts): boolean {
  return QUESTION_KEYS.includes(key) && !voiceUsesDrawingKey(voice, key.toLowerCase()) && !Object.values(drawing).includes(key);
}

export function resolveQuestionShortcuts(raw: unknown, voice: HoldShortcut, drawing: DrawingShortcuts): QuestionShortcuts {
  const value = raw && typeof raw === "object" ? raw as Partial<QuestionShortcuts> : {};
  const pick = (preferred: unknown, fallback: string, excluded?: string) =>
    [preferred, fallback, ...QUESTION_KEYS].find((key): key is string =>
      typeof key === "string" && key !== excluded && questionKeyAvailable(key, voice, drawing))!;
  // Android preserves the inactive previous binding even when an active key overlaps it.
  if (isMobile()) {
    const previous = typeof value.previous === "string" && QUESTION_KEYS.includes(value.previous) ? value.previous : DEFAULT_QUESTION_SHORTCUTS.previous;
    return { previous, next: pick(value.next, DEFAULT_QUESTION_SHORTCUTS.next) };
  }
  const previous = pick(value.previous, DEFAULT_QUESTION_SHORTCUTS.previous);
  return { previous, next: pick(value.next, DEFAULT_QUESTION_SHORTCUTS.next, previous) };
}

export function readQuestionShortcuts(voice: HoldShortcut, drawing: DrawingShortcuts): QuestionShortcuts {
  try { return resolveQuestionShortcuts(JSON.parse(readStored(STORAGE_KEYS.questionShortcuts) ?? "null"), voice, drawing); }
  catch { return resolveQuestionShortcuts(null, voice, drawing); }
}

export function writeQuestionShortcuts(value: QuestionShortcuts): void {
  writeStored(STORAGE_KEYS.questionShortcuts, JSON.stringify(value));
}

/** Match only active shortcuts; an inactive previous binding must not shadow next on Android. */
export function questionAction(event: KeyboardEvent, bindings: QuestionShortcuts): keyof QuestionShortcuts | null {
  const key = shortcutFromKey(event);
  if (typeof key === "string" || key.ctrlKey || key.altKey || key.shiftKey || key.metaKey) return null;
  return !isMobile() && key.key === bindings.previous ? "previous" : key.key === bindings.next ? "next" : null;
}

/** Consume a matched shortcut even at a list boundary, except arrows in an open side pane. */
export function consumeQuestionShortcut(event: KeyboardEvent, bindings: QuestionShortcuts): keyof QuestionShortcuts | null {
  const action = questionAction(event, bindings);
  if (!action) return null;
  if (event.key.startsWith("Arrow") && event.target instanceof Element &&
      event.target.closest('.scheme-pane[data-open="true"], .controls-pane[data-open="true"]')) return null;
  event.preventDefault();
  return action;
}

export type QuestionTarget = { unitId: string; page: number; top: number };

/** Match the drawable prompt boxes, not detached answer areas or review-only regions. */
export function questionTargets(pages: ReadonlyMap<number, readonly OverlayBox[]>): QuestionTarget[] {
  const targets: QuestionTarget[] = [];
  const seen = new Set<string>();
  for (const [page, boxes] of [...pages].sort(([a], [b]) => a - b)) {
    for (const item of boxes) {
      if (!item.unitId || item.isAnswerSpace || item.reviewRegion || item.stimulusUnitIds || seen.has(item.unitId)) continue;
      seen.add(item.unitId);
      targets.push({ unitId: item.unitId, page, top: item.box[1] });
    }
  }
  return targets;
}

export function adjacentQuestion(targets: readonly QuestionTarget[], selected: string | null | undefined, direction: keyof QuestionShortcuts): QuestionTarget | undefined {
  const index = targets.findIndex(target => target.unitId === selected);
  if (index < 0) return direction === "next" ? targets[0] : undefined;
  return targets[index + (direction === "next" ? 1 : -1)];
}

/** Place the top of a revealed question at the viewer midpoint while still clearing any top toolbar. */
export function questionRevealTopOffset(viewportHeight: number, minTopOffset: number): number {
  return Math.max(minTopOffset, viewportHeight > 0 ? viewportHeight / 2 : 0);
}
