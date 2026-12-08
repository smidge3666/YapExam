/** Schema prose is supplied as delimited reference data, never as a role prompt. */
export function examSchemaContext(body: string): string {
  return "<exam_schema_context>\n" + body.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") + "\n</exam_schema_context>";
}

/** Comparison is by resolved file identity, never by a derived policy digest. */
export function sameSchema(a: { schemaId: string; digest: string } | null | undefined, b: { schemaId: string; digest: string } | null | undefined): boolean {
  return a === null && b === null || !!a && !!b && a.schemaId === b.schemaId && a.digest === b.digest;
}

export function printedSectionTag(heading: string | null): string {
  const tag = heading?.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase() || "unspecified";
  // A bilingual heading can be transcribed as two lines or as two labels
  // separated by a slash. Only fold that separator for a complete pair of
  // distinct alphabetic labels sharing an explicit section identifier. Keep
  // the entire ordered heading, including conflicting or ambiguous wording.
  // This is a comparison key, not a rewrite of the printed source evidence.
  const pair = /^([\p{L}\p{M}]+(?: [\p{L}\p{M}]+)*) ([a-z]|\d+|[ivxlcdm]+) *\/ *([\p{L}\p{M}]+(?: [\p{L}\p{M}]+)*) ([a-z]|\d+|[ivxlcdm]+)$/u.exec(tag);
  return pair && pair[1] !== pair[3] && pair[2] === pair[4]
    ? `${pair[1]} ${pair[2]} ${pair[3]} ${pair[4]}` : tag;
}

/** Pairwise comparison only: an explicit printed mark annotation may be absent
 * on the other slot's otherwise identical label. Do not erase it from the
 * key (which would make different printed totals equal transitively). */
function sectionMarkAnnotation(tag: string) {
  const match = /^([\p{L}\p{M}]+ (?:[a-z]|\d+|[ivxlcdm]+)) \(([1-9]\d*) (?:markah|marks?)\)$/u.exec(tag);
  return match && Number.isSafeInteger(Number(match[2])) ? { label: match[1]!, marks: Number(match[2]) } : null;
}

export function compatiblePrintedSectionTags(a: string, b: string): boolean {
  if (a === b) return true;
  const left = sectionMarkAnnotation(a), right = sectionMarkAnnotation(b);
  if (left && right) return false;
  return left?.label === b || right?.label === a;
}

/** A bare heading cannot mediate two different explicit totals. */
export function conflictingPrintedSectionTotals(tags: readonly string[]): boolean {
  const marks = new Map<string, number>();
  for (const tag of tags) {
    const annotation = sectionMarkAnnotation(tag);
    if (!annotation) continue;
    const prior = marks.get(annotation.label);
    if (prior !== undefined && prior !== annotation.marks) return true;
    marks.set(annotation.label, annotation.marks);
  }
  return false;
}
