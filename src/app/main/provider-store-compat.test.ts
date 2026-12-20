import { mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import type { ProviderInput, RoleRouting } from "@shared/types.js";
import { resolveRole } from "./analysis/role-resolution.js";
import { appPaths, keyFile, subjectFile } from "./paths.js";
import { ProviderStore } from "./provider-store.js";
import { decryptKey, encryptKey } from "./safe-storage.js";
import { SettingsStore } from "./settings-store.js";
import { SubjectStore } from "./subject-store.js";
import { trackTempDir } from "./test-support/temp-dirs.js";

// Synthetic ciphertext stands in for an existing OS-protected blob. No real keyring or network.
vi.mock("./safe-storage.js", () => ({ decryptKey: vi.fn(), encryptKey: vi.fn() }));
vi.mock("node:fs/promises", async importOriginal => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return { ...fs, rename: vi.fn(fs.rename) };
});
const id = "a".repeat(32);
const legacy = {
  id, label: "Saved endpoint", baseUrl: "https://example.invalid/v1", hasKey: true,
  manualModelIds: ["manual"], thinkingLevelMap: { high: "high" },
  models: [{ id: "listed", ownedBy: null, contextLength: null, inputModalities: ["text"], reportedThinkingLevelMap: null }],
  modelConfigs: [{ modelId: "listed", thinking: { mode: "reported" as const } }],
  createdAt: "2026-01-01", updatedAt: "2026-02-01", lastDiscovery: { at: "2026-02-01", ok: true, modelCount: 1 },
};

