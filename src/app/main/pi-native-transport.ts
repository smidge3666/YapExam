import { getSupportedThinkingLevels, type Api, type Model, type ModelAuth, type Models } from "@earendil-works/pi-ai";
import type { ThinkingLevel } from "@shared/types.js";

export type NativeModelInput = { model: string; instructions: string; content: string; thinking: ThinkingLevel;
  maxOutputTokens: number | null; temperature: number | null; signal: AbortSignal; maxOutputBytes: number;
  images?: readonly { data: string; mimeType: string }[] };
export type NativeModelResponse = { text: string; usage: { inputTokens: number; outputTokens: number; reasoningTokens: number | null; cost: number | null } };
export type NativeFormatterInput = NativeModelInput;
export type NativeFormatterResponse = NativeModelResponse;

export type NativeTransportKind = "permission" | "entitlement" | "allowance" | "rate_limited" | "model" | "unsupported" |
  "interrupted" | "timeout" | "network" | "server" | "response" | "route";
const messages: Record<NativeTransportKind, string> = {
  permission: "Native provider authentication failed. Check the connection or sign in again.",
  entitlement: "Your account does not have access to this native provider model.",
  allowance: "Native provider usage allowance exhausted. Check your account limits.",
  rate_limited: "Native provider rate limit reached.",
  model: "This native provider model is unavailable. Select another model.",
  unsupported: "The selected native model does not support this request.",
  interrupted: "Native provider request cancelled.",
  timeout: "Native provider request timed out.",
  network: "Could not reach the native provider.",
  server: "The native provider encountered a server error.",
  response: "The native provider returned an incomplete or invalid response.",
  route: "The native provider connection is unavailable.",
};
export class NativeTransportFault extends Error {
  constructor(readonly kind: NativeTransportKind, readonly status?: number, readonly retryAfterMs?: number) {
    super(messages[kind]); this.name = "NativeTransportFault";
  }
}
const cancelled = (signal: AbortSignal) => new NativeTransportFault(signal.reason?.name === "TimeoutError" ? "timeout" : "interrupted");

export function validateNativeInput(model: Model<Api>, input: NativeModelInput): void {
  if (input.signal.aborted) throw cancelled(input.signal);
  if (model.id !== input.model || !model.input.includes("text") || !getSupportedThinkingLevels(model).includes(input.thinking))
    throw new NativeTransportFault("model");
  if (input.images?.length && !model.input.includes("image")) throw new NativeTransportFault("unsupported");
  if (!Number.isSafeInteger(input.maxOutputBytes) || input.maxOutputBytes <= 0 ||
      input.maxOutputTokens !== null && (!Number.isSafeInteger(input.maxOutputTokens) || input.maxOutputTokens <= 0 || input.maxOutputTokens > model.maxTokens) ||
      input.temperature !== null && (!Number.isFinite(input.temperature) || input.temperature < 0 || input.temperature > 2))
    throw new NativeTransportFault("route");
}

function retryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const ms = /^\d+(\.\d+)?$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isFinite(ms) ? Math.max(0, ms) : undefined;
}
function classify(status: number | undefined, retryAfterMs: number | undefined, error: string): NativeTransportFault {
  const lower = error.toLowerCase();
  let kind: NativeTransportKind;
  if (status === 401) kind = "permission";
  else if (/subscription_sharing_(?:workplace_individual_)?usage_limit_exceeded|insufficient_quota|credit_balance_too_low|usage_limit_reached/.test(lower) || status === 402) kind = "allowance";
  else if (status === 403) kind = "entitlement";
  else if (status === 404) kind = "model";
  else if (status === 429) kind = "rate_limited";
  else if (status === 408 || /\btimeout\b|\btimed out\b/.test(lower)) kind = "timeout";
  else if (status !== undefined && status >= 500) kind = "server";
  else if (status === 400 || status === 422) kind = "unsupported";
  else kind = "response";
  return new NativeTransportFault(kind, status, retryAfterMs);
}

/** Use Pi's own auth and protocol runtime. One admitted model request, with
 * redirects and retries refused at the actual network boundary. */
