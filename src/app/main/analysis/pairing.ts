import type { PageAnalysis, PaperSlot } from "@shared/analysis.js";
import { emptyUnit, type GradableUnit } from "@shared/gradable-unit.js";
import type { PairingResult } from "@shared/pairing.js";

/** All inputs belong to one run. Never change a page when projecting a schema edit or retry. */
export function deriveAnalysis(
  runId: string,
  selected: Record<PaperSlot, readonly string[]>,
  pages: readonly PageAnalysis[],
) {
  const committed = pages
    .filter((p) => p.runId === runId && p.status === "committed" && selected[p.slot].includes(p.pageKey))
    .sort((a, b) => (a.slot === b.slot ? a.pageNumber - b.pageNumber : a.slot === "question" ? -1 : 1));
  const covered = new Set(committed.map((p) => p.pageKey));
  const missingPageKeys = [...selected.question, ...selected.scheme].filter((k) => !covered.has(k));
  const complete = selected.question.length > 0 && selected.scheme.length > 0 && !missingPageKeys.length;
  const groups = new Map<string, { unit: GradableUnit; tags: Partial<Record<PaperSlot, string>> }>();
  const parentTotalMarks: Record<string, number> = {};
  const families = new Set(
    committed.flatMap((p) =>
      p.units.flatMap((u) => (u.unitId.includes("(") ? [u.unitId.split("(")[0]!] : [])),
    ),
  );
  for (const p of committed)
    for (const part of p.units) {
      // A separate family-summary row is evidence, not a scheme-only graded question.
      if (
        p.slot === "scheme" &&
        part.trailingParentTotal !== null &&
        families.has(part.unitId) &&
        part.criteria.length === 0 &&
        part.schemeMaxMarks === null
      ) {
        parentTotalMarks[part.unitId] = part.trailingParentTotal;
        continue;
      }
      const group = groups.get(part.unitId) ?? {
        unit: { ...emptyUnit(part.unitId), runId },
        tags: {} as Partial<Record<PaperSlot, string>>,
      };
      groups.set(part.unitId, group);
      const { unit, tags } = group;
      if (!tags[p.slot] || tags[p.slot] === "unspecified") tags[p.slot] = p.sectionTag;
      if (p.slot === "question") {
        if (part.questionText) unit.questionText += (unit.questionText ? "\n" : "") + part.questionText;
        if (part.isContinuation && part.questionMarks !== null) {
          // The page task extracts only newly printed allocations on this fragment.
          unit.questionMarks = (unit.questionMarks ?? 0) + part.questionMarks;
        } else {
          unit.questionMarks ??= part.questionMarks;
        }
        if (part.box) {
          unit.box ??= part.box;
          unit.fragments.push({ pageKey: p.pageKey, box: part.box });
        }
      } else {
        (unit.schemePages ??= []).push(p.pageNumber);
        unit.schemeMaxMarks ??= part.schemeMaxMarks;
        if (part.trailingParentTotal !== null) {
          const root = part.unitId.split("(")[0]!;
          if (root === part.unitId) unit.schemeMaxMarks ??= part.trailingParentTotal;
          else parentTotalMarks[root] = part.trailingParentTotal;
        }
        if (unit.scoringRule === "unknown") unit.scoringRule = part.scoringRule;
        unit.selectionInstruction ??= part.selectionInstruction;
        unit.criteria.push(...part.criteria);
      }
    }
  const units = Array.from(groups.values(), ({ unit, tags }) => {
    unit.sectionTag = tags.question ?? tags.scheme ?? "unspecified";
    if (complete) {
      if (!tags.question) unit.driftFlags.push("scheme_only");
      else if (!tags.scheme) unit.driftFlags.push("question_only");
      else {
        if (
          unit.questionMarks !== null &&
          unit.schemeMaxMarks !== null &&
          unit.questionMarks !== unit.schemeMaxMarks
        )
          unit.driftFlags.push("mark_mismatch");
        if (tags.question !== "unspecified" && tags.scheme !== "unspecified" && tags.question !== tags.scheme)
          unit.driftFlags.push("section_mismatch");
      }
    }
    return unit;
  });
  const reasons = [...new Set(units.flatMap((u) => u.driftFlags))];
  const pairing: PairingResult = {
    status: !complete ? "unknown" : reasons.length ? "suspicious" : "paired",
    reasons,
    coverage: complete ? "complete" : covered.size ? "partial" : "none",
    missingPageKeys,
  };
  return { units, pairing, parentTotalMarks };
}
