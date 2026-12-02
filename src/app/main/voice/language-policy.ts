// Schema vocabulary only. Medium identifiers, language tags, thresholds and terms are data.
export type LengthLimit = "none" | "per_scheme" | { maxWords: number };
type MediumPolicy = { allowed: string[]; normalizeTo: string };
export type LanguagePolicy = {
  byMedium: ReadonlyMap<string, MediumPolicy>;
  mixedAbove: number;
  wrongAtOrAbove: number;
  minTaggedFraction: number;
  exemptions: { medium: string; language: string; phrases: string[][] }[];
};
type Field = (string | number)[];
export class InvalidPolicy extends Error {
  constructor(readonly field: Field) {
    super("Invalid schema policy");
  }
}
function invalid(field: Field): never {
  throw new InvalidPolicy(field);
}
function mapping(v: unknown, at: Field, fields?: string[]): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) invalid(at);
  if (fields && Object.keys(v).some((k) => !fields.includes(k))) invalid(at);
  return v as Record<string, unknown>;
}
function array(v: unknown, at: Field): unknown[] {
  return Array.isArray(v) ? v : invalid(at);
}
function tag(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    return new Intl.Locale(value).toString();
  } catch {
    return null;
  }
}
function primary(s: string) {
  return s.split("-")[0]!;
}
function ratio(v: unknown, at: Field): number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1 ? v : invalid(at);
}
const word = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu, "");
export function parseLanguage(value: unknown): LanguagePolicy | null {
  if (value === undefined) return null;
  const root = mapping(value, ["language"], ["by_medium", "code_switch", "exempt_terms"]);
  const byMedium: Map<string, MediumPolicy> = new Map();
  const media = mapping(root.by_medium, ["language", "by_medium"]);
  if (!Object.keys(media).length) invalid(["language", "by_medium"]);
  for (const [id, v] of Object.entries(media)) {
    const at = ["language", "by_medium", id];
    if (!id.trim() || id !== id.trim()) invalid(at);
    const m = mapping(v, at, ["allowed", "normalize_to"]);
    const allowed = array(m.allowed, [...at, "allowed"]).map((x) => tag(x) ?? invalid([...at, "allowed"]));
    const target = tag(m.normalize_to);
    if (!allowed.length || new Set(allowed.map(primary)).size !== allowed.length) invalid([...at, "allowed"]);
    if (!target || !allowed.includes(target)) invalid([...at, "normalize_to"]);
    byMedium.set(id, { allowed, normalizeTo: target });
  }
  const at = ["language", "code_switch"];
  const c = mapping(root.code_switch, at, ["mixed_above", "wrong_at_or_above", "min_tagged_fraction"]);
  const mixedAbove = ratio(c.mixed_above, [...at, "mixed_above"]);
  const wrongAtOrAbove = ratio(c.wrong_at_or_above, [...at, "wrong_at_or_above"]);
  const minTaggedFraction = ratio(c.min_tagged_fraction, [...at, "min_tagged_fraction"]);
  if (mixedAbove >= wrongAtOrAbove || minTaggedFraction === 0) invalid(at);
  const seen = new Set<string>();
  const exemptions = array(root.exempt_terms, ["language", "exempt_terms"]).map((v, i) => {
    const field = ["language", "exempt_terms", i];
    const e = mapping(v, field, ["for_medium", "language", "terms"]);
    const medium = e.for_medium,
      language = tag(e.language);
    if (typeof medium !== "string" || !byMedium.has(medium)) invalid([...field, "for_medium"]);
    if (!language) invalid([...field, "language"]);
    const phrases = array(e.terms, [...field, "terms"]).map((x) => {
      if (typeof x !== "string") invalid([...field, "terms"]);
      const phrase = x.trim().split(/\s+/u).map(word);
      const identity = JSON.stringify([medium, primary(language), phrase]);
      if (phrase.some((w) => !w) || seen.has(identity)) invalid([...field, "terms"]);
      seen.add(identity);
      return phrase;
    });
    if (!phrases.length) invalid([...field, "terms"]);
    return { medium, language: primary(language), phrases };
  });
  return { byMedium, mixedAbove, wrongAtOrAbove, minTaggedFraction, exemptions };
}
export function parseLengthLimit(v: unknown, at: Field): LengthLimit {
  if (v === undefined || v === "none") return "none";
  if (v === "per_scheme") return v;
  const limit = mapping(v, at, ["max_words"]).max_words;
  if (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit <= 0) invalid(at);
  return { maxWords: limit };
}
/** No UI language or edited text parameter: this assesses only finalized spoken words. */
export function assessSpeech(
  policy: LanguagePolicy | null,
  medium: string,
  words: readonly { text: string; language: string | null }[],
) {
  return speechEvidence(policy, medium, words).status;
}

export function speechEvidence(
  policy: LanguagePolicy | null,
  medium: string,
  words: readonly { text: string; language: string | null }[],
): Pick<import("@shared/voice.js").Assessment, "status" | "totalWords" | "taggedWords" | "foreignWords" | "exemptWords"> {
  if (!policy) return { status: "unassessed", totalWords: words.length, taggedWords: 0, foreignWords: 0, exemptWords: 0 };
  const rule = policy.byMedium.get(medium);
  if (!rule) throw new InvalidPolicy(["language", "by_medium"]);
  const data = words.map((w) => ({ text: word(w.text), lang: primary(tag(w.language) ?? "") }));
  const terms = policy.exemptions
    .filter((e) => e.medium === medium)
    .flatMap((e) => e.phrases.map((p) => ({ lang: e.language, p })))
    .sort((a, b) => b.p.length - a.p.length);
  const counts = new Map<string, number>();
  let remaining = 0,
    tagged = 0;
  for (let i = 0; i < data.length;) {
    const term = terms.find(({ lang, p }) =>
      p.every((s, j) => data[i + j]?.lang === lang && data[i + j]?.text === s),
    );
    if (term) {
      i += term.p.length;
      continue;
    }
    const { lang } = data[i++]!;
    remaining++;
    if (lang) {
      tagged++;
      counts.set(lang, (counts.get(lang) ?? 0) + 1);
    }
  }
  const allowed = rule.allowed.map((s) => counts.get(primary(s)) ?? 0);
  const foreignWords = tagged - allowed.reduce((a, b) => a + b, 0);
  const status = !remaining && words.length ? "match" :
    !tagged || tagged / remaining < policy.minTaggedFraction ? "unassessed" :
    foreignWords / tagged >= policy.wrongAtOrAbove ? "wrong" :
    (tagged - Math.max(...allowed)) / tagged > policy.mixedAbove ? "minor_mix" : "match";
  return { status, totalWords: words.length, taggedWords: tagged, foreignWords, exemptWords: words.length - remaining };
}
