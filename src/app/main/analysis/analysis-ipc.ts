/**
 * The analysis IPC handlers (contract §9, §9.1).
 *
 * This file is the only place renderer input becomes analysis work, so every rule the page
 * pipeline depends on is applied **before** anything else runs:
 *
 * - IDs go through the same `assertId`-backed path helpers as everything else, so a crafted
 *   request cannot reach a filesystem join.
 * - Page ranges are parsed by the pure validator; empty and out-of-range are **refused**,
 *   never clamped (owner §15b.3).
 * - A broken schema blocks analysis only, with a toast **and** a log line, while import and
 *   remove keep working (owner §8, §21.3).
 * - A missing provider blocks analysis only (spec §22 rule 21).
 * - One analysis run per session, and a bitmap for a page outside the run's range is
 *   refused by the session service (contract §8, §9).
 *
 * No credential passes through this file: the key resolver is supplied by main's provider
 * store and is called inside the model caller's closure.
 */

import { BrowserWindow } from "electron";
import type { IpcRequest, IpcResponse } from "@shared/ipc.js";
import { E, appError } from "@shared/errors.js";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { analysisBlockReason, type Clerk, type VisionTargetSource } from "./analysis-blocking.js";
import { loadPagePrompt } from "./analysis-prompt.js";
import { SessionAnalysisService, type PartialPageTaskDeps } from "./session-analysis.js";
import { loadSchemaResult, resolveSectionTag } from "./schema-parser.js";
import { parsePageRange } from "./page-range.js";
import { newRunId } from "./run-manifest.js";
import type { PageLogEvent, PageTaskDeps } from "./page-task.js";
import { log } from "../logger.js";
import type { AppPaths } from "../paths.js";
import { sessionDir } from "../paths.js";
import { exists, sha256File } from "../fs.js";

/** Everything the analysis handlers need from the rest of the app, injected. */
export interface AnalysisHandlerDeps {
  readonly paths: AppPaths;
  readonly resourcesDir: string;
  readonly clerk: Clerk;
  /** Effective vision model for the current subject, resolved from role settings. */
  readonly resolveVisionTarget: (subjectId?: string) => ReturnType<VisionTargetSource>;
  readonly resolveVisionModelId: (subjectId?: string) => string | null;
  readonly resolveApiKey: (providerId: string) => Promise<string | null>;
  readonly hasProvider: () => boolean;
  /** Which schema is active for this session's subject, if any. */
  readonly activeSchemaId: (subjectId: string) => Promise<string | null>;
  readonly sessionService: SessionAnalysisService;
}

type Invoke = <C extends keyof AnalysisChannels>(
  channel: C,
  fn: (
    request: AnalysisChannels[C]["request"],
    /** The sender's window, when the channel needs to bind a reply to it. */
    window: import("electron").BrowserWindow | null,
  ) => Promise<AnalysisChannels[C]["response"]>,
) => void;

/** The channels this module registers, typed from the shared contract. */
type AnalysisChannels = Pick<
  {
    [C in keyof import("@shared/ipc.js").IpcContract]: import("@shared/ipc.js").IpcContract[C];
  },
  Extract<
    keyof import("@shared/ipc.js").IpcContract,
    | "analysis:state"
    | "analysis:start"
    | "analysis:stop"
    | "analysis:retryPage"
    | "analysis:page"
    | "analysis:submitBitmap"
    | "analysis:closeHarness"
  >
>;

