import { chatEvents, eventStream, listenLoopback } from "../test-support/loopback.js";
import { mkdir, writeFile, readdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appPaths } from "../paths.js";
import { trackTempDir } from "../test-support/temp-dirs.js";
import type { RoleRoutingTable } from "@shared/types.js";
import type { RoleChatDeps } from "../voice/formatter-caller.js";
import { STRUCTURE_CONFIG } from "./analysis-config.js";
import { preparePaperStructureCaller } from "./paper-structure-caller.js";

afterEach(() => vi.unstubAllEnvs());
const content = (text = "synthetic question") => JSON.stringify({ input: { pages: [{ fragments: [{ markdown: text }] }] }, repair: null });
const response = (text: string) => eventStream(...chatEvents({
  id: "synthetic", model: "fixture", text, usage: { prompt_tokens: 10, completion_tokens: 4 },
}));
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
  it("bounds actual initial and repair bytes without guessing token capacity", async () => {
    const f = await fixture(), caller = await preparePaperStructureCaller(f.deps, "subject");
    const before = vi.fn(async () => {});
    await expect(caller.call(content("界".repeat(180_000)), new AbortController().signal, before, () => {})).rejects.toMatchObject({ code: "oversize" });
    const repair = JSON.stringify({ ...JSON.parse(content()), repair: { proposal: "x".repeat(STRUCTURE_CONFIG.inputBytes), errors: [] } });
    await expect(caller.call(repair, new AbortController().signal, before, () => {})).rejects.toMatchObject({ code: "oversize" });
    f.routing.formatter = { ...f.routing.formatter!, maxOutputTokens: 100 };
    const small = await preparePaperStructureCaller(f.deps, "subject");
    expect(small.provenance.maxOutputTokens).toBe(100);
    expect(small.provenance.maxOutputBytes).toBe(400);
    expect(small.preflight(content(), 1000).inputBytes).toBeLessThan(STRUCTURE_CONFIG.inputBytes);
    expect(before).not.toHaveBeenCalled(); expect(f.send).not.toHaveBeenCalled();
  });
  it("blocks missing or disconnected native routes before dispatch", async () => {
    const f = await fixture();
    const dispatchNative = vi.fn<NonNullable<RoleChatDeps["dispatchNative"]>>();
    for (const connectionState of ["connected", "disconnected"] as const) {
      await expect(preparePaperStructureCaller({ ...f.deps, dispatchNative, provider: () => ({ id: "fixture", kind: "pi-native", upstreamId: "openai", connectionState, models: [] }) }, "subject")).rejects.toMatchObject({ code: "route" });
    }
    expect(dispatchNative).not.toHaveBeenCalled();
  });
  it("uses exact native model metadata and caps output at the discovered maximum", async () => {
    const f = await fixture();
    const dispatchNative: NonNullable<RoleChatDeps["dispatchNative"]> = vi.fn(async (_id, _input, before) => {
      await before?.(); return { text: "{}", usage: { inputTokens: 10, outputTokens: 2, reasoningTokens: null, cost: null } };
    });
    const caller = await preparePaperStructureCaller({ ...f.deps, dispatchNative, provider: () => ({ id: "fixture", kind: "pi-native", upstreamId: "openai", connectionState: "connected", models: [{ id: "fixture", contextLength: 128_000, maxOutputTokens: 16_384, metadataSource: "pi", thinkingLevels: ["off"], inputModalities: ["text"] }] }) }, "subject");
    expect(caller.provenance.maxOutputTokens).toBe(16_384);
    expect(await caller.call(content(), new AbortController().signal, async () => {}, () => {})).toBe("{}");
    expect(dispatchNative).toHaveBeenCalledWith("fixture", expect.objectContaining({ maxOutputTokens: 16_384 }), expect.any(Function));
  });
  it.each([{ models: [] }, { models: [{ id: "fixture" }] }, { models: [{ id: "fixture", contextLength: 128_000 }] }, { models: [{ id: "fixture", maxOutputTokens: 8192 }] }])("admits missing capacity metadata: %j", async ({ models }: { models: { id: string; contextLength?: number; maxOutputTokens?: number }[] }) => {
    const f = await fixture();
    const caller = await preparePaperStructureCaller({ ...f.deps, provider: () => ({ ...f.provider, models: models.map(model => ({ ...model, contextLength: model.contextLength ?? null })) }) }, "subject");
    expect(caller.provenance.contextLength).toBe(models[0]?.contextLength ?? null);
    expect(caller.provenance.maxOutputTokens).toBe(models[0]?.maxOutputTokens ?? STRUCTURE_CONFIG.outputTokens);
    expect(caller.preflight(content(), 1000).inputBytes).toBeLessThan(STRUCTURE_CONFIG.inputBytes);
    expect(await caller.call(content(), new AbortController().signal, async () => {}, () => {})).toHaveLength(25_000);
  });
  it("supports allowlisted custom thinking and rejects invalid settings or credentials before dispatch", async () => {
    const f = await fixture();
    f.routing.formatter = { ...f.routing.formatter!, thinking: { kind: "custom", json: '{"reasoning_effort":"low"}' } };
    const caller = await preparePaperStructureCaller(f.deps, "subject");
    await caller.call(content(), new AbortController().signal, async () => {}, () => {});
    expect(JSON.parse(String(f.send.mock.calls[0]![1]?.body))).toMatchObject({ reasoning_effort: "low" });
    f.routing.formatter = { ...f.routing.formatter!, thinking: { kind: "custom", json: '{"model":"other"}' } };
    await expect(preparePaperStructureCaller(f.deps, "subject")).rejects.toMatchObject({ code: "route" });
    f.routing.formatter = { ...f.routing.formatter!, thinking: { kind: "preset", level: "off" } };
    await expect(preparePaperStructureCaller({ ...f.deps, credential: async () => null }, "subject")).rejects.toMatchObject({ code: "route" });
    expect(f.send).toHaveBeenCalledTimes(1);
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
    f.provider.baseUrl = (await listenLoopback(server)).baseUrl;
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
  });
});

