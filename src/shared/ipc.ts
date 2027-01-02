/**
 * IPC channel names and their request/response shapes.
 *
 * One table, imported by both sides. The renderer's preload exposes exactly
 * these channels and nothing else (spec: secure defaults, no `nodeIntegration`,
 * no remote module).
 *
 * Naming: `<domain>:<verb>`. Domains are `app`, `provider`, `subject`,
 * `session`, `schema`, `notify`.
 */

import type { AnalysisStatus, ActivePageKeys, RemainingPages, AnalysisEta, SettledPage, SlowPageKeys, PageRangeSpec, PaperSlot, PageAnalysis, GradingState, AgentLogRequest, AgentLogPage, PageMapState } from "./analysis.js";
import type { PairingCoverage, PairingReason, PairingStatus } from "./pairing.js";
import type * as V from "./voice.js";
import type * as P from "./practice.js";
import type { PdfRenderCachePage, PdfRenderCacheKey, PdfRenderCacheLookup, PdfRenderCacheUsage } from "./pdf-render-cache.js";
import type { CoverAddress, CoverInk, CoverInkSave, CoverPreview, CoverThumbSave } from "./cover-preview.js";
import type {
  InspectedArchive,
  SessionExportPreview,
  SessionExportRequest,
  SessionExportResult,
  SessionImportRequest,
  SubjectExportPreview,
  SubjectExportRequest,
  SubjectImportRequest,
  SubjectImportResult,
} from "./session-archive.js";
import type {
  AppNotification,
  PdfRendererLog,
  Bootstrap,
  CreateSessionInput,
  DiscoveredModel,
  PdfSlot,
  ProviderInput,
  ProviderProbe,
  ProviderSummary,
  ProviderTestResult,
  Result,
  SchemaRef,
  AgentPromptRef,
  RoleRoutingTable, PluginRoleRoutingTable,
  SessionStatusDot,
  SessionSummary,
  Subject,
  SubjectSettings,
} from "./types.js";

/**
 * Requests that go renderer -> main. Every one returns `Result<T>`.
 *
 * Deliberately absent, and must stay absent:
 *   - any channel that returns an API key
 *   - any channel that takes a filesystem path other than a PDF chosen through
 *     the OS dialog (main re-validates and copies; the renderer never gets a
 *     writable path)
 */
export type DraftFlushStatus = "saved" | "failed" | "busy";

import { PLUGIN_CHANNELS, type PluginsIpc } from "./plugin-ipc.js";

import { UPDATE_CHANNELS, type UpdateIpc, type UpdateStatus } from "./update-ipc.js";
import { BACKUP_CHANNELS, type BackupIpc, type BackupStatus } from "./backup-ipc.js";

export interface IpcContract extends PluginsIpc, BackupIpc, UpdateIpc {
  // --- app ---------------------------------------------------------------
  "app:bootstrap": { request: void; response: Bootstrap };
  "settings:getPluginRoleRouting": { request: undefined; response: PluginRoleRoutingTable };
  "settings:updatePluginRoleRouting": { request: { routing: PluginRoleRoutingTable }; response: PluginRoleRoutingTable };
  "settings:updateRoleRouting": { request: { routing: RoleRoutingTable }; response: RoleRoutingTable };
  "settings:pageTimeout": { request: void; response: number };
  "settings:updatePageTimeout": { request: { seconds: number }; response: number };
  "settings:analysisPreferences": { request: void; response: import("./analysis-preferences.js").AnalysisPreferences };
  "settings:updateAnalysisPreferences": { request: Partial<import("./analysis-preferences.js").AnalysisPreferences>; response: import("./analysis-preferences.js").AnalysisPreferences };
  "renderer:log": { request: PdfRendererLog; response: void };
  // --- window chrome (frameless window; v3.7) ---------------------------
  "window:minimize": { request: void; response: void };
  "window:toggleFullScreen": { request: void; response: { fullScreen: boolean } };
  "window:close": { request: void; response: void };
  "window:draftFlushResult": { request: { requestId: string; status: DraftFlushStatus }; response: void };
  "window:prepareClose": { request: { requestId: string }; response: void };
  "window:closeCancelled": { request: void; response: void };

