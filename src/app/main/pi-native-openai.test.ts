import { describe, expect, it, vi } from "vitest";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { callNativeOpenAI, type NativeResponsesInput } from "./pi-native-transport.js";
import { createPageModelCaller, type PageModelTarget } from "./analysis/page-model-caller.js";
import { classifyModelFailure } from "./analysis/page-errors.js";
import { createRoleChatCaller, type RoleChatDeps } from "./voice/formatter-caller.js";
import { appPaths } from "./paths.js";
import type { RoleRoutingTable } from "@shared/types.js";

const model = openaiProvider().getModels().find(m => m.api === "openai-responses" && m.input.includes("image") && getSupportedThinkingLevels(m).includes("off"))!;
const key = "sk-synthetic-native-openai";
const input = (content: NativeResponsesInput["content"] = "synthetic text"): NativeResponsesInput => ({
  model: model.id, instructions: "synthetic instructions", content, thinking: "off", maxOutputTokens: 128, temperature: null,
  signal: new AbortController().signal, maxOutputBytes: 4096,
});
const event = (type: string, value: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...value })}\n\n`;
const image = { type: "image" as const, mimeType: "image/png", data: "AQ==" };
const parts = [{ type: "text" as const, text: "synthetic text" }, image];
const stream = (mode = "ok") => {
  const item = { id: "synthetic-message", type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: mode === "echo" ? key : "synthetic answer", annotations: [] }] };
  return new Response(event("response.output_item.added", { output_index: 0, item: { ...item, status: "in_progress", content: [] } }) +
    event("response.output_item.done", { output_index: 0, item }) + (mode === "partial" ? "" : event("response.completed", { response: {
      id: "synthetic-response", model: mode === "substitute" ? "other-model" : model.id, status: "completed", output: [item],
      usage: mode === "missing-usage" ? undefined : { input_tokens: 20, output_tokens: 5, total_tokens: 25 },
    } })), { headers: { "content-type": "text/event-stream" } });
};

describe("native OpenAI Responses API key boundary (offline)", () => {
  it("sends explicit image content and text to the exact endpoint once and admits before dispatch", async () => {
    const before = vi.fn(async () => {});
    const fetcher = vi.fn<typeof fetch>(async (url, init) => {
      const req = new Request(url, init);
      expect(req.url).toBe("https://api.openai.com/v1/responses");
      expect(req.redirect).toBe("error");
      expect(req.headers.get("authorization")).toBe(`Bearer ${key}`);
      const body = await req.json() as Record<string, unknown>;
      expect(body).toMatchObject({ model: model.id, stream: true, store: false, max_output_tokens: 128 });
      expect(body).not.toHaveProperty("tools");
      expect(JSON.stringify(body.input)).toContain("data:image/png;base64,AQ==");
      expect(JSON.stringify(body.input)).toContain("synthetic instructions");
      expect(JSON.stringify(body.input)).toContain("synthetic text");
      expect(before).toHaveBeenCalledTimes(1);
      return stream();
    });
    await expect(callNativeOpenAI(key, input(parts), before, fetcher)).resolves.toEqual({ text: "synthetic answer", usage: { inputTokens: 20, outputTokens: 5, reasoningTokens: 0, cost: null } });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each(["partial", "echo", "substitute", "missing-usage"])("refuses %s without replay or secret disclosure", async mode => {
    const fetcher = vi.fn<typeof fetch>(async () => stream(mode));
    await expect(callNativeOpenAI(key, input(), undefined, fetcher)).rejects.toMatchObject({ kind: "response", message: "response" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([401, 403, 404, 429, 503, 307])("fails closed on HTTP %i", async status => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(key, { status, headers: { location: "https://example.invalid", "x-should-retry": "true" } }));
    await expect(callNativeOpenAI(key, input(), undefined, fetcher)).rejects.toMatchObject({ kind: [401, 403, 404, 307].includes(status) ? "route" : "response" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("refuses OAuth-like keys, cancelled calls, and active QA campaigns before network", async () => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(callNativeOpenAI("synthetic-oauth-token", input(), undefined, fetcher)).rejects.toMatchObject({ kind: "route" });
    await expect(callNativeOpenAI(key, { ...input(), signal: AbortSignal.abort() }, undefined, fetcher)).rejects.toMatchObject({ kind: "interrupted" });
    vi.stubEnv("YAPEXAM_QA_BUDGET_FILE", "/synthetic-unused");
    try { await expect(callNativeOpenAI(key, input(), undefined, fetcher)).rejects.toMatchObject({ kind: "route" }); }
    finally { vi.unstubAllEnvs(); }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("routes a page and manual repair with image evidence and refuses uncertain transport replay", async () => {
    const legacy = vi.fn(async () => "legacy");
    const target: PageModelTarget = { kind: "pi-native", upstreamId: "openai", providerId: "native", modelId: model.id,
      thinking: "off", inputModalities: ["text", "image"], contextLength: model.contextWindow, temperature: null, maxOutputTokens: 128 };
    const bitmap = { bytes: Uint8Array.of(1), mimeType: "image/png", pixelWidth: 1, pixelHeight: 1 };
    const fetcher = vi.fn<typeof fetch>(async () => stream());
    const dispatch = vi.fn<NonNullable<RoleChatDeps["dispatchNative"]>>(async (id, request, before) => {
      expect(id).toBe("native"); expect(request.content).toEqual(expect.arrayContaining([image]));
      return callNativeOpenAI(key, request, before, fetcher);
    });
    const caller = createPageModelCaller(legacy, undefined, dispatch);
    const page = { promptText: "synthetic instructions", image: bitmap, slot: "question" as const, pageNumber: 1, signal: new AbortController().signal, timeoutMs: 5000, slowWarnMs: 1000 };
    expect(await caller.call(target, page)).toMatchObject({ text: "synthetic answer", stopReason: "stop" });
    expect(await caller.call(target, { ...page, manualQuestion: { question: [{ pageNumber: 1, image: bitmap }], stimulus: [] } })).toMatchObject({ stopReason: "stop" });
    fetcher.mockImplementationOnce(async () => stream("partial"));
    const reply = await caller.call(target, page);
    expect(classifyModelFailure({ ...reply, thrown: null, aborted: false })).toMatchObject({ retryable: false });
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(legacy).not.toHaveBeenCalled();
  });

  it.each(["formatter", "grader", "vision"] as const)("dispatches %s with the exact admitted native model", async role => {
    const global: RoleRoutingTable = { [role]: { model: { providerId: "native", modelId: model.id }, thinking: { kind: "preset", level: "off" }, temperature: null, maxOutputTokens: 128 } };
    const credential = vi.fn(async () => "legacy");
    const fetcher = vi.fn<typeof fetch>(async () => stream());
    const dispatchNative = vi.fn<NonNullable<RoleChatDeps["dispatchNative"]>>(async (id, request, before) => {
      expect(id).toBe("native");
      return callNativeOpenAI(key, request, before, fetcher);
    });
    const deps: RoleChatDeps = { paths: appPaths("/unused"), resourcesDir: "/unused", global: () => global, subject: async () => ({ roleOverrides: {} }),
      provider: id => ({ id, kind: "pi-native", upstreamId: "openai", connectionState: "connected", models: [{ id: model.id, contextLength: model.contextWindow, maxOutputTokens: model.maxTokens, metadataSource: "pi", inputModalities: model.input, thinkingLevels: getSupportedThinkingLevels(model) }] }), credential, dispatchNative };
    const receipt = vi.fn(async () => {});
    const result = await createRoleChatCaller(deps, role)("subject", role === "vision" ? parts : "synthetic text", new AbortController().signal, vi.fn(),
      { role: role === "vision" ? "grader" : role, text: "synthetic instructions", promptHash: "synthetic-hash", source: "bundled", path: "/unused" }, receipt);
    expect(result).toBe("synthetic answer");
    expect(credential).not.toHaveBeenCalled(); expect(receipt).toHaveBeenCalledTimes(1); expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
