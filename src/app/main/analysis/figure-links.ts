import type { Figure } from "@shared/analysis.js";

export function inlineFigureIds(text: string): string[] | null {
  const ids = [...text.matchAll(/<figure id="([^"<>]+)"\s*\/>/g)].map(m => m[1]!);
  return ids.length === (text.match(/<figure\b/g) ?? []).length ? ids : null;
}

/** Page-local identity, shared by Vision validation and committed grading reads. */
export function orderedFigureIds(text: string, refs: readonly string[], figures: ReadonlyMap<string, Figure>): string[] | null {
  const placed = inlineFigureIds(text);
  if (!placed || new Set(refs).size !== refs.length || placed.some(id => !refs.includes(id)) ||
      refs.some(id => !figures.has(id) || !placed.includes(id) && figures.get(id)?.sharedAcrossUnits !== true)) return null;
  return [...new Set([...placed, ...refs])];
}
