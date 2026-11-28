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

import { AnalysisRasteriser, type PageInspection, type RasterisedPage } from "./analysis-rasteriser.js";
import { RENDERER_ANALYSIS_CONFIG } from "./analysis-renderer-config.js";
import { pdfUrl, type PdfDocumentSlot } from "@shared/pdf-viewer.js";

export interface AnalysisBridgeOptions {
  /** The window's harness API (the preload bridge). */
  readonly harness: Window["harness"];
  /** Long edge for a first render; defaults to the shared config (1600 px). */
  readonly longEdgePx?: number;
  /** Long edge for the single over-cap re-render (1024 px). */
  readonly fallbackLongEdgePx?: number;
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
  renderPage(pageKey: string, pageNumber: number, longEdgePx: number): Promise<RasterisedPage>;
  /** Measure without rendering (contract §4.1): the routing evidence, no pixels. */
  inspectPage(pageKey: string, pageNumber: number): Promise<PageInspection>;
  dispose(): Promise<void> | void;
}

export class AnalysisBridge {
  readonly #harness: Window["harness"];
  readonly #longEdgePx: number;
  readonly #fallbackLongEdgePx: number;
  readonly #rasterisers = new Map<string, PdfPageSource>();
  readonly #openRasteriser: NonNullable<AnalysisBridgeOptions["openRasteriser"]>;
  #unsubscribe: (() => void) | null = null;
  #unsubscribeInspection: (() => void) | null = null;
  /**
   * The tail of the render queue.
   *
   * Requests are **queued**, not dropped. The first version returned early when a request
   * arrived while one was rendering, which silently refused every page after the first and
   * settled them as `page_failed` — the "hidden failure" the gate forbids. Queueing keeps
   * "one page at a time" (which is what memory and the broker both assume) without losing
   * work.
   */
  #queue: Promise<void> = Promise.resolve();
  /** Renders attempted and failures reported, for the diagnostics in the report. */
  #stats = { rendered: 0, submitted: 0, failed: 0, inspected: 0 };

  constructor(options: AnalysisBridgeOptions) {
    this.#harness = options.harness;
    this.#longEdgePx = options.longEdgePx ?? RENDERER_ANALYSIS_CONFIG.renderLongEdgePx;
    this.#fallbackLongEdgePx = options.fallbackLongEdgePx ?? RENDERER_ANALYSIS_CONFIG.imageBytesFallbackLongEdgePx;
    this.#openRasteriser = options.openRasteriser ?? defaultOpenRasteriser;
  }

