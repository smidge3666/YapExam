import { mkdir, writeFile, readdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appPaths } from "../paths.js";
import { trackTempDir } from "../test-support/temp-dirs.js";
import type { RoleRoutingTable } from "@shared/types.js";
import type { RoleChatDeps } from "../voice/formatter-caller.js";
import { preparePaperStructureCaller } from "./paper-structure-caller.js";

afterEach(() => vi.unstubAllEnvs());
const content = (text = "synthetic question") => JSON.stringify({ input: { pages: [{ fragments: [{ markdown: text }] }] }, repair: null });
const response = (value: string) => new Response([
  `data: ${JSON.stringify({ id: "synthetic", object: "chat.completion.chunk", created: 1, model: "fixture", choices: [{ index: 0, delta: { role: "assistant", content: value }, finish_reason: null }] })}\n\n`,
  `data: ${JSON.stringify({ id: "synthetic", object: "chat.completion.chunk", created: 1, model: "fixture", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 4 } })}\n\n`,
  "data: [DONE]\n\n",
].join(""), { headers: { "Content-Type": "text/event-stream" } });
async function fixture() {
  const dir = await trackTempDir("paper-structure-caller-");
  await mkdir(join(dir, "agents"));
  await writeFile(join(dir, "agents/paper-structure.md"), "paper structure fixture");
  const routing: RoleRoutingTable = { formatter: { model: { providerId: "fixture", modelId: "fixture" },
    thinking: { kind: "preset", level: "off" }, maxOutputTokens: null, temperature: null } };
  const provider = { id: "fixture", baseUrl: "http://127.0.0.1:1/v1", thinkingLevelMap: {}, models: [{ id: "fixture", contextLength: 128_000, maxOutputTokens: 32_768 }] };
  const send = vi.fn<typeof fetch>(async () => response("x".repeat(25_000)));
  const deps: RoleChatDeps = { paths: appPaths(join(dir, "user")), resourcesDir: dir, global: () => routing,
    subject: async () => ({ roleOverrides: {} }), provider: () => provider, credential: async () => "synthetic-only", fetch: send };
  return { dir, deps, send, provider, routing };
}

