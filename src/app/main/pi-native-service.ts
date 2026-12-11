import { createModels, getSupportedThinkingLevels, type Api, type AuthContext, type AuthInteraction, type AuthType, type Model, type ModelAuth, type MutableModels, type Provider } from "@earendil-works/pi-ai";
import type { ChatGPTPlanStatus, DiscoveredModel, PiNativeFactory, PiNativeProviderSummary } from "@shared/types.js";
import type { AppPaths } from "./paths.js";
import { describeSafeStorage, encryptKey, decryptKey } from "./safe-storage.js";
import { assertNativeKey, PiNativeCredentialStore, PiNativeFault, type PiNativeConnectionMetadata, type PiNativeStorageAdapter } from "./pi-native-credentials.js";
import { auditNativeFactory, loadNativeFactories, OPENROUTER_BASE_URL, OPENAI_BASE_URL } from "./pi-native-inventory.js";

export { PiNativeFault, type PiNativeStorageAdapter } from "./pi-native-credentials.js";
export const denyNativeAuthContext: AuthContext = { env: async () => undefined, fileExists: async () => false };
const defaultStorage: PiNativeStorageAdapter = { describe: describeSafeStorage, encrypt: encryptKey, decrypt: decryptKey };
const MAX_CATALOG_BYTES = 4 * 1024 * 1024;
const CATALOG_MAX_AGE_MS = 15 * 60 * 1000;
const CATALOG_URL = `${OPENROUTER_BASE_URL}/models/user`;
type Catalog = { at: number; models: readonly DiscoveredModel[]; exact: ReadonlyMap<string, Model<Api>> };
type Attempt = { controller: AbortController };

async function readCatalog(response: Response, signal: AbortSignal, url: string): Promise<unknown> {
  if (!response.ok || response.redirected || (response.url && response.url !== url) || !response.body) throw new PiNativeFault("permission");
  const length = response.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_CATALOG_BYTES)) throw new PiNativeFault("permission");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      if (signal.aborted) throw new PiNativeFault("interrupted");
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_CATALOG_BYTES) throw new PiNativeFault("permission");
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks, size).toString("utf8")) as unknown;
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}

/** App-owned native connection identity, local status and explicit auth/catalog operations.
 * No SDK model refresh is called; the pinned OpenRouter account catalog helper follows
 * redirects and treats some rejected keys as a static catalog, which is unsafe here.
 */
export class PiNativeService {
  readonly #store: PiNativeCredentialStore;
  readonly #models: MutableModels;
  readonly #factories = new Map<string, Provider>();
  readonly #catalogs = new Map<string, Catalog>();
  readonly #attempts = new Map<string, Attempt>();
  readonly #lifetime = new Map<string, AbortController>();
  readonly #disconnecting = new Set<string>();
  readonly #refreshing = new Set<string>();
  readonly #generation = new Map<string, number>();
  #initialized = false;
  #disposed = false;
  #storageOkay = false;

  constructor(paths: AppPaths, storage: PiNativeStorageAdapter = defaultStorage, readonly fetcher: typeof fetch = fetch) {
    this.#store = new PiNativeCredentialStore(paths, storage);
    this.#models = createModels({ credentials: this.#store, authContext: denyNativeAuthContext });
  }

