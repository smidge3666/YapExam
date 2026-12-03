import type { PaperSlot, VisionPage, PageUnit } from "@shared/analysis.js";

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
        box: question ? [0.1, 0.1, 0.4, 0.2] : null,
        questionText: question ? `${overrides.unitId ?? "1(a)"} State one cause.` : null,
        questionMarks: question ? 2 : null,
        schemeMaxMarks: question ? null : 2,
        trailingParentTotal: null,
        selectionInstruction: null,
        scoringRule: question ? "unknown" : "sum_all",
        criteria: question ? [] : [{ id: "C1", text: "<b>dua</b>", marks: 2 }],
        figureRefs: [],
        ...overrides,
      },
    ],
  };
}
