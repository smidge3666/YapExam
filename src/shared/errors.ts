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
  VOICE_AUTH: "E_VOICE_AUTH",
  VOICE_PROFILE: "E_VOICE_PROFILE",
  VOICE_QUOTA: "E_VOICE_QUOTA",
  VOICE_SERVER: "E_VOICE_SERVER",
  VOICE_NETWORK: "E_VOICE_NETWORK",
  VOICE_TIMEOUT: "E_VOICE_TIMEOUT",
  VOICE_PROTOCOL: "E_VOICE_PROTOCOL",
  VOICE_PCM: "E_VOICE_PCM",
  VOICE_BACKPRESSURE: "E_VOICE_BACKPRESSURE",
  VOICE_NO_SPEECH: "E_VOICE_NO_SPEECH",
  VOICE_PERMISSION: "E_VOICE_PERMISSION",
  VOICE_DEVICE: "E_VOICE_DEVICE",
  VOICE_INTERRUPTED: "E_VOICE_INTERRUPTED",
  ANSWER_BUSY: "E_ANSWER_BUSY",
  ANSWER_STALE: "E_ANSWER_STALE",
  ANSWER_SCHEMA: "E_ANSWER_SCHEMA",
  ANSWER_REVIEW: "E_ANSWER_REVIEW",
  ANSWER_CONFLICT: "E_ANSWER_CONFLICT",
  ANSWER_ROUTE: "E_ANSWER_ROUTE",
  ANSWER_PROMPT: "E_ANSWER_PROMPT",
  ANSWER_FORMAT: "E_ANSWER_FORMAT",
  ANSWER_WRITE: "E_ANSWER_WRITE",
  GRADE_BUSY: "E_GRADE_BUSY",
  GRADE_STALE: "E_GRADE_STALE",
  GRADE_SCHEMA: "E_GRADE_SCHEMA",
  GRADE_RUBRIC: "E_GRADE_RUBRIC",
  GRADE_REVIEW: "E_GRADE_REVIEW",
  GRADE_MAXIMUM: "E_GRADE_MAXIMUM",
  GRADE_SCOPE: "E_GRADE_SCOPE",
  GRADE_GROUP: "E_GRADE_GROUP",
  GRADE_COVERAGE: "E_GRADE_COVERAGE",
  GRADE_IDENTITY: "E_GRADE_IDENTITY",
  GRADE_FAMILY: "E_GRADE_FAMILY",
  GRADE_UNCONFIRMED: "E_GRADE_UNCONFIRMED",
  GRADE_CHOICE: "E_GRADE_CHOICE",
  GRADE_IMAGE: "E_GRADE_IMAGE",
  GRADE_ROUTE: "E_GRADE_ROUTE",
  GRADE_PROMPT: "E_GRADE_PROMPT",
  GRADE_RESPONSE: "E_GRADE_RESPONSE",
  GRADE_TIMEOUT: "E_GRADE_TIMEOUT",
  GRADE_INTERRUPTED: "E_GRADE_INTERRUPTED",
} as const;

export type AppErrorCode = typeof E[keyof typeof E];
export type GradeCode = AppErrorCode & `E_GRADE_${string}`;

/** Map an HTTP status to a `ProviderErrorKind` (docs/architecture.md). */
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
