import type { E } from "./errors.js";
import type { Box } from "./analysis.js";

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
  language: string | null;
  totalWords: number;
  taggedWords: number;
  foreignWords: number;
  proceeded: boolean;
};
export type StoredAnswer = {
  runId: string; unitId: string; revision: number; submissionId: string;
  rawTranscript: string; segments: SpokenSegment[]; normalizedText: string | null;
  finalText: string; formatId: string | null; language: Assessment;
  inputBasis?: "handwriting";
  handwritingImage?: { pngBase64: string; sha256: string };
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
  formatId: string | null;
  reviewId: string;
};
export type NormalizeAnswer = DraftAddress & { text: string; requestId: string; reviewId: string };
export type NormalizedAnswer = { normalizedText: string; formatId: string };
export type SendAnswer = DraftAddress & {
  submissionId: string; expectedRevision: number; reviewId: string; finalText: string;
  formatId: string | null; proceedWrong: boolean; submittedDraftRevision?: number;
};
export type AnswerReceipt = { unitId: string; revision: number; answered: true; draftRevision?: number };
export type HandwritingSave = AnswerAddress & { submissionId: string; expectedRevision: number; pngBytes: ArrayBuffer; submittedDraftRevision?: number };
export type DraftInkPoint = { x: number; y: number; pressure?: number };
export type DraftInkFragment = { unitId: string; pageNumber: number; box: Box; width: number; height: number; sourceId?: string; trimTrailing?: boolean };
export type DraftInkStroke = { fragment: DraftInkFragment; points: readonly DraftInkPoint[]; nib?: number; color?: string; smoothing?: number };
export type AnswerDraft = { revision: number; structureRevision: string; text: string; ink: DraftInkStroke[]; voice?: { draftId: string } };
export type AnswerDraftSummary = { unitId: string; revision: number; structureRevision: string; hasDraft: boolean };
export type AnswerDraftSave = AnswerAddress & { expectedRevision: number; structureRevision: string; text: string; ink: readonly DraftInkStroke[]; voiceDraftId?: string };
