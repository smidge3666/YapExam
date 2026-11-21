/**
 * The analysis rasteriser (owner §4; contract §6, §8).
 *
 * A **separate** PDF.js instance from the visible viewer, one page at a time. Three rules
 * are load-bearing and each is visible here:
 *
 * 1. **Never the viewer's canvases.** This module opens its own document, its own worker
 *    handle and its own canvas. A released viewer canvas must never be a dependency of an
 *    analysis page, or scrolling would change what the model sees.
 * 2. **One page at a time.** `pending` holds at most one render job; a second request
 *    waits for the first to finish rather than being rendered in parallel. Memory was
 *    measured one page at a time (contract §20), so overlapping renders would break the
 *    measurement's premise.
 * 3. **Nothing is retained.** After encoding, the page proxy is cleaned up, the canvas
 *    backing store is zeroed and the element is dropped, so a 29-page paper is not a
 *    29-canvas leak.
 *
 * The text-run count comes from the same pass: it is the routing evidence (`showText`
 * operators per page), and it is measured, not inferred from characters.
 */

import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
} from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.mjs?url";

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface RasterisedPage {
  readonly pageKey: string;
  readonly bytes: Uint8Array;
  readonly mimeType: string;
  readonly pixelWidth: number;
  readonly pixelHeight: number;
  readonly longEdgePx: number;
  readonly textRuns: number;
  readonly sha256: string;
}

export interface AnalysisRasteriserOptions {
  /** Long edge in CSS pixels (contract §6: 1600, fallback 1024). */
  readonly longEdgePx: number;
  readonly maxImagePixels: number;
  readonly canvasAreaBytes: number;
}

const PNG = "image/png";

export class AnalysisRasteriser {
  #loading: PDFDocumentLoadingTask | null = null;
  #document: PDFDocumentProxy | null = null;
  #queue: Promise<unknown> = Promise.resolve();
  #disposed = false;
  /** Renders completed, for the leak check. */
  #renders = 0;
  get renders(): number {
    return this.#renders;
  }

  constructor(private readonly options: AnalysisRasteriserOptions) {}

  /** Open the analysis document. Same URL shape as the viewer, separate instance. */
  async open(url: string): Promise<number> {
    await this.#close();
    const task = getDocument({
      url,
      cMapUrl: new URL("pdf-assets/cmaps/", document.baseURI).toString(),
      standardFontDataUrl: new URL("pdf-assets/standard_fonts/", document.baseURI).toString(),
      wasmUrl: new URL("pdf-assets/wasm/", document.baseURI).toString(),
      useWorkerFetch: true,
      enableXfa: false,
      disableAutoFetch: true,
      disableStream: false,
      rangeChunkSize: 65536,
      maxImageSize: this.options.maxImagePixels,
      canvasMaxAreaInBytes: this.options.canvasAreaBytes,
      verbosity: 0,
    });
    this.#loading = task;
    this.#document = await task.promise;
    return this.#document.numPages;
  }

  /**
   * Render one page.
   *
   * Serialised through a promise chain: callers may issue requests whenever they like,
   * but only one render is ever in flight, which is what the memory measurement assumes.
   */
  async renderPage(pageKey: string, pageNumber: number, longEdgePx = this.options.longEdgePx): Promise<RasterisedPage> {
    const run = this.#queue.then(() => this.#renderOne(pageKey, pageNumber, longEdgePx));
    // Keep the chain alive even when a render rejects, so one failure does not wedge the
    // rasteriser for the rest of the run.
    this.#queue = run.catch(() => undefined);
    return run;
  }

  async #renderOne(pageKey: string, pageNumber: number, longEdgePx: number): Promise<RasterisedPage> {
    const pdf = this.#document;
    if (!pdf || this.#disposed) throw new Error("the analysis document is not open");

    const page = await pdf.getPage(pageNumber);
    try {
      const base = page.getViewport({ scale: 1 });
      const scale = longEdgePx / Math.max(base.width, base.height);
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement("canvas");
      const pixelWidth = Math.max(1, Math.floor(viewport.width));
      const pixelHeight = Math.max(1, Math.floor(viewport.height));
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) throw new Error("could not create a 2d context for the analysis page");

      await page.render({ canvasContext: context, viewport, canvas }).promise;

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((value) => (value ? resolve(value) : reject(new Error("PNG encoding failed"))), PNG);
      });
      const bytes = new Uint8Array(await blob.arrayBuffer());

      // Measured routing evidence: the page's own text-operator count.
      const textRuns = await countTextRuns(page);

      // Release everything this page allocated before the next one starts.
      canvas.width = 0;
      canvas.height = 0;
      this.#renders += 1;

      return {
        pageKey,
        bytes,
        mimeType: PNG,
        // The canvas is an integer grid; the viewport is fractional. Report what was
        // actually rendered, and keep the type honest as integers.
        pixelWidth,
        pixelHeight,
        longEdgePx,
        textRuns,
        sha256: await sha256Hex(bytes),
      };
    } finally {
      page.cleanup();
    }
  }

  async #close(): Promise<void> {
    const loading = this.#loading;
    this.#loading = null;
    this.#document = null;
    if (loading) await loading.destroy().catch(() => undefined);
  }

  async dispose(): Promise<void> {
    this.#disposed = true;
    await this.#queue.catch(() => undefined);
    await this.#close();
  }
}

/**
 * Count `showText`-class operators on a page.
 *
 * The contract's `digitalTextRunMin` test is defined on these runs, measured 0–2 on
 * scanned pages and 72–290 on digital ones. A character count is *not* a substitute: it
 * misclassifies four pages whose only text is a watermark (contract §6).
 */
async function countTextRuns(page: { getOperatorList: () => Promise<{ fnArray: number[] }> }): Promise<number> {
  try {
    const list = await page.getOperatorList();
    // OPS.showText = 44, OPS.showSpacedText = 45 in PDF.js 6.x. Counting the pair is
    // deliberate: a spaced-text run is still a text run on the page.
    return list.fnArray.filter((fn) => fn === 44 || fn === 45).length;
  } catch {
    return 0;
  }
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as unknown as ArrayBuffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
