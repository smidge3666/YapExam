export const ANALYSIS_CONFIG = Object.freeze({
  renderLongEdgePx: 1600,
  imageBytesCap: 3_000_000,
  imageBytesFallbackLongEdgePx: 1024,
  concurrency: 1,
  pagesPerCall: 1,
  timeoutMs: 60_000,
  slowEndpointWarnMs: 40_000,
  retryCap: 2,
  backoffBaseMs: 2_000,
  backoffMaxMs: 30_000,
  lowConfidenceThreshold: 0.8,
  bitmapRequestTimeoutMs: 120_000,
  restartsBeforePageError: 3,
});
export type AnalysisConfig = { [K in keyof typeof ANALYSIS_CONFIG]: number };
