/**
 * Analysis vocabulary shared by main and renderer (contract §9, §16h).
 *
 * Types only, no runtime imports: this file is bundled into the renderer, so a
 * runtime import from `node:*` or a package would ship to the sandbox.
 *
 * Two rules shape this file:
 *
 * 1. **No field is named `key` or `token`.** `logger.ts` redacts those names, so a
 *    field called `key` would have its *value* replaced with `[REDACTED]` (decisions
 *    §6, contract §13). The vocabulary is `pageKey`, `boxId`, `unitId`, `sectionId`,
 *    `observationId`, `figureId`, `runId`.
 * 2. **No rule content.** Nothing here names a section, a heading, a mark policy or an
 *    exam board (spec §22 rules 3–4).
 */

/** Which of the two session slots a page belongs to. Mirrors `PdfSlot`, not redefined. */
export type PaperSlot = "question" | "scheme";
export type ActivePageKeys = Readonly<Record<PaperSlot, string | null>>;
export type ActivePageKeyLists = Readonly<Record<PaperSlot, readonly string[]>>;
export type RemainingPages = Readonly<Record<PaperSlot, number>>;
export type AnalysisEta = { readonly remainingMs: number; readonly basis: "sample" | "observed" };
export type SettledPage = { readonly slot: PaperSlot; readonly pageKey: string; readonly status: PageStatus };
export type SlowPageEntry = { readonly pageKey: string; readonly attempt: number };
export type SlowPageKeys = Readonly<Record<PaperSlot, SlowPageEntry | null>>;
export type SlowPageKeyLists = Readonly<Record<PaperSlot, readonly SlowPageEntry[]>>;

export type PageApproach = "vision" | "local_blank";

/** Terminal or in-flight state of one page. */
export type PageStatus = "committed" | "failed";

