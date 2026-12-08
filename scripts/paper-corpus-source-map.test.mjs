import { describe, expect, it } from "vitest";
import { compareSource } from "./paper-corpus-source-map.mjs";

describe("corpus source comparison with v3 maxima", () => {
  const unit = { unitId: "1(a)", questionMarks: 5, schemeMaxMarks: 5, maximum: 5, fragments: [{ pageKey: "q:02" }], schemePages: [1] };
  const compare = units => compareSource("Putrajaya Chemistry", units).roots[0];
  it("accepts an authoritative resolved maximum that matches the source", () => {
    expect(compare([{ ...unit, marks: { status: "resolved", maximum: 5 } }])).toMatchObject({ actual: 5, unknownMarks: 0, conflictingMarks: [], pass: true });
  });
  it("never substitutes raw marks for a conflicting maximum", () => {
    expect(compare([{ ...unit, marks: { status: "conflict", maximum: null } }])).toMatchObject({ actual: null, unknownMarks: 1, conflictingMarks: ["1(a)"], pass: false });
  });
  it("never substitutes raw marks for an explicitly unknown maximum", () => {
    expect(compare([{ ...unit, marks: { status: "unknown", maximum: null } }])).toMatchObject({ actual: null, unknownMarks: 1, pass: false });
  });
  it("does not turn a partially unknown root into an apparently complete root", () => {
    expect(compare([{ ...unit, marks: { status: "resolved", maximum: 5 } }, { ...unit, unitId: "1(b)", marks: { status: "unknown", maximum: null } }])).toMatchObject({ actual: null, unknownMarks: 1, pass: false });
  });
  it("still compares historical summaries without a v3 marks projection", () => {
    expect(compare([unit])).toMatchObject({ actual: 5, pass: true });
  });
});
