import { groupPlan } from "./rubric-capacity.js";
import type { ChildAllocation, MaximumSource } from "@shared/analysis.js";
import type { GradableUnit } from "@shared/gradable-unit.js";

/** The one marks projection used after choosing the active marking scheme.
 * Leave legacy units byte-compatible: their unscoped questionMarks never supplies a cap. */
export function resolveMarks(unit: GradableUnit): GradableUnit {
  const scope = unit.questionScope;
  const criteria = unit.markGroups ? groupPlan(unit)?.criteria ?? unit.criteria : unit.criteria;
  if (!scope && !criteria.some(c => c.scope !== undefined)) return unit;
  const children: ChildAllocation[] = scope?.children ?? [];
  const knownChildren = children.filter(c => c.maxMarks !== null);
  const derived = scope?.complete && scope.requirement === "required" && children.length > 0 && knownChildren.length === children.length
    ? knownChildren.reduce((sum, child) => sum + child.maxMarks!, 0) : null;
  const questionMaximum = scope?.parentMaxMarks ?? derived;
  const schemeMaximum = !unit.schemeMaximumConflict || unit.manualScheme ? unit.schemeMaxMarks : null;
  const maximum = schemeMaximum ?? questionMaximum;
  const source: MaximumSource = schemeMaximum !== null ? "scheme" : scope?.parentMaxMarks != null ? "question"
    : derived !== null ? "children" : "unknown";
  const shared = scope?.parentMaxMarks != null && children.length > 1 && knownChildren.length === 0;
  const labels = new Set(children.map(c => c.label));
  // A parent label is explicit, not a substitute for a missing child's row membership.
  const ambiguous = !!scope?.conflictingChildren?.length || (knownChildren.length > 0 && (
    criteria.some(c => c.scope == null || (c.scope !== "parent" && !labels.has(c.scope))) ||
    knownChildren.some(child => child.maxMarks! > 0 && !criteria.some(c => c.scope === child.label))
  ));
  const review = scope?.requirement === "optional" ? "choice"
    : ambiguous ? "scope" : null;
  return { ...unit, marks: { maximum, source, children, shared, review,
    ...(schemeMaximum !== null && questionMaximum !== null && schemeMaximum !== questionMaximum
      ? { questionMaximum, schemeMaximum } : {}) } };
}
