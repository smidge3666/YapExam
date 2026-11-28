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
import { ANALYSIS_CONFIG, pageTaskConfigFrom } from "./analysis-config.js";
import { analysisBlockReason, type Clerk, type VisionTargetSource } from "./analysis-blocking.js";
import { loadPagePrompt } from "./analysis-prompt.js";
import { extractNativePage, nativeExtractionConfigFrom } from "./native-extract.js";
import { SessionAnalysisService, type PartialPageTaskDeps } from "./session-analysis.js";
import { loadSchemaResult, resolveSectionTag } from "./schema-parser.js";
import { parsePageRange } from "./page-range.js";
import { countPdfPages, trustedPageCount } from "./pdf-page-count.js";
import { buildEstimate } from "./estimate.js";
import { newRunId } from "./run-manifest.js";
import type { QuestionUnit } from "./question-unit.js";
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
  readonly resolveVisionModelId: (subjectId?: string) => string | null | Promise<string | null>;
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
    | "analysis:unit"
    | "analysis:units"
    | "analysis:estimate"
    | "analysis:submitBitmap"
    | "analysis:closeHarness"
    | "analysis:submitInspection"
  >
>;

/** The longest question-unit key a request may name. Generous: a real id is under 10 chars. */
const MAX_UNIT_ID_CHARS = 64;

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

  /**
   * Push one page MEASUREMENT request to the renderer (contract §4.1).
   *
   * Bound to one window for the same reason a page request is: a second window must not
   * answer for a page it never measured.
   */
  sessionService.setPageInspector((request) => {
    const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
    if (!window || window.isDestroyed()) return null;
    window.webContents.send("analysis:requestInspection", {
      ...request,
    } satisfies IpcRequest<"analysis:requestInspection">);
    // The sender id goes back to the service so the reply can be bound to the window that was
    // actually asked (round 3, blocker 1), exactly as a page request is.
    return window.webContents.id;
  });

  // The session service asks for bitmaps; it must not know about BrowserWindow.
  sessionService.setPageRequester(requestPage);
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
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.isDestroyed()) continue;
      window.webContents.send("analysis:progress", {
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
        pairing: progress.pairing,
        pairingReasons: progress.pairingReasons,
        pairingCoverage: progress.pairingCoverage,
      } satisfies IpcRequest<"analysis:progress">);
    }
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


  /**
   * Give the read boundary the session's current schema, so a read re-derives a committed
   * page's tag instead of returning whatever was stored at commit time (contract §16k).
   *
   * Review round 2 found this registered **only in tests**: `describe`-level seams existed and
   * were exercised, but the product never called `setSchemaLoader`, so a schema edit changed no
   * page on screen. It is registered here, at the same place the inspector and requester are,
   * because this is the layer that owns the schema store.
   *
   * A schema that cannot be read yields `null` rather than throwing: displaying a page that was
   * already committed must not depend on the schema file, and `#retagIfSchema` already treats a
   * failed load as "keep the stored tag".
   */
  sessionService.setSchemaLoader(async (subjectId: string) => {
    const resolved = await schemaFor(subjectId);
    return resolved.ok ? resolved.schema : null;
  });

  /** Build the page Task's host dependencies for this session. */
  const buildDeps = async (
    subjectId: string,
    sessionId: string,
    schema: Awaited<ReturnType<typeof schemaFor>>,
  ): Promise<PartialPageTaskDeps> => {
    const dir = sessionDir(paths, subjectId, sessionId);
    return {
      config: pageTaskConfigFrom(ANALYSIS_CONFIG),
      // Both producers are installed as of Gate 3b-ii. Routing decides per page (§4.1).
      producers: { vision: true, digital: true },
      loadPrompt: () => loadPagePrompt(paths, resourcesDir, "vision"),
      // The structure role is its own prompt file, read fresh per invocation (§16e).
      loadStructurePrompt: () => loadPagePrompt(paths, resourcesDir, "structure"),
      // The digital path reads the session's own copy, the same bytes the manifest hashed.
      extractNative: async ({ slot, pageNumber }) =>
        extractNativePage({
          path: `${dir}/${slot}.pdf`,
          pageNumber,
          config: nativeExtractionConfigFrom(ANALYSIS_CONFIG),
        }),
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

    await openForWork(subjectId, sessionId, schema);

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

    // Record the selection the user asked for, so a LATER change is detectable as staleness.
    await sessionService.setPageRanges(subjectId, sessionId, {
      question: request.questionPageRange,
      scheme: request.schemePageRange,
    });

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
    // Retry is a WORK path, so it needs a runnable host exactly like start does (round 4,
    // finding 2). Previously it called the service directly: after a read-only reopen the
    // session's dependencies deliberately threw for prompt/model resolution, so a repair could
    // never actually run, and a session that was never opened was not opened at all.
    const schema = await schemaFor(subjectId);
    if (!schema.ok) throw appError(E.INVALID, "The active schema could not be read");
    await openForWork(subjectId, sessionId, schema);

    const runId = newRunId(Date.now(), () => Math.random().toString(16).slice(2, 10));
    const progress = await sessionService.retryPage({ subjectId, sessionId, pageKey, runId });
    return { runId: progress.runId, status: progress.status };
  });

  handle("analysis:page", async ({ subjectId, sessionId, pageKey }) => {
    await sessionService.ensureOpenForRead(subjectId, sessionId);
    return sessionService.readPage(subjectId, sessionId, pageKey);
  });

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
    if (typeof unitId !== "string" || unitId.length === 0 || unitId.length > MAX_UNIT_ID_CHARS) {
      log.warn("analysis.invalid_request", "Unit request failed validation", {
        subjectId: typeof subjectId === "string" ? subjectId : "?",
        reason: "unitId",
      });
      throw appError(E.INVALID, "The question unit id is not valid.");
    }
    if (/[\u0000-\u001f\u007f]/u.test(unitId)) {
      log.warn("analysis.invalid_request", "Unit request contained control characters", {
        subjectId: typeof subjectId === "string" ? subjectId : "?",
        reason: "unitId",
      });
      throw appError(E.INVALID, "The question unit id is not valid.");
    }
    await sessionService.ensureOpenForRead(subjectId, sessionId);
    const unit = await sessionService.readUnit(subjectId, sessionId, unitId);
    // Project onto the declared wire fields (contract §9.5). A `readonly` TypeScript type is not a
    // runtime filter, so a field added to the service's unit cannot reach the sandbox by accident.
    return unit === null ? null : projectUnitView(unit);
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
    await sessionService.ensureOpenForRead(subjectId, sessionId);
    const units = await sessionService.readUnits(subjectId, sessionId);
    return units.map(projectUnitView);
  });

  /**
   * Pre-Start figures for the confirm dialog (contract §9.6, §11; owner §15b.2/§15b.4).
   *
   * A **read that starts nothing**: no model call, no render, no Harness opened for work. The
   * only side effect is a local page measurement in the renderer, which produces no pixels and
   * sends nothing beyond a `showText` count and a size.
   *
   * Every input is established here rather than taken from the caller: the page counts come from
   * parsing the PDF (a renderer's count is a claim — contract §16g-ter), both selections are
   * validated by the pure range parser against those counts (refused, never clamped — §16f), and
   * the digital/scanned split is the shipped routing rule, not a second copy of its threshold.
   *
   * Failure to measure a page is **not** an error: it downgrades `basis` to `"pages_only"`, so
   * the dialog shows a conservative estimate rather than blocking a user whose PDF cannot be
   * measured. That is the honest direction to fail in, because the figure can only overstate the
   * number of calls, never understate it.
   */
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

    const dir = sessionDir(paths, subjectId, sessionId);
    const selected: Record<"question" | "scheme", readonly number[]> = { question: [], scheme: [] };
    const pageCounts: Record<"question" | "scheme", number> = { question: 0, scheme: 0 };

    for (const slot of ["question", "scheme"] as const) {
      const count = await countPdfPages(`${dir}/${slot}.pdf`);
      if (count === null) {
        log.warn("analysis.estimate.unavailable", "Estimate needs a readable PDF", { subjectId, sessionId, slot });
        throw appError(E.INVALID, `The ${slot} PDF could not be read.`);
      }
      const spec = slot === "question" ? questionPageRange : schemePageRange;
      const parsed = parsePageRange(spec, count);
      if (!parsed.ok) throw appError(E.INVALID, `${slot} pages: ${parsed.message}`);
      pageCounts[slot] = count;
      selected[slot] = parsed.pages;
    }

    // Measure only what routing needs, and only in the renderer, one page at a time (contract
    // §4.1's "one page at a time" premise). A page that cannot be measured is simply absent from
    // the map, which the estimator reports as an unknown split.
    const textRuns = new Map<string, Map<number, number>>([
      ["question", new Map<number, number>()],
      ["scheme", new Map<number, number>()],
    ]);
    for (const slot of ["question", "scheme"] as const) {
      for (const pageNumber of selected[slot]) {
        try {
          const inspection = await sessionService.inspectPageForEstimate(subjectId, sessionId, slot, pageNumber);
          textRuns.get(slot)!.set(pageNumber, inspection.textRuns);
        } catch (error) {
          log.warn("analysis.estimate.measure_failed", "A page could not be measured for the estimate", {
            subjectId,
            sessionId,
            slot,
            pageNumber,
            reason: error instanceof Error ? error.message : "unknown",
          });
        }
      }
    }

    return buildEstimate({
      question: { pageCount: pageCounts.question, pages: selected.question, textRuns: textRuns.get("question")! },
      scheme: { pageCount: pageCounts.scheme, pages: selected.scheme, textRuns: textRuns.get("scheme")! },
      config: ANALYSIS_CONFIG,
      // Both producers are installed in the shipped build (Gate 3b-ii). Naming them here rather
      // than hardcoding a boolean means the estimate follows the same routing rule a run would.
      producers: { vision: true, digital: true },
    });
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
      bytes,
      longEdgePx: request.longEdgePx,
      pixelWidth: request.pixelWidth,
      pixelHeight: request.pixelHeight,
      textRuns: request.textRuns,
      sha256: request.sha256,
      // The reply must come from the renderer that was asked, not merely one that exists.
      senderId: window?.webContents.id ?? null,
    });

    if (!outcome.accepted && outcome.code === "too_large") {
      // Logged here because the broker's refusal is the product's terminal condition, and the
      // page is already settled by it.
      log.warn("analysis.bitmap.too_large", "Page image over the size cap", {
        subjectId: request.subjectId,
        sessionId: request.sessionId,
        imageBytes: bytes.byteLength,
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
    schema: Awaited<ReturnType<typeof schemaFor>>,
  ): Promise<void> {
    const taskDeps = await buildDeps(subjectId, sessionId, schema);
    await sessionService.open({
      subjectId,
      sessionId,
      deps: taskDeps,
      resolveTarget: () => resolveVisionTarget(subjectId),
      resolveApiKey,
    });
  }

  handle("analysis:submitInspection", async (request, window) => {
    // Runtime-validated like every other wire input: a measurement is small, but it decides
    // which path a page takes, so a malformed one must be refused rather than trusted.
    if (!isValidInspection(request)) {
      log.warn("analysis.invalid_inspection", "A page measurement failed validation", {
        subjectId: typeof request?.subjectId === "string" ? request.subjectId : "?",
      });
      return { accepted: false };
    }
    // Bound to the request AND the renderer: the sender id comes from the IPC frame, not from
    // anything the renderer can claim (round 3, blocker 1).
    return {
      accepted: sessionService.settleInspection(
        request.subjectId,
        request.sessionId,
        {
          pageKey: request.pageKey,
          textRuns: request.textRuns,
          widthPt: request.widthPt,
          heightPt: request.heightPt,
          rotation: request.rotation,
        },
        { runId: request.runId, senderId: window?.webContents?.id ?? null },
      ),
    };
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

/** The permitted shape of a page measurement (contract §4.1). */
export function isValidInspection(request: {
  readonly subjectId?: unknown;
  readonly sessionId?: unknown;
  readonly runId?: unknown;
  readonly pageKey?: unknown;
  readonly textRuns?: unknown;
  readonly widthPt?: unknown;
  readonly heightPt?: unknown;
  readonly rotation?: unknown;
}): boolean {
  return (
    isId(request.subjectId) &&
    isId(request.sessionId) &&
    typeof request.runId === "string" &&
    request.runId.length > 0 &&
    request.runId.length <= 128 &&
    typeof request.pageKey === "string" &&
    /^[qs]:\d{2,}$/.test(request.pageKey) &&
    isPositiveInt(request.textRuns, 0, 100_000) &&
    typeof request.widthPt === "number" &&
    Number.isFinite(request.widthPt) &&
    request.widthPt > 0 &&
    typeof request.heightPt === "number" &&
    Number.isFinite(request.heightPt) &&
    request.heightPt > 0 &&
    typeof request.rotation === "number" &&
    [0, 90, 180, 270].includes(((request.rotation % 360) + 360) % 360)
  );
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

/**
 * Project the service's unit onto exactly the wire fields `QuestionUnitView` declares.
 *
 * **Round 1 finding R1** also noted the response had no projection, so "the renderer receives
 * these fields" was true only by structural coincidence. Naming every field here means a field
 * added to the service's unit (an internal address, a future storage detail) cannot reach the
 * sandbox just because the objects happen to be assignable.
 */
function projectBox({ unit, x, y, width, height }: import("@shared/analysis.js").Box) {
  return { unit, x, y, width, height };
}

function projectUnitView(unit: QuestionUnit): import("@shared/question-unit.js").QuestionUnitView {
  return {
    unitId: unit.unitId,
    identity: unit.identity,
    runId: unit.runId,
    slot: unit.slot,
    fragments: unit.fragments.map((fragment) => ({
      pageAddress: fragment.pageAddress,
      pageKey: fragment.pageKey,
      slot: fragment.slot,
      pageNumber: fragment.pageNumber,
      box: fragment.box ? projectBox(fragment.box) : null,
      sources: fragment.sources.map(({ blockIndex, printedNumber, box }) => ({ blockIndex, printedNumber, box: projectBox(box) })),
      pageHeightPt: fragment.pageHeightPt,
      text: fragment.text,
    })),
    romanChildren: [...unit.romanChildren],
    marks: unit.marks.map((mark) => ({
      role: mark.role,
      label: mark.label,
      value: mark.value,
      pageKey: mark.pageKey,
      observationId: mark.observationId,
      printedNumber: mark.printedNumber,
    })),
    duplicateMarks: unit.duplicateMarks.map((mark) => ({
      role: mark.role,
      label: mark.label,
      value: mark.value,
      pageKey: mark.pageKey,
      observationId: mark.observationId,
      printedNumber: mark.printedNumber,
    })),
    stimulusRefs: [...unit.stimulusRefs],
    figureRefs: [...unit.figureRefs],
    sectionTag: unit.sectionTag,
    drift: unit.drift.map((flag) => ({ kind: flag.kind, detail: flag.detail })),
  };
}
