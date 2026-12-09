import type { ManualQuestion, QuestionContent, QuestionRepairRecord, QuestionRead, SchemeRegion } from "@shared/analysis.js";
import type { GradableUnit } from "@shared/gradable-unit.js";
import type { ManifestDoc } from "./analysis-docs.js";
import { repairError, validatePieces } from "./manual-scheme.js";
import { ANALYSIS_CONFIG } from "./analysis-config.js";

export function activeQuestionRepairs(manifest: ManifestDoc): Record<string, QuestionRepairRecord> {
  return Object.fromEntries(Object.entries(JSON.parse(JSON.stringify(manifest.questionRepairs ?? {})) as Record<string, QuestionRepairRecord>).filter(([, r]) =>
    r.runId === manifest.runId && r.questionSha256 === manifest.questionSha256 && r.schemeSha256 === manifest.schemeSha256));
}
export function normalizePrintedId(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > 64) throw repairError("Enter one unambiguous printed question ID.");
  const value = /^([1-9]\d*)(?:[ \t]*\([ \t]*([a-z])[ \t]*\))?$/.exec(raw.trim().toLowerCase());
  if (!value) throw repairError("Enter one unambiguous printed question ID.");
  return value[1]! + (value[2] ? "(" + value[2] + ")" : "");
}
export const printedId = (u: GradableUnit) => u.printedUnitId ?? u.unitId.split("@")[0]!;
export function validateQuestionContent(raw: unknown): QuestionContent {
  if (!raw || typeof raw !== "object") throw repairError("The selected area has no readable question.");
  const { printedUnitId, questionText, questionMarks } = raw as QuestionContent;
  if (typeof questionText !== "string" || !questionText.trim() || questionText.length > 128000 || Buffer.byteLength(questionText) > 512000 ||
      !(questionMarks === null || typeof questionMarks === "number" && Number.isSafeInteger(questionMarks) && questionMarks >= 0 && questionMarks <= 1000))
    throw repairError("Check the question Markdown and printed marks.");
  return { printedUnitId: normalizePrintedId(printedUnitId), questionText, questionMarks };
}
export function parseQuestionReply(text: string): Pick<ManualQuestion, "content" | "requiresVisualGrading" | "contextComplete"> {
  let raw: { units?: unknown[] };
  try { if (text.length > 512000) throw Error(); raw = JSON.parse(text); }
  catch { throw repairError("Vision did not return a readable question."); }
  if (!raw || !Array.isArray(raw.units)) throw repairError("Vision did not return a readable question.");
  if (raw.units.length > 1) throw repairError("Select one question at a time");
  const unit = raw.units[0] as Record<string, unknown> | undefined;
  if (!unit || typeof unit.requiresVisualGrading !== "boolean" || typeof unit.contextComplete !== "boolean")
    throw repairError("Vision could not establish the selected question. Read it again.");
  return { content: validateQuestionContent(unit), requiresVisualGrading: unit.requiresVisualGrading, contextComplete: unit.contextComplete };
}
export function questionRegions(request: QuestionRead, manifest: ManifestDoc): { regions: SchemeRegion[]; stimulusRegions: SchemeRegion[] } {
  const regions = validatePieces(request.pieces, manifest, "question");
  const extra = request.stimulusPieces ?? [];
  if (!Array.isArray(extra)) throw repairError("Invalid stimulus selection.");
  const stimulusRegions = extra.length ? validatePieces(extra, manifest, "question") : [];
  if ([...request.pieces, ...extra].reduce((n, p) => n + p.bytes.byteLength, 0) > ANALYSIS_CONFIG.imageBytesCap)
    throw repairError("The selection is too large to read in one request. Select a smaller area.");
  return { regions, stimulusRegions };
}
export function checkQuestionCollision(units: readonly GradableUnit[], id: string, target: string | null) {
  if (units.some(u => u.unitId !== target && !!u.questionText.trim() && printedId(u) === id))
    throw repairError(target === null ? "Question already exists — use Fix question on that question" : "The printed question ID is already in use.");
}
