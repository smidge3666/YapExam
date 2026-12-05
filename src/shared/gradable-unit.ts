import type { Box, Criterion, ScoringRule, QuestionScope, ResolvedMarks } from "./analysis.js";
import type { DriftFlag } from "./pairing.js";
export type GradableUnit = {
  unitId: string;
  sectionTag: string;
  questionText: string;
  box: Box | null;
  questionMarks: number | null;
  questionScope?: QuestionScope & { complete: boolean; conflictingChildren?: string[] };
  /** Conflicting explicit maxima on automatic scheme fragments; a manual replacement supersedes them. */
  schemeMaximumConflict?: boolean;
  marks?: ResolvedMarks;
  schemeMaxMarks: number | null;
  scoringRule: ScoringRule;
  selectionInstruction: string | null;
  criteria: Criterion[];
  markGroups?: import("./analysis.js").MarkGroup[];
  driftFlags: DriftFlag[];
  runId: string;
  fragments: { pageKey: string; box: Box; partIndex?: number }[];
  printedUnitId?: string;
  childCollisions?: { pageKey: string; partIndex: number; childIndex: number; label: string; maxMarks: number | null }[];
  stimulusSources?: { pageKey: string; partIndex: number }[];
  /** Automatic source pages; manual correction retains independent provenance. */
  schemePages?: number[];
  manualScheme?: import("./analysis.js").ManualScheme;
};
export function emptyUnit(unitId: string): GradableUnit {
  return {
    unitId,
    sectionTag: "unspecified",
    questionText: "",
    box: null,
    questionMarks: null,
    schemeMaxMarks: null,
    scoringRule: "unknown",
    selectionInstruction: null,
    criteria: [],
    driftFlags: [],
    runId: "",
    fragments: [],
  };
}
