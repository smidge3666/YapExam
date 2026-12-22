import { loadDefinitionHelpers } from "../durable.js";
import type { JsonObject } from "@earendil-works/pi-durable";
import type { AnalysisStatus, PageError, PageStatus, PaperSlot } from "@shared/analysis.js";

import type { ExtractionVersion, PageAnalysis, StoredPageObservation } from "@shared/analysis.js";
import { emptyUnit, type GradableUnit } from "@shared/gradable-unit.js";
const { defineDoc, defineDocFamily } = await loadDefinitionHelpers();

/** Additive tagged payload: absent version is historical v3, never reconstructed
 * from merged legacy boxes. v4 has no legacy units; observation is null on failure. */
export type PageDoc = PageAnalysis & {
  extractionVersion?: ExtractionVersion;
  observation?: StoredPageObservation | null;
};

export const PageAnalysisDoc = defineDocFamily<PageDoc, string>({
  kind: "spm.analysis.page",
  version: 2,
  scope: "session",
  family: true,
  initial: (seed: string): PageDoc => ({
    pageKey: String(seed),
    runId: "",
    slot: "question",
    pageNumber: 0,
    producer: "vision",
    status: "failed",
    pageKind: "cover_or_blank",
    transcript: "",
    sectionHeading: null,
    sectionTag: "unspecified",
    openUnitAtPageEnd: null,
    units: [],
    figures: [],
    confidence: 0,
    prompt: { promptHash: "", promptSource: "bundled" },
    modelId: "",
    providerId: "",
    renderSettings: {
      longEdgePx: 0,
      pixelWidth: 0,
      pixelHeight: 0,
      mimeType: "image/png",
      encodedBytes: 0,
    },
    requestSettings: { thinking: "", maxOutputTokens: null, temperature: null },
    usage: { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cost: null },
    latencyMs: 0,
    attempts: 0,
    flags: [],
    error: null,
    committedAt: 0,
  }),
  checkpointWhen: () => true,
});

/**
 * Immutable evidence of **one attempt** at one page.
 *
 * Review round 2: a repair overwrote the failed record at the same run/page address, so the
 * fact that the page had failed — and why — was lost. The current result stays at
 * `<runId>/<pageKey>` (a repair replaces it, which is what "current" means) and every attempt
 * is additionally recorded here, address-immutably, at `<runId>/<pageKey>#<attempt>`.
 *
 * This is the document that makes "preserve attempt evidence" true rather than claimed.
 */
export type PageAttemptDoc = {
  readonly pageKey: string;
  readonly runId: string;
  readonly slot: PaperSlot;
  readonly pageNumber: number;
  /** 1-based attempt number within this run. Never rewritten. */
  readonly attempt: number;
  readonly extractionVersion?: ExtractionVersion;
  readonly producer?: PageAnalysis["producer"];
  readonly modelCalled?: boolean;
  /** Binds an uncertain ACP receipt even if the role changes before resume. */
  readonly providerId?: string;
  readonly status: PageStatus | "interrupted";
  readonly errorCode: PageError["code"] | null;
  readonly validation?: NonNullable<PageError["validation"]>;
  readonly modelId: string | null;
  readonly latencyMs: number | null;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly committedAt: number;
} & JsonObject;

export const PageAttemptDocFamily = defineDocFamily<PageAttemptDoc, string>({
  kind: "spm.analysis.pageAttempt",
  version: 1,
  scope: "session",
  family: true,
  initial: (seed: string): PageAttemptDoc => ({
    pageKey: String(seed),
    runId: "",
    slot: "question",
    pageNumber: 0,
    attempt: 0,
    status: "failed",
    errorCode: null,
    modelId: "",
    latencyMs: 0,
    inputTokens: 0,
    outputTokens: 0,
    committedAt: 0,
  }),
  checkpointWhen: () => true,
});

/** Latest attempted sequence/call totals, including attempts without a terminal page.
 * Kept separate from PageAnalysisDoc so interruption cannot become a failed page. */
export const PageAttemptCursorDoc = defineDocFamily<{ attempts: number; modelCalls: number } & JsonObject, string>({
  kind: "spm.analysis.pageAttemptCursor",
  version: 1,
  scope: "session",
  family: true,
  initial: () => ({ attempts: 0, modelCalls: 0 }),
  checkpointWhen: () => true,
});

/** The run's status projection. Tiny and rewritten once per page. */
export type RunStateDoc = {
  readonly runId: string;
  readonly status: AnalysisStatus;
  /**
   * Every page this RUN covers, recorded once at start.
   *
   * Counters are derived from the committed pages of these keys, so a single-page retry counts
   * the whole run instead of only the page it re-ran (review round 2, finding 1).
   */
  readonly pageKeys: string[];
  readonly pagesTotal: number;
  readonly pagesDone: number;
  readonly pagesFailed: number;
  readonly modelCalls: number;
  readonly startedAt: number;
  readonly finishedAt: number | null;
} & JsonObject;

