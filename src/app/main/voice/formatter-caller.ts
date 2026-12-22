import { createModels, createProvider, type Model, type TextContent, type ImageContent } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { E } from "@shared/errors.js";
import type { RoleRoutingTable, SubjectSettings, ThinkingLevelMap } from "@shared/types.js";
import type { AppPaths } from "../paths.js";
import { loadRolePrompt, type RolePrompt } from "../analysis/role-prompt.js";
import { resolveRole, type ResolvedRole } from "../analysis/role-resolution.js";
import { VOICE_CONFIG as C, VoiceFault } from "./voice-config.js";
import { NativeTransportFault, type NativeModelInput, type NativeModelResponse } from "../pi-native-transport.js";
import { qaBudgetEnabled, qaBudgetFetch } from "../qa-budget.js";

type RoleModelMetadata = { id: string; contextLength: number | null; maxOutputTokens?: number | null; inputModalities?: readonly string[]; metadataSource?: "pi"; thinkingLevels?: readonly import("@shared/types.js").ThinkingLevel[] };
type ProviderBase = { id: string; thinkingLevelMap: ThinkingLevelMap; models: readonly RoleModelMetadata[] };
type Provider = (ProviderBase & { kind?: "api-compatible"; baseUrl: string })
  | { kind: "pi-native"; id: string; upstreamId: string; connectionState: "connected" | "connecting" | "disconnected" | "reconnect-required"; models?: readonly RoleModelMetadata[] }
  | { kind: "antigravity-acp"; id: string; connectionState: "unverified" | "disconnected" | "connecting" | "connected" | "authentication" | "unavailable"; models: readonly RoleModelMetadata[] };
export type DispatchAcp = (input: {
  model: string; instructions: string; content: readonly (TextContent | ImageContent)[];
  signal: AbortSignal; maxOutputBytes: number;
}, beforeSend?: () => Promise<void>) => Promise<string>;

// ACP has no verified controls for these overrides; do not silently drop them.
export function acpRoleSupported(role: Pick<ResolvedRole, "thinking" | "temperature" | "maxOutputTokens">, model?: RoleModelMetadata) {
  return role.thinking.kind === "preset" && role.thinking.level === "off" &&
    role.temperature === null && role.maxOutputTokens === null && model?.inputModalities?.includes("text") === true;
}
export type DispatchNative = (providerId: string, input: NativeModelInput, beforeSend?: () => Promise<void>) => Promise<NativeModelResponse>;

/** Preserve the association between ordered image attachments and their preceding labels. */
export function nativeContent(content: string | readonly (TextContent | ImageContent)[]): Pick<NativeModelInput, "content" | "images"> {
  if (typeof content === "string") return { content };
  const images: { data: string; mimeType: string }[] = [];
  const text = content.map(part => {
    if (part.type === "text") return part.text;
    images.push({ data: part.data, mimeType: part.mimeType });
    return `[Attached image ${images.length}]`;
  }).join("\n");
  return { content: text, ...(images.length ? { images } : {}) };
}
export type FormatterLog = { ms?: number; model?: string; providerId?: string; thinking?: string; promptHash?: string;
  promptSource?: "bundled" | "user"; usage?: { inputTokens: number; outputTokens: number; reasoningTokens: number | null; cost: number | null } };
export type Formatter = (subjectId: string, text: string, targetLanguage: string, signal: AbortSignal,
  log: (phase: "start" | "response", metadata: FormatterLog) => void, beforeDispatch?: () => Promise<void>) => Promise<string>;

/** Only reasoning fields supported by this OpenAI-compatible adapter may be set via custom JSON. */
export function customThinking(json: string): Record<string, unknown> {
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
  } catch { throw new RoleChatFault("route"); }
}
const label = (value: string) => /^[a-z0-9][a-z0-9_.:+-]{0,62}(?:\/[a-z0-9][a-z0-9_.:+-]{0,62})?$/i.test(value) ? value : undefined;

