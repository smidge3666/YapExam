import type { ImageContent, TextContent } from "@earendil-works/pi-ai";
import type { ThinkingLevelMap, ThinkingSetting } from "@shared/types.js";

export type PlanTransportKind = "permission" | "entitlement" | "allowance" | "rate_limited" |
  "unsupported" | "model" | "interrupted" | "timeout" | "network" | "server" | "bad_response" | "route";

const messages: Record<PlanTransportKind, string> = {
  permission: "ChatGPT did not authorize this request. Check the connection and granted permissions.",
  entitlement: "ChatGPT plan usage is unavailable for this account or workspace.",
  allowance: "This app's ChatGPT plan allowance is exhausted. Check ChatGPT Settings → Usage.",
  rate_limited: "ChatGPT temporarily rate-limited this request. Try again later.",
  unsupported: "The selected ChatGPT model or plan does not support these options. Leave temperature and max output tokens unset.",
  model: "The selected ChatGPT model is unavailable. Refresh the catalog and select a model.",
  interrupted: "The ChatGPT request was interrupted.",
  timeout: "The ChatGPT request timed out.",
  network: "The ChatGPT connection failed.",
  server: "ChatGPT is temporarily unavailable.",
  bad_response: "ChatGPT returned an invalid or incomplete response.",
  route: "Select an available ChatGPT model and compatible request settings.",
};
export class PlanTransportFault extends Error {
  constructor(readonly kind: PlanTransportKind, readonly status?: number, readonly retryAfterMs?: number) {
    super(messages[kind]); this.name = "PlanTransportFault";
  }
}

const fail = (kind: PlanTransportKind = "bad_response"): never => { throw new PlanTransportFault(kind); };
export function planRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
export function planAbort(signal: AbortSignal): void {
  if (signal.aborted) fail(signal.reason instanceof DOMException && signal.reason.name === "TimeoutError" ? "timeout" : "interrupted");
}
export function planCause(cause: unknown, signal: AbortSignal): never {
  planAbort(signal);
  if (cause instanceof PlanTransportFault) throw cause;
  return fail("network");
}
const API_ORIGIN = "https://api.openai.com";
const HTTP_ERROR_BYTES = 64 * 1024;
const STREAM_BYTES = 16 * 1024 * 1024;
const EVENT_BYTES = 2 * 1024 * 1024;

/** No caller-selected URL or header overrides; this is the only resource bearer boundary. */
export async function planFetch(path: "/v1/models" | "/v1/responses", accessToken: string, signal: AbortSignal,
  fetcher: typeof fetch = fetch, body?: string): Promise<Response> {
  planAbort(signal);
  if (path !== "/v1/models" && path !== "/v1/responses") fail("route");
  if (typeof accessToken !== "string" || !accessToken || accessToken.length > 65536 || /[^\x21-\x7e]/.test(accessToken)) fail("permission");
  try {
    const response = await fetcher(API_ORIGIN + path, {
      method: path === "/v1/models" ? "GET" : "POST", redirect: "error", credentials: "omit", signal,
      headers: { Authorization: "Bearer " + accessToken, Accept: path === "/v1/models" ? "application/json" : "text/event-stream",
        ...(path === "/v1/responses" ? { "Content-Type": "application/json" } : {}) },
      ...(path === "/v1/responses" ? { body } : {}),
    });
    planAbort(signal);
    if (response.redirected || response.status >= 300 && response.status < 400 ||
      response.url && response.url !== API_ORIGIN + path) {
      void response.body?.cancel().catch(() => {});
      fail("unsupported");
    }
    if (!response.ok) {
      let error: unknown;
      try { error = JSON.parse(await readPlanBody(response, signal, HTTP_ERROR_BYTES)); } catch { planAbort(signal); }
      throw responseFault(error, response.status, retryDelay(response.headers.get("retry-after")));
    }
    return response;
  } catch (cause) { return planCause(cause, signal); }
}

