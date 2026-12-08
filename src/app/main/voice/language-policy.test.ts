import { describe, expect, it } from "vitest";
import { assessSpeech, canonicalLanguage, speechEvidence } from "./language-policy.js";

const tagged = (n: number, language: string | null) =>
  Array.from({ length: n }, () => ({ text: "x", language }));

describe("scalar speech policy", () => {
  it.each([["en", "en-GB"], ["ms", "ms-MY"], ["fr-CA", "fr-FR"]])("matches %s against %s by primary subtag", (target, tag) => {
    expect(assessSpeech(target, tagged(10, tag))).toBe("match");
  });
  it("canonicalizes valid scalar tags and rejects invalid tags", () => {
    expect(canonicalLanguage("EN-gb")).toBe("en-GB");
    for (const invalid of [null, [], {}, "", "en_US", " en ", "invalid tag"]) expect(canonicalLanguage(invalid)).toBeNull();
  });
  it("uses strict 5% mixing and inclusive 80% wrong thresholds", () => {
    const status = (foreign: number) => assessSpeech("ms", [...tagged(100 - foreign, "ms"), ...tagged(foreign, "en")]);
    expect(status(5)).toBe("match");
    expect(status(6)).toBe("minor_mix");
    expect(status(79)).toBe("minor_mix");
    expect(status(80)).toBe("wrong");
  });
  it("requires at least 80% tagged coverage and excludes invalid tags from the denominator", () => {
    expect(assessSpeech("en", [...tagged(79, "ms"), ...tagged(21, null)])).toBe("unassessed");
    expect(speechEvidence("en", [...tagged(80, "ms"), ...tagged(10, null), ...tagged(10, "bad tag")])).toEqual({
      status: "wrong", totalWords: 100, taggedWords: 80, foreignWords: 80,
    });
    expect(assessSpeech("ms", [...tagged(16, "en"), ...tagged(4, "ms"), ...tagged(5, null)])).toBe("wrong");
    expect(assessSpeech("ms", [...tagged(19, "ms"), ...tagged(1, "en"), ...tagged(5, null)])).toBe("match");
  });
  it("does not guess from text, including technical terms or empty evidence", () => {
    expect(assessSpeech(null, tagged(5, "en"))).toBe("unassessed");
    expect(assessSpeech("ms", [])).toBe("unassessed");
    expect(assessSpeech("ms", tagged(5, null))).toBe("unassessed");
    expect(assessSpeech("ms", [{ text: "deoxyribonucleic acid", language: "en" }])).toBe("wrong");
    expect(assessSpeech("ms", [{ text: "deoxyribonucleic acid", language: "ms" }])).toBe("match");
  });
});
