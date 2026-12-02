import { describe, expect, it } from "vitest";
import { parseSchema } from "../analysis/schema-parser.js";
import { assessSpeech, parseLanguage, parseLengthLimit } from "./language-policy.js";

const source = {
  by_medium: { study: { allowed: ["fr", "de"], normalize_to: "fr" } },
  code_switch: { mixed_above: 0.05, wrong_at_or_above: 0.8, min_tagged_fraction: 0.8 },
  exempt_terms: [{ for_medium: "study", language: "it", terms: ["energia", "energia solare"] }],
};
const policy = parseLanguage(source);
const tagged = (n: number, language: string | null) =>
  Array.from({ length: n }, () => ({ text: "x", language }));
const speech = (...sets: ReturnType<typeof tagged>[]) => assessSpeech(policy, "study", sets.flat());

describe("spoken evidence only", () => {
  it("uses strict mixed and inclusive wrong thresholds even with rounded binary fractions", () => {
    expect(speech(tagged(19, "de"), tagged(1, "fr"))).toBe("match");
    expect(speech(tagged(18, "de"), tagged(2, "fr"))).toBe("minor_mix");
    expect(speech(tagged(5, "fr"), tagged(15, "et"))).toBe("minor_mix");
    expect(speech(tagged(4, "fr"), tagged(16, "et"))).toBe("wrong");
    expect(speech(tagged(1, "fr"), tagged(19, "et"))).toBe("wrong");
    expect(speech(tagged(20, "de-AT"))).toBe("match");
  });
  it("does not fabricate missing evidence or normalize without a medium", () => {
    expect(speech()).toBe("unassessed");
    expect(speech(tagged(1, null))).toBe("unassessed");
    expect(speech(tagged(4, "de"), tagged(1, null))).toBe("match");
    expect(speech(tagged(3, "de"), tagged(2, null))).toBe("unassessed");
    expect(assessSpeech(null, "unknown", tagged(2, "fr"))).toBe("unassessed");
    expect(() => assessSpeech(policy, "unknown", [])).toThrow();
  });
  it("matches longest literal same-tag phrase; not substrings or missing tags", () => {
    const phrase = "ENERGIA solare.".split(" ").map((text) => ({ text, language: "it" }));
    expect(speech(phrase)).toBe("match");
    expect(speech([{ text: "bioenergia", language: "it" }])).toBe("wrong");
    expect(speech([phrase[0]!, { text: "solare", language: null }])).toBe("unassessed");
  });
});

const schema = (fields: unknown) => parseSchema(`---\n${JSON.stringify(fields)}\n---\n`);
it.each([
  { ...source, extra: 1 },
  { ...source, by_medium: {} },
  { ...source, by_medium: { study: { allowed: ["de", "DE"], normalize_to: "de" } } },
  { ...source, by_medium: { study: { allowed: ["not tag"], normalize_to: "de" } } },
  { ...source, by_medium: { study: { allowed: ["de"], normalize_to: "fr" } } },
  { ...source, code_switch: { ...source.code_switch, min_tagged_fraction: 0 } },
  { ...source, code_switch: { ...source.code_switch, wrong_at_or_above: 0.03 } },
  { ...source, exempt_terms: [{ for_medium: "wrong", language: "it", terms: ["word"] }] },
  { ...source, exempt_terms: [{ for_medium: "study", language: "it", terms: [" Word ", "word"] }] },
])("rejects invalid policy without including YAML in diagnostics", (language) => {
  const r = schema({ language });
  expect(r).toMatchObject({ ok: false, code: "invalid_policy" });
  if (!r.ok) expect(r.message).toMatch(/line \d+, column \d+/);
});
it("rejects duplicate sections, duplicate YAML keys and unterminated headers; prose stays legal", () => {
  expect(schema({ sections: [{ id: "custom" }, { id: "custom" }] })).toMatchObject({
    ok: false,
    code: "invalid_policy",
  });
  for (const text of [
    "---\nx: /private/canary\nx: /private/canary\n---\n",
    "---\nlanguage: /private/canary",
  ]) {
    const r = parseSchema(text);
    expect(r).toMatchObject({ ok: false, code: "invalid_yaml" });
    expect(JSON.stringify(r)).not.toContain("canary");
  }
  expect(parseSchema("Just prose")).toMatchObject({ ok: true, schema: { language: null, sections: [] } });
});
it("interprets section limits without guessing a scheme maximum", () => {
  expect(parseLengthLimit(undefined, [])).toBe("none");
  expect(parseLengthLimit("per_scheme", [])).toBe("per_scheme");
  expect(parseLengthLimit({ max_words: 40 }, [])).toEqual({ maxWords: 40 });
  for (const bad of [null, 0, { max_words: -1 }, { max_words: 1.2 }, { max_words: 3, other: 0 }])
    expect(() => parseLengthLimit(bad, [])).toThrow();
});
