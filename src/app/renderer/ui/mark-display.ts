import type { GradeRow, ResolvedMarks, StoredGrade } from "@shared/analysis.js";
import { E } from "@shared/errors.js";
import { APP_STRINGS, GRADING_STRINGS, type AppLanguage } from "../i18n.js";

/** A recorded null is an unknown maximum; only omitted evidence is legacy. */
export function savedMaximum(grade: StoredGrade): number | null {
  return grade.effectiveMaximum === undefined ? grade.schemeMaxMarks : grade.effectiveMaximum;
}

export function savedScore(grade: StoredGrade): string {
  const max = savedMaximum(grade);
  return max === null ? String(grade.finalMarks) : `${grade.finalMarks}/${max}`;
}

export function allocationLine(marks: ResolvedMarks, language: AppLanguage): string {
  const t = GRADING_STRINGS[language];
  const total = marks.maximum === null ? t.allocationUnknown : t.allocation(marks.maximum);
  const children = marks.shared ? "" : marks.children.map(child => `${child.label} ${child.maxMarks ?? "—"}`).join(", ");
  const disagreement = marks.questionMaximum !== undefined && marks.schemeMaximum !== undefined
    ? APP_STRINGS[language]["overlay.markMismatch"](marks.questionMaximum, marks.schemeMaximum) : "";
  return [total + (marks.shared && marks.maximum !== null ? ` ${t.shared}` : ""), children, disagreement].filter(Boolean).join(" · ");
}

export function reviewCode(marks?: ResolvedMarks, row?: GradeRow) {
  if (row?.state === "ungraded" && (row.code === E.GRADE_COVERAGE || row.code === E.GRADE_GROUP || row.code === E.GRADE_IDENTITY || row.code === E.GRADE_FAMILY || row.code === E.GRADE_RUBRIC)) return row.code;
  if (marks?.review === "scope" || row?.state === "ungraded" && row.code === E.GRADE_SCOPE) return E.GRADE_SCOPE;
  if (marks?.review === "choice" || row?.state === "ungraded" && row.code === E.GRADE_CHOICE) return E.GRADE_CHOICE;
  return null;
}

export function scopeLabel(scope: string | null | undefined, language: AppLanguage): string {
  const t = GRADING_STRINGS[language];
  return scope === "parent" ? t.scopeParent : scope === null ? t.scopeUnknown : scope === undefined ? t.scopeLegacy : scope;
}
