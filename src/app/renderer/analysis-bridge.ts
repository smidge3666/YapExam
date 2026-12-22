/**
 * The renderer half of the analysis transport (contract §8, §9.1; owner §4).
 *
 * Main decides *which* page to analyse; only the renderer can produce its image. This
 * module joins the two: it subscribes to `analysis:requestPage`, rasterises exactly that
 * page through a **separate** PDF.js instance, and submits the bytes back with their
 * digest. It is deliberately not a React component and holds no UI state, so Gate 4 can
 * mount it beside the viewer without changing it.
 *
 * Three rules are enforced here, not just in main:
 *
 * 1. **One page at a time.** The rasteriser serialises internally, and this module never
 *    issues a render for a request while another is outstanding.
 * 2. **The cap triggers exactly one re-render.** Over `imageBytesCap`, the page is
 *    re-rendered once at the fallback edge; if it is still over, main refuses it and the
 *    page settles as `image_too_large` (owner §15b.6). There is no third attempt.
 * 3. **No viewer reuse.** The analysis document is opened separately from the visible
 *    viewer, so scrolling or releasing a viewer page cannot change what the model sees.
 */

import { AnalysisRasteriser, type RasterResult, type RasterOptions } from "./analysis-rasteriser.js";
import { RENDERER_ANALYSIS_CONFIG } from "./analysis-renderer-config.js";
import { pdfUrl, type PdfDocumentSlot } from "@shared/pdf-viewer.js";
import { pdfSlotReaders } from "./pdf/slot-readers.js";
import type { IpcRequest } from "@shared/ipc.js";

type PageRequest = IpcRequest<"analysis:requestPage">;

class UnreleasedRasteriserError extends Error {}

export interface AnalysisBridgeOptions {
  /** The window's harness API (the preload bridge). */
  readonly harness: Window["harness"];
  /**
   * Opens a document for a slot. Defaults to the real `AnalysisRasteriser`.
   *
   * A seam, not a shim: the product always uses the real one. Tests inject a rasteriser so the
   * BRIDGE's fallback and failure logic can be exercised without PDF.js or a canvas — the
   * reviewer's point was that broker-only tests never drove the bridge (review round 5,
   * finding 3).
   */
  readonly openRasteriser?: (input: {
    readonly subjectId: string;
    readonly sessionId: string;
    readonly slot: PdfDocumentSlot;
    readonly runId: string;
  }) => Promise<PdfPageSource>;
}

/** The slice of the rasteriser the bridge uses. */
export interface PdfPageSource {
  renderPage(pageKey: string, pageNumber: number, longEdgePx: number, options: RasterOptions): Promise<RasterResult>;
  dispose(): Promise<void> | void;
}

export class AnalysisBridge {
  readonly #harness: Window["harness"];
  readonly #rasterisers = new Map<string, { source: Promise<PdfPageSource>; close: () => Promise<void> }>();
  readonly #openRasteriser: NonNullable<AnalysisBridgeOptions["openRasteriser"]>;
  #unsubscribe: (() => void) | null = null;
  #generation = 0;
  readonly #visits = new Map<string, { generation: number; blocked: boolean }>();
  /**
   * The tail of the render queue.
   *
   * Requests are **queued**, not dropped. The first version returned early when a request
   * arrived while one was rendering, which silently refused every page after the first and
   * settled them as `page_failed` — the "hidden failure" the gate forbids. Queueing keeps
   * one raster at a time across both slots without losing work. Each queued closure holds
   * only request metadata. The permit lasts through submit acknowledgement and any fallback.
   */
  #queue: Promise<void> = Promise.resolve();
  #active?: { key: string; work: Promise<void> };
  /** Renders attempted and failures reported, for the diagnostics in the report. */
  #stats = { rendered: 0, submitted: 0, failed: 0 };

  constructor(options: AnalysisBridgeOptions) {
    this.#harness = options.harness;
    this.#openRasteriser = options.openRasteriser ?? defaultOpenRasteriser;
  }

