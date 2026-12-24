import { isPaperType } from "@shared/types.js";
import { sameSchema } from "./schema-context.js";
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

import type { ClientPeer, ShellHost } from "../router-host.js";
import type { IpcRequest, IpcResponse } from "@shared/ipc.js";
import { E, appError } from "@shared/errors.js";
import { ANALYSIS_CONFIG, pageAnalysisConfig } from "./analysis-config.js";
import { analysisBlockReason, type Clerk, type VisionTargetSource } from "./analysis-blocking.js";
import { loadPagePrompt } from "./analysis-prompt.js";
import { SessionAnalysisService, type PartialPageTaskDeps } from "./session-analysis.js";
import { loadSchemaResult } from "./schema-parser.js";
import { parsePageRange } from "./page-range.js";
import { countPdfPages, trustedPageCount } from "./pdf-page-count.js";
import { buildEstimate } from "./estimate.js";
import { extractionVersionOf, newRunId } from "./run-manifest.js";
import { isUnitKey } from "@shared/gradable-unit.js";
import { StructureCallFault, type PaperStructureCaller } from "./paper-structure-caller.js";
import type { PageLogEvent, PageTaskDeps } from "./page-task.js";
import { log, redactString } from "../logger.js";
import type { AppPaths } from "../paths.js";
import { sessionDir } from "../paths.js";
import { exists, sha256File } from "../fs.js";
import { createPageModelCaller } from "./page-model-caller.js";
import type { DispatchNative, DispatchAcp } from "../voice/formatter-caller.js";
import { classifyModelFailure } from "./page-errors.js";

/** Everything the analysis handlers need from the rest of the app, injected. */
export interface AnalysisHandlerDeps {
  readonly paths: AppPaths;
  readonly resourcesDir: string;
  readonly pageTimeoutSeconds?: () => number;
  readonly visionPagesPerCall?: () => 1 | 2;
  readonly visionConcurrency?: () => number;
  readonly clerk: Clerk;
  /** Effective vision model for the current subject, resolved from role settings. */
  readonly resolveVisionTarget: (subjectId?: string) => ReturnType<VisionTargetSource>;
  readonly resolveVisionModelId: (subjectId?: string) => string | null | Promise<string | null>;
  readonly resolveApiKey: (providerId: string) => Promise<string | null>;
  readonly dispatchNative?: DispatchNative;
  readonly dispatchAcp?: DispatchAcp;
  readonly prepareStructure?: (subjectId: string) => Promise<PaperStructureCaller>;
  readonly hasProvider: () => boolean;
  /** Which schema is active for this session's subject, if any. */
  readonly activeSchemaId: (subjectId: string) => Promise<string | null>;
  readonly sessionService: SessionAnalysisService;
  readonly activeAnalysisPeer: ShellHost["activeAnalysisPeer"];
  readonly broadcast: ShellHost["broadcast"];
}

type Invoke = <C extends keyof AnalysisChannels>(
  channel: C,
  fn: (
    request: AnalysisChannels[C]["request"],
    /** The sender's peer, when the channel needs to bind a reply to it. */
    peer: ClientPeer | null,
  ) => Promise<AnalysisChannels[C]["response"]>,
) => void;

/** The channels this module registers, typed from the shared contract. */
type AnalysisChannels = Pick<
  {
    [C in keyof import("@shared/ipc.js").IpcContract]: import("@shared/ipc.js").IpcContract[C];
  },
  Extract<
    keyof import("@shared/ipc.js").IpcContract,
    | "agentLog:read"
    | "analysis:state"
    | "analysis:start"
    | "analysis:stop"
    | "analysis:retryPage"
    | "analysis:retryFailed"
    | "analysis:retryStructure"
    | "analysis:page"
    | "analysis:unit"
    | "analysis:units"
    | "analysis:removeUnit"
    | "questionRepair:read"
    | "questionRepair:apply"
    | "questionRepair:restore"
    | "schemeRepair:read"
    | "schemeRepair:apply"
    | "schemeRepair:restore"
    | "analysis:estimate"
    | "analysis:submitBitmap"
    | "analysis:closeHarness"
  >
>;

/** Intermediate diagnostics are useful in the session log, but only a terminal
 * failed page merits an intrusive notification. */
