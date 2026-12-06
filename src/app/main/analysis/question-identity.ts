import type { PageUnit } from "@shared/analysis.js";

export function isChildLabel(value: unknown): value is string {
  return typeof value === "string" && /^\((?=[ivxlcdm]+\))m{0,3}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})\)$/.test(value);
}

// Only a printed, leading task label is evidence. A bare ID, caption, or number
// mentioned inside the task is not. Strip the label before comparing two bodies.
function heading(part: PageUnit) {
  const sibling = part.unitId.match(/\([a-z]\)$/)?.[0];
  if (!sibling) return null;
  let text = (part.questionText ?? "").trim();
  if (text.startsWith(part.unitId)) text = text.slice(part.unitId.length);
  else if (text.startsWith(sibling)) text = text.slice(sibling.length);
  else if (!part.questionScope?.children.some(c => text.startsWith(c.label))) {
    // A shared stem/figure can precede the actual printed task. Recover only a
    // unique explicitly lettered Roman heading whose local scope and marks agree.
    const children = part.questionScope?.children;
    if (children?.length !== 1 || children[0]!.maxMarks !== part.questionMarks) return null;
    const matching = text.split(/\r?\n/u).map(line => line.trim()).filter(line =>
      [part.unitId, sibling].some(prefix => line.startsWith(prefix) &&
        line.slice(prefix.length).trimStart().startsWith(children[0]!.label)));
    if (matching.length !== 1) return null;
    text = matching[0]!;
    text = text.startsWith(part.unitId) ? text.slice(part.unitId.length) : text.slice(sibling.length);
  }
  const child = /^\s*(\([ivxlcdm]+\))/.exec(text);
  const body = text.slice(child?.[0].length ?? 0).replace(/<figure[^>]*>/g, "").replace(/\s+/gu, " ").trim().toLowerCase();
  return body ? { roman: child?.[1], body } : null;
}

/** A missing open hint cannot override independently printed, scoped sequential
 * Roman children. Unlike legacy repeatedTask, require scope on both sides here. */
export function scopedRomanContinuation(left: PageUnit, right: PageUnit): boolean {
  return !!left.questionScope && !!right.questionScope &&
    repeatedTask(left, right, false) === "roman_fragment" &&
    left.questionScope.children.length === 1 && right.questionScope.children.length === 1;
}
const roman = (s: string) => {
  const values: Record<string,number> = { i:1, v:5, x:10, l:50, c:100, d:500, m:1000 };
  const digits = [...s.slice(1,-1)].map(c => values[c]!);
  return digits.reduce((n,v,i) => n + (v < (digits[i+1] ?? 0) ? -v : v), 0);
};

export function repeatedTask(left: PageUnit, right: PageUnit, samePage: boolean): PageUnit["identityEvidence"] {
  if (left.unitId !== right.unitId || right.questionMarks === null || left.questionMarks === null || !left.box || !right.box) return;
  const a = heading(left), b = heading(right);
  if (!a || !b || a.body === b.body) return;
  if (samePage && left.box[1] + left.box[3] > right.box[1] + 0.00001) return;
  if (a.roman && b.roman) {
    if (![a.roman,b.roman].every(isChildLabel)) return;
    if (roman(b.roman) === roman(a.roman) + 1 && [left,right].every((p,i) => {
      const children = p.questionScope?.children;
      return !children || children.length === 1 && children[0]!.label === [a,b][i]!.roman && children[0]!.maxMarks === p.questionMarks;
    })) return "roman_fragment";
    if (a.roman === b.roman) return "roman_collision";
    return;
  }
  if (!b.roman && !right.isContinuation) return "new_occurrence";
}

export function repeatedChildTasks(part: PageUnit) {
  const children = part.questionScope?.children ?? [];
  const lines = (part.questionText ?? "").split(/\r?\n/);
  return children.some((child,i) => children.slice(0,i).some(c => c.label === child.label) &&
    (new Set(lines.map(line => line.trim()).filter(line => line.startsWith(child.label))).size > 1 ||
     children.some(c => c.label === child.label && c.maxMarks !== null && child.maxMarks !== null && c.maxMarks !== child.maxMarks)));
}
