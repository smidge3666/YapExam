import { describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ChatGPTPlanStatus, RoleRoutingTable } from "@shared/types.js";
import { E } from "@shared/errors.js";
import { appPaths, chatGPTPlanCatalogFile } from "./paths.js";
import { trackTempDir } from "./test-support/temp-dirs.js";
import { ChatGPTPlanService, type PlanAuthBoundary } from "./chatgpt-plan-service.js";
import { PlanTransportFault } from "./chatgpt-plan-transport.js";
import { createFormatterCaller, createRoleChatCaller, type RoleChatDeps } from "./voice/formatter-caller.js";

const id = "1".repeat(32), otherId = "2".repeat(32), secret = "synthetic-resource-token";
const catalog = { models: [{ slug: "listed", display_name: "Listed model", visibility: "list" }, { slug: "hidden", display_name: "Hidden", visibility: "hidden" }] };
const event = (type: string, fields: object) => `data: ${JSON.stringify({ type, ...fields })}\n\n`;
const stream = (text: string, complete = true) => new Response(event("response.output_text.delta", { delta: text }) +
  (complete ? event("response.completed", { response: { status: "completed", usage: { input_tokens: 5, output_tokens: 3 } } }) : ""), { headers: { "content-type": "text/event-stream" } });

class FakeAuth implements PlanAuthBoundary {
  state: ChatGPTPlanStatus = { providerId: null, state: "disconnected" };
  controller = new AbortController();
  generation = 0;
  async initialize() {}
  summary() { return this.state; }
  async connect() { this.state = { providerId: this.state.providerId ?? id, state: "connected" }; }
  cancel() {}
  dispose() { this.controller.abort(); }
  async disconnect() { this.controller.abort(); this.controller = new AbortController(); this.generation++;
    this.state = { providerId: null, state: "disconnected" }; return { revocation: "confirmed" as const }; }
  async withAccessToken<T>(providerId: string, signal: AbortSignal | undefined, operation: (token: string, signal: AbortSignal, generation: number) => Promise<T>): Promise<T> {
    if (this.state.state !== "connected" || this.state.providerId !== providerId) throw new PlanTransportFault("permission");
    return operation(secret, AbortSignal.any([this.controller.signal, ...(signal ? [signal] : [])]), this.generation);
  }
  async markRevoked(providerId: string, generation: number) {
    if (providerId === this.state.providerId && generation === this.generation) this.state = { providerId, state: "reconnect-required" };
  }
}

async function fixture() {
  const paths = appPaths(await trackTempDir("yapexam-plan-service-"));
  const auth = new FakeAuth();
  let nextCatalog: object = catalog;
  let inference = () => stream("normalized");
  const fetcher = vi.fn<typeof fetch>(async (url) => {
    if (url === "https://api.openai.com/v1/models") return Response.json(nextCatalog);
    if (url === "https://api.openai.com/v1/responses") return inference();
    throw new Error("unexpected network");
  });
  const fault = vi.fn();
  const service = new ChatGPTPlanService(paths, auth, fetcher, fault);
  await service.initialize();
  const routing: RoleRoutingTable = { formatter: { model: { providerId: id, modelId: "listed" }, thinking: { kind: "preset", level: "off" }, temperature: null, maxOutputTokens: null } };
  const legacy = vi.fn(async () => { throw new Error("legacy credential must not be used"); });
  const deps: RoleChatDeps = { paths, resourcesDir: join(process.cwd(), "resources"), global: () => routing, subject: async () => ({ roleOverrides: {} }),
    provider: providerId => { const p = service.get(providerId); return p ? { ...p, thinkingLevelMap: {} } : undefined; }, credential: legacy,
    dispatchPlan: (providerId, request, before) => service.dispatch(providerId, request, before), planFault: fault };
  return { paths, auth, service, fetcher, fault, routing, deps, legacy, setCatalog: (value: object) => { nextCatalog = value; }, setResponse: (fn: typeof inference) => { inference = fn; } };
}
const input = () => ({ model: "listed", instructions: "synthetic", content: "text", options: {}, signal: new AbortController().signal, maxOutputBytes: 1000 });

