import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { get as httpGet } from "node:http";
import { join } from "node:path";
import { zstdDecompressSync } from "node:zlib";
import { createModels, getSupportedThinkingLevels, type Api, type Model, type OAuthCredential } from "@earendil-works/pi-ai";
import { builtinProviders } from "@earendil-works/pi-ai/providers/all";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { preparePaperStructureCaller } from "./analysis/paper-structure-caller.js";
import { appPaths, chatGPTPlanHostFile, piNativeAuthDir, piNativeAuthFile, piNativeDeviceIdFile } from "./paths.js";
import { trackTempDir } from "./test-support/temp-dirs.js";
import { PiNativeService, denyNativeAuthContext } from "./pi-native-service.js";
import { ensureNativeDeviceId, nativeDeviceId, normalizeNativeKey, PiNativeCredentialStore, type PiNativeStorageAdapter } from "./pi-native-credentials.js";
import { auditNativeFactory } from "./pi-native-inventory.js";
import type { NativeModelInput } from "./pi-native-transport.js";

vi.mock("electron", () => ({ safeStorage: {} }));
// Prevent any SDK path that ignores the injected transport from reaching a real provider.
beforeEach(() => vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("Offline test blocked unmocked fetch"); })));
afterEach(() => vi.unstubAllGlobals());

const key = "sk-synthetic-native-key-sentinel";
const other = "sk-synthetic-replacement-key";
const providers = builtinProviders();
const choose = (provider: string, api?: Api, image = true) => providers.find(p => p.id === provider)!.getModels()
  .find(m => (!api || m.api === api) && m.input.includes(image ? "image" : "text"))!;
const model = choose("openai");
const access = "synthetic-oauth-access-token";
const expired = { type: "oauth" as const, access: "synthetic-expired", refresh: "synthetic-refresh", expires: 1 };
const oauth = { ...expired, access, expires: Date.now() + 3_600_000 };
const device = "f14a9e2f-3461-4235-9c51-d4265f83b56b";
function storageFixture() {
  const secret = randomBytes(32);
  let weak = false;
  let fail = false;
  let gate: Promise<void> | undefined;
  let started: (() => void) | undefined;
  const storage: PiNativeStorageAdapter = {
    describe: async () => ({ available: true, backend: weak ? "basic_text" : "not_linux", weak }),
    encrypt: vi.fn(async (plaintext: string) => {
      started?.();
      await gate;
      if (fail) throw new Error(key);
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", secret, iv);
      return { blob: Buffer.concat([iv, cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]) };
    }),
    decrypt: vi.fn(async (blob: Buffer) => {
      const decipher = createDecipheriv("aes-256-gcm", secret, blob.subarray(0, 12));
      decipher.setAuthTag(blob.subarray(-16));
      return { plaintext: Buffer.concat([decipher.update(blob.subarray(12, -16)), decipher.final()]).toString(), shouldReEncrypt: false };
    }),
  };
  return { storage, weak: () => { weak = true; }, fail: () => { fail = true; }, pause: () => {
    let resume!: () => void;
    gate = new Promise<void>(resolve => { resume = resolve; });
    const entered = new Promise<void>(resolve => { started = resolve; });
    return { entered, resume };
  } };
}


function requestInput(selected: Model<Api> = model, signal = new AbortController().signal, images = false): NativeModelInput {
  return { model: selected.id, instructions: "synthetic instructions", content: "synthetic question", thinking: getSupportedThinkingLevels(selected)[0]!,
    maxOutputTokens: 128, temperature: 0.3, signal, maxOutputBytes: 1024,
    ...(images ? { images: [{ data: "AQID", mimeType: "image/png" }] } : {}) };
}