  /** Start answering page requests. Returns a stop function. */
  start(): () => void {
    this.#unsubscribe?.();
    const generation = ++this.#generation;
    this.#unsubscribe = this.#harness.onAnalysisRequestPage((request) => {
      const sessionKey = `${request.subjectId}/${request.sessionId}`;
      const visit = this.#visits.get(sessionKey);
      const capture = request.captureId && request.captureId === this.#capture?.id && this.#capture.key === sessionKey ? this.#capture : undefined;
      if ((visit?.blocked || request.captureId) && !capture) return;
      if (capture) capture.used = true;
      const current = () => generation === this.#generation && (capture
        ? !capture.controller.signal.aborted && this.#capture === capture
        : this.#visits.get(sessionKey) === visit);
      this.#queue = this.#queue.then(async () => {
        if (!current()) return;
        const work = this.#handle(request, current);
        this.#active = { key: sessionKey, work };
        try { await work; } finally { this.#active = undefined; }
      }).catch(() => undefined);
    });
    return () => this.stop();
  }

  /** Drain requests already delivered by main before releasing the old session's readers. */
  drain(): Promise<void> {
    return this.#queue;
  }

  #capture?: { id: string; key: string; controller: AbortController; used: boolean };
  hasCapture(subjectId: string, sessionId: string) {
    return this.#capture?.key === subjectId + "/" + sessionId;
  }

  // Only an admitted item from main may borrow a detached session. Deletion
  // still invalidates the visit synchronously through blockSession.
  async withCapture<T>({ subjectId, sessionId, id }: { subjectId: string; sessionId: string; id: string }, work: (signal: AbortSignal) => Promise<T>) {
    const capture = { id, key: subjectId + "/" + sessionId, controller: new AbortController(), used: false };
    this.#capture = capture;
    try { return await work(capture.controller.signal); }
    finally {
      if (this.#capture === capture) this.#capture = undefined;
      if (capture.used) void this.releaseSession(subjectId, sessionId);
    }
  }

  /** Release settled background readers after queued work, without blocking future requests. */
  releaseSession(subjectId: string, sessionId: string): Promise<void> {
    const prefix = `${subjectId}/${sessionId}/`;
    this.#queue = this.#queue.then(async () => {
      // Close through the slot registry so a failed release still prevents PDF removal.
      await Promise.allSettled([...this.#rasterisers]
        .filter(([key]) => key.startsWith(prefix))
        .map(([, reader]) => reader.close()));
    });
    return this.#queue;
  }

  /** Latch departure before main closes; queued/late IPC must not open a new reader. */
  blockSession(subjectId: string, sessionId: string): void {
    const key = `${subjectId}/${sessionId}`;
    if (this.#capture?.key === key) this.#capture.controller.abort();
    this.#visits.set(key, { generation: (this.#visits.get(key)?.generation ?? 0) + 1, blocked: true });
  }

  /** Blocking invalidates queued callbacks synchronously. Only the running request
   * can still own pixels or be awaiting a submit acknowledgement for this visit. */
  async blockAndDrainSession(subjectId: string, sessionId: string): Promise<void> {
    this.blockSession(subjectId, sessionId);
    if (this.#active?.key === `${subjectId}/${sessionId}`) await this.#active.work.catch(() => undefined);
  }

  /** An explicit session visit may render again; old queued callbacks stay invalid. */
  allowSession(subjectId: string, sessionId: string): void {
    const key = `${subjectId}/${sessionId}`;
    if (this.#visits.get(key)?.blocked) {
      this.#visits.set(key, { generation: this.#visits.get(key)!.generation + 1, blocked: false });
    }
  }

  stop(): void {
    this.#capture?.controller.abort();
    this.#generation += 1;
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    for (const reader of this.#rasterisers.values()) void reader.close().catch(() => undefined);
  }

  async #handle(request: PageRequest, current: () => boolean): Promise<void> {
    // Runs one page at a time because the caller chains every request on `#queue`.
    // Keyed by RUN as well as slot: a new run means a possibly replaced PDF, so the document is
    // re-opened rather than reusing bytes cached under an earlier revision. The review's point
    // (round 2, finding 3) was that a session/slot cache could analyse stale bytes.
    if (!current()) return;
    let phase = request;
    try {
      // Opening the document is INSIDE the guarded region for the same reason as the
      // measurement above: a rejected open used to escape the handler, and the queue swallows
      // that rejection, so a PDF that would not open left main on the broker's 120 s timer with
      // no report at all (a prior review found this in the request bridge; it had
      // the identical defect).
      const rasteriser = await this.#rasteriserFor(request.subjectId, request.sessionId, request.slot, request.runId, current);
      if (!current()) return;
      let accepted = await this.#renderAndSubmit(request, rasteriser, request.longEdgePx, current);
      if (!current()) return;

      // The first image is no longer held by this handler when the fallback starts. Main
      // retains the outstanding request and tells us the expected size, exactly once.
      if (accepted?.code === "too_large" && typeof accepted.retryLongEdgePx === "number") {
        phase = { ...request, reason: "fallback_after_cap" };
        accepted = await this.#renderAndSubmit(phase, rasteriser, accepted.retryLongEdgePx, current);
      }
      if (!current()) return;
      if (accepted?.accepted) {
        this.#stats.submitted += 1;
      } else {
        throw new Error(accepted ? `page image refused: ${accepted.code}` : "the page image could not be submitted");
      }
    } catch (error) {
      if (!current()) return;
      this.#stats.failed += 1;
      await this.#reportFailure(phase, error instanceof Error ? error.message : "render failed");
    }
  }

  /** Keep the temporary bitmap in one attempt's scope, through submit acknowledgement. */
  async #renderAndSubmit(
    request: PageRequest,
    rasteriser: PdfPageSource,
    edge: number,
    current: () => boolean,
  ) {
    const page = await rasteriser.renderPage(request.pageKey, request.pageNumber, edge, {
      encoding: request.purpose === "analysis" ? request.encoding : undefined,
      detectBlank: request.purpose === "analysis" && request.reason === "initial",
    });
    this.#stats.rendered += 1;
    if (!current()) return null;
    return this.#submit(request, page);
  }

  /** Diagnostics for the gate report: what the bridge actually did. */
  get stats(): {
    readonly rendered: number;
    readonly submitted: number;
    readonly failed: number;
  } {
    return { ...this.#stats };
  }

  /**
   * Tell main a page could not be produced.
   *
   * Uses the existing validated `renderer:log` channel, which already carries a fixed error
   * vocabulary to main; no new channel and no free text from the provider.
   */
  async #reportFailure(
    request: PageRequest,
    message: string,
  ): Promise<void> {
    // The page key is part of the message because `PdfRendererLog` is the existing validated
    // shape and main already parses it; no new channel and no provider text is sent.
    //
    // Round 4: the report also carries the RUN and RENDER PHASE it belongs to. Without them a
    // late failure for one request would settle a newer request for the same page (a retry, or
    // the fallback render), which is exactly the wrong page failing.
    await this.#harness["renderer:log"]({
      documentKey: `${request.subjectId}/${request.sessionId}/analysis`,
      kind: "page_render_failure",
      message: `${request.pageKey} run=${request.runId} request=${request.requestId} phase=${request.reason}: ${message}`,
      bitmap: {
        pageKey: request.pageKey,
        runId: request.runId,
        requestId: request.requestId,
        purpose: request.purpose,
        reason: request.reason,
      },
    });
  }

  async #submit(
    request: PageRequest,
    page: RasterResult,
  ): Promise<{ accepted: boolean; code?: string; retryLongEdgePx?: number } | null> {
    const result = await this.#harness["analysis:submitBitmap"]({
      subjectId: request.subjectId,
      sessionId: request.sessionId,
      runId: request.runId,
      pageKey: request.pageKey,
      // Exactly the page's bytes, as an ArrayBuffer: structured-cloned, never a view of a
      // shared buffer and never a filesystem path.
      ...(page.kind === "blank" ? { kind: "blank" as const } : {
        kind: "image" as const,
        bytes: copyToArrayBuffer(page.bytes),
        mimeType: page.mimeType,
        sha256: page.sha256,
      }),
      longEdgePx: page.longEdgePx,
      pixelWidth: page.pixelWidth,
      pixelHeight: page.pixelHeight,
      requestId: request.requestId,
      purpose: request.purpose,
      reason: request.reason,
    });

    if (!result.ok) return null;
    return result.value;
  }

  async #rasteriserFor(
    subjectId: string,
    sessionId: string,
    slot: PdfDocumentSlot,
    runId: string,
    current: () => boolean,
  ): Promise<PdfPageSource> {
    // Keyed by run + slot. Starting a new run must re-open the PDF, because a replaced file
    // shares the session/slot address but not its bytes (review round 2, finding 3).
    const slotKey = `${subjectId}/${sessionId}/${slot}`;
    if (pdfSlotReaders.isBlocked(slotKey)) throw new Error("PDF slot is closing");
    const key = `${slotKey}/${runId}`;
    const existing = this.#rasterisers.get(key);
    if (existing) {
      const source = await existing.source;
      if (pdfSlotReaders.isBlocked(slotKey) || this.#rasterisers.get(key) !== existing) throw new Error("PDF slot is closing");
      return source;
    }

    for (const [existingKey, reader] of this.#rasterisers) {
      if (existingKey.startsWith(`${slotKey}/`)) await reader.close();
    }
    if (!current()) throw new Error("analysis bridge is closed");

    // Register before opening, so Remove must join an in-flight open as well as
    // cached documents. A failed PDF.js teardown stays registered and refuses unlink.
    const close = pdfSlotReaders.register(slotKey, async () => {
      try {
        const reader = await source.catch((error: unknown) => {
          if (error instanceof UnreleasedRasteriserError) throw error;
          return null;
        });
        await reader?.dispose();
      } finally {
        this.#rasterisers.delete(key);
      }
    });
    if (!close) throw new Error("PDF slot is closing");
    const source = Promise.resolve().then(() => this.#openRasteriser({ subjectId, sessionId, slot, runId }));
    this.#rasterisers.set(key, { source, close });
    try {
      const reader = await source;
      if (pdfSlotReaders.isBlocked(slotKey) || this.#rasterisers.get(key)?.source !== source) throw new Error("PDF slot is closing");
      return reader;
    } catch (error) {
      await close();
      throw error;
    }
  }
}

/** The product's rasteriser: a separate PDF.js instance per run and slot. */
async function defaultOpenRasteriser(input: {
  readonly subjectId: string;
  readonly sessionId: string;
  readonly slot: PdfDocumentSlot;
  readonly runId: string;
}): Promise<PdfPageSource> {
  const rasteriser = new AnalysisRasteriser({
    // The same PDF.js knobs the viewer uses; the rasteriser is a separate instance, so
    // these are its limits, not a shared budget.
    maxImagePixels: RENDERER_ANALYSIS_CONFIG.pdfJsMaxImagePixels,
    canvasAreaBytes: RENDERER_ANALYSIS_CONFIG.pdfJsCanvasAreaBytes,
  });
  try {
    await rasteriser.open(pdfUrl(input.slot, { subjectId: input.subjectId, sessionId: input.sessionId }));
    return rasteriser;
  } catch (error) {
    try {
      await rasteriser.dispose();
    } catch {
      throw new UnreleasedRasteriserError("analysis PDF did not close after open failed");
    }
    throw error;
  }
}

/** A fresh `ArrayBuffer` holding exactly these bytes (never a shared-buffer view). */
function copyToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const out = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(out).set(bytes);
  return out;
}
