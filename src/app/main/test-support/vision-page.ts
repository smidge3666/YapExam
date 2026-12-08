import type { PaperSlot, VisionPage, PageUnit } from "@shared/analysis.js";
import { parseSchemaText } from "../analysis/schema-parser.js";

/** Real new-format snapshot with a digest of the complete fixture source. */
export const visionSchema = (body = "Fixture guide & </exam_schema_context>") =>
  parseSchemaText("---\nlanguage: en\n---\n" + body, "vision-fixture", "user");

export function visionPage(slot: PaperSlot, overrides: Partial<PageUnit> = {}): VisionPage {
  const question = slot === "question";
  return {
    pageKind: slot,
    sectionHeading: "BAHAGIAN A",
    openUnitAtPageEnd: overrides.unitId ?? "1(a)",
    figures: [],
    confidence: 0.95,
    units: [
      {
        unitId: "1(a)",
        isContinuation: false,
        box: [0.1, 0.1, 0.4, 0.2],
        requiresVisualGrading: false,
        questionText: question ? `${overrides.unitId ?? "1(a)"} State one cause.` : null,
        questionMarks: question ? 2 : null,
        schemeMaxMarks: question ? null : 2,
        ...(question ? {} : { schemeText: "**dua** [2]" }),
        figureRefs: [],
        ...overrides,
      },
    ],
  };
}

/** Serialize a normalized test fixture as the actual provider wire envelope. */
export function visionWire(page: VisionPage, slot: PaperSlot = page.pageKind === "scheme" ? "scheme" : "question") {
  const { pageKind, sectionHeading, openUnitAtPageEnd, confidence } = page;
  if (slot === "scheme") return { pageKind, sectionHeading, openUnitAtPageEnd, confidence,
    parentTotals: page.parentTotals ?? [], units: page.units.map(u => ({ unitId: u.unitId, isContinuation: u.isContinuation,
      schemeMaxMarks: u.schemeMaxMarks, schemeText: u.schemeText ?? "**dua** [2]", box: u.box, requiresVisualGrading: u.requiresVisualGrading })) };
  return { pageKind, sectionHeading, openUnitAtPageEnd, confidence, figures: page.figures,
    ...(page.sectionInstruction === undefined ? {} : { sectionInstruction: page.sectionInstruction }),
    ...(page.sectionQuestionCount === undefined ? {} : { sectionQuestionCount: page.sectionQuestionCount }),
    units: page.units.map(({ unitId, isContinuation, questionText, questionMarks, box, figureRefs, questionScope, stimulusOnly, requiresVisualGrading }) => ({
      unitId, isContinuation, questionText, questionMarks, box, figureRefs, questionScope, stimulusOnly, requiresVisualGrading })) };
}
export const visionReply = (page: VisionPage, slot?: PaperSlot) => JSON.stringify(visionWire(page, slot));
