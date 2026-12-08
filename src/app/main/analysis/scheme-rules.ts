import type { MarkItem } from "@shared/analysis.js";

/** Check only a literal dependency with one source definition per label. */
export function dependencySatisfied(schemeText: string, items: readonly MarkItem[]): boolean {
  const rule = /\b(M[1-9]\d*)\s*=\s*0\s+if\s+(M[1-9]\d*)\s*=\s*0\b/gi;
  const rules = [...schemeText.matchAll(rule)];
  for (const match of rules) {
    const dependent = match[1]!.toUpperCase();
    const prerequisite = match[2]!.toUpperCase();
    if (dependent === prerequisite) continue;
    const count = (label: string) => [...schemeText.matchAll(new RegExp(`\\b${label}\\b`, "gi"))].length;
    // One occurrence in the dependency itself, one in the printed scoring row.
    if (count(dependent) !== 2 || count(prerequisite) !== 2) continue;
    const target = items.filter(item => item.id.toUpperCase() === dependent);
    const source = items.filter(item => item.id.toUpperCase() === prerequisite);
    if (target.length !== 1 || source.length !== 1) continue;
    if (source[0]!.awardedMarks === 0 && target[0]!.awardedMarks > 0) return false;
  }
  return true;
}