  // --- providers (spec §20) ---------------------------------------------
  "deepgram:status": {request:void; response:import("./types.js").DeepgramStatus};
  "deepgram:setCredential": {request:{credential:string}; response:{configured:boolean}};
  "deepgram:deleteCredential": {request:void; response:{configured:boolean}};
  "deepgram:setProfile": {request:{sttProfile:import("./types.js").DeepgramProfile}; response:{sttProfile:import("./types.js").DeepgramProfile}};
  "deepgram:test": {request:void; response:{authenticated:true}};
  "provider:list": { request: void; response: readonly ProviderSummary[] };
  "provider:piCatalog": { request: void; response: readonly import("./types.js").PiCatalogModel[] };
  "provider:acp-set-added": { request: boolean; response: void };
  "provider:acp-status": { request: void; response: import("./types.js").AntigravityLoginStatus };
  "provider:acp-discover": { request: void; response: import("./types.js").AntigravityProviderSummary };
  "provider:acp-login": { request: void; response: void };
  "provider:acp-open-login": { request: void; response: void };
  "provider:acp-cancel-login": { request: void; response: void };
  "provider:native-inventory": { request: void; response: readonly import("./types.js").PiNativeFactory[] };
  "provider:native-status": { request: { upstreamId: string }; response: import("./types.js").PiNativeStatus };
  "provider:native-connect": { request: { upstreamId: string }; response: void };
  "provider:native-save-key": { request: { upstreamId: string; key: string }; response: void };
  "provider:native-cancel": { request: { upstreamId: string }; response: void };
  "provider:native-disconnect": { request: { upstreamId: string }; response: void };
  "provider:native-respond": { request: { upstreamId: string; interactionId: string; value: string }; response: void };
  "provider:native-copy": { request: { upstreamId: string; interactionId: string }; response: void };
  "provider:native-open": { request: { upstreamId: string; interactionId: string }; response: void };
  "provider:save": { request: ProviderInput; response: ProviderSummary };
  "provider:delete": { request: { providerId: string }; response: void };
  /** Test + discover in main. Never persists the discovered list. */
  "provider:test": { request: ProviderProbe; response: ProviderTestResult };
  /** Models for a saved provider, from the last successful discovery. */
  "provider:models": {
    request: { providerId: string };
    response: readonly DiscoveredModel[];
  };

  // --- subjects (spec §7) -----------------------------------------------
  "subject:list": { request: void; response: readonly Subject[] };
  "subject:create": {
    request: { name: string; settings: SubjectSettings };
    response: Subject;
  };
  "subject:updateSettings": {
    request: { subjectId: string; settings: Partial<SubjectSettings> };
    response: Subject;
  };
  "subject:rename": {
    request: { subjectId: string; name: string };
    response: Subject;
  };
  /** With saved cards, an explicit choice and matching preflight count are mandatory. */
  "subject:delete": { request: { subjectId: string; choice?: P.PracticeDeleteChoice; expectedCount?: number }; response: void };

  "practice:list": { request: void; response: P.PracticeCard[] };
  "practice:detail": { request: { id: string; displayOnly?: boolean }; response: P.PracticeDetail | null };
  "practice:lookup": { request: V.AnswerAddress; response: P.PracticeCard | null };
  "practice:save": { request: P.PracticeSaveRequest; response: P.PracticeSaveResult };
  "practice:saveBatch": { request: P.PracticeSaveBatchRequest; response: P.PracticeSaveBatchResult };
  "practice:remove": { request: { id: string; revision: number }; response: void };
  "practice:review": { request: P.PracticeReviewRequest; response: P.PracticeCard };
  "practice:draft": { request: { id: string; revision: number; text: string }; response: P.PracticeCard };
  "practice:subjectCount": { request: { subjectId: string }; response: number };
  "practice:source": { request: { id: string }; response: {subjectId:string;sessionId:string} | null };
  "practice:grade": { request: { id: string; revision: number; attemptId: string; answer: string; fsrsConfig?: import("./fsrs.js").FsrsPreferences }; response: P.PracticeCard };
  "practice:cancelGrade": { request: { id: string }; response: void };
  "practice:voiceStart": { request: P.PracticeVoiceAddress; response: V.VoiceStart };
  "practice:voiceChunk": { request: P.PracticeVoiceAddress & { seq: number; pcm: ArrayBuffer }; response: { ackSeq: number } };
  "practice:voiceStop": { request: P.PracticeVoiceStop; response: V.VoiceStopped };
  "practice:voiceTranscript": { request: P.PracticeVoiceTranscript; response: void };
  "practice:voiceState": { request: P.PracticeVoiceState; response: void };
  "practice:normalize": { request: { id: string; revision: number; text: string }; response: P.PracticeCard };