export function registerAnalysisIpc(handle: Invoke, deps: AnalysisHandlerDeps): void {
  const {
    paths,
    resourcesDir,
    clerk,
    sessionService,
    resolveVisionTarget,
    resolveVisionModelId,
    resolveApiKey,
    hasProvider,
    activeSchemaId,
  } = deps;

  /**
   * Push one page request to the renderer (contract §9.1) and return its `webContents` id.
   *
   * Only one window may answer: sending to every window would let a second window submit
   * bytes for a page it never rendered. The most recently focused live window that has an
   * analysis bridge is the requester; with a single window — this app's shape — the choice
   * is unambiguous.
   */
  const requestPage = (request: IpcRequest<"analysis:requestPage">): number | null => {
    const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
    if (!window || window.isDestroyed()) return null;
    window.webContents.send("analysis:requestPage", request);
    return window.webContents.id;
  };

  // The session service asks for bitmaps; it must not know about BrowserWindow.
  sessionService.setPageRequester(requestPage);

  /** The schema for a session's subject, or a typed refusal. */
  const schemaFor = async (subjectId: string) => {
    const schemaId = await activeSchemaId(subjectId);
    if (!schemaId) return { ok: true as const, schema: null };
    const result = await loadSchemaResult(paths, resourcesDir, schemaId);
    if (!result.ok) {
      // Rule 14, and owner §8: this blocks analysis only.
      log.warn("analysis.blocked.invalid_schema", "The active schema could not be read", {
        subjectId,
        schemaId,
        code: result.code,
      });
      // No toast here: the caller throws and the IPC wrapper emits exactly one. Two
      // toasts for one cause is noise, and rule 14 asks for one each, not two.
      return { ok: false as const, message: result.message };
    }
    return { ok: true as const, schema: result.schema };
  };

  /** Build the page Task's host dependencies for this session. */
  const buildDeps = async (
    subjectId: string,
    sessionId: string,
    schema: Awaited<ReturnType<typeof schemaFor>>,
  ): Promise<PartialPageTaskDeps> => {
    const dir = sessionDir(paths, subjectId, sessionId);
    return {
      config: {
        renderLongEdgePx: ANALYSIS_CONFIG.renderLongEdgePx,
        timeoutMs: ANALYSIS_CONFIG.timeoutMs,
        slowEndpointWarnMs: ANALYSIS_CONFIG.slowEndpointWarnMs,
        retryCap: ANALYSIS_CONFIG.retryCap,
        backoffBaseMs: ANALYSIS_CONFIG.backoffBaseMs,
        backoffMaxMs: ANALYSIS_CONFIG.backoffMaxMs,
        lowConfidenceThreshold: ANALYSIS_CONFIG.lowConfidenceThreshold,
        digitalTextRunMin: ANALYSIS_CONFIG.digitalTextRunMin,
      },
      // Gate 3b-i ships the vision producer only (owner §19.1). A digital page is read by
      // vision and the routing reason records why, instead of silently skipping it.
      producers: { vision: true, digital: false },
      loadPrompt: () => loadPagePrompt(paths, resourcesDir, "vision"),
      // The subject is bound here, so the resolver can apply that subject's overrides.
      resolveTarget: () => resolveVisionTarget(subjectId),
      resolveSectionTag: async (heading: string | null) => {
        if (!schema.ok || !schema.schema) return "unspecified";
        return resolveSectionTag(heading, schema.schema.sections);
      },
      logEvent: (event: PageLogEvent) => {
        // Fixed message, structured fields only: no prompt, image, reply or reasoning.
        log.info(event.event, event.event, {
          sessionId,
          subjectId,
          runId: event.runId,
          pageKey: event.pageKey,
          attempt: event.attempt,
          ...(event.code === undefined ? {} : { code: event.code }),
          ...(event.ms === undefined ? {} : { ms: event.ms }),
          ...(event.model === undefined ? {} : { model: event.model }),
          ...(event.thinking === undefined ? {} : { thinking: event.thinking }),
          ...(event.imageBytes === undefined ? {} : { imageBytes: event.imageBytes }),
          ...(event.backoffMs === undefined ? {} : { backoffMs: event.backoffMs }),
          ...(event.markCount === undefined ? {} : { markCount: event.markCount }),
          ...(event.anchorCount === undefined ? {} : { anchorCount: event.anchorCount }),
        });
      },
      // `caller` and `requestBitmap` are supplied by the session service: one live caller
      // per open session, with the key resolved inside its closure, and the broker that
      // pairs a renderer's `analysis:submitBitmap` with the pending page request.
    };
  };

  handle("analysis:state", async ({ subjectId, sessionId }) => {
    // Read the durable truth, not the in-memory one: after a crash the committed pages and
    // the manifest are on disk while no Harness is open (contract §10.1).
    await sessionService.ensureOpenForRead(subjectId, sessionId);
    return sessionService.state(subjectId, sessionId);
  });

  handle("analysis:start", async (request) => {
    // Runtime validation of the wire shape, not just its TypeScript type. A compromised or
    // buggy renderer can send anything; these checks run before any ID is used in a path.
    const invalid = validateStartRequest(request);
    if (invalid) {
      log.warn("analysis.invalid_request", "Analysis start request failed validation", { reason: invalid });
      throw appError(E.INVALID, invalid);
    }
    const { subjectId, sessionId } = request;

    // Order is deliberate: cheapest and most specific refusal first, so the user is told
    // what is actually wrong rather than a downstream symptom. Range and provider checks
    // do no I/O, so they come before the file probe.
    const questionRange = parsePageRange(request.questionPageRange, request.questionPageCount);
    if (!questionRange.ok) throw appError(E.INVALID, `Question pages: ${questionRange.message}`);
    const schemeRange = parsePageRange(request.schemePageRange, request.schemePageCount);
    if (!schemeRange.ok) throw appError(E.INVALID, `Scheme pages: ${schemeRange.message}`);

    const providerBlock = analysisBlockReason({
      hasProvider,
      hasVisionModel: () => resolveVisionModelId(subjectId) !== null,
      // PDF existence is checked below with a real stat; claiming it here would be a lie.
      questionPdfExists: () => true,
      schemePdfExists: () => true,
    });
    if (providerBlock) {
      log.warn(`analysis.blocked.${providerBlock.code}`, "Analysis blocked", {
        subjectId,
        sessionId,
        code: providerBlock.code,
      });
      throw appError(E.INVALID, providerBlock.message);
    }

    const dir = sessionDir(paths, subjectId, sessionId);
    const [questionExists, schemeExists] = await Promise.all([
      exists(`${dir}/question.pdf`),
      exists(`${dir}/scheme.pdf`),
    ]);
    if (!questionExists || !schemeExists) {
      log.warn("analysis.blocked.missing_pdf", "Analysis blocked: a PDF is missing", { subjectId, sessionId });
      throw appError(E.INVALID, "One of this session's PDFs is missing.");
    }

    const schema = await schemaFor(subjectId);
    if (!schema.ok) throw appError(E.INVALID, "The active schema could not be read");

    const taskDeps = await buildDeps(subjectId, sessionId, schema);
    await sessionService.open({
      subjectId,
      sessionId,
      deps: taskDeps,
      resolveTarget: resolveVisionTarget,
      resolveApiKey,
    });

    const [questionSha256, schemeSha256] = await Promise.all([
      sha256File(`${dir}/question.pdf`).catch(() => null),
      sha256File(`${dir}/scheme.pdf`).catch(() => null),
    ]);

    // Resume vs new run. If the manifest's run matches the same PDFs and the same page
    // selection, its committed pages are still valid for this request, so reusing the run
    // id lets the runner skip them (contract §3.2: a finished page is never re-sent).
    // Any other case is a **new** run, which keeps the old one in `previous` (§2.3).
    const manifest = await sessionService.manifest(subjectId, sessionId);
    const sameInputs =
      manifest !== null &&
      manifest.runId !== null &&
      manifest.questionSha256 === questionSha256 &&
      manifest.schemeSha256 === schemeSha256 &&
      manifest.pageRanges.question === request.questionPageRange &&
      manifest.pageRanges.scheme === request.schemePageRange &&
      (manifest.status === "stopped" || manifest.status === "running");

    const runId = sameInputs && manifest?.runId
      ? manifest.runId
      : newRunId(Date.now(), () => Math.random().toString(16).slice(2, 10));
    const pagesTotal = questionRange.pages.length + schemeRange.pages.length;

    // Return the run id immediately: a 29-page run is minutes, not a request that can be
    // held open across the bridge.
    void sessionService
      .start({
        subjectId,
        sessionId,
        runId,
        questionPages: questionRange.pages,
        schemePages: schemeRange.pages,
        questionSha256,
        schemeSha256,
        pageRanges: { question: request.questionPageRange, scheme: request.schemePageRange },
      })
      .then((progress) => {
        log.info("analysis.run.finished", "Analysis run settled", {
          subjectId,
          sessionId,
          runId: progress.runId,
          pagesDone: progress.pagesDone,
          pagesTotal: progress.pagesTotal,
          pagesFailed: progress.pagesFailed,
          status: progress.status,
        });
      })
      .catch((error: unknown) => {
        log.error("analysis.run.failed", "Analysis run failed", error, { subjectId, sessionId, runId });
        clerk.notify("Analysis failed", "The analysis run stopped unexpectedly.", "error");
      });

    log.info("analysis.run.start", sameInputs ? "Resuming the analysis run" : "Starting a new analysis run", {
      subjectId,
      sessionId,
      runId,
      pagesTotal,
    });

    return { runId, status: "running", pagesTotal, pagesDone: 0, pagesFailed: 0, modelCalls: 0 };
  });

  handle("analysis:stop", async ({ subjectId, sessionId }) => {
    sessionService.stop(subjectId, sessionId);
    log.info("analysis.run.stop", "Analysis stop requested", { subjectId, sessionId });
    return { stopping: true };
  });

  handle("analysis:retryPage", async ({ subjectId, sessionId, pageKey }) => {
    const runId = newRunId(Date.now(), () => Math.random().toString(16).slice(2, 10));
    const progress = await sessionService.retryPage({ subjectId, sessionId, pageKey, runId });
    return { runId: progress.runId, status: progress.status };
  });

  handle("analysis:page", async ({ subjectId, sessionId, pageKey }) => {
    await sessionService.ensureOpenForRead(subjectId, sessionId);
    return sessionService.readPage(subjectId, sessionId, pageKey);
  });

  handle("analysis:submitBitmap", async (request, window) => {
    // The submitted payload is re-checked here: a declared digest, a bounded size, a real
    // ArrayBuffer and a well-formed page key. The shared type is a contract, not a check.
    if (!isValidBitmapRequest(request)) {
      log.warn("analysis.invalid_bitmap", "Bitmap submission failed validation", {
        subjectId: typeof request?.subjectId === "string" ? request.subjectId : "?",
        // Which field failed, so a shape mismatch is diagnosable without guessing.
        field: firstInvalidBitmapField(request),
        bytesKind: describeBytes(request?.bytes),
      });
      return { accepted: false, code: "duplicate", message: "the bitmap submission was malformed" };
    }
    const bytes = toBytes(request.bytes);
    if (bytes.byteLength > ANALYSIS_CONFIG.imageBytesCap) {
      // Owner §15b.6: enforced here as well as in the broker, so an oversized render
      // cannot reach the model. The renderer may re-render once at the fallback edge.
      log.warn("analysis.bitmap.too_large", "Page image over the size cap", {
        subjectId: request.subjectId,
        sessionId: request.sessionId,
        imageBytes: bytes.byteLength,
      });
      return { accepted: false, code: "too_large", message: "the page image is over the size cap" };
    }

    if (!sessionService.isOpen(request.subjectId, request.sessionId)) {
      return { accepted: false, code: "unknown_run", message: "no analysis is open for this session" };
    }

    return sessionService.submitBitmap({
      subjectId: request.subjectId,
      sessionId: request.sessionId,
      runId: request.runId,
      pageKey: request.pageKey,
      bytes,
      longEdgePx: request.longEdgePx,
      pixelWidth: request.pixelWidth,
      pixelHeight: request.pixelHeight,
      textRuns: request.textRuns,
      sha256: request.sha256,
      // The reply must come from the renderer that was asked, not merely one that exists.
      senderId: window?.webContents.id ?? null,
    });
  });

  handle("analysis:closeHarness", async ({ subjectId, sessionId }) => {
    await sessionService.close(subjectId, sessionId);
    return { closed: true };
  });
}

