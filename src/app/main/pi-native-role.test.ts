import { describe, expect, it, vi } from "vitest";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";
import type { RoleRoutingTable } from "@shared/types.js";
import { appPaths } from "./paths.js";
import { createRoleChatCaller, type RoleChatDeps } from "./voice/formatter-caller.js";
import { createPageModelCaller, type PageModelTarget } from "./analysis/page-model-caller.js";
import { classifyModelFailure } from "./analysis/page-errors.js";
import { callNativeFormatter, type NativeFormatterInput } from "./pi-native-transport.js";

describe("unavailable native role routes", () => {
  it.each(["formatter", "grader"] as const)("refuses %s before reading any credential or dispatching", async role => {
    const id = "native-connection";
    const routing: RoleRoutingTable = { [role]: { model: { providerId: id, modelId: "example" }, thinking: { kind: "preset", level: "off" }, temperature: null, maxOutputTokens: null } };
    const credential = vi.fn(async () => "synthetic-key");
    const dispatchPlan = vi.fn(async () => { throw Error("unexpected Plan dispatch"); });
    const fetcher = vi.fn<typeof fetch>();
    const deps: RoleChatDeps = { paths: appPaths("/unused"), resourcesDir: "/unused", global: () => routing,
      subject: async () => ({ roleOverrides: {} }), provider: selected => selected === id ? {
        kind: "pi-native", id, upstreamId: "openrouter", connectionState: "connected",
      } : undefined, credential, dispatchPlan, fetch: fetcher };
    const report = vi.fn(), receipt = vi.fn();
    await expect(createRoleChatCaller(deps, role)("subject", "synthetic", new AbortController().signal, report, undefined, receipt)).rejects.toMatchObject({ kind: "route" });
    expect(credential).not.toHaveBeenCalled();
    expect(dispatchPlan).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
    expect(receipt).not.toHaveBeenCalled();
  });

  it("refuses Vision and repair without legacy key resolution or retry", async () => {
    const target: PageModelTarget = { kind: "pi-native", upstreamId: "openrouter", providerId: "native-connection", modelId: "example", inputModalities: ["image"], contextLength: null, thinking: "off", maxOutputTokens: null, temperature: null };
    const credential = vi.fn(async () => "synthetic-key");
    const dispatch = vi.fn(async () => { throw Error("unexpected Plan dispatch"); });
    const caller = createPageModelCaller(credential, dispatch);
    const image = { bytes: Uint8Array.of(1), mimeType: "image/png", pixelWidth: 1, pixelHeight: 1 };
    const reply = await caller.call(target, { promptText: "synthetic", image, slot: "scheme", pageNumber: 1,
      manualScheme: { unitId: "1", questionText: "test", pages: [1], images: [image] },
      signal: new AbortController().signal, timeoutMs: 100, slowWarnMs: 50 });
    expect(classifyModelFailure({ ...reply, thrown: null, aborted: false })).toMatchObject({ code: "missing_model", retryable: false });
    expect(credential).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });
});