  // --- sessions (spec §7) -----------------------------------------------
  "session:list": {
    request: { subjectId: string };
    response: readonly SessionSummary[];
  };
  /** Opens the OS file picker for one slot; main retains the path behind a token. */
  "session:pickPdf": {
    request: { slot: PdfSlot };
    response: { selectionId: string; fileName: string; bytes: number } | null;
  };
  "session:discardPdfPick": { request: { selectionId: string }; response: void };
  "session:create": { request: CreateSessionInput; response: SessionSummary };
  "session:rename": { request: { subjectId: string; sessionId: string; name: string }; response: SessionSummary };
  "session:setDone": { request: { subjectId: string; sessionId: string; done: boolean }; response: SessionSummary };
  "session:setStatusDot": { request: { subjectId: string; sessionId: string; statusDot: SessionStatusDot | null }; response: SessionSummary };
  "session:getCoverPreview": { request: CoverAddress; response: CoverPreview };
  "session:saveCoverInk": { request: CoverInkSave; response: CoverInk };
  "session:saveCoverThumb": { request: CoverThumbSave; response: boolean };
  "session:delete": {
    request: { subjectId: string; sessionId: string };
    response: void;
  };
  /**
   * Put a chosen PDF into one slot of an EXISTING session (Gate 4).
   *
   * The picker token is the only way a path enters: main resolves it, stamps the session copy,
   * and records the new sha256 and byte count in the session manifest. The renderer never sees a
   * filesystem path and never sees a hash it could compare itself — staleness is main's answer
   * (`analysis:state`). Replacing a slot makes the stored analysis stale (contract §10.2), it
   * does not run anything.
   */
  "session:setPdf": {
    request: { subjectId: string; sessionId: string; slot: PdfSlot; selectionId: string };
    response: SessionSummary;
  };
  /**
   * Remove one slot's PDF from a session (Gate 4).
   *
   * Unlinks the **session copy** only, after the viewer holding it has been torn down by the
   * renderer. The original the user chose is outside this folder and is never touched; the
   * session manifest keeps its recorded hash so §10.2 reports the removal as staleness rather
   * than silently forgetting what was analysed.
   */
  "session:removePdf": {
    request: { subjectId: string; sessionId: string; slot: PdfSlot };
    response: SessionSummary;
  };
  /**
   * Persist the per-slot page selection for a session (Gate 4).
   *
   * Validation against the real page count happens in main, so an out-of-range or empty
   * selection is refused rather than clamped or silently widened (owner §15b.3, contract §16f).
   * Saving a changed selection does not start anything; it makes the stored analysis stale via
   * the one rule in §10.2.
   */
  "session:setPageRanges": {
    request: { subjectId: string; sessionId: string; question: PageRangeSpec; scheme: PageRangeSpec };
    response: SessionSummary;
  };
  "session:exportPreview": {
    request: { subjectId: string; sessionId: string };
    response: SessionExportPreview;
  };
  "session:export": {
    request: SessionExportRequest;
    response: SessionExportResult;
  };
  "session:inspectArchive": {
    request: void;
    response: InspectedArchive | null;
  };
  "session:discardArchivePick": {
    request: { importToken: string };
    response: void;
  };
  "session:importArchive": {
    request: SessionImportRequest;
    response: SessionSummary;
  };
  "subject:exportPreview": {
    request: { subjectId: string };
    response: SubjectExportPreview;
  };
  "subject:export": {
    request: SubjectExportRequest;
    response: SessionExportResult;
  };
  "subject:importArchive": {
    request: SubjectImportRequest;
    response: SubjectImportResult;
  };

