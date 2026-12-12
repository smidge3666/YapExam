import type {
  DiscoveredModel,
  ProviderProbe,
  ProviderTestResult,
  ProviderErrorKind,
} from "@shared/types.js";
import { providerErrorKindFromCause, providerErrorKindFromStatus } from "@shared/errors.js";
import type { ProviderStore } from "./provider-store.js";

const DISCOVERY_TIMEOUT_MS = 15_000;

/** OpenAI-compatible discovery in main. Never logs URL credentials or response bodies. */
export async function testProvider(
  store: ProviderStore,
  probe: ProviderProbe,
  fetcher: typeof fetch = fetch,
): Promise<ProviderTestResult> {
  const started = performance.now();
  let baseUrl: string;
  let apiKey: string | null;

  if (probe.kind === "saved") {
    const provider = store.get(probe.providerId);
    if (!provider) {
      return failure("unsupported", null, started, "Provider not found");
    }
    baseUrl = provider.baseUrl;
    apiKey = await store.readKey(provider.id);
  } else {
    baseUrl = probe.baseUrl;
    apiKey = probe.apiKey;
  }

  const endpoint = modelsEndpoint(baseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DISCOVERY_TIMEOUT_MS);

  try {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const response = await fetcher(endpoint, {
      method: "GET",
      headers,
      signal: controller.signal,
      redirect: "error",
    });
    const latencyMs = Math.round(performance.now() - started);

    if (!response.ok) {
      const kind = providerErrorKindFromStatus(response.status);
      return failure(kind, response.status, started, httpMessage(response.status));
    }

    // Do not include a raw response body in an error or log. It can echo an API key.
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return failure("bad_response", response.status, started, "The endpoint did not return valid JSON for /models");
    }
    const models = parseModels(payload);
    if (!models) {
      return {
        ok: false,
        status: response.status,
        latencyMs,
        models: [],
        error: { kind: "bad_response", message: "The endpoint returned an invalid /models response" },
      };
    }

    if (probe.kind === "saved") {
      await store.setDiscovery(probe.providerId, {
        at: new Date().toISOString(),
        ok: true,
        modelCount: models.length,
      }, models);
    }
    return { ok: true, status: response.status, latencyMs, models, error: null };
  } catch (cause) {
    return failure(providerErrorKindFromCause(cause), null, started, publicCauseMessage(cause));
  } finally {
    clearTimeout(timer);
  }
}

function modelsEndpoint(baseUrl: string): string {
  const url = new URL(baseUrl);
  // The user enters /v1; normalize a trailing slash, but do not rewrite paths.
  url.pathname = `${url.pathname.replace(/\/$/, "")}/models`;
  url.search = "";
  return url.toString();
}

function parseModels(payload: unknown): readonly DiscoveredModel[] | null {
  if (payload === null || typeof payload !== "object") return null;
  const data = (payload as { data?: unknown }).data;
  if (!Array.isArray(data)) return null;

  const models: DiscoveredModel[] = [];
  for (const item of data) {
    if (item === null || typeof item !== "object") return null;
    const record = item as Record<string, unknown>;
    if (typeof record.id !== "string" || record.id.trim() === "") return null;
    const topProvider = record.top_provider as Record<string, unknown> | null | undefined;
    const outputLimit = numberOrNull(record.max_output_tokens ?? record.max_completion_tokens ?? topProvider?.max_completion_tokens);
    models.push({
      id: record.id,
      ownedBy: typeof record.owned_by === "string" ? record.owned_by : null,
      contextLength: numberOrNull(record.context_length ?? record.context_window),
      ...(outputLimit !== null && Number.isSafeInteger(outputLimit) && outputLimit > 0 ? { maxOutputTokens: outputLimit } : {}),
      inputModalities: modalities(record),
      reportedThinkingLevelMap: reportedThinking(record),
    });
  }
  return models;
}

function reportedThinking(record: Record<string, unknown>): import("@shared/types.js").ThinkingLevelMap | null {
  const value = record.thinking_level_map ?? record.thinkingLevelMap;
  if (!value || typeof value !== "object") return null;
  const map: import("@shared/types.js").ThinkingLevelMap = {};
  for (const level of ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const) {
    const entry = (value as Record<string, unknown>)[level];
    if (typeof entry === "string" || entry === null) map[level] = entry;
  }
  return Object.keys(map).length > 0 ? map : null;
}

function modalities(record: Record<string, unknown>): readonly string[] {
  const architecture = record.architecture;
  if (architecture && typeof architecture === "object") {
    const value = (architecture as Record<string, unknown>).input_modalities;
    if (Array.isArray(value) && value.every((v) => typeof v === "string")) return value;
  }
  const direct = record.input_modalities;
  if (Array.isArray(direct) && direct.every((v) => typeof v === "string")) return direct;
  return [];
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function httpMessage(status: number): string {
  if (status === 401 || status === 403) return "The provider rejected the API key";
  if (status === 404) return "The endpoint does not expose an OpenAI-compatible /models route";
  if (status === 429) return "The provider rate-limited the discovery request";
  if (status >= 500) return "The provider returned a server error";
  return `Provider discovery failed with HTTP ${status}`;
}

function publicCauseMessage(cause: unknown): string {
  if (cause instanceof Error && cause.name === "AbortError") return "Provider discovery timed out after 15 seconds";
  if (cause instanceof TypeError) return "Could not reach the provider endpoint";
  return "Provider discovery failed";
}

function failure(
  kind: ProviderErrorKind,
  status: number | null,
  started: number,
  message: string,
): ProviderTestResult {
  return {
    ok: false,
    status,
    latencyMs: Math.round(performance.now() - started),
    models: [],
    error: { kind, message },
  };
}
