import { readFile } from "node:fs/promises";
import { keyFile } from "./paths.js";
import { ensureDir, newId, readJson, writeJsonAtomic } from "./fs.js";
import type { CredentialStorageAdapter } from "./router-host.js";

import type {
  ApiCompatibleProviderSummary,
  DiscoveredModel,
  DiscoverySnapshot,
  ProviderInput,
  ThinkingLevelMap,
} from "@shared/types.js";
import type { AppPaths } from "./paths.js";

const defaultVault: Pick<CredentialStorageAdapter, "encrypt" | "decrypt"> = {
  encrypt: async plaintext => (await import("./safe-storage.js")).encryptKey(plaintext),
  decrypt: async blob => (await import("./safe-storage.js")).decryptKey(blob),
};

interface ProviderRecord extends ApiCompatibleProviderSummary {
  readonly thinkingLevelMap: ThinkingLevelMap;
}

// Version 1 predates both the kind discriminator and model-specific configuration.
// An absent kind alone denotes a legacy record; never dispatch other kinds as API keys.
type LegacyFields = "models" | "modelConfigs" | "manualModelIds";
type StoredProvider = Omit<ProviderRecord, "kind" | LegacyFields> &
  Partial<Pick<ProviderRecord, LegacyFields>> & { readonly kind?: unknown };

interface ProviderFile {
  readonly version: 1;
  readonly providers: readonly StoredProvider[];
}

const EMPTY: ProviderFile = { version: 1, providers: [] };

export class ProviderStore {
  readonly #paths: AppPaths;
  #cache = new Map<string, ProviderRecord>();

  constructor(paths: AppPaths, private readonly vault: Pick<CredentialStorageAdapter, "encrypt" | "decrypt"> = defaultVault) {
    this.#paths = paths;
  }

  async load(): Promise<void> {
    const file = await readJson<ProviderFile>(this.#paths.providersFile, EMPTY);
    const loaded = new Map<string, ProviderRecord>();
    for (const provider of file.providers) {
      if (provider.kind !== undefined && provider.kind !== "api-compatible") {
        throw new Error("Unsupported saved provider kind in this version of YapExam");
      }
      loaded.set(provider.id, {
        kind: "api-compatible",
        id: provider.id,
        label: provider.label,
        baseUrl: provider.baseUrl,
        hasKey: provider.hasKey,
        thinkingLevelMap: provider.thinkingLevelMap ?? {},
        createdAt: provider.createdAt,
        updatedAt: provider.updatedAt,
        lastDiscovery: provider.lastDiscovery,
        models: provider.models ?? [],
        modelConfigs: provider.modelConfigs ?? [],
        manualModelIds: provider.manualModelIds ?? [],
      });
    }
    this.#cache = loaded;
  }

  list(): readonly ApiCompatibleProviderSummary[] {
    return [...this.#cache.values()].map((provider) => ({ ...provider }));
  }

  get(providerId: string): ProviderRecord | undefined {
    return this.#cache.get(providerId);
  }

  count(): number {
    return this.#cache.size;
  }

  async save(input: ProviderInput, providerId: string): Promise<ApiCompatibleProviderSummary> {
    if (input.kind !== undefined && input.kind !== "api-compatible") {
      throw new Error("Only API-compatible providers can be saved here");
    }
    const now = new Date().toISOString();
    const previous = input.id ? this.#cache.get(input.id) : undefined;
    // Match load() field order so the serialized Formatter route digest survives restart.
    const record: ProviderRecord = {
      kind: "api-compatible",
      id: providerId,
      label: input.label,
      baseUrl: input.baseUrl,
      hasKey: input.apiKey === null ? (previous?.hasKey ?? false) : input.apiKey.length > 0,
      thinkingLevelMap: { ...(input.thinkingLevelMap ?? previous?.thinkingLevelMap ?? {}) },
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
      lastDiscovery: previous?.lastDiscovery ?? null,
      models: previous?.models ?? [],
      modelConfigs: [...(input.modelConfigs ?? previous?.modelConfigs ?? [])],
      manualModelIds: [...new Set((input.manualModelIds ?? previous?.manualModelIds ?? []).map((id) => id.trim()).filter(Boolean))],
    };

    // Write the encrypted key before publishing metadata. If encryption fails,
    // the old provider remains intact and the key never reaches providers.json.
    if (input.apiKey !== null) {
      await ensureDir(this.#paths.keysDir);
      if (input.apiKey.length === 0) {
        const { rm } = await import("node:fs/promises");
        await rm(keyFile(this.#paths, providerId), { force: true });
      } else {
        const encrypted = await this.vault.encrypt(input.apiKey);
        await writeFileMode600(keyFile(this.#paths, providerId), encrypted.blob);
      }
    }

    this.#cache.set(providerId, record);
    await this.#flush();
    return { ...record };
  }

  async delete(providerId: string): Promise<void> {
    if (!this.#cache.delete(providerId)) return;
    const { rm } = await import("node:fs/promises");
    await rm(keyFile(this.#paths, providerId), { force: true });
    await this.#flush();
  }

  async readKey(providerId: string): Promise<string | null> {
    const provider = this.#cache.get(providerId);
    if (!provider?.hasKey) return null;
    try {
      const blob = await readFile(keyFile(this.#paths, providerId));
      const decrypted = await this.vault.decrypt(blob);
      if (decrypted.shouldReEncrypt) {
        const encrypted = await this.vault.encrypt(decrypted.plaintext);
        await writeFileMode600(keyFile(this.#paths, providerId), encrypted.blob);
      }
      return decrypted.plaintext;
    } catch {
      return null;
    }
  }

  async setDiscovery(providerId: string, snapshot: DiscoverySnapshot, models?: readonly DiscoveredModel[]): Promise<void> {
    const provider = this.#cache.get(providerId);
    if (!provider) return;
    this.#cache.set(providerId, {
      ...provider,
      ...(models ? { models: [...models] } : {}),
      lastDiscovery: snapshot,
      updatedAt: new Date().toISOString(),
    });
    await this.#flush();
  }

  async modelsPath(providerId: string): Promise<readonly DiscoveredModel[]> {
    return this.#cache.get(providerId)?.models ?? [];
  }

  async #flush(): Promise<void> {
    await writeJsonAtomic(this.#paths.providersFile, {
      version: 1,
      providers: [...this.#cache.values()],
    } satisfies ProviderFile);
  }
}

async function writeFileMode600(path: string, data: Uint8Array): Promise<void> {
  // Set private permissions on an exclusive new file, then publish it.
  // The mode is guaranteed at creation even when replacing an existing key;
  // Android's supported filesystem bridge does not need a separate chmod.
  const { rename, rm, writeFile } = await import("node:fs/promises");
  const temporary = `${path}.${newId()}.tmp`;
  try {
    await writeFile(temporary, data, { mode: 0o600, flag: "wx" });
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}
