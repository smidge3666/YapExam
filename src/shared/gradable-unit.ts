import type { Box, QuestionScope, ResolvedMarks, StitchedRubric, SchemeRegion } from "./analysis.js";
import type { DriftFlag } from "./pairing.js";
export type GradableUnit = {
  unitId: string;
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
  rubric?: StitchedRubric;
  driftFlags: DriftFlag[];
  runId: string;
  fragments: { pageKey: string; box: Box; partIndex?: number }[];
  printedUnitId?: string;
  childCollisions?: { pageKey: string; partIndex: number; childIndex: number; label: string; maxMarks: number | null }[];
  /** Existing linked stem sources and their confirmed drawable rectangles. */
  stimulusSources?: { pageKey: string; partIndex: number; box?: Box }[];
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
