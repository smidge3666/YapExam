import { createModels, createProvider, type Model } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { E } from "@shared/errors.js";
import type { RoleRoutingTable, SubjectSettings, ThinkingLevelMap } from "@shared/types.js";
import type { AppPaths } from "../paths.js";
import { loadRolePrompt } from "../analysis/role-prompt.js";
import { resolveRole } from "../analysis/role-resolution.js";
import { VOICE_CONFIG as C, VoiceFault } from "./voice-config.js";

type Provider = { id: string; baseUrl: string; thinkingLevelMap: ThinkingLevelMap; models: readonly { id: string; contextLength: number | null }[] };
export type FormatterLog = { model?: string; providerId?: string; thinking?: string; promptHash?: string;
  promptSource?: "bundled" | "user"; usage?: { inputTokens: number; outputTokens: number; reasoningTokens: number; cost: number | null } };
export type Formatter = (subjectId: string, text: string, targetLanguage: string, signal: AbortSignal,
  log: (phase: "start" | "response", metadata: FormatterLog) => void) => Promise<string>;

/** Only reasoning fields supported by this OpenAI-compatible adapter may be set via custom JSON. */
function customThinking(json: string): Record<string, unknown> {
  try {
    if (json.length > 4096) throw new Error();
    const value = JSON.parse(json) as Record<string, unknown>;
    const simple = (v: unknown) => typeof v === "boolean" || typeof v === "string" && /^[\w-]{1,64}$/.test(v) ||
      typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
    const nested = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v) &&
      Object.entries(v).length > 0 && Object.entries(v).every(([k, x]) =>
        ["type", "effort", "enabled", "budget_tokens", "max_tokens"].includes(k) && simple(x));
    if (!value || typeof value !== "object" || Array.isArray(value) || !Object.keys(value).length ||
      !Object.entries(value).every(([k, v]) => k === "reasoning_effort" || k === "enable_thinking" ? simple(v) :
        (k === "thinking" || k === "reasoning") && nested(v))) throw new Error();
    return value;
  } catch { throw new VoiceFault(E.ANSWER_ROUTE); }
}
const label = (value: string) => /^[a-z0-9][a-z0-9_.:+-]{0,62}(?:\/[a-z0-9][a-z0-9_.:+-]{0,62})?$/i.test(value) ? value : undefined;

export function createFormatterCaller(deps: {
  paths: AppPaths; resourcesDir: string; global(): RoleRoutingTable;
  subject(id: string): Promise<Pick<SubjectSettings, "roleOverrides"> | undefined>;
  provider(id: string): Provider | undefined;
  credential(id: string): Promise<string | null>;
  fetch?: typeof fetch;
  timeoutMs?: number;
}): Formatter {
  return async (subjectId, text, targetLanguage, signal, report) => {
    const subject = await deps.subject(subjectId);
    if (!subject || signal.aborted) throw new VoiceFault(signal.aborted ? E.VOICE_INTERRUPTED : E.ANSWER_ROUTE);
    const role = resolveRole("formatter", deps.global(), subject.roleOverrides);
    const provider = role.model && deps.provider(role.model.providerId);
    if (!role.model || !provider) throw new VoiceFault(E.ANSWER_ROUTE);
    const preset = role.thinking.kind === "preset" ? role.thinking.level : null;
    if (preset !== null && provider.thinkingLevelMap[preset] === null) throw new VoiceFault(E.ANSWER_ROUTE);
    const custom = role.thinking.kind === "custom" ? customThinking(role.thinking.json) : null;
    if (role.maxOutputTokens !== null && (!Number.isSafeInteger(role.maxOutputTokens) || role.maxOutputTokens <= 0) ||
        role.temperature !== null && (!Number.isFinite(role.temperature) || role.temperature < 0 || role.temperature > 2)) throw new VoiceFault(E.ANSWER_ROUTE);
    const prompt = await loadRolePrompt(deps.paths, deps.resourcesDir, "formatter").catch(() => { throw new VoiceFault(E.ANSWER_PROMPT); });
    if (!prompt.text.trim() || Buffer.byteLength(prompt.text) > C.maxMessageBytes) throw new VoiceFault(E.ANSWER_PROMPT);
    const credential = await deps.credential(provider.id).catch(() => null);
    if (!credential) throw new VoiceFault(E.ANSWER_ROUTE);
    if (signal.aborted) throw new VoiceFault(E.VOICE_INTERRUPTED);
    const provenance = {
      ...(label(role.model.modelId) ? { model: role.model.modelId } : {}),
      ...(label(provider.id) ? { providerId: provider.id } : {}),
      thinking: preset ?? "custom", promptHash: prompt.promptHash, promptSource: prompt.source,
    };
    report("start", provenance);
    const model: Model<"openai-completions"> = {
      id: role.model.modelId, name: role.model.modelId, provider: provider.id, baseUrl: provider.baseUrl,
      api: "openai-completions", type: "chat", input: ["text"], reasoning: true,
      thinkingLevelMap: provider.thinkingLevelMap,
      contextWindow: provider.models.find(m => m.id === role.model!.modelId)?.contextLength ?? 128_000,
      maxTokens: role.maxOutputTokens ?? 8192,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    };
    const models = createModels();
    models.setProvider(createProvider({ id: provider.id, baseUrl: provider.baseUrl, models: [model], api: openAICompletionsApi(),
      auth: { apiKey: { name: provider.id, resolve: async () => ({ auth: { apiKey: credential }, source: "safeStorage" }) } } }));
    const deadline = AbortSignal.timeout(deps.timeoutMs ?? C.formatterMs);
    const abort = AbortSignal.any([deadline, signal]);
    try {
      const response = await models.completeSimple(model, {
        systemPrompt: prompt.text,
        messages: [{ role: "user", content: JSON.stringify({ text, targetLanguage }), timestamp: Date.now() }],
      }, {
        maxRetries: 0, signal: abort, maxTokens: model.maxTokens,
        ...(preset && preset !== "off" ? { reasoning: preset } : {}),
        ...(role.temperature !== null ? { temperature: role.temperature } : {}),
        ...(custom ? { onPayload: (payload: unknown) => ({ ...(payload as object), ...custom }) } : {}),
        fetch: (input, init) => (deps.fetch ?? fetch)(input, { ...init, redirect: "error", signal: abort }),
      });
      abort.throwIfAborted();
      report("response", { ...provenance, usage: { inputTokens: response.usage.input, outputTokens: response.usage.output,
        reasoningTokens: response.usage.reasoning ?? 0, cost: response.usage.cost.totalFromProvider ? response.usage.cost.total : null } });
      const result = response.content.flatMap(part => part.type === "text" ? [part.text] : []).join("").trim();
      if (response.stopReason !== "stop" || !result || result.length > C.maxText) throw new VoiceFault(E.ANSWER_FORMAT);
      return result;
    } catch {
      throw new VoiceFault(signal.aborted ? E.VOICE_INTERRUPTED : deadline.aborted ? E.VOICE_TIMEOUT : E.ANSWER_FORMAT);
    }
  };
}
