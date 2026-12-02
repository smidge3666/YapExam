import type { VoiceCode } from "@shared/voice.js";
import type { Tx } from "@earendil-works/pi-durable";
import { E } from "@shared/errors.js";
import { loadDefinitionHelpers } from "../durable.js";
import { OperationDoc } from "./answer-docs.js";
import { asVoiceFault } from "./voice-config.js";

const { defineTask } = await loadDefinitionHelpers();
export type FormatInput = { runId: string; unitId: string; draftId: string; requestId: string; ownerEpoch: string; policyDigest: string };
type FormatResult = { status: "ok"; formatId: string } | { status: "failed"; code: VoiceCode };
type LiveFormat = (input: FormatInput, signal: AbortSignal) => Promise<string>;

export async function clearOperation(tx: Tx, ownerEpoch: string, id: string) {
  const op = await tx.doc(OperationDoc);
  if (op.current?.ownerEpoch === ownerEpoch && op.current.id === id) op.current = null;
}

export function createFormatterTask(live?: LiveFormat) {
  return defineTask<FormatInput, { phase: "format" }, FormatResult>({
    name: "spm.voice.format", version: 1, initial: () => ({ phase: "format" }),
    phases: {
      format: async ({ input }, runtime, context) => {
        let result: FormatResult = { status: "failed", code: E.VOICE_INTERRUPTED };
        if (live && !runtime.signal.aborted) {
          try { result = { status: "ok", formatId: await live(input, runtime.signal) }; }
          catch (error) { result = { status: "failed", code: asVoiceFault(error, E.ANSWER_FORMAT).code }; }
        }
        if (runtime.signal.aborted) return; // abort invocation owns terminal state
        await runtime.commit(async tx => {
          await clearOperation(tx, input.ownerEpoch, input.requestId);
          return { status: "terminal", outcome: { status: "completed", result } };
        }, context);
      },
    },
    abort: ({ input }, runtime, context) => runtime.commit(async tx => {
      await clearOperation(tx, input.ownerEpoch, input.requestId);
      return { status: "terminal", outcome: { status: "aborted" } };
    }, context),
  });
}

/** Admission uses this token; the registry provides the per-Harness host for its kind. */
export const FormatterTask = createFormatterTask();