  /** Start answering page requests. Returns a stop function. */
  start(): () => void {
    this.#unsubscribe?.();
    this.#unsubscribe = this.#harness.onAnalysisRequestPage((request) => {
      this.#queue = this.#queue.then(() => this.#handle(request)).catch(() => undefined);
    });
    // Measurements ride the SAME queue as renders, so "one page at a time" also means one
    // page's PDF.js work at a time and the memory premise holds.
    this.#unsubscribeInspection = this.#harness.onAnalysisRequestInspection((request) => {
      this.#queue = this.#queue.then(() => this.#handleInspection(request)).catch(() => undefined);
    });
    return () => this.stop();
  }

  /**
   * Answer a measurement request: read the page's operator count and size, send nothing else.
   *
   * A digital page therefore never produces a canvas, an encode or a byte of image data —
   * the review found that routing used to require a successful render first (finding 2).
   */
  async #handleInspection(request: {
    subjectId: string;
    sessionId: string;
    runId: string;
    slot: "question" | "scheme";
    pageNumber: number;
    /** An ESTIMATE measurement: release its document once answered (contract §9.6). */
    ephemeral?: boolean;
  }): Promise<void> {
    const pageKey = `${request.slot === "question" ? "q" : "s"}:${String(request.pageNumber).padStart(2, "0")}`;
    // Opening the document belongs INSIDE the guarded region (review round 3). It used to be
    // awaited before anything was reported, and the queue swallows a rejected handler, so a
    // PDF that would not open produced an attempted open and **zero** failure reports: main
    // then waited out its 120 s inspection timer on a failure the renderer already knew about.
    // A failure to open is a failure to measure, so it now settles the SAME waiter, under the
    // same run/page identity, and no bitmap or model call is involved either way.
    let rasteriser: PdfPageSource;
    try {
      rasteriser = await this.#rasteriserFor(request.subjectId, request.sessionId, request.slot, request.runId);
    } catch {
      // A failure to OPEN is a failure to measure, so it settles this waiter now instead of
      // letting main sit on its 120 s timer. Bound to the same run/page identity.
      this.#stats.failed += 1;
      await this.#reportFailure(
        { ...request, pageKey, reason: "inspect" },
        "the page document could not be opened",
      );
      return;
    }
    let inspection: PageInspection;
    try {
      inspection = await rasteriser.inspectPage(pageKey, request.pageNumber);
      this.#stats.inspected += 1;
    } catch {
      // A page that cannot be measured is reported so main settles it now, rather than
      // waiting out its timer. Round 3: it is reported as a MEASUREMENT failure under the
      // real run, so it settles the inspection that asked for it instead of going through
      // the bitmap-only page-failure handler with a fabricated `runId`.
      await this.#reportFailure({ ...request, pageKey, reason: "inspect" }, "page measurement failed");
      return;
    }

    await this.#harness["analysis:submitInspection"]({
      subjectId: request.subjectId,
      sessionId: request.sessionId,
      // The run this measurement serves: main binds the reply to it (round 3).
      runId: request.runId,
      pageKey,
      textRuns: inspection.textRuns,
      widthPt: inspection.widthPt,
      heightPt: inspection.heightPt,
      rotation: inspection.rotation,
    });

    // An ESTIMATE's document is released as soon as its answer is sent (Gate 4, contract §9.6):
    // there is no run to tie it to, the user may edit a page range many times, and a cached
    // estimate document per cycle is a PDF.js worker that outlives the session it measured
    // (measured: two survivors after 20 open/close cycles).
    if (request.ephemeral) await this.#releaseRasteriser(request.subjectId, request.sessionId, request.slot, request.runId);
  }

  /** Dispose one cached document and forget it, so its worker terminates. */
  async #releaseRasteriser(subjectId: string, sessionId: string, slot: PdfDocumentSlot, runId: string): Promise<void> {
    const key = `${subjectId}/${sessionId}/${slot}/${runId}`;
    const rasteriser = this.#rasterisers.get(key);
    if (!rasteriser) return;
    this.#rasterisers.delete(key);
    // `dispose` is awaited in the caller's flow: it drains the queue and destroys the loading task,
    // which is what actually terminates the worker.
    await rasteriser.dispose();
  }

  stop(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    this.#unsubscribeInspection?.();
    this.#unsubscribeInspection = null;
    for (const rasteriser of this.#rasterisers.values()) void rasteriser.dispose();
    this.#rasterisers.clear();
  }

  async #handle(request: {
    subjectId: string;
    sessionId: string;
    runId: string;
    pageKey: string;
    slot: "question" | "scheme";
    pageNumber: number;
    longEdgePx: number;
    reason: "initial" | "fallback_after_cap";
  }): Promise<void> {
    // Runs one page at a time because the caller chains every request on `#queue`.
    // Keyed by RUN as well as slot: a new run means a possibly replaced PDF, so the document is
    // re-opened rather than reusing bytes cached under an earlier revision. The review's point
    // (round 2, finding 3) was that a session/slot cache could analyse stale bytes.
    const longEdge = request.reason === "fallback_after_cap" ? this.#fallbackLongEdgePx : request.longEdgePx;

    let page: RasterisedPage;
    // Held outside the `try` because the fallback below renders through the SAME document.
    let rasteriser: PdfPageSource;
    try {
      // Opening the document is INSIDE the guarded region for the same reason as the
      // measurement above: a rejected open used to escape the handler, and the queue swallows
      // that rejection, so a PDF that would not open left main on the broker's 120 s timer with
      // no report at all (review round 3 found this on the inspection path; the render path had
      // the identical defect).
      rasteriser = await this.#rasteriserFor(request.subjectId, request.sessionId, request.slot, request.runId);
      page = await rasteriser.renderPage(request.pageKey, request.pageNumber, longEdge);
      this.#stats.rendered += 1;
    } catch (error) {
      // A render failure is REPORTED to main rather than swallowed. Main settles the page
      // as a visible failure, so a broken render is re-runnable instead of a silent stall.
      this.#stats.failed += 1;
      await this.#reportFailure(request, error instanceof Error ? error.message : "render failed");
      return;
    }

    const accepted = await this.#submit(request, page);
    if (accepted?.accepted) {
      this.#stats.submitted += 1;
      return;
    }

    if (accepted === null) {
      // The IPC call itself failed (not a refusal): report it rather than leave the page to
      // time out with no explanation.
      this.#stats.failed += 1;
      await this.#reportFailure(request, "the page image could not be submitted");
      return;
    }

    // Exactly one over-cap re-render (owner §15b.6), never a loop.
    //
    // Round 3, finding 1: main now keeps the SAME outstanding request and tells us the size it
    // expects (`retryLongEdgePx`). Rendering at a size main is not waiting for would be refused,
    // so the request's own instruction is followed rather than a local guess. Main settles the
    // page as `image_too_large` when the second submission is still over the cap.
    if (accepted.code === "too_large" && typeof accepted.retryLongEdgePx === "number") {
      const fallbackEdge = accepted.retryLongEdgePx;
      // The fallback is its OWN render phase, with its own identity (review round 5, finding 3).
      // Reporting a fallback failure as the initial phase meant main's bound check rejected the
      // only report that could settle that render, and the page waited out the broker timer.
      const fallbackRequest = { ...request, reason: "fallback_after_cap" };

      let smaller: RasterisedPage;
      try {
        // A fallback RENDER failure is that render's failure: it is reported (so main settles
        // the page now), not left to escape. Previously this throw was outside the handler and
        // became an unhandled rejection with the page still outstanding.
        smaller = await rasteriser.renderPage(request.pageKey, request.pageNumber, fallbackEdge);
        this.#stats.rendered += 1;
      } catch (error) {
        this.#stats.failed += 1;
        await this.#reportFailure(
          fallbackRequest,
          error instanceof Error ? error.message : "fallback render failed",
        );
        return;
      }

      const second = await this.#submit(fallbackRequest, smaller);
      // `retryLongEdgePx` is what main expects next, so the submitted long edge must match it.
      if (second?.accepted) {
        this.#stats.submitted += 1;
        return;
      }
      this.#stats.failed += 1;
      // Reported as the FALLBACK's failure, which is the render main is now waiting on.
      await this.#reportFailure(fallbackRequest, `page image refused: ${second?.code ?? "unknown"}`);
      return;
    }

    // The final refusal (usually `image_too_large`) is reported so main can settle it now
    // instead of waiting out the broker's request timer.
    this.#stats.failed += 1;
    await this.#reportFailure(request, `page image refused: ${accepted.code}`);
  }

  /** Diagnostics for the gate report: what the bridge actually did. */
  get stats(): {
    readonly rendered: number;
    readonly submitted: number;
    readonly failed: number;
    readonly inspected: number;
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
    request: {
      pageKey: string;
      subjectId: string;
      sessionId: string;
      runId: string;
      reason: string;
    },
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
      message: `${request.pageKey} run=${request.runId} phase=${request.reason}: ${message}`,
    });
  }

  async #submit(
    request: { subjectId: string; sessionId: string; runId: string; pageKey: string; reason: string },
    page: RasterisedPage,
  ): Promise<{ accepted: boolean; code?: string; retryLongEdgePx?: number } | null> {
    const result = await this.#harness["analysis:submitBitmap"]({
      subjectId: request.subjectId,
      sessionId: request.sessionId,
      runId: request.runId,
      pageKey: request.pageKey,
      // Exactly the page's bytes, as an ArrayBuffer: structured-cloned, never a view of a
      // shared buffer and never a filesystem path.
      bytes: copyToArrayBuffer(page.bytes),
      longEdgePx: page.longEdgePx,
      pixelWidth: page.pixelWidth,
      pixelHeight: page.pixelHeight,
      textRuns: page.textRuns,
      sha256: page.sha256,
    });

    if (!result.ok) return null;
    return result.value;
  }

  async #rasteriserFor(
    subjectId: string,
    sessionId: string,
    slot: PdfDocumentSlot,
    runId: string,
  ): Promise<PdfPageSource> {
    // Keyed by run + slot. Starting a new run must re-open the PDF, because a replaced file
    // shares the session/slot address but not its bytes (review round 2, finding 3).
    const key = `${subjectId}/${sessionId}/${slot}/${runId}`;
    const existing = this.#rasterisers.get(key);
    if (existing) return existing;

    // Drop any older document for the same session/slot, so a replaced PDF's cached bytes
    // cannot linger in memory for the lifetime of the window.
    for (const [existingKey, rasteriser] of this.#rasterisers) {
      if (existingKey.startsWith(`${subjectId}/${sessionId}/${slot}/`) && existingKey !== key) {
        void rasteriser.dispose();
        this.#rasterisers.delete(existingKey);
      }
    }

    const rasteriser = await this.#openRasteriser({ subjectId, sessionId, slot, runId });
    this.#rasterisers.set(key, rasteriser);
    return rasteriser;
  }
}

/** The product's rasteriser: a separate PDF.js instance per run and slot. */
async function defaultOpenRasteriser(input: {
  readonly subjectId: string;
  readonly sessionId: string;
  readonly slot: PdfDocumentSlot;
  readonly runId: string;
  readonly longEdgePx?: number;
}): Promise<PdfPageSource> {
  const rasteriser = new AnalysisRasteriser({
    longEdgePx: input.longEdgePx ?? RENDERER_ANALYSIS_CONFIG.renderLongEdgePx,
    // The same PDF.js knobs the viewer uses; the rasteriser is a separate instance, so
    // these are its limits, not a shared budget.
    maxImagePixels: RENDERER_ANALYSIS_CONFIG.pdfJsMaxImagePixels,
    canvasAreaBytes: RENDERER_ANALYSIS_CONFIG.pdfJsCanvasAreaBytes,
  });
  await rasteriser.open(pdfUrl(input.slot, { subjectId: input.subjectId, sessionId: input.sessionId }));
  return rasteriser;
}

/** A fresh `ArrayBuffer` holding exactly these bytes (never a shared-buffer view). */
function copyToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const out = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(out).set(bytes);
  return out;
}