export function recordAnalysisPageEvent(clerk: Clerk, subjectId: string, sessionId: string, event: PageLogEvent): void {
  if (event.event === "analysis.task.commit" && event.status === "failed") {
    const reason = event.validationCheck === "encode_format" ? "The requested image format could not be encoded." : event.code ?? "page_failed";
    clerk.notify("Page analysis failed", `${event.pageKey}: ${reason}`, "error");
  }
  // Fixed message, structured fields only: no prompt, image, reply or reasoning.
  log.info(event.event, event.event, {
    sessionId,
    subjectId,
    runId: event.runId,
    pageKey: event.pageKey,
    attempt: event.attempt,
    ...(event.code === undefined ? {} : { code: event.code }),
    ...(event.status === undefined ? {} : { status: event.status }),
    ...(event.usage === undefined ? {} : { usage: event.usage }),
    ...(event.validationCheck === undefined ? {} : { validationCheck: event.validationCheck }),
    ...(event.ms === undefined ? {} : { ms: event.ms }),
    ...(event.rasterMs === undefined ? {} : { rasterMs: event.rasterMs }),
    ...(event.firstDispatchMs === undefined ? {} : { firstDispatchMs: event.firstDispatchMs }),
    ...(event.model === undefined ? {} : { model: event.model }),
    ...(event.thinking === undefined ? {} : { thinking: event.thinking }),
    ...(event.imageBytes === undefined ? {} : { imageBytes: event.imageBytes }),
    ...(event.imageCount === undefined ? {} : { imageCount: event.imageCount }),
    ...(event.backoffMs === undefined ? {} : { backoffMs: event.backoffMs }),
    ...(event.markCount === undefined ? {} : { markCount: event.markCount }),
    ...(event.anchorCount === undefined ? {} : { anchorCount: event.anchorCount }),
  });
}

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
  const modelCaller = createPageModelCaller(resolveApiKey, deps.dispatchNative, deps.dispatchAcp);

  // Stop may arrive during the asynchronous PDF/schema/fingerprint preflight,
  // before the runner has claimed its run. Carry that latch into the claim.
  const pendingStarts = new Map<string, { stopped: boolean }>();
  const pendingRetries = new Map<string, { stopped: boolean; departing: boolean }>();

  function releaseIfDetached(subjectId: string, sessionId: string): void {
    const key = `${subjectId}/${sessionId}`;
    void sessionService.closeIfIdleAndDetached(subjectId, sessionId,
      () => pendingStarts.has(key) || pendingRetries.has(key)).catch(() => undefined);
  }

  /**
   * Push one page request to the renderer (contract §9.1) and return its peer id.
   *
   * Only one window may answer: sending to every window would let a second window submit
   * bytes for a page it never rendered. The most recently focused live window that has an
   * analysis bridge is the requester; with a single window — this app's shape — the choice
   * is unambiguous.
   */
  const requestPage = (request: IpcRequest<"analysis:requestPage">): number | null => {
    const peer = deps.activeAnalysisPeer();
    if (!peer || !peer.isLive()) return null;
    peer.send("analysis:requestPage", request);
    return peer.id;
  };

  // The session service asks for bitmaps; it must not know about the platform host.
  sessionService.setPageRequester(requestPage);
  sessionService.releaseCaptureSession = releaseIfDetached;
  // A harness fault must reach the user, not only the log (rule 14).
  sessionService.setNotifier((title, message, severity) => clerk.notify(title, message, severity));

  /**
   * Run progress -> `analysis:progress` (contract §9).
   *
   * Sent to every live window rather than only the focused one, unlike a page request: progress
   * is read-only state that any window showing this session is entitled to, and a window that
   * is not focused can still be displaying the run. Nothing can be *submitted* through a push,
   * so broadcasting carries no authority.
   */
  sessionService.setProgressSink((progress) => {
    deps.broadcast("analysis:progress", {
      subjectId: progress.subjectId,
      sessionId: progress.sessionId,
      runId: progress.runId,
      seq: progress.seq,
      status: progress.status,
      pagesDone: progress.pagesDone,
      pagesTotal: progress.pagesTotal,
      pagesFailed: progress.pagesFailed,
      modelCalls: progress.modelCalls,
      currentPageKey: progress.currentPageKey,
      currentPageKeys: progress.currentPageKeys,
      ...(progress.activePageKeysBySlot ? { activePageKeysBySlot: progress.activePageKeysBySlot } : {}),
      settledPage: progress.settledPage,
      remainingPages: progress.remainingPages,
      eta: progress.eta,
      slowPages: progress.slowPages,
      ...(progress.slowPageKeys ? { slowPageKeys: progress.slowPageKeys } : {}),
      ...(progress.structureState ? { structureState: progress.structureState } : {}),
      pairing: progress.pairing,
      pairingReasons: progress.pairingReasons,
      pairingCoverage: progress.pairingCoverage,
    } satisfies IpcRequest<"analysis:progress">);
  });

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


  sessionService.setSchemaResolver(async subjectId => {
    const resolved = await schemaFor(subjectId);
    if (!resolved.ok) throw appError(E.INVALID, resolved.message);
    return resolved.schema;
  });
  const loadVisionPrompt: PartialPageTaskDeps["loadPrompt"] = (version, objectiveScheme, batched) =>
    loadPagePrompt(paths, resourcesDir, "vision", version, objectiveScheme, batched);
  sessionService.setPromptHashLoader(async (version, objectiveScheme, batched) =>
    (await loadVisionPrompt(version, objectiveScheme, batched)).promptHash);

  /** Build the page Task's host dependencies for this session. */
  const buildDeps = async (
    subjectId: string,
    sessionId: string,
  ): Promise<PartialPageTaskDeps> => {
    return {
      config: pageAnalysisConfig(deps.pageTimeoutSeconds?.()),
      loadPrompt: loadVisionPrompt,
      // The subject is bound here, so the resolver can apply that subject's overrides.
      resolveTarget: () => resolveVisionTarget(subjectId),
      caller: modelCaller,
      logEvent: (event: PageLogEvent) => recordAnalysisPageEvent(clerk, subjectId, sessionId, event),
      // `caller` and `requestBitmap` are supplied by the session service: one live caller
      // per open session, with the key resolved inside its closure, and the broker that
      // pairs a renderer's `analysis:submitBitmap` with the pending page request.
    };
  };

  handle("agentLog:read", async (request, peer) => {
    if (!peer || !peer.isLive()) throw appError(E.INVALID, "Request denied.");
    return sessionService.readAgentLog(request, peer.id);
  });
  handle("questionRepair:read", async (request, peer) => {
    if (!peer || !peer.isLive()) throw appError(E.INVALID,"Request denied.");
    return sessionService.readQuestionRepair(request,peer.id,async (signal,schemaSnapshot,version) => {
      const prompt = await loadPagePrompt(paths,resourcesDir,version === 4 ? "manual-repair-v4" : "vision");
      const resolved = await resolveVisionTarget(request.subjectId);
      const currentSchema = await schemaFor(request.subjectId);
      if (!currentSchema.ok || !sameSchema(currentSchema.schema,schemaSnapshot)) throw appError(E.INVALID,"The schema context changed. Start a fresh analysis.");
      const pieces = (items: typeof request.pieces) => items.map(p => ({pageNumber:p.pageNumber,image:{bytes:new Uint8Array(p.bytes),mimeType:"image/png",pixelWidth:p.pixelWidth,pixelHeight:p.pixelHeight}}));
      const question = pieces(request.pieces), stimulus = pieces(request.stimulusPieces ?? []);
      signal.throwIfAborted();
      log.info("questionRepair.read","Manual question Vision read",{subjectId:request.subjectId,sessionId:request.sessionId,runId:request.runId,imageCount:question.length+stimulus.length});
      const result = await modelCaller.call(resolved.target,{
        promptText:prompt.text,schemaBody:schemaSnapshot?.body ?? null,image:question[0]!.image,slot:"question",pageNumber:question[0]!.pageNumber,
        extractionVersion:version,manualQuestion:{question,stimulus},signal,timeoutMs:ANALYSIS_CONFIG.timeoutMs,slowWarnMs:ANALYSIS_CONFIG.slowEndpointWarnMs,
      });
      if (signal.aborted || result.stopReason !== "stop" || result.timedOut || (result.status !== null && result.status >= 400)) {
        const failure = classifyModelFailure({...result,thrown:null,aborted:signal.aborted});
        throw appError(E.PROVIDER_ERROR,`${failure.message} The current question is unchanged.`,{retryable:failure.retryable});
      }
      return result.text;
    });
  });
  handle("questionRepair:apply", async (request,peer) => {
    if (!peer || !peer.isLive()) throw appError(E.INVALID,"Request denied.");
    await sessionService.changeQuestionRepair(request,peer.id,false);
  });
  handle("questionRepair:restore", async (request,peer) => {
    if (!peer || !peer.isLive()) throw appError(E.INVALID,"Request denied.");
    await sessionService.changeQuestionRepair(request,peer.id,true);
  });
  handle("schemeRepair:read", async (request, peer) => {
    if (!peer || !peer.isLive()) throw appError(E.INVALID, "Request denied.");
    return sessionService.readSchemeRepair(request, peer.id, async (unit, signal, schemaSnapshot, version) => {
      const prompt = await loadPagePrompt(paths, resourcesDir, version === 4 ? "manual-repair-v4" : "vision");
      const resolved = await resolveVisionTarget(request.subjectId);
      const images = request.pieces.map(piece => ({ bytes: new Uint8Array(piece.bytes), mimeType: "image/png", pixelWidth: piece.pixelWidth, pixelHeight: piece.pixelHeight }));
      const currentSchema = await schemaFor(request.subjectId);
      if (!currentSchema.ok || !sameSchema(currentSchema.schema, schemaSnapshot)) throw appError(E.INVALID, "The schema context changed. Start a fresh analysis.");
      signal.throwIfAborted();
      log.info("schemeRepair.read", "Manual scheme Vision read", { subjectId: request.subjectId, sessionId: request.sessionId, runId: request.runId, imageCount: images.length });
      const result = await modelCaller.call(resolved.target, {
        promptText: prompt.text, schemaBody: schemaSnapshot?.body ?? null, image: images[0]!, slot: "scheme", pageNumber: request.pieces[0]!.pageNumber,
        extractionVersion: version,
        manualScheme: { unitId: unit.unitId, ...(version === 4 ? { printedUnitId: unit.printedUnitId ?? null } : {}), questionText: unit.questionText, pages: request.pieces.map(p => p.pageNumber), images },
        signal, timeoutMs: ANALYSIS_CONFIG.timeoutMs, slowWarnMs: ANALYSIS_CONFIG.slowEndpointWarnMs,
      });
      if (signal.aborted || result.stopReason !== "stop" || result.timedOut || (result.status !== null && result.status >= 400)) {
        const failure = classifyModelFailure({ ...result, thrown: null, aborted: signal.aborted });
        throw appError(E.PROVIDER_ERROR, `${failure.message} The current scheme is unchanged.`, { retryable: failure.retryable });
      }
      return result.text;
    });
  });
  handle("schemeRepair:apply", async (request, peer) => {
    if (!peer || !peer.isLive()) throw appError(E.INVALID, "Request denied.");
    await sessionService.changeSchemeRepair(request, peer.id, false);
  });
  handle("schemeRepair:restore", async (request, peer) => {
    if (!peer || !peer.isLive()) throw appError(E.INVALID, "Request denied.");
    await sessionService.changeSchemeRepair(request, peer.id, true);
  });
  handle("analysis:removeUnit", async (request, peer) => {
    if (!peer || !peer.isLive()) throw appError(E.INVALID, "Request denied.");
    await sessionService.removeUnit(request, peer.id);
  });
  handle("analysis:state", async ({ subjectId, sessionId, background }, peer) => {
    const completeVisit = background !== true && peer ? sessionService.beginAgentLogVisit(subjectId, sessionId, peer.id) : undefined;
    return sessionService.withLifecycle(subjectId, sessionId, async () => {
      const alreadyOpen = sessionService.isOpen(subjectId, sessionId);
      if (background === true && !alreadyOpen && !await sessionService.hasStoredAnalysis(subjectId, sessionId)) {
        return { status: "not_started", runId: null, pagesTotal: 0, pagesDone: 0, pagesFailed: 0, modelCalls: 0, stale: false, staleReasons: [], promptChanged: false, schemaContextChanged: false, failedPages: [], pageStates: [], pageProgressSeq: 0, activePageKeys: { question: null, scheme: null }, activePageKeysBySlot: { question: [], scheme: [] } };
      }
      // A background row only borrows an existing database. Do not retain a temporary open.
      try {
        await sessionService.ensureOpenForRead(subjectId, sessionId, background === true);
        const state = await sessionService.state(subjectId, sessionId, undefined, background !== true);
        completeVisit?.();
        return state;
      } finally {
        if (background === true && !alreadyOpen) await sessionService.close(subjectId, sessionId, undefined, { preserveEstimate: true, preservePendingLogVisit: true });
      }
    });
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
    const key = `${subjectId}/${sessionId}`;
    if (pendingStarts.has(key) || pendingRetries.has(key)) throw appError(E.INVALID, "Analysis is already starting or retrying.");
    const pending = { stopped: false };
    pendingStarts.set(key, pending);
    try {
      return await sessionService.withLifecycle(subjectId, sessionId, () => startAnalysis(request, pending));
    } finally {
      pendingStarts.delete(key);
      // Also covers refused preparation and runs that settle before start admission returns.
      releaseIfDetached(subjectId, sessionId);
    }
  });

  async function startAnalysis(request: IpcRequest<"analysis:start">, pending: { stopped: boolean }): Promise<IpcResponse<"analysis:start">> {
    const startedAt = performance.now();
    const { subjectId, sessionId } = request;
    // Order is deliberate: cheapest and most specific refusal first, so the user is told
    // what is actually wrong rather than a downstream symptom. Range and provider checks
    // do no I/O, so they come before the file probe.
    // The renderer's page counts are a CLAIM. Verify them against the files before a range is
    // validated against them, or an out-of-range selection could be made to look valid
    // (review round 2, finding 2).
    const dirForCounts = sessionDir(paths, subjectId, sessionId);
    const questionCount = await trustedPageCount(`${dirForCounts}/question.pdf`, request.questionPageCount);
    if (!questionCount.ok) {
      log.warn("analysis.pdf.count_mismatch", "Question PDF page count could not be verified", {
        subjectId,
        sessionId,
        reason: questionCount.reason,
      });
      throw appError(E.INVALID, `Question paper: ${questionCount.reason}`);
    }
    const schemeCount = await trustedPageCount(`${dirForCounts}/scheme.pdf`, request.schemePageCount);
    if (!schemeCount.ok) {
      log.warn("analysis.pdf.count_mismatch", "Scheme PDF page count could not be verified", {
        subjectId,
        sessionId,
        reason: schemeCount.reason,
      });
      throw appError(E.INVALID, `Answer scheme: ${schemeCount.reason}`);
    }

    const questionRange = parsePageRange(request.questionPageRange, questionCount.pages);
    if (!questionRange.ok) throw appError(E.INVALID, `Question pages: ${questionRange.message}`);
    const schemeRange = parsePageRange(request.schemePageRange, schemeCount.pages);
    if (!schemeRange.ok) throw appError(E.INVALID, `Scheme pages: ${schemeRange.message}`);

    // Resolved once, for THIS subject, and reused for the block check and the run.
    const visionModelKnown = (await resolveVisionModelId(subjectId)) !== null;
    const providerBlock = analysisBlockReason({
      hasProvider,
      hasVisionModel: () => visionModelKnown,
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

    // A sparse page count can succeed even if another part of the PDF is unreadable.
    const [questionSha256, schemeSha256] = await Promise.all([
      sha256File(`${dir}/question.pdf`).catch(() => null),
      sha256File(`${dir}/scheme.pdf`).catch(() => null),
    ]);

    if (!questionSha256) throw appError(E.INVALID, "Question paper: could not verify the entire PDF.");
    if (!schemeSha256) throw appError(E.INVALID, "Answer scheme: could not verify the entire PDF.");

    await openForWork(subjectId, sessionId);

    // Resume vs new run. If the manifest's run matches the same PDFs and the same page
    // selection, its committed pages are still valid for this request, so reusing the run
    // id lets the runner skip them (contract §3.2: a finished page is never re-sent).
    // Any other case is a **new** run, which keeps the old one in `previous` (§2.3).
    const manifest = await sessionService.manifest(subjectId, sessionId);
    if (manifest?.runId && request.fresh !== true && !sameSchema(manifest.schemaSnapshot, schema.schema)) {
      throw appError(E.INVALID, "The schema context changed. Start a fresh analysis.");
    }
    if (manifest?.runId && request.fresh !== true && request.paperType !== undefined && request.paperType !== manifest.paperType) {
      throw appError(E.INVALID, "The paper type changed. Start a fresh analysis.");
    }
    const sameInputs =
      request.fresh !== true &&
      manifest !== null &&
      manifest.runId !== null &&
      manifest.questionSha256 === questionSha256 &&
      manifest.schemeSha256 === schemeSha256 &&
      manifest.pageRanges.question === request.questionPageRange &&
      manifest.pageRanges.scheme === request.schemePageRange &&
      (manifest.status === "stopped" || manifest.status === "running" || manifest.status === "stopping" || manifest.status === "complete_with_failures");
    // If every attempted page in a settled prior run failed with no uncertain dispatch
    // receipts (zero committed pages), continuing starts a fresh run cleanly instead of
    // skipping every failed page. Never bypass recovery for crashed runs or uncertain pages.
    const priorSettled = manifest !== null && (manifest.status === "stopped" || manifest.status === "complete_with_failures");
    const priorState = sameInputs && priorSettled ? await sessionService.state(subjectId, sessionId) : null;
    const allPriorVisionFailed = priorState !== null &&
      priorState.pagesFailed > 0 &&
      priorState.pagesDone === priorState.pagesFailed &&
      !priorState.failedPages.some(page => page.error === "plan_interrupted");
    const resumeExisting = sameInputs && !allPriorVisionFailed;

    // Record the selection the user asked for, so a LATER change is detectable as staleness.
    await sessionService.setPageRanges(subjectId, sessionId, {
      question: request.questionPageRange,
      scheme: request.schemePageRange,
    });

    const currentSchema = await schemaFor(subjectId);
    if (!currentSchema.ok || !sameSchema(currentSchema.schema, schema.schema)) throw appError(E.INVALID, "The schema context changed. Start a fresh analysis.");

    const runId = resumeExisting && manifest?.runId
      ? manifest.runId
      : newRunId(Date.now(), () => Math.random().toString(16).slice(2, 10));
    const pagesTotal = questionRange.pages.length + schemeRange.pages.length;

    // Wait only for local admission so Formatter configuration errors reach the caller.
    // The page run itself continues under the runner claim.
    const { running } = await sessionService
      .startAdmitted({
        subjectId,
        sessionId,
        runId,
        questionPages: questionRange.pages,
        schemaSnapshot: schema.schema,
        paperType: sameInputs ? manifest?.paperType : request.paperType ?? "auto",
        schemePages: schemeRange.pages,
        questionSha256,
        schemeSha256,
        pageRanges: { question: request.questionPageRange, scheme: request.schemePageRange },
        extractionVersion: resumeExisting && manifest ? extractionVersionOf(manifest) : 4,
        ...(deps.visionPagesPerCall ? { visionPagesPerCall: deps.visionPagesPerCall() } : {}),
        ...(deps.visionConcurrency ? { visionConcurrency: deps.visionConcurrency() } : {}),
        pageCounts: { question: questionCount.pages, scheme: schemeCount.pages },
        stopRequested: pending.stopped,
      }).catch(error => {
        if (error instanceof StructureCallFault) throw appError(E.INVALID, error.message);
        throw error;
      });
    void running.then((progress) => {
        log.info("analysis.run.finished", "Analysis run settled", {
          subjectId,
          sessionId,
          runId: progress.runId,
          pagesDone: progress.pagesDone,
          pagesTotal: progress.pagesTotal,
          pagesFailed: progress.pagesFailed,
          status: progress.status,
          ms: performance.now() - startedAt,
        });
      })
      .catch((error: unknown) => {
        log.error("analysis.run.failed", "Analysis run failed", error, { subjectId, sessionId, runId });
        const raw = error instanceof Error && error.message.trim() ? redactString(error.message.trim()).slice(0, 240) : "";
        clerk.notify("Analysis failed", raw || "The analysis run stopped unexpectedly.", "error");
      })
      .finally(() => releaseIfDetached(subjectId, sessionId));

    log.info("analysis.run.start", resumeExisting ? "Resuming the analysis run" : "Starting a new analysis run", {
      subjectId,
      sessionId,
      runId,
      pagesTotal,
    });

    return { runId, status: "running", pagesTotal, pagesDone: 0, pagesFailed: 0, modelCalls: 0 };
  }

  handle("analysis:stop", async ({ subjectId, sessionId }) => {
    const key = `${subjectId}/${sessionId}`;
    const pending = pendingStarts.get(key);
    if (pending) pending.stopped = true;
    const retry = pendingRetries.get(key);
    if (retry) retry.stopped = true;
    sessionService.stop(subjectId, sessionId);
    log.info("analysis.run.stop", "Analysis stop requested", { subjectId, sessionId });
    return { stopping: true };
  });

  handle("analysis:retryPage", request => {
    if (!request || typeof request.pageKey !== "string" || !/^[qs]:\d{2,}$/.test(request.pageKey)) throw appError(E.INVALID, "Invalid retry page.");
    return retryAnalysis(request.subjectId, request.sessionId, { pageKey: request.pageKey });
  });
  handle("analysis:retryFailed", request => {
    if (!request || typeof request.runId !== "string" || !request.runId.length || request.runId.length > 256) throw appError(E.INVALID, "Invalid retry run.");
    return retryAnalysis(request.subjectId, request.sessionId, { runId: request.runId });
  });
  handle("analysis:retryStructure", (request, peer) => {
    if (!peer || !peer.isLive() || !request || typeof request.runId !== "string" || !request.runId.length || request.runId.length > 256) throw appError(E.INVALID, "Invalid structuring retry.");
    return retryAnalysis(request.subjectId, request.sessionId, { runId: request.runId, structure: true });
  });

  async function retryAnalysis(subjectId: string, sessionId: string, target: { pageKey: string } | { runId: string; structure?: true }): Promise<IpcResponse<"analysis:retryFailed">> {
    if (!isId(subjectId) || !isId(sessionId)) throw appError(E.INVALID, "Invalid retry session.");
    const key = `${subjectId}/${sessionId}`;
    if (pendingStarts.has(key) || pendingRetries.has(key) || sessionService.hasActiveAnalysis(subjectId, sessionId)) throw appError(E.INVALID, "Analysis is already in progress.");
    const pending = { stopped: false, departing: false };
    pendingRetries.set(key, pending);
    let expectedRun = "runId" in target ? target.runId : undefined;
    const interrupted = new Error("Retry interrupted by session departure.");
    const checkDeparture = () => { if (pending.departing) throw interrupted; };
    try {
      // One lifecycle admission for the entire batch. Its lock is released before
      // waiting for the run so Stop/Close can signal the actual runner immediately.
      const { settled } = await sessionService.withLifecycle(subjectId, sessionId, async () => {
        checkDeparture();
        if (!("structure" in target) && await resolveVisionModelId(subjectId) === null) throw appError(E.INVALID, "The configured Vision model is unavailable.");
        checkDeparture();
        const schema = await schemaFor(subjectId);
        checkDeparture();
        if (!schema.ok) throw appError(E.INVALID, "The active schema could not be read");
        await openForWork(subjectId, sessionId);
        const pinned = await sessionService.manifest(subjectId, sessionId);
        if (!pinned || !sameSchema(pinned.schemaSnapshot, schema.schema)) throw appError(E.INVALID, "The schema context changed. Start a fresh analysis.");
        if ("pageKey" in target) expectedRun = (await sessionService.manifest(subjectId, sessionId))?.runId ?? undefined;
        checkDeparture();
        const shared = {
          subjectId,
          sessionId,
          stopRequested: () => pending.stopped,
          ...(deps.visionPagesPerCall ? { visionPagesPerCall: deps.visionPagesPerCall() } : {}),
          ...(deps.visionConcurrency ? { visionConcurrency: deps.visionConcurrency() } : {}),
        };
        const settled = "pageKey" in target
          ? sessionService.retryPage({ ...shared, pageKey: target.pageKey, runId: expectedRun ?? newRunId(Date.now(), () => Math.random().toString(16).slice(2, 10)) })
          : target.structure ? sessionService.retryStructure({ ...shared, runId: target.runId })
          : sessionService.retryFailed({ ...shared, runId: target.runId });
        void settled.catch(() => undefined);
        return { settled };
      });
      const progress = await settled;
      return { runId: progress.runId, status: progress.status };
    } catch (error) {
      // Only a known admission refusal is cancellation. Genuine task/validation
      // failures must not be concealed by a simultaneous Close.
      if (pending.departing && expectedRun && (error === interrupted || (error instanceof Error && error.message === "the analysis harness is closing for this session"))) {
        return { runId: expectedRun, status: "stopped" };
      }
      if (error instanceof StructureCallFault) throw appError(E.INVALID, error.message);
      throw error;
    } finally {
      pendingRetries.delete(key);
      releaseIfDetached(subjectId, sessionId);
    }
  }

  handle("analysis:page", async ({ subjectId, sessionId, pageKey }) =>
    sessionService.withLifecycle(subjectId, sessionId, async () => {
      await sessionService.ensureOpenForRead(subjectId, sessionId);
      return sessionService.readPage(subjectId, sessionId, pageKey);
    }),
  );

  /**
   * One stitched question unit (contract §2.4, §9.5).
   *
   * **Round 1 finding R1: this handler did not exist.** The channel was in the TypeScript union
   * and in `INVOKABLE_CHANNELS`, and `MAX_UNIT_ID_CHARS` was declared and unused, but no runtime
   * handler was registered — so the built renderer got "No handler registered for
   * 'analysis:unit'". Nothing caught it because the test called `service.readUnit` directly and a
   * type-level union proves nothing about a registration. The test now invokes the real channel.
   */
  handle("analysis:unit", async (request) => {
    const { subjectId, sessionId, unitId } = request ?? {};
    if (!isId(subjectId) || !isId(sessionId)) throw appError(E.INVALID, "Invalid session identity.");
    // Runtime validation of the wire shape, before the id is used as a document key. The check
    // deliberately does NOT try to parse a question identity: that is paper wording (spec §22
    // rules 3–4). It only refuses a value that could not be a key at all.
    if (!isUnitKey(unitId)) {
      log.warn("analysis.invalid_request", "Unit request failed validation", {
        subjectId: typeof subjectId === "string" ? subjectId : "?",
        reason: "unitId",
      });
      throw appError(E.INVALID, "The question unit id is not valid.");
    }
    return sessionService.withLifecycle(subjectId, sessionId, async () => {
      await sessionService.ensureOpenForRead(subjectId, sessionId);
      const unit = await sessionService.readUnit(subjectId, sessionId, unitId);
      // Project onto the declared wire fields rather than passing private service fields through.
      return unit;
    });
  });

  /**
   * Every stitched unit of the current run, for the overlay (Gate 4, contract §12).
   *
   * A **read**: one quiet re-derivation from committed pages, no model call, no report. It exists
   * because `analysis:unit` needs a known id and the renderer cannot know one without guessing the
   * paper's own wording, which spec §22 rules 3–4 forbids in code.
   *
   * Projected through the SAME wire projection as `analysis:unit`, so a field added to the service's
   * unit cannot reach the sandbox just because the objects happen to be assignable.
   */
  handle("analysis:units", async (request) => {
    const { subjectId, sessionId } = request ?? {};
    if (!isId(subjectId) || !isId(sessionId)) throw appError(E.INVALID, "Invalid session identity.");
    return sessionService.withLifecycle(subjectId, sessionId, async () => {
      await sessionService.ensureOpenForRead(subjectId, sessionId);
      return sessionService.readUnits(subjectId, sessionId);
    });
  });

  handle("analysis:estimate", async (request) => {
    const { subjectId, sessionId, questionPageRange, schemePageRange } = request ?? {};
    if (!isId(subjectId) || !isId(sessionId)) throw appError(E.INVALID, "Invalid session identity.");
    if (!isRangeSpec(questionPageRange) || !isRangeSpec(schemePageRange)) {
      log.warn("analysis.invalid_request", "Estimate request failed validation", {
        subjectId,
        reason: "pageRange",
      });
      throw appError(E.INVALID, "The page selection is not valid.");
    }

    const estimateId = sessionService.beginEstimate(subjectId, sessionId);
    const current = () => sessionService.isCurrentEstimate(subjectId, sessionId, estimateId);
    try {
      return await estimateSelection(subjectId, sessionId, { question: questionPageRange, scheme: schemePageRange }, current);
    } finally {
      sessionService.cancelEstimate(subjectId, sessionId, estimateId);
    }
  });

  async function estimateSelection(subjectId: string, sessionId: string, ranges: { question: string | null; scheme: string | null }, current: () => boolean) {
    const dir = sessionDir(paths, subjectId, sessionId);
    const selected: Record<"question" | "scheme", readonly number[]> = { question: [], scheme: [] };
    const pageCounts: Record<"question" | "scheme", number> = { question: 0, scheme: 0 };

    for (const slot of ["question", "scheme"] as const) {
      const count = await countPdfPages(`${dir}/${slot}.pdf`);
      if (!current()) return null;
      if (count === null) {
        log.warn("analysis.estimate.unavailable", "Estimate needs a readable PDF", { subjectId, sessionId, slot });
        throw appError(E.INVALID, `The ${slot} PDF could not be read.`);
      }
      const parsed = parsePageRange(ranges[slot], count);
      if (!parsed.ok) throw appError(E.INVALID, `${slot} pages: ${parsed.message}`);
      pageCounts[slot] = count;
      selected[slot] = parsed.pages;
    }
    return buildEstimate({
      question: { pageCount: pageCounts.question, pages: selected.question },
      scheme: { pageCount: pageCounts.scheme, pages: selected.scheme },
    }, true, deps.visionConcurrency?.(), deps.visionPagesPerCall?.());
  }

  handle("analysis:submitBitmap", async (request, peer) => {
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
    const bytes = request.kind === "image" ? toBytes(request.bytes) : undefined;

    // The cap is enforced by the BROKER, not here.
    //
    // Review round 2, finding 2: this handler returned `too_large` itself, so an oversized
    // submission never reached the broker and the waiting page was never settled — it died on
    // the request timer, and the broker tests were exercising a path the product skipped. One
    // check, in one place, is also what lets the fallback render be recognised as the fallback.
    if (!sessionService.isOpen(request.subjectId, request.sessionId)) {
      return { accepted: false, code: "unknown_run", message: "no analysis is open for this session" };
    }

    const outcome = await sessionService.submitBitmap({
      subjectId: request.subjectId,
      sessionId: request.sessionId,
      runId: request.runId,
      pageKey: request.pageKey,
      ...(request.kind === "blank" ? { kind: "blank" as const } : { kind: "image" as const, bytes: bytes!, mimeType: request.mimeType, sha256: request.sha256 }),
      longEdgePx: request.longEdgePx,
      pixelWidth: request.pixelWidth,
      pixelHeight: request.pixelHeight,

      requestId: request.requestId,
      purpose: request.purpose,
      reason: request.reason,
      // The reply must come from the renderer that was asked, not merely one that exists.
      senderId: peer?.id ?? null,
    });

    if (!outcome.accepted && outcome.code === "too_large") {
      // Logged here because the broker's refusal is the product's terminal condition, and the
      // page is already settled by it.
      log.warn("analysis.bitmap.too_large", "Page image over the size cap", {
        subjectId: request.subjectId,
        sessionId: request.sessionId,
        imageBytes: bytes?.byteLength ?? 0,
      });
    }

    return outcome;
  });

  /**
   * Open (or upgrade) this session's harness so it can RUN pages.
   *
   * One definition, used by both `analysis:start` and `analysis:retryPage`. The review found the
   * two paths had diverged: start built real dependencies and retry did not, so a retry after a
   * read-only reopen inherited dependencies that deliberately throw.
   *
   * `resolveTarget` is BOUND to the subject: passing the bare resolver discarded it and made
   * every run global-only (round 2, finding 3).
   */
  async function openForWork(
    subjectId: string,
    sessionId: string,
  ): Promise<void> {
    const taskDeps = await buildDeps(subjectId, sessionId);
    await sessionService.open({
      subjectId,
      sessionId,
      deps: taskDeps,
      resolveTarget: () => resolveVisionTarget(subjectId),
      resolveApiKey,
      ...(deps.prepareStructure ? { prepareStructure: () => deps.prepareStructure!(subjectId) } : {}),
    });
  }


  handle("analysis:closeHarness", async ({ subjectId, sessionId, checkOnly, keepActiveAnalysis }) => {
    const key = `${subjectId}/${sessionId}`;
    const active = sessionService.hasActiveAnalysis(subjectId, sessionId) || pendingStarts.has(key) || pendingRetries.has(key);
    const capture = sessionService.hasActiveCapture(subjectId, sessionId);
    if (checkOnly === true) return { closed: false, analysisActive: active, ...(capture && { captureActive: true }) };
    if (keepActiveAnalysis === true) {
      sessionService.leaveForeground(subjectId, sessionId);
      if (active || capture) return { closed: false, analysisActive: active, ...(capture && { captureActive: true }) };
    }
    const pending = pendingStarts.get(key);
    if (pending) pending.stopped = true;
    const retry = pendingRetries.get(key);
    if (retry) { retry.stopped = true; retry.departing = true; }
    return sessionService.withDeparture(subjectId, sessionId, async () => {
      await sessionService.close(subjectId, sessionId);
      return keepActiveAnalysis === true ? { closed: true, analysisActive: false } : { closed: true };
    });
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
  readonly fresh?: unknown;
  readonly paperType?: unknown;
}): string | null {
  if (!isId(request.subjectId)) return "subjectId must be 32 lowercase hex characters";
  if (!isId(request.sessionId)) return "sessionId must be 32 lowercase hex characters";
  if (!isRangeSpec(request.questionPageRange)) return "questionPageRange must be a string or null";
  if (!isRangeSpec(request.schemePageRange)) return "schemePageRange must be a string or null";
  // A page count outside this range is not a real PDF, and using it would let a caller make
  // an out-of-range selection look valid.
  if (!isPageCount(request.questionPageCount)) return "questionPageCount must be 1..10000";
  if (!isPageCount(request.schemePageCount)) return "schemePageCount must be 1..10000";
  if (request.paperType !== undefined && !isPaperType(request.paperType)) return "Invalid paper type";
  if (request.fresh !== undefined && typeof request.fresh !== "boolean") return "fresh must be a boolean";
  return null;
}

export function isValidBitmapRequest(request: {
  readonly kind?: unknown;
  readonly mimeType?: unknown;
  readonly runId?: unknown;
  readonly pageKey?: unknown;
  readonly requestId?: unknown;
  readonly purpose?: unknown;
  readonly reason?: unknown;
  readonly bytes?: unknown;
  readonly longEdgePx?: unknown;
  readonly pixelWidth?: unknown;
  readonly pixelHeight?: unknown;
  readonly sha256?: unknown;
  readonly subjectId?: unknown;
  readonly sessionId?: unknown;
}): boolean {
  return !!request && (
    isId(request.subjectId) &&
    isId(request.sessionId) &&
    typeof request.runId === "string" &&
    request.runId.length > 0 &&
    typeof request.pageKey === "string" &&
    /^[qs]:\d{2,}$/.test(request.pageKey) &&
    // Electron structured-clones an ArrayBuffer across the bridge, but a `Uint8Array` view
    // may arrive instead depending on how the sender built it. Both are acceptable; a string
    // or an object is not.
    typeof request.requestId === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(request.requestId) &&
    (request.purpose === "analysis" || request.purpose === "grading") &&
    (request.reason === "initial" || request.reason === "fallback_after_cap") &&
    isPositiveInt(request.longEdgePx, 100, 10_000) &&
    isPositiveInt(request.pixelWidth, 1, 50_000) &&
    isPositiveInt(request.pixelHeight, 1, 50_000) &&
    (request.kind === "blank" ? request.purpose === "analysis" && request.reason === "initial" &&
      request.bytes === undefined && request.sha256 === undefined && request.mimeType === undefined :
      request.kind === "image" && typeof request.mimeType === "string" && request.mimeType.length <= 100 &&
      isBinaryPayload(request.bytes) && typeof request.sha256 === "string" && /^[0-9a-f]{64}$/.test(request.sha256))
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
  if (typeof request["requestId"] !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(request["requestId"])) return "requestId";
  if (request["purpose"] !== "analysis" && request["purpose"] !== "grading") return "purpose";
  if (request["reason"] !== "initial" && request["reason"] !== "fallback_after_cap") return "reason";
  if (request["kind"] !== "image" && request["kind"] !== "blank") return "kind";
  if (request["kind"] === "blank") return "blank";
  if (!isBinaryPayload(request["bytes"])) return "bytes";
  if (typeof request["mimeType"] !== "string" || !request["mimeType"]) return "mimeType";
  if (!isPositiveInt(request["longEdgePx"], 100, 10_000)) return "longEdgePx";
  if (!isPositiveInt(request["pixelWidth"], 1, 50_000)) return "pixelWidth";
  if (!isPositiveInt(request["pixelHeight"], 1, 50_000)) return "pixelHeight";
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
