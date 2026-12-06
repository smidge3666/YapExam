import type { ImageContent, TextContent } from "@earendil-works/pi-ai";
import type { ThinkingLevelMap, ThinkingSetting } from "@shared/types.js";

export type PlanTransportKind = "permission" | "entitlement" | "allowance" | "rate_limited" |
  "unsupported" | "model" | "interrupted" | "timeout" | "network" | "server" | "bad_response" | "route";
export type PlanFailureStage = "pre_dispatch" | "http" | "stream";
export type PlanFailureReason = "content_type" | "invalid_encoding" | "invalid_event" | "unexpected_event" |
  "unexpected_item" | "missing_completion" | "terminal_status" | "refusal" | "output_limit" |
  "final_text_mismatch" | "empty_output" | "body_unavailable";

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
  bad_response: "ChatGPT returned an invalid or incomplete response. Retry the failed operation; if it persists, check the connection and logs.",
  route: "Select an available ChatGPT model and compatible request settings.",
};
export class PlanTransportFault extends Error {
  constructor(readonly kind: PlanTransportKind, readonly status?: number, readonly retryAfterMs?: number,
    readonly stage: PlanFailureStage = status === undefined ? "pre_dispatch" : "http", readonly reason?: PlanFailureReason) {
    super(messages[kind]); this.name = "PlanTransportFault";
  }
}

const fail = (kind: PlanTransportKind = "bad_response"): never => { throw new PlanTransportFault(kind); };
const streamFail = (reason: PlanFailureReason): never => { throw new PlanTransportFault("bad_response", undefined, undefined, "stream", reason); };
export function planRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
export function planAbort(signal: AbortSignal, stage: PlanFailureStage = "pre_dispatch"): void {
  if (signal.aborted) throw new PlanTransportFault(signal.reason instanceof DOMException && signal.reason.name === "TimeoutError" ? "timeout" : "interrupted",
    undefined, undefined, stage);
}
export function planCause(cause: unknown, signal: AbortSignal, stage: PlanFailureStage = "pre_dispatch"): never {
  planAbort(signal, stage);
  if (cause instanceof PlanTransportFault) throw cause;
  throw new PlanTransportFault("network", undefined, undefined, stage);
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
    planAbort(signal, "http");
    if (response.redirected || response.status >= 300 && response.status < 400 ||
      response.url && response.url !== API_ORIGIN + path) {
      void response.body?.cancel().catch(() => {});
      throw new PlanTransportFault("unsupported", response.status, undefined, "http");
    }
    if (!response.ok) {
      let error: unknown;
      try { error = JSON.parse(await readPlanBody(response, signal, HTTP_ERROR_BYTES)); } catch { planAbort(signal, "http"); }
      throw responseFault(error, response.status, retryDelay(response.headers.get("retry-after")));
    }
    return response;
  } catch (cause) { return planCause(cause, signal, "http"); }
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
  return new PlanTransportFault(kind, status, kind === "rate_limited" || kind === "server" ? retryAfterMs : undefined,
    status === undefined ? "stream" : "http", status === undefined ? "terminal_status" : undefined);
}

