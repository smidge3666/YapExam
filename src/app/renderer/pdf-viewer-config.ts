/** Tunables for the explicit Phase 2 PDF viewer. */
export const PDF_VIEWER_CONFIG = {
  prefetchMarginPx: 700, // middle of the spec's 600–800px range.
  hysteresisPx: 180, // prevents observer-boundary thrash.
  hardCanvasCap: 8, // bounded DOM/backing stores on budget laptops.
  totalCanvasPixels: 32_000_000, // ~128 MiB RGBA worst case.
  perCanvasPixels: 8_000_000, // clamp rather than refuse at max zoom.
  // PDF.js maxImageSize *discards* over-limit images, rather than resizing them.
  // A normal 321 dpi A4 scan is ~10 MP. Let its worker resizer handle it instead.
  pdfJsImagePixels: -1,
  pdfJsCanvasAreaBytes: 32_000_000, // allow PDF.js to downscale oversized image intermediates.
  dprCap: 2,
  renderConcurrency: 2, // measured conservative default for software/GPU paths.
  zoomSteps: [0.75, 1, 1.25, 1.5, 2] as const,
  defaultZoom: 1,
  retryCap: 2,
  resizeDebounceMs: 120,
  idleCleanupMs: 1_500, // release PDF.js document caches after scroll quiescence.
} as const;