it("admits an ACP Formatter at the last boundary, including a changed catalog revision and a local output bound", async () => {
  const f = await fixture();
  let revision = 1, changeAtSend = false, sends = 0;
  const before = vi.fn(async () => {}), report = vi.fn();
  f.deps.credential = vi.fn(async () => { throw Error("no app credential lookup"); });
  const dispatch = vi.fn<NonNullable<RoleChatDeps["dispatchAcp"]>>(async (input, admit) => {
    if (changeAtSend) revision++;
    await admit!();
    sends++;
    expect(input.instructions).toBe("paper structure fixture");
    expect(input.content).toEqual([{ type: "text", text: content() }]);
    expect(input.maxOutputBytes).toBeGreaterThan(0);
    return "valid transport reply";
  });
  f.deps.dispatchAcp = dispatch;
  f.deps.provider = id => ({ kind: "antigravity-acp", id, connectionState: "connected", catalogRevision: revision,
    models: [{ id: "fixture", contextLength: null, inputModalities: ["text"] }] });
  const caller = await preparePaperStructureCaller(f.deps, "subject");
  expect(await caller.call(content(), new AbortController().signal, before, report)).toBe("valid transport reply");
  expect(report.mock.calls[1]![1]).not.toHaveProperty("usage");
  changeAtSend = true;
  await expect(caller.call(content(), new AbortController().signal, before, report)).rejects.toMatchObject({ code: "route" });
  expect(before).toHaveBeenCalledTimes(1);
  expect(sends).toBe(1);
  for (const override of [{ temperature: .5 }, { maxOutputTokens: 42 }, { thinking: { kind: "preset", level: "high" } }]) {
    const prev = f.routing.formatter!;
    Object.assign(f.routing, { formatter: { ...prev, ...override } });
    await expect(preparePaperStructureCaller(f.deps, "subject")).rejects.toMatchObject({ code: "route" });
    Object.assign(f.routing, { formatter: prev });
  }
  vi.stubEnv("YAPEXAM_QA_BUDGET_FILE", "unused-synthetic-path");
  await expect(preparePaperStructureCaller(f.deps, "subject")).rejects.toMatchObject({ code: "route" });
  expect(f.deps.credential).not.toHaveBeenCalled();
  expect(f.send).not.toHaveBeenCalled();
});