export const RunStateDocToken = defineDoc<RunStateDoc>({
  kind: "spm.analysis.runState",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: (): RunStateDoc => ({
    runId: "",
    status: "not_started",
    pageKeys: [],
    pagesTotal: 0,
    pagesDone: 0,
    pagesFailed: 0,
    modelCalls: 0,
    startedAt: 0,
    finishedAt: null,
  }),
  // 64 deltas: the largest paper we have is 29 pages, so one paper never forces a base
  // write, and 64 tiny projections replay in microseconds.
  checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 64,
});

export const GradableUnitDoc = defineDocFamily<GradableUnit, string>({
  kind: "spm.analysis.gradableUnit",
  version: 2,
  scope: "session",
  family: true,
  initial: emptyUnit,
  checkpointWhen: () => true,
});

/** Which analysis is current, and what it was computed from (contract §2.3). */
export type ManifestDoc = {
  /** Absent on historical runs. Set once by the future v4 run admission. */
  readonly extractionVersion?: ExtractionVersion;
  readonly structure?: import("./structure-projection.js").StructureManifest;
  readonly runId: string | null;
  readonly paperType?: import("@shared/types.js").PaperType;
  readonly schemaSnapshot: import("./schema-parser.js").ParsedSchema | null;
  readonly status: AnalysisStatus;
  readonly questionSha256: string | null;
  readonly schemeSha256: string | null;
  /**
   * The page ranges the ANALYSIS was made with (owner §15b.3 stores the selection here).
   */
  readonly pageRanges: { readonly question: string | null; readonly scheme: string | null };
  /**
   * The page ranges the USER currently has selected.
   *
   * Distinct from `pageRanges` on purpose: staleness is "the analysis was made with something
   * other than what is selected now", and a single field cannot express both sides of that
   * comparison (review round 2, finding 3). Persisted so a restart does not lose the user's
   * choice and report a spurious `stale`.
   */
  readonly selectedRanges: { readonly question: string | null; readonly scheme: string | null };
  /**
   * Has the user's selection ever been EXPLICITLY recorded?
   *
   * `selectedRanges` alone cannot answer this, because `{question: null, scheme: null}` is a
   * legitimate selection meaning "All". Without this flag, "All" is indistinguishable from
   * "never saved", so changing a narrow range to All did not look like a change and a stale
   * retry was allowed to run (review round 5, finding 1).
   */
  readonly selectedRangesSaved: boolean;
  /**
   * The pair verdict, derived from committed pages (contract §16c).
   *
   * Stored on the manifest because contract §2.3 declares it there and because the session
   * summary mirrors it: a reader must be able to tell a suspicious pair from a paired one
   * without replaying the comparison. It is a **derived** value — recomputed on every
   * evaluation, never incremented (owner §29.7).
   */
  readonly pairing: "paired" | "suspicious" | "unknown";
  /** Why the pair is suspicious. Empty for `paired` and `unknown` (owner §29.1/§29.7). */
  readonly pairingReasons: string[];
  /**
   * How complete the evidence behind `pairing` was (owner §29.2/§29.3).
   *
   * A separate field on purpose: `suspicious` on one committed page and `suspicious` over the
   * whole paper are different claims, and folding coverage into the status would erase that.
   */
  readonly pairingCoverage: "complete" | "partial" | "none";
  /** Selected pages that did not commit, so the warning can name the missing evidence. */
  readonly pairingMissingPages: string[];
  readonly parentTotalMarks: Record<string, number>;
  readonly parentMaximumConflicts: Record<string, { printed: number[]; childrenMaximum: number | null }>;
  /** Owner-excluded units of the current run; absent in pre-removal manifests. */
  readonly removedUnitIds?: string[];
  readonly questionRepairs?: Record<string, import("@shared/analysis.js").QuestionRepairRecord>;
  readonly pageKeys: string[];
  readonly previous: string[];
} & JsonObject;

export const AnalysisManifestDoc = defineDoc<ManifestDoc>({
  kind: "spm.analysis.manifest",
  version: 2,
  scope: "session",
  initial: (): ManifestDoc => ({
    runId: null,
    schemaSnapshot: null,
    status: "not_started",
    questionSha256: null,
    schemeSha256: null,
    pageRanges: { question: null, scheme: null },
    selectedRanges: { question: null, scheme: null },
    selectedRangesSaved: false,
    pairing: "unknown",
    pairingReasons: [],
    pairingCoverage: "none",
    pairingMissingPages: [],
    parentTotalMarks: {},
    parentMaximumConflicts: {},
    removedUnitIds: [],
    pageKeys: [],
    previous: [],
  }),
  // Rewritten rarely (start, finish, range change) and always whole.
  checkpointWhen: () => true,
});