export type Box = [number, number, number, number];
/** Extraction protocol, independent of the durable document storage version. */
export type ExtractionVersion = 3 | 4;
export type PhysicalKind = "text" | "table" | "figure" | "answer_space" | "heading" | "mark_badge" | "other";
export type ObservedMarks = {
  text: string;
  amounts: number[];
};
/** One physical observation, identical on question and scheme pages. */
export type Observation = {
  printedLabel: string | null;
  markdown: string;
  box: Box;
  kind: PhysicalKind;
  marks: ObservedMarks | null;
  requiresVisualGrading: boolean;
  figureRefs: string[];
};
export type PageObservation = {
  version: 4;
  fragments: Observation[];
  figures: { id: string; caption: string | null; box: Box }[];
};
/** Host-bound evidence. IDs are never accepted from the model as fragment IDs. */
export type StoredPageObservation = {
  readonly version: 4;
  readonly pageRecordId: string;
  readonly observationDigest: string;
  fragments: (Observation & { readonly fragmentId: string })[];
  figures: (PageObservation["figures"][number] & { readonly localId: string })[];
};
export type ValidationDiagnostic = { checkName: string; fieldPath: string; summary: string };
export type ChildAllocation = { label: string; maxMarks: number | null };
export type QuestionScope = {
  parentMaxMarks: number | null;
  children: ChildAllocation[];
  requirement: "required" | "optional" | "unclear";
  instruction: string | null;
};
export type MaximumSource = "schema" | "practice" | "scheme" | "question" | "children" | "agreement" | "manual" | "unknown";
export type MaximumResolution = {
  status: "resolved" | "unknown" | "conflict";
  maximum: number | null;
  source: MaximumSource;
  questionMaximum: number | null;
  schemeMaximum: number | null;
  childrenMaximum: number | null;
};
export type ResolvedMarks = MaximumResolution & { children: ChildAllocation[]; shared: boolean };
export type StitchedRubric = {
  contractVersion: 3 | 4;
  unitId: string;
  schemeText: string;
  fragments: { pageKey: string; pageNumber: number; partIndex: number; fragmentId?: string }[];
  completeness: "complete" | "incomplete";
  marks: MaximumResolution;
};
export type SchemePageUnit = {
  unitId: string;
  isContinuation: boolean;
  schemeMaxMarks: number | null;
  schemeText: string;
  requiresVisualGrading?: boolean;
  box?: Box;
};
export type SchemeVisionPage = {
  pageKind: "scheme" | "cover_or_blank";
  sectionHeading: string | null;
  openUnitAtPageEnd: string | null;
  units: SchemePageUnit[];
  parentTotals: { unitId: string; marks: number }[];
  confidence: number;
};
/** Normalized rectangles in PDF page coordinates, ordered by physical page. */
export type SchemeRegion = { pageNumber: number; box: Box; fragmentId?: string; pageKey?: string; partIndex?: number };
export type SchemeContent = { schemeText: string; schemeMaxMarks: number | null };
export type ManualScheme = { entry?: "text" | "choice"; revision: string; regions: SchemeRegion[]; content: SchemeContent; requiresVisualGrading?: boolean; confirmMaximumConflict?: boolean };
export type SchemeRead = import("./voice.js").AnswerAddress & { pieces: (SchemeRegion & { bytes: ArrayBuffer; pixelWidth: number; pixelHeight: number })[] };
export type SchemePreview = { previewId: string; content: SchemeContent; requiresVisualGrading?: boolean };
export type SchemeEdit = { content: SchemeContent } & (
  | { previewId: string; entry?: never; structureRevision?: never }
  | { entry: "text" | "choice"; structureRevision: string; previewId?: never }
);
export type SchemeApply = import("./voice.js").AnswerAddress & SchemeEdit & { confirmMaximumConflict?: boolean };
export type QuestionRepairAddress = Omit<import("./voice.js").AnswerAddress, "unitId"> & { unitId: string | null };
export type QuestionContent = { printedUnitId: string; questionText: string; questionMarks: number | null };
export type QuestionRead = QuestionRepairAddress & { pieces: SchemeRead["pieces"]; stimulusPieces?: SchemeRead["pieces"]; answerSpaceRegions?: SchemeRegion[] };
export type QuestionPreview = { previewId: string; content: QuestionContent; answerSpaceRegions?: SchemeRegion[] };
export type QuestionApply = QuestionRepairAddress & { previewId: string; content: QuestionContent; answerSpaceRegions?: SchemeRegion[] };
export type QuestionRepairRecord = { runId: string; questionSha256: string; schemeSha256: string | null; revision: string; correction: ManualQuestion | null; structureInputDigest?: string };
export type ManualQuestion = { revision: string; unitId: string; originalUnitId: string | null; content: QuestionContent; regions: SchemeRegion[]; stimulusRegions: SchemeRegion[]; answerSpaceRegions?: SchemeRegion[]; requiresVisualGrading: boolean; contextComplete: boolean };
export type PageUnit = {
  unitId: string;
  isContinuation: boolean;
  /** Explicit for new Vision results; absent on old evidence that requires reanalysis. */
  requiresVisualGrading?: boolean;
  /** Verbatim page-local scheme transcription, present only for scheme units. */
  schemeText?: string;
  questionText: string | null;
  box: Box | null;
  questionMarks: number | null;
  questionScope?: QuestionScope;
  /** Host-only: a new sibling provisionally identified after a failed page. */
  provisionalFamily?: true;
  /** Printed unscored setup, not an answerable root. */
  stimulusOnly?: true;
  /** Host-validated printed task collision or successive Roman fragment. */
  identityEvidence?: "new_occurrence" | "roman_fragment" | "roman_collision";
  schemeMaxMarks: number | null;
  figureRefs: string[];
};
export type Figure = { id: string; caption: string | null; box: Box; sharedAcrossUnits: boolean };
export type VisionPage = {
  pageKind: PaperSlot | "cover_or_blank";
  sectionHeading: string | null;
  /** Applicable verbatim question-section instruction, if established by the page context. */
  sectionInstruction?: string | null;
  /** At the printed heading only: number of whole questions offered, not required. */
  sectionQuestionCount?: number;
  openUnitAtPageEnd: string | null;
  parentTotals?: { unitId: string; marks: number }[];
  figures: Figure[];
  units: PageUnit[];
  confidence: number;
};
/** Provenance of the prompt that produced a page, so a mid-run edit is visible. */
export type PromptProvenance = {
  /** sha256 of the exact prompt bytes read for this invocation. */
  readonly promptHash: string;
  readonly promptSource: "bundled" | "user";
};

/** Exactly what the model saw, recorded per page. */
export type RenderSettings = {
  readonly longEdgePx: number;
  readonly pixelWidth: number;
  readonly pixelHeight: number;
  readonly mimeType: string;
  readonly encodedBytes: number;
};

/** The role settings in force for this page. */
export type RequestSettings = {
  readonly thinking: string;
  readonly maxOutputTokens: number | null;
  readonly temperature: number | null;
};

/** Token usage. `cost` stays `null` unless the endpoint reports pricing. */
export type UsageRecord = {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly reasoningTokens: number | null;
  readonly cost: number | null;
};

/** A non-blocking page flag (never a retry, never a failure). */
export type PageFlag = "low_confidence";

