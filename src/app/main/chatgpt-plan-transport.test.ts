import { describe, expect, it, vi } from "vitest";
import { callPlanResponses, PlanTransportFault, validatePlanOptions, type PlanResponseInput } from "./chatgpt-plan-transport.js";
import { fetchPlanCatalog, parsePlanCatalog } from "./chatgpt-plan-catalog.js";

const token = "synthetic-secret-sentinel";
const signal = () => new AbortController().signal;
const settings = { thinking: { kind: "preset", level: "off" } as const, temperature: null, maxOutputTokens: null };
const event = (type: string, extra: object = {}) => "event: " + type + "\r\ndata: " + JSON.stringify({ type, ...extra }) + "\r\n\r\n";
const delta = (text: string) => event("response.output_text.delta", { delta: text });
const complete = (extra: object = {}) => event("response.completed", { response: { status: "completed", ...extra } });
const stream = (body: string) => new Response(body, { headers: { "content-type": "text/event-stream" } });
const request = (fetch: typeof globalThis.fetch, changes: Partial<PlanResponseInput> = {}): PlanResponseInput => ({
  accessToken: token, model: "account-model", instructions: "synthetic instructions", content: "synthetic answer",
  signal: signal(), options: validatePlanOptions(settings), maxOutputBytes: 1024, fetch, ...changes,
});
const catalog = (models: unknown[]) => ({ models });
const model = (slug: string, visibility = "list") => ({ slug, display_name: "Display " + slug, visibility });
const fakeFetch = (response: Response) => vi.fn<typeof fetch>().mockResolvedValue(response);

describe("ChatGPT plan catalog", () => {
  it("keeps the exact listed slugs and server order; ignores undeclared capability", () => {
    expect(parsePlanCatalog(catalog([model("z"), model("hidden", "hide"),
      { ...model("a"), input_modalities: ["image"], context_length: 9999, other: token }]))).toEqual([
      { id: "z", displayName: "Display z", ownedBy: null, contextLength: null, inputModalities: [], reportedThinkingLevelMap: null },
      { id: "a", displayName: "Display a", ownedBy: null, contextLength: null, inputModalities: [], reportedThinkingLevelMap: null },
    ]);
    expect(parsePlanCatalog(catalog([model("hidden", "hide")]))).toEqual([]);
  });
  it.each([{ data: [] }, catalog([model("x"), model("x")]), catalog([{ slug: "x", visibility: "list" }]),
    catalog([model("https:// bad")]), catalog([{ ...model("x"), display_name: "a\nsecret" }])])("rejects malformed catalog", (input) => {
    expect(() => parsePlanCatalog(input)).toThrow(PlanTransportFault);
  });
  it("uses only the fixed model origin and blocks echoed credentials", async () => {
    const fetch = fakeFetch(Response.json(catalog([model(token)])));
    await expect(fetchPlanCatalog({ accessToken: token, signal: signal(), fetch })).rejects.toMatchObject({ kind: "bad_response" });
    expect(fetch).toHaveBeenCalledExactlyOnceWith("https://api.openai.com/v1/models", expect.objectContaining({
      method: "GET", redirect: "error", credentials: "omit", headers: { Authorization: "Bearer " + token, Accept: "application/json" },
    }));
  });
});

