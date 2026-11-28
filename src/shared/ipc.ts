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

import type { PageRangeSpec, PaperSlot, PageAnalysis } from "./analysis.js";
import type { PairingCoverage, PairingReason, PairingStatus } from "./pairing.js";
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
  RoleRoutingTable,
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
export interface IpcContract {
  // --- app ---------------------------------------------------------------
  "app:bootstrap": { request: void; response: Bootstrap };
  "settings:updateRoleRouting": { request: { routing: RoleRoutingTable }; response: RoleRoutingTable };
  "renderer:log": { request: PdfRendererLog; response: void };
  // --- window chrome (frameless window; v3.7) ---------------------------
  "window:minimize": { request: void; response: void };
  "window:toggleFullScreen": { request: void; response: { fullScreen: boolean } };
  "window:close": { request: void; response: void };

  // --- providers (spec §20) ---------------------------------------------
  "provider:list": { request: void; response: readonly ProviderSummary[] };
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
    request: { subjectId: string; settings: SubjectSettings };
    response: Subject;
  };
  "subject:rename": {
    request: { subjectId: string; name: string };
    response: Subject;
  };
  /** Deletes the subject folder and everything in it. No confirmation, no refusal. */
  "subject:delete": { request: { subjectId: string }; response: void };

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
  "session:create": { request: CreateSessionInput; response: SessionSummary };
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

  // --- schemas (spec §16) -----------------------------------------------
  "schema:list": { request: void; response: readonly SchemaRef[] };
  /** One schema file's Markdown, exactly as it is on disk. */
  "schema:read": { request: { id: string }; response: string };
  /** Create or replace a user schema. Bundled files are never written. */
  "schema:write": { request: { id: string; text: string }; response: SchemaRef };
  /** Remove a user schema. Refused for a bundled one. */
  "schema:delete": { request: { id: string }; response: void };

  // --- analysis (contract §9) -------------------------------------------
  /** Current run status for a session. Opens the session harness on first use. */
  "analysis:state": {
    request: { subjectId: string; sessionId: string };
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
      /** Staleness as main derives it on this read (§10.2). A renderer must not compute it. */
      readonly stale: boolean;
      readonly staleReasons: readonly string[];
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
    response: import("@shared/question-unit.js").QuestionUnitView | null;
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
    response: readonly import("@shared/question-unit.js").QuestionUnitView[];
  };
  /**
   * Pre-Start figures for the confirm dialog (contract §9.6, §11; owner §15b.2/§15b.4).
   *
   * A **read**: it projects committed knowledge — real page counts, the shipped routing rule and
   * the §11 measured sample — and starts nothing. No model call, no render, no Harness opened
   * for work. The digital/scanned split requires measuring the selected pages' operator counts, which
   * is local PDF.js work in the renderer; a page with no evidence yet is reported as unknown
   * (`basis: "pages_only"`) rather than guessed.
   */
  "analysis:estimate": {
    request: {
      subjectId: string;
      sessionId: string;
      questionPageRange: PageRangeSpec;
      schemePageRange: PageRangeSpec;
    };
    response: import("@shared/analysis.js").AnalysisEstimate;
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
      bytes: ArrayBuffer;
      longEdgePx: number;
      pixelWidth: number;
      pixelHeight: number;
      textRuns: number;
      sha256: string;
    };
    response:
      | { readonly accepted: true; readonly pageKey: string; readonly bytes: number }
      | { readonly accepted: false; readonly code: string; readonly message: string };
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
    };
    response: void;
  };

  /**
   * Main asks the renderer to MEASURE one page without rendering it (contract §4.1, §9.4).
   *
   * Routing needs the page's `showText` count and its size. Asking for a bitmap first made a
   * digital page's text-only path depend on a successful PNG (review finding 2), so the
   * measurement has its own request and its own reply. No pixels travel either way.
   */
  "analysis:requestInspection": {
    request: {
      subjectId: string;
      sessionId: string;
      /** The run this measurement serves: main binds the reply to it (round 3). */
      runId: string;
      slot: PaperSlot;
      pageNumber: number;
      /**
       * Optional. `true` for a measurement taken for the pre-Start ESTIMATE (contract §9.6), whose
       * document is opened for one answer and released at once.
       *
       * A run's document is deliberately held for the whole run; an estimate's is not, because an
       * estimate may be issued many times while the user edits a page range and there is no run to
       * tie the document's lifetime to. Without this flag the bridge cached one document per
       * estimate, and 20 explorer cycles left two PDF.js workers alive for the window (measured).
       */
      ephemeral?: boolean;
    };
    response: void;
  };
  /**
   * The renderer's answer to `analysis:requestInspection`.
   *
   * `runId` and `pageKey` together are the request identity: main refuses an answer that
   * belongs to a different run or an older measurement of the same page.
   */
  "analysis:submitInspection": {
    request: {
      subjectId: string;
      sessionId: string;
      runId: string;
      pageKey: string;
      textRuns: number;
      widthPt: number;
      heightPt: number;
      rotation: number;
    };
    response: { readonly accepted: boolean };
  };

  /** Close the session harness (contract §16b). Used by delete and by switching sessions. */
  "analysis:closeHarness": {
    request: { subjectId: string; sessionId: string };
    response: { readonly closed: boolean };
  };

  // --- notifications (spec §19) -----------------------------------------
  /** Main -> renderer push. Not request/response. */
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
  "app:bootstrap",
  "settings:updateRoleRouting",
  "provider:list",
  "provider:save",
  "provider:delete",
  "provider:test",
  "provider:models",
  "subject:list",
  "subject:create",
  "subject:updateSettings",
  "subject:rename",
  "subject:delete",
  "session:list",
  "session:pickPdf",
  "session:create",
  "session:delete",
  "session:setPdf",
  "session:removePdf",
  "session:setPageRanges",
  "schema:list",
  "schema:read",
  "schema:write",
  "schema:delete",
  "notify:dismiss",
  "renderer:log",
  "analysis:state",
  "analysis:start",
  "analysis:stop",
  "analysis:retryPage",
  "analysis:page",
  "analysis:unit",
  "analysis:units",
  "analysis:estimate",
  "analysis:submitBitmap",
  "analysis:closeHarness",
  "analysis:submitInspection",
  "window:minimize",
  "window:toggleFullScreen",
  "window:close",
] as const satisfies readonly IpcChannel[];

/** Channels main pushes to the renderer. */
export const PUSH_CHANNELS = [
  "notify:push",
  "analysis:requestPage",
  "analysis:requestInspection",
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
  onNotification(listener: (notification: AppNotification) => void): () => void;
  /**
   * Subscribe to page rasterisation requests (contract §9.1).
   *
   * Returns an unsubscribe function, exactly like `onNotification`, so a bridge that stops
   * cannot leave a handler writing into a dead document.
   */
  onAnalysisRequestPage(listener: (request: IpcRequest<"analysis:requestPage">) => void): () => void;
  /**
   * Subscribe to page MEASUREMENT requests (contract §4.1).
   *
   * Returns an unsubscribe function, exactly like `onAnalysisRequestPage`, so a bridge that
   * stops cannot leave a handler measuring into a dead document.
   */
  onAnalysisRequestInspection(
    listener: (request: IpcRequest<"analysis:requestInspection">) => void,
  ): () => void;
  /**
   * Subscribe to run progress (contract §9, Gate 3c).
   *
   * Returns an unsubscribe function like every other listener, so a component that unmounts
   * cannot leave a handler writing into a dead tree.
   */
  onAnalysisProgress(listener: (progress: IpcRequest<"analysis:progress">) => void): () => void;
};
