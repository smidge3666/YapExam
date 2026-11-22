import { describe, expect, it } from "vitest";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appPaths } from "../paths.js";
import { loadSchemaResult, parseSchema } from "./schema-parser.js";
import { computeStaleness, newRunId, pageKeyFor, parsePageKey } from "./run-manifest.js";
import { countAnchors, parseReplyText, shouldFlagZeroAnchor, validateReply } from "./page-validation.js";
import { classifyModelFailure, classifyStatus, isRetryableCode } from "./page-errors.js";
import { parseRetryAfter } from "./page-model-caller.js";
import { parsePageRange } from "./page-range.js";

// ---------------------------------------------------------------------------
describe("public schema parser boundary (owner §21.3, contract §15)", () => {
  it("returns ok:false with invalid_yaml instead of throwing", () => {
    const result = parseSchema("---\nsections: [\n  - id: A\n---\nbody");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("invalid_yaml");
      expect(typeof result.message).toBe("string");
    }
  });

  it("returns ok:true for a valid schema with sections", () => {
    const result = parseSchema(
      [
        "---",
        "schema_id: spm-science",
        "display_name: SPM Science",
        "sections:",
        "  - id: A",
        '    heading_pattern: ["Bahagian A", "Section A"]',
        "---",
        "Body prose.",
      ].join("\n"),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.schema.schemaId).toBe("spm-science");
      expect(result.schema.displayName).toBe("SPM Science");
      expect(result.schema.sections).toHaveLength(1);
      expect(result.schema.sections[0]!.headingPatterns).toEqual(["Bahagian A", "Section A"]);
    }
  });

  it("returns ok:true for a prose-only schema with no frontmatter", () => {
    const result = parseSchema("Just prose, no frontmatter.");
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.schema.sections).toHaveLength(0);
  });

  it("returns missing_field for a section without an id", () => {
    const result = parseSchema("---\nsections:\n  - heading_pattern: Bahagian A\n---\n");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("missing_field");
  });

  it("loadSchemaResult reports a missing file as a result, not a throw", async () => {
    const root = await mkdtemp(join(tmpdir(), "spm-schema-result-"));
    const paths = appPaths(root);
    const result = await loadSchemaResult(paths, join(root, "resources"), "does-not-exist");
    expect(result.ok).toBe(false);
  });

  it("a user copy that is invalid does NOT silently fall back to the bundled copy", async () => {
    const root = await mkdtemp(join(tmpdir(), "spm-schema-shadow-"));
    const paths = appPaths(root);
    const resourcesDir = join(root, "resources");
    await mkdir(paths.userSchemasDir, { recursive: true });
    await mkdir(join(resourcesDir, "schemas"), { recursive: true });
    await writeFile(join(resourcesDir, "schemas", "spm-science.md"), "---\nsections:\n  - id: A\n---\n", "utf8");
    await writeFile(join(paths.userSchemasDir, "spm-science.md"), "---\nsections: [\n---\n", "utf8");

    const result = await loadSchemaResult(paths, resourcesDir, "spm-science");
    // A broken user edit must be visible; a silent fallback would hide it.
    expect(result.ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
describe("staleness has exactly one definition (owner §15b.7)", () => {
  const recorded = {
    questionSha256: "q-hash",
    schemeSha256: "s-hash",
    pageRanges: { question: null, scheme: null },
  };

  it("no run means not stale", () => {
    expect(
      computeStaleness(recorded, { ...recorded, questionSha256: "different" }, { hasRun: false }),
    ).toEqual({ stale: false, reasons: [] });
  });

  it("identical fingerprints are not stale", () => {
    expect(computeStaleness(recorded, recorded, { hasRun: true })).toEqual({ stale: false, reasons: [] });
  });

  it("a replaced question PDF is stale", () => {
    const verdict = computeStaleness(recorded, { ...recorded, questionSha256: "new" }, { hasRun: true });
    expect(verdict.stale).toBe(true);
    expect(verdict.reasons).toContain("pdf_replaced_or_removed");
  });

  it("a removed scheme PDF is stale", () => {
    const verdict = computeStaleness(recorded, { ...recorded, schemeSha256: null }, { hasRun: true });
    expect(verdict.stale).toBe(true);
  });

  it("a changed page range is stale", () => {
    const verdict = computeStaleness(
      recorded,
      { ...recorded, pageRanges: { question: "1-5", scheme: null } },
      { hasRun: true },
    );
    expect(verdict.stale).toBe(true);
    expect(verdict.reasons).toContain("page_range_changed");
  });

  it("byte-identical replacement is not stale (recorded assumption)", () => {
    expect(computeStaleness(recorded, recorded, { hasRun: true }).stale).toBe(false);
  });

  it("both causes are reported once each", () => {
    const verdict = computeStaleness(
      recorded,
      { questionSha256: "x", schemeSha256: "y", pageRanges: { question: null, scheme: "2" } },
      { hasRun: true },
    );
    expect(verdict.reasons).toEqual(["pdf_replaced_or_removed", "page_range_changed"]);
  });
});

describe("run ids and page keys", () => {
  it("page keys are slot-prefixed and zero-padded", () => {
    expect(pageKeyFor("question", 7)).toBe("q:07");
    expect(pageKeyFor("scheme", 3)).toBe("s:03");
    expect(pageKeyFor("question", 123)).toBe("q:123");
  });

  it("page keys round-trip", () => {
    expect(parsePageKey("q:07")).toEqual({ slot: "question", pageNumber: 7 });
    expect(parsePageKey("s:03")).toEqual({ slot: "scheme", pageNumber: 3 });
    expect(parsePageKey("x:03")).toBeNull();
    expect(parsePageKey("q:00")).toBeNull();
  });

  it("two runs in one millisecond get different ids", () => {
    const now = 1_700_000_000_000;
    expect(newRunId(now, () => "aaaa")).not.toBe(newRunId(now, () => "bbbb"));
  });
});

// ---------------------------------------------------------------------------
describe("reply parsing distinguishes the three failure classes (owner §19.3)", () => {
  it("empty text is empty_model_result", () => {
    const result = parseReplyText("   ");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issue.code).toBe("empty_model_result");
      expect(result.issue.retryable).toBe(false);
    }
  });

  it("literal null is empty_model_result", () => {
    const result = parseReplyText("null");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issue.code).toBe("empty_model_result");
  });

  it("an empty object is empty_model_result", () => {
    const result = parseReplyText("{}");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issue.code).toBe("empty_model_result");
  });

  it("unparseable text is malformed_output and retryable", () => {
    const result = parseReplyText("{not json");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issue.code).toBe("malformed_output");
      expect(result.issue.retryable).toBe(true);
    }
  });

  it("a JSON array is malformed, not empty", () => {
    const result = parseReplyText("[]");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issue.code).toBe("malformed_output");
  });
});

