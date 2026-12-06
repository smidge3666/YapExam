import { rm } from "node:fs/promises";
import type { ChatGPTPlanProviderSummary, ChatGPTPlanStatus, DiscoveredModel } from "@shared/types.js";
import { readJson, writeJsonAtomic } from "./fs.js";
import { chatGPTPlanCatalogFile, type AppPaths } from "./paths.js";
import { fetchPlanCatalog, parsePlanCatalog } from "./chatgpt-plan-catalog.js";
import { callPlanResponses, PlanTransportFault, planAbort, type PlanResponseInput, type PlanResponse } from "./chatgpt-plan-transport.js";
import { PlanAuthFault } from "./chatgpt-plan-auth.js";
import { assertPlanModelOptions, enrichPlanCatalog, loadPiCatalog } from "./pi-catalog.js";

/** This dependency never crosses IPC. A resource token is scoped to one operation. */
export interface PlanAuthBoundary {
  initialize(): Promise<void>;
  summary(): ChatGPTPlanStatus;
  connect(signal?: AbortSignal): Promise<void>;
  cancel(): void;
  disconnect(): Promise<{ revocation: "confirmed" | "unconfirmed" | "not-applicable" }>;
  dispose(): void;
  withAccessToken<T>(providerId: string, signal: AbortSignal | undefined, operation: (token: string, signal: AbortSignal, generation: number) => Promise<T>): Promise<T>;
  markRevoked(providerId: string, generation: number): Promise<void>;
}

type CachedCatalog = { providerId: string; at: string; models: readonly DiscoveredModel[] };

/** Account-scoped catalog + fixed-resource dispatch. Existing API-key store is separate. */
export class ChatGPTPlanService {
  #catalog: CachedCatalog | null = null;
  #writes: Promise<void> = Promise.resolve();
  #epoch = 0;
  #allowanceBlocked = false;
  readonly #catalogPath: string;
  constructor(paths: AppPaths, readonly auth: PlanAuthBoundary, readonly fetcher: typeof fetch = fetch,
    readonly onFault: (error: PlanTransportFault) => void = () => {}) {
    this.#catalogPath = chatGPTPlanCatalogFile(paths);
  }