function sse(...events: (object | string)[]): Response {
  return new Response(events.map(event => "data: " + (typeof event === "string" ? event : JSON.stringify(event)) + "\n\n").join(""),
    { headers: { "content-type": "text/event-stream" } });
}
function responsesSse(text = "verified answer"): Response {
  const item = { type: "message", id: "msg_synthetic", role: "assistant", content: [{ type: "output_text", text }], status: "completed" };
  return sse({ type: "response.created", response: { id: "resp_synthetic" } },
    { type: "response.output_item.added", output_index: 0, item: { ...item, content: [], status: "in_progress" } },
    { type: "response.output_text.delta", output_index: 0, delta: text },
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { id: "resp_synthetic", status: "completed", output: [item], usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 } } });
}
function wireResponse(api: Api): Response {
  if (api === "openai-responses" || api === "openai-codex-responses") return responsesSse();
  if (api === "openai-completions" || api === "mistral-conversations") {
    return sse({ id: "synthetic", model: "synthetic", object: "chat.completion.chunk", created: 1,
      choices: [{ index: 0, delta: { role: "assistant", content: "verified answer" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } }, "[DONE]");
  }
  if (api === "anthropic-messages") {
    const events = [
      { type: "message_start", message: { id: "synthetic", model: "synthetic", role: "assistant", type: "message", content: [], usage: { input_tokens: 10, output_tokens: 0 }, stop_reason: null, stop_sequence: null } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "verified answer" } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 2 } },
      { type: "message_stop" },
    ];
    return new Response(events.map(event => "event: " + event.type + "\ndata: " + JSON.stringify(event) + "\n\n").join(""), { headers: { "content-type": "text/event-stream" } });
  }
  if (api === "google-generative-ai") return sse({ candidates: [{ content: { role: "model", parts: [{ text: "verified answer" }] }, finishReason: "STOP", index: 0 }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2, totalTokenCount: 12 } });
  if (api === "pi-messages") return sse({ type: "start" }, { type: "text_start", contentIndex: 0 },
    { type: "text_delta", contentIndex: 0, delta: "verified answer" }, { type: "text_end", contentIndex: 0, content: "verified answer" },
    { type: "done", reason: "stop", usage: { input: 10, output: 2, cacheRead: 0, cacheWrite: 0, totalTokens: 12, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } });
  throw new Error("Unimplemented synthetic wire protocol");
}