/**
 * The typed response of a handler, for callers that want it.
 *
 * Exported so the product wiring can be type-checked without importing Electron.
 */
export type AnalysisResponse<C extends keyof AnalysisChannels> = IpcResponse<C>;

/**
 * The permitted shapes of the two mutating analysis requests (contract §9).
 *
 * Kept as plain predicates so they are unit-testable without Electron, and so the IPC
 * handler cannot "forget" one by reading a field the type allowed but the wire did not.
 */
export function validateStartRequest(request: {
  readonly subjectId?: unknown;
  readonly sessionId?: unknown;
  readonly questionPageRange?: unknown;
  readonly schemePageRange?: unknown;
  readonly questionPageCount?: unknown;
  readonly schemePageCount?: unknown;
}): string | null {
  if (!isId(request.subjectId)) return "subjectId must be 32 lowercase hex characters";
  if (!isId(request.sessionId)) return "sessionId must be 32 lowercase hex characters";
  if (!isRangeSpec(request.questionPageRange)) return "questionPageRange must be a string or null";
  if (!isRangeSpec(request.schemePageRange)) return "schemePageRange must be a string or null";
  // A page count outside this range is not a real PDF, and using it would let a caller make
  // an out-of-range selection look valid.
  if (!isPageCount(request.questionPageCount)) return "questionPageCount must be 1..10000";
  if (!isPageCount(request.schemePageCount)) return "schemePageCount must be 1..10000";
  return null;
}