  // Derived display bitmaps only; no source paths or analysis data cross here.
  "pdfCache:lookup": { request: { page: PdfRenderCachePage }; response: PdfRenderCacheLookup };
  "pdfCache:read": { request: { key: PdfRenderCacheKey; epoch: number }; response: ArrayBuffer | null };
  "pdfCache:write": { request: { key: PdfRenderCacheKey; epoch: number; bytes: ArrayBuffer }; response: boolean };
  "pdfCache:discard": { request: { key: PdfRenderCacheKey; epoch: number }; response: void };
  "pdfCache:usage": { request: void; response: PdfRenderCacheUsage };
  "pdfCache:clear": { request: void; response: PdfRenderCacheUsage };

  // --- schemas (spec §16) -----------------------------------------------
  "schema:list": { request: void; response: readonly SchemaRef[] };
  /** One schema file's Markdown, exactly as it is on disk. */
  "schema:read": { request: { id: string }; response: string };
  /** Create or replace a user schema. Bundled files are never written. */
  "schema:write": { request: { id: string; text: string }; response: SchemaRef };
  /** Remove a user schema. Refused for a bundled one. */
  "schema:delete": { request: { id: string }; response: void };

  // --- agent prompt files (spec §20) ------------------------------------
  "agent:list": { request: void; response: readonly AgentPromptRef[] };
  "agent:read": { request: { id: string }; response: string };
  "agent:write": { request: { id: string; text: string }; response: AgentPromptRef };
  "agent:restore": { request: { id: string }; response: { file: AgentPromptRef; text: string } };

