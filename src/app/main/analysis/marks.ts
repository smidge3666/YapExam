import type { ChildAllocation, MaximumSource, MaximumResolution, ResolvedMarks } from "@shared/analysis.js";
import type { GradableUnit } from "@shared/gradable-unit.js";

const mark = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 1000;

/** Resolve printed allocations independently of rubric wording. Never sum alternatives. */
export function resolveMarks(unit: GradableUnit): GradableUnit {
  const scope = unit.questionScope;
  const children: ChildAllocation[] = scope?.children ?? [];
  const known = children.filter(c => mark(c.maxMarks));
  const childSum = known.reduce((sum, child) => sum + child.maxMarks!, 0);
  const childrenMaximum = scope?.complete && scope.requirement === "required" &&
    children.length > 0 && known.length === children.length && new Set(children.map(c => c.label)).size === children.length &&
    !scope.conflictingChildren?.length && mark(childSum) ? childSum : null;
  // An open/partial question cannot establish a whole-unit allocation.
  const questionMaximum = unit.questionClosed !== false
    ? (mark(scope?.parentMaxMarks) ? scope.parentMaxMarks : !scope && mark(unit.questionMarks) ? unit.questionMarks : null)
    : null;
  const schemeMaximum = unit.rubric?.marks.schemeMaximum ?? null;
  const repaired = unit.manualScheme?.content.schemeMaxMarks ?? null;
  const manual = !!unit.manualScheme;
  const activeMaximum = manual ? repaired : schemeMaximum;
  const observations = [questionMaximum, activeMaximum, childrenMaximum].filter(mark);
  const conflict = (!manual && !!unit.schemeMaximumConflict) ||
    !!scope?.conflictingChildren?.length || !!scope?.conflictingParentMaxima?.length || new Set(observations).size > 1;
  const override = manual && unit.manualScheme?.confirmMaximumConflict === true && mark(repaired);
  const maximum = conflict && !override ? null : override ? repaired : observations[0] ?? null;
  const status = conflict && !override ? "conflict" : maximum === null ? "unknown" : "resolved";
  const source: MaximumSource = status !== "resolved" ? "unknown" : override ? "manual"
    : observations.length > 1 ? "agreement" : activeMaximum !== null ? manual ? "manual" : "scheme"
    : questionMaximum !== null ? "question" : "children";
  const resolution: MaximumResolution = { status, maximum, source, questionMaximum, schemeMaximum: manual ? repaired : schemeMaximum, childrenMaximum };
  const marks: ResolvedMarks = { ...resolution, children, shared: questionMaximum !== null && children.length > 1 && known.length === 0 };
  return { ...unit, marks, ...(unit.rubric ? { rubric: { ...unit.rubric, marks: resolution } } : {}) };
}
