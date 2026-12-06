/**
 * Per-slot page selection (contract §16f, owner decision §15b.3).
 *
 * Rules that must hold exactly, because a wrong parse silently changes what the
 * owner pays for:
 *
 * - `null` means **all pages**. It is not the same as "the empty selection".
 * - An **empty** selection is rejected, never treated as "all pages".
 * - An **out-of-range** page is rejected, never clamped. A clamp would quietly
 *   analyse a different page than the one asked for.
 * - Order and duplicates are normalised: the result is ascending and unique, so
 *   "7, 5-6" and "5-7" produce the same list and a page cannot be analysed twice.
 *
 * Pure and shared by the host and renderer: no I/O, config or logging. The caller turns a rejection into a toast and
 * a log line.
 */

export type PageRangeParseResult =
  | { readonly ok: true; readonly pages: readonly number[] }
  | {
      readonly ok: false;
      readonly code: "empty" | "out_of_range" | "malformed";
      readonly message: string;
    };

const TOKEN = /^(\d+)(?:\s*-\s*(\d+))?$/;

/**
 * Parse a range spec against a known page count.
 *
 * Accepted shapes: `"5-12"`, `"5-12, 14"`, `"3, 7, 9-11"`, surrounding/inner
 * whitespace tolerated. `null` selects every page (1..pageCount).
 */
export function parsePageRange(spec: string | null, pageCount: number): PageRangeParseResult {
  if (!Number.isInteger(pageCount) || pageCount < 0) {
    return { ok: false, code: "malformed", message: "page count must be a non-negative integer" };
  }
  if (pageCount === 0) {
    return { ok: false, code: "empty", message: "the PDF has no pages to analyse" };
  }

  if (spec === null) {
    return { ok: true, pages: Array.from({ length: pageCount }, (_v, i) => i + 1) };
  }

  const trimmed = spec.trim();
  if (trimmed.length === 0) {
    return { ok: false, code: "empty", message: "the page selection is empty" };
  }

  const selected = new Set<number>();

  for (const rawToken of trimmed.split(",")) {
    const token = rawToken.trim();
    if (token.length === 0) {
      // A trailing comma is a typo, not "everything": an empty token would
      // otherwise be indistinguishable from the empty selection.
      return { ok: false, code: "malformed", message: "empty entry in the page selection" };
    }
    const match = TOKEN.exec(token);
    if (!match) {
      return {
        ok: false,
        code: "malformed",
        message: `"${token}" is not a page number or range`,
      };
    }
    const from = Number(match[1]);
    const to = match[2] === undefined ? from : Number(match[2]);
    if (from < 1 || to < 1) {
      return { ok: false, code: "out_of_range", message: `page numbers start at 1, got "${token}"` };
    }
    if (from > to) {
      return {
        ok: false,
        code: "malformed",
        message: `range "${token}" ends before it starts`,
      };
    }
    if (from > pageCount || to > pageCount) {
      return {
        ok: false,
        code: "out_of_range",
        message: `"${token}" is outside this PDF's ${pageCount} pages`,
      };
    }
    for (let page = from; page <= to; page += 1) selected.add(page);
  }

  if (selected.size === 0) {
    return { ok: false, code: "empty", message: "the page selection is empty" };
  }

  return { ok: true, pages: [...selected].sort((a, b) => a - b) };
}

/** Is `pageNumber` inside the selection? `null` = every page. */
export function isPageSelected(spec: string | null, pageNumber: number, pageCount: number): boolean {
  const parsed = parsePageRange(spec, pageCount);
  if (!parsed.ok) return false;
  return parsed.pages.includes(pageNumber);
}