  // --- analysis (contract §9) -------------------------------------------
  /** Current run status. A background row read never retains or creates an idle database. */
  "analysis:state": {
    request: { subjectId: string; sessionId: string; background?: boolean };
    response: {
      readonly status: string;
      readonly runId: string | null;
      readonly pagesTotal: number;
      readonly pagesDone: number;
      readonly pagesFailed: number;
      readonly modelCalls: number;
      /**
       * The failed pages of the current run, so a Retry control can name them (Gate 4).
       *
       * Part of the state read rather than its own channel: it is the same durable read, it is
       * bounded by the run's own page set (at most a few hundred small keys), and a separate
       * channel would be a second place that could disagree about which run is current.
       */
      readonly failedPages: readonly { readonly pageKey: string; readonly pageNumber: number; readonly slot: PaperSlot; readonly error: string | null }[];
      /** Current selected physical pages and their durable evidence, never count-derived. */
      readonly pageStates: readonly PageMapState[];
      /** Sequence and active pages from the same run's last progress publication. */
      readonly pageProgressSeq: number;
      readonly activePageKeys: ActivePageKeys;
      readonly activePageKeysBySlot?: import("./analysis.js").ActivePageKeyLists;
      /** Staleness as main derives it on this read (§10.2). A renderer must not compute it. */
      readonly stale: boolean;
      readonly staleReasons: readonly string[];
      readonly promptChanged: boolean;
      readonly schemaContextChanged?: boolean;
      readonly structure?: import("./analysis.js").StructureSummary;
    };
  };
  /**
   * Ask the renderer what to rasterise and start a run.
   *
   * The renderer already knows the page count, because it opened the PDF. Main validates
   * the *selection* against that count; it does not re-open the PDF to count pages.
   */
  "analysis:start": {
    request: {
      subjectId: string;
      sessionId: string;
      questionPageRange: PageRangeSpec;
      schemePageRange: PageRangeSpec;
      questionPageCount: number;
      schemePageCount: number;
      /** Explicitly confirmed new run, even if the previous run is resumable. */
      fresh?: boolean;
      paperType?: import("./types.js").PaperType;
    };
    response: {
      readonly runId: string;
      readonly status: string;
      readonly pagesTotal: number;
      readonly pagesDone: number;
      readonly pagesFailed: number;
      readonly modelCalls: number;
    };
  };
  "analysis:stop": {
    request: { subjectId: string; sessionId: string };
    response: { readonly stopping: true };
  };
  "analysis:retryPage": {
    request: { subjectId: string; sessionId: string; pageKey: string };
    response: { readonly runId: string; readonly status: string };
  };
  /** Repair all failed pages in the expected current run under one main-owned claim. */
  "analysis:retryFailed": {
    request: { subjectId: string; sessionId: string; runId: string };
    response: { readonly runId: string; readonly status: AnalysisStatus };
  };
  "analysis:retryStructure": {
    request: { subjectId: string; sessionId: string; runId: string };
    response: { readonly runId: string; readonly status: AnalysisStatus };
  };
  /** One page's committed analysis, for the overlay (Gate 4). */
  "analysis:page": {
    request: { subjectId: string; sessionId: string; pageKey: string };
    response: PageAnalysis | null;
  };
  /**
   * One stitched question unit (contract §2.4, §9).
   *
   * Returns `null` when the question does not exist in the current run, rather than throwing:
   * asking for a unit that is not there is an ordinary outcome, not a failure.
   */
  "analysis:unit": {
    request: { subjectId: string; sessionId: string; unitId: string };
    response: import("@shared/gradable-unit.js").GradableUnit | null;
  };
  /**
   * Every stitched unit of the current run, for the overlay (Gate 4).
   *
   * `analysis:unit` takes a **known** unit id, and the renderer cannot know the ids without
   * guessing them from the paper's wording (spec §22 rules 3–4) or re-implementing stitching. A
   * bounded, main-side projection is the alternative the handoff names: main already derives the
   * units, so this returns the derivation it would have served one-at-a-time. Same read path, same
   * quiet re-derivation, no model call. Bounded by the run's own question count.
   */
  "analysis:units": {
    request: { subjectId: string; sessionId: string };
    response: readonly import("@shared/gradable-unit.js").GradableUnit[];
  };
  "analysis:removeUnit": { request: V.AnswerAddress; response: void };
  /**
   * Pre-Start figures for the confirm dialog (contract §9.6, §11; owner §15b.2/§15b.4).
   *
   * A **read**: it projects committed knowledge — real page counts, the shipped routing rule and
   * the §11 measured sample — and starts nothing. No model call, no render, no Harness opened
   * for work. Only the local page counts and selected ranges are needed.
   */
  "analysis:estimate": {
    request: {
      subjectId: string;
      sessionId: string;
      questionPageRange: PageRangeSpec;
      schemePageRange: PageRangeSpec;
    };
    /** null means the local walk was superseded or canceled on Close. */
    response: import("@shared/analysis.js").AnalysisEstimate | null;
  };
  /**
   * The renderer hands one page's PNG to main (contract §8).
   *
   * `bytes` travels as an `ArrayBuffer`: structured-cloned, not a view of a shared
   * buffer, and never a canvas handle or a filesystem path.
   */
  "analysis:submitBitmap": {
    request: {
      subjectId: string;
      sessionId: string;
      runId: string;
      pageKey: string;
      longEdgePx: number;
      pixelWidth: number;
      pixelHeight: number;

      requestId: string;
      purpose: "analysis" | "grading";
      reason: "initial" | "fallback_after_cap";
    } & ({ kind: "image"; bytes: ArrayBuffer; sha256: string; mimeType: string } |
      { kind: "blank"; bytes?: never; sha256?: never; mimeType?: never });
    response:
      | { readonly accepted: true; readonly pageKey: string; readonly bytes: number }
      | { readonly accepted: false; readonly code: string; readonly message: string; readonly retryLongEdgePx?: number };
  };
  /**
   * Main asks the renderer to rasterise one page (contract §9.1).
   *
   * The image can only be produced in the renderer (owner §4) while main decides which
   * page is next, so this is the one direction the §9 table did not cover. The renderer
   * answers by calling `analysis:submitBitmap`; there is no response on this channel.
   */
  "analysis:requestPage": {
    request: {
      subjectId: string;
      sessionId: string;
      runId: string;
      pageKey: string;
      slot: PaperSlot;
      pageNumber: number;
      longEdgePx: number;
      reason: "initial" | "fallback_after_cap";
      requestId: string;
      purpose: "analysis" | "grading";
      captureId?: string;
      encoding?: { readonly mimeType: "image/png" | "image/webp"; readonly quality?: number };
    };
    response: void;
  };

