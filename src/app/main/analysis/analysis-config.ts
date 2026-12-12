import {
  ANALYSIS_IMAGE_FORMAT_DEFAULT,
  PAGE_TIMEOUT_DEFAULT_SECONDS,
  VISION_CONCURRENCY_DEFAULT,
  validPageTimeoutSeconds,
  type AnalysisImageFormat,
} from "@shared/analysis-preferences.js";

export type AnalysisEncodingProfile = { readonly mimeType: "image/png" | "image/webp"; readonly quality?: number; readonly imageBytesCap: number };
export const ANALYSIS_ENCODING_PROFILES = Object.freeze({
  webp: Object.freeze({ mimeType: "image/webp", quality: 0.90, imageBytesCap: 1_000_000 }),
  png: Object.freeze({ mimeType: "image/png", imageBytesCap: 3_000_000 }),
} satisfies Record<AnalysisImageFormat, AnalysisEncodingProfile>);
export type AnalysisEncodingName = AnalysisImageFormat | "png-default" | "webp-trial";

export function normalizeAnalysisEncoding(value: AnalysisEncodingName | null | undefined): AnalysisImageFormat {
  if (value === "png" || value === "png-default") return "png";
  if (value === "webp" || value === "webp-trial") return "webp";
  return ANALYSIS_IMAGE_FORMAT_DEFAULT;
}

export function resolveAnalysisEncodingProfile(value: AnalysisEncodingName | null | undefined): AnalysisEncodingProfile {
  return ANALYSIS_ENCODING_PROFILES[normalizeAnalysisEncoding(value)];
}

/** Explicit isolated desktop launcher override; returns null so user settings govern normal launches. */
export function analysisEncodingOverrideFromArgs(args: readonly string[]): AnalysisImageFormat | null {
  const isolated = args.some(arg => arg.startsWith("--user-data-dir=") && arg.length > 16);
  if (!isolated) return null;
  if (args.includes("--analysis-encoding-profile=webp-trial") || args.includes("--analysis-encoding-profile=webp")) return "webp";
  if (args.includes("--analysis-encoding-profile=png-default") || args.includes("--analysis-encoding-profile=png")) return "png";
  return null;
}

/** Compatibility helper for callers expecting a resolved format from CLI args alone. */
export function analysisEncodingFromArgs(args: readonly string[]): AnalysisImageFormat {
  return analysisEncodingOverrideFromArgs(args) ?? ANALYSIS_IMAGE_FORMAT_DEFAULT;
}

export const ANALYSIS_CONFIG = Object.freeze({
  renderLongEdgePx: 1600,
  imageBytesCap: ANALYSIS_ENCODING_PROFILES.png.imageBytesCap,
  encodingProfiles: ANALYSIS_ENCODING_PROFILES,
  imageBytesFallbackLongEdgePx: 1024,
  activeSlots: 2,
  unsettledPagesPerSlot: 1,
  visionConcurrency: VISION_CONCURRENCY_DEFAULT,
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
export const STRUCTURE_CONFIG = Object.freeze({ inputBytes: 512 * 1024, outputTokens: 32_768, timeoutMs: 180_000 });

export function pageAnalysisConfig(seconds: unknown): AnalysisConfig {
  const timeoutMs = validPageTimeoutSeconds(seconds) ? seconds * 1000 : ANALYSIS_CONFIG.timeoutMs;
  return { ...ANALYSIS_CONFIG, timeoutMs, slowEndpointWarnMs: Math.min(ANALYSIS_CONFIG.slowEndpointWarnMs, Math.floor(timeoutMs * 2 / 3)) };
}
