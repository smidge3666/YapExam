import { createModels, getSupportedThinkingLevels, ModelsError, type Api, type AuthContext, type AuthInteraction, type AuthType, type Model, type MutableModels, type Provider } from "@earendil-works/pi-ai";
import type { DiscoveredModel, PiNativeConnectionState, PiNativeFactory, PiNativeProviderSummary, PiNativeStatus } from "@shared/types.js";
import type { AppPaths } from "./paths.js";
import { assertNativeKey, ensureNativeDeviceId, nativeDeviceId, PiNativeCredentialStore, PiNativeFault, type PiNativeConnectionMetadata, type PiNativeStorageAdapter } from "./pi-native-credentials.js";
import { auditNativeFactory, loadNativeFactories } from "./pi-native-inventory.js";
import { callNativeModel, NativeTransportFault, validateNativeInput, type NativeModelInput, type NativeModelResponse } from "./pi-native-transport.js";
import { qaBudgetEnabled } from "./qa-budget.js";

export { PiNativeFault, type PiNativeStorageAdapter } from "./pi-native-credentials.js";
export const denyNativeAuthContext: AuthContext = { env: async () => undefined, fileExists: async () => false };
const defaultStorage: PiNativeStorageAdapter = {
  describe: async () => (await import("./safe-storage.js")).describeSafeStorage(),
  encrypt: async plaintext => (await import("./safe-storage.js")).encryptKey(plaintext),
  decrypt: async blob => (await import("./safe-storage.js")).decryptKey(blob),
};
type Attempt = { controller: AbortController };

function projectModel(model: Model<Api>): DiscoveredModel {
  return { id: model.id, displayName: model.name, ownedBy: null, contextLength: model.contextWindow,
    maxOutputTokens: model.maxTokens, inputModalities: [...model.input], thinkingLevels: getSupportedThinkingLevels(model),
    metadataSource: "pi", reportedThinkingLevelMap: null };
}

/** Local credentials and stable connection identity; the pinned Pi runtime owns the
 * provider protocols and OAuth lifecycle. Catalog reads never resolve credentials. */
export class PiNativeService {
  readonly #store: PiNativeCredentialStore;
  readonly #models: MutableModels;
  readonly #factories = new Map<string, Provider>();
  readonly #attempts = new Map<string, Attempt>();
  readonly #lifetime = new Map<string, AbortController>();
  readonly #disconnecting = new Set<string>();
  readonly #generation = new Map<string, number>();
  readonly #reconnectRequired = new Set<string>();
  #initializing?: Promise<void>;
  #disposed = false;
  #storageOkay = false;

  constructor(readonly paths: AppPaths, storage: PiNativeStorageAdapter = defaultStorage, readonly fetcher: typeof fetch = fetch) {
    this.#store = new PiNativeCredentialStore(paths, storage);
    this.#models = createModels({ credentials: this.#store, authContext: denyNativeAuthContext, identity: { userAgent: { custom: "YapExam" } } });
  }

