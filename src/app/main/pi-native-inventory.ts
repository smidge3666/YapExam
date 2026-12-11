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
const oauthReasons: Record<string, string> = {
  openrouter: "SDK login reads an ambient callback host and follows token-exchange redirects; isolated login is not verified.",
  openai: "Native OAuth client permission, account identity and token-exchange boundary are unverified. Use the existing ChatGPT connection for subscription access.",
  "openai-codex": "Separate subscription route requires explicit product approval.",
  "github-copilot": "Device authorization, permitted client use and account resource host are not verified.",
  anthropic: "Subscription-specific client permission and transport are not verified.",
  "kimi-coding": "Device authorization, permitted client use and refresh are not verified.",
  meta: "Device authorization, permitted client use and refresh are not verified.",
  xai: "Device authorization, permitted client use and refresh are not verified.",
  radius: "Device authorization, gateway isolation and account catalog are not verified.",
};

export const OPENROUTER_ORIGIN = "https://openrouter.ai";
export const OPENROUTER_BASE_URL = `${OPENROUTER_ORIGIN}/api/v1`;
export const OPENAI_ORIGIN = "https://api.openai.com";
export const OPENAI_BASE_URL = `${OPENAI_ORIGIN}/v1`;
export function auditNativeFactory(provider: Provider): PiNativeAudit {
  const { id } = provider;
  const oauth = !!provider.auth.oauth;
  const apiKey = !!provider.auth.apiKey;
  const known = reviewed.has(id);
  const openai = id === "openai" && provider.baseUrl === OPENAI_BASE_URL;
  const openrouter = id === "openrouter" && provider.baseUrl === OPENROUTER_BASE_URL;
  const apiKeyAvailable = known && (openai || openrouter) && apiKey && !!provider.auth.apiKey?.login;
  const oauthReason = !oauth ? "No upstream OAuth flow." : !known ? "SDK factory not audited." : oauthReasons[id] ?? "OAuth client permission and request boundary not verified.";
  const apiKeyReason = !apiKey ? "No upstream API-key auth." : !known ? "SDK factory not audited." : apiKeyAvailable ? `Explicit API key; protected local storage, account catalog and ${openai ? "Vision, Grader and Formatter" : "Formatter"}.`
    : cloud.has(id) ? "Explicit cloud or tenant configuration and ambient identity isolation are not verified."
    : "Explicit credential and request destination isolation are not verified.";
  return { factory: { id, label: provider.name, oauth, apiKey, oauthAvailable: false, apiKeyAvailable,
    available: apiKeyAvailable, reason: apiKeyAvailable ? `${apiKeyReason} OAuth: ${oauthReason}` : oauth ? `${oauthReason} ${apiKeyReason}` : apiKeyReason,
    roles: apiKeyAvailable ? openai ? ["vision", "grader", "formatter"] : ["formatter"] : [] }, trustedOrigins: apiKeyAvailable ? [openai ? OPENAI_ORIGIN : OPENROUTER_ORIGIN] : [], catalogSource: apiKeyAvailable ? "account" : !known ? "blocked" : provider.refreshModels ? "dynamic" : "static",
    oauthReason, apiKeyReason };
}

/** No catalog refresh or credential resolution is performed by inventory. */
export async function loadNativeFactories(): Promise<readonly Provider[]> {
  const { builtinProviders } = await import("@earendil-works/pi-ai/providers/all");
  return builtinProviders();
}