async function fixture(legacy?: string) {
  const paths = appPaths(await trackTempDir("yapexam-native-auth-"));
  if (legacy !== undefined) await writeFile(chatGPTPlanHostFile(paths), legacy);
  const f = storageFixture();
  const fetcher = vi.fn<typeof fetch>(async () => responsesSse());
  const service = new PiNativeService(paths, f.storage, fetcher);
  await service.initialize();
  return { ...f, paths, fetcher, service };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
async function seed(f: Fixture, upstream: string, credential: OAuthCredential) {
  const store = new PiNativeCredentialStore(f.paths, f.storage);
  await store.initialize(providers.map(p => p.id));
  await store.modify(upstream, async () => credential);
  const service = new PiNativeService(f.paths, f.storage, f.fetcher);
  await service.initialize();
  return { service, id: store.metadata().find(row => row.upstreamId === upstream)!.id };
}

describe("Pi native credentials and model admission (synthetic only)", () => {
  it("keeps the pinned Formatter route through OAuth rotation but invalidates it on a new login", async () => {
    const f = await fixture();
    const { service, id } = await seed(f, "openai", oauth);
    const original = service.get(id)!;
    const summary = vi.spyOn(service, "get");
    const model = original.models[0]!;
    const caller = await preparePaperStructureCaller({
      paths: f.paths, resourcesDir: join(process.cwd(), "resources"),
      global: () => ({ formatter: { model: { providerId: id, modelId: model.id },
        thinking: { kind: "preset", level: model.thinkingLevels![0]! }, temperature: null, maxOutputTokens: null } }),
      subject: async () => ({ roleOverrides: {} }), provider: providerId => service.structureRoute(providerId),
      credential: async () => null, dispatchNative: async (_provider, _input, admit) => {
        await admit?.();
        return { text: "{}", usage: { inputTokens: 1, outputTokens: 1, reasoningTokens: null, cost: null } };
      },
    }, "subject");
    const before = vi.fn(async () => {});
    const send = () => caller.call('{"input":{"pages":[]}}', new AbortController().signal, before, () => {});
    // Rotation writes a new credential timestamp without a user connection change.
    summary.mockReturnValueOnce({ ...original, updatedAt: new Date(Date.parse(original.updatedAt) + 1).toISOString() });
    await expect(send()).resolves.toBe("{}");
    // Even with matching provider metadata, explicit account changes must break the pin.
    await service.saveKey("openai", key);
    summary.mockReturnValueOnce(original);
    await expect(send()).rejects.toMatchObject({ code: "route" });
    expect(before).toHaveBeenCalledTimes(1);
    summary.mockRestore();
  });
  it("inventories all 43 factories and projects every enabled catalog without resolving credentials", async () => {
    const f = await fixture(), rows = await f.service.inventory();
    expect(rows).toHaveLength(43);
    expect(new Set(rows.map(row => row.id)).size).toBe(43);
    expect(rows.filter(row => row.available)).toHaveLength(37);
    expect(rows.filter(row => row.oauthAvailable)).toHaveLength(9);
    expect(rows.filter(row => row.apiKeyAvailable)).toHaveLength(36);
    expect(rows.find(row => row.id === "openai")).toMatchObject({ oauthLabel: "Sign in with ChatGPT", apiKeyLabel: "OpenAI API key", roles: ["formatter", "grader", "vision"] });
    expect(rows.find(row => row.id === "azure")?.reason).toContain("Custom Provider");
    expect(auditNativeFactory({ ...openrouterProvider(), id: "future-provider" }).available).toBe(false);
    const prompt = vi.fn(async () => key), notify = vi.fn();
    for (const row of rows) {
      if (!row.oauthAvailable) await expect(f.service.connect(row.id, { prompt, notify })).rejects.toMatchObject({ kind: "unsupported" });
      if (!row.apiKeyAvailable) {
        await expect(f.service.saveKey(row.id, key)).rejects.toMatchObject({ kind: "unsupported" });
        continue;
      }
      const summary = await f.service.saveKey(row.id, key);
      expect(summary.authType).toBe("api_key");
      const upstream = providers.find(p => p.id === row.id)!;
      expect(summary.models).toHaveLength(upstream.getModels().filter(m => m.type === "chat" && m.input.includes("text")).length);
      expect(summary.models.every(m => m.metadataSource === "pi" && m.inputModalities.includes("text") &&
        m.thinkingLevels?.length && (m.contextLength ?? 0) > 0 && (m.maxOutputTokens ?? 0) > 0)).toBe(true);
      expect(row.roles.includes("vision")).toBe(summary.models.some(m => m.inputModalities.includes("image")));
    }
    const codex = await seed(f, "openai-codex", oauth);
    expect(codex.service.get(codex.id)?.models).toHaveLength(providers.find(p => p.id === "openai-codex")!.getModels().filter(m => m.type === "chat" && m.input.includes("text")).length);
    expect(prompt).not.toHaveBeenCalled(); expect(notify).not.toHaveBeenCalled();
    expect(f.fetcher).not.toHaveBeenCalled(); expect(f.storage.decrypt).not.toHaveBeenCalled();
    expect(await denyNativeAuthContext.env("OPENROUTER_API_KEY")).toBeUndefined();
    expect(await denyNativeAuthContext.fileExists("/synthetic/credential-file")).toBe(false);
  });

  it("stores protected credentials, preserves stable IDs and reads catalogs without decrypting", async () => {
    const f = await fixture(), summary = await f.service.saveKey("openai", key);
    expect(summary).toMatchObject({ kind: "pi-native", upstreamId: "openai", connectionState: "connected", authType: "api_key" });
    expect(summary.id).toMatch(/^[a-f0-9]{32}$/);
    expect(JSON.stringify(summary)).not.toContain(key);
    const file = piNativeAuthFile(f.paths, "openai");
    expect(await readFile(file, "utf8")).not.toContain(key);
    if (process.platform !== "win32") expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect(f.service.getModel(summary.id, model.id).id).toBe(model.id);
    expect(() => f.service.getModel(summary.id, "unknown/unlisted")).toThrow();
    const legacySentinel = JSON.stringify({ providers: [{ id: "legacy", baseUrl: "https://example.invalid" }] });
    await writeFile(f.paths.providersFile, legacySentinel);
    const restarted = new PiNativeService(f.paths, f.storage, f.fetcher);
    await restarted.initialize();
    expect(restarted.get(summary.id)?.models).toEqual(summary.models);
    expect(f.storage.decrypt).not.toHaveBeenCalled();
    expect(await readFile(f.paths.providersFile, "utf8")).toBe(legacySentinel);
    expect(f.fetcher).not.toHaveBeenCalled();
    await restarted.disconnect(summary.id);
    expect(restarted.status(summary.id)).toEqual({ providerId: summary.id, state: "disconnected", authType: null });
    expect(await restarted.saveKey("openai", other)).toMatchObject({ id: summary.id });
    f.fetcher.mockImplementationOnce(async url => {
      expect((url as Request).headers.get("authorization")).toBe("Bearer " + other);
      return responsesSse();
    });
    await expect(restarted.dispatch(summary.id, requestInput())).resolves.toMatchObject({ text: "verified answer" });
  });

  it("normalizes pasted keys at the IPC boundary without weakening credential validation", async () => {
    const f = await fixture();
    const { id } = await f.service.saveKey("openai", normalizeNativeKey("  \t" + key + "\r\n "));
    await expect(f.service.dispatch(id, requestInput())).resolves.toMatchObject({ text: "verified answer" });
    expect((f.fetcher.mock.calls[0]![0] as Request).headers.get("authorization")).toBe("Bearer " + key);
    const longest = "x".repeat(16384);
    expect(normalizeNativeKey(" " + longest + " ")).toBe(longest);
    for (const invalid of ["", "  ", "sk-inner space", "sk-inner\tspace", "sk-inner\nspace", "sk-control\u0000", "sk-control\u007f", longest + "x", null, 123]) {
      expect(() => normalizeNativeKey(invalid)).toThrow("Native provider authentication failed.");
    }
    await expect(f.service.saveKey("openai", "sk-inner space")).rejects.toMatchObject({ kind: "permission" });
    expect(f.storage.encrypt).toHaveBeenCalledOnce();
  });

  it("rejects weak storage, persistence errors and stale in-flight saves", async () => {
    const weak = await fixture(); weak.weak();
    await expect(weak.service.saveKey("openai", key)).rejects.toMatchObject({ kind: "storage" });
    expect(weak.storage.encrypt).not.toHaveBeenCalled(); expect(weak.service.list()).toEqual([]);
    const fail = await fixture(); fail.fail();
    await expect(fail.service.saveKey("openai", key)).rejects.toMatchObject({ kind: "storage" });
    expect(fail.service.list()).toEqual([]);
    const f = await fixture(), pause = f.pause();
    const pending = f.service.saveKey("openai", key);
    const refused = expect(pending).rejects.toMatchObject({ kind: "interrupted" });
    await pause.entered;
    f.service.cancel("openai"); pause.resume();
    await refused;
    const reopened = new PiNativeService(f.paths, f.storage, f.fetcher);
    await reopened.initialize(); expect(reopened.list()).toEqual([]);
  });

  it("migrates a legacy bare UUID and keeps it stable across reads without modifying the old record", async () => {
    const legacy = JSON.stringify("urn:uuid:" + device), f = await fixture(legacy);
    expect(nativeDeviceId(f.paths)).toBe(device);
    expect(await readFile(piNativeDeviceIdFile(f.paths), "utf8")).toBe(device);
    expect(await readFile(chatGPTPlanHostFile(f.paths), "utf8")).toBe(legacy);
    expect(nativeDeviceId(f.paths)).toBe(device);
    if (process.platform !== "win32") expect((await stat(piNativeDeviceIdFile(f.paths))).mode & 0o777).toBe(0o600);
  });

  it("preloads a stable device ID per profile and serves the synchronous callback without disk access", async () => {
    const paths = appPaths(join(await trackTempDir("yapexam-native-device-"), "fresh-profile"));
    const [id, concurrentId] = await Promise.all([ensureNativeDeviceId(paths), ensureNativeDeviceId(paths)]);
    expect(concurrentId).toBe(id);
    expect(await readFile(piNativeDeviceIdFile(paths), "utf8")).toBe(id);
    if (process.platform !== "win32") {
      expect((await stat(piNativeAuthDir(paths))).mode & 0o777).toBe(0o700);
      expect((await stat(piNativeDeviceIdFile(paths))).mode & 0o777).toBe(0o600);
    }
    // A disk-backed fallback would generate a new identity or recreate the file.
    await rm(piNativeDeviceIdFile(paths));
    expect(nativeDeviceId(paths)).toBe(id);
    expect(await ensureNativeDeviceId(paths)).toBe(id);
    await expect(stat(piNativeDeviceIdFile(paths))).rejects.toMatchObject({ code: "ENOENT" });
    const otherProfile = await fixture(JSON.stringify("urn:uuid:" + device));
    expect(nativeDeviceId(otherProfile.paths)).toBe(device);
    expect(nativeDeviceId(paths)).toBe(id);
  });

  it.skipIf(process.platform === "win32")("rejects a symlink or non-private native auth directory", async () => {
    const root = await trackTempDir("yapexam-native-device-dir-");
    const linked = appPaths(join(root, "linked"));
    const target = join(root, "target");
    await mkdir(target, { mode: 0o700 });
    await mkdir(linked.userData);
    await symlink(target, piNativeAuthDir(linked), "dir");
    await expect(ensureNativeDeviceId(linked)).rejects.toMatchObject({ kind: "storage" });
    await expect(stat(join(target, "device-id"))).rejects.toMatchObject({ code: "ENOENT" });
    const loose = appPaths(join(root, "loose"));
    await mkdir(piNativeAuthDir(loose), { recursive: true });
    await chmod(piNativeAuthDir(loose), 0o755);
    await expect(ensureNativeDeviceId(loose)).rejects.toMatchObject({ kind: "storage" });
    await expect(stat(piNativeDeviceIdFile(loose))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("isolates a corrupt device ID from inventory, existing connections and API-key login", async () => {
    const paths = appPaths(await trackTempDir("yapexam-native-corrupt-device-"));
    const { storage } = storageFixture();
    const store = new PiNativeCredentialStore(paths, storage);
    await store.initialize(["openai"]);
    await store.modify("openai", async () => ({ type: "api_key", key }));
    const id = store.metadata()[0]!.id;
    const corrupt = "invalid-installation-id";
    await writeFile(piNativeDeviceIdFile(paths), corrupt, { mode: 0o600 });
    const fetcher = vi.fn<typeof fetch>(async () => responsesSse());
    const service = new PiNativeService(paths, storage, fetcher);
    await expect(service.inventory()).resolves.toHaveLength(43);
    expect(service.list()).toEqual([expect.objectContaining({ id, connectionState: "connected" })]);
    const prompt = vi.fn(async () => { throw new Error("Unexpected OAuth prompt"); });
    const notify = vi.fn();
    await expect(service.connect("openai", { prompt, notify })).rejects.toMatchObject({ kind: "storage" });
    expect(prompt).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(service.get(id)).toMatchObject({ connectionState: "connected", authType: "api_key" });
    await expect(service.dispatch(id, requestInput())).resolves.toMatchObject({ text: "verified answer" });
    await expect(service.saveKey("anthropic", other)).resolves.toMatchObject({ connectionState: "connected" });
    expect(await readFile(piNativeDeviceIdFile(paths), "utf8")).toBe(corrupt);
  });

  it("serializes SDK OAuth rotation under the store lock and rejects invalidated writes", async () => {
    const f = await fixture(), store = new PiNativeCredentialStore(f.paths, f.storage);
    await store.initialize(["openrouter"]);
    await store.modify("openrouter", async () => expired);
    const id = store.metadata()[0]!.id;
    const provider = openrouterProvider();
    const refresh = vi.fn(async () => ({ ...expired, access: "synthetic-rotated", expires: Date.now() + 3600000 }));
    const models = createModels({ credentials: store, authContext: denyNativeAuthContext });
    models.setProvider({ ...provider, auth: { oauth: { ...provider.auth.oauth!, refresh, toAuth: async credential => ({ apiKey: credential.access }) } } });
    const results = await Promise.all([models.getAuth("openrouter"), models.getAuth("openrouter")]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(results.map(result => result?.auth.apiKey)).toEqual(["synthetic-rotated", "synthetic-rotated"]);
    const pause = f.pause(), modify = store.modify("openrouter", async () => expired);
    const refused = expect(modify).rejects.toMatchObject({ kind: "interrupted" });
    await pause.entered; store.invalidate("openrouter");
    const deleted = store.delete("openrouter"); pause.resume(); await refused; await deleted;
    expect(await store.read("openrouter")).toBeUndefined();
    expect(store.metadata()[0]).toMatchObject({ id, type: null });
  });
});

describe("native wire dispatch", () => {
  const protocols = [
    ["openai", "openai-responses"], ["openai-codex", "openai-codex-responses"], ["openrouter", "openai-completions"],
    ["anthropic", "anthropic-messages"], ["google", "google-generative-ai"], ["mistral", "mistral-conversations"], ["radius", "pi-messages"],
  ] as const;
  it.each(protocols)("dispatches text and image through %s (%s)", async (upstream, api) => {
    const f = await fixture(), selected = choose(upstream, api);
    const codexToken = "synthetic." + Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "synthetic-account" } })).toString("base64url") + ".synthetic";
    const { service, id } = upstream === "openai-codex" ? await seed(f, upstream, { ...oauth, access: codexToken, accountId: "synthetic-account" })
      : { service: f.service, id: (await f.service.saveKey(upstream, key)).id };
    const before = vi.fn(async () => {});
    const requests: { request: Request; raw: string; admitted: number }[] = [];
    f.fetcher.mockImplementation(async (url, init) => {
      const request = new Request(url, init);
      const body = Buffer.from(await request.arrayBuffer());
      const raw = (request.headers.get("content-encoding") === "zstd" ? zstdDecompressSync(body) : body).toString("utf8");
      requests.push({ request, raw, admitted: before.mock.calls.length });
      return wireResponse(api);
    });
    for (const images of [false, true]) {
      await expect(service.dispatch(id, requestInput(selected, undefined, images), before)).resolves.toMatchObject({ text: "verified answer", usage: { inputTokens: 10, outputTokens: 2 } });
      const { request, raw, admitted } = requests.at(-1)!;
      expect(admitted).toBe(images ? 2 : 1);
      expect(request.redirect).toBe("error");
      expect(request.method).toBe("POST");
      expect(new URL(request.url).origin).toBe(new URL(selected.baseUrl).origin);
      if (upstream === "google") expect(new URL(request.url).pathname).toContain(selected.id + ":streamGenerateContent");
      else expect(raw).toContain(selected.id);
      if (upstream === "openai-codex") {
        expect(request.headers.get("chatgpt-account-id")).toBe("synthetic-account");
        expect(request.headers.get("authorization")).toBe("Bearer " + codexToken);
      }
      expect(raw).toContain("synthetic question");
      expect(raw).toContain("synthetic instructions");
      if (images) expect(raw).toContain("AQID");
      else expect(raw).not.toContain("AQID");
      if (upstream === "openrouter") expect(JSON.parse(raw).provider.allow_fallbacks).toBe(false);
      if (upstream === "openai") expect(JSON.parse(raw)).toMatchObject({ max_output_tokens: 128, temperature: 0.3, store: false, stream: true });
    }
    expect(f.fetcher).toHaveBeenCalledTimes(2);
  });

  it("clamps a role's positive output token limit to the selected model maximum", async () => {
    const f = await fixture(), { id } = await f.service.saveKey("openai", key);
    const before = vi.fn(async () => {});
    await expect(f.service.dispatch(id, { ...requestInput(), maxOutputTokens: model.maxTokens + 1 }, before))
      .resolves.toMatchObject({ text: "verified answer" });
    const request = f.fetcher.mock.calls[0]![0] as Request;
    expect(await request.json()).toMatchObject({ max_output_tokens: model.maxTokens });
    for (const invalid of [0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
      await expect(f.service.dispatch(id, { ...requestInput(), maxOutputTokens: invalid }, before)).rejects.toMatchObject({ kind: "route" });
    }
    expect(before).toHaveBeenCalledOnce();
    expect(f.fetcher).toHaveBeenCalledOnce();
  });

  it.each([[401, "permission"], [403, "entitlement"], [404, "model"], [429, "rate_limited"], [500, "server"]] as const)("classifies %s without exposing provider data or retrying", async (status, kind) => {
    const f = await fixture(), { id } = await f.service.saveKey("openai", key), before = vi.fn(async () => {});
    f.fetcher.mockResolvedValueOnce(Response.json({ error: { message: "synthetic private body " + key, code: "synthetic" } }, { status, headers: { "retry-after": "2" } }));
    const failure = await f.service.dispatch(id, requestInput(), before).catch(e => e);
    expect(failure).toMatchObject({ kind, status, retryAfterMs: 2000 });
    expect(failure.message).not.toContain(key);
    expect(failure.message).not.toContain("private body");
    expect(f.fetcher).toHaveBeenCalledOnce(); expect(before).toHaveBeenCalledOnce();
  });

  it("blocks unknown models, unsupported images, rejected admission, redirects, incomplete or secret-echo responses", async () => {
    const f = await fixture(), { id } = await f.service.saveKey("openai", key);
    const textOnly = providers.find(p => p.id === "cerebras")!.getModels().find(m => !m.input.includes("image"))!;
    const textId = (await f.service.saveKey("cerebras", key)).id;
    await expect(f.service.dispatch(id, { ...requestInput(), model: "unlisted" })).rejects.toMatchObject({ kind: "model" });
    await expect(f.service.dispatch(textId, requestInput(textOnly, undefined, true))).rejects.toMatchObject({ kind: "unsupported" });
    const refusal = new Error("synthetic durable refusal");
    await expect(f.service.dispatch(id, requestInput(), async () => { throw refusal; })).rejects.toBe(refusal);
    expect(f.fetcher).not.toHaveBeenCalled();
    f.fetcher.mockResolvedValueOnce(new Response(null, { status: 302 }));
    await expect(f.service.dispatch(id, requestInput())).rejects.toMatchObject({ kind: "route" });
    f.fetcher.mockResolvedValueOnce(sse({ type: "response.created", response: { id: "synthetic" } }));
    await expect(f.service.dispatch(id, requestInput())).rejects.toMatchObject({ kind: "response" });
    f.fetcher.mockResolvedValueOnce(responsesSse(key));
    await expect(f.service.dispatch(id, requestInput())).rejects.toMatchObject({ kind: "response" });
    f.fetcher.mockResolvedValueOnce(responsesSse("a".repeat(2048)));
    await expect(f.service.dispatch(id, requestInput())).rejects.toMatchObject({ kind: "response" });
    expect(f.fetcher).toHaveBeenCalledTimes(4);
  });

  it("aborts in-flight requests on replacement and classifies network and timeout failures", async () => {
    const f = await fixture(), { id } = await f.service.saveKey("openai", key);
    f.fetcher.mockRejectedValueOnce(new TypeError("synthetic network failure"));
    await expect(f.service.dispatch(id, requestInput())).rejects.toMatchObject({ kind: "network" });
    f.fetcher.mockRejectedValueOnce(new DOMException("synthetic timeout", "TimeoutError"));
    await expect(f.service.dispatch(id, requestInput())).rejects.toMatchObject({ kind: "timeout" });
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    f.fetcher.mockImplementationOnce(async (_url, init) => new Promise((_resolve, reject) => {
      entered();
      init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason), { once: true });
    }));
    const pending = f.service.dispatch(id, requestInput()), refused = expect(pending).rejects.toMatchObject({ kind: "interrupted" });
    await started; await f.service.saveKey("openai", other); await refused;
    expect(f.service.status(id).state).toBe("connected");
  });

  it("uses OAuth auth-supplied endpoint and headers for Copilot and Kimi", async () => {
    for (const [upstream, credential, expectedOrigin] of [
      ["github-copilot", { ...oauth, access: "tid=synthetic;proxy-ep=proxy.enterprise.githubcopilot.com" }, "https://api.enterprise.githubcopilot.com"],
      ["kimi-coding", oauth, "https://api.kimi.com"],
    ] as const) {
      const f = await fixture(), { service, id } = await seed(f, upstream, credential);
      const selected = choose(upstream, "openai-completions");
      const requests: { request: Request; raw: string }[] = [];
      f.fetcher.mockImplementation(async (url, init) => {
        const request = new Request(url, init);
        requests.push({ request, raw: await request.text() });
        return wireResponse(selected.api);
      });
      for (const images of [false, true]) {
        await expect(service.dispatch(id, requestInput(selected, undefined, images))).resolves.toMatchObject({ text: "verified answer" });
        const { request, raw } = requests.at(-1)!;
        expect(new URL(request.url).origin).toBe(expectedOrigin);
        expect(request.headers.get("authorization")).toBe("Bearer " + credential.access);
        expect(raw).toContain("synthetic question");
        if (images) expect(raw).toContain("AQID");
        else expect(raw).not.toContain("AQID");
      }
      expect(f.fetcher).toHaveBeenCalledTimes(2);
    }
  });
});