function retryDelay(value: string | null): number | undefined {
  if (!value) return undefined;
  const ms = /^\d+(?:\.\d+)?$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isSafeInteger(Math.ceil(ms)) ? Math.max(0, Math.ceil(ms)) : undefined;
}
function responseFault(payload: unknown, status?: number, retryAfterMs?: number): PlanTransportFault {
  const object = planRecord(payload);
  const error = planRecord(object?.error) ?? object;
  let kind: PlanTransportKind;
  switch (error?.code) {
    case "subscription_sharing_usage_limit_exceeded":
    case "subscription_sharing_workplace_individual_usage_limit_exceeded": kind = "allowance"; break;
    case "subscription_sharing_user_not_eligible": kind = "entitlement"; break;
    case "subscription_sharing_usage_unavailable":
    case "subscription_sharing_user_unavailable": kind = "server"; break;
    case "subscription_sharing_unsupported_capability":
    case "subscription_sharing_route_not_supported":
    case "unsupported_parameter":
    case "unsupported_value":
    case "invalid_request_error": kind = "unsupported"; break;
    case "subscription_sharing_invalid_user":
    case "chatpass_v2_scope_not_authorized":
    case "chatpass_v2_invalid_authorization_context":
    case "invalid_api_key": kind = "permission"; break;
    case "model_not_found":
    case "model_not_available": kind = "model"; break;
    case "rate_limit_exceeded": kind = "rate_limited"; break;
    case "server_error": kind = "server"; break;
    default: kind = status === 401 || status === 403 ? "permission" :
      status === 429 ? "rate_limited" : status === 404 ? "model" :
      status !== undefined && status >= 500 ? "server" :
      status === 400 || status === 422 ? "unsupported" : "bad_response";
  }
  return new PlanTransportFault(kind, status, kind === "rate_limited" || kind === "server" ? retryAfterMs : undefined);
}