  /** Close the session harness (contract §16b). Used by delete and by switching sessions. */
  "analysis:closeHarness": {
    request: { subjectId: string; sessionId: string; checkOnly?: boolean; keepActiveAnalysis?: boolean };
    response: { readonly closed: boolean; readonly analysisActive?: boolean; readonly captureActive?: boolean };
  };

  // --- notifications (spec §19) -----------------------------------------
  /** Main -> renderer push. Not request/response. */
  "voice:sessionOpen": { request: V.VoiceSessionOpenRequest; response: V.VoiceSessionOpen };
  "voice:holdStart": { request: V.VoiceHoldStart; response: void };
  "voice:holdChunk": { request: V.VoiceHoldChunk; response: { ackSeq: number } };
  "voice:holdCut": { request: V.VoiceHoldCut; response: V.VoiceHoldCutResult };
  "voice:sessionClose": { request: V.VoiceSessionClose; response: void };
  "voice:sessionState": { request: V.VoiceSessionEvent; response: void };
  "voice:utteranceTranscript": { request: V.VoiceUtteranceTranscript; response: void };
  "voice:pipeline": { request: V.VoicePipelineEvent; response: void };
  "voice:start": { request: V.VoiceStartRequest; response: V.VoiceStart };
  "voice:chunk": { request: V.VoiceChunk; response: { ackSeq: number } };
  "voice:stop": { request: V.VoiceStop; response: V.VoiceStopped };
  "voice:transcript": { request: V.VoiceTranscript; response: void };
  "voice:state": { request: V.VoiceState; response: void };
  "answer:get": { request: V.AnswerAddress; response: { answer: V.StoredAnswer | null } };
  "answer:draftGet": { request: V.AnswerAddress; response: V.AnswerDraft };
  "answer:draftSave": { request: V.AnswerDraftSave; response: V.AnswerDraft };
  "answer:listDrafts": { request: V.AnswerRun; response: V.AnswerDraftSummary[] };
  "answer:listAnswered": { request: V.AnswerRun; response: { unitId: string; revision: number }[] };
  "answer:review": { request: V.ReviewAnswer; response: V.ReviewedAnswer };
  "answer:normalize": { request: V.NormalizeAnswer; response: V.NormalizedAnswer };
  "answer:send": { request: V.SendAnswer; response: V.AnswerReceipt };
  "answer:choice": { request: V.SaveChoice; response: { unitId: string; revision: number; answered: boolean } };
  "handwriting:save": { request: V.HandwritingSave; response: V.AnswerReceipt };
  "agentLog:export": { request: Pick<AgentLogRequest, "subjectId" | "sessionId">; response: "saved" | "canceled" | "shared" };
  "agentLog:read": { request: AgentLogRequest; response: AgentLogPage };
  "grading:state": { request: V.AnswerRun; response: GradingState };
  "grading:start": { request: V.AnswerRun; response: GradingState };
  "grading:startUnit": { request: V.AnswerAddress & { expectedAnswerRevision: number; choiceOnly?: true }; response: GradingState };
  "grading:retry": { request: V.AnswerAddress & { expectedAnswerRevision?: number }; response: GradingState };
  "grading:clear": { request: V.AnswerAddress & { expectedAnswerRevision: number; expectedGradingInputDigest: string; expectedCommittedAt: number }; response: GradingState };
  "grading:stop": { request: V.AnswerRun; response: void };
  "questionRepair:read": { request: import("./analysis.js").QuestionRead; response: import("./analysis.js").QuestionPreview };
  "questionRepair:apply": { request: import("./analysis.js").QuestionApply; response: void };
  "questionRepair:restore": { request: V.AnswerAddress; response: void };
  "schemeRepair:read": { request: import("./analysis.js").SchemeRead; response: import("./analysis.js").SchemePreview };
  "schemeRepair:apply": { request: import("./analysis.js").SchemeApply; response: void };
  "schemeRepair:restore": { request: V.AnswerAddress; response: void };
  "notify:push": { request: AppNotification; response: void };
  "notify:dismiss": { request: { id: string }; response: void };