describe("Sign in with ChatGPT (mocked token endpoint)", () => {
  const token = { access_token: access, refresh_token: "synthetic-refresh", expires_in: 3600,
    scope: "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct", id_token: "synthetic-id-token" };
  it.each(["manual", "callback"] as const)("uses stable identity and persists OAuth through %s", async mode => {
    const f = await fixture(JSON.stringify("urn:uuid:" + device));
    const tokenFetch = vi.fn<typeof fetch>(async (url, init) => {
      expect(url).toBe("https://auth.openai.com/api/accounts/oauth/token");
      expect(init?.body).toBeInstanceOf(URLSearchParams);
      expect((init!.body as URLSearchParams).get("grant_type")).toBe("authorization_code");
      expect((init!.body as URLSearchParams).get("client_id")).toBe("synthetic-client");
      return Response.json(token);
    });
    vi.stubGlobal("fetch", tokenFetch);
    let authorization!: URL, callback!: URL;
    const summary = await f.service.connect("openai", {
      notify: event => {
        if (event.type !== "auth_url") return;
        authorization = new URL(event.url);
        callback = new URL(authorization.searchParams.get("redirect_uri")!);
        callback.search = new URLSearchParams({ code: "synthetic-code", client_id: "synthetic-client", state: authorization.searchParams.get("state")! }).toString();
      },
      prompt: prompt => {
        if (prompt.type !== "manual_code") throw new Error("Unexpected prompt");
        if (mode === "manual") return Promise.resolve(callback.href);
        return new Promise((_resolve, reject) => {
          prompt.signal?.addEventListener("abort", () => reject(prompt.signal?.reason), { once: true });
          httpGet(callback, response => response.resume()).on("error", reject);
        });
      },
    });
    expect(authorization.searchParams.get("ext_agent_host_id")).toBe("urn:uuid:" + device);
    expect(authorization.searchParams.get("agent_name_hint")).toBe("YapExam");
    expect(summary).toMatchObject({ authType: "oauth", connectionState: "connected" });
    expect(await readFile(piNativeAuthFile(f.paths, "openai"), "utf8")).not.toContain(access);
    expect(tokenFetch).toHaveBeenCalledOnce();
    f.fetcher.mockImplementationOnce(async url => {
      const request = url as Request, body = await request.json() as Record<string, unknown>;
      expect(request.headers.get("authorization")).toBe("Bearer " + access);
      expect(body).toMatchObject({ store: false, stream: true });
      for (const field of ["temperature", "max_output_tokens", "prompt_cache_key", "prompt_cache_retention"]) expect(body).not.toHaveProperty(field);
      return responsesSse();
    });
    await expect(f.service.dispatch(summary.id, requestInput())).resolves.toMatchObject({ text: "verified answer" });
    f.fetcher.mockResolvedValueOnce(Response.json({ error: { code: "subscription_sharing_usage_limit_exceeded", message: "synthetic limit" } }, { status: 429 }));
    await expect(f.service.dispatch(summary.id, requestInput())).rejects.toMatchObject({ kind: "allowance", status: 429 });
    expect(f.service.status(summary.id).state).toBe("connected");
    f.fetcher.mockResolvedValueOnce(Response.json({ error: { message: "synthetic unauthorized" } }, { status: 401 }));
    await expect(f.service.dispatch(summary.id, requestInput())).rejects.toMatchObject({ kind: "permission", status: 401 });
    expect(f.service.status(summary.id)).toMatchObject({ state: "reconnect-required", authType: "oauth" });
    await expect(f.service.dispatch(summary.id, requestInput())).rejects.toMatchObject({ kind: "route" });
  });

  it("refreshes a rotated OpenAI OAuth credential only once for concurrent calls and requires reconnection on failed refresh", async () => {
    const f = await fixture(), seeded = await seed(f, "openai", { ...expired, clientId: "synthetic-client" });
    const tokenFetch = vi.fn<typeof fetch>(async (_url, init) => {
      expect((init?.body as URLSearchParams).get("grant_type")).toBe("refresh_token");
      return Response.json(token);
    });
    vi.stubGlobal("fetch", tokenFetch);
    const results = await Promise.all([seeded.service.dispatch(seeded.id, requestInput()), seeded.service.dispatch(seeded.id, requestInput())]);
    expect(results.map(r => r.text)).toEqual(["verified answer", "verified answer"]);
    expect(tokenFetch).toHaveBeenCalledOnce();
    const bad = await fixture(), failed = await seed(bad, "openai", { ...expired, clientId: "synthetic-client" });
    tokenFetch.mockResolvedValueOnce(Response.json({ error: "synthetic refresh rejected" }, { status: 401 }));
    await expect(failed.service.dispatch(failed.id, requestInput())).rejects.toMatchObject({ kind: "permission" });
    expect(failed.service.status(failed.id).state).toBe("reconnect-required");
    expect(bad.fetcher).not.toHaveBeenCalled();
  });
});
