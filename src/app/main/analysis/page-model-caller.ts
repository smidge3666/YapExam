/**
 * The one model-call seam (contract §4, §16i; spec §22 rules 6 and 16).
 *
 * Every model call in Phase 3 goes through `PageModelCaller`. That is what makes the
 * following true by construction rather than by discipline:
 *
 * - **Credentials stay in main.** The key is resolved per call inside a closure and
 *   never returned, logged, put in a Document, or sent to the renderer.
 * - **One call shape.** The vision path (3b-i) and the native structure pass (3b-ii)
 *   differ only in the inputs they build, not in how the request is made.
 * - **Zero paid calls is testable.** `createFakeModelCaller` returns the same
 *   interface, so the whole pipeline can run against a loopback endpoint or a canned
 *   reply without any product code knowing the difference (owner §21.1).
 *
 * The pi-ai boundary: this module is the only place that imports `pi-ai`'s provider
 * factory for chat calls. It uses the **same** `createProvider({ baseUrl, auth })` +
 * `models.completeSimple(...)` path Gate 1 measured, because that path accepts a
 * user-supplied OpenAI-compatible base URL and a main-held key (spec §4A.15).
 */

import { createModels, createProvider } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import type { Model } from "@earendil-works/pi-ai";

/** What one page call is given. No cross-slot material exists in this type (contract §16h). */
export interface PageCallInput {
  /** The vision prompt bytes read for this invocation (contract §16e). */
  readonly promptText: string;
  /** The page image, PNG bytes plus its pixel size. */
  readonly image: {
    readonly bytes: Uint8Array;
    readonly mimeType: string;
    readonly pixelWidth: number;
    readonly pixelHeight: number;
  };
  /** Which slot this page belongs to — used for prompt framing only, never for lookup. */
  readonly slot: "question" | "scheme";
  readonly pageNumber: number;
  /**
   * Task cancellation, from Durable (`runtime.signal`). Distinct from the per-call
   * deadline below: this means "the run was stopped", the deadline means "the provider did
   * not answer in time". They are different events and are reported differently.
   */
  readonly signal: AbortSignal;
  /** The configured hard per-call limit (contract §6 `timeoutMs`). */
  readonly timeoutMs: number;
  /** The configured slow-call warning threshold (contract §6 `slowEndpointWarnMs`). */
  readonly slowWarnMs: number;
  /**
   * Called once if the call is still pending at `slowWarnMs`.
   *
   * A warning that only fires after a call *finishes* tells the user nothing while they are
   * waiting, which is when it matters, so this is driven by a live timer rather than by the
   * reply.
   */
  readonly onSlow?: (elapsedMs: number) => void;
}

/** What one call returns. The raw text is validated by `page-validation.ts`. */
export interface PageCallResult {
  /** Model output text. Never logged (contract §16). */
  readonly text: string;
  /** `stop` on a normal finish; otherwise pi-ai's `stopReason`. */
  readonly stopReason: string;
  readonly errorMessage: string | null;
  readonly usage: {
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly reasoningTokens: number;
    readonly cost: number | null;
  };
  readonly latencyMs: number;
  /** HTTP status when the transport reported one; for classification/logging only. */
  readonly status: number | null;
  /** `Retry-After` in milliseconds when the server sent one. Never invented. */
  readonly retryAfterMs: number | null;
  /**
   * True when the configured deadline ended this call, as distinct from the run being
   * stopped. The task uses this to classify the failure as `timeout` rather than a
   * user-initiated stop.
   */
  readonly timedOut: boolean;
}

/** The effective, resolved role model. Built by the caller, never hardcoded here. */
export interface PageModelTarget {
  readonly providerId: string;
  readonly baseUrl: string;
  readonly modelId: string;
  readonly inputModalities: readonly string[];
  readonly contextLength: number | null;
  /** pi-ai thinking level, already resolved from role settings (contract §14). */
  readonly thinking: string;
  readonly maxOutputTokens: number | null;
  readonly temperature: number | null;
}

/** A caller: one page in, one reply out. */
export interface PageModelCaller {
  call(target: PageModelTarget, input: PageCallInput): Promise<PageCallResult>;
  /**
   * A text-only call, used by the digital structure pass (contract §16j).
   *
   * Separate from `call` on purpose: the vision input TYPE requires an image, so a
   * digital page could only use it by fabricating one. There is no image on this path at
   * all — the page is never rendered — and the absence is expressed in the interface
   * rather than left as a convention.
   */
  callText(target: PageModelTarget, input: PageTextCallInput): Promise<PageCallResult>;
}

/** What a text-only call is given. No image field exists, so none can be sent. */
export interface PageTextCallInput {
  /** The role prompt plus the page's own item digest. */
  readonly promptText: string;
  readonly signal: AbortSignal;
  readonly timeoutMs: number;
  readonly slowWarnMs: number;
  readonly onSlow?: (elapsedMs: number) => void;
}