describe("provider kind compatibility", () => {
  it("opens a kindless profile without rewriting it and preserves key, catalog and effective routes across edit/restart", async () => {
    const paths = appPaths(await trackTempDir("yap-provider-compat-"));
    const providers = JSON.stringify({ version: 1, providers: [legacy] });
    await writeFile(paths.providersFile, providers);
    await mkdir(paths.keysDir);
    const blob = Buffer.from([42, 97, 8]);
    await writeFile(keyFile(paths, id), blob);
    vi.mocked(decryptKey).mockResolvedValue({ plaintext: "test-only-key", shouldReEncrypt: false });
    const route: RoleRouting = { model: { providerId: id, modelId: "listed" }, thinking: { kind: "preset", level: "high" }, temperature: null, maxOutputTokens: 1024 };
    const settings = JSON.stringify({ version: 1, roleRouting: { grader: route, formatter: route } });
    await writeFile(paths.settingsFile, settings);
    const override = { ...route, model: { providerId: id, modelId: "manual" } };
    const subject = await new SubjectStore(paths).create("Legacy", { schemaId: null, customModels: [], roleOverrides: { grader: override } });
    const subjectBytes = await readFile(subjectFile(paths, subject.id));

    async function reopen(label: string) {
      const store = new ProviderStore(paths);
      await store.load();
      expect(store.list()).toEqual([{ ...legacy, label, updatedAt: expect.any(String), kind: "api-compatible" }]);
      expect(await store.readKey(id)).toBe("test-only-key");
      expect(decryptKey).toHaveBeenCalledWith(blob);
      const global = new SettingsStore(paths);
      await global.load();
      const loaded = await new SubjectStore(paths).get(subject.id);
      expect(loaded).toBeDefined();
      expect(resolveRole("grader", global.roleRouting, loaded?.settings.roleOverrides)).toMatchObject({ model: override.model, origin: "subject" });
      expect(resolveRole("formatter", global.roleRouting, loaded?.settings.roleOverrides)).toMatchObject({ model: route.model, origin: "global" });
      return store;
    }
    const first = await reopen(legacy.label);
    expect(await readFile(paths.providersFile, "utf8")).toBe(providers);
    // Untagged legacy save request: no key or model settings are being replaced.
    await first.save({ id, label: "Renamed", baseUrl: legacy.baseUrl, apiKey: null }, id);
    expect(JSON.parse(await readFile(paths.providersFile, "utf8")).providers[0].kind).toBe("api-compatible");
    const reopened = await reopen("Renamed");
    expect(JSON.stringify(reopened.get(id))).toBe(JSON.stringify(first.get(id)));
    expect(encryptKey).not.toHaveBeenCalled();
    expect(await readFile(keyFile(paths, id))).toEqual(blob);
    expect(await readFile(paths.settingsFile, "utf8")).toBe(settings);
    expect(await readFile(subjectFile(paths, subject.id))).toEqual(subjectBytes);
  });

  it("keeps desktop ciphertext private through create, rotation and re-encryption", async () => {
    const paths = appPaths(await trackTempDir("yap-provider-private-"));
    const key = keyFile(paths, id);
    const vault = {
      encrypt: vi.fn().mockResolvedValueOnce({ blob: Buffer.of(1) }).mockResolvedValueOnce({ blob: Buffer.of(2) })
        .mockResolvedValueOnce({ blob: Buffer.of(3) }).mockResolvedValueOnce({ blob: Buffer.of(4) }),
      decrypt: vi.fn().mockResolvedValue({ plaintext: "fixture-only", shouldReEncrypt: true }),
    };
    const store = new ProviderStore(paths, vault);
    const input = { id: null, label: "Fixture", baseUrl: "https://example.invalid/v1", apiKey: "fixture-only" };
    const verify = async (byte: number) => {
      expect(await readFile(key)).toEqual(Buffer.of(byte));
      if (process.platform !== "win32") expect((await stat(key)).mode & 0o777).toBe(0o600);
    };
    await store.save(input, id); await verify(1);
    await store.save({ ...input, id }, id); await verify(2);
    expect(await store.readKey(id)).toBe("fixture-only"); await verify(3);
    vi.mocked(rename).mockRejectedValueOnce(new Error("injected rename failure"));
    await expect(store.save({ ...input, id }, id)).rejects.toThrow("injected rename failure");
    await verify(3);
    expect(await readdir(paths.keysDir)).toEqual([id + ".bin"]);
  });

  it("keeps pre-catalog defaults and tags newly created keyless providers", async () => {
    const paths = appPaths(await trackTempDir("yap-provider-create-"));
    const { models, manualModelIds, modelConfigs, ...old } = legacy;
    await writeFile(paths.providersFile, JSON.stringify({ version: 1, providers: [old] }));
    const store = new ProviderStore(paths);
    await store.load();
    expect(store.get(id)).toMatchObject({ kind: "api-compatible", models: [], manualModelIds: [], modelConfigs: [] });
    const newId = "b".repeat(32);
    await store.save({ id: null, kind: "api-compatible", label: "Local", baseUrl: "http://localhost", apiKey: null, thinkingLevelMap: {} }, newId);
    const restarted = new ProviderStore(paths);
    await restarted.load();
    expect(restarted.get(newId)).toMatchObject({ kind: "api-compatible", hasKey: false });
    expect(await restarted.readKey(newId)).toBeNull();
  });

  it.each(["chatgpt-plan", "unknown-kind", null])("never interprets explicit kind %s as an API-key provider", async kind => {
    const paths = appPaths(await trackTempDir("yap-provider-kind-"));
    const raw = JSON.stringify({ version: 1, providers: [legacy, { ...legacy, id: "b".repeat(32), kind }] });
    await writeFile(paths.providersFile, raw);
    const store = new ProviderStore(paths);
    await expect(store.load()).rejects.toThrow("Unsupported saved provider kind");
    expect(store.list()).toEqual([]);
    // IPC payloads are untyped at runtime: exercise the store guard as well as the TS contract.
    await expect(store.save({ ...legacy, kind, apiKey: null } as unknown as ProviderInput, id)).rejects.toThrow("Only API-compatible");
    expect(await readFile(paths.providersFile, "utf8")).toBe(raw);
  });
});
