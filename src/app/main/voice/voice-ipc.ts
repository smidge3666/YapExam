import type { IpcRequest, IpcResponse } from "@shared/ipc.js";
import type { VoiceFaultContext } from "@shared/voice.js";
import type { Result } from "@shared/types.js";
import { E, appError } from "@shared/errors.js";
import { isChoice, isUnitKey } from "@shared/gradable-unit.js";
import { assertId } from "../paths.js";
import { log } from "../logger.js";
import type { AnswerService, VoicePeer } from "./answer-service.js";
import { VOICE_CONFIG as C, CancelledStart, VoiceFault, asVoiceFault } from "./voice-config.js";
import { HandwritingFault, validateInk } from "./handwriting.js";
import { validateDraftInk } from "./draft-ink.js";

const run = ["subjectId", "sessionId", "runId"] as const;
const unit = [...run, "unitId"] as const;
const capture = [...unit, "captureId"] as const;
const draft = [...unit, "draftId"] as const;
const warm = [...run, "sessionVoiceId"] as const;
const utterance = [...warm, "utteranceId"] as const;
const shapes = {
  "voice:sessionOpen": run,
  "voice:holdStart": [...utterance, "unitId"],
  "voice:holdChunk": [...utterance, "seq", "pcm"],
  "voice:holdCut": [...utterance, "lastSeq", "mode", "reason"],
  "voice:sessionClose": [...warm, "reason"],
  "voice:start": unit,
  "voice:chunk": [...capture, "seq", "pcm"],
  "voice:stop": [...capture, "mode", "lastSeq", "reason"],
  "answer:get": unit,
  "answer:choice": [...unit, "submissionId", "expectedRevision", "structureRevision", "choice"],
  "answer:draftGet": unit,
  "answer:draftSave": [...unit, "expectedRevision", "structureRevision", "text", "ink"],
  "answer:listDrafts": run,
  "answer:listAnswered": run,
  "answer:review": [...draft, "text"],
  "answer:normalize": [...draft, "requestId", "text", "reviewId"],
  "answer:send": [...draft, "submissionId", "expectedRevision", "reviewId", "finalText", "formatId", "proceedWrong"],
  "handwriting:save": [...unit, "submissionId", "expectedRevision", "pngBytes"],
} as const;
export type VoiceChannel = keyof typeof shapes;
export const VOICE_INVOKES = Object.keys(shapes) as VoiceChannel[];
const validOpaque = (v: unknown) => typeof v === "string" && /^[a-z0-9][a-z0-9_-]{0,95}$/i.test(v);
const safeInt = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const shortText = (v: unknown) => typeof v === "string" && v.length <= C.maxText;