describe("reply validation (contract §5)", () => {
  const valid = {
    sectionHeading: "BAHAGIAN A",
    confidence: 0.9,
    transcript: "text <b>bold</b>",
    blocks: [
      {
        number: "1(a)",
        box: { x: 0, y: 0, width: 0.5, height: 0.5 },
        children: ["(i)"],
        observations: [{ role: "maximum", label: "[2 markah]", value: 2 }],
        stimulusRefs: [],
        figureRefs: [],
      },
    ],
    figures: [],
  };

  it("accepts a valid page and numbers its observations", () => {
    // The bundled prompt documents `marks.observations`; that is the shape proved here.
    const bundledShape = {
      sectionHeading: valid.sectionHeading,
      confidence: valid.confidence,
      transcript: valid.transcript,
      figures: valid.figures,
      blocks: valid.blocks.map((block) => ({
        number: block.number,
        box: block.box,
        children: block.children,
        stimulusRefs: block.stimulusRefs,
        figureRefs: block.figureRefs,
        marks: { observations: block.observations },
      })),
    };
    const result = validateReply(bundledShape, { pageKey: "s:01", slot: "scheme" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.blocks[0]!.observations[0]!.observationId).toBe("obs:s:01:1");
      expect(result.value.blocks[0]!.observations[0]!.value).toBe(2);
      expect(result.value.confidence).toBe(0.9);
    }
  });

  it("rejects a box that runs off the page", () => {
    const result = validateReply(
      { ...valid, blocks: [{ ...valid.blocks[0], box: { x: 0.8, y: 0, width: 0.5, height: 0.1 } }] },
      { pageKey: "s:01", slot: "scheme" },
    );
    expect(result.ok).toBe(false);
  });

  it.each(["1(c)(ii)", "1(i)", "(a)", ""])("preserves printed identifier/total %j for local derivation", (number) => {
    const result = validateReply(
      { ...valid, blocks: [{ ...valid.blocks[0], number }] },
      { pageKey: "s:01", slot: "scheme" },
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.blocks[0]?.number).toBe(number);
  });

  it("rejects an unknown mark role", () => {
    const result = validateReply(
      {
        ...valid,
        blocks: [
          {
            ...valid.blocks[0],
            observations: [{ role: "guess", label: "[2]", value: 2 }],
          },
        ],
      },
      { pageKey: "s:01", slot: "scheme" },
    );
    expect(result.ok).toBe(false);
  });

  it("a printed label with a null value is null_mark_value and retryable", () => {
    const result = validateReply(
      {
        ...valid,
        blocks: [
          {
            ...valid.blocks[0],
            observations: [{ role: "maximum", label: "[?]", value: null }],
          },
        ],
      },
      { pageKey: "s:01", slot: "scheme" },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issue.code).toBe("null_mark_value");
      expect(result.issue.retryable).toBe(true);
    }
  });

  it("a transcript figure placeholder must be backed by a reported figure", () => {
    const result = validateReply(
      { ...valid, transcript: 'text <figure id="fig-9"/>' },
      { pageKey: "s:01", slot: "scheme" },
    );
    expect(result.ok).toBe(false);
  });

  it("a reported figure must appear in the transcript", () => {
    const result = validateReply(
      {
        ...valid,
        figures: [{ figureId: "fig-1", box: { x: 0, y: 0, width: 0.1, height: 0.1 }, caption: null }],
      },
      { pageKey: "s:01", slot: "scheme" },
    );
    expect(result.ok).toBe(false);
  });

  it("a valid figure round-trips with its placeholder", () => {
    const result = validateReply(
      {
        ...valid,
        transcript: 'Look: <figure id="fig-1"/>',
        blocks: [{ ...valid.blocks[0], figureRefs: ["fig-1"] }],
        figures: [{ figureId: "fig-1", box: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 }, caption: "cell", shared: true }],
      },
      { pageKey: "s:01", slot: "scheme" },
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.figures[0]).toMatchObject({ figureId: "fig-1", caption: "cell", shared: true });
    }
  });
});

