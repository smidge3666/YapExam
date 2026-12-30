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
 */

import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
} from "pdfjs-dist";
import type { Box, SchemeRegion, SchemeRead } from "@shared/analysis.js";
import { pdfAssetOptions } from "./pdf-viewer-config.js";
import { RENDERER_ANALYSIS_CONFIG } from "./analysis-renderer-config.js";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.mjs?url";

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export type RasterEncoding = { readonly mimeType: "image/png" | "image/webp"; readonly quality?: number };
export interface RasterOptions {
  readonly encoding?: RasterEncoding;
  /** Only an initial, full-resolution analysis render is eligible. */
  readonly detectBlank?: boolean;
}

interface RasterDimensions {
  readonly pageKey: string;
  readonly pixelWidth: number;
  readonly pixelHeight: number;
  readonly longEdgePx: number;
}

export interface RasterisedPage extends RasterDimensions {
  readonly kind?: "image";
  readonly bytes: Uint8Array;
  readonly mimeType: string;
  readonly sha256: string;
}

export interface RasterisedBlank extends RasterDimensions {
  readonly kind: "blank";
}
export type RasterResult = RasterisedPage | RasterisedBlank;

export interface AnalysisRasteriserOptions {
  readonly maxImagePixels: number;
  readonly canvasAreaBytes: number;
}

const PNG = "image/png";

/** Require every pixel, including alpha, to be exactly white. No subsampling.
 * A single pixel of faint ink or an uncertain readback keeps the image path. */
