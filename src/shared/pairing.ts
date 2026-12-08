export type DriftFlag = "question_only" | "scheme_only" | "mark_mismatch" | "section_mismatch" | "rubric_undercoverage" | "group_unresolved" | "scheme_incomplete" | "family_uncertain" | "identity_collision" | "section_uncertain";
export type PairingReason = DriftFlag;
export type PairingStatus = "paired" | "unknown" | "suspicious";
export type PairingCoverage = "complete" | "partial" | "none";
export interface PairingResult {
  status: PairingStatus;
  reasons: DriftFlag[];
  coverage: PairingCoverage;
  missingPageKeys: string[];
}
