import type { HarnessApi } from "@shared/ipc.js";
import type { AnswerAddress } from "@shared/voice.js";

/** VoiceCapture owns microphone frames and event ordering. This adapter only maps its
 * renderer-local capture identity onto practice-specific IPC; no exam address leaves it. */
export function practiceVoiceAdapter(harness: Pick<HarnessApi, "practice:voiceStart" | "practice:voiceChunk" | "practice:voiceStop" | "onPracticeTranscript" | "onPracticeState">, id: string, revision: number) {
  const address: AnswerAddress = { subjectId: "practice", sessionId: id, runId: String(revision), unitId: id };
  const binding = {
    "voice:start": request => harness["practice:voiceStart"]({ id, revision, captureId: request.captureId! }),
    "voice:chunk": request => harness["practice:voiceChunk"]({ id, revision, captureId: request.captureId, seq: request.seq, pcm: request.pcm }),
    "voice:stop": request => harness["practice:voiceStop"]({ id, revision, captureId: request.captureId, mode: request.mode, lastSeq: request.lastSeq, reason: request.reason }),
    onVoiceTranscript: listener => harness.onPracticeTranscript(event => {
      if (event.id === id && event.revision === revision) listener({ ...event, ...address });
    }),
    onVoiceState: listener => harness.onPracticeState(event => {
      if (event.id === id && event.revision === revision) listener({ ...event, ...address });
    }),
  } satisfies Pick<HarnessApi, "voice:start" | "voice:chunk" | "voice:stop" | "onVoiceTranscript" | "onVoiceState">;
  return { address, binding };
}