  /**
   * Main -> renderer run progress (contract §9, Gate 3c).
   *
   * Small, monotone and sequence-numbered so the renderer can drop a duplicate or a stale
   * event without guessing: a `seq` that does not advance is ignored, which is what makes a
   * replayed or out-of-order push harmless.
   */
  "analysis:progress": {
    request: {
      readonly subjectId: string;
      readonly sessionId: string;
      readonly runId: string;
      /** Monotone within one run; a renderer ignores a value that does not advance. */
      readonly seq: number;
      readonly status: string;
      readonly pagesDone: number;
      readonly pagesTotal: number;
      readonly pagesFailed: number;
      readonly modelCalls: number;
      readonly currentPageKey: string | null;
      readonly currentPageKeys: ActivePageKeys;
      readonly activePageKeysBySlot?: import("./analysis.js").ActivePageKeyLists;
      readonly settledPage: SettledPage | null;
      readonly remainingPages: RemainingPages;
      readonly eta: AnalysisEta | null;
      readonly slowPages: SlowPageKeys;
      readonly slowPageKeys?: import("./analysis.js").SlowPageKeyLists;
      readonly structureState?: import("./analysis.js").StructureState;
      /** The pair verdict, so a UI can show it without a second round trip. */
      readonly pairing: PairingStatus;
      readonly pairingReasons: readonly PairingReason[];
      readonly pairingCoverage: PairingCoverage;
    };
    response: void;
  };
}

export type IpcChannel = keyof IpcContract;
export type IpcRequest<C extends IpcChannel> = IpcContract[C]["request"];
export type IpcResponse<C extends IpcChannel> = IpcContract[C]["response"];

/** Channels the renderer may invoke. Everything else is main-only. */
export const INVOKABLE_CHANNELS = [
  ...PLUGIN_CHANNELS,
  ...BACKUP_CHANNELS,
  ...UPDATE_CHANNELS,
  "app:bootstrap",
  "settings:getPluginRoleRouting", "settings:updatePluginRoleRouting",
  "settings:updateRoleRouting",
  "settings:pageTimeout",
  "settings:updatePageTimeout",
  "settings:analysisPreferences",
  "settings:updateAnalysisPreferences",
  "deepgram:status", "deepgram:setCredential", "deepgram:deleteCredential", "deepgram:setProfile", "deepgram:test",
  "provider:list",
  "provider:piCatalog",
  "provider:acp-set-added", "provider:acp-status", "provider:acp-discover",
  "provider:acp-login", "provider:acp-open-login", "provider:acp-cancel-login",
  "provider:native-inventory", "provider:native-status", "provider:native-connect", "provider:native-save-key", "provider:native-cancel",
  "provider:native-disconnect", "provider:native-respond", "provider:native-open", "provider:native-copy",
  "provider:save",
  "provider:delete",
  "provider:test",
  "provider:models",
  "subject:list",
  "subject:create",
  "subject:updateSettings",
  "subject:rename",
  "subject:delete",
  "practice:list", "practice:detail", "practice:lookup", "practice:save", "practice:saveBatch", "practice:remove", "practice:review",
  "practice:draft", "practice:subjectCount", "practice:source", "practice:grade", "practice:cancelGrade",
  "practice:voiceStart", "practice:voiceChunk", "practice:voiceStop", "practice:normalize",
  "session:list",
  "session:pickPdf",
  "session:discardPdfPick",
  "session:create",
  "session:rename",
  "session:setDone",
  "session:setStatusDot",
  "session:getCoverPreview",
  "session:saveCoverInk",
  "session:saveCoverThumb",
  "session:delete",
  "session:setPdf",
  "session:removePdf",
  "session:setPageRanges",
  "session:exportPreview",
  "session:export",
  "session:inspectArchive",
  "session:discardArchivePick",
  "session:importArchive",
  "subject:exportPreview",
  "subject:export",
  "subject:importArchive",
  "pdfCache:lookup", "pdfCache:read", "pdfCache:write", "pdfCache:discard",
  "pdfCache:usage", "pdfCache:clear",
  "schema:list",
  "schema:read",
  "schema:write",
  "schema:delete",
  "agent:list", "agent:read", "agent:write", "agent:restore",
  "voice:sessionOpen", "voice:holdStart", "voice:holdChunk", "voice:holdCut", "voice:sessionClose",
  "voice:start", "voice:chunk", "voice:stop",
  "answer:get", "answer:draftGet", "answer:draftSave", "answer:listDrafts", "answer:listAnswered", "answer:review", "answer:normalize", "answer:send",
  "answer:choice", "handwriting:save",
  "agentLog:read", "agentLog:export",
  "grading:state", "grading:start", "grading:startUnit", "grading:retry", "grading:clear", "grading:stop",
  "schemeRepair:read", "schemeRepair:apply", "schemeRepair:restore",
  "questionRepair:read", "questionRepair:apply", "questionRepair:restore",
  "notify:dismiss",
  "renderer:log",
  "analysis:state",
  "analysis:start",
  "analysis:stop",
  "analysis:retryPage",
  "analysis:retryFailed",
  "analysis:retryStructure",
  "analysis:page",
  "analysis:unit",
  "analysis:units",
  "analysis:removeUnit",
  "analysis:estimate",
  "analysis:submitBitmap",
  "analysis:closeHarness",
  "window:minimize",
  "window:toggleFullScreen",
  "window:close",
  "window:draftFlushResult",
] as const satisfies readonly IpcChannel[];

