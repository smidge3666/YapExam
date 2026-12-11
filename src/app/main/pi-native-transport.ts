import { getSupportedThinkingLevels, normalizeContext, type TextContent, type ImageContent } from "@earendil-works/pi-ai";
import { qaBudgetEnabled } from "./qa-budget.js";
import { OPENAI_BASE_URL } from "./pi-native-inventory.js";
import type { ThinkingLevel } from "@shared/types.js";

export type NativeFormatterInput = { model: string; instructions: string; content: string; thinking: ThinkingLevel;
  maxOutputTokens: number | null; temperature: number | null; signal: AbortSignal; maxOutputBytes: number };
export type NativeFormatterResponse = { text: string; usage: { inputTokens: number; outputTokens: number; reasoningTokens: number | null; cost: number | null } };
export type NativeResponsesInput = Omit<NativeFormatterInput, "content"> & { content: string | (TextContent | ImageContent)[] };
export class NativeTransportFault extends Error {
  constructor(readonly kind: "route" | "interrupted" | "response", readonly status?: number) { super(kind); }
}

/** Explicit API-key Responses only. No SDK identity headers reach the wire. */
export async function callNativeOpenAI(key: string, input: NativeResponsesInput, beforeSend?: () => Promise<void>, fetcher: typeof fetch = fetch): Promise<NativeFormatterResponse> {
  const endpoint = `${OPENAI_BASE_URL}/responses`;
  const count = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  if (input.signal.aborted) throw new NativeTransportFault("interrupted");
  if (qaBudgetEnabled() || !/^sk-[^\s\x00-\x1f\x7f]+$/.test(key) || key.length > 16384 ||
      !count(input.maxOutputBytes) || !input.maxOutputBytes || input.maxOutputBytes > 4 * 1024 * 1024 ||
      input.maxOutputTokens !== null && (!count(input.maxOutputTokens) || input.maxOutputTokens < 16) ||
      input.temperature !== null && (!Number.isFinite(input.temperature) || input.temperature < 0 || input.temperature > 2)) throw new NativeTransportFault("route");
  const { openaiProvider } = await import("@earendil-works/pi-ai/providers/openai");
  const provider = openaiProvider();
  const model = provider.getModels().find(candidate => candidate.id === input.model);
  const parts = typeof input.content === "string" ? [{ type: "text" as const, text: input.content }] : input.content;
  if (!model || model.provider !== "openai" || model.api !== "openai-responses" || model.baseUrl !== OPENAI_BASE_URL ||
      !model.input.includes("text") || !getSupportedThinkingLevels(model).includes(input.thinking) ||
      model.compat?.supportsMaxOutputTokens === false || input.maxOutputTokens !== null && input.maxOutputTokens > model.maxTokens ||
      !input.instructions.trim() || !parts.length || parts.some(part => part.type === "text" ? typeof part.text !== "string" :
        part.type !== "image" || !model.input.includes("image") || !["image/png", "image/jpeg", "image/webp"].includes(part.mimeType) ||
        typeof part.data !== "string" || !part.data || !/^[A-Za-z0-9+/]+={0,2}$/.test(part.data) || part.data.length % 4 !== 0) ||
      Buffer.byteLength(JSON.stringify([input.instructions, parts])) > 32 * 1024 * 1024) throw new NativeTransportFault("route");
  let attempted = false, refused = false, boundaryError: unknown, terminalText: string | undefined, status: number | undefined;
  const refuse = () => { refused = true; throw new NativeTransportFault("route"); };
  const maxTokens = Math.min(input.maxOutputTokens ?? 8192, model.maxTokens);
  try {
    const response = await provider.streamSimple(model, normalizeContext({ systemPrompt: input.instructions,
      messages: [{ role: "user", content: parts, timestamp: Date.now() }] }), {
      apiKey: key, env: {}, signal: input.signal, maxRetries: 0, cacheRetention: "none", maxTokens,
      ...(input.thinking === "off" ? {} : { reasoning: input.thinking }),
      ...(input.temperature === null ? {} : { temperature: input.temperature }),
      onProviderStreamEvent: event => {
        const e = event as { type?: string; response?: { model?: string; status?: string; usage?: { input_tokens?: number; output_tokens?: number; total_tokens?: number; input_tokens_details?: { cached_tokens?: number }; output_tokens_details?: { reasoning_tokens?: number } }; output?: {type?: string; role?: string; status?: string; content?: {type?: string; text?: string}[]}[] } };
        if (terminalText !== undefined || e.type === "response.refusal.delta" || e.type === "response.refusal.done") throw new NativeTransportFault("response");
        if (e.type !== "response.completed") return;
        const r = e.response, u = r?.usage;
        if (r?.status !== "completed" || r.model !== input.model || !u || !count(u.input_tokens) || !count(u.output_tokens) ||
            !count(u.total_tokens) || u.total_tokens !== u.input_tokens + u.output_tokens || u.output_tokens > maxTokens ||
            u.input_tokens_details?.cached_tokens !== undefined && (!count(u.input_tokens_details.cached_tokens) || u.input_tokens_details.cached_tokens > u.input_tokens) ||
            u.output_tokens_details?.reasoning_tokens !== undefined && (!count(u.output_tokens_details.reasoning_tokens) || u.output_tokens_details.reasoning_tokens > u.output_tokens) ||
            !Array.isArray(r.output) || r.output.some(item => item.type !== "message" && item.type !== "reasoning")) throw new NativeTransportFault("response");
        const messages = r.output.filter(item => item.type === "message");
        if (!messages.length || messages.some(item => item.role !== "assistant" || item.status !== "completed" || !Array.isArray(item.content) ||
            item.content.some(part => part.type !== "output_text" || typeof part.text !== "string"))) throw new NativeTransportFault("response");
        terminalText = messages.flatMap(item => item.content!.map(part => part.text!)).join("").trim();
      },
      fetch: async (url, init) => {
        input.signal.throwIfAborted();
        const req = new Request(url, init);
        if (qaBudgetEnabled() || attempted || req.url !== endpoint || req.method !== "POST" || req.headers.get("authorization") !== `Bearer ${key}`) return refuse();
        const body = await req.json() as Record<string, unknown>;
        if (body.model !== input.model || body.stream !== true || body.store !== false || !count(body.max_output_tokens) || body.max_output_tokens < 16 || body.max_output_tokens > maxTokens ||
            input.maxOutputTokens !== null && body.max_output_tokens !== input.maxOutputTokens ||
            !Array.isArray(body.input) || ["tools", "tool_choice", "previous_response_id", "conversation", "service_tier"].some(k => k in body) ||
            input.temperature !== null && body.temperature !== input.temperature) return refuse();
        attempted = true;
        try { await beforeSend?.(); } catch (error) { boundaryError = error; throw error; }
        input.signal.throwIfAborted();
        if (qaBudgetEnabled()) return refuse();
        const reply = await fetcher(endpoint, { method: "POST", redirect: "error", signal: AbortSignal.any([input.signal, req.signal]),
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "text/event-stream", "User-Agent": "YapExam" }, body: JSON.stringify(body) });
        if (reply.redirected || reply.status >= 300 && reply.status < 400 || reply.url && reply.url !== endpoint) return refuse();
        status = reply.status;
        if (!reply.ok) {
          // The SDK does not need a provider's untrusted error body to report a failure.
          await reply.body?.cancel().catch(() => undefined);
          return new Response(null, { status: reply.status });
        }
        if (reply.status !== 200 || !reply.headers.get("content-type")?.toLowerCase().startsWith("text/event-stream") || !reply.body) {
          await reply.body?.cancel().catch(() => undefined);
          throw new NativeTransportFault("response", reply.status);
        }
        const reader = reply.body.getReader();
        let bytes = 0;
        const bounded = new ReadableStream<Uint8Array>({
          async pull(controller) {
            const {done, value} = await reader.read();
            if (done) { controller.close(); return; }
            bytes += value.byteLength;
            if (bytes > Math.min(16 * 1024 * 1024, input.maxOutputBytes * 64)) { await reader.cancel(); controller.error(new NativeTransportFault("response")); return; }
            controller.enqueue(value);
          }, cancel(reason) { return reader.cancel(reason); },
        });
        return new Response(bounded, { status: reply.status, headers: reply.headers });
      },
    }).result();
    if (boundaryError !== undefined) throw boundaryError;
    if (input.signal.aborted) throw new NativeTransportFault("interrupted");
    if (refused) throw new NativeTransportFault("route");
    const text = response.content.flatMap(part => part.type === "text" ? [part.text] : []).join("").trim();
    const { input: inputTokens, output: outputTokens, reasoning: reasoningTokens } = response.usage;
    if (!attempted || terminalText !== text || response.stopReason !== "stop" || response.content.some(part => part.type === "toolCall") || !text || text.includes(key) ||
        Buffer.byteLength(text) > input.maxOutputBytes || !count(inputTokens) || !count(outputTokens) || reasoningTokens !== undefined && !count(reasoningTokens)) throw new NativeTransportFault(status === 401 || status === 403 || status === 404 ? "route" : "response", status);
    return { text, usage: { inputTokens, outputTokens, reasoningTokens: reasoningTokens ?? null, cost: null } };
  } catch (error) {
    if (boundaryError !== undefined) throw boundaryError;
    if (error instanceof NativeTransportFault) throw error;
    throw new NativeTransportFault(input.signal.aborted ? "interrupted" : refused || status === 401 || status === 403 || status === 404 ? "route" : "response", status);
  }
}

