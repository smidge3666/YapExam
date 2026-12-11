import type { Provider } from "@earendil-works/pi-ai";
import type { PiNativeFactory } from "@shared/types.js";

/** Upstream capability and our authorization are separate. New SDK IDs fail closed. */
export interface PiNativeAudit {
  readonly factory: PiNativeFactory;
  readonly trustedOrigins: readonly string[];
  readonly catalogSource: "account" | "static" | "dynamic" | "blocked";
  readonly oauthReason: string;
  readonly apiKeyReason: string;
}

const cloud = new Set(["amazon-bedrock", "azure", "cloudflare-ai-gateway", "cloudflare-workers-ai", "google-vertex"]);
const reviewed = new Set([
  "amazon-bedrock", "ant-ling", "anthropic", "azure", "baseten", "cerebras", "cloudflare-ai-gateway", "cloudflare-workers-ai",
  "deepseek", "fireworks", "github-copilot", "google", "google-vertex", "groq", "huggingface", "kimi-coding", "meta", "minimax",
  "minimax-cn", "mistral", "moonshotai", "moonshotai-cn", "nvidia", "openai", "openai-codex", "opencode", "opencode-go",
  "openrouter", "qwen-token-plan", "qwen-token-plan-cn", "qwen-token-plan-individual", "qwen-token-plan-individual-cn", "radius",
  "together", "typesafe", "vercel-ai-gateway", "xai", "xiaomi", "xiaomi-token-plan-ams", "xiaomi-token-plan-cn", "xiaomi-token-plan-sgp",
  "zai", "zai-coding-cn",
]);
export function auditNativeFactory(provider: Provider): PiNativeAudit {
  const { id } = provider;
  const oauth = !!provider.auth.oauth;
  const apiKey = !!provider.auth.apiKey;
  const models = provider.getModels();
  const reason = !reviewed.has(id) ? "SDK factory not audited." : cloud.has(id)
    ? id === "azure" ? "Azure requires tenant configuration; use Custom Provider instead." : "Cloud or ambient authentication is not supported."
    : !models.some(model => model.input.includes("text")) ? "No chat models are available." : null;
  const apiKeyAvailable = !reason && !!provider.auth.apiKey?.login;
  const oauthAvailable = !reason && oauth;
  const available = apiKeyAvailable || oauthAvailable;
  const apiKeyReason = apiKeyAvailable ? "Explicit API key." : reason ?? "No upstream API-key login.";
  const oauthReason = oauthAvailable ? "Explicit OAuth sign-in." : reason ?? "No upstream OAuth login.";
  return { factory: { id, label: provider.name, oauth, apiKey, oauthAvailable, apiKeyAvailable, available,
    ...(provider.auth.oauth ? { oauthLabel: provider.auth.oauth.loginLabel ?? provider.auth.oauth.name } : {}),
    ...(provider.auth.apiKey ? { apiKeyLabel: provider.auth.apiKey.name } : {}),
    reason: reason ?? (available ? "Explicit credentials and pinned Pi chat catalog." : "No supported authentication method."),
    roles: available ? ["formatter", "grader", ...(models.some(model => model.input.includes("image")) ? ["vision" as const] : [])] : [] },
    trustedOrigins: [], catalogSource: available ? "static" : "blocked", oauthReason, apiKeyReason };
}

/** No catalog refresh or credential resolution is performed by inventory. */
export async function loadNativeFactories(): Promise<readonly Provider[]> {
  const { builtinProviders } = await import("@earendil-works/pi-ai/providers/all");
  return builtinProviders();
}
