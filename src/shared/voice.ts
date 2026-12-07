import type { E } from "./errors.js";

export type VoiceCode = (typeof E)[Extract<keyof typeof E, `VOICE_${string}` | `ANSWER_${string}`>];
export type AnswerRun = { subjectId: string; sessionId: string; runId: string };
export type AnswerAddress = AnswerRun & { unitId: string };
export type CaptureAddress = AnswerAddress & { captureId: string };
export type DraftAddress = AnswerAddress & { draftId: string };
export type VoiceFaultContext = Partial<CaptureAddress & DraftAddress> & { operation: string; requestId?: string; submissionId?: string };
export type SpokenWord = { text: string; startMs: number; endMs: number; language: string | null };
export type SpokenSegment = { segmentId: string; text: string; words: SpokenWord[]; languages: string[]; language: string | null };
export type Assessment = {
  status: "match" | "minor_mix" | "wrong" | "unassessed";
  basis: "spoken_final" | "typed_only";
  policyDigest: string;
  medium: string;
  totalWords: number;
  taggedWords: number;
  exemptWords: number;
  foreignWords: number;
  proceeded: boolean;
};
export type StoredAnswer = {
  runId: string; unitId: string; revision: number; submissionId: string;
  rawTranscript: string; segments: SpokenSegment[]; normalizedText: string | null;
  finalText: string; formatId: string | null; language: Assessment;
  inputBasis?: "handwriting";
  answered: true; committedAt: number;
};
export type VoiceStartRequest = AnswerAddress & { captureId?: string };
export type VoiceStart = { captureId: string; draftId: string; sampleRateHz: 16000; channels: 1 };
export type VoiceChunk = CaptureAddress & { seq: number; pcm: ArrayBuffer };
export type VoiceStop = CaptureAddress & {
  mode: "finish" | "cancel";
  lastSeq: number | null;
  reason: "release" | "leave" | "mic_denied" | "device_lost" | "error";
};
export type VoiceStopped = { state: "finished" | "cancelled"; draftId: string };
export type VoiceEvent = CaptureAddress & { draftId: string; eventSeq: number };
export type VoiceTranscript = VoiceEvent & SpokenSegment & { isFinal: boolean };
export type VoiceState = VoiceEvent & {
  state: "listening" | "finalizing" | "finished" | "cancelled" | "failed";
  code: VoiceCode | null;
};
/** Null admits a new typed draft; spoken edits must use their issued draft ID. */
export type ReviewAnswer = AnswerAddress & { draftId: string | null; text: string };
export type ReviewedAnswer = {
  draftId: string;
  assessment: Assessment; policyDigest: string;
  lengthHint: { wordCount: number; maxWords: number } | null;
  reviewId: string;
};
export type NormalizeAnswer = DraftAddress & { text: string; requestId: string; reviewId: string };
export type NormalizedAnswer = { normalizedText: string; formatId: string };
export type SendAnswer = DraftAddress & {
  submissionId: string; expectedRevision: number; reviewId: string; finalText: string;
  formatId: string | null; proceedWrong: boolean;
};
export type AnswerReceipt = { unitId: string; revision: number; answered: true };
export type HandwritingCancel = AnswerAddress & { requestId: string };
export type HandwritingRecognize = HandwritingCancel & { pngBytes: ArrayBuffer };
export type HandwritingReading = { text: string; unreadableReason?: string; isVisualOnly?: boolean };
export type HandwritingSave = AnswerAddress & { submissionId: string; expectedRevision: number; text: string };
