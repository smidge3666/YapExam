import type { Box } from "./analysis.js";
import type { GradableUnit } from "./gradable-unit.js";
import type { DraftInkFragment } from "./voice.js";

export const ANSWER_SHEET_SOURCE_ID = "answer-sheet";
export const ANSWER_SHEET_WIDTH = 1200;
export const ANSWER_SHEET_HEIGHT = 1600;
export const ANSWER_SHEET_BOX: Box = [0, 0, 1, 1];

export function answerSheetFragment(unitId: string): DraftInkFragment {
  return {
    unitId,
    pageNumber: 0,
    sourceId: ANSWER_SHEET_SOURCE_ID,
    box: [0, 0, 1, 1],
    width: ANSWER_SHEET_WIDTH,
    height: ANSWER_SHEET_HEIGHT,
    trimTrailing: true,
  };
}

export function isAnswerSheetFragment(fragment: DraftInkFragment): boolean {
  return fragment.pageNumber === 0 &&
    fragment.sourceId === ANSWER_SHEET_SOURCE_ID &&
    fragment.width === ANSWER_SHEET_WIDTH &&
    fragment.height === ANSWER_SHEET_HEIGHT &&
    sameUnitBox(fragment.box, ANSWER_SHEET_BOX);
}

export function isValidUnitBox(box: Box): boolean {
  const [x, y, w, h] = box;
  return box.every(Number.isFinite) && x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 1 && y + h <= 1;
}

export function sameUnitBox(a: Box, b: Box): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

export function isVersion4Unit(unit: GradableUnit, hasStructure = false): boolean {
  return hasStructure || !!unit.structureRevision || unit.rubric?.contractVersion === 4;
}

function questionPageNumber(pageKey: string): number {
  if (!/^q:\d+$/.test(pageKey)) return 0;
  const pageNumber = Number(pageKey.slice(2));
  return Number.isSafeInteger(pageNumber) && pageNumber >= 1 ? pageNumber : 0;
}

export type UnitRegionSpec = {
  readonly pageNumber: number;
  readonly box: Box;
  readonly id: string;
  readonly sourceId?: string;
  readonly partIndex?: number;
};

export type UnitAnswerSpaceSpec = UnitRegionSpec & {
  readonly sourceId: string;
  readonly requiresVisualGrading: boolean;
  readonly trimTrailing: boolean;
};

export type InkRegionSpec = {
  readonly pageNumber: number;
  readonly box: Box;
  readonly sourceId?: string;
  readonly trimTrailing?: boolean;
};

export function unitQuestionRegions(unit: GradableUnit, v4: boolean): UnitRegionSpec[] {
  const result: UnitRegionSpec[] = [];
  const occurrences = new Map<string, number>();
  const fragments = unit.manualQuestion
    ? unit.manualQuestion.regions.map(({ pageNumber, box }) => ({
        pageKey: `q:${String(pageNumber).padStart(2, "0")}`,
        box,
        partIndex: undefined,
        fragmentId: undefined,
      }))
    : unit.fragments;
  for (const fragment of fragments) {
    const pageNumber = questionPageNumber(fragment.pageKey);
    if (!pageNumber) continue;
    if (v4 && !isValidUnitBox(fragment.box)) continue;
    if (!v4 && !isValidUnitBox(fragment.box)) continue;
    if (v4 && !unit.manualQuestion && !fragment.fragmentId) continue;
    const key = JSON.stringify([
      unit.runId,
      unit.unitId,
      pageNumber,
      fragment.box,
      fragment.partIndex ?? null,
      ...(unit.manualQuestion ? [unit.manualQuestion.revision] : []),
    ]);
    const occurrence = occurrences.get(key) ?? 0;
    occurrences.set(key, occurrence + 1);
    const id = v4 && !unit.manualQuestion ? fragment.fragmentId! : `${key}:${occurrence}`;
    const partIndex = fragment.partIndex;
    result.push({ pageNumber, box: fragment.box, id, ...(v4 ? { sourceId: id } : {}),
      ...(v4 && !unit.manualQuestion && partIndex !== undefined && Number.isSafeInteger(partIndex) && partIndex >= 0 ? { partIndex } : {}),
    });
  }
  return result;
}