  async initialize(): Promise<void> {
    await this.auth.initialize();
    try {
      const saved = await readJson<CachedCatalog | null>(this.#catalogPath, null);
      if (saved && saved.providerId === this.auth.summary().providerId && typeof saved.at === "string" && Number.isFinite(Date.parse(saved.at))) {
        // Re-parse persisted metadata using the same safe allowlist. Never trust
        // cached capability fields or a stale registration's catalog.
        const models = parsePlanCatalog({ models: saved.models.map(m => ({ slug: m.id, display_name: m.displayName, visibility: "list" })) });
        if (models.length) await loadPiCatalog();
        this.#catalog = { providerId: saved.providerId, at: saved.at, models };
      } else if (saved) await rm(this.#catalogPath, { force: true });
    } catch {
      this.#catalog = null;
      this.onFault(new PlanTransportFault("bad_response"));
    }
  }

  status(): ChatGPTPlanStatus { return this.auth.summary(); }
  get(providerId: string): ChatGPTPlanProviderSummary | undefined {
    const status = this.status();
    if (!status.providerId || status.providerId !== providerId) return undefined;
    const cached = this.#catalog?.providerId === providerId ? this.#catalog : null;
    const at = cached?.at ?? "";
    return { kind: "chatgpt-plan", id: providerId, label: "ChatGPT", connectionState: status.state,
      models: enrichPlanCatalog(cached?.models ?? []), modelConfigs: [], createdAt: at, updatedAt: at,
      lastDiscovery: cached ? { at, ok: true, modelCount: cached.models.length } : null };
  }
  list(): readonly ChatGPTPlanProviderSummary[] {
    const id = this.status().providerId;
    const provider = id ? this.get(id) : undefined;
    return provider ? [provider] : [];
  }

  async connect(): Promise<void> {
    await this.auth.connect();
    await this.refresh();
  }
  cancel(): void { this.auth.cancel(); }
  dispose(): void { this.auth.dispose(); }

  async disconnect(): Promise<{ revocation: "confirmed" | "unconfirmed" | "not-applicable" }> {
    ++this.#epoch;
    this.#catalog = null;
    this.#allowanceBlocked = false;
    const disconnecting = this.auth.disconnect();
    try { return await disconnecting; }
    finally {
      await this.#enqueue(() => rm(this.#catalogPath, { force: true }));
    }
  }

  async refresh(): Promise<void> {
    const id = this.status().providerId;
    if (!id || this.status().state !== "connected") throw new PlanTransportFault("route");
    const epoch = this.#epoch;
    await this.#resource(id, AbortSignal.timeout(15_000), async (token, signal) => {
      const models = await fetchPlanCatalog({ accessToken: token, signal, fetch: this.fetcher });
      if (models.length) await loadPiCatalog();
      await this.#enqueue(async () => {
        planAbort(signal);
        if (epoch !== this.#epoch || this.status().providerId !== id) throw new PlanTransportFault("interrupted");
        const catalog = { providerId: id, at: new Date().toISOString(), models };
        await writeJsonAtomic(this.#catalogPath, catalog);
        planAbort(signal);
        if (epoch !== this.#epoch || this.status().providerId !== id) throw new PlanTransportFault("interrupted");
        this.#catalog = catalog;
        this.#allowanceBlocked = false;
      });
    });
  }

  async dispatch(providerId: string, input: Omit<PlanResponseInput, "accessToken" | "fetch">,
    beforeSend?: () => Promise<void>): Promise<PlanResponse> {
    try { this.assertAvailable(providerId, input.model); assertPlanModelOptions(input.model, input.options); }
    catch (error) { if (error instanceof PlanTransportFault) this.onFault(error); throw error; }
    return this.#resource(providerId, input.signal, async (token, signal) => {
      planAbort(signal);
      this.assertAvailable(providerId, input.model);
      if (input.model.includes(token)) throw new PlanTransportFault("route");
      await beforeSend?.();
      planAbort(signal);
      this.assertAvailable(providerId, input.model);
      return callPlanResponses({ ...input, accessToken: token, signal, fetch: this.fetcher });
    });
  }

  assertAvailable(providerId: string, modelId: string): void {
    const provider = this.get(providerId);
    if (!provider || provider.connectionState !== "connected" || !provider.models.some(m => m.id === modelId)) throw new PlanTransportFault("route");
    if (this.#allowanceBlocked) throw new PlanTransportFault("allowance");
  }

  #enqueue(fn: () => Promise<void>): Promise<void> {
    const next = this.#writes.then(fn, fn);
    this.#writes = next.catch(() => {});
    return next;
  }

  async #resource<T>(providerId: string, signal: AbortSignal, work: (token: string, signal: AbortSignal) => Promise<T>): Promise<T> {
    try {
      return await this.auth.withAccessToken(providerId, signal, async (token, combined, generation) => {
        try { return await work(token, combined); }
        catch (error) {
          if (error instanceof PlanTransportFault) {
            if (error.kind === "permission" && error.status === 401) await this.auth.markRevoked(providerId, generation);
            if (error.kind === "allowance" && this.status().providerId === providerId && !combined.aborted) this.#allowanceBlocked = true;
          }
          throw error;
        }
      });
    } catch (error) {
      if (error instanceof PlanAuthFault) {
        const kind = error.kind;
        const mapped = new PlanTransportFault(kind === "route" || kind === "interrupted" || kind === "timeout" || kind === "network" ? kind : "permission");
        this.onFault(mapped);
        throw mapped;
      }
      if (error instanceof PlanTransportFault) this.onFault(error);
      throw error;
    }
  }
}