export type RoleChatDeps = {
  paths: AppPaths; resourcesDir: string; global(): RoleRoutingTable;
  subject(id: string): Promise<Pick<SubjectSettings, "roleOverrides"> | undefined>;
  provider(id: string): Provider | undefined;
  credential(id: string): Promise<string | null>;
  dispatchNative?: DispatchNative;
  dispatchAcp?: DispatchAcp;
  fetch?: typeof fetch;
  timeoutMs?: number;
};
export class RoleChatFault extends Error {
  constructor(readonly kind: "route" | "prompt" | "image" | "interrupted" | "timeout" | "response", readonly nativeFault?: NativeTransportFault) { super(nativeFault?.message ?? kind); }
}
/** Optional text-analysis policy; ordinary voice formatting and grading retain their limits. */
export type RoleChatPolicy = {
  route: { role: ResolvedRole; provider: Provider };
  maxMessageBytes: number;
  maxOutputBytes: number;
  maxOutputTokens: number;
  timeoutMs: number;
};
export async function prepareRoleChatRoute(deps: RoleChatDeps, subjectId: string, roleName: "formatter" | "grader" | "vision") {
  const subject = await deps.subject(subjectId);
  if (!subject) throw new RoleChatFault("route");
  const role = resolveRole(roleName, deps.global(), subject.roleOverrides);
  const provider = role.model && deps.provider(role.model.providerId);
  if (!role.model || !provider) throw new RoleChatFault("route");
  return structuredClone({ role, provider });
}
export function createRoleChatCaller(deps: RoleChatDeps, roleName: "formatter" | "grader" | "vision", policy?: RoleChatPolicy) {
  const maxMessageBytes = policy?.maxMessageBytes ?? C.maxMessageBytes;
  const timeoutMs = policy?.timeoutMs ?? deps.timeoutMs ?? C.formatterMs;
  return async (subjectId: string, content: string | (TextContent | ImageContent)[], signal: AbortSignal,
    report: (phase: "start" | "response", metadata: FormatterLog) => void,
    preparedPrompt?: RolePrompt, beforeDispatch?: (metadata: FormatterLog) => Promise<void>) => {
    // Vision is reused only as the explicitly configured visual grading route.
    // Its extraction prompt must never be used by this grading transport.
    if (roleName === "vision" && (!preparedPrompt || !Array.isArray(content) || !content.some(part => part.type === "image"))) throw new RoleChatFault("image");
    const subject = await deps.subject(subjectId);
    if (!subject || signal.aborted) throw new RoleChatFault(signal.aborted ? "interrupted" : "route");
    const resolved = resolveRole(roleName, deps.global(), subject.roleOverrides);
    const currentProvider = resolved.model && deps.provider(resolved.model.providerId);
    if (policy && (JSON.stringify({ role: resolved, provider: currentProvider }) !== JSON.stringify(policy.route) || !preparedPrompt ||
        typeof content !== "string" || Buffer.byteLength(content) + Buffer.byteLength(preparedPrompt.text) > maxMessageBytes)) throw new RoleChatFault("route");
    // Use the immutable prepared route even if settings change while a
    // credential or durable dispatch admission is being resolved.
    const role = policy?.route.role ?? resolved;
    const provider = policy?.route.provider ?? currentProvider;
    if (!provider) throw new RoleChatFault("route");
    return dispatchRoleChat(deps, { role, provider, roleName, content, signal, report, preparedPrompt, beforeDispatch,
      timeoutMs, maxMessageBytes, policy });
  };
}