export type PageAnalysis = Omit<VisionPage, "confidence"> & {
  readonly confidence: number | null;
  /** Address within its run: `q:07` / `s:03`. Not unique across runs by itself. */
  readonly pageKey: string;
  /** The run that produced this page; pages from earlier runs are never overwritten. */
  readonly runId: string;
  readonly slot: PaperSlot;
  readonly pageNumber: number;
  readonly producer: PageApproach;
  readonly status: PageStatus;
  readonly transcript: string;
  readonly sectionTag: string;
  readonly schemaId?: string | null;
  readonly schemaDigest?: string | null;
  readonly prompt: PromptProvenance | null;
  readonly modelId: string | null;
  readonly providerId: string | null;
  readonly renderSettings: RenderSettings | null;
  readonly requestSettings: RequestSettings | null;
  readonly usage: UsageRecord | null;
  readonly latencyMs: number | null;
  /** Durable attempt ordinal (local or Vision). */
  readonly attempts: number;
  /** Actual model dispatches over all attempts; absent on legacy records. */
  readonly modelCalls?: number;
  readonly flags: PageFlag[];
  readonly error: PageError | null;
  readonly committedAt: number;
};

/** A settled page failure, with a taxonomy code (contract §16). */
export type PageError = {
  readonly code: AnalysisErrorCode;
  /** A fixed, safe summary. Never raw provider text or model output. */
  readonly message: string;
  readonly validation?: ValidationDiagnostic;
};

/** Every code the page path can settle with (contract §16). */
export type AnalysisErrorCode =
  | "unauthorized"
  | "plan_allowance"
  | "plan_entitlement"
  | "plan_unsupported"
  | "plan_interrupted"
  | "rate_limited"
  | "server_error"
  | "timeout"
  | "network"
  | "malformed_output"
  | "empty_model_result"
  | "null_mark_value"
  | "image_too_large"
  | "page_failed"
  | "missing_provider"
  | "missing_model"
  | "missing_pdf"
  | "invalid_schema"
  | "missing_role_prompt"
  | "harness_fault";

/** Why analysis (or one page) cannot proceed. */
export type AnalysisBlockCode =
  "no_provider" | "no_vision_model" | "missing_pdf" | "invalid_schema" | "missing_role_prompt";

/** Per-run status projection (contract §10.1). */
export type AnalysisStatus =
  "not_started" | "running" | "stopping" | "complete" | "complete_with_failures" | "stopped" | "stale";

/** v4 finalization is a separate stage of the existing analysis lifecycle.
 * Keep the legacy run status vocabulary for recovery and consumers. */
export type StructureState = "extracting" | "structuring" | "ready" | "review" | "interrupted";
export type ReviewRegion = { fragmentId: string; slot: PaperSlot; pageKey: string; box: Box;
  reason: string; candidateUnitIds: string[] };
export type StructureSummary = { paperType?: import("./types.js").PaperType; state: StructureState; code: string | null; canRetry: boolean; unitCount?: number;
  reviewRegions: ReviewRegion[] };

/** Counters a run publishes. Small, monotone, cheap to rewrite. */
export interface RunCounters {
  readonly runId: string;
  readonly status: AnalysisStatus;
  readonly pagesTotal: number;
  readonly pagesDone: number;
  readonly pagesFailed: number;
  readonly modelCalls: number;
  readonly startedAt: number;
  readonly finishedAt: number | null;
}

/** One page's state as the renderer needs it (Gate 4 consumes this). */
export interface PageStateSummary {
  readonly pageKey: string;
  readonly slot: PaperSlot;
  readonly pageNumber: number;
  readonly status: PageStatus | "pending";
  readonly approach: PageApproach;
  readonly error: AnalysisErrorCode | null;
}

/** The display-safe physical page evidence of the current manifest. */
export type PageMapState = Pick<PageStateSummary, "pageKey" | "slot" | "pageNumber" | "status">;

/** Result of a range change check; staleness has exactly one definition (contract §10.2). */
export interface StalenessVerdict {
  readonly stale: boolean;
  readonly reasons: readonly ("pdf_replaced_or_removed" | "page_range_changed")[];
}

/** Inclusive 1-based page selection. `null` means every page. */
export type PageRangeSpec = string | null;

export interface SlotEstimate {
  readonly pagesTotal: number;
  readonly pagesSelected: number;
}