const BASE = "https://openrouter.ai/api/v1";
const ENDPOINT = `${BASE}/chat/completions`;

/** Main-only, explicit stored key; caller must hold the exact connection's auth lease. */
export async function callNativeFormatter(key: string, input: NativeResponsesInput, beforeSend?: () => Promise<void>, fetcher: typeof fetch = fetch): Promise<NativeFormatterResponse> {
  if (input.signal.aborted) throw new NativeTransportFault("interrupted");
  if (typeof input.content !== "string" || !key || /\s/.test(key) || !input.model || input.model.startsWith("openrouter/") ||
    !Number.isSafeInteger(input.maxOutputBytes) || input.maxOutputBytes <= 0 ||
    input.maxOutputTokens !== null && (!Number.isSafeInteger(input.maxOutputTokens) || input.maxOutputTokens <= 0) ||
    input.temperature !== null && (!Number.isFinite(input.temperature) || input.temperature < 0 || input.temperature > 2)) throw new NativeTransportFault("route");
  const { openrouterProvider } = await import("@earendil-works/pi-ai/providers/openrouter");
  const provider = openrouterProvider();
  const model = provider.getModels().find(candidate => candidate.id === input.model);
  if (!model || model.provider !== "openrouter" || model.api !== "openai-completions" || model.baseUrl !== BASE ||
    !model.input.includes("text") || !getSupportedThinkingLevels(model).includes(input.thinking) ||
    input.maxOutputTokens !== null && input.maxOutputTokens > model.maxTokens) throw new NativeTransportFault("route");

  let attempted = false, boundaryError: unknown, routeRefused = false, terminal = false;
  try {
    const response = await provider.streamSimple(model, normalizeContext({ systemPrompt: input.instructions,
      messages: [{ role: "user", content: input.content, timestamp: Date.now() }] }), {
      apiKey: key, env: {}, signal: input.signal, maxRetries: 0, cacheRetention: "none",
      maxTokens: Math.min(input.maxOutputTokens ?? 8192, model.maxTokens),
      ...(input.thinking === "off" ? {} : { reasoning: input.thinking }),
      ...(input.temperature === null ? {} : { temperature: input.temperature }),
      identity: { userAgent: { custom: "YapExam" } },
      fetch: async (url, init) => {
        input.signal.throwIfAborted();
        const request = new Request(url, init);
        const refuse = () => { routeRefused = true; throw new NativeTransportFault("route"); };
        if (attempted || request.url !== ENDPOINT || request.method !== "POST" || request.headers.get("authorization") !== `Bearer ${key}`) return refuse();
        attempted = true;
        const body = await request.json() as Record<string, unknown>;
        if (body.model !== input.model || body.stream !== true || "models" in body || "route" in body || "tools" in body || "providerOptions" in body || "provider" in body) return refuse();
        // OpenRouter may pick a host for the selected model, but must not retry at another host.
        body.provider = { allow_fallbacks: false };
        try { await beforeSend?.(); } catch (error) { boundaryError = error; throw error; }
        input.signal.throwIfAborted();
        const reply = await fetcher(ENDPOINT, { method: "POST", redirect: "error", signal: AbortSignal.any([input.signal, request.signal]),
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "text/event-stream", "User-Agent": "YapExam" },
          body: JSON.stringify(body) });
        if (reply.redirected || reply.status >= 300 && reply.status < 400 || reply.url && reply.url !== ENDPOINT) return refuse();
        if (!reply.body) return reply;
        const reader = reply.body.getReader();
        let bytes = 0, tail = "";
        const decoder = new TextDecoder();
        const bounded = new ReadableStream<Uint8Array>({
          async pull(controller) {
            const { done, value } = await reader.read();
            if (done) { controller.close(); return; }
            bytes += value.byteLength;
            if (bytes > Math.min(4 * 1024 * 1024, input.maxOutputBytes * 32)) {
              await reader.cancel(); controller.error(new NativeTransportFault("response")); return;
            }
            if (reply.ok) {
              const lines = (tail + decoder.decode(value, { stream: true })).split(/\r?\n/);
              tail = lines.pop() ?? "";
              if (lines.some(line => /^data:\s*\[DONE\]\s*$/.test(line))) terminal = true;
            }
            controller.enqueue(value);
          },
          cancel(reason) { return reader.cancel(reason); },
        });
        return new Response(bounded, { status: reply.status, headers: reply.headers });
      },
    }).result();
    if (boundaryError !== undefined) throw boundaryError;
    if (input.signal.aborted) throw new NativeTransportFault("interrupted");
    if (routeRefused) throw new NativeTransportFault("route");
    const text = response.content.flatMap(part => part.type === "text" ? [part.text] : []).join("").trim();
    if (!attempted || !terminal || response.stopReason !== "stop" || response.content.some(part => part.type === "toolCall") ||
      !text || text.includes(key) || Buffer.byteLength(text) > input.maxOutputBytes) throw new NativeTransportFault("response");
    const count = (value: number) => Number.isSafeInteger(value) && value >= 0;
    const { input: inputTokens, output: outputTokens, reasoning: reasoningTokens, cost } = response.usage;
    if (!count(inputTokens) || !count(outputTokens) || reasoningTokens !== undefined && !count(reasoningTokens) ||
      cost.totalFromProvider && (!Number.isFinite(cost.total) || cost.total < 0)) throw new NativeTransportFault("response");
    return { text, usage: { inputTokens, outputTokens, reasoningTokens: reasoningTokens ?? null,
      cost: cost.totalFromProvider ? cost.total : null } };
  } catch (error) {
    if (boundaryError !== undefined && error === boundaryError) throw error;
    if (error instanceof NativeTransportFault) throw error;
    throw new NativeTransportFault(input.signal.aborted ? "interrupted" : routeRefused ? "route" : "response");
  }
}
