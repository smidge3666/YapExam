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

import { AnalysisRasteriser, type RasterisedPage } from "./analysis-rasteriser.js";
import { RENDERER_ANALYSIS_CONFIG } from "./analysis-renderer-config.js";
import { pdfUrl, type PdfDocumentSlot } from "@shared/pdf-viewer.js";

export interface AnalysisBridgeOptions {
  /** The window's harness API (the preload bridge). */
  readonly harness: Window["harness"];
  /** Long edge for a first render; defaults to the shared config (1600 px). */
  readonly longEdgePx?: number;
  /** Long edge for the single over-cap re-render (1024 px). */
  readonly fallbackLongEdgePx?: number;
}

export class AnalysisBridge {
  readonly #harness: Window["harness"];
  readonly #longEdgePx: number;
  readonly #fallbackLongEdgePx: number;
  readonly #rasterisers = new Map<string, AnalysisRasteriser>();
  #unsubscribe: (() => void) | null = null;
  #busy = false;

  constructor(options: AnalysisBridgeOptions) {
    this.#harness = options.harness;
    this.#longEdgePx = options.longEdgePx ?? RENDERER_ANALYSIS_CONFIG.renderLongEdgePx;
    this.#fallbackLongEdgePx = options.fallbackLongEdgePx ?? RENDERER_ANALYSIS_CONFIG.imageBytesFallbackLongEdgePx;
  }

  /** Start answering page requests. Returns a stop function. */
  start(): () => void {
    this.#unsubscribe?.();
    this.#unsubscribe = this.#harness.onAnalysisRequestPage((request) => {
      void this.#handle(request);
    });
    return () => this.stop();
  }

  stop(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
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
    // One page at a time, end to end: a second request waits, and main's broker would
    // refuse it anyway rather than run two renders at once.
    if (this.#busy) return;
    this.#busy = true;
    try {
      const rasteriser = await this.#rasteriserFor(request.subjectId, request.sessionId, request.slot);
      const longEdge = request.reason === "fallback_after_cap" ? this.#fallbackLongEdgePx : request.longEdgePx;

      let page: RasterisedPage;
      try {
        page = await rasteriser.renderPage(request.pageKey, request.pageNumber, longEdge);
      } catch {
        // A render failure is reported to main as a refusal-free non-answer: the broker's
        // request timer settles the page as a failure, which is visible and re-runnable.
        return;
      }

      const accepted = await this.#submit(request, page);
      if (accepted?.accepted) return;

      // Exactly one over-cap re-render (owner §15b.6), never a loop.
      if (accepted?.code === "too_large" && longEdge !== this.#fallbackLongEdgePx) {
        const smaller = await rasteriser.renderPage(request.pageKey, request.pageNumber, this.#fallbackLongEdgePx);
        await this.#submit(request, smaller);
      }
    } finally {
      this.#busy = false;
    }
  }

  async #submit(
    request: { subjectId: string; sessionId: string; runId: string; pageKey: string },
    page: RasterisedPage,
  ): Promise<{ accepted: boolean; code?: string } | null> {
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
  ): Promise<AnalysisRasteriser> {
    // Keyed by slot as well: a question page and a scheme page must never be rendered from
    // each other's document, which is exactly the mix-up a single key would allow.
    const key = `${subjectId}/${sessionId}/${slot}`;
    const existing = this.#rasterisers.get(key);
    if (existing) return existing;

    const rasteriser = new AnalysisRasteriser({
      longEdgePx: this.#longEdgePx,
      // The same PDF.js knobs the viewer uses; the rasteriser is a separate instance, so
      // these are its limits, not a shared budget.
      maxImagePixels: RENDERER_ANALYSIS_CONFIG.pdfJsMaxImagePixels,
      canvasAreaBytes: RENDERER_ANALYSIS_CONFIG.pdfJsCanvasAreaBytes,
    });
    await rasteriser.open(pdfUrl(slot, { subjectId, sessionId }));
    this.#rasterisers.set(key, rasteriser);
    return rasteriser;
  }
}

/** A fresh `ArrayBuffer` holding exactly these bytes (never a shared-buffer view). */
function copyToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const out = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(out).set(bytes);
  return out;
}
