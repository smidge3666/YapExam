import { getSupportedThinkingLevels, normalizeContext } from "@earendil-works/pi-ai";
import type { ThinkingLevel } from "@shared/types.js";

export type NativeFormatterInput = { model: string; instructions: string; content: string; thinking: ThinkingLevel;
  maxOutputTokens: number | null; temperature: number | null; signal: AbortSignal; maxOutputBytes: number };
export type NativeFormatterResponse = { text: string; usage: { inputTokens: number; outputTokens: number; reasoningTokens: number | null; cost: number | null } };
export class NativeTransportFault extends Error {
  constructor(readonly kind: "route" | "interrupted" | "response") { super(kind); }
}

const BASE = "https://openrouter.ai/api/v1";
const ENDPOINT = `${BASE}/chat/completions`;

/** Main-only, explicit stored key; caller must hold the exact connection's auth lease. */
export async function callNativeFormatter(key: string, input: NativeFormatterInput, beforeSend?: () => Promise<void>, fetcher: typeof fetch = fetch): Promise<NativeFormatterResponse> {
  if (input.signal.aborted) throw new NativeTransportFault("interrupted");
  if (!key || /\s/.test(key) || !input.model || input.model.startsWith("openrouter/") ||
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
