import type { Box, Observation, PaperSlot, StoredPageObservation, MaximumResolution } from "@shared/analysis.js";
import type { GradableUnit } from "@shared/gradable-unit.js";
import type { ManifestDoc, PageDoc } from "./analysis-docs.js";

export type FragmentId = string;
export type Alias = string;
export type StructureKey = string;
export type QuantizedBox = Box;
export type StructurePageState = "observed" | "proven_blank" | "failed" | "unselected";
export type StructureInput = {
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
export type Disposition =
  | { id: Alias; kind: "task" | "rubric" | "answer_space"; unit: StructureKey }
  | { id: Alias; kind: "shared_rubric"; units: StructureKey[] }
  | { id: Alias; kind: "shared_rubric"; group: StructureKey }
  | { id: Alias; kind: "stimulus"; units: StructureKey[] }
  | { id: Alias; kind: "duplicate"; of: Alias; reason: "bilingual_alias" | "redundant_copy" }
  | { id: Alias; kind: "non_task"; reason: "instruction" | "reference" | "rough_work" | "furniture" | "other" }
  | { id: Alias; kind: "unresolved"; candidates: StructureKey[]; reason: string };
export type Allocation = {
  maximum: number | null;
  basis: "printed_total" | "required_sum" | "unknown";
  sources: Alias[];
};
export type StructureUnit = { key: StructureKey; displayLabel: string; parent: StructureKey | null;
  complete: boolean; uncertain: boolean; allocation: Allocation };
export type StructureGroup = { key: StructureKey; displayLabel: string; parent: StructureKey | null;
  requirement: "all" | "choice" | "unknown"; instructionRefs: Alias[]; allocation: Allocation };
export type StructureOutput = {
  version: 4;
  inputDigest: string;
  units: StructureUnit[];
  groups: StructureGroup[];
  dispositions: Disposition[];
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
  marks: Record<StructureKey, MaximumResolution>;
  /** Keys of units whose complete independent partition is verified. */
  readyKeys: StructureKey[];
};
export type StructureVerification = {
  errors: StructureError[];
  /** Parsed wire proposal, for the one bounded repair only. */
  parsed: StructureOutput | null;
  verified: VerifiedStructure;
};
export type ReviewRegion = { fragmentId: FragmentId; slot: PaperSlot; pageKey: string; box: Box;
  reason: string; candidateUnitIds: string[] };
export type AssembledStructure = {
  version: 4;
  inputDigest: string;
  units: GradableUnit[];
  groups: { groupId: string; printedLabel: string; parentGroupId: string | null; requirement: StructureGroup["requirement"];
    instructionRefs: FragmentId[]; allocation: Allocation; unitIds: string[] }[];
  reviewRegions: ReviewRegion[];
  sourceToUnit: Record<FragmentId, string>;
  pairing: "paired" | "suspicious" | "unknown";
};