/** Bound bytes even when Content-Length is absent or misleading. */
async function* bodyChunks(response: Response, signal: AbortSignal, limit: number): AsyncGenerator<Uint8Array> {
  if (!response.body) fail();
  const reader = response.body!.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  let total = 0, finished = false;
  try {
    planAbort(signal);
    while (true) {
      const result = await reader.read();
      planAbort(signal);
      if (result.done) { finished = true; return; }
      total += result.value.byteLength;
      if (total > limit) fail();
      yield result.value;
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    if (!finished) cancel();
    reader.releaseLock();
  }
}
export async function readPlanBody(response: Response, signal: AbortSignal, limit: number): Promise<string> {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  try {
    for await (const chunk of bodyChunks(response, signal, limit)) text += decoder.decode(chunk, { stream: true });
    return text + decoder.decode();
  } catch (cause) {
    if (cause instanceof TypeError) { planAbort(signal); fail(); }
    return planCause(cause, signal);
  }
}

type Effort = "none" | "minimal" | "low" | "medium" | "high" | "xhigh";
const validEffort = (value: unknown): value is Effort =>
  value === "none" || value === "minimal" || value === "low" || value === "medium" || value === "high" || value === "xhigh";
export type PlanOptions = { readonly reasoningEffort?: Effort; readonly temperature?: number; readonly maxOutputTokens?: number };

export function validatePlanOptions(input: { thinking: ThinkingSetting; temperature: number | null; maxOutputTokens: number | null },
  map: ThinkingLevelMap = {}): PlanOptions {
  const thinking = input.thinking;
  let reasoningEffort: Effort | undefined;
  if (thinking.kind === "preset") {
    const mapped = map[thinking.level];
    if (mapped === null) fail("unsupported");
    if (mapped !== undefined || thinking.level !== "off") {
      const effort = mapped ?? thinking.level;
      if (!validEffort(effort)) fail("unsupported");
      reasoningEffort = effort as Effort;
    }
  } else if (thinking.kind === "custom") {
    try {
      if (thinking.json.length > 4096) fail("unsupported");
      const custom = planRecord(JSON.parse(thinking.json));
      const reasoning = planRecord(custom?.reasoning);
      if (!custom || Object.keys(custom).length !== 1 || !reasoning || Object.keys(reasoning).length !== 1 ||
        !validEffort(reasoning.effort)) fail("unsupported");
      reasoningEffort = reasoning!.effort as Effort;
    } catch { fail("unsupported"); }
  } else fail("unsupported");
  return checkOptions({ reasoningEffort, temperature: input.temperature ?? undefined, maxOutputTokens: input.maxOutputTokens ?? undefined });
}

/** Revalidate at dispatch; never spread arbitrary caller fields onto the wire. */
function checkOptions(options: PlanOptions): PlanOptions {
  const { reasoningEffort, temperature, maxOutputTokens } = options;
  // The ChatGPT plan preview rejects both fields, including when reasoning is off.
  if (reasoningEffort !== undefined && !validEffort(reasoningEffort) ||
      temperature !== undefined || maxOutputTokens !== undefined) fail("unsupported");
  return { reasoningEffort };
}

export type PlanResponse = { text: string; usage: { inputTokens: number; outputTokens: number; reasoningTokens: number | null; cost: null } | null };
export type PlanResponseInput = {
  accessToken: string; model: string; instructions: string; content: string | readonly (TextContent | ImageContent)[];
  options: PlanOptions; signal: AbortSignal; maxOutputBytes: number; fetch?: typeof fetch;
};

function contentParts(content: PlanResponseInput["content"]): object[] {
  if (typeof content === "string") return [{ type: "input_text", text: content }];
  if (!Array.isArray(content) || !content.length) fail("route");
  return content.map(part => {
    if (part.type === "text" && typeof part.text === "string") return { type: "input_text", text: part.text };
    if (part.type === "image" && ["image/png", "image/jpeg", "image/webp", "image/gif"].includes(part.mimeType) &&
      typeof part.data === "string" && /^[A-Za-z0-9+/]+={0,2}$/.test(part.data)) {
      return { type: "input_image", image_url: "data:" + part.mimeType + ";base64," + part.data, detail: "auto" };
    }
    return fail("unsupported");
  });
}
export function validPlanSlug(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,254}$/.test(value);
}
function tokens(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function usageFrom(value: unknown): PlanResponse["usage"] {
  const usage = planRecord(value);
  const inputTokens = tokens(usage?.input_tokens), outputTokens = tokens(usage?.output_tokens);
  if (inputTokens === null || outputTokens === null) return null;
  return { inputTokens, outputTokens, reasoningTokens: tokens(planRecord(usage?.output_tokens_details)?.reasoning_tokens), cost: null };
}

function finalText(output: unknown, maxBytes: number): string {
  if (!Array.isArray(output)) fail();
  let text = "", bytes = 0;
  for (const item of output as unknown[]) {
    const record = planRecord(item);
    if (record?.type === "reasoning") continue;
    if (record?.type !== "message" || record.role !== "assistant" || !Array.isArray(record.content) ||
      record.status !== undefined && record.status !== "completed") fail();
    for (const part of record!.content as unknown[]) {
      const value = planRecord(part);
      if (value?.type !== "output_text" || typeof value.text !== "string") fail();
      const delta = value!.text as string;
      bytes += Buffer.byteLength(delta);
      if (bytes > maxBytes) fail();
      text += delta;
    }
  }
  return text;
}

async function collect(response: Response, signal: AbortSignal, maxBytes: number): Promise<PlanResponse> {
  if (!/^text\/event-stream(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) {
    void response.body?.cancel().catch(() => {}); fail();
  }
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "", eventName = "", data: string[] = [], eventBytes = 0, bytes = 0;
  const deltas: string[] = [];
  let completed: PlanResponse | undefined, done = false;
  function event(): void {
    const raw = data.join("\n");
    const name = eventName;
    eventName = ""; data = []; eventBytes = 0;
    if (!raw) return;
    if (raw === "[DONE]") {
      if (!completed || done) fail();
      done = true; return;
    }
    if (done || completed) fail();
    let parsed: Record<string, unknown> | null;
    try { parsed = planRecord(JSON.parse(raw)); } catch { return fail(); }
    if (!parsed || typeof parsed.type !== "string" || name && name !== parsed.type) return fail();
    const type = parsed.type;
    const terminal = planRecord(parsed.response);
    if (type === "error" || type === "response.failed") throw responseFault(type === "error" ? parsed : terminal);
    if (type === "response.incomplete" || type === "response.cancelled" || type.startsWith("response.refusal")) fail();
    if (type === "response.output_text.delta") {
      if (typeof parsed.delta !== "string") fail();
      const delta = parsed.delta as string;
      bytes += Buffer.byteLength(delta);
      if (bytes > maxBytes) fail();
      deltas.push(delta);
    } else if (type === "response.output_item.added" || type === "response.output_item.done") {
      const item = planRecord(parsed.item);
      if (item?.type !== "message" && item?.type !== "reasoning") fail();
      if (item?.type === "message" && item.role !== "assistant") fail();
    } else if (type === "response.content_part.added" || type === "response.content_part.done") {
      if (planRecord(parsed.part)?.type !== "output_text") fail();
    } else if (type === "response.completed") {
      if (terminal?.status !== "completed" || terminal.error != null || terminal.incomplete_details != null) fail();
      const streamed = deltas.join("");
      const text = terminal!.output === undefined ? streamed : finalText(terminal!.output, maxBytes);
      if (deltas.length && text !== streamed || !text.trim() || Buffer.byteLength(text) > maxBytes) fail();
      completed = { text: text.trim(), usage: usageFrom(terminal!.usage) };
    } else if (type !== "response.created" && type !== "response.in_progress" &&
        type !== "response.output_text.done" && !type.startsWith("response.reasoning")) {
      fail();
    }
  }
  function lines(eof = false): void {
    // SSE permits LF, CRLF, and bare CR; retain a trailing CR until the next chunk.
    for (;;) {
      const index = buffer.search(/[\r\n]/);
      if (index < 0 || !eof && index === buffer.length - 1 && buffer[index] === "\r") break;
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + (buffer[index] === "\r" && buffer[index + 1] === "\n" ? 2 : 1));
      if (!line) { event(); continue; }
      eventBytes += Buffer.byteLength(line) + 1;
      if (eventBytes > EVENT_BYTES) fail();
      if (line.startsWith(":")) continue;
      const colon = line.indexOf(":");
      const field = colon === -1 ? line : line.slice(0, colon);
      const value = colon === -1 ? "" : line.slice(colon + 1).replace(/^ /, "");
      if (field === "data") data.push(value);
      else if (field === "event") eventName = value;
    }
    if (Buffer.byteLength(buffer) + eventBytes > EVENT_BYTES) fail();
  }
  try {
    for await (const chunk of bodyChunks(response, signal, STREAM_BYTES)) {
      buffer += decoder.decode(chunk, { stream: true }); lines();
    }
    buffer += decoder.decode(); lines(true);
    // A truncated event is never considered a terminal completion.
    if (buffer || data.length || eventName || !completed) fail();
    planAbort(signal);
    return completed!;
  } catch (cause) {
    if (cause instanceof TypeError) { planAbort(signal); fail(); }
    return planCause(cause, signal);
  }
}

export async function callPlanResponses(input: PlanResponseInput): Promise<PlanResponse> {
  planAbort(input.signal);
  if (!validPlanSlug(input.model) || typeof input.instructions !== "string" || !input.instructions.trim() ||
      !Number.isSafeInteger(input.maxOutputBytes) || input.maxOutputBytes <= 0 || input.maxOutputBytes > STREAM_BYTES) fail("route");
  const options = checkOptions(input.options);
  const body = JSON.stringify({
    model: input.model, instructions: input.instructions, input: [{ role: "user", content: contentParts(input.content) }],
    store: false, stream: true, tools: [],
    ...(options.reasoningEffort === undefined ? {} : { reasoning: { effort: options.reasoningEffort } }),
  });
  const response = await planFetch("/v1/responses", input.accessToken, input.signal, input.fetch, body);
  return collect(response, input.signal, input.maxOutputBytes);
}