export function validateVoiceRequest<K extends VoiceChannel>(channel: K, value: unknown): IpcRequest<K> {
  const invalid = () => new VoiceFault((channel === "voice:chunk" || channel === "voice:holdChunk") ? E.VOICE_PCM : E.ANSWER_STALE);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  const v = value as Record<string, unknown>;
  const optional = channel === "answer:draftSave" ? ["voiceDraftId", "resetText"] :
    channel === "answer:send" || channel === "handwriting:save" ? ["submittedDraftRevision"] :
    channel === "voice:start" ? ["captureId"] :
    channel === "voice:sessionOpen" ? ["sessionVoiceId"] :
    channel === "voice:holdStart" ? ["fresh"] :
    channel === "voice:holdCut" ? ["nextUnitId", "nextUtteranceId", "nextFresh"] : [];
  const fields: readonly string[] = [...shapes[channel], ...optional.filter(key => Object.hasOwn(v, key))];
  if (Object.keys(v).length !== fields.length || fields.some(k => !Object.hasOwn(v, k))) throw invalid();
  if (typeof v.subjectId !== "string" || typeof v.sessionId !== "string" || !validOpaque(v.runId)) throw invalid();
  try { assertId(v.subjectId); assertId(v.sessionId); } catch { throw invalid(); }
  if (fields.includes("unitId") && !isUnitKey(v.unitId) || fields.includes("nextUnitId") && !isUnitKey(v.nextUnitId)) throw invalid();
  for (const field of ["captureId", "draftId", "requestId", "reviewId", "submissionId", "voiceDraftId", "sessionVoiceId", "utteranceId", "nextUtteranceId"]) {
    if (channel === "answer:review" && field === "draftId" && v.draftId === null) continue;
    if (fields.includes(field) && !validOpaque(v[field])) throw invalid();
  }
  if ((channel === "voice:chunk" || channel === "voice:holdChunk") && (!safeInt(v.seq) || !(v.pcm instanceof ArrayBuffer))) throw invalid();
  if (channel === "voice:holdStart" && fields.includes("fresh") && typeof v.fresh !== "boolean") throw invalid();
  if (channel === "voice:holdCut") {
    const next = fields.includes("nextUnitId");
    if ((v.mode !== "commit" && v.mode !== "cancel") ||
        (v.lastSeq !== null && !safeInt(v.lastSeq)) ||
        !["release", "switch", "leave", "mic_denied", "device_lost", "error"].some(reason => v.reason === reason) ||
        next !== fields.includes("nextUtteranceId") ||
        (next && (v.mode !== "commit" || v.reason !== "switch" || v.nextUtteranceId === v.utteranceId)) ||
        (fields.includes("nextFresh") && (!next || typeof v.nextFresh !== "boolean"))) throw invalid();
  }
  if (channel === "voice:sessionClose" && !["idle", "leave", "error", "mic_denied", "device_lost"].some(reason => v.reason === reason)) throw invalid();
  if (channel === "voice:stop" && (v.mode !== "finish" && v.mode !== "cancel" || v.lastSeq !== null && !safeInt(v.lastSeq) ||
      (v.mode === "finish" ? v.reason !== "release" : !["leave", "mic_denied", "device_lost", "error", "release"].some(reason => v.reason === reason)))) throw invalid();
  if ((channel === "answer:review" || channel === "answer:normalize") && !shortText(v.text)) throw new VoiceFault(E.ANSWER_REVIEW);
  if (fields.includes("submittedDraftRevision") && !safeInt(v.submittedDraftRevision)) throw invalid();
  if (channel === "answer:choice" && (!safeInt(v.expectedRevision) || typeof v.structureRevision !== "string" ||
      !/^[a-f0-9]{64}$/.test(v.structureRevision) || (v.choice !== null && !isChoice(v.choice)))) throw invalid();
  if (channel === "answer:draftSave") {
    if (!safeInt(v.expectedRevision) || !shortText(v.text) || typeof v.structureRevision !== "string" ||
        !/^[a-f0-9]{64}$/.test(v.structureRevision) ||
        (fields.includes("resetText") && (v.resetText !== true || v.text !== "" || fields.includes("voiceDraftId")))) throw invalid();
    validateDraftInk(v.ink);
  }
  if (channel === "answer:send" && (!safeInt(v.expectedRevision) || !shortText(v.finalText) || typeof v.proceedWrong !== "boolean" ||
      v.formatId !== null && !validOpaque(v.formatId))) throw invalid();
  if (channel === "handwriting:save") {
    if (!safeInt(v.expectedRevision)) throw invalid();
    validateInk(v.pngBytes);
  }
  return v as IpcRequest<K>;
}

const handlers: { [K in VoiceChannel]: (service: AnswerService, peer: VoicePeer, input: IpcRequest<K>) => IpcResponse<K> | Promise<IpcResponse<K>> } = {
  "voice:sessionOpen": (s, p, r) => s.sessionOpen(p, r),
  "voice:holdStart": (s, p, r) => s.holdStart(p, r),
  "voice:holdChunk": (s, p, r) => s.holdChunk(p, r),
  "voice:holdCut": (s, p, r) => s.holdCut(p, r),
  "voice:sessionClose": (s, p, r) => s.sessionClose(p, r),
  "voice:start": (s, p, r) => s.start(p, r),
  "voice:chunk": (s, p, r) => s.chunk(p, r),
  "voice:stop": (s, p, r) => s.stop(p, r),
  "answer:choice": (s, p, r) => s.saveChoice(p, r),
  "answer:get": (s, p, r) => s.get(p, r),
  "answer:draftGet": (s, p, r) => s.draftGet(p, r),
  "answer:draftSave": (s, p, r) => s.draftSave(p, r),
  "answer:listDrafts": (s, p, r) => s.draftList(p, r),
  "answer:listAnswered": (s, p, r) => s.list(p, r),
  "answer:review": (s, p, r) => s.review(p, r),
  "answer:normalize": (s, p, r) => s.normalize(p, r),
  "answer:send": (s, p, r) => s.send(p, r),
  "handwriting:save": (s, p, r) => s.saveHandwriting(p, r),
};