export function isExactWhite(data: Uint8ClampedArray, width: number, height: number): boolean {
  if (!width || !height || data.length !== width * height * 4) return false;
  // White is 0xffffffff on either endianness; one comparison per entire pixel.
  if (data.byteOffset % 4 === 0) {
    const pixels = new Uint32Array(data.buffer, data.byteOffset, data.byteLength / 4);
    for (let i = 0; i < pixels.length; i++) if (pixels[i] !== 0xffffffff) return false;
  } else {
    for (let i = 0; i < data.length; i++) if (data[i] !== 255) return false;
  }
  return true;
}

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
      ...pdfAssetOptions(document.baseURI),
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
  renderPage(pageKey: string, pageNumber: number, longEdgePx: number): Promise<RasterisedPage>;
  renderPage(pageKey: string, pageNumber: number, longEdgePx: number, options: RasterOptions): Promise<RasterResult>;
  async renderPage(pageKey: string, pageNumber: number, longEdgePx: number, options?: RasterOptions): Promise<RasterResult> {
    const run = this.#queue.then(() => this.#renderOne(pageKey, pageNumber, longEdgePx, undefined, options));
    // Keep the chain alive even when a render rejects, so one failure does not wedge the
    // rasteriser for the rest of the run.
    this.#queue = run.then(() => undefined, () => undefined);
    return run;
  }

  /** Render only the selected normalized viewport area at the usual page resolution. */
  async renderRegion(region: SchemeRegion, longEdgePx: number): Promise<SchemeRead["pieces"][number]> {
    const run = this.#queue.then(() => this.#renderOne(`s:${region.pageNumber}`, region.pageNumber, longEdgePx, region.box));
    this.#queue = run.then(() => undefined, () => undefined);
    const result = await run;
    if (result.kind === "blank") throw new Error("unexpected blank region");
    const bytes = new ArrayBuffer(result.bytes.byteLength);
    new Uint8Array(bytes).set(result.bytes);
    return { ...region, bytes, pixelWidth: result.pixelWidth, pixelHeight: result.pixelHeight };
  }

  /** Small UI previews must not queue behind an idle-time canvas encoder for each page. */
  renderThumbnail(pageNumber: number): Promise<string> {
    const run = this.#queue.then(() => this.#withCanvas(pageNumber, 320, undefined, false, canvas => canvas.toDataURL(PNG)));
    this.#queue = run.then(() => undefined, () => undefined);
    return run;
  }

  async #renderOne(pageKey: string, pageNumber: number, longEdgePx: number, crop?: Box, options?: RasterOptions): Promise<RasterResult> {
    return this.#withCanvas<RasterResult>(pageNumber, longEdgePx, crop, !crop && !!options?.encoding, async (canvas, context) => {
      const { width: pixelWidth, height: pixelHeight } = canvas;
      if (!crop && options?.detectBlank) {
        let white = false;
        try {
          white = isExactWhite(context.getImageData(0, 0, pixelWidth, pixelHeight).data, pixelWidth, pixelHeight);
        } catch {
          // A failed readback cannot establish a blank. Preserve the normal image path.
        }
        if (white) {
          this.#renders += 1;
          return { kind: "blank", pageKey, pixelWidth, pixelHeight, longEdgePx };
        }
      }
      const encoding = options?.encoding ?? { mimeType: PNG };
      const blob = await new Promise<Blob>((resolve, reject) => {
        const idle = setTimeout(() => reject(new Error("Image encoder did not respond")),
          RENDERER_ANALYSIS_CONFIG.rasterIdleTimeoutMs);
        try {
          canvas.toBlob(value => {
            clearTimeout(idle);
            if (value) resolve(value); else reject(new Error("Image encoding failed"));
          }, encoding.mimeType, encoding.quality);
        } catch (error) { clearTimeout(idle); reject(error); }
      });
      const bytes = new Uint8Array(await blob.arrayBuffer());

      // Release everything this page allocated before the next one starts.
      this.#renders += 1;

      return {
        kind: "image",
        pageKey,
        bytes,
        mimeType: blob.type,
        // The canvas is an integer grid; the viewport is fractional. Report what was
        // actually rendered, and keep the type honest as integers.
        pixelWidth,
        pixelHeight,
        longEdgePx,
        sha256: await sha256Hex(bytes),
      };
    });
  }

  async #withCanvas<T>(pageNumber: number, longEdgePx: number, crop: Box | undefined, boundFullPage: boolean,
    consume: (canvas: HTMLCanvasElement, context: CanvasRenderingContext2D) => T | Promise<T>): Promise<T> {
    const pdf = this.#document;
    if (!pdf || this.#disposed) throw new Error("the analysis document is not open");

    const page = await pdf.getPage(pageNumber);
    try {
      const base = page.getViewport({ scale: 1 });
      const scale = longEdgePx / Math.max(base.width, base.height);
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement("canvas");
      canvas.setAttribute("data-yapexam-raster", "");
      // For a bound full-page analysis request the long side is exact, even when
      // PDF.js viewport arithmetic yields 1599.9999999999998 (or 1023.999...).
      const pixelWidth = boundFullPage && base.width >= base.height ? longEdgePx : Math.max(1, Math.floor(viewport.width * (crop?.[2] ?? 1)));
      const pixelHeight = boundFullPage && base.height >= base.width ? longEdgePx : Math.max(1, Math.floor(viewport.height * (crop?.[3] ?? 1)));
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
      try {
        const context = canvas.getContext("2d", { alpha: false });
        if (!context) throw new Error("could not create a 2d context for the analysis page");
        const task = page.render({ canvasContext: context, viewport, canvas,
          ...(crop ? { transform: [1, 0, 0, 1, -crop[0] * viewport.width, -crop[1] * viewport.height] } : {}) });
        // A stuck display frame/worker must release the FIFO. Cancel the real task
        // and join its promise before clearing the canvas, not Promise.race(render).
        let stalled = false;
        const cancel = () => { stalled = true; task.cancel(); };
        let idle = setTimeout(cancel, RENDERER_ANALYSIS_CONFIG.rasterIdleTimeoutMs);
        let yieldedAt = performance.now();
        let continuation: ReturnType<typeof setTimeout> | undefined;
        task.onContinue = (resume: () => void) => {
          clearTimeout(idle);
          idle = setTimeout(cancel, RENDERER_ANALYSIS_CONFIG.rasterIdleTimeoutMs);
          // Detached rendering does not wait for display frames. Yield long
          // operator lists back to input, cancellation and worker messages.
          if (performance.now() - yieldedAt < 8) resume();
          else continuation = setTimeout(() => { yieldedAt = performance.now(); resume(); }, 0);
        };
        try { await task.promise; }
        catch (error) {
          if (stalled) throw new Error("PDF page render stopped making progress");
          throw error;
        } finally { clearTimeout(idle); clearTimeout(continuation); }

        return await consume(canvas, context);
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
    } finally {
      page.cleanup();
    }
  }

  async #close(): Promise<void> {
    const loading = this.#loading;
    this.#loading = null;
    this.#document = null;
    if (loading) await loading.destroy();
  }

  async dispose(): Promise<void> {
    this.#disposed = true;
    await this.#queue.catch(() => undefined);
    await this.#close();
  }
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as unknown as ArrayBuffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