export interface AnalysisEstimate {
  readonly question: SlotEstimate;
  readonly scheme: SlotEstimate;
  /** Initial Vision requests for selected pages, before retries and local blank detection. */
  readonly modelCalls: number;
  /** Separate whole-paper text call allowance; excludes Vision pages. */
  readonly structureCalls?: { readonly initial: number; readonly maxRepair: number };
  /** Approximate elapsed time with overlapping slot lanes, based on the longer lane. */
  readonly timeMs: { readonly p50: number; readonly p95: number } | null;
  readonly tokens: { readonly input: number; readonly output: number } | null;
  readonly cost: null;
  readonly basis: "pages_only";
}


/** Durable grading results projected for the current saved answer revision. */
export type MarkItem = { id: string; scope: string | null; availableMarks: number; awardedMarks: number; reason: string; answerQuote?: string };
export type GradeEvidence = {
  items: MarkItem[];
  /** Null for correctness-only local comparisons. */
  awardedMarks: number | null;
  finalMarks: number | null;
  schemeMaxMarks: number | null;
  confidence: { source: "grader_estimate"; value: number } | null;
  choiceResult?: { selected: string; correct: string };
  effectiveMaximum?: number | null;
  maximumSource?: MaximumSource;
  childSubtotals?: { label: string; marks: number }[];
};
export type GradingRoute = { providerId: string | null; model: string | null; thinking: string | null };
export type StoredGrade = GradeEvidence & { gradingInputDigest: string; route: GradingRoute; committedAt: number };
export type GradeAttemptState = "admitted" | "dispatched" | "failed" | "uncertain" | "committed";
export type GradeRow = { unitId: string; revision: number; inputBasis?: import("./voice.js").StoredAnswer["inputBasis"]; state: "ungraded" | GradeAttemptState; grade: StoredGrade | null; code: import("./errors.js").GradeCode | null; reviewReason?: string | null };
export type GradingState = { running: boolean; rows: GradeRow[] };

/** The only data the agent-log panel may receive. Missing metadata is omitted, not guessed. */
export type AgentWorker = "vision" | "formatter" | "grader";
export type AgentLogStatus = "admitted" | "running" | "responded" | "committed" | "failed" | "uncertain" | "aborted" | "retrying" | "stopped" | "reopened" | "warning";
export type AgentLogScope =
  | "analysis.task.admit"
  | "analysis.task.start"
  | "analysis.task.checkpoint"
  | "analysis.task.commit"
  | "analysis.task.retry"
  | "analysis.task.joined"
  | "analysis.task.join_failed"
  | "analysis.task.faulted_on_resume"
  | "analysis.page.zero_anchor"
  | "analysis.page.low_confidence"
  | "analysis.model.slow"
  | "analysis.scan.settled"
  | "analysis.structure.dispatch"
  | "analysis.structure.response"
  | "analysis.structure.settle"
  | "analysis.run.start"
  | "analysis.run.finished"
  | "analysis.run.failed"
  | "analysis.run.stop"
  | "analysis.run.resume"
  | "analysis.harness.fault"
  | "analysis.harness.already_open"
  | "analysis.harness.close_failed"
  | "analysis.log.attached"
  | "voice.format.admit"
  | "voice.format.start"
  | "voice.format.response"
  | "voice.format.settle"
  | "voice.format.failure"
  | "grading.admit"
  | "grading.dispatch"
  | "grading.start"
  | "grading.response"
  | "grading.settle"
  | "grading.failure";
export type AgentLogCode = AnalysisErrorCode | import("./errors.js").AppErrorCode;
export type AgentLogMetadata = {
  model?: string;
  thinking?: import("./types.js").ThinkingLevel | "custom";
  pageKey?: string;
  ms?: number;
  attempt?: number;
  pagesDone?: number;
  pagesTotal?: number;
  rasterMs?: number;
  firstDispatchMs?: number;
  backoffMs?: number;
  scanToFormatterMs?: number;
  verifyMs?: number;
  commitMs?: number;
  inputBytes?: number;
  imageCount?: number;
  imageBytes?: number;
  markCount?: number;
  anchorCount?: number;
  hitCount?: number;
  missCount?: number;
  code?: AgentLogCode;
  usage?: { inputTokens?: number; outputTokens?: number; reasoningTokens?: number; cost?: number | null };
  confidence?: { source: "grader_estimate"; value: number };
};
export type AgentLogRow = {
  ts: string;
  scope: AgentLogScope;
  worker: AgentWorker;
  status: AgentLogStatus;
  context: AgentLogMetadata;
};
export type AgentLogRequest = { subjectId: string; sessionId: string; cursor?: string; limit?: number; recent?: true };
export type AgentLogPage = { rows: AgentLogRow[]; nextCursor: string | null };