describe("whole-paper caller capacity, routing and guard", () => {
  it("pins prompt and route, allows a dedicated output size, rejects changed route", async () => {
    const f = await fixture(), caller = await preparePaperStructureCaller(f.deps, "subject");
    await writeFile(join(f.dir, "agents/paper-structure.md"), "changed instructions");
    const report = vi.fn(), before = vi.fn(async () => {});
    expect(await caller.call(content(), new AbortController().signal, before, report)).toHaveLength(25_000);
    expect(before).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(String(f.send.mock.calls[0]![1]?.body));
    expect(JSON.stringify(payload.messages)).toContain("paper structure fixture");
    expect(JSON.stringify(payload.messages)).not.toContain("changed instructions");
    expect(report).toHaveBeenCalledWith("start", expect.objectContaining({ promptHash: caller.promptHash }));
    f.provider.baseUrl = "http://127.0.0.1:2/v1";
    await expect(caller.call(content(), new AbortController().signal, before, report)).rejects.toMatchObject({ code: "route" });
    expect(f.send).toHaveBeenCalledTimes(1);
  });
  it("rejects unknown context, oversized initial and repair payloads and small output budgets before send", async () => {
    const f = await fixture(), caller = await preparePaperStructureCaller(f.deps, "subject");
    const before = vi.fn(async () => {});
    await expect(caller.call(content("界".repeat(70_000)), new AbortController().signal, before, () => {})).rejects.toMatchObject({ code: "oversize" });
    const repair = JSON.stringify({ ...JSON.parse(content()), repair: { proposal: "x".repeat(150_000), errors: [] } });
    await expect(caller.call(repair, new AbortController().signal, before, () => {})).rejects.toMatchObject({ code: "oversize" });
    f.routing.formatter = { ...f.routing.formatter!, maxOutputTokens: 100 };
    const small = await preparePaperStructureCaller(f.deps, "subject");
    expect(() => small.preflight(content(), 1)).toThrow("oversize");
    f.provider.models = [];
    await expect(preparePaperStructureCaller(f.deps, "subject")).rejects.toMatchObject({ code: "unknown_capacity" });
    expect(before).not.toHaveBeenCalled(); expect(f.send).not.toHaveBeenCalled();
  });
  it("retains Plan transport options and durable callback, blocks native unknown capacity", async () => {
    const f = await fixture();
    const dispatchPlan: NonNullable<RoleChatDeps["dispatchPlan"]> = vi.fn(async (_id, _input, before) => {
      await before?.(); return { text: "{}", usage: null } as Awaited<ReturnType<NonNullable<RoleChatDeps["dispatchPlan"]>>>;
    });
    const plan = await preparePaperStructureCaller({ ...f.deps, provider: () => ({ ...f.provider, kind: "chatgpt-plan", connectionState: "connected", models: f.provider.models.map(m => ({ ...m, metadataSource: "pi" as const })) }), dispatchPlan }, "subject");
    const before = vi.fn(async () => {});
    expect(await plan.call(content(), new AbortController().signal, before, () => {})).toBe("{}");
    expect(before).toHaveBeenCalledOnce();
    await expect(preparePaperStructureCaller({ ...f.deps, provider: () => ({ id: "fixture", kind: "pi-native", upstreamId: "openrouter", connectionState: "connected" }) }, "subject")).rejects.toMatchObject({ code: "unknown_capacity" });
  });
  it("uses exact native model metadata and caps output at the discovered maximum", async () => {
    const f = await fixture();
    const dispatchNative: NonNullable<RoleChatDeps["dispatchNative"]> = vi.fn(async (_id, _input, before) => {
      await before?.(); return { text: "{}", usage: { inputTokens: 10, outputTokens: 2, reasoningTokens: null, cost: null } };
    });
    const caller = await preparePaperStructureCaller({ ...f.deps, dispatchNative, provider: () => ({ id: "fixture", kind: "pi-native", upstreamId: "openrouter", connectionState: "connected", models: [{ id: "fixture", contextLength: 128_000, maxOutputTokens: 16_384, metadataSource: "pi", thinkingLevels: ["off"], inputModalities: ["text"] }] }) }, "subject");
    expect(caller.provenance.maxOutputTokens).toBe(16_384);
    expect(await caller.call(content(), new AbortController().signal, async () => {}, () => {})).toBe("{}");
    expect(dispatchNative).toHaveBeenCalledWith("fixture", expect.objectContaining({ maxOutputTokens: 16_384 }), expect.any(Function));
  });
  it("rejects unknown output capacity and admits a typical compact paper", async () => {
    const f = await fixture();
    const caller = await preparePaperStructureCaller(f.deps, "subject");
    expect(caller.preflight(content(), 300).requiredOutputTokens).toBeLessThan(caller.provenance.maxOutputTokens);
    await expect(preparePaperStructureCaller({ ...f.deps, provider: () => ({ ...f.provider, models: [{ id: "fixture", contextLength: 128_000 }] }) }, "subject")).rejects.toMatchObject({ code: "unknown_capacity" });
  });
  it("uses formatter guard accounting and retains sticky stop", async () => {
    const f = await fixture();
    let requests = 0;
    const server = createServer(async (req, res) => {
      for await (const _chunk of req) { /* drain loopback request */ }
      requests++;
      res.writeHead(429, { "Content-Type": "application/json" });
      res.end("{}");
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
    f.provider.baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`;
    const path = join(f.dir, "guard.json");
    const route = { providerId: "fixture", modelId: "fixture", endpoint: f.provider.baseUrl + "/chat/completions" };
    const raw = JSON.stringify({ version: 1, mode: "request-count-only", cap: 5, deadlineMs: Date.now() + 60_000,
      routes: { formatter: route, vision: route, grader: route } });
    await mkdir(path + ".receipts"); await writeFile(path, raw);
    await writeFile(path + ".state", JSON.stringify({ version: 1, count: 0, liabilityCredits: null, configSha256: createHash("sha256").update(raw).digest("hex") }));
    vi.stubEnv("YAPEXAM_QA_BUDGET_FILE", path);
    const caller = await preparePaperStructureCaller({ ...f.deps, fetch: (input, init) => {
      if (!String(input instanceof Request ? input.url : input).startsWith(f.provider.baseUrl + "/")) throw new Error("external fetch refused");
      return fetch(input, init);
    } }, "subject");
    const invoke = () => caller.call(content(), new AbortController().signal, async () => {}, () => {});
    await expect(invoke()).rejects.toMatchObject({ code: "response" });
    expect(requests).toBe(1);
    await expect(invoke()).rejects.toMatchObject({ code: "response" });
    expect(requests).toBe(1);
    const receipts = await readdir(path + ".receipts");
    expect(receipts).toHaveLength(1);
    expect(JSON.parse(await readFile(join(path + ".receipts", receipts[0]!), "utf8"))).toMatchObject({ role: "formatter", ordinal: 1 });
    } finally { await new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }); }
  });
});
