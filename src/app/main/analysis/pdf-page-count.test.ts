/**
 * Trustworthy page counts (review round 2 finding 2, corrected in round 3 finding 4).
 *
 * The renderer declares how many pages a PDF has. Validating a range against that claim only
 * proves the claim is self-consistent, so main reads the file.
 *
 * Round 3's finding was that the first implementation scanned the bytes for `/Count` or
 * `/Type /Page` text, which does not establish the page tree. The decisive test is the
 * "wrong `/Count`" document below: a byte scan reports 99, the parser reports 7.
 */

import { open, writeFile, type FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { countPdfPages, trustedPageCount } from "./pdf-page-count.js";
import { trackTempDir } from "../test-support/temp-dirs.js";

describe("countPdfPages", () => {
  it("counts the 40-page text fixture", async () => {
    expect(await countPdfPages("fixtures/40-text.pdf")).toBe(40);
  });

  it("agrees with the synthetic 40-page scan fixture", async () => {
    // Two independent files, both 40 pages: the count is not an artefact of one shape.
    expect(await countPdfPages("fixtures/40-scan.pdf")).toBe(40);
  });

  it("reads only sparse ranges for the scan and settles after an I/O failure", async () => {
    const path = "fixtures/40-scan.pdf";
    const probe = await open(path, "r");
    const prototype: FileHandle = Object.getPrototypeOf(probe);
    await probe.close();
    const read = vi.spyOn(prototype, "read");
    try {
      expect(await countPdfPages(path)).toBe(40);
      const reads = read.mock.calls as unknown as [Uint8Array, number, number, number][];
      expect(reads.length).toBeGreaterThan(0);
      expect(reads.reduce((sum, [, , length]) => sum + length, 0)).toBeLessThan(1024 * 1024);
      read.mockRejectedValueOnce(new Error("range unavailable"));
      expect(await countPdfPages(path)).toBeNull();
      expect(await countPdfPages(path)).toBe(40);
    } finally { read.mockRestore(); }
  });

  it("ignores a /Count that disagrees with the real page tree", async () => {
    // The regression this replaces: a document whose root says `/Count 99` but which really has
    // 7 pages. A byte scan takes the largest `/Count` and returns 99, so a caller could claim 99
    // pages and pass validation for a 7-page file.
    const dir = await trackTempDir("spm-pdfcount-");
    const path = join(dir, "wrong-count.pdf");
    await writeFile(path, buildPdf({ pages: 7, declaredCount: 99 }));
    expect(await countPdfPages(path)).toBe(7);
  });

  it("counts a document whose page tree is not the fixture layout", async () => {
    // A three-level tree (root -> two intermediates -> leaves), which is a legal shape the two
    // generated fixtures do not use.
    const dir = await trackTempDir("spm-pdfcount-");
    const path = join(dir, "nested-tree.pdf");
    await writeFile(path, buildPdf({ pages: 5, declaredCount: 5, nested: true }));
    expect(await countPdfPages(path)).toBe(5);
  });

  it("returns null for a file that is not a PDF, rather than guessing", async () => {
    const dir = await trackTempDir("spm-pdfcount-");
    const path = join(dir, "not-a.pdf");
    await writeFile(path, "this is not a pdf at all");
    expect(await countPdfPages(path)).toBeNull();
  });

  it("returns null for a missing file", async () => {
    expect(await countPdfPages("/nonexistent/nope.pdf")).toBeNull();
  });

  it("refuses a document whose page tree is not actually valid", async () => {
    // Round 3: this file has a root claiming `/Count 3` but no page objects at all. The byte
    // scan used to answer 3 here, which was the bug — it trusted a number that described no
    // pages. A parser answers "cannot count", and the caller then refuses the run.
    const dir = await trackTempDir("spm-pdfcount-tree-");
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
    expect(await countPdfPages(path)).toBeNull();
  });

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
    const dir = await trackTempDir("spm-pdfcount-bad-");
    const path = join(dir, "bad.pdf");
    await writeFile(path, "junk");
    expect((await trustedPageCount(path, 5)).ok).toBe(false);
  });
});

/**
 * Build a minimal, valid PDF with a chosen page count.
 *
 * `declaredCount` is what the root page tree *says*, which may deliberately disagree with the
 * real number of leaf pages — that is the case the byte scan got wrong.
 */
function buildPdf(input: {
  readonly pages: number;
  readonly declaredCount: number;
  readonly nested?: boolean;
}): Buffer {
  const objects: string[] = [];
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");

  // Object numbers: 1 catalog, 2 root pages, then either a flat kid list or two intermediates.
  const firstPageObject = input.nested ? 5 : 3;
  const leaves = Array.from({ length: input.pages }, (_v, i) => firstPageObject + i);

  if (input.nested) {
    // Root -> 3 and 4 -> leaves, split as evenly as possible.
    const half = Math.ceil(leaves.length / 2);
    const left = leaves.slice(0, half);
    const right = leaves.slice(half);
    objects.push(
      `<< /Type /Pages /Kids [3 0 R 4 0 R] /Count ${input.declaredCount} >>`,
      `<< /Type /Pages /Parent 2 0 R /Kids [${left.map((n) => `${n} 0 R`).join(" ")}] /Count ${left.length} >>`,
      `<< /Type /Pages /Parent 2 0 R /Kids [${right.map((n) => `${n} 0 R`).join(" ")}] /Count ${right.length} >>`,
    );
  } else {
    objects.push(
      `<< /Type /Pages /Kids [${leaves.map((n) => `${n} 0 R`).join(" ")}] /Count ${input.declaredCount} >>`,
    );
  }

  const parentRef = input.nested ? 3 : 2;
  for (const _leaf of leaves) {
    objects.push(`<< /Type /Page /Parent ${parentRef} 0 R /MediaBox [0 0 200 200] >>`);
  }

  const header = "%PDF-1.7\n";
  let body = "";
  const offsets: number[] = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(header + body, "latin1"));
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(header + body, "latin1");
  let tail = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) tail += `${String(offset).padStart(10, "0")} 00000 n \n`;
  tail += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(header + body + tail, "latin1");
}
