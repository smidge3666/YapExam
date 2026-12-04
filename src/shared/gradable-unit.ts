import type { Box, Criterion, ScoringRule } from "./analysis.js";
import type { DriftFlag } from "./pairing.js";
export type GradableUnit = {
  unitId: string;
  sectionTag: string;
  questionText: string;
  box: Box | null;
  questionMarks: number | null;
  schemeMaxMarks: number | null;
  scoringRule: ScoringRule;
  selectionInstruction: string | null;
  criteria: Criterion[];
  driftFlags: DriftFlag[];
  runId: string;
  fragments: { pageKey: string; box: Box }[];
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
