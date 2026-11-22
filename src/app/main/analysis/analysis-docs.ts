/**
 * The Durable Documents the page path uses (contract §2, decisions §1).
 *
 * Three Documents in Gate 3b-i:
 *
 * | Document | Scope | Declarations |
 * |---|---|---|
 * | `PageAnalysisDoc` | session, **family** keyed by `pageKey` | `initial(seed)`, `checkpointWhen: () => true` |
 * | `RunStateDoc` | conversation | `history: "latest"`, `fork: "initial"`, `checkpointWhen: deltas >= 64` |
 * | `AnalysisManifestDoc` | session | `initial()`, `checkpointWhen: () => true` |
 *
 * `QuestionUnit` (§2.4) is **not** declared here: stitching is Gate 3c, and declaring a
 * document nothing writes would be scaffolding a later gate.
 *
 * The declarations are constrained by the installed package, not by preference: for
 * `scope: "session"` the types make `history`/`fork` **`never`**, so declaring them is a
 * compile error (spec §4A.4, contract §19.1). `initial()` is mandatory on a singleton.
 * `PageAnalysisDoc` is appended **once and never mutated** — a committed page is the
 * record that the page is done, which is what makes crash recovery free.
 *
 * `JsonObject` is intersected into every document type because `defineDoc` requires an
 * index signature; the intersection keeps the real field types instead of widening to
 * `JsonValue` (proved with `tsc` before writing this file).
 */

import { defineDoc, defineDocFamily } from "@earendil-works/pi-durable";
import type { JsonObject } from "@earendil-works/pi-durable";
import type {
  AnalysisStatus,
  PageError,
  PageStatus,
  PaperSlot,
  PromptProvenance,
  RenderSettings,
  RequestSettings,
  UsageRecord,
} from "@shared/analysis.js";

/**
 * JSON-shaped mirrors of the shared field types.
 *
 * Durable documents are `JsonObject`, whose index signature admits `JsonValue[]` but
 * **not** `readonly T[]`. The shared types use readonly arrays because consumers must
 * not mutate committed data; these mirrors are the store representation, and
 * `toPageBlocks`/`toFigures` copy into them at commit time. Keeping the two shapes
 * separate avoids weakening the read-side types just to satisfy storage.
 */
/** Counts of what the digital producer read from a page. No text, no image. */
export type EvidenceDoc = {
  readonly items: number;
  readonly boldItems: number;
  readonly underlinedItems: number;
  readonly figures: number;
  readonly ruleCandidates: number;
} & JsonObject;

