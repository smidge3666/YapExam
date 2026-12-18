import type { InsertDraftResult } from "@shared/plugin-sdk.js";

export function insertDraft(text: string, state: {
  choice: boolean; review: boolean; voice: boolean; ready: boolean; current: string;
  selection?: { selectionStart: number; selectionEnd: number } | null;
}, edit: (value: string) => void): InsertDraftResult {
  if (typeof text !== "string" || !text.trim()) return { ok: false, reason: "empty-text" };
  if (state.choice) return { ok: false, reason: "mcq-unit" };
  if (state.review) return { ok: false, reason: "structure-review" };
  if (state.voice) return { ok: false, reason: "voice-active" };
  if (!state.ready) return { ok: false, reason: "read-error" };
  const { current, selection } = state;
  edit(selection ? current.slice(0, selection.selectionStart) + text + current.slice(selection.selectionEnd) : current + text);
  return { ok: true };
}
