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

/** How a page was analysed. Only `vision` is built in Gate 3b-i (decisions §19.1). */
export type PageApproach = "vision" | "digital";

/** Terminal or in-flight state of one page. */
export type PageStatus = "committed" | "failed";

/**
 * The role a printed mark plays (decisions §9, contract §16h.2).
 *
 * Separating these is what stops a page's criterion marks being summed into an
 * invented maximum: they are different observations, not different weights.
 */
export type MarkRole =
  | "question_allocation"
  | "criterion"
  | "maximum"
  | "selection_instruction";

export const MARK_ROLES: readonly MarkRole[] = [
  "question_allocation",
  "criterion",
  "maximum",
  "selection_instruction",
];

/**
 * One printed mark observation, stored on the page that printed it.
 *
 * `value` is `null` when the label is printed but its number cannot be read. That is
 * **never** guessed (decisions §3): the page settles as a failed page after the retry
 * cap instead of committing a made-up number.
 */
export interface MarkObservation {
  /** Unique within the page (`obs:<pageKey>:<n>`); the join key, never a bare `key`. */
  readonly observationId: string;
  readonly role: MarkRole;
  /** The printed label exactly as it appears, e.g. `[2 markah]`. */
  readonly label: string;
  /** Parsed number, or `null` when printed but unreadable. */
  readonly value: number | null;
}

/** A normalised box: 0–1 of page width/height, top-left origin (contract §12). */
export interface NormalisedBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** One question fragment located on a page. */
export interface PageBlock {
  /** Question number exactly as printed, e.g. `1(a)`, `2(b)(i)`. */
  readonly number: string;
  readonly box: NormalisedBox;
  /** Roman children group under their parent; never separate units (spec §22 rule 9). */
  readonly children: readonly string[];
  readonly observations: readonly MarkObservation[];
  /** Sandboxed stimulus references; a shared stimulus is linked, not duplicated. */
  readonly stimulusRefs: readonly string[];
  /** Literal `<figure id="…"/>` ids appearing in this block's text. */
  readonly figureRefs: readonly string[];
}

/** A figure placeholder found on the page. */
export interface FigureRef {
  readonly figureId: string;
  readonly box: NormalisedBox;
  readonly caption: string | null;
  /** True when the same figure is referenced by more than one block. */
  readonly shared: boolean;
}

/** Provenance of the prompt that produced a page, so a mid-run edit is visible. */
export interface PromptProvenance {
  /** sha256 of the exact prompt bytes read for this invocation. */
  readonly promptHash: string;
  readonly promptSource: "bundled" | "user";
}

/** Exactly what the model saw, recorded per page. */
export interface RenderSettings {
  readonly longEdgePx: number;
  readonly pixelWidth: number;
  readonly pixelHeight: number;
  readonly mimeType: string;
  readonly encodedBytes: number;
}

/** The role settings in force for this page. */
export interface RequestSettings {
  readonly thinking: string;
  readonly maxOutputTokens: number | null;
  readonly temperature: number | null;
}

/** Token usage. `cost` stays `null` unless the endpoint reports pricing. */
export interface UsageRecord {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly reasoningTokens: number;
  readonly cost: number | null;
}

/** A non-blocking page flag (never a retry, never a failure). */
export type PageFlag = "zero_anchor_scheme" | "low_confidence";

/**
 * The immutable result of analysing one page.
 *
 * Both producers (vision now, digital in 3b-ii) emit this same shape through one
 * shared normaliser seam (decisions §1).
 */
export interface PageAnalysis {
  /** Address within its run: `q:07` / `s:03`. Not unique across runs by itself. */
  readonly pageKey: string;
  /** The run that produced this page; pages from earlier runs are never overwritten. */
  readonly runId: string;
  readonly slot: PaperSlot;
  readonly pageNumber: number;
  readonly producer: PageApproach;
  readonly status: PageStatus;
  /** The `showText` count that chose the path, kept for audit (contract §2.1). */
  readonly approachEvidence: { readonly textRuns: number };
  readonly transcript: string;
  readonly sectionHeading: string | null;
  readonly sectionTag: string;
  readonly blocks: readonly PageBlock[];
  readonly figures: readonly FigureRef[];
  readonly confidence: number;
  readonly prompt: PromptProvenance;
  readonly modelId: string;
  readonly providerId: string;
  readonly renderSettings: RenderSettings;
  readonly requestSettings: RequestSettings;
  readonly usage: UsageRecord;
  readonly latencyMs: number;
  /** Calls this page took, including the first. */
  readonly attempts: number;
  readonly flags: readonly PageFlag[];
  readonly error: PageError | null;
  readonly committedAt: number;
}

/** A settled page failure, with a taxonomy code (contract §16). */
export interface PageError {
  readonly code: AnalysisErrorCode;
  /** A fixed, safe summary. Never raw provider text or model output. */
  readonly message: string;
}

/** Every code the page path can settle with (contract §16). */
export type AnalysisErrorCode =
  | "unauthorized"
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
  | "no_provider"
  | "no_vision_model"
  | "missing_pdf"
  | "invalid_schema"
  | "missing_role_prompt";

/** Per-run status projection (contract §10.1). */
export type AnalysisStatus =
  | "not_started"
  | "running"
  | "stopping"
  | "complete"
  | "complete_with_failures"
  | "stopped"
  | "stale";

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

/** Result of a range change check; staleness has exactly one definition (contract §10.2). */
export interface StalenessVerdict {
  readonly stale: boolean;
  readonly reasons: readonly ("pdf_replaced_or_removed" | "page_range_changed")[];
}

/** Inclusive 1-based page selection. `null` means every page. */
export type PageRangeSpec = string | null;