describe("ChatGPT provider gateway and role dispatch (offline)", () => {
  it("connects explicitly, lists only safe models, restarts locally, and disconnects without rerouting", async () => {
    const f = await fixture();
    expect(f.fetcher).not.toHaveBeenCalled();
    expect(f.service.list()).toEqual([]);
    await f.service.connect();
    expect(f.service.list()[0]).toMatchObject({ id, connectionState: "connected", models: [{ id: "listed", displayName: "Listed model", inputModalities: [] }] });
    const raw = await readFile(chatGPTPlanCatalogFile(f.paths), "utf8");
    expect(raw).not.toContain(secret);
    expect(raw).not.toContain("hidden");
    const restarted = new ChatGPTPlanService(f.paths, f.auth, f.fetcher);
    await restarted.initialize();
    expect(restarted.list()).toEqual(f.service.list());
    expect(f.fetcher).toHaveBeenCalledTimes(1);
    await restarted.disconnect();
    await expect(readFile(chatGPTPlanCatalogFile(f.paths))).rejects.toMatchObject({ code: "ENOENT" });
    expect(restarted.list()).toEqual([]);
    await expect(restarted.dispatch(id, input())).rejects.toMatchObject({ kind: "route" });
    expect(f.fetcher).toHaveBeenCalledTimes(1);
    expect(f.routing.formatter?.model).toEqual({ providerId: id, modelId: "listed" });
  });

  it("normalizes via actual Responses adapter, never reads an API key, and rejects incomplete streams and inherited options", async () => {
    const f = await fixture(); await f.service.connect();
    const caller = createFormatterCaller(f.deps), report = vi.fn();
    const invoke = () => caller("subject", "synthetic answer", "en", new AbortController().signal, report);
    await expect(invoke()).resolves.toBe("normalized");
    const [url, init] = f.fetcher.mock.calls[1]!;
    expect(url).toBe("https://api.openai.com/v1/responses");
    expect(JSON.parse(init!.body as string)).toMatchObject({ model: "listed", stream: true, store: false, tools: [] });
    expect(JSON.parse(init!.body as string)).not.toHaveProperty("max_output_tokens");
    expect(JSON.stringify(report.mock.calls)).not.toContain(secret);
    expect(report).toHaveBeenCalledWith("response", expect.objectContaining({ usage: { inputTokens: 5, outputTokens: 3, reasoningTokens: null, cost: null } }));
    f.setResponse(() => stream("partial", false));
    await expect(invoke()).rejects.toMatchObject({ code: E.ANSWER_FORMAT });
    f.routing.formatter = { ...f.routing.formatter!, temperature: 0 };
    await expect(invoke()).rejects.toMatchObject({ code: E.ANSWER_ROUTE });
    f.routing.formatter = { ...f.routing.formatter!, temperature: null, maxOutputTokens: 1000 };
    await expect(invoke()).rejects.toMatchObject({ code: E.ANSWER_ROUTE });
    expect(f.fetcher).toHaveBeenCalledTimes(3);
    expect(f.legacy).not.toHaveBeenCalled();
  });

  it("rejects stale catalog, retains route, and never sends a request under a different account", async () => {
    const f = await fixture(); await f.service.connect();
    f.setCatalog({ models: [] }); await f.service.refresh();
    await expect(f.service.dispatch(id, input())).rejects.toMatchObject({ kind: "route" });
    f.auth.state = { providerId: otherId, state: "connected" };
    expect(f.service.get(otherId)?.models).toEqual([]);
    await expect(f.service.dispatch(otherId, input())).rejects.toMatchObject({ kind: "route" });
    expect(f.fetcher).toHaveBeenCalledTimes(2);
  });

  it("keeps exact Pi metadata out of account storage and re-enriches only that account on reopen", async () => {
    const f = await fixture();
    f.setCatalog({ models: [{ slug: "gpt-6.1-terra", display_name: "Account Terra", visibility: "list" }] });
    await f.service.connect();
    expect(f.service.get(id)?.models).toMatchObject([{ id: "gpt-6.1-terra", displayName: "Account Terra", metadataSource: "pi", inputModalities: ["text", "image"] }]);
    const saved = JSON.parse(await readFile(chatGPTPlanCatalogFile(f.paths), "utf8"));
    expect(saved.models).toMatchObject([{ id: "gpt-6.1-terra", inputModalities: [], contextLength: null }]);
    expect(saved.models[0]).not.toHaveProperty("thinkingLevels");
    expect(saved.models[0]).not.toHaveProperty("metadataSource");
    const reopened = new ChatGPTPlanService(f.paths, f.auth, f.fetcher);
    await reopened.initialize();
    expect(reopened.list()).toEqual(f.service.list());
    expect(f.fetcher).toHaveBeenCalledTimes(1);
    f.routing.grader = { ...f.routing.formatter!, model: { providerId: id, modelId: "gpt-6.1-terra" } };
    f.routing.grader = { ...f.routing.grader!, thinking: { kind: "preset", level: "medium" } };
    const receipt = vi.fn(async () => { expect(f.fetcher).toHaveBeenCalledTimes(1); });
    const content = [{ type: "text" as const, text: "synthetic rubric" }, { type: "image" as const, data: "AQID", mimeType: "image/png" }];
    await expect(createRoleChatCaller(f.deps, "grader")("subject", content, new AbortController().signal, vi.fn(), undefined, receipt)).resolves.toBe("normalized");
    expect(receipt).toHaveBeenCalledTimes(1);
    expect(JSON.parse(f.fetcher.mock.calls[1]![1]!.body as string).input[0].content).toContainEqual({ type: "input_image", image_url: "data:image/png;base64,AQID", detail: "auto" });
    await expect(reopened.dispatch(id, { ...input(), model: "gpt-6.1-terra", options: { reasoningEffort: "minimal" } })).rejects.toMatchObject({ kind: "unsupported" });
    expect(f.fetcher).toHaveBeenCalledTimes(2);
    f.auth.state = { providerId: otherId, state: "connected" };
    expect(reopened.get(otherId)?.models).toEqual([]);
  });

  it("blocks further dispatch on exhausted allowance until an explicit refresh; does not retry or fallback", async () => {
    const f = await fixture(); await f.service.connect();
    f.setResponse(() => Response.json({ error: { code: "subscription_sharing_usage_limit_exceeded", message: secret } }, { status: 429 }));
    await expect(f.service.dispatch(id, input())).rejects.toMatchObject({ kind: "allowance" });
    await expect(f.service.dispatch(id, input())).rejects.toMatchObject({ kind: "allowance" });
    expect(f.fetcher).toHaveBeenCalledTimes(2);
    await f.service.refresh(); f.setResponse(() => stream("ok"));
    await expect(f.service.dispatch(id, input())).resolves.toMatchObject({ text: "ok" });
    expect(f.fetcher).toHaveBeenCalledTimes(4);
    expect(JSON.stringify(f.fault.mock.calls)).not.toContain(secret);
  });

  it("writes the grade dispatch receipt before network, blocks unknown diagram capability before receipt, and preserves receipt failure", async () => {
    const f = await fixture(); await f.service.connect();
    f.routing.grader = f.routing.formatter;
    const role = createRoleChatCaller(f.deps, "grader"), report = vi.fn();
    const receipt = vi.fn(async () => { expect(f.fetcher).toHaveBeenCalledTimes(1); });
    await expect(role("subject", [{ type: "text", text: "rubric" }, { type: "image", data: "AQID", mimeType: "image/png" }], new AbortController().signal, report, undefined, receipt)).rejects.toMatchObject({ kind: "image" });
    expect(receipt).not.toHaveBeenCalled();
    const rejected = new Error("synthetic durable receipt failure");
    receipt.mockRejectedValueOnce(rejected);
    await expect(role("subject", "rubric", new AbortController().signal, report, undefined, receipt)).rejects.toBe(rejected);
    expect(f.fetcher).toHaveBeenCalledTimes(1);
    await expect(role("subject", "rubric", new AbortController().signal, report, undefined, receipt)).resolves.toBe("normalized");
    expect(f.fetcher).toHaveBeenCalledTimes(2);
    expect(f.legacy).not.toHaveBeenCalled();
  });
});
