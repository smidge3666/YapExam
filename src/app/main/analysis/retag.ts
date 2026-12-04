/**
 * Local re-tagging of a committed page (owner §15b.7, contract §16k).
 *
 * A schema edit must re-derive section tags **locally, with no model call**. That means one
 * pure function over a committed page's own stored text, and nothing else:
 *
 * - it reads `sectionHeading` (including the carried heading on a local blank) and matches it against
 *   the schema's patterns, exactly as the analysis did;
 * - it writes **only** `sectionTag`; transcript, observations, boxes, figures and provenance
 *   are copied untouched, because a committed page is immutable evidence;
 * - it is **idempotent**, so re-running it cannot drift.
 *
 * Because the page document is immutable, the product form of "re-tag" is a re-derivation at
 * read time: the function returns a new value and the caller decides whether to show or store
 * it. Nothing here can re-pay for a page.
 */

import type { PageAnalysis } from "@shared/analysis.js";
import { resolveSectionTag, type ParsedSchema } from "./schema-parser.js";

/** Re-derive one page's section tag against a (possibly edited) schema. */
export function retagPage(page: PageAnalysis, schema: ParsedSchema): PageAnalysis {
  const sectionTag = resolveSectionTag(page.sectionHeading, schema.sections);
  if (sectionTag === page.sectionTag) {
    // The common case after a no-op edit: return the same object, so a caller can skip work
    // by identity and no consumer sees a spurious change.
    return page;
  }
  return { ...page, sectionTag };
}

/** Re-tag every page of a run's committed set. Order is preserved; unchanged pages are reused. */
export function retagPages(
  pages: readonly PageAnalysis[],
  schema: ParsedSchema,
): readonly PageAnalysis[] {
  return pages.map((page) => retagPage(page, schema));
}