  async initialize(): Promise<void> {
    if (this.#initialized) return;
    if (this.#disposed) throw new PiNativeFault("route");
    try {
      const factories = await loadNativeFactories();
      await this.#store.initialize(factories.map(p => p.id));
      for (const provider of factories) {
        this.#factories.set(provider.id, provider);
        if (auditNativeFactory(provider).factory.apiKeyAvailable) {
          // Register only the audited mode, not the sibling OAuth implementation.
          this.#models.setProvider({ ...provider, auth: { apiKey: provider.auth.apiKey } });
        }
      }
      try { await this.#store.assertProtected(); this.#storageOkay = true; } catch { this.#storageOkay = false; }
      this.#initialized = true;
    } catch { throw new PiNativeFault("storage"); }
  }

  async inventory(): Promise<readonly PiNativeFactory[]> {
    await this.initialize();
    return Array.from(this.#factories.values(), p => auditNativeFactory(p).factory);
  }

  #metadata(id: string): PiNativeConnectionMetadata | undefined { return this.#store.metadata().find(row => row.id === id); }
  #upstream(id: string): PiNativeConnectionMetadata | undefined { return this.#store.metadata().find(row => row.upstreamId === id); }
  #allowed(id: string): boolean {
    const factory = this.#factories.get(id);
    return !!factory && auditNativeFactory(factory).factory.apiKeyAvailable;
  }
  #state(row: PiNativeConnectionMetadata): ChatGPTPlanStatus["state"] {
    if (this.#attempts.has(row.upstreamId)) return "connecting";
    if (this.#disconnecting.has(row.upstreamId) || !row.type) return "disconnected";
    if (this.#disposed || !this.#storageOkay || !this.#allowed(row.upstreamId) || row.type !== "api_key") return "reconnect-required";
    return "connected";
  }
  #catalog(id: string): Catalog | undefined {
    const catalog = this.#catalogs.get(id);
    return catalog && Date.now() - catalog.at < CATALOG_MAX_AGE_MS ? catalog : undefined;
  }
  get(id: string): PiNativeProviderSummary | undefined {
    const row = this.#metadata(id);
    if (!row) return undefined;
    const connectionState = this.#state(row);
    const catalog = connectionState === "connected" ? this.#catalog(id) : undefined;
    return { kind: "pi-native", id: row.id, upstreamId: row.upstreamId, label: this.#factories.get(row.upstreamId)?.name ?? row.upstreamId,
      connectionState, models: catalog?.models ?? [], modelConfigs: [], createdAt: row.createdAt, updatedAt: row.updatedAt,
      lastDiscovery: catalog ? { at: new Date(catalog.at).toISOString(), ok: true, modelCount: catalog.models.length } : null };
  }
  list(): readonly PiNativeProviderSummary[] { return this.#store.metadata().flatMap(row => this.get(row.id) ?? []); }
  status(id: string): ChatGPTPlanStatus {
    const row = this.#metadata(id) ?? this.#upstream(id);
    return { providerId: row?.id ?? null, state: row ? this.#state(row) : this.#attempts.has(id) ? "connecting" : "disconnected" };
  }

  #epoch(upstreamId: string): number { return this.#generation.get(upstreamId) ?? 0; }
  #invalidate(upstreamId: string): void {
    this.#generation.set(upstreamId, this.#epoch(upstreamId) + 1);
    this.#lifetime.get(upstreamId)?.abort();
    this.#lifetime.delete(upstreamId);
    this.#store.invalidate(upstreamId);
    const row = this.#upstream(upstreamId);
    if (row) this.#catalogs.delete(row.id);
  }

  async connect(_upstreamId: string, _interaction: AuthInteraction, _mode: AuthType = "oauth"): Promise<PiNativeProviderSummary> {
    // No audited OAuth transport yet. Explicit API key input uses saveKey.
    throw new PiNativeFault("unsupported");
  }

  async saveKey(upstreamId: string, key: string): Promise<PiNativeProviderSummary> {
    await this.initialize();
    if (this.#disposed || !this.#allowed(upstreamId)) throw new PiNativeFault("unsupported");
    if (this.#attempts.has(upstreamId) || this.#disconnecting.has(upstreamId)) throw new PiNativeFault("route");
    assertNativeKey(key);
    if (upstreamId === "openai" && !key.startsWith("sk-")) throw new PiNativeFault("permission");
    const attempt: Attempt = { controller: new AbortController() };
    const old = this.#upstream(upstreamId);
    this.#invalidate(upstreamId);
    this.#attempts.set(upstreamId, attempt);
    const signal = attempt.controller.signal;
    const epoch = this.#epoch(upstreamId);
    let committed = false;
    try {
      await this.#store.assertProtected();
      this.#storageOkay = true;
      if (signal.aborted || this.#epoch(upstreamId) !== epoch) throw new PiNativeFault("interrupted");
      let prompted = false;
      const credential = await this.#models.login(upstreamId, "api_key", { signal, prompt: async prompt => {
        if (signal.aborted || prompted || prompt.type !== "secret") throw new PiNativeFault("interrupted");
        prompted = true;
        return key;
      }, notify: () => { throw new PiNativeFault("permission"); } });
      committed = true;
      if (credential.type !== "api_key" || credential.key !== key || credential.env !== undefined || !prompted) throw new PiNativeFault("permission");
      if (signal.aborted || this.#epoch(upstreamId) !== epoch || this.#disposed) throw new PiNativeFault("interrupted");
      this.#attempts.delete(upstreamId);
      const row = this.#upstream(upstreamId);
      const summary = row && this.get(row.id);
      if (!summary || summary.connectionState !== "connected") throw new PiNativeFault("storage");
      return summary;
    } catch (error) {
      // A cancellation can arrive after the atomic credential commit but before
      // the SDK returns. Tombstone that new credential unless disconnect owns it.
      const row = this.#upstream(upstreamId);
      if ((committed || (row?.type && row.updatedAt !== old?.updatedAt)) && !this.#disconnecting.has(upstreamId)) {
        try { await this.#store.delete(upstreamId); } catch { this.#storageOkay = false; }
      }
      if (signal.aborted || this.#epoch(upstreamId) !== epoch) throw new PiNativeFault("interrupted");
      if (error instanceof PiNativeFault) { if (error.kind === "storage") this.#storageOkay = false; throw error; }
      throw new PiNativeFault("storage");
    } finally { if (this.#attempts.get(upstreamId) === attempt) this.#attempts.delete(upstreamId); }
  }

  cancel(upstreamId: string): void {
    const attempt = this.#attempts.get(upstreamId);
    if (attempt) { attempt.controller.abort(); this.#invalidate(upstreamId); }
  }

  async disconnect(id: string): Promise<void> {
    const row = this.#metadata(id);
    if (!row || this.#disconnecting.has(row.upstreamId)) throw new PiNativeFault("route");
    const upstreamId = row.upstreamId;
    this.#disconnecting.add(upstreamId);
    this.#attempts.get(upstreamId)?.controller.abort();
    this.#invalidate(upstreamId);
    try { await this.#store.delete(upstreamId); }
    catch { this.#storageOkay = false; throw new PiNativeFault("storage"); }
    finally { this.#disconnecting.delete(upstreamId); }
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    for (const [id, attempt] of this.#attempts) { attempt.controller.abort(); this.#invalidate(id); }
    for (const controller of this.#lifetime.values()) controller.abort();
    this.#lifetime.clear();
    this.#catalogs.clear();
  }

  async withAuth<T>(id: string, signal: AbortSignal | undefined, operation: (auth: ModelAuth, signal: AbortSignal) => Promise<T>): Promise<T> {
    const row = this.#metadata(id);
    if (!row || this.#state(row) !== "connected") throw new PiNativeFault("route");
    const upstream = row.upstreamId;
    const epoch = this.#epoch(upstream);
    let lifetime = this.#lifetime.get(upstream);
    if (!lifetime) this.#lifetime.set(upstream, lifetime = new AbortController());
    const combined = signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal;
    const check = () => {
      if (combined.aborted || this.#epoch(upstream) !== epoch || this.#disposed) throw new PiNativeFault("interrupted");
      if (this.get(id)?.connectionState !== "connected") throw new PiNativeFault("route");
    };
    check();
    let auth: ModelAuth;
    try {
      const resolution = await this.#models.getAuth(upstream, { signal: combined });
      check();
      if (!resolution || resolution.source !== "stored credential" || resolution.env !== undefined || resolution.auth.headers !== undefined || resolution.auth.baseUrl !== undefined)
        throw new PiNativeFault("permission");
      assertNativeKey(resolution.auth.apiKey);
      if (upstream === "openai" && !resolution.auth.apiKey.startsWith("sk-")) throw new PiNativeFault("permission");
      auth = { apiKey: resolution.auth.apiKey };
    } catch (error) {
      check();
      if (error instanceof PiNativeFault) throw error;
      this.#storageOkay = false;
      throw new PiNativeFault("storage");
    }
    const result = await operation(auth, combined);
    check();
    return result;
  }

  async refresh(id: string): Promise<readonly DiscoveredModel[]> {
    if (this.#refreshing.has(id)) throw new PiNativeFault("route");
    this.#refreshing.add(id);
    this.#catalogs.delete(id);
    try {
      return await this.withAuth(id, AbortSignal.timeout(15_000), async (auth, signal) => {
        const upstream = this.get(id)?.upstreamId;
        const provider = upstream && this.#factories.get(upstream);
        if (!provider || !auth.apiKey || !["openai", "openrouter"].includes(provider.id)) throw new PiNativeFault("route");
        const openai = provider.id === "openai";
        const url = openai ? `${OPENAI_BASE_URL}/models` : CATALOG_URL;
        try {
          const response = await this.fetcher(url, { method: "GET", headers: { accept: "application/json", authorization: `Bearer ${auth.apiKey}` }, redirect: "error", signal });
          const body = await readCatalog(response, signal, url);
          if (typeof body !== "object" || body === null || !("data" in body) || !Array.isArray(body.data)) throw new PiNativeFault("permission");
          const allowed = new Set<string>();
          for (const entry of body.data) {
            if (typeof entry === "object" && entry !== null && typeof entry.id === "string" && entry.id.length <= 256) allowed.add(entry.id);
          }
          const exact = new Map<string, Model<Api>>();
          const models: DiscoveredModel[] = [];
          for (const model of provider.getModels()) {
            if (model.provider !== provider.id || model.api !== (openai ? "openai-responses" : "openai-completions") || model.baseUrl !== (openai ? OPENAI_BASE_URL : OPENROUTER_BASE_URL) ||
              model.id.startsWith("openrouter/") || !model.input.includes("text") || !allowed.has(model.id) || model.id.includes(auth.apiKey)) continue;
            exact.set(model.id, model);
            models.push({ id: model.id, displayName: model.name, ownedBy: null, contextLength: model.contextWindow, maxOutputTokens: model.maxTokens, inputModalities: [...model.input],
              thinkingLevels: getSupportedThinkingLevels(model), metadataSource: "pi", reportedThinkingLevelMap: null });
          }
          if (signal.aborted) throw new PiNativeFault("interrupted");
          this.#catalogs.set(id, { at: Date.now(), models, exact });
          return models;
        } catch (error) {
          if (signal.aborted) throw new PiNativeFault("interrupted");
          if (error instanceof PiNativeFault) throw error;
          throw new PiNativeFault("permission");
        }
      });
    } catch (error) { this.#catalogs.delete(id); throw error; }
    finally { this.#refreshing.delete(id); }
  }

  assertAvailable(id: string, modelId: string): void {
    if (this.get(id)?.connectionState !== "connected" || !this.#catalog(id)?.exact.has(modelId)) throw new PiNativeFault("route");
  }
  getModel(id: string, modelId: string): Model<Api> {
    this.assertAvailable(id, modelId);
    return this.#catalog(id)!.exact.get(modelId)!;
  }
}
