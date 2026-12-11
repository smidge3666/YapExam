/**
 * The error taxonomy for the page path (contract §16, decisions §3/§19).
 *
 * One function maps what actually went wrong — a pi-ai stop reason, a thrown
 * transport error, or a validation issue — onto the small set of codes the app
 * stores, logs and (in Gate 4) shows. Codes are then used for retry decisions, so
 * a "retry" is never an accident of control flow.
 *
 * Two things this module deliberately does **not** do:
 *
 * - It never copies provider text into a stored message. `server_error` says the
 *   provider failed; the provider's own body may echo a credential or a prompt, so
 *   it is logged nowhere (contract §16, decisions §20.8).
 * - It never decides to retry a printed-but-unreadable mark beyond the cap
 *   (decisions §3). Retryability is a property of the code, not of the message.
 */

import type { AnalysisErrorCode } from "@shared/analysis.js";
import type { ValidationFailureCode } from "./page-validation.js";
import { PlanTransportFault, type PlanTransportKind } from "../chatgpt-plan-transport.js";

/** A settled attempt outcome: either a code plus retry permission, or success. */
export interface ClassifiedFailure {
  readonly code: AnalysisErrorCode;
  /** Fixed, safe summary stored on the page. Never provider text. */
  readonly message: string;
  /**
   * True when another attempt could plausibly succeed. `false` means the page
   * settles immediately (terminal), as for `image_too_large` and `unauthorized`.
   */
  readonly retryable: boolean;
  /** The HTTP status when one was seen; used for logging only. */
  readonly status: number | null;
}

const FIXED_MESSAGES: Readonly<Record<AnalysisErrorCode, string>> = {
  unauthorized: "The provider rejected the credential.",
  plan_allowance: "The ChatGPT plan allowance is exhausted. Check ChatGPT Settings → Usage.",
  plan_entitlement: "ChatGPT plan use is unavailable for this account or workspace.",
  plan_unsupported: "The ChatGPT plan or model does not support these options. Leave temperature and max output tokens unset.",
  plan_interrupted: "The ChatGPT connection was interrupted. Check the connection before continuing.",
  rate_limited: "The provider asked us to slow down.",
  server_error: "The provider returned a server error.",
  timeout: "The model call exceeded the configured time limit.",
  network: "The request could not reach the provider.",
  malformed_output: "The model reply did not match the required page shape.",
  empty_model_result: "The model returned an empty result instead of a page.",
  null_mark_value: "A printed mark label could not be read as a number.",
  image_too_large: "The page image was still too large after one re-render.",
  page_failed: "The page failed after the configured number of attempts.",
  missing_provider: "No provider is configured.",
  missing_model: "No vision model is assigned.",
  missing_pdf: "A PDF for this session is missing.",
  invalid_schema: "The active schema could not be read.",
  missing_role_prompt: "The vision role prompt could not be found.",
  harness_fault: "The analysis engine reported a fault.",
};

/** Codes that never benefit from another attempt on the same page. */
const TERMINAL: ReadonlySet<AnalysisErrorCode> = new Set<AnalysisErrorCode>([
  "unauthorized",
  "plan_allowance",
  "plan_entitlement",
  "plan_unsupported",
  "plan_interrupted",
  "image_too_large",
  "missing_provider",
  "missing_model",
  "missing_pdf",
  "invalid_schema",
  "missing_role_prompt",
  // A page with 400+ items will have 400+ items on the retry too, and a damaged page does
  // not repair itself. Neither is worth a second payment.
]);

export function fixedMessage(code: AnalysisErrorCode): string {
  return FIXED_MESSAGES[code];
}

export function isRetryableCode(code: AnalysisErrorCode): boolean {
  return !TERMINAL.has(code);
}

export function classify(code: AnalysisErrorCode, status: number | null = null): ClassifiedFailure {
  return {
    code,
    message: FIXED_MESSAGES[code],
    retryable: isRetryableCode(code),
    status,
  };
}

/** Parsed HTTP-200 failures use the same retry policy as transport failures. */
export function classifyValidationFailure(issue: ValidationFailureCode): ClassifiedFailure {
  return classify(issue, 200);
}

/**
 * Map an HTTP status seen on a model response.
 *
 * 401/403 is a credential problem and retrying would just repeat it; 429 and 5xx are
 * worth backing off for, within the cap (contract §6).
 */
export function classifyStatus(status: number): ClassifiedFailure {
  if (status === 401 || status === 403) return classify("unauthorized", status);
  if (status === 429) return classify("rate_limited", status);
  if (status >= 500) return classify("server_error", status);
  if (status >= 400) return classify("server_error", status);
  return classify("malformed_output", status);
}

