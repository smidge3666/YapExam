import type { GradeRow, ResolvedMarks, StoredGrade } from "@shared/analysis.js";
import { correctnessOnly, type GradableUnit } from "@shared/gradable-unit.js";
import { E } from "@shared/errors.js";
import { GRADING_STRINGS, type AppLanguage } from "../i18n.js";

/** A recorded null is an unknown maximum; only omitted evidence is legacy. */
export function savedMaximum(grade: StoredGrade): number | null {
  return grade.effectiveMaximum === undefined ? grade.schemeMaxMarks : grade.effectiveMaximum;
}

export function choiceVerdict(result: NonNullable<StoredGrade["choiceResult"]>, language: AppLanguage): string {
  const correct = result.selected === result.correct;
  return language === "ms" ? correct ? "Betul" : "Salah" : correct ? "Correct" : "Incorrect";
}

export function savedScore(grade: StoredGrade, language: AppLanguage = "en"): string {
  if (grade.finalMarks === null) {
    return grade.choiceResult ? choiceVerdict(grade.choiceResult, language) : "—";
  }
  const max = savedMaximum(grade);
  return max === null ? String(grade.finalMarks) : `${grade.finalMarks}/${max}`;
}

export function allocationLine(marks: ResolvedMarks, language: AppLanguage): string {
  const t = GRADING_STRINGS[language];
  if (marks.source === "schema" && marks.maximum !== null)
    return (language === "ms" ? "Lalai skema" : "Schema default") + " · " + t.allocation(marks.maximum);
  if (marks.source === "practice") return language === "ms" ? "Pemarkahan latihan · 1 mata" : "Practice scoring · 1 point";
  const total = marks.status === "conflict" ? t.allocationConflict : marks.maximum === null ? t.allocationUnknown : t.allocation(marks.maximum);
  const children = marks.shared ? "" : marks.children.map(child => `${child.label} ${child.maxMarks ?? "—"}`).join(", ");
  const evidence = [marks.questionMaximum, marks.schemeMaximum, marks.childrenMaximum];
  const hasDisagreement = new Set(evidence.filter(value => value !== null)).size > 1;
  const showEvidence = marks.status === "conflict" || marks.source === "manual" && hasDisagreement;
  const observations = showEvidence ? [
    `${language === "ms" ? "Soalan" : "Question"}: ${marks.questionMaximum ?? "—"}`,
    `${language === "ms" ? "Skema" : "Scheme"}: ${marks.schemeMaximum ?? "—"}`,
    `${t.childrenMaximum}: ${marks.childrenMaximum ?? "—"}`,
  ].join(" · ") : "";
  return [total + (marks.shared && marks.maximum !== null ? ` ${t.shared}` : ""), marks.source === "manual" ? t.allocationManual : "", children, observations].filter(Boolean).join(" · ");
}

export function reviewCode(marks?: ResolvedMarks, row?: GradeRow) {
  if (row && (row.state === "ungraded" || row.state === "failed") &&
      (row.code === E.GRADE_REVIEW || row.code === E.GRADE_IMAGE || row.code === E.GRADE_MAXIMUM || row.code === E.GRADE_RUBRIC ||
       row.code === E.GRADE_IDENTITY || row.code === E.GRADE_FAMILY || row.code === E.GRADE_COVERAGE ||
       row.code === E.GRADE_GROUP || row.code === E.GRADE_SCOPE || row.code === E.GRADE_CHOICE)) return row.code;
  if (marks && marks.status !== "resolved") return E.GRADE_MAXIMUM;
  return null;
}

/** A grounded v4 question can still accept answers while its grading evidence
 * needs repair. Do not conflate this with a quarantined question identity. */
export function structuredGradingNeedsReview(unit: GradableUnit): boolean {
  return !!unit.structureReview || (!!unit.choice && !unit.choice.key) || ((unit.rubric?.contractVersion === 4 || !!unit.structureRevision) &&
    (unit.rubric?.completeness !== "complete" || (!correctnessOnly(unit) &&
      (unit.marks?.status !== "resolved" || !Number.isSafeInteger(unit.marks.maximum)))));
}

export function scopeLabel(scope: string | null | undefined, language: AppLanguage): string {
  const t = GRADING_STRINGS[language];
  return scope === "parent" ? t.scopeParent : scope === null ? t.scopeUnknown : scope === undefined ? t.scopeLegacy : scope;
}
