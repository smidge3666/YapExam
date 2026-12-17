import type { Box, Observation, PaperSlot, StoredPageObservation } from "@shared/analysis.js";
import type { GradableUnit } from "@shared/gradable-unit.js";
import type { ManifestDoc, PageDoc } from "./analysis-docs.js";

export type FragmentId = string;
export type Alias = string;
export type StructureKey = string;
export type QuantizedBox = Box;
export type StructurePageState = "observed" | "proven_blank" | "failed" | "unselected";
export type StructureInput = {
  paperType?: import("@shared/types.js").PaperType;
  version: 4;
  inputDigest: string;
  schema: { id: string; digest: string; body: string } | null;
  pages: {
    slot: PaperSlot;
    pageNumber: number;
    state: StructurePageState;
    fragments: (Omit<Observation, "box"> & { id: Alias; box: QuantizedBox })[];
    figures: { id: string; caption: string | null; box: QuantizedBox }[];
  }[];
};
// Historical projection metadata remains readable on existing v4 runs.
export type Allocation = {
  maximum: number | null;
  basis: "printed_total" | "required_sum" | "unknown";
  sources: FragmentId[];
};
export type StructureUnit = {
  choice?: import("@shared/gradable-unit.js").ChoiceEvidence;
  label: string;
  question: Alias[];
  stimulus?: Alias[];
  answerSpace?: Alias[];
  scheme: Alias[];
  marks: number | null;
  note?: string;
};
export type StructureOutput = {
  version: 5;
  inputDigest: string;
  units: StructureUnit[];
};
export type SourceFragment = {
  alias: Alias;
  slot: PaperSlot;
  pageKey: string;
  pageNumber: number;
  partIndex: number;
  observation: StoredPageObservation["fragments"][number];
};
export type StructureSnapshot = {
  /** Kept host-side. Formatter reports printed allocations only. */
  markPolicy?: import("@shared/mark-policy.js").MarkPolicy;
  runId: string;
  promptHash: string;
  input: StructureInput;
  sources: ReadonlyMap<Alias, SourceFragment>;
  aliases: ReadonlyMap<FragmentId, Alias>;
};
export type StructureSnapshotArgs = {
  manifest: ManifestDoc;
  pages: readonly PageDoc[];
  pageCounts: Readonly<Record<PaperSlot, number>>;
  /** Hash of the exact prepared structuring prompt (not the Vision prompt). */
  promptHash: string;
};
export type StructureError = {
  code: string;
  path: string;
  aliases: Alias[];
  keys: StructureKey[];
  /** If true, safe isolation cannot be established from this proposal. */
  global: boolean;
};
/** The accepted proposal uses full source IDs in every fragment reference. */
export type VerifiedStructure = {
  proposal: StructureOutput;
  reviewRegions: ReviewRegion[];
};
export type StructureVerification = {
  errors: StructureError[];
  /** Parsed wire proposal, including malformed unit rows, for bounded repair. */
  parsed: unknown;
  verified: VerifiedStructure;
};
export type ReviewRegion = { fragmentId: FragmentId; slot: PaperSlot; pageKey: string; box: Box;
  reason: string; candidateUnitIds: string[] };
export type AssembledStructure = {
  version: 4;
  inputDigest: string;
  units: GradableUnit[];
  groups: { groupId: string; printedLabel: string; parentGroupId: string | null; requirement: "all" | "choice" | "unknown";
    instructionRefs: FragmentId[]; allocation: Allocation; unitIds: string[] }[];
  reviewRegions: ReviewRegion[];
  sourceToUnit: Record<FragmentId, string>;
  pairing: "paired" | "suspicious" | "unknown";
};