export function isValidBitmapRequest(request: {
  readonly runId?: unknown;
  readonly pageKey?: unknown;
  readonly bytes?: unknown;
  readonly longEdgePx?: unknown;
  readonly pixelWidth?: unknown;
  readonly pixelHeight?: unknown;
  readonly textRuns?: unknown;
  readonly sha256?: unknown;
  readonly subjectId?: unknown;
  readonly sessionId?: unknown;
}): boolean {
  return (
    isId(request.subjectId) &&
    isId(request.sessionId) &&
    typeof request.runId === "string" &&
    request.runId.length > 0 &&
    typeof request.pageKey === "string" &&
    /^[qs]:\d{2,}$/.test(request.pageKey) &&
    // Electron structured-clones an ArrayBuffer across the bridge, but a `Uint8Array` view
    // may arrive instead depending on how the sender built it. Both are acceptable; a string
    // or an object is not.
    isBinaryPayload(request.bytes) &&
    isPositiveInt(request.longEdgePx, 100, 10_000) &&
    isPositiveInt(request.pixelWidth, 1, 50_000) &&
    isPositiveInt(request.pixelHeight, 1, 50_000) &&
    isPositiveInt(request.textRuns, 0, 100_000) &&
    typeof request.sha256 === "string" &&
    /^[0-9a-f]{64}$/.test(request.sha256)
  );
}