export async function dispatchRoleChat(deps: RoleChatDeps, options: {
  role: Omit<ResolvedRole, "role">; provider: Provider; content: string | (TextContent | ImageContent)[];
  signal: AbortSignal; report: Parameters<Formatter>[4]; timeoutMs: number; maxMessageBytes: number;
  beforeDispatch?: (metadata: FormatterLog) => Promise<void>; policy?: RoleChatPolicy;
} & ({ roleName: "vision" | "formatter" | "grader"; preparedPrompt?: RolePrompt } |
     { roleName: "plugin"; preparedPrompt: RolePrompt; requiresVision: boolean; qaTag: `plugin:${string}:${string}` })) {
  const { role, provider, roleName, content, signal, report, preparedPrompt, beforeDispatch, timeoutMs, maxMessageBytes, policy } = options;
  const maxOutputBytes = policy?.maxOutputBytes ?? C.maxMessageBytes;
  if (!role.model || !provider) throw new RoleChatFault("route");
  if (signal.aborted) throw new RoleChatFault("interrupted");
  if (options.roleName === "plugin") {
    const images = Array.isArray(content) && content.some(part => part.type === "image");
    const model = provider.models?.find(m => m.id === role.model!.modelId);
    if (images && !options.requiresVision || options.requiresVision && !model?.inputModalities?.includes("image"))
      throw new RoleChatFault("image");
  }
  if (qaBudgetEnabled() && (provider.kind === "pi-native" || provider.kind === "antigravity-acp")) throw new RoleChatFault("route");
  const preset = role.thinking.kind === "preset" ? role.thinking.level : null;
  if (provider.kind === "pi-native" || provider.kind === "antigravity-acp") {
    const acp = provider.kind === "antigravity-acp";
    const model = provider.models?.find(m => m.id === role.model!.modelId);
    if (provider.connectionState !== "connected" || !model || preset === null || (acp
      ? !deps.dispatchAcp || !acpRoleSupported(role, model)
      : !deps.dispatchNative || model.metadataSource !== "pi" || !model.inputModalities?.includes("text") ||
        !model.thinkingLevels?.includes(preset))) throw new RoleChatFault("route");
    if (Array.isArray(content) && content.some(part => part.type === "image") &&
        (roleName === "formatter" || !model.inputModalities?.includes("image"))) throw new RoleChatFault("image");
    const prompt = preparedPrompt ?? await loadRolePrompt(deps.paths, deps.resourcesDir, roleName).catch(() => { throw new RoleChatFault("prompt"); });
    if (!prompt.text.trim() || Buffer.byteLength(prompt.text) > maxMessageBytes) throw new RoleChatFault("prompt");
    const deadline = AbortSignal.timeout(timeoutMs);
    const abort = AbortSignal.any([deadline, signal]);
    const provenance: FormatterLog = { ...(label(role.model.modelId) ? { model: role.model.modelId } : {}),
      ...(label(provider.id) ? { providerId: provider.id } : {}), thinking: preset, promptHash: prompt.promptHash, promptSource: prompt.source };
    let startedAt = Date.now(), boundaryError: unknown;
    try {
      const admit = async () => {
        abort.throwIfAborted();
        if (beforeDispatch) try { await beforeDispatch(provenance); } catch (error) { boundaryError = error; throw error; }
        abort.throwIfAborted();
        startedAt = Date.now();
        report("start", provenance);
      };
      const result = acp
        ? { text: await deps.dispatchAcp!({ model: role.model.modelId, instructions: prompt.text,
          content: typeof content === "string" ? [{ type: "text", text: content }] : content,
          signal: abort, maxOutputBytes }, admit) }
        : await deps.dispatchNative!(provider.id, { model: role.model.modelId, instructions: prompt.text, ...nativeContent(content),
          thinking: preset, maxOutputTokens: policy?.maxOutputTokens ?? role.maxOutputTokens,
          temperature: role.temperature, signal: abort, maxOutputBytes }, admit);
      abort.throwIfAborted();
      const text = result.text.trim();
      if (!text || Buffer.byteLength(text) > maxOutputBytes || !policy && roleName === "formatter" && text.length > C.maxText) throw new RoleChatFault("response");
      report("response", { ...provenance, ms: Date.now() - startedAt, ...("usage" in result ? { usage: result.usage } : {}) });
      return text;
    } catch (error) {
      if (boundaryError !== undefined && error === boundaryError) throw error;
      if (error instanceof RoleChatFault) throw error;
      if (signal.aborted || deadline.aborted) throw new RoleChatFault(signal.aborted ? "interrupted" : "timeout");
      const fault = error instanceof NativeTransportFault ? error : undefined;
      throw new RoleChatFault(fault && ["permission", "model", "route", "unsupported", "entitlement"].includes(fault.kind) ? "route" :
        fault?.kind === "interrupted" ? "interrupted" : fault?.kind === "timeout" ? "timeout" : "response", fault);
    }
  }
  if (preset !== null && provider.thinkingLevelMap[preset] === null) throw new RoleChatFault("route");
  const custom = role.thinking.kind === "custom" ? customThinking(role.thinking.json) : null;
  if (role.maxOutputTokens !== null && (!Number.isSafeInteger(role.maxOutputTokens) || role.maxOutputTokens <= 0) ||
      role.temperature !== null && (!Number.isFinite(role.temperature) || role.temperature < 0 || role.temperature > 2)) throw new RoleChatFault("route");
  const discovered = provider.models.find(m => m.id === role.model!.modelId);
  const images = Array.isArray(content) && content.some(part => part.type === "image");
  if (images && !discovered?.inputModalities?.includes("image")) throw new RoleChatFault("image");
  const prompt = preparedPrompt ?? await loadRolePrompt(deps.paths, deps.resourcesDir, roleName).catch(() => { throw new RoleChatFault("prompt"); });
  if (!prompt.text.trim() || Buffer.byteLength(prompt.text) > maxMessageBytes) throw new RoleChatFault("prompt");
  const credential = await deps.credential(provider.id).catch(() => null);
  if (!credential || roleName === "plugin" && (role.model.modelId.includes(credential) || provider.id.includes(credential))) throw new RoleChatFault("route");
  if (signal.aborted) throw new RoleChatFault("interrupted");
  const provenance = {
    ...(label(role.model.modelId) && !role.model.modelId.includes(credential) ? { model: role.model.modelId } : {}),
    ...(label(provider.id) ? { providerId: provider.id } : {}),
    thinking: preset ?? "custom", promptHash: prompt.promptHash, promptSource: prompt.source,
  };
  if (beforeDispatch) await beforeDispatch(provenance);
  if (signal.aborted) throw new RoleChatFault("interrupted");
  const startedAt = Date.now();
  report("start", provenance);
  const model: Model<"openai-completions"> = {
    id: role.model.modelId, name: role.model.modelId, provider: provider.id, baseUrl: provider.baseUrl,
    api: "openai-completions", type: "chat", input: images ? ["text", "image"] : ["text"], reasoning: true,
    thinkingLevelMap: provider.thinkingLevelMap,
    contextWindow: discovered?.contextLength ?? 128_000,
    maxTokens: policy?.maxOutputTokens ?? (roleName !== "formatter" ? Math.min(role.maxOutputTokens ?? 8192, 8192) : role.maxOutputTokens ?? 8192),
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
  const models = createModels();
  models.setProvider(createProvider({ id: provider.id, baseUrl: provider.baseUrl, models: [model], api: openAICompletionsApi(),
    auth: { apiKey: { name: provider.id, resolve: async () => ({ auth: { apiKey: credential }, source: "safeStorage" }) } } }));
  const deadline = AbortSignal.timeout(timeoutMs);
  const abort = AbortSignal.any([deadline, signal]);
  try {
    const response = await models.completeSimple(model, {
      systemPrompt: prompt.text,
      messages: [{ role: "user", content, timestamp: Date.now() }],
    }, {
      maxRetries: 0, signal: abort, maxTokens: model.maxTokens,
      ...(preset && preset !== "off" ? { reasoning: preset } : {}),
      ...(role.temperature !== null ? { temperature: role.temperature } : {}),
      ...(custom ? { onPayload: (payload: unknown) => ({ ...(payload as object), ...custom }) } : {}),
      fetch: (input, init) => qaBudgetFetch(options.roleName === "plugin" ? options.qaTag : options.roleName, provider.id, model.id, deps.fetch ?? fetch, input,
        { ...init, redirect: "error", signal: abort }),
    });
    abort.throwIfAborted();
    report("response", { ...provenance, ms: Date.now() - startedAt, usage: { inputTokens: response.usage.input, outputTokens: response.usage.output,
      reasoningTokens: response.usage.reasoning ?? 0, cost: response.usage.cost.totalFromProvider ? response.usage.cost.total : null } });
    const result = response.content.flatMap(part => part.type === "text" ? [part.text] : []).join("").trim();
    if (roleName === "plugin" && result.includes(credential) || response.stopReason !== "stop" || response.content.some(part => part.type === "toolCall") || !result || Buffer.byteLength(result) > (policy ? maxOutputBytes : roleName !== "formatter" ? C.maxMessageBytes : Infinity) || !policy && roleName === "formatter" && result.length > C.maxText) throw new RoleChatFault("response");
    return result;
  } catch {
    throw new RoleChatFault(signal.aborted ? "interrupted" : deadline.aborted ? "timeout" : "response");
  }
}

export function createFormatterCaller(deps: RoleChatDeps): Formatter {
  const call = createRoleChatCaller(deps, "formatter");
  return async (subjectId, text, targetLanguage, signal, report, beforeDispatch) => {
    try { return await call(subjectId, JSON.stringify({ text, targetLanguage }), signal, report, undefined, beforeDispatch); }
    catch (error) {
      if (error instanceof VoiceFault) throw error;
      const kind = error instanceof RoleChatFault ? error.kind : "response";
      throw new VoiceFault(kind === "route" || kind === "image" ? E.ANSWER_ROUTE :
        kind === "prompt" ? E.ANSWER_PROMPT : kind === "interrupted" ? E.VOICE_INTERRUPTED :
        kind === "timeout" ? E.VOICE_TIMEOUT : E.ANSWER_FORMAT, error instanceof RoleChatFault ? error.nativeFault : undefined);
    }
  };
}
