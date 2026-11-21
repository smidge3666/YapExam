/**
 * Per-session analysis service (contract §9, §16b; owner §4).
 *
 * This is the only object the IPC layer talks to. It owns, per session:
 *
 * - the **Harness** over that session's SQLite file (one per open session, contract §16b);
 * - the **runner** for at most one live run;
 * - the **bitmap broker** that accepts renderer-supplied page images.
 *
 * It exists so the IPC handlers stay thin and validation lives in one place: every
 * request that reaches this service has already had its IDs checked by `assertId` in the
 * caller, and every argument is re-checked against live state here rather than trusted.
 *
 * Two product rules are enforced *here* rather than in the UI, because the UI is a
 * courtesy and this is the control (docs/architecture.md):
 *
 * - a bitmap is refused for a page outside the run's selected range;
 * - a bitmap is refused when its size is over `imageBytesCap` (owner §15b.6).
 */

import { createHash } from "node:crypto";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { Harness } from "@earendil-works/pi-durable";
import type { ConversationId } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import type { AnalysisStatus, PageAnalysis, PaperSlot } from "@shared/analysis.js";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { AnalysisManifestDoc, PageAnalysisDoc, RunStateDocToken, fromBlockDocs, fromFigureDocs } from "./analysis-docs.js";
import { AnalysisRunner, type RunProgress } from "./analysis-runner.js";
import { BitmapBroker, type BitmapAcceptance, type PageBitmap } from "./bitmap-broker.js";
import { pageKeyFor, parsePageKey } from "./run-manifest.js";
import type { PageTaskDeps } from "./page-task.js";
import { createPageModelCaller } from "./page-model-caller.js";
import { join } from "node:path";
import { assertId, sessionDir } from "../paths.js";
import type { AppPaths } from "../paths.js";
import { log } from "../logger.js";

/**
 * The host pieces the session service does **not** own.
 *
 * `caller` and `requestBitmap` are deliberately absent: this service creates the model
 * caller (so the credential stays in its closure) and the bitmap broker (so a renderer
 * submission is paired with a waiting request). Everything else comes from the caller.
 */
export type PartialPageTaskDeps = Omit<PageTaskDeps, "caller" | "requestBitmap">;

export interface OpenSessionInput {
  readonly subjectId: string;
  readonly sessionId: string;
  readonly deps: PartialPageTaskDeps;
  /** Resolve the vision role at call time (contract §14). */
  readonly resolveTarget: PageTaskDeps["resolveTarget"];
  readonly resolveApiKey: (providerId: string) => Promise<string | null>;
  /** Main owns scheduling; the renderer never supplies a Context. */
  readonly context?: Context;
}

interface OpenSession {
  readonly subjectId: string;
  readonly sessionId: string;
  readonly harness: Harness;
  readonly conversationId: ConversationId;
  readonly runner: AnalysisRunner;
  readonly broker: BitmapBroker;
  /** Pages the live run selected, so a bitmap outside them is refused. */
  selected: ReadonlySet<string>;
  /** Replaced when a read-only open is upgraded to a real analysis host. */
  deps: PageTaskDeps;
  readonly openedAt: number;
}

export class SessionAnalysisService {
  readonly #sessions = new Map<string, OpenSession>();

  /**
   * Contexts are created here, in main, because nothing about a background analysis run
   * needs renderer provenance. Using `BACKGROUND_CONTEXT` keeps the run's telemetry honest
   * about where it came from.
   */
  readonly #context: Context = BACKGROUND_CONTEXT;

  constructor(private readonly paths: AppPaths) {}

