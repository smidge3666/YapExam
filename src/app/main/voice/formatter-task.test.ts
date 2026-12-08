import { createServer, type ServerResponse } from "node:http";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { E } from "@shared/errors.js";
import type { RoleRoutingTable, SubjectSettings } from "@shared/types.js";
import { createFormatterCaller } from "./formatter-caller.js";
import { VoiceFault } from "./voice-config.js";
import { AnalyzePageTask } from "../analysis/page-task.js";
import { AnalysisManifestDoc } from "../analysis/analysis-docs.js";
import { OperationDoc } from "./answer-docs.js";
import { FormatterTask } from "./formatter-task.js";
import { sha256 } from "../analysis/role-prompt.js";
import { FINAL, IDS, SECRET, recordTake, voiceFixture } from "../test-support/voice-fixture.js";

const cleaners: (() => Promise<void>)[] = [];
afterEach(async () => { for (const clean of cleaners.splice(0)) await clean(); });
async function endpoint() {
  const requests: { path: string | undefined; auth: string | undefined; body: Record<string, unknown> }[] = [];
  let reply: (response: ServerResponse) => void = res => sse(res, "normalized", "stop");
  const server = createServer(async (req, res) => {
    let data = "";
    for await (const chunk of req) data += String(chunk);
    requests.push({ path: req.url, auth: req.headers.authorization, body: JSON.parse(data) });
    reply(res);
  });
  await new Promise<void>(resolve => { server.listen(0, "127.0.0.1", resolve); });
  cleaners.push(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
  return { requests, url: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`, respond: (fn: typeof reply) => { reply = fn; } };
}
function sse(res: ServerResponse, text: string, stop: "stop" | "length") {
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const prefix = { id: "synthetic", object: "chat.completion.chunk", created: 1, model: "test-formatter" };
  res.write(`data: ${JSON.stringify({ ...prefix, choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }] })}\n\n`);
  res.write(`data: ${JSON.stringify({ ...prefix, choices: [{ index: 0, delta: {}, finish_reason: stop }], usage: { prompt_tokens: 4, completion_tokens: 2 } })}\n\n`);
  res.end("data: [DONE]\n\n");
}
async function setup() {
  const f = await voiceFixture();
  const local = await endpoint();
  const routing: RoleRoutingTable = { formatter: { model: { providerId: "local", modelId: "global-model" }, thinking: { kind: "preset", level: "low" }, temperature: 0.2, maxOutputTokens: 64 } };
  let roleOverrides: SubjectSettings["roleOverrides"] = { formatter: { model: { providerId: "local", modelId: "override-model" }, thinking: null, temperature: null, maxOutputTokens: null } };
  await mkdir(join(f.resourcesDir, "agents"), { recursive: true });
  const bundled = "bundled synthetic instructions";
  const shadow = join(f.paths.userData, "agents", "formatter.md");
  await writeFile(join(f.resourcesDir, "agents", "formatter.md"), bundled);
  const makeCaller = (timeoutMs: number) => createFormatterCaller({ paths: f.paths, resourcesDir: f.resourcesDir, global: () => routing,
    subject: async () => ({ roleOverrides }), provider: id => id === "local" ? {
      id, baseUrl: local.url, thinkingLevelMap: { low: "medium", high: null }, models: [],
    } : undefined,
    credential: async () => SECRET,
    fetch: (input, init) => {
      if (!String(input instanceof Request ? input.url : input).startsWith(`${local.url}/`)) throw new Error("external fetch refused");
      return fetch(input, init);
    }, timeoutMs,
  });
  return { caller: makeCaller(4000), shortCaller: makeCaller(500), local, f, bundled, shadow, routing, setOverride: (v: typeof roleOverrides) => { roleOverrides = v; } };
}

describe("Formatter on loopback and real Durable tasks", () => {
  it("routes explicit model, inherits thinking/settings, and loads changed shadow prompts with digests", async () => {
    const { caller, local, shadow, bundled } = await setup();
    const report = vi.fn();
    expect(await caller(IDS.subjectId, FINAL, "ms", new AbortController().signal, report)).toBe("normalized");
    await mkdir(join(shadow, ".."), { recursive: true });
    for (const content of ["user instructions v1", "user instructions v2"]) {
      await writeFile(shadow, content);
      await caller(IDS.subjectId, FINAL, "en", new AbortController().signal, report);
      expect(report).toHaveBeenCalledWith("start", expect.objectContaining({ promptSource: "user", promptHash: sha256(content) }));
      expect(JSON.stringify(local.requests.at(-1)?.body.messages)).toContain(content);
    }
    expect(local.requests[0]).toMatchObject({ path: "/v1/chat/completions", auth: `Bearer ${SECRET}`,
      body: { model: "override-model", reasoning_effort: "medium", temperature: 0.2 } });
    expect(JSON.stringify(local.requests[0]?.body)).toContain(bundled);
    const messages = local.requests[0]?.body.messages as { role: string; content: string | { type: string; text: string }[] }[];
    const user = messages.find(message => message.role === "user")!;
    expect(JSON.parse(typeof user.content === "string" ? user.content : user.content[0]!.text)).toEqual({ text: FINAL, targetLanguage: "ms" });
    expect(report).toHaveBeenCalledWith("start", expect.objectContaining({ promptSource: "bundled", promptHash: sha256(bundled) }));
    expect(report).toHaveBeenCalledWith("response", expect.objectContaining({ usage: expect.objectContaining({ inputTokens: 4, outputTokens: 2 }) }));
    expect(JSON.stringify(report.mock.calls)).not.toContain(FINAL);
    expect(JSON.stringify(report.mock.calls)).not.toContain(SECRET);
  });

  it("preserves an explicit predispatch policy failure and sends no request", async () => {
    const { caller, local } = await setup();
    await expect(caller(IDS.subjectId, FINAL, "en", new AbortController().signal, () => {}, async () => {
      throw new VoiceFault(E.ANSWER_SCHEMA);
    })).rejects.toMatchObject({ code: E.ANSWER_SCHEMA });
    expect(local.requests).toHaveLength(0);
  });

  it("rejects missing route, unsupported/custom settings, bad shadow, empty/truncated responses and a stalled connection", async () => {
    const { caller, shortCaller, local, routing, shadow, setOverride } = await setup();
    const invoke = () => caller(IDS.subjectId, FINAL, "ms", new AbortController().signal, () => {});
    setOverride({ formatter: { model: { providerId: "local", modelId: "override-model" }, thinking: { kind: "preset", level: "high" }, temperature: null, maxOutputTokens: null } });
    await expect(invoke()).rejects.toMatchObject({ code: E.ANSWER_ROUTE });
    const route = routing.formatter!;
    setOverride({});
    delete routing.formatter;
    await expect(invoke()).rejects.toMatchObject({ code: E.ANSWER_ROUTE });
    routing.formatter = route;
    await mkdir(join(shadow, ".."), { recursive: true });
    await writeFile(shadow, " ");
    await expect(invoke()).rejects.toMatchObject({ code: E.ANSWER_PROMPT });
    await writeFile(shadow, "synthetic instructions");
    setOverride({ formatter: { model: { providerId: "local", modelId: "override-model" }, thinking: { kind: "custom", json: '{"messages":[]}' }, temperature: null, maxOutputTokens: null } });
    await expect(invoke()).rejects.toMatchObject({ code: E.ANSWER_ROUTE });
    expect(local.requests).toHaveLength(0);
    setOverride({ formatter: { model: { providerId: "local", modelId: "override-model" }, thinking: { kind: "custom", json: '{"reasoning_effort":"high"}' }, temperature: null, maxOutputTokens: null } });
    await expect(invoke()).resolves.toBe("normalized");
    expect(local.requests.at(-1)?.body.reasoning_effort).toBe("high");
    local.respond(res => sse(res, "part", "length"));
    await expect(invoke()).rejects.toMatchObject({ code: E.ANSWER_FORMAT });
    local.respond(res => sse(res, "", "stop"));
    await expect(invoke()).rejects.toMatchObject({ code: E.ANSWER_FORMAT });
    local.respond(() => {});
    await expect(shortCaller(IDS.subjectId, FINAL, "ms", new AbortController().signal, () => {})).rejects.toMatchObject({ code: E.VOICE_TIMEOUT });
    expect(local.requests).toHaveLength(4);
  });

  it.each([false, true])("does not resume pending Vision on Normalize or Send (typed: %s)", async typed => {
    const f = await voiceFixture();
    const { harness } = await f.seed();
    const { subjectId, sessionId } = IDS;
    const peer = f.peer(), s = f.service.voice(subjectId, sessionId);
    try {
      const input = typed ? { ...IDS, draftId: null } : await recordTake(f.service, peer);
      const { reviewId, draftId } = await s.review(peer, { ...input, text: FINAL });
      const draft = { ...IDS, draftId };
      const conversationId = await f.service.conversationIdForTest(subjectId, sessionId);
      await harness.commit(tx => tx.createTask(AnalyzePageTask, { runId: IDS.runId, pageKey: "q:03", pageNumber: 3, slot: "question" },
        { conversationId, ownership: { kind: "conversation" } }), ctx);
      await expect(s.normalize(peer, { ...draft, requestId: "format-attempt", text: FINAL, reviewId })).rejects.toMatchObject({ code: E.ANSWER_BUSY });
      await expect(s.send(peer, { ...draft, submissionId: "submit", expectedRevision: 0, finalText: FINAL, formatId: null, proceedWrong: false, reviewId })).resolves.toMatchObject({ revision: 1 });
      const inspection = await harness.inspect(ctx);
      expect(inspection.scheduling).toBe("paused");
      expect(inspection.tasks.map(t => t.record.kind)).toEqual([AnalyzePageTask.definition.name]);
      expect(f.formatter).not.toHaveBeenCalled();
    } finally { await f.service.closeAll(); }
  });

  it.each(["running", "stopping", "stopped"] as const)("blocks Normalize for a %s manifest even without a live Vision task", async status => {
    const f = await voiceFixture();
    const { harness } = await f.seed();
    const { subjectId, sessionId } = IDS;
    const peer = f.peer(), s = f.service.voice(subjectId, sessionId);
    try {
      const { reviewId, draftId } = await s.review(peer, { ...IDS, draftId: null, text: FINAL });
      await harness.commit(async tx => { (await tx.doc(AnalysisManifestDoc)).status = status; }, ctx);
      await expect(s.normalize(peer, { ...IDS, draftId, requestId: "blocked-format", text: FINAL, reviewId })).rejects.toMatchObject({ code: E.ANSWER_BUSY });
      expect((await harness.inspect(ctx)).scheduling).toBe("paused");
      expect((await harness.inspect(ctx)).tasks).toHaveLength(0);
      expect(f.formatter).not.toHaveBeenCalled();
    } finally { await f.service.closeAll(); }
  });

  it("never calls the provider for a recovered format checkpoint, even if later explicitly scheduled", async () => {
    const f = await voiceFixture();
    const { harness } = await f.seed();
    const { subjectId, sessionId } = IDS;
    const conversationId = await f.service.conversationIdForTest(subjectId, sessionId);
    const id = await harness.commit(async tx => {
      (await tx.doc(OperationDoc)).current = { id: "old-request", runId: IDS.runId, unitId: IDS.unitId, ownerEpoch: "lost-epoch", kind: "format", state: "active", startedAt: 1 };
      return tx.createTask(FormatterTask, { runId: IDS.runId, unitId: IDS.unitId, ownerEpoch: "lost-epoch", requestId: "old-request", draftId: "lost-draft", policyDigest: "old-digest" },
        { conversationId, ownership: { kind: "conversation" }, abandonOnRestart: true });
    }, ctx);
    await f.service.closeAll();
    const reopened = f.build();
    try {
      await reopened.ensureOpenForRead(subjectId, sessionId);
      const h = await reopened.harnessForTest(subjectId, sessionId);
      expect((await h.inspect(ctx)).scheduling).toBe("paused");
      expect(f.notify).toHaveBeenCalledWith(expect.objectContaining({ code: E.VOICE_INTERRUPTED }), expect.objectContaining({ operation: "format", unitId: IDS.unitId }));
      const receipt = await h.waitForTask(id, ctx); // simulate a later explicit scheduler start
      expect(receipt.state.outcome).toMatchObject({ status: "aborted" });
      expect(f.formatter).not.toHaveBeenCalled();
    } finally { await reopened.closeAll(); }
  });
});
