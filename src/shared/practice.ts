import type { Box, StoredGrade } from './analysis.js';
import type { GradableUnit } from './gradable-unit.js';
import type { SubjectSettings } from './types.js';
import type { AnswerAddress } from './voice.js';

export type PracticeStatus = 'unpractised' | 'correct' | 'needs-practice';
export type PracticeAsset = { id: string; pageKey: string; figureId: string | null; box: Box; evidenceKind?: 'question' | 'scheme'; mimeType: 'image/png' | 'image/jpeg'; bytes: Uint8Array; checksum: string; visualDigest: string };
export type PracticeRegion = { pageKey: string; box: Box };
export type PracticeSnapshot = {
  /** Absent on historical v3 cards; v4 snapshots bind verified source evidence. */
  snapshotVersion?: 4;
  practiceSubjectKey: string; liveSubjectId: string | null; subjectLabel: string; settings: SubjectSettings; schemaDigest: string | null; schemaLanguage: string | null;
  schemaVisionGrading?: boolean;
  source: AnswerAddress & { questionSha256: string; schemeSha256: string | null; sessionLabel: string; locator: string };
  unit: GradableUnit; stimuli: { pageKey: string; text: string }[]; assets: PracticeAsset[];
  capture: 'automatic' | 'reviewed'; gradingBlock: string | null;
  originalGrade: { score: number; max: number } | null; digest: string;
};
export function practiceVisualEvidenceReady(card: {
  unit: GradableUnit; schemaVisionGrading?: boolean;
  snapshotVersion?: 4;
  assets: readonly Pick<PracticeAsset, "evidenceKind" | "pageKey" | "box" | "figureId">[];
}): boolean {
  const v4 = card.snapshotVersion === 4;
  if (v4 !== (card.unit.rubric?.contractVersion === 4) ||
      v4 !== (card.unit.structureRevision !== undefined) || card.unit.structureReview) return false;
  if (v4 && !/^[a-f0-9]{64}$/.test(card.unit.structureRevision!)) return false;
  if (typeof card.unit.requiresVisualGrading !== "boolean" || typeof card.schemaVisionGrading !== "boolean") return false;
  const visualAnswerSpaces = (card.unit.answerSpaces ?? []).filter(s => s.requiresVisualGrading === true);
  if (!card.unit.requiresVisualGrading && !card.schemaVisionGrading && !visualAnswerSpaces.length) return true;
  const regions = card.unit.schemeRegions;
  const schemes = card.assets.filter(a => a.evidenceKind === "scheme" &&
    (!v4 || /^source-scheme-\d+$/.test(a.figureId ?? "")));
  return Array.isArray(regions) && regions.length > 0 && card.assets.some(a => a.evidenceKind === "question") &&
    visualAnswerSpaces.every(s => card.assets.some(a => a.evidenceKind === "question" && a.pageKey === s.pageKey &&
      a.box[0] <= s.box[0] && a.box[1] <= s.box[1] &&
      a.box[0] + a.box[2] >= s.box[0] + s.box[2] && a.box[1] + a.box[3] >= s.box[1] + s.box[3])) &&
    schemes.length === regions.length && regions.every((r,i) =>
      !!r && Number.isSafeInteger(r.pageNumber) && r.pageNumber > 0 &&
      (!v4 || schemes[i]?.figureId === `source-scheme-${i}`) &&
      schemes[i]?.pageKey === `s:${String(r.pageNumber).padStart(2,"0")}` &&
      JSON.stringify(schemes[i]?.box) === JSON.stringify(r.box));
}
export type PracticeAssessment = { attemptId: string; revision: number; answer: string; at: number; kind: 'known' | 'again' | 'grade'; grade: StoredGrade | null };
export type PracticeCard = Omit<PracticeSnapshot, 'assets'> & {
  id: string; revision: number; assessmentRevision: number; createdAt: number; updatedAt: number;
  status: PracticeStatus; latest: PracticeAssessment | null; attemptCount: number; best: { score: number; max: number; policy: string } | null; draft: string;
  assets: Omit<PracticeAsset, 'bytes'>[];
};
export type PracticeDetail = PracticeCard & { images: PracticeAsset[] };
export type PracticeSaveRequest = AnswerAddress & { expected?: { id: string; revision: number }; regions?: PracticeRegion[]; distinct?: boolean };
export type PracticeSaveResult = { kind: 'saved' | 'unchanged'; card: PracticeCard } | { kind: 'update'; card: PracticeCard; preview: PracticeSnapshot } | { kind: 'conflict'; card: PracticeCard; candidates: PracticeCard[]; preview: PracticeSnapshot };
export type PracticeDeleteChoice = 'keep' | 'delete';
export type PracticeReviewRequest = { id: string; revision: number; attemptId: string; answer: string; kind: 'known' | 'again' };

export type PracticeVoiceAddress = { id: string; revision: number; captureId: string };
export type PracticeVoiceEvent = PracticeVoiceAddress & { draftId: string; eventSeq: number };
export type PracticeVoiceTranscript = PracticeVoiceEvent & import('./voice.js').SpokenSegment & { isFinal: boolean };
export type PracticeVoiceState = PracticeVoiceEvent & Pick<import('./voice.js').VoiceState, 'state' | 'code'>;
export type PracticeVoiceStop = PracticeVoiceAddress & Pick<import('./voice.js').VoiceStop, 'mode' | 'lastSeq' | 'reason'>;
