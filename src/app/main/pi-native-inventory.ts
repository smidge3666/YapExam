import type { Provider } from "@earendil-works/pi-ai";
import type { PiNativeFactory } from "@shared/types.js";

const cloud = new Set(["amazon-bedrock", "azure", "cloudflare-ai-gateway", "cloudflare-workers-ai", "google-vertex"]);
const reviewed = new Set([
  "amazon-bedrock", "ant-ling", "anthropic", "azure", "baseten", "cerebras", "cloudflare-ai-gateway", "cloudflare-workers-ai",
  "deepseek", "fireworks", "github-copilot", "google", "google-vertex", "groq", "huggingface", "kimi-coding", "meta", "minimax",
  "minimax-cn", "mistral", "moonshotai", "moonshotai-cn", "nvidia", "openai", "openai-codex", "opencode", "opencode-go",
  "openrouter", "qwen-token-plan", "qwen-token-plan-cn", "qwen-token-plan-individual", "qwen-token-plan-individual-cn", "radius",
  "together", "typesafe", "vercel-ai-gateway", "xai", "xiaomi", "xiaomi-token-plan-ams", "xiaomi-token-plan-cn", "xiaomi-token-plan-sgp",
  "zai", "zai-coding-cn",
]);
/** Upstream capability and our authorization are separate. New SDK IDs fail closed. */
export function auditNativeFactory(provider: Provider): PiNativeFactory {
  const { id } = provider;
  const oauth = !!provider.auth.oauth;
  const apiKey = !!provider.auth.apiKey;
  const models = provider.getModels().filter(model => model.type === "chat" && model.input.includes("text"));
  const reason = !reviewed.has(id) ? "SDK factory not audited." : cloud.has(id)
    ? id === "azure" ? "Azure requires tenant configuration; use Custom Provider instead." : "Cloud or ambient authentication is not supported."
    : !models.length ? "No chat models are available." : null;
  const apiKeyAvailable = !reason && !!provider.auth.apiKey?.login;
  const oauthAvailable = !reason && oauth;
  const available = apiKeyAvailable || oauthAvailable;
  return { id, label: provider.name, oauth, apiKey, oauthAvailable, apiKeyAvailable, available,
    ...(provider.auth.oauth ? { oauthLabel: provider.auth.oauth.loginLabel ?? provider.auth.oauth.name } : {}),
    ...(provider.auth.apiKey ? { apiKeyLabel: provider.auth.apiKey.name } : {}),
    reason: reason ?? (available ? "Explicit credentials and pinned Pi chat catalog." : "No supported authentication method."),
    roles: available ? ["formatter", "grader", ...(models.some(model => model.input.includes("image")) ? ["vision" as const] : [])] : [] };
}

/** No catalog refresh or credential resolution is performed by inventory. */
export async function loadNativeFactories(): Promise<readonly Provider[]> {
  const { builtinProviders } = await import("@earendil-works/pi-ai/providers/all");
  return builtinProviders();
}
