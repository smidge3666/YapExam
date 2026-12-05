import type { PageAnalysis } from "@shared/analysis.js";

// Verify the offered count in the transcribed instruction, not the number to
// answer. Unrecognised wording still permits adjacent carry, never a gap bridge.
function printedCount(instruction: string) {
  const words = ["one two three four five six seven eight nine ten", "satu dua tiga empat lima enam tujuh lapan sembilan sepuluh"];
  const counts = [...instruction.matchAll(/\b(?:contains?|mengandungi)\s+(\d+|[a-z]+)\s+(?:questions?|soalan)\b/giu)].map(([,n]) =>
    /^\d+$/.test(n!) ? Number(n) : Math.max(...words.map(list => list.split(" ").indexOf(n!.toLowerCase()) + 1)));
  return counts.length && counts.every(n => n === counts[0] && n > 0) ? counts[0] : undefined;
}

/** Resolve only the selected, committed question stream. Excluded pages are opaque,
 * not presumed blank. An independently printed extent is the only bridge. */
export function sectionContext(pages: readonly PageAnalysis[], selected: readonly string[]) {
  const byKey = new Map(pages.filter(p => p.slot === "question").map(p => [p.pageKey,p]));
  const result = new Map<string, { tag: string; uncertain: boolean }>();
  let last = 0, tag = "unspecified", heading: string | null = null, uncertain = false;
  let extent: { first: number; last: number } | null = null;
  for (const key of [...selected].sort((a,b) => Number(a.slice(2))-Number(b.slice(2)))) {
    const page = byKey.get(key);
    if (!page) { tag = "unspecified"; heading = null; extent = null; uncertain = true; continue; }
    const roots = page.units.map(p => Number(p.unitId.split("(")[0]));
    const fits = extent !== null && roots.length > 0 && roots.every(n => n >= extent!.first && n <= extent!.last);
    if ((last && page.pageNumber !== last+1 && !fits) || (extent && roots.length && !fits)) {
      tag = "unspecified"; heading = null; extent = null; uncertain = true;
    }
    // Preserve a legacy page's own verified tag, but do not treat it as a new
    // printed heading or use it as an anchor on subsequent pages.
    const ownTag = page.sectionTag !== "unspecified" ? page.sectionTag : null;
    if (page.sectionHeading !== null) {
      const startsSection = heading !== page.sectionHeading;
      if (startsSection) extent = null;
      tag = page.sectionTag; heading = page.sectionHeading; uncertain = false;
      if (startsSection && page.sectionQuestionCount !== undefined && roots.length && !page.units[0]!.isContinuation && page.sectionInstruction &&
          printedCount(page.sectionInstruction) === page.sectionQuestionCount) {
        extent = { first: roots[0]!, last: roots[0]! + page.sectionQuestionCount - 1 };
      }
    }
    result.set(key, { tag: ownTag ?? tag, uncertain: !ownTag && uncertain && tag === "unspecified" });
    last = page.pageNumber;
  }
  return result;
}
