import { visionPage } from "../test-support/vision-page.js";
/**
 * Re-tagging without a model call (owner §15b.7, contract §16k).
 *
 * The claim being tested is narrow and checkable: after a schema edit, the section tags of
 * **already committed** pages can be re-derived from what those pages recorded, with **no
 * model call and no re-payment**, and with everything else on the page unchanged.
 *
 * The schema here is authored in the test, with non-SPM headings, because the interpreter
 * must not know anyone's section names (spec §22 rules 3–4).
 */

import { describe, expect, it } from "vitest";
import type { PageAnalysis } from "@shared/analysis.js";
import { parseSchema } from "./schema-parser.js";
import { retagPage, retagPages } from "./retag.js";

const SCHEMA_TEXT = `---
id: test-schema
name: Test Schema
sections:
  - id: A
    heading_pattern: ["Bahagian A", "Section A"]
  - id: B
    heading_pattern: "Bahagian B"
---
Body prose the parser must not interpret.
`;

function page(heading: string | null, tag: string): PageAnalysis {
  return {
    pageKey: "s:02",
    runId: "run-1",
    slot: "scheme",
    pageNumber: 2,
    ...visionPage("scheme"), producer: "vision", status: "committed",
    transcript: "<b>BAHAGIAN A</b>\n(a)\n<b>dua</b>",
    sectionHeading: heading,
    sectionTag: tag,
    prompt: { promptHash: "b".repeat(64), promptSource: "bundled" },
    modelId: "fixture-model",
    providerId: "fixture",
    renderSettings: { longEdgePx: 0, pixelWidth: 0, pixelHeight: 0, mimeType: "image/png", encodedBytes: 0 },
    requestSettings: { thinking: "off", maxOutputTokens: null, temperature: null },
    usage: { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cost: null },
    latencyMs: 1,
    attempts: 1,
    flags: [],
    error: null,
    committedAt: 1_000,
  };
}

const schema = () => {
  const parsed = parseSchema(SCHEMA_TEXT);
  if (!parsed.ok) throw new Error(`fixture schema did not parse: ${parsed.message}`);
  return parsed.schema;
};

describe("re-tagging a committed page is local and deterministic", () => {
  it("a stale tag is corrected from the page's own recorded heading", () => {
    // The page was committed against an older schema and tagged `unspecified`; the new
    // schema recognises its heading, so the tag changes with no model call.
    const before = page("Bahagian A\nSection A", "unspecified");
    const after = retagPage(before, schema());
    expect(after.sectionTag).toBe("A");
  });

  it("changes nothing on the page except the tag", () => {
    const before = page("Bahagian A", "unspecified");
    const after = retagPage(before, schema());
    const changed = Object.keys(after).filter(
      (field) => JSON.stringify((before as never)[field]) !== JSON.stringify((after as never)[field]),
    );
    expect(changed).toEqual(["sectionTag"]);
  });

  it("keeps the observations, boxes and provenance byte-identical", () => {
    const before = page("Bahagian A", "unspecified");
    const after = retagPage(before, schema());
    expect(after.units).toBe(before.units);
    expect(after.figures).toBe(before.figures);
    expect(after.prompt).toBe(before.prompt);
  });

  it("is idempotent: re-tagging a re-tagged page changes nothing", () => {
    const once = retagPage(page("Bahagian B", "unspecified"), schema());
    const twice = retagPage(once, schema());
    expect(twice.sectionTag).toBe(once.sectionTag);
    // Identity, not just equality: an unchanged page is reused, so a caller can detect
    // "nothing to do".
    expect(twice).toBe(once);
  });

  it("a page whose heading matches nothing is tagged unspecified, not guessed", () => {
    const after = retagPage(page("Bahagian C", "A"), schema());
    expect(after.sectionTag).toBe("unspecified");
  });

  it("a page with no printed heading stays unspecified", () => {
    const after = retagPage(page(null, "A"), schema());
    expect(after.sectionTag).toBe("unspecified");
  });

  it("re-tags a whole run's pages in order", () => {
    const pages = [page("Bahagian A", "unspecified"), page("Bahagian B", "unspecified"), page(null, "A")];
    const retagged = retagPages(pages, schema());
    expect(retagged.map((entry) => entry.sectionTag)).toEqual(["A", "B", "unspecified"]);
    expect(retagged.map((entry) => entry.pageKey)).toEqual(pages.map((entry) => entry.pageKey));
  });

  it("a schema with different section names re-tags the same pages differently", () => {
    // The interpreter has no idea what a section is called: two schemas, two answers, one
    // page, and no code that knows either name.
    const other = parseSchema(`---
id: other
name: Other
sections:
  - id: one
    heading_pattern: ["Part I", "Bahagian A"]
---
`);
    if (!other.ok) throw new Error("fixture schema did not parse");
    const before = page("Bahagian A", "unspecified");
    expect(retagPage(before, schema()).sectionTag).toBe("A");
    expect(retagPage(before, other.schema).sectionTag).toBe("one");
  });
});

it("re-tags carried headings on consecutive local blanks without mutating evidence", () => {
  const blank = { ...page("Bahagian A", "unspecified"), producer: "local_blank" as const,
    pageKind: "cover_or_blank" as const, units: [], figures: [], transcript: "", confidence: null,
    openUnitAtPageEnd: "1(a)", modelCalls: 0, prompt: null, modelId: null, providerId: null,
    renderSettings: null, requestSettings: null, usage: null, latencyMs: null };
  const next = { ...blank, pageKey: "s:03", pageNumber: 3 };
  const tagged = retagPages([blank, next], schema());
  expect(tagged).toEqual([{ ...blank, sectionTag: "A" }, { ...next, sectionTag: "A" }]);
  expect(retagPage(tagged[0]!, schema())).toBe(tagged[0]);
  expect(blank.sectionTag).toBe("unspecified");
});