describe("pinned OpenRouter native transport (isolated SDK probe, no account)", () => {
  it.each([200, 429, 503])("uses the selected model and exact endpoint once for HTTP %i", async status => {
    const provider = openrouterProvider();
    const model = provider.getModels().find(candidate => candidate.api === "openai-completions" && candidate.baseUrl === "https://openrouter.ai/api/v1")!;
    expect(model).toBeDefined();
    const captured = vi.fn<typeof fetch>(async (input, init) => {
      const request = new Request(input, init);
      expect(request.url).toBe("https://openrouter.ai/api/v1/chat/completions");
      expect(request.method).toBe("POST");
      expect(request.redirect).toBe("error");
      expect(request.headers.get("authorization")).toBe("Bearer synthetic-sdk-key");
      const body = await request.json() as Record<string, unknown>;
      expect(body).toMatchObject({ model: model.id, stream: true, provider: { allow_fallbacks: false } });
      expect(JSON.stringify(body.messages)).toContain("synthetic instructions");
      expect(JSON.stringify(body.messages)).toContain("synthetic text");
      if (status !== 200) return Response.json({ error: { message: "synthetic failure" } }, { status, headers: { "retry-after": "0", "x-should-retry": "true" } });
      const event = (delta: object, finish: string | null) => `data: ${JSON.stringify({ id: "synthetic", object: "chat.completion.chunk", created: 1, model: model.id, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
      return new Response(event({ role: "assistant", content: "normalized" }, null) + event({}, "stop") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
    });
    const input: NativeFormatterInput = { model: model.id, instructions: "synthetic instructions", content: "synthetic text", thinking: "off", maxOutputTokens: 32, temperature: null, signal: new AbortController().signal, maxOutputBytes: 4096 };
    const before = vi.fn(async () => {});
    const result = callNativeFormatter("synthetic-sdk-key", input, before, captured);
    if (status === 200) await expect(result).resolves.toMatchObject({ text: "normalized" });
    else await expect(result).rejects.toMatchObject({ kind: "response" });
    expect(captured).toHaveBeenCalledTimes(1);
    expect(before).toHaveBeenCalledTimes(1);
  });
  it.each(["missing-terminal", "credential-echo", "redirect"])("rejects %s with a safe failure and no fallback", async mode => {
    const model = openrouterProvider().getModels().find(candidate => candidate.api === "openai-completions" && candidate.baseUrl === "https://openrouter.ai/api/v1" && !candidate.id.startsWith("openrouter/"))!;
    const key = "synthetic-secret-sentinel";
    const captured = vi.fn<typeof fetch>(async () => {
      if (mode === "redirect") return new Response(null, { status: 307, headers: { location: "https://example.invalid" } });
      const event = (delta: object, finish: string | null) => `data: ${JSON.stringify({ id: "synthetic", object: "chat.completion.chunk", created: 1, model: model.id, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
      return new Response(event({ role: "assistant", content: mode === "credential-echo" ? key : "normalized" }, null) + event({}, "stop") + (mode === "missing-terminal" ? "" : "data: [DONE]\n\n"), { headers: { "content-type": "text/event-stream" } });
    });
    const input: NativeFormatterInput = { model: model.id, instructions: "synthetic instructions", content: "synthetic text", thinking: "off", maxOutputTokens: 32, temperature: null, signal: new AbortController().signal, maxOutputBytes: 4096 };
    await expect(callNativeFormatter(key, input, undefined, captured)).rejects.toMatchObject({ kind: mode === "redirect" ? "route" : "response", message: mode === "redirect" ? "route" : "response" });
    expect(captured).toHaveBeenCalledTimes(1);
  });
  it("dispatches Formatter only through the selected native connection and logs safe provenance", async () => {
    const id = "native-connection";
    const model = openrouterProvider().getModels().find(candidate => candidate.api === "openai-completions" && candidate.baseUrl === "https://openrouter.ai/api/v1" && !candidate.id.startsWith("openrouter/"))!;
    const routing: RoleRoutingTable = { formatter: { model: { providerId: id, modelId: model.id }, thinking: { kind: "preset", level: "off" }, temperature: null, maxOutputTokens: 32 } };
    const credential = vi.fn(async () => "legacy-secret");
    const dispatchPlan = vi.fn(async () => { throw Error("unexpected Plan dispatch"); });
    const key = "synthetic-secret-sentinel";
    const report = vi.fn(), receipt = vi.fn(async () => {});
    const event = (delta: object, finish: string | null) => `data: ${JSON.stringify({ id: "synthetic", object: "chat.completion.chunk", created: 1, model: model.id, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
    const captured = vi.fn<typeof fetch>(async () => {
      expect(receipt).toHaveBeenCalledTimes(1);
      expect(report).toHaveBeenCalledWith("start", expect.objectContaining({ providerId: id, promptHash: "synthetic-hash" }));
      return new Response(event({ role: "assistant", content: "normalized" }, null) + event({}, "stop") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
    });
    const deps: RoleChatDeps = { paths: appPaths("/unused"), resourcesDir: "/unused", global: () => routing,
      subject: async () => ({ roleOverrides: {} }), provider: selected => selected === id ? { kind: "pi-native", id, upstreamId: "openrouter", connectionState: "connected" } : undefined,
      credential, dispatchPlan, dispatchNative: async (selected, input, before) => { expect(selected).toBe(id); return callNativeFormatter(key, input, before, captured); } };
    await expect(createRoleChatCaller(deps, "formatter")("subject", "synthetic text", new AbortController().signal, report,
      { role: "formatter", text: "synthetic instructions", promptHash: "synthetic-hash", source: "bundled", path: "/unused" }, receipt)).resolves.toBe("normalized");
    expect(captured).toHaveBeenCalledTimes(1);
    expect(credential).not.toHaveBeenCalled();
    expect(dispatchPlan).not.toHaveBeenCalled();
    expect(JSON.stringify(report.mock.calls)).not.toContain(key);
  });
});
