export const PAGE_TIMEOUT_DEFAULT_SECONDS = 60;
export const PAGE_TIMEOUT_MIN_SECONDS = 5;
export const PAGE_TIMEOUT_MAX_SECONDS = 600;

export function validPageTimeoutSeconds(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) &&
    value >= PAGE_TIMEOUT_MIN_SECONDS && value <= PAGE_TIMEOUT_MAX_SECONDS;
}
