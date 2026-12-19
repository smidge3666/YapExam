export const PAGE_TIMEOUT_DEFAULT_SECONDS = 60;
export const PAGE_TIMEOUT_MIN_SECONDS = 5;
export const PAGE_TIMEOUT_MAX_SECONDS = 600;

export const VISION_CONCURRENCY_DEFAULT = 4;
export const VISION_CONCURRENCY_MIN = 1;
export const VISION_CONCURRENCY_MAX = 8;

export const VISION_PAGES_PER_CALL_VALUES = [1, 2] as const;
export type VisionPagesPerCall = (typeof VISION_PAGES_PER_CALL_VALUES)[number];
export const VISION_PAGES_PER_CALL_DEFAULT: VisionPagesPerCall = 1;
export function validVisionPagesPerCall(value: unknown): value is VisionPagesPerCall {
  return value === 1 || value === 2;
}

export const ANALYSIS_IMAGE_FORMATS = ["webp", "png"] as const;
export type AnalysisImageFormat = (typeof ANALYSIS_IMAGE_FORMATS)[number];
export const ANALYSIS_IMAGE_FORMAT_DEFAULT: AnalysisImageFormat = "webp";

export interface AnalysisPreferences {
  readonly pageTimeoutSeconds: number;
  readonly visionPagesPerCall: VisionPagesPerCall;
  readonly visionConcurrency: number;
  readonly analysisImageFormat: AnalysisImageFormat;
}

export function validPageTimeoutSeconds(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) &&
    value >= PAGE_TIMEOUT_MIN_SECONDS && value <= PAGE_TIMEOUT_MAX_SECONDS;
}

export function validVisionConcurrency(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) &&
    value >= VISION_CONCURRENCY_MIN && value <= VISION_CONCURRENCY_MAX;
}

export function validAnalysisImageFormat(value: unknown): value is AnalysisImageFormat {
  return value === "webp" || value === "png";
}