/** Copy a submitted payload into a plain byte view, whichever binary form arrived. */
function toBytes(value: ArrayBuffer | ArrayBufferView): Uint8Array {
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  return new Uint8Array(value);
}

/** Name the first field that fails validation, for the diagnostic log line. */
function firstInvalidBitmapField(request: Record<string, unknown> | null | undefined): string {
  if (!request) return "request";
  if (!isId(request["subjectId"])) return "subjectId";
  if (!isId(request["sessionId"])) return "sessionId";
  if (typeof request["runId"] !== "string" || request["runId"].length === 0) return "runId";
  if (typeof request["pageKey"] !== "string" || !/^[qs]:\d{2,}$/.test(request["pageKey"])) return "pageKey";
  if (!isBinaryPayload(request["bytes"])) return "bytes";
  if (!isPositiveInt(request["longEdgePx"], 100, 10_000)) return "longEdgePx";
  if (!isPositiveInt(request["pixelWidth"], 1, 50_000)) return "pixelWidth";
  if (!isPositiveInt(request["pixelHeight"], 1, 50_000)) return "pixelHeight";
  if (!isPositiveInt(request["textRuns"], 0, 100_000)) return "textRuns";
  if (typeof request["sha256"] !== "string" || !/^[0-9a-f]{64}$/.test(request["sha256"])) return "sha256";
  return "unknown";
}

function describeBytes(value: unknown): string {
  if (value instanceof ArrayBuffer) return `ArrayBuffer(${value.byteLength})`;
  if (ArrayBuffer.isView(value)) return `${value.constructor.name}(${value.byteLength})`;
  return typeof value;
}

function isBinaryPayload(value: unknown): boolean {
  return value instanceof ArrayBuffer || ArrayBuffer.isView(value);
}

function isId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{32}$/.test(value);
}

function isRangeSpec(value: unknown): boolean {
  return value === null || typeof value === "string";
}

function isPageCount(value: unknown): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 10_000;
}

function isPositiveInt(value: unknown, min: number, max: number): boolean {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}
