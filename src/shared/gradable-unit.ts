import type { Box, QuestionScope, ResolvedMarks, StitchedRubric, SchemeRegion } from "./analysis.js";
import type { DriftFlag } from "./pairing.js";
export const CHOICES = ["A", "B", "C", "D", "E"] as const;
export type Choice = typeof CHOICES[number];
export const isChoice = (value: unknown): value is Choice => CHOICES.some(id => id === value);
export type ChoiceEvidence = {
  options: { id: Choice; sources: string[] }[];
  key?: { source: string; id: Choice };
};

/** Forced Objective questions without usable evidence remain selectable for review. */
export function availableChoices(choice: ChoiceEvidence): readonly Choice[] {
  return choice.options.length ? choice.options.map(option => option.id) : CHOICES;
}

/** Only an explicit local entry can replace PDF-backed scheme evidence. */
export function isDirectScheme(unit: GradableUnit): boolean {
  const manual = unit.manualScheme;
  return !!manual && (manual.entry === "text" || manual.entry === "choice") &&
    manual.requiresVisualGrading === false && manual.regions.length === 0 && unit.schemeRegions?.length === 0 &&
    manual.content.schemeText === unit.rubric?.schemeText;
}

export const choiceAnswerRevision = (unit: GradableUnit) => unit.choiceAnswerRevision ?? unit.structureRevision;

export function isDirectChoiceKey(unit: GradableUnit): boolean {
  const manual = unit.manualScheme;
  const key = unit.choice?.key;
  return manual?.entry === "choice" && isDirectScheme(unit) &&
    key?.source === manual.revision && key.id === manual.content.schemeText;
}

export type GradableUnit = {
  /** Only single-choice units. Empty evidence is permitted for a forced objective paper. */
  choice?: ChoiceEvidence;
  unitId: string;
  /** v4 ambiguity retains the old answer address, but may not be graded or captured. */
  structureReview?: string;
  structureRevision?: string;
  /** Read-only edit guard for legacy runs without a v4 structure revision. */
  legacySchemeRevision?: string;
  /** Stable choice identity across scheme-only edits. Writes still require structureRevision. */
  choiceAnswerRevision?: string;
  sectionTag: string;
  questionText: string;
  box: Box | null;
  questionMarks: number | null;
  /** Whole-unit printed allocation is established by connected, closed question evidence. */
  questionClosed?: boolean;
  questionScope?: QuestionScope & { complete: boolean; conflictingChildren?: string[]; conflictingParentMaxima?: number[] };
  /** Conflicting explicit maxima on automatic scheme fragments; a manual replacement supersedes them. */
  schemeMaximumConflict?: boolean;
  marks?: ResolvedMarks;
  /** A missing allocation needs review if required or if printed evidence is unresolved. */
  maximumRequired?: boolean;
  rubric?: StitchedRubric;
  driftFlags: DriftFlag[];
  runId: string;
  fragments: { pageKey: string; box: Box; partIndex?: number; fragmentId?: string }[];
  /** Detached drawable writing areas; not canonical task anchors or prompt text. */
  answerSpaces?: { pageKey: string; pageNumber?: number; partIndex?: number; box: Box; fragmentId?: string; requiresVisualGrading?: boolean }[];
  printedUnitId?: string;
  childCollisions?: { pageKey: string; partIndex: number; childIndex: number; label: string; maxMarks: number | null }[];
  /** Existing linked stem sources and their confirmed drawable rectangles. */
  stimulusSources?: { pageKey: string; partIndex: number; box?: Box; fragmentId?: string }[];
  /** Verified v4 structure metadata; no group-level scoring or answer address. */
  parentGroupId?: string | null;
  structureAllocation?: { maximum: number | null; basis: "printed_total" | "required_sum" | "unknown"; sources: string[] };
  /** Alternate source evidence, including non-clickable and scheme duplicates. */
  duplicateSources?: { fragmentId: string; canonicalFragmentId: string; slot: import("./analysis.js").PaperSlot;
    pageKey: string; pageNumber: number; partIndex: number; box: Box; reason: "bilingual_alias" | "redundant_copy" }[];
  /** Explicit figure-linked source evidence, separate from drawable answer regions. */
  figureSources?: { fragmentId: string; slot: import("./analysis.js").PaperSlot; pageKey: string;
    pageNumber: number; partIndex: number; box: Box }[];
  /** Automatic source pages; manual correction retains independent provenance. */
  schemePages?: number[];
  /** Active source rectangles in physical order. */
  schemeRegions?: SchemeRegion[];
  /** Absent when any applicable fragment is unclassified. */
  requiresVisualGrading?: boolean;
  /** Question and linked stimulus classification, retained for scheme repair. */
  questionRequiresVisualGrading?: boolean;
  manualScheme?: import("./analysis.js").ManualScheme;
  questionRepairRevision?: string;
  manualQuestion?: import("./analysis.js").ManualQuestion;
};
/** A verified key can be checked without claiming a numeric allocation. */
export function correctnessOnly(unit: GradableUnit): boolean {
  return !!unit.choice?.key && !unit.maximumRequired && !unit.schemeMaximumConflict &&
    unit.marks?.status === "unknown" && unit.marks.maximum === null &&
    unit.marks.questionMaximum === null && unit.marks.schemeMaximum === null && unit.marks.childrenMaximum === null;
}

/** True when a single-choice unit has a verified key, clean review state, and usable allocation for local deterministic grading. */
export function eligibleLocalChoice(unit: GradableUnit): boolean {
  const choice = unit.choice;
  if (!choice?.key || !isChoice(choice.key.id) || !availableChoices(choice).includes(choice.key.id)) return false;
  if (unit.structureReview || unit.driftFlags.includes("identity_collision") || unit.driftFlags.includes("family_uncertain")) return false;
  if (unit.manualQuestion && !unit.manualQuestion.contextComplete) return false;
  if (unit.marks?.status === "resolved") return unit.marks.maximum !== null && unit.marks.maximum > 0;
  return correctnessOnly(unit);
}

/** Opaque host-issued keys; membership is checked against the current committed run. */
export function isUnitKey(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9()._:@-]{0,127}$/.test(value);
}

export function emptyUnit(unitId: string): GradableUnit {
  return {
    unitId,
    sectionTag: "unspecified",
    questionText: "",
    box: null,
    questionMarks: null,
    driftFlags: [],
    runId: "",
    fragments: [],
  };
}
