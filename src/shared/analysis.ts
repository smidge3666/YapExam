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

/** How a page was analysed. `vision` = rendered page image; `digital` = the PDF's own text (Gate 3b-ii). */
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

/**
 * A box, with the frame it was measured in named.
 *
 * Two producers measure in two spaces and neither may be silently converted into the
 * other by a reader that does not know the page size:
 *
 * - `"normalised"` — 0–1 of page width/height, top-left origin. What a vision model
 *   reports, and what the vision path stores unchanged.
 * - `"pdf-points"` — PDF points at scale 1, top-left origin, page-relative. Phase 2's
 *   viewer frame. What the digital producer measures directly from the file, and what
 *   Gate 4's overlay draws in (needs `PageAnalysis.pageHeightPt`).
 *
 * The unit is part of the type because a mix-up here is invisible until a box is drawn
 * in the wrong place, and by then it is stored evidence (contract §3.3).
 */
export interface Box {
  readonly unit: BoxUnit;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type BoxUnit = "normalised" | "pdf-points";

/** One question fragment located on a page. */
export interface PageBlock {
  /** Question number exactly as printed, e.g. `1(a)`, `2(b)(i)`. */
  readonly number: string;
  readonly box: Box;
  /** Roman children group under their parent; never separate units (spec §22 rule 9). */
  readonly children: readonly string[];
  readonly observations: readonly MarkObservation[];
  /** Sandboxed stimulus references; a shared stimulus is linked, not duplicated. */
  readonly stimulusRefs: readonly string[];
  /** Literal `<figure id="…"/>` ids appearing in this block's text. */
  readonly figureRefs: readonly string[];
  /**
   * The block's verbatim text, when a source produced it (digital pages always do).
   *
   * Kept because re-tagging and later re-derivation must not need a model call (§16k),
   * and because the transcript alone does not say which text belongs to which block.
   */
  readonly text?: string;
}

/** A figure placeholder found on the page. */
export interface FigureRef {
  readonly figureId: string;
  readonly box: Box;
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
 * What the digital producer read from one page, kept for audit (§4.1).
 *
 * Counts only: no text, no image, nothing that could carry a prompt or a credential.
 */
export interface NativeEvidence {
  /** Non-empty text items on the page. */
  readonly items: number;
  /** Items whose font is bold. */
  readonly boldItems: number;
  /** Items a ruled line sits under. */
  readonly underlinedItems: number;
  /** Picture placements that became figures. */
  readonly figures: number;
  /** Ruled-line candidates examined (thin paths/paintings). */
  readonly ruleCandidates: number;
}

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
  /**
   * The page's own height in PDF points.
   *
   * Required by any reader that resolves a `pdf-points` box. Measured: one document in
   * this paper set uses two heights (544.32x849.16 and 595.32x953.92 pt), so a default
   * would be wrong on at least one page. `0` when the page failed before it was read.
   */
  readonly pageHeightPt: number;
  /** What the digital producer read, when the page was digital. `null` for vision pages. */
  readonly nativeEvidence: NativeEvidence | null;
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
  | "harness_fault"
  /**
   * A digital page carried more items than one structure call may describe
   * (contract §6 `structureCallMaxItems`). Terminal: the page is refused rather than
   * truncated, because a truncated item list would drop printed marks silently.
   */
  | "page_too_complex"
  /** The digital producer could not read the page's own content (a damaged or encrypted page). */
  | "native_extraction_failed";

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

/**
 * One slot's pre-Start figures (contract §9.6, §11).
 *
 * `digital`/`scanned` are `null` when no page of the slot has been measured yet: an unknown
 * split is reported as unknown, never as zero and never as "all scanned".
 */
export interface SlotEstimate {
  readonly pagesTotal: number;
  readonly pagesSelected: number;
  readonly digital: number | null;
  readonly scanned: number | null;
}

/**
 * What the confirm dialog shows before Start (contract §11, §16g; owner §15b.2/§15b.4).
 *
 * Every figure is a projection computed in main from committed knowledge: the real page
 * counts, the shipped routing rule and the §11 measured sample. `cost` is `null` because no
 * measured call reported pricing — a cost is never invented (owner §15b.4).
 *
 * `basis` is the honesty field: `"measured"` means the digital/scanned split was measured for
 * every selected page of both slots; `"pages_only"` means at least one selected page has no
 * routing evidence yet, so `digital`/`scanned` are `null` and the call/token/time figures are
 * the static worst case (every selected page is a model call). A narrowed estimate is never
 * presented as a measured one.
 */
export interface AnalysisEstimate {
  readonly question: SlotEstimate;
  readonly scheme: SlotEstimate;
  /** Scanned pages + one structure pass per digital page (§11). */
  readonly modelCalls: number;
  readonly timeMs: { readonly p50: number; readonly p95: number } | null;
  readonly tokens: { readonly input: number; readonly output: number } | null;
  readonly cost: null;
  readonly basis: "measured" | "pages_only";
}