/** Bound bytes even when Content-Length is absent or misleading. */
async function* bodyChunks(response: Response, signal: AbortSignal, limit: number, streaming = false): AsyncGenerator<Uint8Array> {
  if (!response.body) streaming ? streamFail("body_unavailable") : fail();
  const reader = response.body!.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  let total = 0, finished = false;
  try {
    planAbort(signal, streaming ? "stream" : "http");
    while (true) {
      const result = await reader.read();
      planAbort(signal, streaming ? "stream" : "http");
      if (result.done) { finished = true; return; }
      total += result.value.byteLength;
      if (total > limit) streaming ? streamFail("output_limit") : fail();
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
    if (cause instanceof TypeError) { planAbort(signal, "http"); throw new PlanTransportFault("bad_response", undefined, undefined, "http", "invalid_encoding"); }
    return planCause(cause, signal, "http");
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

type Phase = "commentary" | "final_answer" | undefined;
type OutputItem = { type: "reasoning" | "message"; id?: string; phase?: Phase; parts: string[] };
type TextPart = { deltas: string[]; initial?: string; final?: string; itemId?: string };
type StreamItem = { added?: OutputItem; done?: OutputItem; parts: Map<number, TextPart> };

function outputItem(value: unknown, terminal: boolean): OutputItem {
  const item = planRecord(value);
  if (item?.type === "reasoning") return { type: "reasoning", id: typeof item.id === "string" ? item.id : undefined, parts: [] };
  if (item?.type !== "message" || item.role !== "assistant" || !Array.isArray(item.content) ||
      terminal && item.status !== undefined && item.status !== "completed" ||
      item.phase != null && item.phase !== "commentary" && item.phase !== "final_answer") {
    return streamFail("unexpected_item");
  }
  const parts = item.content.map((part: unknown) => {
    const p = planRecord(part);
    if (p?.type === "refusal") return streamFail("refusal");
    if (p?.type !== "output_text" || typeof p.text !== "string") return streamFail("unexpected_item");
    return p.text;
  });
  return { type: "message", id: typeof item.id === "string" ? item.id : undefined, phase: item.phase ?? undefined, parts };
}

const index = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return streamFail("invalid_event");
  return value;
};
const reasoningEvents = new Set([
  "response.reasoning_summary_part.added", "response.reasoning_summary_part.done",
  "response.reasoning_summary_text.delta", "response.reasoning_summary_text.done",
  "response.reasoning_text.delta", "response.reasoning_text.done",
]);
const streamedText = (part: TextPart): string => (part.initial ?? "") + part.deltas.join("");

function assembleOutput(output: unknown, items: Map<number, StreamItem>, legacy: TextPart | undefined, maxBytes: number): string {
  const finalItems = new Map<number, OutputItem>();
  if (output !== undefined) {
    if (!Array.isArray(output)) return streamFail("unexpected_item");
    output.forEach((item, i) => finalItems.set(i, outputItem(item, true)));
  } else {
    // Preserve minimal unphased streams, but an advertised output item must
    // be completed or independently represented in the terminal response.
    for (const [i, item] of items) {
      if (item.done) finalItems.set(i, item.done);
      else if (item.added) return streamFail("missing_completion");
      else {
        const parts: string[] = [];
        for (const [partIndex, part] of [...item.parts].sort(([a], [b]) => a - b)) {
          if (partIndex !== parts.length) return streamFail("final_text_mismatch");
          if (part.final === undefined && !part.deltas.length) return streamFail("missing_completion");
          parts.push(part.final ?? streamedText(part));
        }
        const ids = new Set([...item.parts.values()].map(part => part.itemId).filter(id => id !== undefined));
        if (ids.size > 1) return streamFail("final_text_mismatch");
        finalItems.set(i, { type: "message", id: [...ids][0], parts });
      }
    }
  }
  const messages = [...finalItems].sort(([a], [b]) => a - b).map(([, item]) => item).filter(item => item.type === "message");
  if (legacy) {
    if (legacy.final === undefined && !legacy.deltas.length && output === undefined) return streamFail("missing_completion");
    const text = legacy.final ?? streamedText(legacy);
    if (items.size) return streamFail("invalid_event");
    if (output === undefined) messages.push({ type: "message", parts: [text] });
    else if (messages.length !== 1 || messages[0]!.parts.length !== 1 || messages[0]!.parts[0] !== text) {
      return streamFail("final_text_mismatch");
    }
  }
  for (const [i, item] of items) {
    const final = finalItems.get(i);
    if (!final) return streamFail("final_text_mismatch");
    for (const snapshot of [item.added, item.done]) {
      if (snapshot && (snapshot.type !== final.type || snapshot.id !== undefined && snapshot.id !== final.id ||
          snapshot.phase !== undefined && snapshot.phase !== final.phase)) return streamFail("final_text_mismatch");
    }
    if (item.added?.parts.some((part, j) => final.parts[j] === undefined || !final.parts[j]!.startsWith(part))) return streamFail("final_text_mismatch");
    if (item.done && JSON.stringify(item.done.parts) !== JSON.stringify(final.parts)) return streamFail("final_text_mismatch");
    for (const [j, part] of item.parts) {
      const text = final.parts[j];
      if (text === undefined || part.itemId !== undefined && part.itemId !== final.id ||
          part.final !== undefined && text !== part.final || part.deltas.length && text !== streamedText(part) ||
          part.initial !== undefined && !text.startsWith(part.initial)) {
        return streamFail("final_text_mismatch");
      }
    }
  }
  const phased = messages.some(message => message.phase === "final_answer");
  // A mixed unphased/final stream cannot identify the unphased text as
  // commentary; fail rather than silently discard potentially required text.
  if (phased && messages.some(message => message.phase === undefined && message.parts.some(part => part.trim()))) {
    return streamFail("final_text_mismatch");
  }
  let bytes = 0, text = "";
  for (const item of messages) {
    for (const part of item.parts) {
      bytes += Buffer.byteLength(part);
      if (bytes > maxBytes) return streamFail("output_limit");
      if (item.phase === "final_answer" || item.phase === undefined && !phased) text += part;
    }
  }
  if (!text.trim()) return streamFail("empty_output");
  return text.trim();
}

async function collect(response: Response, signal: AbortSignal, maxBytes: number): Promise<PlanResponse> {
  // The plan endpoint can omit this header on a valid SSE response. A missing
  // label still requires the same bounded parser and successful terminal event.
  const mediaType = response.headers.get("content-type");
  if (mediaType !== null && !/^text\/event-stream(?:\s*;|$)/i.test(mediaType)) {
    void response.body?.cancel().catch(() => {}); streamFail("content_type");
  }
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "", eventName = "", data: string[] = [], eventBytes = 0, bytes = 0;
  const items = new Map<number, StreamItem>();
  let legacy: TextPart | undefined;
  function itemAt(i: number): StreamItem {
    if (!items.has(i)) items.set(i, { parts: new Map() });
    return items.get(i)!;
  }
  function partAt(parsed: Record<string, unknown>): TextPart {
    if (parsed.output_index === undefined && parsed.content_index === undefined && parsed.item_id === undefined) {
      return legacy ??= { deltas: [] };
    }
    const item = itemAt(index(parsed.output_index));
    if (item.done) return streamFail("invalid_event");
    const j = index(parsed.content_index);
    if (!item.parts.has(j)) item.parts.set(j, { deltas: [] });
    const part = item.parts.get(j)!;
    if (parsed.item_id !== undefined) {
      if (typeof parsed.item_id !== "string" || part.itemId !== undefined && part.itemId !== parsed.item_id) return streamFail("invalid_event");
      part.itemId = parsed.item_id;
    }
    return part;
  }
  function setFinal(part: TextPart, value: unknown): void {
    if (typeof value !== "string") return streamFail("invalid_event");
    if (part.final !== undefined && part.final !== value || part.deltas.length && streamedText(part) !== value ||
        part.initial !== undefined && !value.startsWith(part.initial)) return streamFail("final_text_mismatch");
    if (Buffer.byteLength(value) > maxBytes) return streamFail("output_limit");
    part.final = value;
  }
  let completed: PlanResponse | undefined, done = false;
  function event(): void {
    const raw = data.join("\n");
    const name = eventName;
    eventName = ""; data = []; eventBytes = 0;
    if (!raw) return;
    if (raw === "[DONE]") {
      if (!completed || done) streamFail("missing_completion");
      done = true; return;
    }
    if (done || completed) streamFail("terminal_status");
    let parsed: Record<string, unknown> | null;
    try { parsed = planRecord(JSON.parse(raw)); } catch { return streamFail("invalid_event"); }
    if (!parsed || typeof parsed.type !== "string" || name && name !== parsed.type) return streamFail("invalid_event");
    const type = parsed.type;
    const terminal = planRecord(parsed.response);
    if (type === "error" || type === "response.failed") throw responseFault(type === "error" ? parsed : terminal);
    if (type === "response.incomplete" || type === "response.cancelled") streamFail("terminal_status");
    if (type === "response.refusal.delta" || type === "response.refusal.done") streamFail("refusal");
    if (type === "response.output_text.delta") {
      if (typeof parsed.delta !== "string") streamFail("invalid_event");
      const delta = parsed.delta as string;
      bytes += Buffer.byteLength(delta);
      if (bytes > maxBytes) streamFail("output_limit");
      const part = partAt(parsed);
      if (part.final !== undefined) streamFail("invalid_event");
      part.deltas.push(delta);
    } else if (type === "response.output_text.done") {
      setFinal(partAt(parsed), parsed.text);
    } else if (type === "response.output_item.added" || type === "response.output_item.done") {
      const item = outputItem(parsed.item, type === "response.output_item.done");
      const state = itemAt(index(parsed.output_index));
      if (type === "response.output_item.added") {
        if (state.added || state.done) streamFail("invalid_event");
        state.added = item;
      } else {
        if (state.done) streamFail("invalid_event");
        state.done = item;
      }
    } else if (type === "response.content_part.added" || type === "response.content_part.done") {
      const part = planRecord(parsed.part);
      if (part?.type === "refusal") streamFail("refusal");
      if (part?.type !== "output_text") streamFail("unexpected_item");
      const state = partAt(parsed);
      if (type === "response.content_part.done") setFinal(state, part!.text);
      else {
        if (typeof part!.text !== "string" || state.initial !== undefined || state.final !== undefined || state.deltas.length) return streamFail("invalid_event");
        if (Buffer.byteLength(part!.text as string) > maxBytes) return streamFail("output_limit");
        state.initial = part!.text as string;
      }
    } else if (type === "response.completed") {
      if (terminal?.status !== "completed" || terminal.error != null || terminal.incomplete_details != null) streamFail("terminal_status");
      const text = assembleOutput(terminal!.output, items, legacy, maxBytes);
      completed = { text, usage: usageFrom(terminal!.usage) };
    } else if (type !== "response.created" && type !== "response.in_progress" && type !== "response.queued" &&
        type !== "response.metadata" && type !== "response.output_text.annotation.added" && !reasoningEvents.has(type)) {
      streamFail("unexpected_event");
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
      if (eventBytes > EVENT_BYTES) streamFail("output_limit");
      if (line.startsWith(":")) continue;
      const colon = line.indexOf(":");
      const field = colon === -1 ? line : line.slice(0, colon);
      const value = colon === -1 ? "" : line.slice(colon + 1).replace(/^ /, "");
      if (field === "data") data.push(value);
      else if (field === "event") eventName = value;
    }
    if (Buffer.byteLength(buffer) + eventBytes > EVENT_BYTES) streamFail("output_limit");
  }
  try {
    for await (const chunk of bodyChunks(response, signal, STREAM_BYTES, true)) {
      buffer += decoder.decode(chunk, { stream: true }); lines();
    }
    buffer += decoder.decode(); lines(true);
    // A truncated event is never considered a terminal completion.
    if (buffer || data.length || eventName || !completed) streamFail("missing_completion");
    planAbort(signal, "stream");
    return completed!;
  } catch (cause) {
    if (cause instanceof TypeError) { planAbort(signal, "stream"); streamFail("invalid_encoding"); }
    return planCause(cause, signal, "stream");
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
