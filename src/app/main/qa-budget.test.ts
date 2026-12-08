import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { qaBudgetFetch } from "./qa-budget.js";
import { createPageModelCaller, type PageModelTarget } from "./analysis/page-model-caller.js";
import { createRoleChatCaller, type RoleChatDeps } from "./voice/formatter-caller.js";
import { appPaths } from "./paths.js";
import { trackTempDir } from "./test-support/temp-dirs.js";
import type { RoleRoutingTable } from "@shared/types.js";

const roles = ["vision", "grader", "formatter"] as const;
const endpoint = "http://127.0.0.1:1/v1/chat/completions";
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const clean of cleanups.splice(0)) await clean();
});
async function setup(url = endpoint, cap = 2, creditCap = 20, deadlineMs = Date.now() + 60_000) {
  const dir = await trackTempDir("yapexam-qa-budget-");
  const path = join(dir, "config.json");
  const config = {
    version: 1, cap, creditCap, deadlineMs,
    routes: Object.fromEntries(roles.map(role => [role, {
      providerId: "synthetic-provider", modelId: "synthetic-" + role, endpoint: url,
      maxCreditsPerSend: role === "grader" ? 7 : 10, liabilityBasis: "provider-guaranteed-per-request",
    }])),
  };
  await mkdir(path + ".receipts", { mode: 0o700 });
  const raw = JSON.stringify(config);
  await writeFile(path, raw, { mode: 0o600 });
  await writeFile(path + ".state", JSON.stringify({ version: 1, count: 0, liabilityCredits: 0,
    configSha256: createHash("sha256").update(raw).digest("hex") }), { mode: 0o600 });
  vi.stubEnv("YAPEXAM_QA_BUDGET_FILE", path);
  return { path, dir, config, receipts: () => readdir(path + ".receipts") };
}
function send(role: typeof roles[number], fetcher: typeof fetch, url = endpoint, body: object = { model: "synthetic-" + role, stream: true }, signal?: AbortSignal) {
  return qaBudgetFetch(role, "synthetic-provider", "synthetic-" + role, fetcher, url, {
    method: "POST", body: JSON.stringify(body), signal,
    headers: { authorization: "Bearer fake-token-never-persist" },
  });
}