/**
 * Map a thrown error or a pi-ai `stopReason: "error"` result onto the taxonomy.
 *
 * pi-ai returns `stopReason: "error"` with an `errorMessage` rather than throwing for
 * provider faults (measured: 401 → `"401: {...}"`, empty stream →
 * `"Stream ended without finish_reason"`, abort → `"Request aborted"`). The text is
 * inspected to choose the **code** and then dropped: it can contain a response body.
 */
export function classifyModelFailure(input: {
  readonly errorMessage: string | null;
  readonly thrown: unknown;
  readonly aborted: boolean;
  /** The caller's own deadline ended the call (distinct from a stopped run). */
  readonly timedOut?: boolean;
  readonly status: number | null;
  readonly planFailure?: PlanTransportKind;
  readonly nativeRouteBlocked?: boolean;
  readonly nativeTransportFailure?: boolean;
}): ClassifiedFailure {
  // The configured deadline is the product's timeout, so it is reported as one. A plain
  // task cancellation is the user stopping the run; it is also retryable in principle but
  // is never reached because the runner stops admitting pages.
  if (input.nativeTransportFailure) {
    const failure = input.timedOut ? classify("timeout", input.status) : input.status === 404 ? classify("missing_model", input.status) :
      input.status !== null && input.status >= 400 ? classifyStatus(input.status) : input.nativeRouteBlocked ? classify("missing_model") : classify("page_failed", input.status);
    return { ...failure, retryable: false };
  }
  if (input.timedOut) return classify("timeout", input.status);
  if (input.nativeRouteBlocked) return { ...classify("missing_model"), message: "This native provider route is unavailable." };
  const planFailure = input.planFailure ?? (input.thrown instanceof PlanTransportFault ? input.thrown.kind : undefined);
  if (planFailure !== undefined) {
    const codes: Record<PlanTransportKind, AnalysisErrorCode> = {
      permission: "unauthorized", entitlement: "plan_entitlement", allowance: "plan_allowance",
      unsupported: "plan_unsupported", model: "missing_model", route: "missing_model",
      interrupted: "plan_interrupted", timeout: "timeout", network: "network",
      server: "server_error", rate_limited: "rate_limited", bad_response: "malformed_output",
    };
    const status = input.status ?? (input.thrown instanceof PlanTransportFault ? input.thrown.status ?? null : null);
    const failure = classify(codes[planFailure], status);
    // Preserve the retry policy and persisted code while distinguishing a
    // transport failure from a completed response rejected by page validation.
    if (planFailure === "bad_response") return { ...failure,
      message: "ChatGPT did not deliver a complete valid response. Retry the failed page; if it persists, check the connection and logs." };
    return failure;
  }
  if (input.aborted) return classify("timeout", input.status);

  const statusFromText = input.status ?? statusFromMessage(input.errorMessage);
  if (statusFromText !== null) {
    // Only status-derived classes are trusted; the body is not read.
    const byStatus = classifyStatus(statusFromText);
    if (byStatus.code !== "malformed_output") return byStatus;
  }

  const text = input.errorMessage ?? (input.thrown instanceof Error ? input.thrown.message : "");
  const lower = text.toLowerCase();

  if (/abort|timeout|timed out|etimedout/.test(lower)) return classify("timeout", input.status);
  if (/no finish_reason|without finish|stream ended/.test(lower)) {
    // pi-ai's phrase for a stream that closed before producing a message. It is a
    // delivery failure, not a malformed page (owner §19.3).
    return classify("empty_model_result", input.status);
  }
  if (/econnrefused|enotfound|eai_again|econnreset|socket hang up|network|fetch failed/.test(lower)) {
    return classify("network", input.status);
  }
  if (/401|403|unauthori[sz]ed|forbidden|invalid api key/.test(lower)) {
    return classify("unauthorized", input.status);
  }
  // A credential that cannot be resolved is a configuration fault, not a page fault: the
  // provider key was missing or undecryptable, so retrying the same page cannot help.
  if (/no credential|credential|api key missing|key unavailable/.test(lower)) {
    return classify("unauthorized", input.status);
  }
  if (/429|rate limit|too many requests/.test(lower)) return classify("rate_limited", input.status);
  if (/404|not found/.test(lower)) return classify("missing_model", input.status);
  if (/5\d\d|server error|bad gateway|service unavailable/.test(lower)) {
    return classify("server_error", input.status);
  }
  return classify("page_failed", input.status);
}

function statusFromMessage(message: string | null): number | null {
  if (!message) return null;
  const match = /^\s*(\d{3})\b/.exec(message);
  if (!match) return null;
  const status = Number(match[1]);
  return Number.isInteger(status) ? status : null;
}
