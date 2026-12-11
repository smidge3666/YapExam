import { createRoleChatCaller, prepareRoleChatRoute, RoleChatFault, type RoleChatDeps, type FormatterLog } from "../voice/formatter-caller.js";
import { loadRolePrompt, sha256 } from "./role-prompt.js";
import { validatePlanModelOptions } from "../pi-catalog.js";
import { STRUCTURE_CONFIG } from "./analysis-config.js";

const { inputBytes: INPUT_BYTES, outputTokens: OUTPUT_TOKENS, timeoutMs: TIMEOUT_MS } = STRUCTURE_CONFIG;

export type StructureCallFaultCode = "route" | "prompt" | "unknown_capacity" | "oversize" | "interrupted" | "timeout" | "response";
export class StructureCallFault extends Error {
  constructor(readonly code: StructureCallFaultCode) { super(code); }
}
export type StructureProvenance = { providerId: string; modelId: string; routeHash: string; promptHash: string;
  promptSource: "bundled" | "user"; contextLength: number; maxOutputTokens: number; maxOutputBytes: number; timeoutMs: number };
export type StructureCapacity = { inputBytes: number; inputTokensUpperBound: number; requiredOutputTokens: number; reasoningTokens: number };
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
  const contextLength = model?.contextLength;
  const outputLimit = model?.maxOutputTokens;
  if (contextLength == null || !Number.isSafeInteger(contextLength) || contextLength <= 0 || outputLimit == null || !Number.isSafeInteger(outputLimit) || outputLimit <= 0) throw new StructureCallFault("unknown_capacity");
  // Custom thinking may include unbounded provider-specific reasoning instructions.
  if (role.thinking.kind !== "preset") throw new StructureCallFault("unknown_capacity");
  const reasoningTokens = role.thinking.level === "off" ? 0 : STRUCTURE_CONFIG.reasoningReserve;
  if (role.maxOutputTokens !== null && (!Number.isSafeInteger(role.maxOutputTokens) || role.maxOutputTokens <= 0)) throw new StructureCallFault("route");
  if (provider.kind === "pi-native") {
    if (!["openrouter", "openai"].includes(provider.upstreamId) || provider.connectionState !== "connected" || !deps.dispatchNative || model?.metadataSource !== "pi" || !model.inputModalities?.includes("text") || !model.thinkingLevels?.includes(role.thinking.level)) throw new StructureCallFault("route");
  } else if (provider.kind === "chatgpt-plan") {
    if (provider.connectionState !== "connected" || !deps.dispatchPlan) throw new StructureCallFault("route");
    if (model?.metadataSource !== "pi") throw new StructureCallFault("unknown_capacity");
    try { validatePlanModelOptions(modelId, role); } catch { throw new StructureCallFault("route"); }
  } else if (provider.thinkingLevelMap[role.thinking.level] === null) throw new StructureCallFault("route");
  const maxOutputTokens = Math.min(role.maxOutputTokens ?? OUTPUT_TOKENS, OUTPUT_TOKENS, outputLimit);
  // Plan cannot set a server output cap; enforce the same bounded local byte ceiling.
  const maxOutputBytes = maxOutputTokens * 4;
  const prompt = await loadRolePrompt(deps.paths, deps.resourcesDir, "paper-structure").catch(() => { throw new StructureCallFault("prompt"); });
  if (!prompt.text.trim() || Buffer.byteLength(prompt.text) >= INPUT_BYTES) throw new StructureCallFault("prompt");
  const provenance: StructureProvenance = Object.freeze({ providerId: provider.id, modelId,
    routeHash: sha256(JSON.stringify(route)), promptHash: prompt.promptHash, promptSource: prompt.source,
    contextLength, maxOutputTokens, maxOutputBytes, timeoutMs: TIMEOUT_MS });
  const preflight = (content: string, fragmentCount: number): StructureCapacity => {
    if (!Number.isSafeInteger(fragmentCount) || fragmentCount < 0) throw new StructureCallFault("oversize");
    // UTF-8 bytes bound token count conservatively, including multilingual source.
    // Account for JSON escaping and transport envelope overhead; never truncate.
    const inputBytes = Buffer.byteLength(JSON.stringify([prompt.text, content])) + 1024;
    const inputTokensUpperBound = inputBytes;
    // Compact JSON has a disposition per fragment and typically one unit per task/rubric pair.
    // Reserve 80 tokens per fragment for both, plus envelope/group overhead. This is an estimate,
    // not a promise that every valid shared-reference or long-label proposal fits.
    const requiredOutputTokens = 1024 + 80 * fragmentCount;
    if (inputBytes > INPUT_BYTES || requiredOutputTokens + reasoningTokens > maxOutputTokens ||
        inputTokensUpperBound + maxOutputTokens + reasoningTokens + 2048 > contextLength) throw new StructureCallFault("oversize");
    return { inputBytes, inputTokensUpperBound, requiredOutputTokens, reasoningTokens };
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
