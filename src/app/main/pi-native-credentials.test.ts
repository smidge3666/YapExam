import { chmod, mkdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appPaths, chatGPTPlanHostFile, piNativeAuthDir, piNativeAuthFile, piNativeDeviceIdFile } from "./paths.js";
import { trackTempDir } from "./test-support/temp-dirs.js";
import { PiNativeService, denyNativeAuthContext } from "./pi-native-service.js";
import { ensureNativeDeviceId, extractOAuthAccountEmail, nativeDeviceId, normalizeNativeKey, PiNativeCredentialStore } from "./pi-native-credentials.js";
import { auditNativeFactory } from "./pi-native-inventory.js";
import { key, other, providers, model, access, oauth, device, storageFixture, requestInput, responsesSse, fixture, seed } from "./test-support/pi-native-fixture.js";

vi.mock("electron", () => ({ safeStorage: {} }));
// Prevent any SDK path that ignores the injected transport from reaching a real provider.
beforeEach(() => vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("Offline test blocked unmocked fetch"); })));
afterEach(() => vi.unstubAllGlobals());

describe("Native credentials and catalog", () => {
  it("inventories the audited factories and projects every enabled catalog without resolving credentials", async () => {
    const f = await fixture(), rows = await f.service.inventory();
    // Pin the reviewed access policy by identity. Equal-size substitutions also require review.
    const ids = (key: boolean, oauth: boolean) => rows
      .filter(row => row.apiKeyAvailable === key && row.oauthAvailable === oauth)
      .map(row => row.id).sort();
    expect(rows.every(row => row.available === (row.apiKeyAvailable || row.oauthAvailable))).toBe(true);
    expect({
      disabled: ids(false, false), keyOnly: ids(true, false), oauthOnly: ids(false, true), both: ids(true, true),
    }).toEqual({
      disabled: ["amazon-bedrock", "azure", "cloudflare-ai-gateway", "cloudflare-workers-ai", "google-vertex", "typesafe"],
      keyOnly: [
        "ant-ling", "baseten", "cerebras", "deepseek", "fireworks", "google", "groq", "huggingface", "minimax",
        "minimax-cn", "mistral", "moonshotai", "moonshotai-cn", "nvidia", "opencode", "opencode-go", "qwen-token-plan",
        "qwen-token-plan-cn", "qwen-token-plan-individual", "qwen-token-plan-individual-cn", "together", "vercel-ai-gateway",
        "xiaomi", "xiaomi-token-plan-ams", "xiaomi-token-plan-cn", "xiaomi-token-plan-sgp", "zai", "zai-coding-cn",
      ],
      oauthOnly: ["openai-codex"],
      both: ["anthropic", "github-copilot", "kimi-coding", "meta", "openai", "openrouter", "radius", "xai"],
    });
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
    await expect(service.inventory()).resolves.toHaveLength(providers.length);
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

  it("extracts and persists non-secret OAuth accountEmail, clears on delete, and omits it from structureRoute", async () => {
    const jwt = (payload: Record<string, unknown>) =>
      `eyJhbGciOiJub25lIn0.${Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")}.sig`;
    const openaiAccess = jwt({ "https://api.openai.com/profile": { email: "student@example.com" } });
    expect(extractOAuthAccountEmail({ type: "oauth", access: openaiAccess, refresh: "r", expires: Date.now() + 60_000 })).toBe("student@example.com");
    expect(extractOAuthAccountEmail({ type: "oauth", access: "not-a-jwt", refresh: "r", expires: Date.now() + 60_000 })).toBeNull();
    expect(extractOAuthAccountEmail({ type: "api_key", key: "sk-test" })).toBeNull();

    const paths = appPaths(await trackTempDir("pi-native-email-"));
    const { storage } = storageFixture();
    const store = new PiNativeCredentialStore(paths, storage);
    await store.initialize(["openai"]);
    await store.modify("openai", async () => ({ type: "oauth", access: openaiAccess, refresh: "r", expires: Date.now() + 60_000 }));
    expect(store.metadata()[0]?.accountEmail).toBe("student@example.com");
    const service = new PiNativeService(paths, storage);
    await service.initialize();
    const id = store.metadata()[0]!.id;
    expect(service.get(id)?.accountEmail).toBe("student@example.com");
    expect(service.status("openai").accountEmail).toBe("student@example.com");
    expect("accountEmail" in (service.structureRoute(id) ?? {})).toBe(false);
    await store.delete("openai");
    expect(store.metadata()[0]?.accountEmail).toBeUndefined();
  });

  it("memoizes OAuth email backfill across status polls and clears prior email on fresh login without an email claim", async () => {
    const jwt = (payload: Record<string, unknown>) =>
      `eyJhbGciOiJub25lIn0.${Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")}.sig`;
    const paths = appPaths(await trackTempDir("pi-native-email-cache-"));
    const { storage } = storageFixture();
    const decryptSpy = vi.spyOn(storage, "decrypt");
    const store = new PiNativeCredentialStore(paths, storage);
    await store.initialize(["openai"]);
    await store.modify("openai", async () => ({ type: "oauth", access: "opaque-no-email-token", refresh: "r", expires: Date.now() + 60_000 }));
    decryptSpy.mockClear();

    expect(await store.backfillAccountEmail("openai")).toBeNull();
    expect(await store.backfillAccountEmail("openai")).toBeNull();
    expect(await store.backfillAccountEmail("openai")).toBeNull();
    expect(decryptSpy).toHaveBeenCalledTimes(1);

    const withEmail = jwt({ email: "first@example.com" });
    await store.modify("openai", async () => ({ type: "oauth", access: withEmail, refresh: "r", expires: Date.now() + 60_000 }));
    expect(store.metadata()[0]?.accountEmail).toBe("first@example.com");

    // Routine refresh without an email claim retains the signed-in account's email.
    await store.modify("openai", async () => ({ type: "oauth", access: "refreshed-opaque", refresh: "r2", expires: Date.now() + 120_000 }));
    expect(store.metadata()[0]?.accountEmail).toBe("first@example.com");

    // A fresh login to another account without an email claim must not inherit the old account's email.
    store.markFreshLogin("openai", true);
    await store.modify("openai", async () => ({ type: "oauth", access: "new-account-opaque", refresh: "r3", expires: Date.now() + 180_000 }));
    expect(store.metadata()[0]?.accountEmail).toBeUndefined();
  });
});
