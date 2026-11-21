/**
 * Trustworthy page counts (review round 2, finding 2).
 *
 * The renderer declares how many pages a PDF has. Validating a range against that claim only
 * proves the claim is self-consistent, so main reads the file. These tests use the repo's real
 * generated fixtures and synthetic documents.
 */

import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { countPdfPages, trustedPageCount } from "./pdf-page-count.js";

describe("countPdfPages", () => {
  it("counts the 40-page text fixture", async () => {
    expect(await countPdfPages("fixtures/40-text.pdf")).toBe(40);
  });

  it("agrees with the synthetic 40-page scan fixture", async () => {
    // Two independent files, both 40 pages: the count is not an artefact of one shape.
    expect(await countPdfPages("fixtures/40-scan.pdf")).toBe(40);
  });

  it("returns null for a file that is not a PDF, rather than guessing", async () => {
    const dir = await mkdtemp(join(tmpdir(), "spm-pdfcount-"));
    const path = join(dir, "not-a.pdf");
    await writeFile(path, "this is not a pdf at all");
    expect(await countPdfPages(path)).toBeNull();
  });

  it("returns null for a missing file", async () => {
    expect(await countPdfPages("/nonexistent/nope.pdf")).toBeNull();
  });

  it("uses the page-tree total, not a leaf's /Count 1", async () => {
    // A minimal synthetic PDF: a leaf with /Count 1 and a root with /Count 3.
    const dir = await mkdtemp(join(tmpdir(), "spm-pdfcount-tree-"));
    const path = join(dir, "tree.pdf");
    await writeFile(
      path,
      [
        "%PDF-1.4",
        "1 0 obj << /Type /Pages /Count 1 >> endobj",
        "2 0 obj << /Type /Pages /Kids [1 0 R] /Count 3 >> endobj",
        "trailer << /Root 2 0 R >>",
        "%%EOF",
      ].join("\n"),
    );
    expect(await countPdfPages(path)).toBe(3);
  });
});

describe("trustedPageCount", () => {
  it("accepts a claim that matches the file", async () => {
    expect(await trustedPageCount("fixtures/40-text.pdf", 40)).toEqual({ ok: true, pages: 40 });
  });

  it("rejects a claim larger than the file", async () => {
    const result = await trustedPageCount("fixtures/40-text.pdf", 41);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("40");
  });

  it("rejects a claim smaller than the file", async () => {
    const result = await trustedPageCount("fixtures/40-text.pdf", 12);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("40 pages, not the 12");
  });

  it("refuses when the file cannot be counted, rather than trusting the claim", async () => {
    const dir = await mkdtemp(join(tmpdir(), "spm-pdfcount-bad-"));
    const path = join(dir, "bad.pdf");
    await writeFile(path, "junk");
    expect((await trustedPageCount(path, 5)).ok).toBe(false);
  });
});
