import type { Assessment } from "@shared/voice.js";

// App-wide thresholds. Bump the version when assessment semantics change.
export const SPEECH_POLICY_VERSION = 1;
const MIN_TAGGED = 0.8;
const WRONG = 0.8;
const MIXED = 0.05;

export function canonicalLanguage(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try { return new Intl.Locale(value).toString(); }
  catch { return null; }
}

function primary(value: unknown): string | null {
  return canonicalLanguage(value)?.split("-")[0] ?? null;
}

type Word = { text: string; language: string | null };

/** Assess only final provider word tags; the answer wording and UI language are irrelevant. */
export function speechEvidence(language: string | null, words: readonly Word[]):
  Pick<Assessment, "status" | "totalWords" | "taggedWords" | "foreignWords"> {
  const target = primary(language);
  const totalWords = words.length;
  if (!target) return { status: "unassessed", totalWords, taggedWords: 0, foreignWords: 0 };
  let taggedWords = 0, foreignWords = 0;
  for (const word of words) {
    const tag = primary(word.language);
    if (!tag) continue;
    taggedWords++;
    if (tag !== target) foreignWords++;
  }
  const status = !taggedWords || taggedWords / totalWords < MIN_TAGGED ? "unassessed" :
    foreignWords / taggedWords >= WRONG ? "wrong" :
    foreignWords / taggedWords > MIXED ? "minor_mix" : "match";
  return { status, totalWords, taggedWords, foreignWords };
}

export function assessSpeech(language: string | null, words: readonly Word[]) {
  return speechEvidence(language, words).status;
}
