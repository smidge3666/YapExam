import { manifest as anki } from "../../plugins/core/anki/manifest.js";
import type { AgentReply, AgentRequest } from "@shared/plugin-ipc.js";
import { pluginRoleKey, PLUGIN_ID_PATTERN } from "@shared/plugin-paths.js";
import type { PluginAgentContentPart } from "@shared/plugin-sdk.js";
import { THINKING_LEVELS } from "@shared/types.js";
import { MAX_PROMPT_BYTES } from "./analysis/role-prompt.js";
import { resolvePluginRole } from "./analysis/role-resolution.js";
import type { PluginStore } from "./plugin-store.js";
import type { SettingsStore } from "./settings-store.js";
import type { SubjectStore } from "./subject-store.js";
import { acpRoleSupported, dispatchRoleChat, RoleChatFault, type FormatterLog, type RoleChatDeps } from "./voice/formatter-caller.js";

function validateContent(input: AgentRequest["content"], vision: boolean) {
  const limit = 256 * 1024;
  if (typeof input === "string") {
    if (!input.trim() || Buffer.byteLength(input) > limit) throw new RoleChatFault("response");
    return input;
  }
  if (!Array.isArray(input) || !input.length || input.length > 32) throw new RoleChatFault("response");
  let bytes = 0, images = 0;
  const parts: PluginAgentContentPart[] = [];
  for (const part of input) {
    if (part?.type === "text" && typeof part.text === "string") {
      bytes += Buffer.byteLength(part.text);
      if (bytes > limit) throw new RoleChatFault("response");
      parts.push({ type: "text", text: part.text });
    } else {
      if (!vision || part?.type !== "image" || ++images > 4 ||
          !["image/png", "image/jpeg", "image/webp"].includes(part.mimeType) ||
          typeof part.data !== "string" || !part.data.length || part.data.length > 4 * 1024 * 1024 ||
          Buffer.from(part.data, "base64").toString("base64") !== part.data) throw new RoleChatFault("image");
      parts.push({ type: "image", data: part.data, mimeType: part.mimeType });
    }
  }
  if (!bytes && !images) throw new RoleChatFault("response");
  return parts;
}

export class PluginAgentCaller {
  private active = new Map<string, AbortController>();

  constructor(private plugins: PluginStore, private settings: SettingsStore, private subjects: SubjectStore,
    private deps: RoleChatDeps) {
    plugins.onAgentAccessChange = () => {
      for (const [key, controller] of this.active) {
        const id = key.slice(0, key.indexOf(":"));
        if (!plugins.isAgentAccessAllowed(id)) {
          this.active.delete(key);
          controller.abort();
        }
      }
    };
  }

  cancel({ pluginId, requestId }: Pick<AgentRequest, "pluginId" | "requestId">) {
    if (typeof pluginId === "string" && PLUGIN_ID_PATTERN.test(pluginId) && typeof requestId === "string") {
      const key = pluginId + ":" + requestId;
      const controller = this.active.get(key);
      this.active.delete(key);
      controller?.abort();
    }
    return { ok: true as const };
  }

  async run({ pluginId, roleId, requestId, content, subjectId, timeoutMs }: AgentRequest): Promise<AgentReply> {
    if (typeof pluginId !== "string" || typeof roleId !== "string") return { reason: "interrupted" };
    const enabled = this.plugins.getEnabledAgentRole(pluginId, roleId);
    if (!enabled) return { reason: "interrupted" };
    if (typeof requestId !== "string" || !requestId.trim() || requestId.length > 80) return { reason: "busy" };
    const key = pluginId + ":" + requestId;
    if (this.active.has(key) ||
        [...this.active.keys()].filter(k => k.startsWith(pluginId + ":")).length >= 2) return { reason: "busy" };
    const controller = new AbortController();
    const { signal } = controller;
    this.active.set(key, controller);
    try {
      if (enabled.manifest === anki) subjectId = undefined;
      const visionRole = enabled.role.requiresVision === true;
      const message = validateContent(content, visionRole || enabled.manifest === anki);
      const requiresVision = visionRole || (Array.isArray(message) && message.some(part => part.type === "image"));
      const preparedPrompt = await this.plugins.readAgentRolePrompt(pluginId, roleId, this.deps.resourcesDir)
        .catch(() => { throw new RoleChatFault("prompt"); });
      signal.throwIfAborted();
      if (subjectId != null && typeof subjectId !== "string") return { reason: "unassigned" };
      const subject = subjectId == null ? undefined : await this.subjects.get(subjectId).catch(() => undefined);
      signal.throwIfAborted();
      if (subjectId != null && !subject) return { reason: "unassigned" };
      const qaTag = pluginRoleKey(pluginId, roleId);
      const role = resolvePluginRole(qaTag, this.settings.pluginRoleRouting, subject?.settings.pluginRoleOverrides);
      if (!role.model) return { reason: "unassigned" };
      const { providerId, modelId } = role.model;
      const provider = this.deps.provider(providerId);
      if (!provider || (provider.kind === "pi-native" || provider.kind === "antigravity-acp") && provider.connectionState !== "connected")
        return { reason: "provider-unavailable" };
      const model = provider.models?.find(m => m.id === modelId);
      if (role.thinking.kind !== "preset" && role.thinking.kind !== "custom" ||
          requiresVision && !model?.inputModalities?.includes("image") ||
          role.thinking.kind === "preset" && !THINKING_LEVELS.includes(role.thinking.level) ||
          provider.kind === "pi-native" && (model?.metadataSource !== "pi" || !model.inputModalities?.includes("text") ||
            role.thinking.kind !== "preset" || !model.thinkingLevels?.includes(role.thinking.level)) ||
          provider.kind === "antigravity-acp" && !acpRoleSupported(role, model) ||
          provider.kind !== "pi-native" && provider.kind !== "antigravity-acp" && role.thinking.kind === "preset" && provider.thinkingLevelMap[role.thinking.level] === null)
        return { reason: "incompatible-model" };
      let usage: FormatterLog["usage"];
      const text = await dispatchRoleChat(this.deps, {
        roleName: "plugin", role, provider, preparedPrompt, requiresVision, qaTag, signal, content: message,
        maxMessageBytes: MAX_PROMPT_BYTES,
        timeoutMs: Number.isFinite(timeoutMs) ? Math.min(180_000, Math.max(5000, Math.trunc(timeoutMs!))) : 60_000,
        report(phase, metadata) {
          if (phase !== "response" || !metadata.usage) return;
          const { inputTokens, outputTokens, reasoningTokens, cost } = metadata.usage;
          if (Number.isFinite(inputTokens) && Number.isFinite(outputTokens) &&
              (reasoningTokens === null || Number.isFinite(reasoningTokens)) && (cost === null || Number.isFinite(cost)))
            usage = { inputTokens, outputTokens, reasoningTokens, cost };
        },
      });
      signal.throwIfAborted();
      return { result: { text, model: modelId, providerId, usage } };
    } catch (error) {
      if (signal.aborted) return { reason: "interrupted" };
      const kind = error instanceof RoleChatFault ? error.kind : "response";
      return { reason: kind === "route" ? "provider-unavailable" : kind };
    } finally {
      if (this.active.get(key) === controller) this.active.delete(key);
    }
  }
}
