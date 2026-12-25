import { isFullPageEvidence, type PracticeDetail, type PracticeSnapshot } from "./practice.js";

export interface AnkiSource {
  key: string;
  subjectId: string | null;
  subjectLabel?: string;
  schemaLanguage?: string;
  title: string;
  question: string;
  scheme: string;
  answer: string;
  images: { side: "front" | "back"; student?: boolean; bytes: Uint8Array; mimeType: "image/png" | "image/jpeg" }[];
}

/** Project only study material. Never include private settings, drafts or grading-only pages. */
export function ankiSource(card: PracticeSnapshot | PracticeDetail, answer: string): AnkiSource {
  const { source, unit } = card;
  const assets = "images" in card ? card.images : card.assets;
  return {
    key: JSON.stringify([card.practiceSubjectKey, source.questionSha256, source.locator, card.digest]),
    subjectId: card.liveSubjectId,
    subjectLabel: card.subjectLabel,
    ...(card.schemaLanguage ? { schemaLanguage: card.schemaLanguage } : {}),
    title: [card.subjectLabel, source.sessionLabel, unit.printedUnitId ?? unit.unitId].join(" · "),
    question: [unit.questionText, unit.questionScope?.instruction].filter(Boolean).join("\n").replace(/<figure\s+id="[^"]+"\s*\/>/g, "").trim(),
    // A shared MCQ rubric can contain the keys to the entire paper.
    scheme: unit.choice ? unit.choice.key?.id ?? "" : unit.rubric?.schemeText ?? "",
    answer,
    images: assets.filter(a => !isFullPageEvidence(a) && !(unit.choice && a.evidenceKind === "scheme")).map(a => ({
      side: a.evidenceKind === "scheme" ? "back" : "front", bytes: a.bytes, mimeType: a.mimeType,
    })),
  };
}

export type ExpectedGrade = { revision: number; digest: string; committedAt: number };
export type AnkiSelection = import("./voice.js").AnswerRun & (
  { unitId: string } | { rows: { unitId: string; expectedGrade?: ExpectedGrade }[] }
);
export type CaptureAction = { kind: "retry" | "dismiss"; ids: string[] };
export type CaptureStatus = {
  pending: number; failed: number; retryable: number; failedIds: string[];
  next?: { id: string; subjectId: string; sessionId: string };
};
export type CaptureOutcome = "saved" | "existing" | "failed" | "changed";
export type CaptureSummary = { saved: number; existing: number; failed: number };
