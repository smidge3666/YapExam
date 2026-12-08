import { describe, expect, it } from "vitest";
import { parseVisionPage } from "./page-validation.js";

const row = { unitId: "2(d)", isContinuation: false, schemeMaxMarks: 2, box: [0.1,0.2,0.8,0.3], requiresVisualGrading: false, schemeText: "M1: **3** [1]\nM2: <u>10 g</u> [1]\n[UNREADABLE]" };
const page = { pageKind: "scheme", sectionHeading: null, openUnitAtPageEnd: null, units: [row], parentTotals: [{ unitId: "2", marks: 4 }], confidence: 0.9 };
const parse = (p: unknown) => parseVisionPage(JSON.stringify(p), "scheme");
describe("minimal scheme wire", () => {
  it("preserves verbatim text and independent parent totals", () => {
    expect(parse(page)).toMatchObject({ ok: true, value: { units: [row], parentTotals: page.parentTotals } });
  });
  it("requires explicit classification and a valid crop", () => {
    for (const invalid of [{...row, requiresVisualGrading: undefined}, {...row, requiresVisualGrading: 'false'}, {...row, box: undefined}, {...row, box: [0,0,0,1]}, {...row, box:[0.8,0,0.4,1]}])
      expect(parse({...page, units:[invalid]}).ok).toBe(false);
  });
  it("rejects legacy fields, fractional marks and orphan continuation", () => {
    for (const unit of [{ ...row, criteria: [] }, { ...row, schemeMaxMarks: 1.5 }, { ...row, isContinuation: true }]) {
      expect(parse({ ...page, units: [unit] }).ok).toBe(false);
    }
    expect(parse({ ...page, figures: [] }).ok).toBe(false);
    expect(parse({ ...page, pageKind: "cover_or_blank" }).ok).toBe(false);
  });
});
