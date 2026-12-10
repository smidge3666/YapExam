import type { ExtractionVersion, ManualQuestion, QuestionContent, QuestionRepairRecord, QuestionRead, SchemeRegion } from "@shared/analysis.js";
import type { GradableUnit } from "@shared/gradable-unit.js";
import type { ManifestDoc } from "./analysis-docs.js";
import { repairError, validatePieces } from "./manual-scheme.js";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { pageKeyFor } from "./run-manifest.js";

export function activeQuestionRepairs(manifest: ManifestDoc): Record<string, QuestionRepairRecord> {
  return Object.fromEntries(Object.entries(JSON.parse(JSON.stringify(manifest.questionRepairs ?? {})) as Record<string, QuestionRepairRecord>).filter(([, r]) =>
    r.runId === manifest.runId && r.questionSha256 === manifest.questionSha256 && r.schemeSha256 === manifest.schemeSha256));
}
export function normalizePrintedId(raw: unknown, extractionVersion: ExtractionVersion = 3): string {
  if (extractionVersion === 4) {
    if (typeof raw !== "string" || !raw.trim() || raw.length > 512 || Buffer.byteLength(raw) > 512 || /[\p{Cc}\p{Cs}]/u.test(raw))
      throw repairError("Enter one unambiguous printed question label.");
    return raw.trim();
  }
  if (typeof raw !== "string" || raw.length > 64) throw repairError("Enter one unambiguous printed question ID.");
  const value = /^([1-9]\d*)(?:[ \t]*\([ \t]*([a-z])[ \t]*\))?$/.exec(raw.trim().toLowerCase());
  if (!value) throw repairError("Enter one unambiguous printed question ID.");
  return value[1]! + (value[2] ? "(" + value[2] + ")" : "");
}
export const printedId = (u: GradableUnit) => u.printedUnitId ?? u.unitId.split("@")[0]!;
export function validateQuestionContent(raw: unknown, extractionVersion: ExtractionVersion = 3): QuestionContent {
  if (!raw || typeof raw !== "object") throw repairError("The selected area has no readable question.");
  const { printedUnitId, questionText, questionMarks } = raw as QuestionContent;
  if (extractionVersion === 4 && typeof questionMarks === "number" && !(Number.isSafeInteger(questionMarks) && questionMarks >= 0 && questionMarks <= 1000))
    throw repairError("Manual grading currently supports whole-number maxima from 0 to 1000 marks only.");
  if (typeof questionText !== "string" || !questionText.trim() || questionText.length > 128000 || Buffer.byteLength(questionText) > 512000 ||
      !(questionMarks === null || typeof questionMarks === "number" && Number.isSafeInteger(questionMarks) && questionMarks >= 0 && questionMarks <= 1000))
    throw repairError("Check the question Markdown and printed marks.");
  return { printedUnitId: normalizePrintedId(printedUnitId, extractionVersion), questionText, questionMarks };
}
export function parseQuestionReply(text: string, extractionVersion: ExtractionVersion = 3): Pick<ManualQuestion, "content" | "requiresVisualGrading" | "contextComplete"> {
  let raw: { units?: unknown[] };
  try { if (text.length > 512000) throw Error(); raw = JSON.parse(text); }
  catch { throw repairError("Vision did not return a readable question."); }
  if (!raw || !Array.isArray(raw.units)) throw repairError("Vision did not return a readable question.");
  if (raw.units.length > 1) throw repairError("Select one question at a time");
  const unit = raw.units[0] as Record<string, unknown> | undefined;
  if (!unit || typeof unit.requiresVisualGrading !== "boolean" || typeof unit.contextComplete !== "boolean")
    throw repairError("Vision could not establish the selected question. Read it again.");
  return { content: validateQuestionContent(unit, extractionVersion), requiresVisualGrading: unit.requiresVisualGrading, contextComplete: unit.contextComplete };
}
/** Manual answer spaces are geometry only. Never accept client-supplied source IDs or images. */
export function validateAnswerSpaceRegions(raw: unknown, manifest: ManifestDoc, units: readonly GradableUnit[], target: string | null): SchemeRegion[] {
  const message = "Select an answer space inside the analysed question pages.";
  if (!Array.isArray(raw) || raw.length > manifest.pageKeys.length) throw repairError(message);
  const occupied = units.filter(u => u.unitId !== target && (!u.structureReview || u.manualQuestion)).flatMap(u => [
    ...u.fragments, ...(u.answerSpaces ?? []), ...(u.stimulusSources ?? []),
    ...(u.manualQuestion?.answerSpaceRegions ?? []).map(r => ({ pageKey: pageKeyFor("question", r.pageNumber), box: r.box })),
    ...(u.manualQuestion?.stimulusRegions ?? []).map(r => ({ pageKey: pageKeyFor("question", r.pageNumber), box: r.box })),
  ]);
  return raw.map((p, i) => {
    if (!p || !Number.isSafeInteger(p.pageNumber) || p.pageNumber <= 0 ||
        !manifest.pageKeys.includes(pageKeyFor("question", p.pageNumber)) ||
        (i > 0 && p.pageNumber !== raw[i - 1].pageNumber + 1) ||
        !Array.isArray(p.box) || p.box.length !== 4 || !p.box.every(Number.isFinite)) throw repairError(message);
    const [x,y,w,h] = p.box as SchemeRegion["box"];
    if (x < 0 || y < 0 || w <= 0 || h <= 0 || x+w > 1.000000001 || y+h > 1.000000001) throw repairError(message);
    const box: SchemeRegion["box"] = [x,y,Math.min(w,1-x),Math.min(h,1-y)];
    if (box[2] <= 0 || box[3] <= 0) throw repairError(message);
    const pageKey = pageKeyFor("question", p.pageNumber);
    if (occupied.some(r => r.pageKey === pageKey && r.box &&
      Math.min(box[0]+box[2], r.box[0]+r.box[2])-Math.max(box[0],r.box[0]) > 1e-9 &&
      Math.min(box[1]+box[3], r.box[1]+r.box[3])-Math.max(box[1],r.box[1]) > 1e-9))
      throw repairError("The answer space overlaps another question's region.");
    return {pageNumber:p.pageNumber,box};
  });
}
export function questionRegions(request: QuestionRead, manifest: ManifestDoc, units: readonly GradableUnit[] = []): Pick<ManualQuestion, "regions" | "stimulusRegions" | "answerSpaceRegions"> {
  const regions = validatePieces(request.pieces, manifest, "question");
  const extra = request.stimulusPieces ?? [];
  if (!Array.isArray(extra)) throw repairError("Invalid stimulus selection.");
  const stimulusRegions = extra.length ? validatePieces(extra, manifest, "question") : [];
  if ([...request.pieces, ...extra].reduce((n, p) => n + p.bytes.byteLength, 0) > ANALYSIS_CONFIG.imageBytesCap)
    throw repairError("The selection is too large to read in one request. Select a smaller area.");
  const selected = request.answerSpaceRegions === undefined
    ? units.find(u => u.unitId === request.unitId)?.manualQuestion?.answerSpaceRegions
    : request.answerSpaceRegions;
  const answerSpaceRegions = selected === undefined ? undefined : validateAnswerSpaceRegions(selected, manifest, units, request.unitId);
  return { regions, stimulusRegions, ...(answerSpaceRegions === undefined ? {} : {answerSpaceRegions}) };
}
export function checkQuestionCollision(units: readonly GradableUnit[], id: string, target: string | null, extractionVersion: ExtractionVersion = 3) {
  // A v4 label describes an occurrence; only the opaque source identity identifies it.
  if (extractionVersion === 4) return;
  if (units.some(u => u.unitId !== target && !!u.questionText.trim() && printedId(u) === id))
    throw repairError(target === null ? "Question already exists — use Fix question on that question" : "The printed question ID is already in use.");
}

/** The printed label alone never establishes that a correction keeps the same scope. */
export function sameQuestionScope(unit: GradableUnit, correction: ManualQuestion): boolean {
  const key = (regions: readonly { pageKey: string; box?: SchemeRegion["box"] }[]) =>
    JSON.stringify(regions.map(r => [r.pageKey, r.box ?? null]));
  const regions = (r: readonly SchemeRegion[]) => r.map(p => ({ pageKey: pageKeyFor("question", p.pageNumber), box: p.box }));
  return printedId(unit) === correction.content.printedUnitId &&
    key(unit.manualQuestion ? regions(unit.manualQuestion.regions) : unit.fragments) === key(regions(correction.regions)) &&
    key(unit.manualQuestion ? regions(unit.manualQuestion.stimulusRegions) : unit.stimulusSources ?? []) === key(regions(correction.stimulusRegions)) &&
    (correction.answerSpaceRegions === undefined || key(unit.manualQuestion?.answerSpaceRegions !== undefined ? regions(unit.manualQuestion.answerSpaceRegions) : unit.answerSpaces ?? []) === key(regions(correction.answerSpaceRegions)));
}
