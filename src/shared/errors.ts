/**
 * Error vocabulary shared by main and renderer.
 *
 * Every IPC call resolves with `Result<T>`; failures carry one of these codes.
 * Codes are stable strings — the renderer switches on them, so renaming one is
 * a contract change, not a refactor.
 */

import type { AppError, ProviderErrorKind } from "./types.js";

export function appError(
  code: string,
  message: string,
  options?: { detail?: string | null; retryable?: boolean },
): AppError {
  return {
    code,
    message,
    detail: options?.detail ?? null,
    retryable: options?.retryable ?? false,
  };
}

/** Codes the renderer may branch on. */
export const E = {
  READ_ONLY: "E_READ_ONLY",
  NOT_FOUND: "E_NOT_FOUND",
  INVALID: "E_INVALID",
  CONFLICT: "E_CONFLICT",
  NOT_A_PDF: "E_NOT_A_PDF",
  PDF_TOO_LARGE: "E_PDF_TOO_LARGE",
  SAME_FILE: "E_SAME_FILE",
  SLOT_MISSING: "E_SLOT_MISSING",
  SLOT_DUPLICATE: "E_SLOT_DUPLICATE",
  KEY_STORE_UNAVAILABLE: "E_KEY_STORE_UNAVAILABLE",
  PROVIDER_ERROR: "E_PROVIDER_ERROR",
  INTERNAL: "E_INTERNAL",
} as const;

/** Map an HTTP status to a `ProviderErrorKind` (docs/model-providers.md). */
export function providerErrorKindFromStatus(status: number): ProviderErrorKind {
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "server";
  if (status === 404) return "unsupported";
  return "bad_response";
}

/** Map a fetch/Abort error to a `ProviderErrorKind`. */
export function providerErrorKindFromCause(cause: unknown): ProviderErrorKind {
  if (cause instanceof Error && cause.name === "AbortError") return "timeout";
  return "network";
}
