import { readStored, STORAGE_KEYS, writeStored } from "../storage.js";
import { isMobile } from "../mobile-lifecycle.js";
import { shortcutFromKey, type HoldShortcut } from "../voice/shortcut.js";

export type DrawingShortcuts = { pen: string; eraser: string };
export const DEFAULT_DRAWING_SHORTCUTS: DrawingShortcuts = { pen: "p", eraser: "e" };
export const DRAWING_KEYS = [..."abcdefghijklmnopqrstuvwxyz0123456789"];

export function voiceUsesDrawingKey(voice: HoldShortcut, key: string): boolean {
  // Only active bindings reserve keys; keep the saved Android mic binding untouched.
  return !isMobile() && voice.key.toLowerCase() === key && !voice.ctrlKey && !voice.altKey && !voice.shiftKey && !voice.metaKey;
}

export function resolveDrawingShortcuts(raw: unknown, voice: HoldShortcut): DrawingShortcuts {
  const value = raw && typeof raw === "object" ? raw as Partial<DrawingShortcuts> : {};
  const pick = (preferred: unknown, fallback: string, excluded?: string) =>
    [preferred, fallback, ...DRAWING_KEYS].find((key): key is string =>
      typeof key === "string" && DRAWING_KEYS.includes(key) && key !== excluded && !voiceUsesDrawingKey(voice, key))!;
  const pen = pick(value.pen, DEFAULT_DRAWING_SHORTCUTS.pen);
  return { pen, eraser: pick(value.eraser, DEFAULT_DRAWING_SHORTCUTS.eraser, pen) };
}

export function readDrawingShortcuts(voice: HoldShortcut): DrawingShortcuts {
  try { return resolveDrawingShortcuts(JSON.parse(readStored(STORAGE_KEYS.drawingShortcuts) ?? "null"), voice); }
  catch { return resolveDrawingShortcuts(null, voice); }
}

export function writeDrawingShortcuts(value: DrawingShortcuts): void {
  writeStored(STORAGE_KEYS.drawingShortcuts, JSON.stringify(value));
}

export function drawingAction(event: KeyboardEvent, bindings: DrawingShortcuts): "pen" | "eraser" | "undo" | null {
  const key = shortcutFromKey(event);
  if (typeof key === "string") return null;
  if (key.key === "z" && key.ctrlKey && !key.altKey && !key.shiftKey && !key.metaKey) return "undo";
  if (key.ctrlKey || key.altKey || key.shiftKey || key.metaKey) return null;
  return key.key === bindings.pen ? "pen" : key.key === bindings.eraser ? "eraser" : null;
}

export function drawingShortcutBlocked(event: KeyboardEvent, host: HTMLElement): boolean {
  if (event.defaultPrevented || host.closest("[inert]") || document.querySelector('[aria-modal="true"], dialog[open]')) return true;
  const target = event.target;
  if (!(target instanceof Element)) return false;
  const editable = target instanceof HTMLElement ? target : target.closest("[contenteditable]");
  return target.closest('input, textarea, select, [role="textbox"], [inert]') !== null ||
    editable instanceof HTMLElement && editable.isContentEditable;
}

export function paperOverlayOpen(): boolean {
  return !!document.querySelector('[aria-modal="true"], dialog[open], [role="menu"]:not([hidden]), [role="listbox"]:not([hidden]), .paper-session-options, .mobile-pdf-menu, .scheme-repair, .pdf-grade-feedback, .pdf-saved-answer');
}