describe("zero-anchor guardrail detection (owner §19.2)", () => {
  const base = {
    transcript: "no anchors here",
    sectionHeading: null,
    confidence: 0.9,
    blocks: [
      {
        number: "1(a)",
        box: { x: 0, y: 0, width: 0.1, height: 0.1 },
        children: [],
        observations: [{ observationId: "obs:1", role: "maximum" as const, label: "[2]", value: 2 }],
        stimulusRefs: [],
        figureRefs: [],
      },
    ],
    figures: [],
  };

  it("counts bold and underline anchors", () => {
    expect(countAnchors("<b>a</b> and <u>b</u>")).toBe(2);
    expect(countAnchors("plain")).toBe(0);
  });

  it("flags a scheme page with marks and no anchors", () => {
    expect(shouldFlagZeroAnchor("scheme", base)).toBe(true);
  });

  it("does not flag a scheme page that has an anchor", () => {
    expect(shouldFlagZeroAnchor("scheme", { ...base, transcript: "<b>x</b>" })).toBe(false);
  });

  it("does not flag a scheme page with no marks", () => {
    expect(shouldFlagZeroAnchor("scheme", { ...base, blocks: [] })).toBe(false);
  });

  it("never flags the question slot", () => {
    expect(shouldFlagZeroAnchor("question", base)).toBe(false);
  });
});

