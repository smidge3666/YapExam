/** Tunables for the explicit Phase 2 PDF viewer. */
export const PDF_VIEWER_CONFIG = {
  defaultPreloadPages: 2, // adjacent pages in each direction.
  hardCanvasCap: 8, // bounded DOM/backing stores on budget laptops.
  totalCanvasPixels: 32_000_000, // ~128 MiB RGBA worst case.
  perCanvasPixels: 8_000_000, // clamp rather than refuse at max zoom.
  // PDF.js maxImageSize *discards* over-limit images, rather than resizing them.
  // A normal 321 dpi A4 scan is ~10 MP. Let its worker resizer handle it instead.
  pdfJsImagePixels: -1,
  pdfJsCanvasAreaBytes: 32_000_000, // allow PDF.js to downscale oversized image intermediates.
  dprCap: 2,
  renderConcurrency: 2, // measured conservative default for software/GPU paths.
  geometryBatchSize: 16, // local page metadata requests, not bitmap allocations.
  rangeChunkBytes: 1_048_576, // amortize the local protocol/worker round trips.
  zoomSteps: [0.75, 1, 1.25, 1.5, 2] as const,
  defaultZoom: 0.75,
  retryCap: 2,
  resizeDebounceMs: 120,
  idleCleanupMs: 30_000, // keep shared PDF resources warm during normal reading.
} as const;

export function isMobilePdfViewer(): boolean {
  return typeof document !== "undefined" && document.documentElement?.dataset.mobile === "true";
}

/** PDF bytes already fetch on the display thread in PDF.js. On mobile,
 * route CMaps/fonts/WASM through that same WebView instead of worker fetch.
 * Desktop keeps its existing worker transport and assets.
 */
export function pdfAssetOptions(baseURI: string, mobile = isMobilePdfViewer()) {
  return {
    cMapUrl: new URL("pdf-assets/cmaps/", baseURI).toString(),
    standardFontDataUrl: new URL("pdf-assets/standard_fonts/", baseURI).toString(),
    wasmUrl: new URL("pdf-assets/wasm/", baseURI).toString(),
    useWorkerFetch: !mobile,
  };
}

export function pdfViewerLimits(mobile = isMobilePdfViewer()) {
  return mobile ? {
    hardCanvasCap: 6, totalCanvasPixels: 12_000_000, perCanvasPixels: 4_000_000,
    pdfJsCanvasAreaBytes: 16_000_000, dprCap: 1.5, renderConcurrency: 1,
  } : PDF_VIEWER_CONFIG;
}

export const MOBILE_RENDER_CACHE_MEMORY_LIMIT = 16 * 1024 * 1024;
