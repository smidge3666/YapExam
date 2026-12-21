import { isFullPageEvidence, type PracticeDetail, type PracticeSnapshot } from "./practice.js";

export interface AnkiSource {
  key: string;
  subjectId: string | null;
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
    title: [card.subjectLabel, source.sessionLabel, unit.printedUnitId ?? unit.unitId].join(" · "),
    question: [unit.questionText, unit.questionScope?.instruction].filter(Boolean).join("\n").replace(/<figure\s+id="[^"]+"\s*\/>/g, "").trim(),
    scheme: unit.rubric?.schemeText || unit.choice?.key?.id || "",
    answer,
    images: assets.filter(a => !isFullPageEvidence(a)).map(a => ({
      side: a.evidenceKind === "scheme" ? "back" : "front", bytes: a.bytes, mimeType: a.mimeType,
    })),
  };
}
