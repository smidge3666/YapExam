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
  it("accepts fragmented UTF-8 and SSE line boundaries", async () => {
    const encoded = new TextEncoder().encode(delta("汉字") + complete());
    const fetch = fakeFetch(new Response(new ReadableStream<Uint8Array>({
      start(controller) { for (const byte of encoded) controller.enqueue(Uint8Array.of(byte)); controller.close(); },
    }), { headers: { "content-type": "text/event-stream" } }));
    await expect(callPlanResponses(request(fetch))).resolves.toEqual({ text: "汉字", usage: null });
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
      expect(cause).toMatchObject({ kind, status, retryAfterMs });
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