export async function callNativeModel(models: Models, model: Model<Api>, auth: ModelAuth, input: NativeModelInput,
  beforeSend?: () => Promise<void>, fetcher: typeof fetch = fetch): Promise<NativeModelResponse> {
  validateNativeInput(model, input);
  let attempted = false, boundaryError: unknown, boundaryFailed = false, transportError: NativeTransportFault | undefined;
  let status: number | undefined, retryAfterMs: number | undefined;
  let origin: string;
  try {
    const base = new URL(auth.baseUrl ?? model.baseUrl);
    if (base.protocol !== "https:" || base.username || base.password) throw new Error();
    origin = base.origin;
  } catch { throw new NativeTransportFault("route"); }
  const secrets = new Set<string>();
  if (auth.apiKey) secrets.add(auth.apiKey);
  const captureSecret = (value: string) => { if (value) { secrets.add(value); if (/^Bearer /i.test(value)) secrets.add(value.slice(7)); } };
  const setStatus = (value: number, retry: string | null) => { status = value; if (retry !== null) retryAfterMs = retryAfter(retry); };

  try {
    const response = await models.completeSimple(model, { systemPrompt: input.instructions,
      messages: [{ role: "user", timestamp: Date.now(), content: [
        { type: "text", text: input.content },
        ...(input.images ?? []).map(image => ({ type: "image" as const, ...image })),
      ] }] }, {
      signal: input.signal, maxRetries: 0, cacheRetention: "none", transport: "sse",
      maxTokens: Math.min(input.maxOutputTokens ?? 8192, model.maxTokens),
      ...(input.thinking === "off" ? {} : { reasoning: input.thinking }),
      ...(input.temperature === null ? {} : { temperature: input.temperature }),
      identity: { userAgent: { custom: "YapExam" } },
      ...(model.provider === "openrouter" && model.api === "openai-completions" ? { onPayload: (payload: unknown) => {
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new NativeTransportFault("route");
        const body = payload as Record<string, unknown>;
        return { ...body, provider: { ...(body.provider as object | undefined), allow_fallbacks: false } };
      } } : {}),
      onResponse: reply => { setStatus(reply.status, new Headers(reply.headers).get("retry-after")); },
      fetch: async (url, init) => {
        if (input.signal.aborted) throw cancelled(input.signal);
        const request = new Request(url, init);
        const destination = new URL(request.url);
        const refuse = () => { transportError = new NativeTransportFault("route"); throw transportError; };
        if (attempted || destination.origin !== origin || destination.username || destination.password || request.method !== "POST") return refuse();
        attempted = true;
        for (const [name, value] of request.headers) {
          if (/authorization|(?:api[-_]?key|access[-_]?token)/i.test(name)) captureSecret(value);
        }
        for (const [name, value] of destination.searchParams) {
          if (/^(?:key|api[-_]?key|access[-_]?token)$/i.test(name)) captureSecret(value);
        }
        try { await beforeSend?.(); } catch (error) { boundaryError = error; boundaryFailed = true; throw error; }
        if (input.signal.aborted) throw cancelled(input.signal);
        let reply: Response;
        try {
          reply = await fetcher(request, { redirect: "error", signal: AbortSignal.any([input.signal, request.signal]) });
        } catch (error) {
          transportError = input.signal.aborted ? cancelled(input.signal)
            : new NativeTransportFault((error as Error)?.name === "TimeoutError" || request.signal.reason?.name === "TimeoutError" ? "timeout" : "network");
          throw transportError;
        }
        setStatus(reply.status, reply.headers.get("retry-after"));
        if (reply.redirected || reply.status >= 300 && reply.status < 400 || reply.url && reply.url !== request.url) return refuse();
        if (!reply.body) return reply;
        const reader = reply.body.getReader();
        let bytes = 0;
        const bounded = new ReadableStream<Uint8Array>({
          async pull(controller) {
            try {
              const { done, value } = await reader.read();
              if (done) { controller.close(); return; }
              bytes += value.byteLength;
              if (bytes > Math.min(16 * 1024 * 1024, Math.max(64 * 1024, input.maxOutputBytes * 32))) {
                transportError = new NativeTransportFault("response");
                await reader.cancel().catch(() => undefined);
                controller.error(transportError);
                return;
              }
              controller.enqueue(value);
            } catch {
              transportError = input.signal.aborted ? cancelled(input.signal) : new NativeTransportFault("network");
              controller.error(transportError);
            }
          },
          cancel(reason) { return reader.cancel(reason); },
        });
        return new Response(bounded, { status: reply.status, headers: reply.headers });
      },
    });
    if (boundaryFailed) throw boundaryError;
    if (input.signal.aborted) throw cancelled(input.signal);
    if (status !== undefined && status >= 400) throw classify(status, retryAfterMs, response.errorMessage ?? "");
    if (transportError) throw transportError;
    if (response.stopReason === "error") throw classify(status, retryAfterMs, response.errorMessage ?? "");
    if (response.stopReason === "aborted") throw cancelled(input.signal);
    const text = response.content.flatMap(part => part.type === "text" ? [part.text] : []).join("").trim();
    if (!attempted || response.stopReason !== "stop" || response.content.some(part => part.type === "toolCall") ||
      !text || [...secrets].some(secret => text.includes(secret)) || Buffer.byteLength(text) > input.maxOutputBytes)
      throw new NativeTransportFault("response");
    const count = (value: number) => Number.isSafeInteger(value) && value >= 0;
    const { input: inputTokens, output: outputTokens, reasoning: reasoningTokens, cost } = response.usage;
    if (!count(inputTokens) || !count(outputTokens) || reasoningTokens !== undefined && !count(reasoningTokens) ||
      cost.totalFromProvider && (!Number.isFinite(cost.total) || cost.total < 0)) throw new NativeTransportFault("response");
    return { text, usage: { inputTokens, outputTokens, reasoningTokens: reasoningTokens ?? null,
      cost: cost.totalFromProvider ? cost.total : null } };
  } catch (error) {
    if (boundaryFailed) throw boundaryError;
    // SDK adapters may annotate thrown fetch errors. Return a fresh safe fault
    // instead of exposing any SDK-owned fields on those exception objects.
    if (error instanceof NativeTransportFault) throw new NativeTransportFault(error.kind, error.status, error.retryAfterMs);
    if (input.signal.aborted) throw cancelled(input.signal);
    if (status !== undefined && status >= 400) throw classify(status, retryAfterMs, "");
    if (transportError) throw new NativeTransportFault(transportError.kind, transportError.status, transportError.retryAfterMs);
    throw classify(status, retryAfterMs, "");
  }
}