describe("opt-in campaign transport admission", () => {
  it("preserves disabled calls and does not silently disable malformed opt-in", async () => {
    vi.stubEnv("YAPEXAM_QA_BUDGET_FILE", undefined);
    const fake = vi.fn(async () => new Response("ok"));
    await send("vision", fake);
    expect(fake).toHaveBeenCalledTimes(1);
    vi.stubEnv("YAPEXAM_QA_BUDGET_FILE", "");
    await expect(send("vision", fake)).rejects.toMatchObject({ kind: "config" });
    expect(fake).toHaveBeenCalledTimes(1);
  });
  it("reserves cumulative worst-case credits durably, across roles and subsequent calls", async () => {
    const f = await setup(endpoint, 10, 20);
    const fake = vi.fn(async () => new Response("ok"));
    await Promise.all([send("vision", fake), send("grader", fake)]);
    await expect(send("formatter", fake)).rejects.toMatchObject({ kind: "credit-exhausted" });
    expect(fake).toHaveBeenCalledTimes(2);
    const names = (await f.receipts()).sort();
    expect(names).toEqual(["000001.json", "000002.json"]);
    const raw = await Promise.all(names.map(name => readFile(join(f.path + ".receipts", name), "utf8")));
    expect(raw.map(s => JSON.parse(s).liabilityCredits).reduce((a, b) => a + b, 0)).toBe(17);
    expect(raw.join("")).not.toMatch(/fake-token|synthetic-provider|synthetic-vision|http:|authorization/);
    expect(JSON.parse(await readFile(f.path + ".state", "utf8"))).toMatchObject({ count: 2, liabilityCredits: 17 });
    await expect(send("grader", fake)).rejects.toMatchObject({ kind: "credit-exhausted" });
  });
  it("uses the configured safe-integer credit cap rather than a campaign-specific maximum", async () => {
    const f = await setup(endpoint, 3, Number.MAX_SAFE_INTEGER);
    const config = { ...f.config, routes: Object.fromEntries(Object.entries(f.config.routes).map(([role, route]) =>
      [role, { ...route, maxCreditsPerSend: Number.MAX_SAFE_INTEGER - 1 }])) };
    const raw = JSON.stringify(config);
    await writeFile(f.path, raw);
    await writeFile(f.path + ".state", JSON.stringify({ version: 1, count: 0, liabilityCredits: 0,
      configSha256: createHash("sha256").update(raw).digest("hex") }));
    const fake = vi.fn(async () => new Response("ok"));
    await send("vision", fake);
    await expect(send("grader", fake)).rejects.toMatchObject({ kind: "credit-exhausted" });
    expect(fake).toHaveBeenCalledTimes(1);
    expect(JSON.parse(await readFile(f.path + ".state", "utf8")).liabilityCredits).toBe(Number.MAX_SAFE_INTEGER - 1);
  });
  it("requires an explicit count-only mode and records unknown credit liability", async () => {
    const f = await setup(endpoint, 2);
    const config = { version: 1, mode: "request-count-only", cap: 2, deadlineMs: f.config.deadlineMs,
      routes: Object.fromEntries(Object.entries(f.config.routes).map(([role, route]) => [role,
        { providerId: route.providerId, modelId: route.modelId, endpoint: route.endpoint }])) };
    async function resetConfig(value: object, liabilityCredits: number | null = null) {
      const raw = JSON.stringify(value);
      await writeFile(f.path, raw);
      await writeFile(f.path + ".state", JSON.stringify({ version: 1, count: 0, liabilityCredits,
        configSha256: createHash("sha256").update(raw).digest("hex") }));
    }
    const fake = vi.fn(async () => new Response("ok"));
    await resetConfig({ ...config, mode: undefined });
    await expect(send("vision", fake)).rejects.toMatchObject({ kind: "config" });
    await resetConfig({ ...config, creditCap: 20 });
    await expect(send("vision", fake)).rejects.toMatchObject({ kind: "config" });
    await resetConfig(config, 0);
    await expect(send("vision", fake)).rejects.toMatchObject({ kind: "ledger" });
    expect(fake).not.toHaveBeenCalled();
    await resetConfig(config);
    await Promise.all([send("vision", fake), send("grader", fake)]);
    await expect(send("formatter", fake)).rejects.toMatchObject({ kind: "exhausted" });
    expect(fake).toHaveBeenCalledTimes(2);
    expect(JSON.parse(await readFile(f.path + ".state", "utf8"))).toMatchObject({ count: 2, liabilityCredits: null });
    const receipts = await Promise.all((await f.receipts()).map(name => readFile(join(f.path + ".receipts", name), "utf8")));
    expect(receipts.map(raw => JSON.parse(raw).liabilityCredits)).toEqual([null, null]);
    await unlink(join(f.path + ".receipts", "000002.json"));
    await expect(send("vision", fake)).rejects.toMatchObject({ kind: "ledger" });
    expect(fake).toHaveBeenCalledTimes(2);
  });
  it("rejects missing verified liability, wrong endpoint/model, fallback, and aborted input without sending", async () => {
    const f = await setup();
    const fake = vi.fn(async () => new Response("ok"));
    await expect(send("vision", fake, endpoint + "?other=1")).rejects.toMatchObject({ kind: "route" });
    await expect(send("vision", fake, endpoint, { model: "wrong", stream: true })).rejects.toMatchObject({ kind: "route" });
    await expect(send("vision", fake, endpoint, { model: "synthetic-vision", stream: true, models: ["wrong"] })).rejects.toMatchObject({ kind: "route" });
    const aborted = new AbortController(); aborted.abort();
    await expect(send("vision", fake, endpoint, undefined, aborted.signal)).rejects.toMatchObject({ name: "AbortError" });
    await writeFile(f.path, JSON.stringify({ ...f.config, creditCap: undefined }));
    await expect(send("vision", fake)).rejects.toMatchObject({ kind: "config" });
    expect(fake).not.toHaveBeenCalled();
    expect(await f.receipts()).toEqual([]);
  });
  it("fails closed on stale lock, partial receipt and deadline", async () => {
    const f = await setup();
    const fake = vi.fn(async () => new Response("ok"));
    await writeFile(f.path + ".lock", "");
    await expect(send("vision", fake)).rejects.toMatchObject({ kind: "ledger" });
    expect(await f.receipts()).toEqual([]);
    const g = await setup();
    await writeFile(join(g.path + ".receipts", "000001.json"), "");
    await expect(send("vision", fake)).rejects.toMatchObject({ kind: "ledger" });
    await setup(endpoint, 2, 20, Date.now() - 1);
    await expect(send("vision", fake)).rejects.toMatchObject({ kind: "deadline" });
    expect(fake).not.toHaveBeenCalled();
  });
  it("detects a missing or deleted tail receipt, a changed budget, and a missing state", async () => {
    const f = await setup();
    const fake = vi.fn(async () => new Response("ok"));
    await send("vision", fake);
    await unlink(join(f.path + ".receipts", "000001.json"));
    await expect(send("grader", fake)).rejects.toMatchObject({ kind: "ledger" });
    const g = await setup();
    await writeFile(g.path, JSON.stringify({ ...g.config, cap: 10 }));
    await expect(send("grader", fake)).rejects.toMatchObject({ kind: "ledger" });
    const h = await setup();
    await unlink(h.path + ".state");
    await expect(send("grader", fake)).rejects.toMatchObject({ kind: "ledger" });
    expect(fake).toHaveBeenCalledTimes(1);
  });
  it("does not refund a transport failure or rate limit; sticky stop blocks later requests", async () => {
    const f = await setup();
    const fake = vi.fn(async () => new Response("no", { status: 429 }));
    expect((await send("vision", fake)).status).toBe(429);
    expect(JSON.parse(await readFile(f.path + ".stop", "utf8")).reason).toBe("provider-status");
    await expect(send("grader", fake)).rejects.toMatchObject({ kind: "stopped" });
    expect(await f.receipts()).toHaveLength(1);
    const g = await setup();
    const error = vi.fn(async () => { throw new Error("synthetic disconnect"); });
    await expect(send("vision", error)).rejects.toThrow("synthetic disconnect");
    expect(await g.receipts()).toHaveLength(1);
    await expect(send("grader", fake)).rejects.toMatchObject({ kind: "stopped" });
    expect(fake).toHaveBeenCalledTimes(1);
  });
  it("latches a model-not-found response before any further role sends", async () => {
    const f = await setup();
    const fake = vi.fn(async () => new Response("not found", { status: 404 }));
    expect((await send("vision", fake)).status).toBe(404);
    await expect(send("formatter", fake)).rejects.toMatchObject({ kind: "stopped" });
    expect(fake).toHaveBeenCalledTimes(1);
    expect(await f.receipts()).toHaveLength(1);
  });
  it("accepts Request inputs with redirect:error and blocks sends after the parent stop", async () => {
    const f = await setup();
    const fake = vi.fn(async (req: Parameters<typeof fetch>[0]) => {
      expect(req).toBeInstanceOf(Request);
      expect((req as Request).redirect).toBe("error");
      return new Response("ok");
    });
    const req = new Request(endpoint, { method: "POST", body: JSON.stringify({ model: "synthetic-vision", stream: true }) });
    await qaBudgetFetch("vision", "synthetic-provider", "synthetic-vision", fake, req);
    await writeFile(f.path + ".stop", "{}");
    await expect(send("grader", fake)).rejects.toMatchObject({ kind: "stopped" });
    expect(fake).toHaveBeenCalledTimes(1);
    expect(await f.receipts()).toHaveLength(1);
  });
  it("checks stop and cancellation again after asynchronous request body validation", async () => {
    const f = await setup();
    const fake = vi.fn(async () => new Response("ok"));
    const pending = send("vision", fake);
    writeFileSync(f.path + ".stop", "{}");
    await expect(pending).rejects.toMatchObject({ kind: "stopped" });
    expect(await f.receipts()).toEqual([]);
    const g = await setup();
    const controller = new AbortController();
    const pendingAbort = send("vision", fake, endpoint, undefined, controller.signal);
    controller.abort();
    await expect(pendingAbort).rejects.toMatchObject({ name: "AbortError" });
    expect(await g.receipts()).toEqual([]);
    expect(fake).not.toHaveBeenCalled();
  });
  it("allows the last admitted response to complete while refusing additional sends", async () => {
    const f = await setup(endpoint, 1);
    let started!: () => void, finish!: () => void;
    const entered = new Promise<void>(resolve => { started = resolve; });
    const wait = new Promise<void>(resolve => { finish = resolve; });
    const fake = vi.fn(async () => { started(); await wait; return new Response("ok"); });
    const first = send("vision", fake);
    await entered;
    await expect(send("grader", fake)).rejects.toMatchObject({ kind: "exhausted" });
    finish();
    expect(await (await first).text()).toBe("ok");
    expect(await f.receipts()).toHaveLength(1);
    expect(fake).toHaveBeenCalledTimes(1);
  });
  it("shares the last request slot across real SDK Vision and Grader calls over loopback", async () => {
    const requests: string[] = [];
    let status = 200;
    const server = createServer(async (req, res) => {
      let raw = "";
      for await (const chunk of req) raw += String(chunk);
      const body = JSON.parse(raw);
      requests.push(body.model);
      if (status !== 200) {
        res.writeHead(status, { "Content-Type": "application/json", "x-should-retry": "true", "Location": "/redirect-target" });
        res.end(JSON.stringify({ error: { message: "synthetic failure" } }));
        return;
      }
      const base = { id: "synthetic", object: "chat.completion.chunk", created: 1, model: body.model };
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write("data: " + JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "ok" }, finish_reason: null }] }) + "\n\n");
      res.write("data: " + JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }) + "\n\n");
      res.end("data: [DONE]\n\n");
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
    const baseUrl = "http://127.0.0.1:" + (server.address() as { port: number }).port + "/v1";
    const f = await setup(baseUrl + "/chat/completions", 1, 20);
    const target: PageModelTarget = {
      providerId: "synthetic-provider", modelId: "synthetic-vision", baseUrl, inputModalities: ["text", "image"],
      contextLength: 128000, thinking: "off", maxOutputTokens: 64, temperature: null,
    };
    const vision = createPageModelCaller(async () => "synthetic-key");
    const visionInput = {
      promptText: "fixture", slot: "question" as const, pageNumber: 1, previousOpenUnitId: null,
      image: { bytes: new Uint8Array([1, 2, 3]), mimeType: "image/png", pixelWidth: 1, pixelHeight: 1 },
      signal: new AbortController().signal, timeoutMs: 3000, slowWarnMs: 1000,
    };
    const routing: RoleRoutingTable = { grader: { model: { providerId: "synthetic-provider", modelId: "synthetic-grader" },
      thinking: { kind: "preset", level: "off" }, temperature: null, maxOutputTokens: 64 } };
    const grader = createRoleChatCaller({
      paths: appPaths(f.dir), resourcesDir: f.dir, global: () => routing, subject: async () => ({ roleOverrides: {} }),
      provider: () => ({ id: "synthetic-provider", baseUrl, thinkingLevelMap: {}, models: [] }),
      credential: async () => "synthetic-key", timeoutMs: 3000,
    }, "grader");
    const invokeGrade = () => grader("synthetic", "fixture", new AbortController().signal, () => {}, {
      role: "grader", text: "fixture", promptHash: "synthetic", path: "synthetic", source: "bundled",
    });
    const settled = await Promise.allSettled([vision.call(target, visionInput), vision.call(target, visionInput), invokeGrade()]);
    expect(requests).toHaveLength(1);
    expect(await f.receipts()).toHaveLength(1);
    const successes = settled.filter(r => r.status === "fulfilled" && (r.value === "ok" || typeof r.value !== "string" && r.value.stopReason === "stop"));
    expect(successes).toHaveLength(1);
    await expect(invokeGrade()).rejects.toMatchObject({ kind: "response" });
    expect(requests).toHaveLength(1);
    const graderLedger = await setup(baseUrl + "/chat/completions", 1);
    expect(await invokeGrade()).toBe("ok");
    expect(requests.at(-1)).toBe("synthetic-grader");
    expect(await graderLedger.receipts()).toHaveLength(1);
    expect((await vision.call(target, visionInput)).stopReason).not.toBe("stop");
    expect(requests).toHaveLength(2);
    const rateLedger = await setup(baseUrl + "/chat/completions", 4, 40);
    status = 429;
    expect((await vision.call(target, visionInput)).status).toBe(429);
    expect(requests).toHaveLength(3);
    expect(await rateLedger.receipts()).toHaveLength(1);
    await expect(invokeGrade()).rejects.toMatchObject({ kind: "response" });
    expect(requests).toHaveLength(3);
    const redirectLedger = await setup(baseUrl + "/chat/completions", 4, 40);
    status = 302;
    expect((await vision.call(target, visionInput)).stopReason).not.toBe("stop");
    expect(requests).toHaveLength(4);
    expect(await redirectLedger.receipts()).toHaveLength(1);
    const otherLedger = await setup(baseUrl + "/chat/completions", 2, 20);
    status = 200;
    const visualGrader = createRoleChatCaller({
      paths: appPaths(f.dir), resourcesDir: f.dir, global: () => ({ vision: {
        model: { providerId: "synthetic-provider", modelId: "synthetic-vision" }, thinking: { kind: "preset", level: "off" },
        temperature: null, maxOutputTokens: 64 } }), subject: async () => ({ roleOverrides: {} }),
      provider: () => ({ id: "synthetic-provider", baseUrl, thinkingLevelMap: {}, models: [
        { id: "synthetic-vision", contextLength: 128000, inputModalities: ["text", "image"] }] }),
      credential: async () => "synthetic-key", timeoutMs: 3000,
    }, "vision");
    expect(await visualGrader("synthetic", [
      { type: "text", text: "synthetic grade input" },
      { type: "image", mimeType: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC" },
    ], new AbortController().signal, () => {}, {
      role: "grader", text: "fixture", promptHash: "synthetic", path: "synthetic", source: "bundled",
    })).toBe("ok");
    const formatter = createRoleChatCaller({
      paths: appPaths(f.dir), resourcesDir: f.dir, global: () => ({ formatter: {
        model: { providerId: "synthetic-provider", modelId: "synthetic-formatter" }, thinking: { kind: "preset", level: "off" },
        temperature: null, maxOutputTokens: 64 } }), subject: async () => ({ roleOverrides: {} }),
      provider: () => ({ id: "synthetic-provider", baseUrl, thinkingLevelMap: {}, models: [] }),
      credential: async () => "synthetic-key", timeoutMs: 3000,
    }, "formatter");
    expect(await formatter("synthetic", "fixture", new AbortController().signal, () => {}, {
      role: "formatter", text: "fixture", promptHash: "synthetic", path: "synthetic", source: "bundled",
    })).toBe("ok");
    expect(requests.slice(-2)).toEqual(["synthetic-vision", "synthetic-formatter"]);
    expect(await otherLedger.receipts()).toHaveLength(2);
  });
  it("blocks Plan and native model paths before credential resolution or auth dispatch", async () => {
    const f = await setup();
    const credential = vi.fn(async () => "synthetic-key");
    const dispatch = vi.fn(async () => { throw Error("unexpected dispatch"); });
    const model = { providerId: "synthetic-provider", modelId: "synthetic-vision", inputModalities: ["image"],
      contextLength: null, thinking: "off", maxOutputTokens: null, temperature: null };
    const vision = createPageModelCaller(credential, dispatch);
    const target: PageModelTarget = { ...model, kind: "chatgpt-plan", planOptions: {} };
    const input = { promptText: "fixture", signal: new AbortController().signal, timeoutMs: 1000, slowWarnMs: 500 };
    expect((await vision.call(target, { ...input, image: { bytes: Uint8Array.of(1), mimeType: "image/png", pixelWidth: 1, pixelHeight: 1 },
      slot: "question", pageNumber: 1 })).planFailure).toBe("route");
    expect((await vision.call({ ...model, kind: "pi-native", upstreamId: "openrouter" }, { ...input,
      image: { bytes: Uint8Array.of(1), mimeType: "image/png", pixelWidth: 1, pixelHeight: 1 },
      slot: "question", pageNumber: 1 })).nativeRouteBlocked).toBe(true);
    for (const role of ["grader", "formatter", "vision"] as const) {
      for (const kind of ["chatgpt-plan", "pi-native"] as const) {
        const deps: RoleChatDeps = { paths: appPaths(f.dir), resourcesDir: f.dir, global: () => ({
          [role]: { model: { providerId: model.providerId, modelId: model.modelId }, thinking: { kind: "preset", level: "off" }, temperature: null, maxOutputTokens: null }
        }), subject: async () => ({ roleOverrides: {} }),
          provider: () => kind === "chatgpt-plan" ? { kind, id: model.providerId, connectionState: "connected", thinkingLevelMap: {}, models: [] }
            : { kind, id: model.providerId, upstreamId: "openrouter", connectionState: "connected" },
          credential, dispatchPlan: dispatch, dispatchNative: dispatch };
        const content = role === "vision" ? [{ type: "image" as const, mimeType: "image/png" as const, data: "AQ==" }] : "fixture";
        await expect(createRoleChatCaller(deps, role)("synthetic", content, input.signal, () => {},
          { role: "grader", text: "fixture", promptHash: "synthetic", path: "synthetic", source: "bundled" })).rejects.toMatchObject({ kind: "route" });
      }
    }
    expect(credential).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
    expect(await f.receipts()).toEqual([]);
  });
});
