import type { Criterion } from "@shared/analysis.js";

// A printed suffix names a family of rows (e.g. 3P → P1, P2, ...), not a unit mark cap.
// Resolve it solely from the supplied IDs; never infer membership from row order or prose.
export function resolveLabelledCount(instruction: string, criteria: readonly Criterion[]): { limit: number; criterionIds: string[] } | null {
  const lines = instruction.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
  const parse = (line: string) => /^(?:any|mana[- ]mana)\s+(\d+)\s*([a-z])$/iu.exec(line);
  const first = parse(lines[0] ?? "");
  if (!first) return null;
  const limit = Number(first[1]), label = first[2]!.toUpperCase();
  if (!Number.isSafeInteger(limit) || limit <= 0 || !lines.every(line => {
    const m = parse(line);
    return m && Number(m[1]) === limit && m[2]!.toUpperCase() === label;
  })) return null;
  const criterionIds = criteria.map(c => c.id).filter(id => id.trim().toUpperCase().startsWith(label));
  if (criterionIds.length < limit || !criterionIds.every(id => /^[a-z][1-9]\d*$/iu.test(id)) ||
    new Set(criterionIds.map(id => id.toUpperCase())).size !== criterionIds.length) return null;
  return { limit, criterionIds };
}
