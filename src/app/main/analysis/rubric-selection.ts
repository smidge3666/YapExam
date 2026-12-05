import type { Criterion } from "@shared/analysis.js";
import type { GradableUnit } from "@shared/gradable-unit.js";
import { resolveLabelledCount } from "./labelled-count.js";

// Pure printed-selection interpretation shared by pairing and the grader.
class UnsupportedSelection extends Error {}
function rubric(ok: unknown): asserts ok { if (!ok) throw new UnsupportedSelection(); }
const plain = (s: string) => s.replace(/<\/?[bu]>/g, "").trim();
export type Selection = { kind: "count"; limit: number; criterionIds?: string[] } | { kind: "marks" | "one_group"; limit: number } | null;

function labelledCount(instruction: string, criteria: Criterion[]): Selection {
  const resolved = resolveLabelledCount(instruction, criteria);
  rubric(resolved);
  return { kind: "count", ...resolved };
}

function parseSelection(unit: GradableUnit): { selection: Selection; groups: (string | null)[] } {
  const instruction = unit.selectionInstruction?.trim() ?? "";
  const groups = unit.criteria.map(() => null);
  if (unit.scoringRule === "sum_all") {
    // Unknown selection instructions cannot be silently treated as sum-all.
    rubric(!instruction || /^(?:all|semua)(?:\s+(?:points|criteria|isi))?$/iu.test(instruction) || parseLength(instruction));
    return { selection: null, groups };
  }
  if (unit.scoringRule === "any_k_of_n") {
    const m = /^(any|mana[- ]mana|max(?:imum)?|maks(?:imum)?)(?:\s+)(\d+|one|two|three|four|five|six|seven|eight|nine|ten|satu|dua|tiga|empat|lima|enam|tujuh|lapan|sembilan|sepuluh)(?:\s*[x×]\s*(\d+(?:\.\d+)?))?(?:\s+(?:marks?|markah|points?|isi))?$/iu.exec(instruction);
    if (!m) return { selection: labelledCount(instruction, unit.criteria), groups };
    const words = ["one two three four five six seven eight nine ten", "satu dua tiga empat lima enam tujuh lapan sembilan sepuluh"];
    const count = /^\d+$/.test(m[2]!) ? Number(m[2]) : Math.max(...words.map(w => w.split(" ").indexOf(m[2]!.toLowerCase()) + 1));
    rubric(Number.isSafeInteger(count) && count > 0);
    const kind = /^(?:max|maks)/i.test(m[1]!) ? "marks" : "count";
    if (m[3]) rubric(kind === "count" && unit.criteria.every(c => c.marks === Number(m[3])));
    return { selection: { kind, limit: count }, groups };
  }
  // Only explicit printed group labels permit deterministic branch/band validation.
  if (unit.scoringRule === "alternative_branches" || unit.scoringRule === "banded_rubric") {
    const branch = unit.scoringRule === "alternative_branches";
    const labels = unit.criteria.map(c => (branch ? /^(?:method|kaedah|cara|branch)\s+([\p{L}\d]+)\s*:/iu :
      /^(?:band|level|tahap|aras)\s+(\d+)\s*:/iu).exec(plain(c.text))?.[1]?.toLowerCase() ?? null);
    rubric(labels.every(Boolean) && new Set(labels).size >= 2 && (branch || new Set(labels).size === labels.length));
    rubric(!instruction || /^(?:one (?:method|branch|band|level)|any one|satu (?:kaedah|cara|tahap|aras))$/iu.test(instruction));
    return { selection: { kind: "one_group", limit: 1 }, groups: labels };
  }
  throw new UnsupportedSelection();
}

// Intentionally narrow printed syntax; never infer a deduction from a mark cap or schema hint.
export function parseLength(text: string) {
  const m = /^(?:maximum|max)\s+(\d+)\s+words?\s*[;,.]\s*deduct\s+(\d+(?:\.\d+)?)\s+marks?\.?$/iu.exec(text.trim()) ??
    /^maksimum\s+(\d+)\s+(?:patah\s+)?perkataan\s*[;,.]\s*tolak\s+(\d+(?:\.\d+)?)\s+markah\.?$/iu.exec(text.trim());
  if (!m) return null;
  const maxWords = Number(m[1]), marks = Number(m[2]);
  return Number.isSafeInteger(maxWords) && maxWords > 0 && Number.isFinite(marks) && marks > 0 ? { maxWords, marks } : null;
}

export function selectionFor(unit: GradableUnit) {
  try { return parseSelection(unit); } catch (e) { if (e instanceof UnsupportedSelection) return null; throw e; }
}