/** Electron attests the frame and media type. Never infer an audio-only request from an absent type. */
export function allowCaptureMedia(active: boolean, trustedUrl: string, permission: string, details: {
  isMainFrame: boolean; requestingUrl?: string; securityOrigin?: string; mediaTypes?: readonly string[];
}, requestingOrigin?: string): boolean {
  if (!active || permission !== "media" || details.isMainFrame !== true ||
      details.requestingUrl !== trustedUrl || details.mediaTypes?.length !== 1 || details.mediaTypes[0] !== "audio") return false;
  try {
    const url = new URL(trustedUrl);
    return [requestingOrigin, details.securityOrigin].every(origin => {
      if (origin === undefined) return true; // Request-handler origin is optional; exact frame URL is mandatory.
      if (url.protocol === "file:") return origin === "file://" || origin === "file:///" || origin === "null";
      return new URL(origin).origin === url.origin;
    });
  } catch { return false; }
}

/** No generic IPC error handler: provider text, arguments and exceptions must never reach either log. */
export function createVoiceIpc(
  serviceFor: (subjectId: string, sessionId: string) => AnswerService,
  notify: (fault: VoiceFault, context: VoiceFaultContext) => void,
  notifyHandwriting?: (message: string, code: string) => void,
) {
  return async <K extends VoiceChannel>(channel: K, peer: VoicePeer | null, payload: unknown): Promise<Result<IpcResponse<K>>> => {
    let service: AnswerService | undefined;
    let context: VoiceFaultContext = { operation: channel };
    try {
      if (!peer?.live()) throw new VoiceFault(E.ANSWER_STALE);
      const request = validateVoiceRequest(channel, payload);
      const scope = request as IpcRequest<"voice:start"> & Partial<IpcRequest<"answer:review"> & IpcRequest<"answer:normalize"> & IpcRequest<"answer:send">>;
      // Build an allowlist rather than forwarding request fields (including PCM or answer text).
      context = { operation: channel, subjectId: scope.subjectId, sessionId: scope.sessionId, runId: scope.runId,
        unitId: scope.unitId, captureId: scope.captureId, draftId: scope.draftId ?? undefined, requestId: scope.requestId, submissionId: scope.submissionId };
      service = serviceFor(request.subjectId, request.sessionId);
      return { ok: true, value: await handlers[channel](service, peer, request) };
    } catch (error) {
      if (channel.startsWith("handwriting:")) {
        const code = error instanceof VoiceFault ? error.code : error instanceof HandwritingFault ? E.INVALID : E.ANSWER_WRITE;
        const message = error instanceof HandwritingFault ? error.message :
          error instanceof CancelledStart ? "Saving handwriting was cancelled." :
          error instanceof VoiceFault ? error.message : "The handwriting operation could not complete. Try again.";
        if (!(error instanceof CancelledStart)) {
          log.warn("handwriting.failure", "Handwriting request failed", { operation: channel, code });
          notifyHandwriting?.(message, code);
        }
        return { ok: false, error: appError(code, message, { retryable: true }) };
      }
      const fault = asVoiceFault(error, E.ANSWER_WRITE);
      if (error instanceof CancelledStart) return { ok: false, error: appError(fault.code, fault.message) };
      if (service) service.report(fault, channel, context.runId, context);
      else {
        log.warn("voice.rejected", "Voice request rejected", { operation: channel, code: fault.code });
        notify(fault, context);
      }
      return { ok: false, error: appError(fault.code, fault.message, { retryable: true }) };
    }
  };
}
