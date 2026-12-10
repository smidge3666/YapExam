import { PAGE_TIMEOUT_DEFAULT_SECONDS, validPageTimeoutSeconds } from "@shared/analysis-preferences.js";

export type AnalysisEncodingProfile = { readonly mimeType: "image/png" | "image/webp"; readonly quality?: number; readonly imageBytesCap: number };
export const ANALYSIS_ENCODING_PROFILES = Object.freeze({
  "png-default": Object.freeze({ mimeType: "image/png", imageBytesCap: 3_000_000 }),
  "webp-trial": Object.freeze({ mimeType: "image/webp", quality: 0.90, imageBytesCap: 1_000_000 }),
} satisfies Record<string, AnalysisEncodingProfile>);
export type AnalysisEncodingName = keyof typeof ANALYSIS_ENCODING_PROFILES;

/** Explicit isolated desktop launcher only; no renderer or settings override. */
export function analysisEncodingFromArgs(args: readonly string[]): AnalysisEncodingName {
  return args.includes("--analysis-encoding-profile=webp-trial") && args.some(arg => arg.startsWith("--user-data-dir=") && arg.length > 16)
    ? "webp-trial" : "png-default";
}

export const ANALYSIS_CONFIG = Object.freeze({
  renderLongEdgePx: 1600,
  imageBytesCap: ANALYSIS_ENCODING_PROFILES["png-default"].imageBytesCap,
  encodingProfiles: ANALYSIS_ENCODING_PROFILES,
  imageBytesFallbackLongEdgePx: 1024,
  activeSlots: 2,
  unsettledPagesPerSlot: 1,
  activeRasters: 1,
  pagesPerCall: 1,
  timeoutMs: PAGE_TIMEOUT_DEFAULT_SECONDS * 1000,
  slowEndpointWarnMs: 40_000,
  retryCap: 2,
  backoffBaseMs: 2_000,
  backoffMaxMs: 30_000,
  lowConfidenceThreshold: 0.8,
  bitmapRequestTimeoutMs: 120_000,
  restartsBeforePageError: 3,
});
export type AnalysisConfig = { [K in keyof typeof ANALYSIS_CONFIG]: typeof ANALYSIS_CONFIG[K] extends number ? number : typeof ANALYSIS_CONFIG[K] };

/** Dedicated text-structuring limits; model-specific caps may reduce these. */
export const STRUCTURE_CONFIG = Object.freeze({ inputBytes: 512 * 1024, outputTokens: 32_768, timeoutMs: 180_000, reasoningReserve: 8192 });

export function pageAnalysisConfig(seconds: unknown): AnalysisConfig {
  const timeoutMs = validPageTimeoutSeconds(seconds) ? seconds * 1000 : ANALYSIS_CONFIG.timeoutMs;
  return { ...ANALYSIS_CONFIG, timeoutMs, slowEndpointWarnMs: Math.min(ANALYSIS_CONFIG.slowEndpointWarnMs, Math.floor(timeoutMs * 2 / 3)) };
}