  async initialize(): Promise<void> {
    if (this.#disposed) throw new PiNativeFault("route");
    this.#initializing ??= this.#initialize().catch(error => { this.#initializing = undefined; throw error; });
    await this.#initializing;
  }

  async #initialize(): Promise<void> {
    try {
      const factories = await loadNativeFactories();
      await this.#store.initialize(factories.map(p => p.id));
      for (const provider of factories) {
        this.#factories.set(provider.id, provider);
        if (auditNativeFactory(provider).available) this.#models.setProvider(provider);
      }
      try { await this.#store.assertProtected(); this.#storageOkay = true; } catch { this.#storageOkay = false; }
      // The installation identity is required for OAuth login, not inventory,
      // existing connections or API-key authentication.
      await ensureNativeDeviceId(this.paths).catch(() => undefined);
    } catch { throw new PiNativeFault("storage"); }
  }

  async inventory(): Promise<readonly PiNativeFactory[]> {
    await this.initialize();
    return Array.from(this.#factories.values(), p => auditNativeFactory(p));
  }

  #metadata(id: string): PiNativeConnectionMetadata | undefined { return this.#store.metadata().find(row => row.id === id); }
  #upstream(id: string): PiNativeConnectionMetadata | undefined { return this.#store.metadata().find(row => row.upstreamId === id); }
  #allowed(id: string, type: AuthType): boolean {
    const provider = this.#factories.get(id);
    if (!provider) return false;
    const factory = auditNativeFactory(provider);
    return type === "api_key" ? factory.apiKeyAvailable : factory.oauthAvailable;
  }
  #state(row: PiNativeConnectionMetadata): PiNativeConnectionState {
    if (this.#disconnecting.has(row.upstreamId)) return "disconnected";
    if (this.#attempts.has(row.upstreamId)) return "connecting";
    if (!row.type) return "disconnected";
    if (this.#disposed || !this.#storageOkay || this.#reconnectRequired.has(row.upstreamId) ||
      !this.#allowed(row.upstreamId, row.type)) return "reconnect-required";
    return "connected";
  }
  get(id: string): PiNativeProviderSummary | undefined {
    const row = this.#metadata(id);
    if (!row) return undefined;
    const connectionState = this.#state(row);
    const provider = this.#factories.get(row.upstreamId);
    const models = connectionState === "connected" ? (provider?.getModels() ?? []).filter(model => model.type === "chat" && model.input.includes("text")).map(projectModel) : [];
    const accountEmail = connectionState === "connected" || connectionState === "reconnect-required" ? (row.accountEmail ?? null) : null;
    return { kind: "pi-native", id: row.id, upstreamId: row.upstreamId, label: provider?.name ?? row.upstreamId,
      connectionState, authType: row.type, ...(accountEmail ? { accountEmail } : {}), models, modelConfigs: [], createdAt: row.createdAt, updatedAt: row.updatedAt, lastDiscovery: null };
  }
  /** Pin the active login for the lifetime of a paper scan. A routine OAuth
   * refresh rewrites updatedAt, but only a login or disconnect changes the epoch. */
  structureRoute(id: string) {
    const summary = this.get(id);
    if (summary?.authType !== "oauth") return summary;
    const { updatedAt: _updatedAt, accountEmail: _accountEmail, ...route } = summary;
    return { ...route, loginEpoch: this.#epoch(summary.upstreamId) };
  }
  list(): readonly PiNativeProviderSummary[] { return this.#store.metadata().flatMap(row => this.get(row.id) ?? []); }
  status(id: string): Omit<PiNativeStatus, "prompt"> {
    const row = this.#metadata(id) ?? this.#upstream(id);
    if (row?.type === "oauth" && !row.accountEmail && this.#storageOkay) {
      void this.#store.backfillAccountEmail(row.upstreamId);
    }
    return { providerId: row?.id ?? null, authType: row?.type ?? null,
      ...(row?.type && row.accountEmail ? { accountEmail: row.accountEmail } : {}),
      state: row ? this.#state(row) : this.#attempts.has(id) ? "connecting" : "disconnected" };
  }

  #epoch(upstreamId: string): number { return this.#generation.get(upstreamId) ?? 0; }
  #invalidate(upstreamId: string): void {
    this.#generation.set(upstreamId, this.#epoch(upstreamId) + 1);
    this.#lifetime.get(upstreamId)?.abort();
    this.#lifetime.delete(upstreamId);
    this.#store.invalidate(upstreamId);
  }

  async connect(upstreamId: string, interaction: AuthInteraction): Promise<PiNativeProviderSummary> {
    return this.#login(upstreamId, "oauth", interaction);
  }

  async saveKey(upstreamId: string, key: string): Promise<PiNativeProviderSummary> {
    assertNativeKey(key);
    let prompted = false;
    return this.#login(upstreamId, "api_key", {
      prompt: async prompt => {
        if (prompted || prompt.type !== "secret") throw new PiNativeFault("permission");
        prompted = true;
        return key;
      },
      notify: () => { throw new PiNativeFault("permission"); },
    }, credential => credential.type === "api_key" && credential.key === key && credential.env === undefined && prompted);
  }

  async #login(upstreamId: string, type: AuthType, interaction: AuthInteraction,
    validate?: (credential: Awaited<ReturnType<MutableModels["login"]>>) => boolean): Promise<PiNativeProviderSummary> {
    await this.initialize();
    if (!this.#allowed(upstreamId, type)) throw new PiNativeFault("unsupported");
    if (this.#disposed || this.#attempts.has(upstreamId) || this.#disconnecting.has(upstreamId)) throw new PiNativeFault("route");
    const attempt: Attempt = { controller: new AbortController() };
    const old = this.#upstream(upstreamId);
    this.#invalidate(upstreamId);
    this.#attempts.set(upstreamId, attempt);
    const signal = interaction.signal ? AbortSignal.any([interaction.signal, attempt.controller.signal]) : attempt.controller.signal;
    const epoch = this.#epoch(upstreamId);
    const check = () => {
      if (signal.aborted || this.#epoch(upstreamId) !== epoch || this.#disposed) throw new PiNativeFault("interrupted");
    };
    let committed = false;
    let identityReady = type !== "oauth";
    try {
      if (type === "oauth") {
        check();
        await ensureNativeDeviceId(this.paths);
        identityReady = true;
        check();
      }
      await this.#store.assertProtected();
      this.#storageOkay = true;
      check();
      this.#store.markFreshLogin(upstreamId, true);
      const credential = await this.#models.login(upstreamId, type, { ...interaction, signal }, {
        getDeviceId: () => nativeDeviceId(this.paths), agentName: "YapExam",
      });
      committed = true;
      if (credential.type !== type || (validate && !validate(credential))) throw new PiNativeFault("permission");
      check();
      this.#reconnectRequired.delete(upstreamId);
      this.#attempts.delete(upstreamId);
      const row = this.#upstream(upstreamId);
      const summary = row && this.get(row.id);
      if (!summary || summary.connectionState !== "connected") throw new PiNativeFault("storage");
      return summary;
    } catch (error) {
      // A cancelled login may have committed just before the SDK returned.
      // Remove that new credential unless a concurrent disconnect owns deletion.
      const row = this.#upstream(upstreamId);
      if ((committed || (row?.type && row.updatedAt !== old?.updatedAt)) && !this.#disconnecting.has(upstreamId)) {
        try { await this.#store.delete(upstreamId); } catch { this.#storageOkay = false; }
      }
      check();
      const cause = error instanceof ModelsError && error.code === "auth" && error.cause instanceof PiNativeFault ? error.cause : error;
      if (cause instanceof PiNativeFault) {
        if (cause.kind === "storage" && identityReady) this.#storageOkay = false;
        throw cause;
      }
      throw new PiNativeFault("permission");
    } finally {
      this.#store.markFreshLogin(upstreamId, false);
      if (this.#attempts.get(upstreamId) === attempt) this.#attempts.delete(upstreamId);
    }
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
    try {
      await this.#store.delete(upstreamId);
      this.#reconnectRequired.delete(upstreamId);
    } catch { this.#storageOkay = false; throw new PiNativeFault("storage"); }
    finally { this.#disconnecting.delete(upstreamId); }
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    for (const [id, attempt] of this.#attempts) { attempt.controller.abort(); this.#invalidate(id); }
    for (const [id, controller] of this.#lifetime) { controller.abort(); this.#store.invalidate(id); }
    this.#lifetime.clear();
  }

  assertAvailable(id: string, modelId: string): void { this.getModel(id, modelId); }

  getModel(id: string, modelId: string): Model<Api> {
    const row = this.#metadata(id);
    const model = row && this.#state(row) === "connected" && this.#models.getModel(row.upstreamId, modelId);
    if (!model || !model.input.includes("text")) throw new PiNativeFault("route");
    return model;
  }

  async dispatch(id: string, input: NativeModelInput, beforeSend?: () => Promise<void>): Promise<NativeModelResponse> {
    if (qaBudgetEnabled()) throw new NativeTransportFault("route");
    const row = this.#metadata(id);
    if (!row || this.#state(row) !== "connected") throw new NativeTransportFault("route");
    const model = this.#models.getModel(row.upstreamId, input.model);
    if (!model) throw new NativeTransportFault("model");
    validateNativeInput(model, input);
    const upstream = row.upstreamId;
    const epoch = this.#epoch(upstream);
    let lifetime = this.#lifetime.get(upstream);
    if (!lifetime) this.#lifetime.set(upstream, lifetime = new AbortController());
    const signal = AbortSignal.any([input.signal, lifetime.signal]);
    const check = () => {
      if (signal.aborted || this.#epoch(upstream) !== epoch || this.#disposed)
        throw new NativeTransportFault(input.signal.reason?.name === "TimeoutError" ? "timeout" : "interrupted");
      if (this.#state(row) !== "connected" || qaBudgetEnabled()) throw new NativeTransportFault("route");
    };
    check();
    try {
      // Resolve explicitly for a typed OAuth refresh failure and the credential-echo
      // check. Models.completeSimple resolves the same stored credential again; Pi
      // owns refresh locking and never falls back to an ambient credential.
      const resolution = await this.#models.getAuth(upstream, { signal, minOAuthValidityMs: 0 });
      check();
      if (!resolution || resolution.env !== undefined || resolution.source !== (row.type === "oauth" ? "OAuth" : "stored credential"))
        throw new NativeTransportFault("permission");
      const response = await callNativeModel(this.#models, model, resolution.auth, { ...input, signal }, async () => {
        check();
        await beforeSend?.();
        check();
      }, this.fetcher);
      check();
      return response;
    } catch (error) {
      const interrupted = signal.aborted;
      if (this.#epoch(upstream) === epoch && !interrupted && !this.#disposed && row.type === "oauth" &&
        ((error instanceof ModelsError && error.code === "oauth") || (error instanceof NativeTransportFault && error.status === 401))) {
        this.#reconnectRequired.add(upstream);
        this.#invalidate(upstream);
      }
      if (error instanceof ModelsError) {
        if (interrupted) throw new NativeTransportFault(input.signal.reason?.name === "TimeoutError" ? "timeout" : "interrupted");
        if (error.code === "auth") this.#storageOkay = false;
        throw new NativeTransportFault("permission");
      }
      throw error;
    }
  }
}
