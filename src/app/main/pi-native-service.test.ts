import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { readFile, stat, writeFile } from "node:fs/promises";
import { createModels } from "@earendil-works/pi-ai";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai";
import { describe, expect, it, vi } from "vitest";
import { appPaths, piNativeAuthFile } from "./paths.js";
import { trackTempDir } from "./test-support/temp-dirs.js";
import { PiNativeService, denyNativeAuthContext } from "./pi-native-service.js";
import { PiNativeCredentialStore, type PiNativeStorageAdapter } from "./pi-native-credentials.js";
import { auditNativeFactory } from "./pi-native-inventory.js";

vi.mock("electron", () => ({ safeStorage: {} }));

const key = "synthetic-native-key-sentinel";
const other = "synthetic-replacement-key";
const model = openrouterProvider().getModels().find(m => m.api === "openai-completions" && m.baseUrl === "https://openrouter.ai/api/v1" && m.input.includes("text") && !m.id.startsWith("openrouter/"))!;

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

async function fixture() {
  const paths = appPaths(await trackTempDir("yapexam-native-auth-"));
  const f = storageFixture();
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    expect(url).toBe("https://openrouter.ai/api/v1/models/user");
    expect(init?.redirect).toBe("error");
    expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${key}`);
    return Response.json({ data: [{ id: model.id }, { id: key }, { id: "unknown/unlisted" }] });
  });
  const service = new PiNativeService(paths, f.storage, fetcher);
  await service.initialize();
  return { ...f, paths, fetcher, service };
}

describe("Pi native credentials and account admission (synthetic only)", () => {
  it("inventories pinned factories without login or resolving ambient credentials", async () => {
    const f = await fixture();
    const rows = await f.service.inventory();
    expect(rows).toHaveLength(43);
    expect(new Set(rows.map(row => row.id)).size).toBe(43);
    expect(rows.filter(row => row.oauth)).toHaveLength(9);
    expect(rows.filter(row => row.oauthAvailable)).toEqual([]);
    expect(rows.filter(row => row.apiKeyAvailable).map(row => row.id).sort()).toEqual(["openai", "openrouter"]);
    expect(rows.find(row => row.id === "openai")?.roles).toEqual(["vision", "grader", "formatter"]);
    expect(rows.find(row => row.id === "openrouter")?.roles).toEqual(["formatter"]);
    expect(rows.every(row => row.reason.length > 0)).toBe(true);
    expect(auditNativeFactory({ ...openrouterProvider(), id: "future-provider" }).factory.available).toBe(false);
    expect(auditNativeFactory({ ...openrouterProvider(), baseUrl: "https://example.invalid" }).factory.available).toBe(false);
    const prompt = vi.fn(async () => key), notify = vi.fn();
    for (const row of rows) {
      await expect(f.service.connect(row.id, { prompt, notify })).rejects.toMatchObject({ kind: "unsupported" });
      if (!row.apiKeyAvailable) await expect(f.service.saveKey(row.id, key)).rejects.toMatchObject({ kind: "unsupported" });
    }
    expect(prompt).not.toHaveBeenCalled(); expect(notify).not.toHaveBeenCalled();
    expect(f.fetcher).not.toHaveBeenCalled(); expect(f.storage.decrypt).not.toHaveBeenCalled();
    expect(await denyNativeAuthContext.env("OPENROUTER_API_KEY")).toBeUndefined();
    expect(await denyNativeAuthContext.fileExists("/synthetic/credential-file")).toBe(false);
  });

  it("admits only exact key-authorized OpenAI Responses models and keeps the connection independent", async () => {
    const f = await fixture();
    const apiKey = "sk-synthetic-openai";
    const pinned = openaiProvider().getModels().find(m => m.api === "openai-responses" && m.input.includes("image"))!;
    await expect(f.service.saveKey("openai", "synthetic-oauth-like-token")).rejects.toMatchObject({ kind: "permission" });
    const openrouter = await f.service.saveKey("openrouter", key);
    const openai = await f.service.saveKey("openai", apiKey);
    expect(openai.id).not.toBe(openrouter.id);
    expect(openai.models).toEqual([]);
    f.fetcher.mockImplementationOnce(async (url, init) => {
      expect(url).toBe("https://api.openai.com/v1/models");
      expect(init?.redirect).toBe("error");
      expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${apiKey}`);
      return Response.json({ data: [{ id: pinned.id }, { id: "unknown" }, { id: apiKey }] });
    });
    expect(await f.service.refresh(openai.id)).toMatchObject([{ id: pinned.id, inputModalities: ["text", "image"], metadataSource: "pi" }]);
    expect(() => f.service.getModel(openai.id, "unknown")).toThrow();
    expect(f.service.get(openrouter.id)?.models).toEqual([]);
    f.fetcher.mockResolvedValueOnce(new Response(null, { status: 403 }));
    await expect(f.service.refresh(openai.id)).rejects.toMatchObject({ kind: "permission" });
    expect(f.service.get(openai.id)?.models).toEqual([]);
  });

  it("saves an isolated key, admits only exact account models, and restarts with stable ID and no entitlement", async () => {
    const f = await fixture();
    const summary = await f.service.saveKey("openrouter", key);
    expect(summary).toMatchObject({ kind: "pi-native", upstreamId: "openrouter", connectionState: "connected", models: [] });
    expect(summary.id).toMatch(/^[a-f0-9]{32}$/);
    expect(JSON.stringify(summary)).not.toContain(key);
    const file = piNativeAuthFile(f.paths, "openrouter");
    expect(await readFile(file, "utf8")).not.toContain(key);
    if (process.platform !== "win32") expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect(f.fetcher).not.toHaveBeenCalled();
    expect(() => f.service.assertAvailable(summary.id, model.id)).toThrow();
    expect(await f.service.refresh(summary.id)).toMatchObject([{ id: model.id }]);
    expect(f.service.getModel(summary.id, model.id).id).toBe(model.id);
    expect(() => f.service.getModel(summary.id, "unknown/unlisted")).toThrow();
    expect(f.fetcher).toHaveBeenCalledTimes(1);
    const legacySentinel = JSON.stringify({ providers: [{ id: "legacy", baseUrl: "https://example.invalid" }] });
    await writeFile(f.paths.providersFile, legacySentinel);
    const restarted = new PiNativeService(f.paths, f.storage, f.fetcher);
    const decryptCount = vi.mocked(f.storage.decrypt).mock.calls.length;
    await restarted.initialize();
    expect(restarted.get(summary.id)).toMatchObject({ id: summary.id, connectionState: "connected", models: [] });
    expect(vi.mocked(f.storage.decrypt).mock.calls).toHaveLength(decryptCount);
    expect(await readFile(f.paths.providersFile, "utf8")).toBe(legacySentinel);
    expect(f.fetcher).toHaveBeenCalledTimes(1);
    await restarted.disconnect(summary.id);
    expect(restarted.get(summary.id)?.connectionState).toBe("disconnected");
    expect(await restarted.saveKey("openrouter", other)).toMatchObject({ id: summary.id, models: [] });
    expect(await restarted.withAuth(summary.id, undefined, async auth => auth.apiKey === other)).toBe(true);
    await expect(restarted.withAuth("legacy", undefined, async () => true)).rejects.toMatchObject({ kind: "route" });
  });

  it("never admits fallback models after account refusal, redirect or oversized response", async () => {
    const f = await fixture();
    const { id } = await f.service.saveKey("openrouter", key);
    await f.service.refresh(id);
    for (const response of [new Response(null, { status: 401 }), new Response(null, { status: 307 }),
      new Response("{}", { headers: { "content-length": String(5 * 1024 * 1024) } })]) {
      f.fetcher.mockResolvedValueOnce(response);
      await expect(f.service.refresh(id)).rejects.toMatchObject({ kind: "permission" });
      expect(() => f.service.assertAvailable(id, model.id)).toThrow();
      expect(f.service.get(id)?.models).toEqual([]);
    }
  });

  it("rejects weak storage, persistence errors and stale in-flight saves", async () => {
    const weak = await fixture(); weak.weak();
    await expect(weak.service.saveKey("openrouter", key)).rejects.toMatchObject({ kind: "storage" });
    expect(weak.storage.encrypt).not.toHaveBeenCalled(); expect(weak.service.list()).toEqual([]);
    const fail = await fixture(); fail.fail();
    await expect(fail.service.saveKey("openrouter", key)).rejects.toMatchObject({ kind: "storage" });
    expect(fail.service.list()).toEqual([]);
    const f = await fixture();
    const pause = f.pause();
    const pending = f.service.saveKey("openrouter", key);
    const refused = expect(pending).rejects.toMatchObject({ kind: "interrupted" });
    await pause.entered;
    f.service.cancel("openrouter"); pause.resume();
    await refused;
    const reopened = new PiNativeService(f.paths, f.storage, f.fetcher);
    await reopened.initialize(); expect(reopened.list()).toEqual([]);
  });

  it("invalidates catalog and in-flight auth generation on key replacement", async () => {
    const f = await fixture();
    const { id } = await f.service.saveKey("openrouter", key);
    await f.service.refresh(id);
    let proceed!: () => void, entered!: () => void;
    const gate = new Promise<void>(resolve => { proceed = resolve; });
    const start = new Promise<void>(resolve => { entered = resolve; });
    const use = f.service.withAuth(id, undefined, async (auth, signal) => {
      expect(auth.apiKey).toBe(key); entered(); await gate; expect(signal.aborted).toBe(true); return "late";
    });
    const refused = expect(use).rejects.toMatchObject({ kind: "interrupted" });
    await start; await f.service.saveKey("openrouter", other); proceed(); await refused;
    expect(f.service.get(id)?.models).toEqual([]);
    expect(() => f.service.assertAvailable(id, model.id)).toThrow();
  });

  it("serializes SDK OAuth rotation under the store lock and rejects invalidated writes", async () => {
    const f = await fixture();
    const store = new PiNativeCredentialStore(f.paths, f.storage);
    await store.initialize(["openrouter"]);
    const expired = { type: "oauth" as const, access: "synthetic-expired", refresh: "synthetic-refresh", expires: 1 };
    await store.modify("openrouter", async () => expired);
    const id = store.metadata()[0]!.id;
    const provider = openrouterProvider();
    const refresh = vi.fn(async () => ({ ...expired, access: "synthetic-rotated", expires: Date.now() + 3600000 }));
    const models = createModels({ credentials: store, authContext: denyNativeAuthContext });
    models.setProvider({ ...provider, auth: { oauth: { ...provider.auth.oauth!, refresh, toAuth: async credential => ({ apiKey: credential.access }) } } });
    const results = await Promise.all([models.getAuth("openrouter"), models.getAuth("openrouter")]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(results.map(result => result?.auth.apiKey)).toEqual(["synthetic-rotated", "synthetic-rotated"]);
    const pause = f.pause();
    const modify = store.modify("openrouter", async () => expired);
    const refused = expect(modify).rejects.toMatchObject({ kind: "interrupted" });
    await pause.entered; store.invalidate("openrouter");
    const deleted = store.delete("openrouter"); pause.resume(); await refused; await deleted;
    expect(await store.read("openrouter")).toBeUndefined();
    expect(store.metadata()[0]).toMatchObject({ id, type: null });
  });
});