/** Channels main pushes to the renderer. */
export const PUSH_CHANNELS = [
  "backup:statusChanged",
  "update:stateChanged",
  "notify:push",
  "window:prepareClose", "window:closeCancelled",
  "voice:sessionState", "voice:utteranceTranscript", "voice:pipeline",
  "voice:transcript", "voice:state",
  "practice:voiceTranscript", "practice:voiceState",
  "analysis:requestPage",
  "analysis:progress",
] as const satisfies readonly IpcChannel[];

export type InvokableChannel = (typeof INVOKABLE_CHANNELS)[number];
export type PushChannel = (typeof PUSH_CHANNELS)[number];

/**
 * The renderer-facing surface. Preload builds exactly this object.
 * `Result` everywhere: a rejected promise across IPC loses the error shape.
 */
export type HarnessApi = {
  [C in InvokableChannel]: (request: IpcRequest<C>) => Promise<Result<IpcResponse<C>>>;
} & {
  /** Subscribe to main-pushed notifications. Returns an unsubscribe function. */
  onDraftFlush(listener: (request: IpcRequest<"window:prepareClose">) => void): () => void;
  onCloseCancelled(listener: () => void): () => void;
  onNotification(listener: (notification: AppNotification) => void): () => void;
  /**
   * Subscribe to page rasterisation requests (contract §9.1).
   *
   * Returns an unsubscribe function, exactly like `onNotification`, so a bridge that stops
   * cannot leave a handler writing into a dead document.
   */
  onAnalysisRequestPage(listener: (request: IpcRequest<"analysis:requestPage">) => void): () => void;
  /**
   * Subscribe to run progress (contract §9, Gate 3c).
   *
   * Returns an unsubscribe function like every other listener, so a component that unmounts
   * cannot leave a handler writing into a dead tree.
   */
  onAnalysisProgress(listener: (progress: IpcRequest<"analysis:progress">) => void): () => void;
  onVoiceSessionState(listener: (event: V.VoiceSessionEvent) => void): () => void;
  onVoiceUtteranceTranscript(listener: (event: V.VoiceUtteranceTranscript) => void): () => void;
  onVoicePipeline(listener: (event: V.VoicePipelineEvent) => void): () => void;
  onVoiceTranscript(listener: (event: V.VoiceTranscript) => void): () => void;
  onVoiceState(listener: (event: V.VoiceState) => void): () => void;
  onPracticeTranscript(listener: (event: P.PracticeVoiceTranscript) => void): () => void;
  onUpdateState(listener: (status: UpdateStatus) => void): () => void;
  onBackupStatus(listener: (status: BackupStatus) => void): () => void;
  onPracticeState(listener: (event: P.PracticeVoiceState) => void): () => void;
};
