import { describe, expect, it } from "vitest";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { appPaths } from "../paths.js";
import { loadSchemaResult, parseSchema } from "./schema-parser.js";
import { computeStaleness, newRunId, pageKeyFor, parsePageKey } from "./run-manifest.js";
import { classifyModelFailure, classifyStatus, isRetryableCode } from "./page-errors.js";
import { parseRetryAfter } from "./page-model-caller.js";
import { parsePageRange } from "./page-range.js";
import { trackTempDir } from "../test-support/temp-dirs.js";

// ---------------------------------------------------------------------------
describe("public schema parser boundary", () => {
  it("returns invalid_yaml instead of throwing", () => {
    expect(parseSchema("---\nlanguage: [\n---\nbody")).toMatchObject({ok:false,code:"invalid_yaml"});
  });

  it("returns a filename identity, canonical language, exact body and digest", () => {
    const result = parseSchema("---\nlanguage: EN-us\n---\nBody prose.");
    expect(result).toMatchObject({ok:true,schema:{schemaId:"inline",language:"en-US",body:"Body prose.",digest:expect.stringMatching(/^[a-f0-9]{64}$/)}});
  });

  it("requires a language header and permits an empty body", () => {
    expect(parseSchema("Just prose, no frontmatter.")).toMatchObject({ok:false,code:"invalid_yaml"});
    expect(parseSchema("---\nlanguage: ms\n---")).toMatchObject({ok:true,schema:{language:"ms",body:""}});
  });

  it("rejects unknown and legacy keys", () => {
    expect(parseSchema("---\nlanguage: en\nsections: []\n---\n")).toMatchObject({ok:false,code:"missing_field"});
  });

  it("loadSchemaResult reports a missing file as a result, not a throw", async () => {
    const root = await trackTempDir("spm-schema-result-");
    const paths = appPaths(root);
    expect(await loadSchemaResult(paths, join(root, "resources"), "does-not-exist")).toMatchObject({ok:false,code:"missing_file"});
  });

  it("an invalid user copy does not fall back to the bundled copy", async () => {
    const root = await trackTempDir("spm-schema-shadow-");
    const paths = appPaths(root);
    const resourcesDir = join(root, "resources");
    await mkdir(paths.userSchemasDir, { recursive: true });
    await mkdir(join(resourcesDir, "schemas"), { recursive: true });
    await writeFile(join(resourcesDir, "schemas", "spm-science-en.md"), "---\nlanguage: en\n---\n", "utf8");
    await writeFile(join(paths.userSchemasDir, "spm-science-en.md"), "---\nlanguage: [\n---\n", "utf8");
    expect(await loadSchemaResult(paths, resourcesDir, "spm-science-en")).toMatchObject({ok:false,code:"invalid_yaml"});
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
describe("error taxonomy (contract §16)", () => {
  it("classifies statuses", () => {
    expect(classifyStatus(401).code).toBe("unauthorized");
    expect(classifyStatus(403).code).toBe("unauthorized");
    expect(classifyStatus(402)).toMatchObject({code: "plan_allowance", retryable: false});
    expect(classifyStatus(404)).toMatchObject({code: "plan_unsupported", retryable: false, message: expect.stringContaining("provider endpoint")});
    expect(classifyStatus(400)).toMatchObject({code: "plan_unsupported", retryable: false});
    expect(classifyStatus(422)).toMatchObject({code: "plan_unsupported", retryable: false});
    expect(classifyStatus(408)).toMatchObject({code: "timeout", retryable: true});
    expect(classifyStatus(429).code).toBe("rate_limited");
    expect(classifyStatus(503).code).toBe("server_error");
  });

  it("distinguishes provider 404s from missing local model assignments", () => {
    const base = { errorMessage: null, thrown: null, aborted: false, status: null };
    const expected = { code: "plan_unsupported", retryable: false, message: expect.stringContaining("provider endpoint") };
    expect(classifyModelFailure({ ...base, status: 404 })).toMatchObject(expected);
    expect(classifyModelFailure({ ...base, errorMessage: "404: not found" })).toMatchObject(expected);
    expect(classifyModelFailure({ ...base, thrown: new Error("model not found") })).toMatchObject(expected);
    expect(classifyModelFailure({ ...base, nativeFailure: "model", status: 404 })).toMatchObject(expected);
    expect(classifyModelFailure({ ...base, nativeFailure: "model" })).toMatchObject({ code: "missing_model", retryable: false });
  });

  it("terminal codes are not retryable", () => {
    expect(isRetryableCode("unauthorized")).toBe(false);
    expect(isRetryableCode("empty_model_result")).toBe(true);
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
    expect(failure.retryable).toBe(true);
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

describe("page ranges: pages outside the selection are never requested", () => {
  it("parses and validates a range spec", () => {
    expect(parsePageRange(null, 3)).toEqual({ ok: true, pages: [1, 2, 3] });
    expect(parsePageRange("2-3", 3)).toEqual({ ok: true, pages: [2, 3] });
    expect(parsePageRange(" 3 , 1-2 ", 3)).toEqual({ ok: true, pages: [1, 2, 3] });
    expect(parsePageRange("", 3)).toMatchObject({ ok: false, code: "empty" });
    expect(parsePageRange("4", 3)).toMatchObject({ ok: false, code: "out_of_range" });
    expect(parsePageRange("3-1", 3)).toMatchObject({ ok: false, code: "malformed" });
    expect(parsePageRange("1,,2", 3)).toMatchObject({ ok: false, code: "malformed" });
  });
});