export type BoxDoc = {
  readonly unit: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type BlockDoc = {
  readonly number: string;
  readonly box: BoxDoc;
  /** The block's verbatim text, when a producer had one (digital). */
  readonly text: string | null;
  readonly children: string[];
  readonly observations: {
    readonly observationId: string;
    readonly role: string;
    readonly label: string;
    readonly value: number | null;
  }[];
  readonly stimulusRefs: string[];
  readonly figureRefs: string[];
} & JsonObject;

export type FigureDoc = {
  readonly figureId: string;
  readonly box: BoxDoc;
  readonly caption: string | null;
  readonly shared: boolean;
} & JsonObject;

/** One page's committed record. Field list: contract §2.1, nothing elided. */
export type PageDoc = {
  readonly pageKey: string;
  readonly runId: string;
  readonly slot: PaperSlot;
  readonly pageNumber: number;
  readonly producer: "vision" | "digital";
  readonly status: PageStatus;
  readonly approachEvidence: { readonly textRuns: number };
  /** The page's own height in PDF points; a `pdf-points` box is unusable without it. */
  readonly pageHeightPt: number;
  /** What the digital producer read, when the page was digital (counts only). */
  readonly nativeEvidence: EvidenceDoc | null;
  readonly transcript: string;
  readonly sectionHeading: string | null;
  readonly sectionTag: string;
  readonly blocks: BlockDoc[];
  readonly figures: FigureDoc[];
  readonly confidence: number;
  readonly prompt: PromptProvenance;
  readonly modelId: string;
  readonly providerId: string;
  readonly renderSettings: RenderSettings;
  readonly requestSettings: RequestSettings;
  readonly usage: UsageRecord;
  readonly latencyMs: number;
  readonly attempts: number;
  readonly flags: string[];
  readonly error: PageError | null;
  readonly committedAt: number;
} & JsonObject;

/**
 * One page per family member, keyed by `pageKey` (`q:07`, `s:03`).
 *
 * `checkpointWhen: () => true` because a page is written once and never mutated: delta
 * storage would store a base *and* deltas of an immutable value.
 */
export const PageAnalysisDoc = defineDocFamily<PageDoc, string>({
  kind: "spm.analysis.page",
  version: 1,
  scope: "session",
  family: true,
  initial: (seed: string): PageDoc => ({
    pageKey: String(seed),
    runId: "",
    slot: "question",
    pageNumber: 0,
    producer: "vision",
    status: "failed",
    approachEvidence: { textRuns: 0 },
    pageHeightPt: 0,
    nativeEvidence: null,
    transcript: "",
    sectionHeading: null,
    sectionTag: "unspecified",
    blocks: [],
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
  readonly status: PageStatus;
  readonly errorCode: PageError["code"] | null;
  readonly modelId: string;
  readonly latencyMs: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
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

/**
 * One stitched question unit per question id (contract §2.4).
 *
 * Declared here because Gate 3c writes it. The declarations are the ones contract §2.4
 * recorded, and they are the ones the installed package permits:
 *
 * | Declaration | Value | Reason |
 * |---|---|---|
 * | `scope` | `session` | A unit spans pages, so it cannot be page- or task-scoped. |
 * | `history` / `fork` | *(not declarable)* | `never` for session scope — the same compile constraint as the other session docs (spec §4A.4). |
 * | `checkpointWhen` | `() => true` | Stitching is **idempotent**, so the unit is recomputed from committed pages and replaced whole: a base every time is correct and cheap. |
 * | family key | `unitId` (`1(c)`, `2(a)`) | One document per question, so a stale unit can be recomputed alone. |
 *
 * The family key is `<runId>/<slot>/<unitId>` rather than a bare `unitId`, for the same reason a
 * page is stored at a run-scoped address: a re-run must not overwrite the units the previous
 * analysis produced, or the pairing evidence for the earlier run would be destroyed. The
 * document's own `unitId` field stays the question identity a reader asks for, so a caller never
 * has to encode it.
 */
export type UnitDoc = {
  readonly unitId: string;
  readonly identity: "resolved" | "unresolved";
  readonly runId: string;
  readonly slot: PaperSlot;
  readonly fragments: {
    readonly pageAddress: string;
    readonly pageKey: string;
    readonly slot: PaperSlot;
    readonly pageNumber: number;
    readonly box: BoxDoc | null;
    readonly boxUnit: string | null;
    readonly sources: { blockIndex: number; printedNumber: string; box: BoxDoc }[];
    readonly pageHeightPt: number;
    readonly text: string | null;
  }[];
  readonly romanChildren: string[];
  readonly marks: {
    readonly role: string;
    readonly label: string;
    readonly value: number | null;
    readonly pageKey: string;
    readonly observationId: string;
    readonly printedNumber: string;
  }[];
  readonly duplicateMarks: {
    readonly role: string;
    readonly label: string;
    readonly value: number | null;
    readonly pageKey: string;
    readonly observationId: string;
    readonly printedNumber: string;
  }[];
  readonly stimulusRefs: string[];
  readonly figureRefs: string[];
  readonly sectionTag: string;
  readonly drift: { readonly kind: string; readonly detail: string }[];
} & JsonObject;

export const QuestionUnitDoc = defineDocFamily<UnitDoc, string>({
  kind: "spm.analysis.questionUnit",
  version: 1,
  scope: "session",
  family: true,
  initial: (seed: string): UnitDoc => ({
    unitId: String(seed),
    identity: "unresolved",
    runId: "",
    slot: "question",
    fragments: [],
    romanChildren: [],
    marks: [],
    duplicateMarks: [],
    stimulusRefs: [],
    figureRefs: [],
    sectionTag: "unspecified",
    drift: [],
  }),
  checkpointWhen: () => true,
});

/** The document key for one unit: run-scoped, slot-scoped, then the question identity. */
export function unitDocKey(runId: string, slot: PaperSlot, unitId: string): string {
  return `${runId}/${slot}/${unitId}`;
}

/** Which analysis is current, and what it was computed from (contract §2.3). */
export type ManifestDoc = {
  readonly runId: string | null;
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
  /**
   * The printed-total comparison (contract §16c-bis, round 1 finding R4).
   *
   * Stored because it was previously computed only by tests: the helper existed, nothing called
   * it, and a committed standalone total was dropped before it could be compared. `kind` carries
   * `not_comparable` with its own reason, which is a real outcome and not a failure.
   */
  readonly totalsKind: "verified" | "mismatch" | "not_comparable" | "unknown";
  readonly totalsReason: string | null;
  readonly totalsDetected: number | null;
  readonly printedTotals: { slot: PaperSlot; pageKey: string; observationId: string; label: string; value: number; sectionTag: string | null }[];
  readonly unresolvedUnitIds: string[];
  readonly previous: string[];
} & JsonObject;

export const AnalysisManifestDoc = defineDoc<ManifestDoc>({
  kind: "spm.analysis.manifest",
  version: 1,
  scope: "session",
  initial: (): ManifestDoc => ({
    runId: null,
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
    totalsKind: "unknown",
    totalsReason: null,
    totalsDetected: null,
    printedTotals: [],
    unresolvedUnitIds: [],
    previous: [],
  }),
  // Rewritten rarely (start, finish, range change) and always whole.
  checkpointWhen: () => true,
});

/** Copy the read-side block shape into the store shape (readonly → JSON array). */
export function toBlockDocs(blocks: readonly import("@shared/analysis.js").PageBlock[]): BlockDoc[] {
  return blocks.map((block) => ({
    number: block.number,
    box: { ...block.box },
    text: block.text ?? null,
    children: [...block.children],
    observations: block.observations.map((observation) => ({
      observationId: observation.observationId,
      role: observation.role,
      label: observation.label,
      value: observation.value,
    })),
    stimulusRefs: [...block.stimulusRefs],
    figureRefs: [...block.figureRefs],
  }));
}

/** Copy the read-side figure shape into the store shape. */
export function toFigureDocs(figures: readonly import("@shared/analysis.js").FigureRef[]): FigureDoc[] {
  return figures.map((figure) => ({
    figureId: figure.figureId,
    box: {
      unit: figure.box.unit as import("@shared/analysis.js").BoxUnit,
      x: figure.box.x,
      y: figure.box.y,
      width: figure.box.width,
      height: figure.box.height,
    },
    caption: figure.caption,
    shared: figure.shared,
  }));
}

/** Read back the shared block shape from stored data. */
export function fromBlockDocs(blocks: readonly BlockDoc[]): readonly import("@shared/analysis.js").PageBlock[] {
  return blocks.map((block) => ({
    number: block.number,
    box: {
      unit: block.box.unit as import("@shared/analysis.js").BoxUnit,
      x: block.box.x,
      y: block.box.y,
      width: block.box.width,
      height: block.box.height,
    },
    children: [...block.children],
    observations: block.observations.map((observation) => ({
      observationId: observation.observationId,
      role: observation.role as import("@shared/analysis.js").MarkRole,
      label: observation.label,
      value: observation.value,
    })),
    stimulusRefs: [...block.stimulusRefs],
    figureRefs: [...block.figureRefs],
    ...(block.text === null ? {} : { text: block.text }),
  }));
}

/** Read back the shared figure shape from stored data. */
export function fromFigureDocs(figures: readonly FigureDoc[]): readonly import("@shared/analysis.js").FigureRef[] {
  return figures.map((figure) => ({
    figureId: figure.figureId,
    box: {
      unit: figure.box.unit as import("@shared/analysis.js").BoxUnit,
      x: figure.box.x,
      y: figure.box.y,
      width: figure.box.width,
      height: figure.box.height,
    },
    caption: figure.caption,
    shared: figure.shared,
  }));
}
