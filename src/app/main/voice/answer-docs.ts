import type { DraftInkPoint, DraftInkStroke, SpokenSegment, StoredAnswer } from "@shared/voice.js";
import { loadDefinitionHelpers } from "../durable.js";

const { defineDoc, defineDocFamily } = await loadDefinitionHelpers();
export type AnswerSeed = { runId: string; unitId: string };
export const answerKey = ({ runId, unitId }: AnswerSeed) => JSON.stringify([runId, unitId]);
type SavedReceipt = { submissionId: string; digest: string; revision: number; draftRevision?: number };
export type AnswerCell = AnswerSeed & { current: StoredAnswer | null; receipts: SavedReceipt[] };
export const AnswerDoc = defineDocFamily<AnswerCell, AnswerSeed>({
  kind: "spm.voice.answer", version: 1, scope: "session", family: true,
  initial: seed => ({ ...seed, current: null, receipts: [] }), checkpointWhen: () => true,
});
export type SpokenDraft = { evidenceId: string; raw: string; segments: SpokenSegment[] };
export type AnswerDraftCell = AnswerSeed & {
  revision: number; structureRevision: string; text: string; ink: (Omit<DraftInkStroke, "points"> & { points: DraftInkPoint[] })[]; voice?: SpokenDraft;
};
export const AnswerDraftDoc = defineDocFamily<AnswerDraftCell, AnswerSeed>({
  kind: "spm.voice.answer-draft", version: 1, scope: "session", family: true,
  initial: seed => ({ ...seed, revision: 0, structureRevision: "", text: "", ink: [] }),
  checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 32,
});
export type ActiveOp = AnswerSeed & {
  id: string; kind: "capture" | "format"; ownerEpoch: string;
  state: "active" | "interrupted"; startedAt: number;
};
export const OperationDoc = defineDoc<{ current: ActiveOp | null }>({
  kind: "spm.voice.operation", version: 1, scope: "session",
  initial: () => ({ current: null }), checkpointWhen: () => true,
});
