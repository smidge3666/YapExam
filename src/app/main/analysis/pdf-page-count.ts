/**
 * Count a PDF's pages in main, without a new dependency (review round 2, finding 2).
 *
 * The renderer tells main how many pages a PDF has when it asks for a run. That number is a
 * *claim*, and the review's point is that validating a range against a claimed count only
 * proves the claim is self-consistent. This module reads the file and returns a count main can
 * trust, so an out-of-range selection cannot be made to look valid.
 *
 * Strategy is deliberately conservative and ordered:
 *
 * 1. **`/Count` from the page tree** — the authoritative value a conforming PDF carries. The
 *    **largest** `/Count` seen is used, because leaf page-tree nodes also carry `/Count` and a
 *    leaf's count is tiny (`/Count 1`), while the root records the total.
 * 2. **`/Type /Page` object count** — a fallback for a linearised or unusual file.
 *
 * If neither yields a number the count is `null`, and the caller treats the claim as
 * unverified rather than silently trusting it. No new dependency is added: adding a PDF parser
 * to main to count pages would be a much larger change than this finding warrants, and the
 * app's real parser (PDF.js) cannot run in main under the current sandbox rules.
 */

import { readFile } from "node:fs/promises";
import { log } from "../logger.js";

/** Pages found in a PDF, or `null` when the file could not be counted. */
export async function countPdfPages(path: string): Promise<number | null> {
  let bytes: Buffer;
  try {
    bytes = await readFile(path);
  } catch (error) {
    log.warn("analysis.pdf.count_failed", "Could not read a PDF to count its pages", {
      reason: error instanceof Error ? error.name : "unknown",
    });
    return null;
  }

  // Latin-1 keeps every byte one char, so offsets and `/` markers survive intact.
  const text = bytes.toString("latin1");

  // 1. The largest `/Count` in the file. The page tree root carries the total; leaves carry 1.
  let largestCount = 0;
  for (const match of text.matchAll(/\/Count\s+(\d+)/g)) {
    const value = Number(match[1]);
    if (Number.isInteger(value) && value > largestCount) largestCount = value;
  }

  // 2. `/Type /Page` objects (not `/Pages`). Used only when no `/Count` was found.
  const pageObjects = (text.match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;

  const count = largestCount > 0 ? largestCount : pageObjects > 0 ? pageObjects : null;
  if (count === null) {
    log.warn("analysis.pdf.count_unavailable", "A PDF's page count could not be determined", {});
  }
  return count;
}

/**
 * Check a caller's page-count claim against the file.
 *
 * Returns the trusted count, or `null` when the file cannot be counted. A claim that disagrees
 * with the file is **rejected**: the run would otherwise analyse pages that do not exist, or
 * skip pages that do.
 */
export async function trustedPageCount(
  path: string,
  claimed: number,
): Promise<{ ok: true; pages: number } | { ok: false; reason: string }> {
  const actual = await countPdfPages(path);
  if (actual === null) {
    // Not verifiable: refuse rather than trust a claim we cannot check.
    return { ok: false, reason: "the PDF's page count could not be verified" };
  }
  if (actual !== claimed) {
    return {
      ok: false,
      reason: `the PDF has ${actual} pages, not the ${claimed} reported`,
    };
  }
  return { ok: true, pages: actual };
}
