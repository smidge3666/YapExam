/**
 * Renderer-side rasterisation settings (contract §6, owner §15b.6).
 *
 * Only the two values the renderer itself needs are mirrored here. Everything else about
 * analysis lives in main's `analysis-config.ts`; duplicating the whole config into the
 * renderer bundle would put retry and timeout policy in a sandbox where it has no effect.
 *
 * Both values are the **same numbers** as main's, because main validates what it receives:
 * a renderer that picked a different edge would still be accepted, but the recorded
 * `renderSettings.longEdgePx` would then disagree with the pipeline's assumption.
 */

export const RENDERER_ANALYSIS_CONFIG = Object.freeze({
  /** 1600 — contract §6: fastest measured edge that tied 2048 on every criterion. */
  renderLongEdgePx: 1600,
  /** 1024 — owner §15b.6: the single over-cap re-render, then a visible error. */
  imageBytesFallbackLongEdgePx: 1024,
  /** PDF.js canvas limits. Separate instance, so these are its own budget (contract §20). */
  pdfJsMaxImagePixels: 40_000_000,
  pdfJsCanvasAreaBytes: 256 * 1024 * 1024,
} as const);