/** Resolves the provider key at call time. Never returns it past this boundary. */
export type ApiKeyResolver = (providerId: string) => Promise<string | null>;

/**
 * Build the real caller.
 *
 * The model record is assembled from configuration at call time rather than captured
 * at construction, so a role change takes effect on the next page with no restart
 * (contract §14, spec §22 rule 12).
 */
export function createPageModelCaller(resolveKey: ApiKeyResolver): PageModelCaller {
  /**
   * One request, two optional content parts.
   *
   * The vision call sends text + image; the structure call sends text only. Sharing the
   * body is what keeps the deadline, the live slow warning, the `Retry-After` handling
   * and the status observation identical on both paths, so a fix applies to both.
   */
  async function invoke(
    target: PageModelTarget,
    input: {
      readonly promptText: string;
      readonly image?: { readonly bytes: Uint8Array; readonly mimeType: string };
      readonly signal: AbortSignal;
      readonly timeoutMs: number;
      readonly slowWarnMs: number;
      readonly onSlow?: (elapsedMs: number) => void;
    },
  ): Promise<PageCallResult> {
      const started = performance.now();

      const model: Model<"openai-completions"> = {
        id: target.modelId,
        name: target.modelId,
        provider: target.providerId,
        baseUrl: target.baseUrl,
        api: "openai-completions",
        type: "chat",
        // `reasoning` is only asserted when the role asks for a thinking level; the
        // capability itself is not invented here. Gate 1 measured that a temporary
        // model must set `reasoning: true` or pi-ai can clamp `high` off.
        reasoning: target.thinking !== "" && target.thinking !== "off",
        input: target.inputModalities.filter(
          (modality): modality is "text" | "image" =>
            modality === "text" || modality === "image",
        ),
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: target.contextLength ?? 128_000,
        maxTokens: target.maxOutputTokens ?? 8_192,
        compat: { maxTokensField: "max_tokens" },
      };

      const models = createModels();
      models.setProvider(
        createProvider({
          id: target.providerId,
          baseUrl: target.baseUrl,
          auth: {
            apiKey: {
              name: target.providerId,
              resolve: async () => {
                const apiKey = await resolveKey(target.providerId);
                if (!apiKey) throw new Error("no credential for provider");
                return { auth: { apiKey }, source: "safeStorage" };
              },
            },
          },
          models: [model],
          api: openAICompletionsApi(),
        }),
      );

      // pi-ai's `onResponse` is NOT invoked for non-2xx replies (measured in this gate:
      // a 401 and a 429 both fired nothing), so the transport hook is where a status is
      // observed. `retryAfterMs` is kept for the 429 backoff the contract asks for.
      let status: number | null = null;
      let retryAfterMs: number | null = null;

      // --- the deadline and the live slow warning --------------------------------
      //
      // The caller is given one signal that aborts when EITHER its own task signal aborts
      // (the run was stopped) or the configured deadline elapses. `timedOut` is what lets
      // the task distinguish the two afterwards, because both otherwise look like "aborted".
      const deadline = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        deadline.abort(new Error("the model call exceeded the configured time limit"));
      }, input.timeoutMs);

      const slowTimer = input.onSlow
        ? setTimeout(
            // Elapsed must be measured on the SAME clock as `started`; mixing
            // `performance.now()` with `Date.now()` here reported an epoch timestamp.
            () => input.onSlow!(Math.round(performance.now() - started)),
            input.slowWarnMs,
          )
        : null;

      const forwardAbort = (): void => deadline.abort(input.signal.reason);
      if (input.signal.aborted) forwardAbort();
      else input.signal.addEventListener("abort", forwardAbort, { once: true });

      try {
      const result = await models.completeSimple(
        model,
        {
          messages: [
            {
              role: "user",
              content:
                input.image === undefined
                  ? [{ type: "text" as const, text: input.promptText }]
                  : [
                      { type: "text" as const, text: input.promptText },
                      {
                        type: "image" as const,
                        data: Buffer.from(input.image.bytes).toString("base64"),
                        mimeType: input.image.mimeType,
                      },
                    ],
              timestamp: Date.now(),
            },
          ],
        },
        {
          maxTokens: model.maxTokens,
          maxRetries: 0,
          signal: deadline.signal,
          // The thinking level comes from the resolved role, never from this module.
          ...(target.thinking === "" || target.thinking === "off"
            ? {}
            : { reasoning: target.thinking as never }),
          ...(target.temperature === null ? {} : { temperature: target.temperature }),
          onResponse: (response) => {
            status = response.status;
          },
          fetch: async (input, init) => {
            const response = await globalThis.fetch(input, { ...init, redirect: "error" });
            status = response.status;
            retryAfterMs = parseRetryAfter(response.headers.get("retry-after"));
            return response;
          },
        },
      );

      const text = result.content
        .filter((part): part is { type: "text"; text: string } => part.type === "text")
        .map((part) => part.text)
        .join("");

      return {
        text,
        stopReason: result.stopReason,
        errorMessage: result.errorMessage ?? null,
        usage: {
          inputTokens: result.usage.input,
          outputTokens: result.usage.output,
          reasoningTokens: result.usage.reasoning ?? 0,
          // `totalFromProvider` is pi-ai's own signal that the endpoint reported a
          // price. No Gate 1 call did, so this stays null rather than invented.
          cost: result.usage.cost.totalFromProvider ? result.usage.cost.total : null,
        },
        latencyMs: Math.round(performance.now() - started),
        status,
        retryAfterMs,
        timedOut,
      } as PageCallResult;
      } finally {
        // Timers are cleared on every path: a leaked warning timer would fire into a
        // later page and report a slow call that no longer exists.
        clearTimeout(timer);
        if (slowTimer !== null) clearTimeout(slowTimer);
        input.signal.removeEventListener("abort", forwardAbort);
      }
  }

  return {
    async call(target, input) {
      // The image is passed through by reference; only `bytes`/`mimeType` are read, so no
      // copy of a multi-megabyte page is made at this seam.
      return invoke(target, {
        promptText: input.promptText,
        image: input.image,
        signal: input.signal,
        timeoutMs: input.timeoutMs,
        slowWarnMs: input.slowWarnMs,
        ...(input.onSlow ? { onSlow: input.onSlow } : {}),
      });
    },
    async callText(target, input) {
      // No `image` key at all: the body below is built without one, so a digital page's
      // pixels cannot reach a provider even by mistake (contract §16j).
      return invoke(target, {
        promptText: input.promptText,
        signal: input.signal,
        timeoutMs: input.timeoutMs,
        slowWarnMs: input.slowWarnMs,
        ...(input.onSlow ? { onSlow: input.onSlow } : {}),
      });
    },
  };
}