describe("ChatGPT plan Responses", () => {
  it("sends only fixed-origin, tool-free options and ordered input; reports available usage", async () => {
    const fetch = fakeFetch(stream(delta("valid ") + delta("result") + complete({
      usage: { input_tokens: 9, output_tokens: 7, output_tokens_details: { reasoning_tokens: 2 } },
      output: [{ type: "reasoning" }, { type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: "valid result" }] }],
    })));
    const result = await callPlanResponses(request(fetch, { content: [
      { type: "text", text: "first" }, { type: "image", mimeType: "image/png", data: "AQID" }, { type: "text", text: "last" },
    ], options: validatePlanOptions({ ...settings, thinking: { kind: "preset", level: "high" } }) }));
    expect(result).toEqual({ text: "valid result", usage: { inputTokens: 9, outputTokens: 7, reasoningTokens: 2, cost: null } });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://api.openai.com/v1/responses");
    expect(init).toMatchObject({ method: "POST", redirect: "error", credentials: "omit", headers: { Authorization: "Bearer " + token } });
    expect(JSON.parse(init!.body as string)).toEqual({
      model: "account-model", instructions: "synthetic instructions", input: [{ role: "user", content: [
        { type: "input_text", text: "first" }, { type: "input_image", image_url: "data:image/png;base64,AQID", detail: "auto" },
        { type: "input_text", text: "last" },
      ] }], store: false, stream: true, tools: [], reasoning: { effort: "high" },
    });
  });
  it("rejects all configured temperature, output limits, and incompatible custom overrides before fetch", async () => {
    expect(() => validatePlanOptions({ ...settings, temperature: 0 })).toThrow(PlanTransportFault);
    expect(() => validatePlanOptions({ ...settings, maxOutputTokens: 1000 })).toThrow(PlanTransportFault);
    expect(() => validatePlanOptions({ ...settings, thinking: { kind: "preset", level: "high" }, temperature: 0 })).toThrow(PlanTransportFault);
    expect(() => validatePlanOptions({ ...settings, thinking: { kind: "custom", json: '{"reasoning":{"effort":"high"},"store":true}' } })).toThrow(PlanTransportFault);
    expect(() => validatePlanOptions({ ...settings, thinking: { kind: "preset", level: "max" } })).toThrow(PlanTransportFault);
    const fetch = fakeFetch(stream(complete()));
    await expect(callPlanResponses(request(fetch, { options: { reasoningEffort: "high", temperature: 0 } }))).rejects.toMatchObject({ kind: "unsupported" });
    await expect(callPlanResponses(request(fetch, { options: { maxOutputTokens: 1000 } }))).rejects.toMatchObject({ kind: "unsupported" });
    await expect(callPlanResponses(request(fetch, { options: { temperature: 0 } }))).rejects.toMatchObject({ kind: "unsupported" });
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([
    delta("looks valid"),
    delta("looks valid") + event("response.incomplete", { response: { status: "incomplete" } }),
    delta("looks valid") + event("response.failed", { response: { error: { code: "unknown", message: token } } }),
    delta("looks valid") + event("response.completed", { response: { status: "in_progress" } }),
    delta("looks valid") + complete() + event("response.failed", { response: {} }),
    delta("looks valid") + complete({ output: [{ type: "function_call" }] }),
    delta("looks valid") + complete({ output: [{ type: "message", role: "assistant", content: [{ type: "refusal", refusal: token }] }] }),
    delta("looks valid") + complete().trimEnd(),
    complete(),
  ])("never returns partial or invalid stream output", async (body) => {
    const fetch = fakeFetch(stream(body));
    await expect(callPlanResponses(request(fetch))).rejects.toMatchObject({ kind: "bad_response" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("validates a headerless plan stream rather than trusting or discarding its body", async () => {
    const headerless = (body: string) => new Response(new TextEncoder().encode(body));
    const metadata = event("response.metadata", { metadata: { note: "not output" } });
    const valid = delta("o") + metadata + delta("k") + complete();
    await expect(callPlanResponses(request(fakeFetch(headerless(valid))))).resolves.toEqual({ text: "ok", usage: null });
    for (const body of [delta("ok") + metadata, '{"status":"completed"}', "<html>unavailable</html>"]) {
      await expect(callPlanResponses(request(fakeFetch(headerless(body))))).rejects.toMatchObject({ reason: "missing_completion" });
    }
    await expect(callPlanResponses(request(fakeFetch(new Response(valid, { headers: { "content-type": "text/plain" } })))))
      .rejects.toMatchObject({ reason: "content_type" });
  });
  it("accepts fragmented UTF-8 and SSE line boundaries", async () => {
    const encoded = new TextEncoder().encode(delta("汉字") + complete());
    const fetch = fakeFetch(new Response(new ReadableStream<Uint8Array>({
      start(controller) { for (const byte of encoded) controller.enqueue(Uint8Array.of(byte)); controller.close(); },
    }), { headers: { "content-type": "text/event-stream" } }));
    await expect(callPlanResponses(request(fetch))).resolves.toEqual({ text: "汉字", usage: null });
  });
  const message = (id: string, texts: string[], phase?: "commentary" | "final_answer", status = "completed") => ({
    type: "message", role: "assistant", id, phase, status, content: texts.map(text => ({ type: "output_text", text })),
  });
  const itemEvent = (kind: "added" | "done", output_index: number, item: object) =>
    event("response.output_item." + kind, { output_index, item });
  const indexedDelta = (output_index: number, content_index: number, item_id: string, text: string) =>
    event("response.output_text.delta", { output_index, content_index, item_id, delta: text });
  const indexedDone = (output_index: number, content_index: number, item_id: string, text: string) =>
    event("response.output_text.done", { output_index, content_index, item_id, text });
  it("accepts queued, reasoning and indexed commentary then final-answer items on fragmented SSE", async () => {
    const commentary = message("comment", ["Progress"], "commentary");
    const final = message("answer", ['{"x":', '"汉字"}'], "final_answer");
    const reasoning = { id: "reason", type: "reasoning", summary: [] };
    const body = event("response.created") + event("response.queued") + event("response.in_progress") +
      itemEvent("added", 0, reasoning) + event("response.reasoning_summary_text.delta", { delta: "private" }) +
      itemEvent("done", 0, reasoning) +
      itemEvent("added", 1, message("comment", [], "commentary", "in_progress")) +
      indexedDelta(1, 0, "comment", "Progress") + itemEvent("done", 1, commentary) +
      itemEvent("added", 2, message("answer", [], "final_answer", "in_progress")) +
      event("response.content_part.added", { output_index: 2, content_index: 0, item_id: "answer", part: { type: "output_text", text: "" } }) +
      indexedDelta(2, 1, "answer", '"汉字"}') + indexedDelta(2, 0, "answer", '{"x":') +
      indexedDone(2, 1, "answer", '"汉字"}') + indexedDone(2, 0, "answer", '{"x":') +
      event("response.content_part.done", { output_index: 2, content_index: 0, item_id: "answer", part: { type: "output_text", text: '{"x":' } }) +
      itemEvent("done", 2, final) + complete({ output: [reasoning, commentary, final] });
    const encoded = new TextEncoder().encode(body);
    const fetch = fakeFetch(new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < encoded.length; i += 7) controller.enqueue(encoded.slice(i, i + 7));
        controller.close();
      },
    }), { headers: { "content-type": "text/event-stream; charset=utf-8" } }));
    await expect(callPlanResponses(request(fetch))).resolves.toEqual({ text: '{"x":"汉字"}', usage: null });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("accepts final-only output and ordinary unphased replies", async () => {
    const final = message("answer", ["first ", "second"], "final_answer");
    const scenarios = [
      complete({ output: [message("comment", ["progress"], "commentary"), final] }),
      itemEvent("done", 0, final) + complete(),
      indexedDone(0, 0, "answer", "first second") + complete(),
      event("response.queued") + delta("first second") + complete(),
      complete({ output: [message("ordinary", ["first ", "second"])] }),
    ];
    for (const body of scenarios) {
      const fetch = fakeFetch(stream(body));
      await expect(callPlanResponses(request(fetch))).resolves.toMatchObject({ text: "first second" });
      expect(fetch).toHaveBeenCalledTimes(1);
    }
  });
  it.each([
    [event("response.unknown", { detail: token }) + complete(), "unexpected_event"],
    [event("response.reasoning_unknown", { detail: token }) + complete(), "unexpected_event"],
    [delta("{}"), "missing_completion"],
    [delta("{}") + event("response.incomplete", { response: { status: "incomplete" } }), "terminal_status"],
    [delta("{}") + event("response.failed", { response: { error: { code: "unknown", message: token } } }), "terminal_status"],
    [delta("{}") + event("response.refusal.delta", { delta: token }), "refusal"],
    [indexedDelta(0, 0, "answer", "{}") + complete({ output: [message("answer", ["different"])] }), "final_text_mismatch"],
    [indexedDelta(0, 0, "answer", "{}") + complete({ output: [message("different", ["{}"])] }), "final_text_mismatch"],
    [indexedDelta(0, 1, "answer", "{}") + complete({ output: [message("answer", ["{}"])] }), "final_text_mismatch"],
    [delta("{}") + event("response.output_text.done", { text: "different" }) + complete(), "final_text_mismatch"],
    [complete({ output: [message("comment", ["{}"], "commentary")] }), "empty_output"],
    [complete({ output: [message("unknown-phase", ["unphased"]), message("answer", ["{}"], "final_answer")] }), "final_text_mismatch"],
    [event("response.content_part.added", { output_index: 0, content_index: 1, item_id: "answer", part: { type: "output_text", text: "" } }) +
      complete({ output: [message("answer", ["{}"])] }), "final_text_mismatch"],
    [itemEvent("added", 0, { type: "function_call", arguments: token }) + complete(), "unexpected_item"],
    [complete({ output: [message("answer", ["{}"]), { type: "function_call", arguments: token }] }), "unexpected_item"],
    [event("response.output_text.delta", { delta: token, output_index: -1, content_index: 0 }), "invalid_event"],
    [event("response.output_text.delta", { delta: "a".repeat(1025) }) + complete(), "output_limit"],
    [complete({ output: [message("answer", ["a".repeat(1025)])] }), "output_limit"],
  ])("reports bounded safe diagnostics and rejects invalid streams (%s)", async (body, reason) => {
    const fetch = fakeFetch(stream(body));
    try { await callPlanResponses(request(fetch)); throw new Error("unexpected success"); }
    catch (error) {
      expect(error).toMatchObject({ kind: "bad_response", stage: "stream", reason });
      expect(JSON.stringify(error)).not.toContain(token);
      expect(String(error)).not.toContain(token);
    }
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("distinguishes non-SSE content, bad UTF-8, and oversized event frames", async () => {
    const scenarios = [
      [Response.json({ private: token }), "content_type"],
      [new Response(Uint8Array.of(0xff), { headers: { "content-type": "text/event-stream" } }), "invalid_encoding"],
      [stream(event("response.queued", { private: "x".repeat(2 * 1024 * 1024) })), "output_limit"],
    ] as const;
    for (const [response, reason] of scenarios) {
      await expect(callPlanResponses(request(fakeFetch(response)))).rejects.toMatchObject({ kind: "bad_response", stage: "stream", reason });
    }
  });
  it("rejects text over byte limit", async () => {
    const fetch = fakeFetch(stream(delta("汉字") + complete()));
    await expect(callPlanResponses(request(fetch, { maxOutputBytes: 5 }))).rejects.toMatchObject({ kind: "bad_response" });
  });
  it("never follows redirects or retries", async () => {
    const fetch = fakeFetch(new Response(null, { status: 302, headers: { Location: "https://example.invalid/" } }));
    await expect(callPlanResponses(request(fetch))).rejects.toMatchObject({ kind: "unsupported" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each([
    [429, "subscription_sharing_usage_limit_exceeded", "allowance", undefined],
    [429, "rate_limit_exceeded", "rate_limited", 3000],
    [403, "subscription_sharing_user_not_eligible", "entitlement", undefined],
    [401, "subscription_sharing_invalid_user", "permission", undefined],
    [403, "chatpass_v2_scope_not_authorized", "permission", undefined],
    [400, "subscription_sharing_unsupported_capability", "unsupported", undefined],
    [404, "model_not_found", "model", undefined],
    [503, "subscription_sharing_usage_unavailable", "server", 3000],
  ] as const)("classifies safe HTTP errors without body leakage", async (status, code, kind, retryAfterMs) => {
    const fetch = fakeFetch(Response.json({ error: { code, message: token } }, { status, headers: { "retry-after": "3" } }));
    try { await callPlanResponses(request(fetch)); throw new Error("unexpected success"); }
    catch (cause) {
      expect(cause).toMatchObject({ kind, status, retryAfterMs, stage: "http" });
      expect(String(cause)).not.toContain(token);
      expect(JSON.stringify(cause)).not.toContain(token);
    }
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("preserves a known SSE quota failure", async () => {
    const fetch = fakeFetch(stream(delta("partial") + event("response.failed", { response: { error: { code: "subscription_sharing_usage_limit_exceeded", message: token } } })));
    await expect(callPlanResponses(request(fetch))).rejects.toMatchObject({ kind: "allowance" });
  });
  it("cancels an open body and prevents dispatch on a pre-aborted request", async () => {
    const abort = new AbortController();
    const cancel = vi.fn();
    const fetch = fakeFetch(new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new TextEncoder().encode(delta("partial"))); },
      cancel,
    }), { headers: { "content-type": "text/event-stream" } }));
    const pending = callPlanResponses(request(fetch, { signal: abort.signal }));
    await new Promise(resolve => setImmediate(resolve));
    abort.abort();
    await expect(pending).rejects.toMatchObject({ kind: "interrupted" });
    expect(cancel).toHaveBeenCalledTimes(1);
    await expect(callPlanResponses(request(fetch, { signal: abort.signal }))).rejects.toMatchObject({ kind: "interrupted" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