export function unitManualStimulusRegions(unit: GradableUnit, v4: boolean): UnitRegionSpec[] {
  const result: UnitRegionSpec[] = [];
  const manual = unit.manualQuestion;
  if (!manual?.stimulusRegions.length) return result;
  for (const [i, region] of manual.stimulusRegions.entries()) {
    const { pageNumber, box } = region;
    if (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || !isValidUnitBox(box)) continue;
    const id = JSON.stringify([unit.runId, unit.unitId, "manual-stimulus", manual.revision, i]);
    result.push({ pageNumber, box, id, ...(v4 ? { sourceId: id } : {}) });
  }
  return result;
}

export function unitAutoStimulusRegions(unit: GradableUnit, v4: boolean): UnitRegionSpec[] {
  const result: UnitRegionSpec[] = [];
  if (unit.manualQuestion?.stimulusRegions.length) return result;
  for (const stimulus of unit.stimulusSources ?? []) {
    if (!stimulus.box) continue;
    const pageNumber = questionPageNumber(stimulus.pageKey);
    if (!pageNumber || !isValidUnitBox(stimulus.box)) continue;
    if (v4 && !stimulus.fragmentId) continue;
    const id = v4 ? stimulus.fragmentId! : JSON.stringify([unit.runId, "stimulus", pageNumber, stimulus.partIndex]);
    result.push({ pageNumber, box: stimulus.box, id, ...(v4 ? { sourceId: id } : {}) });
  }
  return result;
}

export function unitAnswerSpaceRegions(unit: GradableUnit, v4: boolean): UnitAnswerSpaceSpec[] {
  const result: UnitAnswerSpaceSpec[] = [];
  const manual = unit.manualQuestion;
  const spaces = manual?.answerSpaceRegions !== undefined
    ? manual.answerSpaceRegions.map(({ pageNumber, box }, i) => ({
        pageKey: `q:${pageNumber}`,
        box,
        fragmentId: JSON.stringify([unit.runId, unit.unitId, "manual-answer-space", manual.revision, i]),
        requiresVisualGrading:
          unit.answerSpaces?.find(space => questionPageNumber(space.pageKey) === pageNumber && sameUnitBox(space.box, box))
            ?.requiresVisualGrading ?? manual.requiresVisualGrading,
      }))
    : unit.answerSpaces ?? [];
  for (const [i, space] of spaces.entries()) {
    const pageNumber = questionPageNumber(space.pageKey);
    if (!pageNumber || !isValidUnitBox(space.box) || (v4 && !space.fragmentId)) continue;
    const id = space.fragmentId ?? JSON.stringify([unit.runId, unit.unitId, "answer-space", pageNumber, i, space.box]);
    result.push({
      pageNumber,
      box: space.box,
      id,
      sourceId: id,
      requiresVisualGrading: Boolean(space.requiresVisualGrading),
      trimTrailing: !space.requiresVisualGrading,
    });
  }
  return result;
}

export function unitInkRegions(unit: GradableUnit, hasStructure = false): InkRegionSpec[] {
  const v4 = isVersion4Unit(unit, hasStructure);
  const result: InkRegionSpec[] = [];
  for (const r of unitQuestionRegions(unit, v4)) result.push({ pageNumber: r.pageNumber, box: r.box, sourceId: r.sourceId });
  for (const r of unitManualStimulusRegions(unit, v4)) result.push({ pageNumber: r.pageNumber, box: r.box, sourceId: r.sourceId });
  for (const r of unitAutoStimulusRegions(unit, v4)) result.push({ pageNumber: r.pageNumber, box: r.box, sourceId: r.sourceId });
  for (const r of unitAnswerSpaceRegions(unit, v4)) {
    result.push({ pageNumber: r.pageNumber, box: r.box, sourceId: r.sourceId, trimTrailing: r.trimTrailing });
  }
  result.push({ pageNumber: 0, box: [0, 0, 1, 1], sourceId: ANSWER_SHEET_SOURCE_ID, trimTrailing: true });
  return result;
}