describe("error taxonomy (contract §16)", () => {
  it("classifies statuses", () => {
    expect(classifyStatus(401).code).toBe("unauthorized");
    expect(classifyStatus(403).code).toBe("unauthorized");
    expect(classifyStatus(429).code).toBe("rate_limited");
    expect(classifyStatus(503).code).toBe("server_error");
  });

  it("terminal codes are not retryable", () => {
    expect(isRetryableCode("unauthorized")).toBe(false);
    expect(isRetryableCode("empty_model_result")).toBe(false);
    expect(isRetryableCode("image_too_large")).toBe(false);
    expect(isRetryableCode("server_error")).toBe(true);
    expect(isRetryableCode("timeout")).toBe(true);
    expect(isRetryableCode("malformed_output")).toBe(true);
  });

  it("pi-ai's stream-end phrase maps to empty_model_result", () => {
    const failure = classifyModelFailure({
      errorMessage: "Stream ended without finish_reason",
      thrown: null,
      aborted: false,
      status: null,
    });
    expect(failure.code).toBe("empty_model_result");
    expect(failure.retryable).toBe(false);
  });

  it("an abort maps to timeout", () => {
    const failure = classifyModelFailure({ errorMessage: null, thrown: null, aborted: true, status: null });
    expect(failure.code).toBe("timeout");
  });

  it("a network failure maps to network", () => {
    const failure = classifyModelFailure({
      errorMessage: null,
      thrown: new Error("fetch failed: ECONNREFUSED"),
      aborted: false,
      status: null,
    });
    expect(failure.code).toBe("network");
  });

  it("a status embedded in the message is used, then discarded", () => {
    const failure = classifyModelFailure({
      errorMessage: '429: {"error":"x"}',
      thrown: null,
      aborted: false,
      status: null,
    });
    expect(failure.code).toBe("rate_limited");
    expect(failure.message).not.toContain("x");
  });

  it("never copies provider text into the stored message", () => {
    const failure = classifyModelFailure({
      errorMessage: '500: {"error":"secret sk-abc12345"}',
      thrown: null,
      aborted: false,
      status: null,
    });
    expect(failure.message).not.toContain("sk-abc12345");
  });
});

describe("Retry-After parsing", () => {
  it("accepts delta seconds", () => {
    expect(parseRetryAfter("2")).toBe(2_000);
  });

  it("rejects a non-numeric value rather than guessing", () => {
    expect(parseRetryAfter("soon")).toBeNull();
    expect(parseRetryAfter(null)).toBeNull();
    expect(parseRetryAfter("")).toBeNull();
  });

  it("accepts an HTTP date in the future", () => {
    const future = new Date(Date.now() + 5_000).toUTCString();
    const parsed = parseRetryAfter(future);
    expect(parsed).not.toBeNull();
    expect(parsed!).toBeGreaterThan(0);
  });
});

describe("page range validation matrix (contract §16f)", () => {
  const cases: { spec: string | null; pages: number; expect: string }[] = [
    { spec: null, pages: 29, expect: "all" },
    { spec: "5-12", pages: 29, expect: "ok" },
    { spec: "5-12, 14", pages: 29, expect: "ok" },
    { spec: "3, 7, 9-11", pages: 29, expect: "ok" },
    { spec: "29", pages: 29, expect: "ok" },
    { spec: "30", pages: 29, expect: "out_of_range" },
    { spec: "0", pages: 29, expect: "out_of_range" },
    { spec: "5-12,", pages: 29, expect: "malformed" },
    { spec: "", pages: 29, expect: "empty" },
    { spec: "   ", pages: 29, expect: "empty" },
    { spec: "12-5", pages: 29, expect: "malformed" },
  ];

  for (const item of cases) {
    it(`"${String(item.spec)}" over ${item.pages} pages → ${item.expect}`, () => {
      const result = parsePageRange(item.spec, item.pages);
      if (item.expect === "all") {
        expect(result.ok).toBe(true);
        if (result.ok) expect(result.pages).toHaveLength(item.pages);
      } else if (item.expect === "ok") {
        expect(result.ok).toBe(true);
      } else {
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe(item.expect);
      }
    });
  }

  it("normalises order and duplicates so no page is analysed twice", () => {
    const result = parsePageRange("7, 5-6, 5", 10);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.pages).toEqual([5, 6, 7]);
  });
});
