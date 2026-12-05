export const RENDERER_ANALYSIS_CONFIG = Object.freeze({
  /** PDF.js canvas limits. Separate instance, so these are its own budget (contract §20). */
  pdfJsMaxImagePixels: 40_000_000,
  pdfJsCanvasAreaBytes: 256 * 1024 * 1024,
  /** Silence in a PDF render slice or canvas encoder, not a whole-page deadline. */
  rasterIdleTimeoutMs: 20_000,
} as const);