  #key(subjectId: string, sessionId: string): string {
    return `${subjectId}/${sessionId}`;
  }

  /**
   * Open the session's Harness if it is not already open, for **reading** only.
   *
   * Contract §10.1 needs the durable truth (a crashed run's committed pages, its manifest)
   * to be visible the moment a session is opened, and §10.2 re-checks staleness on session
   * open. Reading must therefore not require an analysis run to be in progress, which is
   * exactly the bug this method fixes: without it `analysis:state` reported `not_started`
   * for a session whose SQLite file held 35 committed pages.
   *
   * The read-only path installs host dependencies that fail loudly if a page call is ever
   * attempted, so "open for read" cannot silently become "run with no model".
   */
  async ensureOpenForRead(subjectId: string, sessionId: string): Promise<void> {
    assertId(subjectId, "subjectId");
    assertId(sessionId, "sessionId");
    if (this.#sessions.has(this.#key(subjectId, sessionId))) return;
    await this.open({
      subjectId,
      sessionId,
      deps: {
        config: {
          renderLongEdgePx: ANALYSIS_CONFIG.renderLongEdgePx,
          retryCap: ANALYSIS_CONFIG.retryCap,
          backoffBaseMs: ANALYSIS_CONFIG.backoffBaseMs,
          backoffMaxMs: ANALYSIS_CONFIG.backoffMaxMs,
          slowEndpointWarnMs: ANALYSIS_CONFIG.slowEndpointWarnMs,
          lowConfidenceThreshold: ANALYSIS_CONFIG.lowConfidenceThreshold,
          digitalTextRunMin: ANALYSIS_CONFIG.digitalTextRunMin,
        },
        producers: { vision: true, digital: false },
        loadPrompt: async () => {
          throw new Error("this harness is open for reading; analysis has not been started");
        },
        resolveTarget: async () => {
          throw new Error("this harness is open for reading; analysis has not been started");
        },
        resolveSectionTag: async () => "unspecified",
        logEvent: () => {},
      },
      resolveTarget: async () => {
        throw new Error("this harness is open for reading; analysis has not been started");
      },
      resolveApiKey: async () => null,
    });
  }

  /** Is a Harness open for this session? */
  isOpen(subjectId: string, sessionId: string): boolean {
    // A malformed ID is never "open": checking the map is not a validation.
    try {
      return this.#sessions.has(this.#key(assertId(subjectId, "subjectId"), assertId(sessionId, "sessionId")));
    } catch {
      return false;
    }
  }

  /** Open sessions count, for the cycle/leak checks. */
  get openCount(): number {
    return this.#sessions.size;
  }

  /**
   * Open the session's Harness, or return the live one.
   *
   * A duplicate open returns the existing session rather than creating a second SQLite
   * handle (contract §4A.7, §16b): the guard is the map entry, and it is set before the
   * first await so two concurrent opens cannot both get here.
   */
  async open(input: OpenSessionInput): Promise<{ opened: boolean }> {
    // Every path below is derived from a validated ID, never from the raw request.
    assertId(input.subjectId, "subjectId");
    assertId(input.sessionId, "sessionId");
    const key = this.#key(input.subjectId, input.sessionId);

    const existing = this.#sessions.get(key);
    if (existing) {
      // A session opened for reading installs deliberately-failing host dependencies, so
      // starting an analysis on it must **replace** them rather than silently reuse them.
      // Without this the pages fail with no model call at all, which looked like a broken
      // pipeline when it was a stale host.
      if (input.deps.config != null) {
        existing.deps = {
          ...existing.deps,
          ...input.deps,
          resolveTarget: input.resolveTarget,
          caller: createPageModelCaller(input.resolveApiKey),
        };
      }
      return { opened: false };
    }

    const context = input.context ?? this.#context;
    const storagePath = join(sessionDir(this.paths, input.subjectId, input.sessionId), "session.sqlite");
    const storage = await openNodeSqliteStorage(storagePath);
    const harness = await Harness.open(
      storage,
      {
        models: () => ({}) as never,
        registry: AnalysisRunner.registry(),
        onReport: (report) => {
          // A faulted task must reach BOTH a toast and a log line (rule 14). Main's IPC
          // layer sends the toast from this log line's counterpart.
          log.error("analysis.harness.fault", "Analysis engine reported a fault", undefined, {
            subjectId: input.subjectId,
            sessionId: input.sessionId,
            kind: report.kind,
          });
        },
      },
      context,
    );

    const root = await harness.root(context);

    const broker = new BitmapBroker({
      imageBytesCap: ANALYSIS_CONFIG.imageBytesCap,
      requestTimeoutMs: ANALYSIS_CONFIG.bitmapRequestTimeoutMs,
      isCommitted: async (runId, pageKey) => {
        const page = await harness.snapshot(PageAnalysisDoc, pageKey, context);
        return page !== undefined && page.status === "committed" && page.runId === runId;
      },
      isSelected: async (_runId, pageKey) => this.#sessions.get(key)?.selected.has(pageKey) ?? false,
    });

    const deps: PageTaskDeps = {
      ...input.deps,
      resolveTarget: input.resolveTarget,
      caller: createPageModelCaller(input.resolveApiKey),
      requestBitmap: (request: Parameters<PageTaskDeps["requestBitmap"]>[0]) => {
        // Publish the request first so a renderer receiver can answer it, then wait.
        this.#onRequestPage?.({
          subjectId: input.subjectId,
          sessionId: input.sessionId,
          runId: request.runId,
          pageKey: request.pageKey,
          slot: request.slot,
          pageNumber: request.pageNumber,
          longEdgePx: request.longEdgePx,
          reason: request.reason,
        });
        return broker.request(request);
      },
    };

    const session: OpenSession = {
      subjectId: input.subjectId,
      sessionId: input.sessionId,
      harness,
      conversationId: root.id,
      runner: new AnalysisRunner({ harness }),
      broker,
      selected: new Set<string>(),
      deps,
      openedAt: Date.now(),
    };

    this.#sessions.set(key, session);
    harness.resume();
    log.info("analysis.harness.open", "Session analysis harness opened", {
      subjectId: input.subjectId,
      sessionId: input.sessionId,
    });
    return { opened: true };
  }

  /** Close the session's Harness and drop its state. Idempotent. */
  async close(subjectId: string, sessionId: string, context: Context = this.#context): Promise<void> {
    // Validated even though nothing is open: an early return must not become a way to
    // probe whether an arbitrary path exists (the IDs are the traversal guard).
    assertId(subjectId, "subjectId");
    assertId(sessionId, "sessionId");
    const key = this.#key(subjectId, sessionId);
    const session = this.#sessions.get(key);
    if (!session) return;

    session.runner.stop();
    await session.runner.waitForIdle();
    session.broker.abortAll("session closed");
    try {
      await session.harness.close(context);
    } catch (error) {
      // A failed close keeps the entry so a delete cannot proceed underneath a live
      // handle (contract §16b: a failed close is never swallowed).
      log.error("analysis.harness.close_failed", "Could not close the session harness", error, {
        subjectId,
        sessionId,
      });
      throw error;
    }
    this.#sessions.delete(key);
    log.info("analysis.harness.close", "Session analysis harness closed", { subjectId, sessionId });
  }

  /** Close before a delete, refusing to continue when the handle may still be live. */
  async closeForDeletion(subjectId: string, sessionId: string, context: Context = this.#context): Promise<void> {
    assertId(subjectId, "subjectId");
    assertId(sessionId, "sessionId");
    if (!this.#sessions.has(this.#key(subjectId, sessionId))) return;
    await this.close(subjectId, sessionId, context);
    if (this.#sessions.has(this.#key(subjectId, sessionId))) {
      throw new Error("the session harness is still open; refusing to delete");
    }
  }

  /** Wire the push that asks the renderer for a page (contract §9.1). */
  setPageRequester(requester: (request: import("@shared/ipc.js").IpcRequest<"analysis:requestPage">) => void): void {
    this.#onRequestPage = requester;
  }

  #onRequestPage: ((request: import("@shared/ipc.js").IpcRequest<"analysis:requestPage">) => void) | null = null;

  /** The current run's status, or `not_started`. */
  async status(subjectId: string, sessionId: string, context: Context = this.#context): Promise<AnalysisStatus> {
    const session = this.#require(subjectId, sessionId);
    const manifest = await session.harness.snapshot(AnalysisManifestDoc, context);
    return manifest?.status ?? "not_started";
  }

  /**
   * Start a run.
   *
   * The range validation happens in the caller (pure, unit-tested); this method trusts
   * the page lists it is given but recomputes the selected set so a bitmap outside them
   * is refused at submission time as well.
   */
  async start(
    input: {
      readonly subjectId: string;
      readonly sessionId: string;
      readonly runId: string;
      readonly questionPages: readonly number[];
      readonly schemePages: readonly number[];
      readonly questionSha256: string | null;
      readonly schemeSha256: string | null;
      readonly pageRanges: { readonly question: string | null; readonly scheme: string | null };
      readonly context?: Context;
    },
  ): Promise<RunProgress> {
    const session = this.#require(input.subjectId, input.sessionId);
    if (session.runner.isRunning) throw new Error("an analysis run is already in progress");

    session.selected = new Set([
      ...input.questionPages.map((pageNumber) => pageKeyFor("question", pageNumber)),
      ...input.schemePages.map((pageNumber) => pageKeyFor("scheme", pageNumber)),
    ]);

    return session.runner.start(
      {
        subjectId: input.subjectId,
        sessionId: input.sessionId,
        conversationId: session.conversationId,
        runId: input.runId,
        questionPages: input.questionPages,
        schemePages: input.schemePages,
        fingerprint: {
          questionSha256: input.questionSha256,
          schemeSha256: input.schemeSha256,
          pageRanges: input.pageRanges,
        },
        context: input.context ?? this.#context,
      },
      session.deps,
    );
  }

  /** Ask the live run to stop after the page in flight. Committed pages are kept. */
  stop(subjectId: string, sessionId: string): void {
    this.#require(subjectId, sessionId).runner.stop();
  }

  /** Re-run one failed page only, in a new run id (contract §9 `analysis:retryPage`). */
  async retryPage(input: {
    readonly subjectId: string;
    readonly sessionId: string;
    readonly pageKey: string;
    readonly runId: string;
    readonly context?: Context;
  }): Promise<RunProgress> {
    const session = this.#require(input.subjectId, input.sessionId);
    const parsed = parsePageKey(input.pageKey);
    if (!parsed) throw new Error("invalid page key");

    const context = input.context ?? this.#context;
    const page = await session.harness.snapshot(PageAnalysisDoc, input.pageKey, context);
    if (!page) throw new Error("that page has never been analysed");
    if (page.status === "committed") throw new Error("that page is already committed");

    const manifest = await session.harness.snapshot(AnalysisManifestDoc, context);
    const [questionPages, schemePages] =
      parsed.slot === "question" ? [[parsed.pageNumber], []] : [[], [parsed.pageNumber]];

    session.selected = new Set([input.pageKey]);

    return session.runner.start(
      {
        subjectId: input.subjectId,
        sessionId: input.sessionId,
        conversationId: session.conversationId,
        runId: input.runId,
        questionPages: questionPages as number[],
        schemePages: schemePages as number[],
        fingerprint: {
          questionSha256: manifest?.questionSha256 ?? null,
          schemeSha256: manifest?.schemeSha256 ?? null,
          pageRanges: manifest?.pageRanges ?? { question: null, scheme: null },
        },
        context: input.context ?? this.#context,
      },
      session.deps,
    );
  }

  /** Read one committed page, mapped back into the shared read-side shape. */
  async readPage(
    subjectId: string,
    sessionId: string,
    pageKey: string,
    context: Context = this.#context,
  ): Promise<PageAnalysis | null> {
    const session = this.#require(subjectId, sessionId);
    const page = await session.harness.snapshot(PageAnalysisDoc, pageKey, context);
    if (!page) return null;
    return {
      pageKey: page.pageKey,
      runId: page.runId,
      slot: page.slot,
      pageNumber: page.pageNumber,
      producer: page.producer,
      status: page.status,
      approachEvidence: { ...page.approachEvidence },
      transcript: page.transcript,
      sectionHeading: page.sectionHeading,
      sectionTag: page.sectionTag,
      blocks: fromBlockDocs(page.blocks) as PageAnalysis["blocks"],
      figures: fromFigureDocs(page.figures) as PageAnalysis["figures"],
      confidence: page.confidence,
      prompt: { ...page.prompt },
      modelId: page.modelId,
      providerId: page.providerId,
      renderSettings: { ...page.renderSettings },
      requestSettings: { ...page.requestSettings },
      usage: { ...page.usage },
      latencyMs: page.latencyMs,
      attempts: page.attempts,
      flags: page.flags as PageAnalysis["flags"],
      error: page.error ? { ...page.error } : null,
      committedAt: page.committedAt,
    };
  }

  /** Every committed page for the session, newest last. Gate 4 reads this. */
  async readPageStates(
    subjectId: string,
    sessionId: string,
    pageKeys: readonly string[],
    context: Context = this.#context,
  ): Promise<{ pageKey: string; slot: PaperSlot; pageNumber: number; status: "committed" | "failed" | "pending" }[]> {
    const session = this.#require(subjectId, sessionId);
    const out: { pageKey: string; slot: PaperSlot; pageNumber: number; status: "committed" | "failed" | "pending" }[] = [];
    for (const pageKey of pageKeys) {
      const parsed = parsePageKey(pageKey);
      if (!parsed) continue;
      const page = await session.harness.snapshot(PageAnalysisDoc, pageKey, context);
      out.push({
        pageKey,
        slot: parsed.slot,
        pageNumber: parsed.pageNumber,
        status: page ? (page.status === "committed" ? "committed" : "failed") : "pending",
      });
    }
    return out;
  }

  /**
   * Accept a page bitmap from the renderer.
   *
   * Re-validates everything the renderer claims: the run must be live, the page must be
   * one the run selected, and the bytes must match the size the broker is told. `sha256`
   * is verified so a stale or swapped buffer cannot be analysed as a different page.
   */
  async submitBitmap(input: {
    readonly subjectId: string;
    readonly sessionId: string;
    readonly runId: string;
    readonly pageKey: string;
    readonly bytes: Uint8Array;
    readonly longEdgePx: number;
    readonly pixelWidth: number;
    readonly pixelHeight: number;
    readonly textRuns: number;
    readonly sha256: string;
  }): Promise<BitmapAcceptance> {
    const session = this.#require(input.subjectId, input.sessionId);

    if (!session.selected.has(input.pageKey)) {
      return { accepted: false, code: "page_out_of_range", message: "page is outside the selected range" };
    }

    const digest = createHash("sha256").update(input.bytes).digest("hex");
    if (digest !== input.sha256) {
      return { accepted: false, code: "duplicate", message: "the bitmap did not match its declared digest" };
    }

    const context = this.#context;
    const run = await session.harness.snapshot(RunStateDocToken, session.conversationId, context).catch(() => undefined);
    if (run && run.runId !== "" && run.runId !== input.runId) {
      return { accepted: false, code: "unknown_run", message: "that run is not the live run" };
    }

    return session.broker.accept({
      runId: input.runId,
      pageKey: input.pageKey,
      bytes: input.bytes,
      mimeType: "image/png",
      pixelWidth: input.pixelWidth,
      pixelHeight: input.pixelHeight,
      longEdgePx: input.longEdgePx,
      textRuns: input.textRuns,
    });
  }

  /** The manifest as stored, or `null` when the session has never been analysed. */
  async manifest(subjectId: string, sessionId: string): Promise<{
    runId: string | null;
    status: AnalysisStatus;
    questionSha256: string | null;
    schemeSha256: string | null;
    pageRanges: { question: string | null; scheme: string | null };
  } | null> {
    const session = this.#require(subjectId, sessionId);
    const manifest = await session.harness.snapshot(AnalysisManifestDoc, this.#context);
    if (!manifest) return null;
    return {
      runId: manifest.runId,
      status: manifest.status,
      questionSha256: manifest.questionSha256,
      schemeSha256: manifest.schemeSha256,
      pageRanges: { ...manifest.pageRanges },
    };
  }

  /** The run state, for the IPC `analysis:state` response. */
  async state(
    subjectId: string,
    sessionId: string,
    context: Context = this.#context,
  ): Promise<{ status: AnalysisStatus; runId: string | null; pagesTotal: number; pagesDone: number; pagesFailed: number; modelCalls: number }> {
    const session = this.#require(subjectId, sessionId);
    const manifest = await session.harness.snapshot(AnalysisManifestDoc, context);
    const run = await session.harness.snapshot(RunStateDocToken, session.conversationId, context);
    return {
      status: manifest?.status ?? "not_started",
      runId: manifest?.runId ?? null,
      pagesTotal: run?.pagesTotal ?? 0,
      pagesDone: run?.pagesDone ?? 0,
      pagesFailed: run?.pagesFailed ?? 0,
      modelCalls: run?.modelCalls ?? 0,
    };
  }

  #require(subjectId: string, sessionId: string): OpenSession {
    const session = this.#sessions.get(this.#key(subjectId, sessionId));
    if (!session) throw new Error("the analysis harness is not open for this session");
    return session;
  }
}

/** Bitmap a caller may hand straight to the broker (used by the IPC layer). */
export type { BitmapAcceptance, PageBitmap };