/**
 * A caller that never touches the network (owner §21.1: 0 paid calls).
 *
 * Used by tests and by any local verification of the page pipeline. It is production
 * code, not a test double smuggled into `src`: the pipeline takes a `PageModelCaller`,
 * so substituting it is the intended extension point rather than a special case.
 */
export function createFakeModelCaller(
  reply: (input: PageCallInput) => { text: string; latencyMs?: number; failure?: PageCallResult },
  /**
   * The script for text-only (structure) calls.
   *
   * Kept separate from `reply` because the two calls receive different inputs and a
   * single script would let a test pass a structure reply to the vision path by
   * accident — the exact confusion contract §16j exists to prevent.
   */
  textReplyScript: (
    input: PageTextCallInput,
  ) => { text: string; latencyMs?: number; failure?: PageCallResult } = () => ({
    // No script: an empty reply. The pipeline classifies that as `empty_model_result`,
    // so an unscripted structure call fails visibly instead of passing as a page with
    // no blocks.
    text: "",
    latencyMs: 1,
  }),
): PageModelCaller {
  return {
    async call(_target, input) {
      // The fake honours the same contract as the real caller, so a test of the slow-warning
      // path exercises the product's timing rather than a mock that never warns.
      const produced = reply(input);
      if (input.onSlow && (produced.latencyMs ?? 1) >= input.slowWarnMs) {
        input.onSlow(produced.latencyMs ?? 1);
      }
      if (produced.failure) return produced.failure;
      return {
        text: produced.text,
        stopReason: "stop",
        errorMessage: null,
        usage: { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cost: null },
        latencyMs: produced.latencyMs ?? 1,
        status: 200,
        retryAfterMs: null,
        timedOut: false,
      };
    },

    /**
     * The text-only path.
     *
     * A fake reply function expecting an image cannot be called without one, so a
     * structure call needs its own script. The default is the honest one for a test that
     * forgot to script it: a delivery failure, which the pipeline records as a page
     * failure rather than a page with no blocks.
     */
    async callText(_target, input) {
      const textReply = textReplyScript(input);
      if (input.onSlow && (textReply.latencyMs ?? 1) >= input.slowWarnMs) {
        input.onSlow(textReply.latencyMs ?? 1);
      }
      if (textReply.failure) return textReply.failure;
      return {
        text: textReply.text,
        stopReason: "stop",
        errorMessage: null,
        usage: { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cost: null },
        latencyMs: textReply.latencyMs ?? 1,
        status: 200,
        retryAfterMs: null,
        timedOut: false,
      };
    },
  };
}

/**
 * Parse a `Retry-After` header into milliseconds.
 *
 * Both documented forms are accepted (delta-seconds and an HTTP date); anything else is
 * `null` rather than a guess, so the configured backoff stays authoritative when the
 * server is vague.
 */
export function parseRetryAfter(value: string | null): number | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;

  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) ? seconds * 1000 : null;
  }

  const at = Date.parse(trimmed);
  if (Number.isNaN(at)) return null;
  const delta = at - Date.now();
  return delta > 0 ? delta : 0;
}
