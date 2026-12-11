import { createRoleChatCaller, prepareRoleChatRoute, customThinking, RoleChatFault, type RoleChatDeps, type FormatterLog } from "../voice/formatter-caller.js";
import { loadRolePrompt, sha256 } from "./role-prompt.js";
import { validatePlanModelOptions } from "../pi-catalog.js";
import { qaBudgetEnabled } from "../qa-budget.js";
import { STRUCTURE_CONFIG } from "./analysis-config.js";

const { inputBytes: INPUT_BYTES, outputTokens: OUTPUT_TOKENS, timeoutMs: TIMEOUT_MS } = STRUCTURE_CONFIG;

export type StructureCallFaultCode = "route" | "prompt" | "unknown_capacity" | "oversize" | "interrupted" | "timeout" | "response";
export class StructureCallFault extends Error {
  constructor(readonly code: StructureCallFaultCode, message: string = code) { super(message); }
}
export type StructureProvenance = { providerId: string; modelId: string; routeHash: string; promptHash: string;
  promptSource: "bundled" | "user"; contextLength: number | null; maxOutputTokens: number; maxOutputBytes: number; timeoutMs: number };
export type StructureCapacity = { inputBytes: number };
export type PaperStructureCaller = {
  readonly provenance: StructureProvenance;
  readonly promptHash: string;
  preflight(content: string, fragmentCount: number): StructureCapacity;
  call(content: string, signal: AbortSignal, beforeDispatch: () => Promise<void>, report: (phase: "start" | "response", metadata: FormatterLog) => void): Promise<string>;
};

export async function preparePaperStructureCaller(deps: RoleChatDeps, subjectId: string): Promise<PaperStructureCaller> {
  const route = await prepareRoleChatRoute(deps, subjectId, "formatter").catch(() => { throw new StructureCallFault("route"); });
  const { role, provider } = route;
  const modelId = role.model!.modelId;
  const model = provider.models?.find(m => m.id === modelId);
  const positiveLimit = (value: number | null | undefined): number | null =>
    value != null && Number.isSafeInteger(value) && value > 0 ? value : null;
  const contextLength = positiveLimit(model?.contextLength);
  const outputLimit = positiveLimit(model?.maxOutputTokens);
  if (role.maxOutputTokens !== null && (!Number.isSafeInteger(role.maxOutputTokens) || role.maxOutputTokens <= 0) ||
      role.temperature !== null && (!Number.isFinite(role.temperature) || role.temperature < 0 || role.temperature > 2)) throw new StructureCallFault("route");
  if (provider.kind === "pi-native") {
    if (qaBudgetEnabled() || role.thinking.kind !== "preset" || provider.upstreamId !== "openrouter" || provider.connectionState !== "connected" || !deps.dispatchNative || model?.metadataSource !== "pi" || !model.inputModalities?.includes("text") || !model.thinkingLevels?.includes(role.thinking.level)) throw new StructureCallFault("route");
  } else if (provider.kind === "chatgpt-plan") {
    if (qaBudgetEnabled() || role.thinking.kind !== "preset" || provider.connectionState !== "connected" || !deps.dispatchPlan || !model) throw new StructureCallFault("route");
    try { validatePlanModelOptions(modelId, role); } catch { throw new StructureCallFault("route"); }
  } else {
    if (role.thinking.kind === "preset" && provider.thinkingLevelMap[role.thinking.level] === null) throw new StructureCallFault("route");
    if (role.thinking.kind === "custom") {
      try { customThinking(role.thinking.json); } catch { throw new StructureCallFault("route"); }
    }
    if (!await deps.credential(provider.id).catch(() => null)) throw new StructureCallFault("route");
  }
  const maxOutputTokens = Math.min(role.maxOutputTokens ?? OUTPUT_TOKENS, OUTPUT_TOKENS, outputLimit ?? OUTPUT_TOKENS);
  // Plan cannot set a server output cap; enforce the same bounded local byte ceiling.
  const maxOutputBytes = maxOutputTokens * 4;
  const prompt = await loadRolePrompt(deps.paths, deps.resourcesDir, "paper-structure").catch(() => { throw new StructureCallFault("prompt"); });
  if (!prompt.text.trim() || Buffer.byteLength(prompt.text) >= INPUT_BYTES) throw new StructureCallFault("prompt");
  const provenance: StructureProvenance = Object.freeze({ providerId: provider.id, modelId,
    routeHash: sha256(JSON.stringify(route)), promptHash: prompt.promptHash, promptSource: prompt.source,
    contextLength, maxOutputTokens, maxOutputBytes, timeoutMs: TIMEOUT_MS });
  const preflight = (content: string, fragmentCount: number): StructureCapacity => {
    if (!Number.isSafeInteger(fragmentCount) || fragmentCount < 0) throw new StructureCallFault("oversize");
    // Account for JSON escaping and transport envelope overhead; never truncate.
    // Provider token windows are authoritative; local bounds are in bytes.
    const inputBytes = Buffer.byteLength(JSON.stringify([prompt.text, content])) + 1024;
    if (inputBytes > INPUT_BYTES) throw new StructureCallFault("oversize");
    return { inputBytes };
  };
  const call = createRoleChatCaller(deps, "formatter", { route, maxMessageBytes: INPUT_BYTES,
    maxOutputBytes, maxOutputTokens, timeoutMs: TIMEOUT_MS });
  return { provenance, promptHash: prompt.promptHash, preflight,
    async call(content, signal, beforeDispatch, report) {
      // Recheck capacity against the exact submitted envelope, including repairs.
      let fragmentCount: number;
      try {
        const envelope = JSON.parse(content);
        const input = envelope.input;
        fragmentCount = input.pages.reduce((n: number, p: { fragments: unknown[] }) => n + p.fragments.length, 0);
      } catch { throw new StructureCallFault("oversize"); }
      preflight(content, fragmentCount);
      try { return await call(subjectId, content, signal, report, prompt, async () => {
        signal.throwIfAborted();
        const current = await prepareRoleChatRoute(deps, subjectId, "formatter");
        if (sha256(JSON.stringify(current)) !== provenance.routeHash) throw new StructureCallFault("route");
        await beforeDispatch();
        signal.throwIfAborted();
      }); }
      catch (error) {
        if (error instanceof RoleChatFault) throw new StructureCallFault(error.kind === "image" ? "route" : error.kind);
        throw error;
      }
    } };
}
