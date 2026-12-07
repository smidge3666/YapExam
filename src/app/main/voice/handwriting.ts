import type { HandwritingReading } from "@shared/voice.js";
import { VOICE_CONFIG } from "./voice-config.js";
import { loadRolePrompt } from "../analysis/role-prompt.js";
import type { AppPaths } from "../paths.js";
import type { PageModelTarget, HandwritingCallInput, PageCallResult } from "../analysis/page-model-caller.js";

export class HandwritingFault extends Error {}
const invalid = () => new HandwritingFault("The handwriting image or reading was invalid. Rewrite or try again.");
const signature = [137, 80, 78, 71, 13, 10, 26, 10];
export function validateInk(value: unknown): asserts value is ArrayBuffer {
  if (!(value instanceof ArrayBuffer) || value.byteLength <= signature.length || value.byteLength > 4 * 1024 * 1024 ||
      !signature.every((n, i) => new Uint8Array(value, 0, signature.length)[i] === n)) throw invalid();
}
export function parseHandwritingReading(raw: string): HandwritingReading {
  if (raw.length > 128_000) throw invalid();
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw invalid(); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  const v = value as Record<string, unknown>;
  if (Object.keys(v).some(k => !["text", "unreadableReason", "isVisualOnly"].includes(k)) ||
      typeof v.text !== "string" || v.text.length > VOICE_CONFIG.maxText ||
      (v.unreadableReason !== undefined && (typeof v.unreadableReason !== "string" || v.unreadableReason.length > 1000)) ||
      (v.isVisualOnly !== undefined && typeof v.isVisualOnly !== "boolean")) throw invalid();
  return { text: v.text, ...(typeof v.unreadableReason === "string" && v.unreadableReason.trim() ? { unreadableReason: v.unreadableReason } : {}),
    ...(typeof v.isVisualOnly === "boolean" ? { isVisualOnly: v.isVisualOnly } : {}) };
}
export function createHandwritingRecognizer(deps: {
  paths: AppPaths; resourcesDir: string;
  resolveTarget(subjectId: string): Promise<PageModelTarget>;
  call(target: PageModelTarget, input: HandwritingCallInput): Promise<PageCallResult>;
  timeoutMs(): number;
}) {
  return async (subjectId: string, pngBytes: ArrayBuffer, signal: AbortSignal): Promise<HandwritingReading> => {
    validateInk(pngBytes);
    let target: PageModelTarget;
    try { target = await deps.resolveTarget(subjectId); } catch {
      throw new HandwritingFault("Configure an available Vision model that accepts images.");
    }
    if (!target.inputModalities.includes("image") || target.kind === "pi-native")
      throw new HandwritingFault("Configure an available Vision model that accepts images.");
    let promptText: string;
    try { promptText = (await loadRolePrompt(deps.paths, deps.resourcesDir, "handwriting")).text; }
    catch { throw new HandwritingFault("The handwriting instructions are unavailable. Check Agents."); }
    if (!promptText.trim()) throw new HandwritingFault("The handwriting instructions are empty. Check Agents.");
    signal.throwIfAborted();
    let result: PageCallResult;
    try {
      result = await deps.call(target, { promptText, handwritingPng: new Uint8Array(pngBytes), signal, timeoutMs: deps.timeoutMs(), slowWarnMs: deps.timeoutMs() });
    } catch { throw new HandwritingFault("Could not read handwriting. Check the Vision connection and try again."); }
    signal.throwIfAborted();
    if (result.timedOut) throw new HandwritingFault("Reading handwriting timed out. Try again.");
    if (result.stopReason !== "stop") throw new HandwritingFault("Could not read handwriting. Check the Vision connection and try again.");
    return parseHandwritingReading(result.text);
  };
}
