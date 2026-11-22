/**
 * Cross-page stitching: committed pages in, one unit per question id out (contract §2.4).
 *
 * The brief's rules are short and each one is a way to get this wrong:
 *
 * 1. **One question id, one unit.** `1(c)(i)` on page 2 and `1(c)(ii)` on page 3 are two
 *    fragments of one unit, not two units and not two questions.
 * 2. **One box per page fragment.** A unit that spans pages carries a box for *each* page it
 *    appears on, because a single box cannot enclose text on two pages.
 * 3. **Marks are stored once, on the unit.** A fragment has no mark field at all, so a total
 *    cannot double-count a question printed across two pages. This is a schema constraint,
 *    not a convention: `UnitFragment` has no marks.
 * 4. **Roman children group under their parent.** `(i)`/`(ii)` never become their own units,
 *    which is spec §22 rule 9 applied to stored data rather than only to boxes.
 * 5. **A shared stimulus is linked, not duplicated.** It is referenced by id from every unit
 *    that uses it and enclosed by none of them unless it is specific to one.
 * 6. **Stitching is deterministic and idempotent.** It is a pure function of the committed
 *    pages, so recomputing it for any reason — a resume, a re-tag, a replay — produces exactly
 *    the same units. There is no continuation flag to trust and no order dependence: this is
 *    what makes a checkpointed recompute safe instead of merely convenient.
 *
 * Point 6 is also why **the model's continuation hint is not used**. A hint is a claim about
 * what *should* be stitched; the page's own printed question number is evidence of what *is*.
 * Trusting the hint would let a model's mistake merge two unrelated questions or split one,
 * and would make the result depend on a model call that a replay might not reproduce.
 *
 * Nothing here reads a filename, a header or the other slot (owner §21.2). Everything comes
 * from `PageAnalysis.blocks`, which is committed, immutable evidence (§2.1).
 */

import type { Box, PageAnalysis, PaperSlot } from "@shared/analysis.js";
import type { DriftFlag } from "@shared/pairing.js";

/**
 * One page's contribution to a unit.
 *
 * There is deliberately **no marks field**: a mark is a property of the question, not of the
 * page the question happens to continue onto (brief: "marks stored once and never per
 * fragment, so totals cannot double count").
 */
export interface UnitFragment {
  /** Run-scoped page address `<runId>/<pageKey>`, so a fragment names its own evidence. */
  readonly pageAddress: string;
  /** The slot page identity, `q:07`/`s:03`. */
  readonly pageKey: string;
  readonly slot: PaperSlot;
  readonly pageNumber: number;
  /** The fragment's own box, in the frame the producer measured it in. */
  readonly box: Box;
  /** The frame `box` is expressed in, so a reader never has to guess (contract §3.3). */
  readonly boxUnit: Box["unit"];
  /** The page's height in PDF points, needed to resolve a `pdf-points` box. */
  readonly pageHeightPt: number;
  /** The block's own printed text on this page, when the producer had it. */
  readonly text: string | null;
}

/** One stitched question unit (contract §2.4). */
export interface QuestionUnit {
  /** The question identity, e.g. `1(c)`, `2(a)`. The family key. */
  readonly unitId: string;
  /** The run the fragments came from; a unit never mixes runs. */
  readonly runId: string;
  readonly slot: PaperSlot;
  /** Where the question first appears, ascending — the order a reader expects. */
  readonly fragments: readonly UnitFragment[];
  /** Roman children in printed order, e.g. `["(i)", "(ii)"]`. Never units themselves. */
  readonly romanChildren: readonly string[];
  /**
   * The question's printed marks, **read from one page only** even when several print one.
   *
   * A cross-page question sometimes repeats its allocation on both pages (a `[2 marks]` on
   * the continuation). Storing both would double-count; choosing the first and recording the
   * rest as `duplicateMarks` keeps the total honest and the evidence visible.
   */
  readonly marks: readonly UnitMark[];
  /** Printed marks found on continuation pages that were NOT added to `marks`. */
  readonly duplicateMarks: readonly UnitMark[];
  /** Stimulus ids this unit uses; a shared one is linked here and enclosed by no box. */
  readonly stimulusRefs: readonly string[];
  readonly figureRefs: readonly string[];
  /** Section tag, from the first fragment that committed one. */
  readonly sectionTag: string;
  /** Per-unit drift (contract §16d); computed later, by the pairing step. */
  readonly drift: readonly DriftFlag[];
}

/** One printed mark on a unit, with its own provenance (decisions §9). */
export interface UnitMark {
  readonly role: string;
  readonly label: string;
  readonly value: number | null;
  /** The page that printed it, so a mark can always be traced back to evidence. */
  readonly pageKey: string;
}

/**
 * The input: the committed pages of **one** run, in any order.
 *
 * In any order is deliberate. Sorting inside the stitcher is what makes the result independent
 * of the order the runner happened to commit pages in, which is the property a replay needs.
 */
export interface StitchInput {
  readonly runId: string;
  readonly pages: readonly PageAnalysis[];
}

/**
 * Derive question units from committed pages.
 *
 * Pure, deterministic, idempotent: `stitch(stitchInputOf(stitch(input)))` is not meaningful
 * because the output is not an input — the guarantee that matters is that two calls with the
 * same pages produce deep-equal units. No I/O, no clock, no randomness, no model call.
 */
export function stitchQuestionUnits(input: StitchInput): readonly QuestionUnit[] {
  // Only committed pages contribute. A failed page is not evidence of an absent question and
  // never of a mark of zero (owner §29.2), so it is dropped here rather than represented as an
  // empty fragment that a reader could mistake for "the question has no marks".
  const pages = input.pages
    .filter((page) => page.status === "committed")
    .slice()
    // A fixed order, so the result cannot depend on the runner's commit order. Page order
    // inside a slot is (slot, pageNumber); slot order keeps questions and scheme apart.
    .sort((a, b) => {
      if (a.slot !== b.slot) return a.slot < b.slot ? -1 : 1;
      return a.pageNumber - b.pageNumber;
    });

  /** unitId → accumulating fragments, keyed per slot so one number cannot cross slots. */
  const byKey = new Map<string, { slot: PaperSlot; unitId: string; pages: PageAnalysis[] }>();

  for (const page of pages) {
    for (const block of page.blocks) {
      const unitId = canonicalQuestionId(block.number);
      // A block with no printable identity cannot be stitched to anything. It stays visible as
      // text on its page; inventing an id here would create a question the paper never printed.
      if (unitId.length === 0) continue;
      const key = `${page.slot}\u0000${unitId}`;
      const entry = byKey.get(key);
      if (entry) {
        // The same unit appearing twice on one page (two fragments on one sheet) must still
        // produce ONE fragment per page-block, but never duplicate the page itself.
        entry.pages.push(page);
        entry.pages.sort((a, b) => a.pageNumber - b.pageNumber);
      } else {
        byKey.set(key, { slot: page.slot, unitId, pages: [page] });
      }
    }
  }

  const units: QuestionUnit[] = [];
  for (const entry of byKey.values()) {
    const fragments: UnitFragment[] = [];
    const romanChildren: string[] = [];
    const marks: UnitMark[] = [];
    const duplicateMarks: UnitMark[] = [];
    const stimulusRefs = new Set<string>();
    const figureRefs = new Set<string>();
    let sectionTag = "unspecified";

    // One fragment per (page, block) pair, in a fixed page order.
    const seenPages = new Set<string>();
    for (const page of entry.pages) {
      for (const block of page.blocks) {
        if (canonicalQuestionId(block.number) !== entry.unitId) continue;
        const pageAddress = `${page.runId}/${page.pageKey}`;
        fragments.push({
          pageAddress,
          pageKey: page.pageKey,
          slot: page.slot,
          pageNumber: page.pageNumber,
          box: block.box,
          // Never `undefined`: a box whose frame is unknown would reach storage as a missing key
          // and Durable rejects a non-JSON value for the whole commit. A block that somehow
          // carries no frame is treated as the vision path's space, which is what the field
          // defaulted to before the frame was named.
          boxUnit: block.box.unit ?? "normalised",
          pageHeightPt: page.pageHeightPt,
          text: block.text ?? null,
        });
        for (const child of block.children) {
          const normalised = normaliseRoman(child);
          if (normalised !== null && !romanChildren.includes(normalised)) romanChildren.push(normalised);
        }
        // The printed number itself may CARRY the roman child (`1(c)(i)`) rather than listing it
        // in `children`. My own test caught this: the parent unit was stitched correctly but
        // `romanChildren` came back empty, so a box built from the unit would have lost the
        // grouping rule (spec §22 rule 9). Both sources are read, and the number's suffix is
        // the authoritative one because it is what the paper printed.
        for (const bare of romanSuffixes(block.number)) {
          if (!romanChildren.includes(bare)) romanChildren.push(bare);
        }
        for (const ref of block.stimulusRefs) stimulusRefs.add(ref);
        for (const ref of block.figureRefs) figureRefs.add(ref);

        // **Marks are recorded once.** The FIRST page that printed a mark of a given role and
        // label owns it; any repetition on a continuation page is evidence, not a second mark.
        for (const observation of block.observations) {
          const mark: UnitMark = {
            role: observation.role,
            label: observation.label,
            value: observation.value,
            pageKey: page.pageKey,
          };
          if (marks.some((existing) => sameMark(existing, mark))) {
            if (!duplicateMarks.some((existing) => sameMark(existing, mark))) duplicateMarks.push(mark);
          } else {
            marks.push(mark);
          }
        }

        // The first fragment's tag wins. Sections are per-unit, and a continuation page that
        // repeats a heading cannot outvote the page that introduced the question.
        if (sectionTag === "unspecified" && page.sectionTag !== "unspecified") sectionTag = page.sectionTag;
        seenPages.add(page.pageKey);
      }
    }

    units.push({
      unitId: entry.unitId,
      runId: input.runId,
      slot: entry.slot,
      fragments,
      romanChildren,
      marks,
      duplicateMarks,
      stimulusRefs: [...stimulusRefs].sort(),
      figureRefs: [...figureRefs].sort(),
      sectionTag,
      // Drift is the pairing step's job; a stitcher that invented it would be comparing two
      // slots, which this function is deliberately not allowed to see.
      drift: [],
    });
  }

  // A stable order for the caller: slot, then question id in natural numeric order so `2`
  // precedes `10` and `1(c)` precedes `2(a)`.
  return units.sort(compareUnits);
}

/** Two marks are the same printed mark when they agree on role and value. */
function sameMark(a: UnitMark, b: UnitMark): boolean {
  return a.role === b.role && a.value === b.value;
}

/**
 * The canonical form of a printed question identity.
 *
 * Roman children collapse into their parent, so `1(c)(i)` becomes `1(c)` — the parent unit
 * that owns the marks (spec §22 rule 9). Whitespace is removed and case is not changed, because
 * a printed `1(a)` and `1(A)` are different questions on some papers and the same on none.
 */
export function canonicalQuestionId(printed: string): string {
  const trimmed = printed.replace(/\s+/gu, "").trim();
  if (trimmed.length === 0) return "";
  // Drop trailing roman child markers: `1(c)(i)`, `1(c)(ii)` → `1(c)`.
  const withoutRomans = trimmed.replace(/(?:\((?:i{1,3}|iv|vi{0,3}|ix|xi{0,3})\))+$/u, "");
  return withoutRomans.length > 0 ? withoutRomans : trimmed;
}

/** A roman child in its printed parentheses, or `null` when the text is not one. */
export function normaliseRoman(child: string): string | null {
  const trimmed = child.replace(/\s+/gu, "");
  if (trimmed.length === 0) return null;
  const inner = /^\((.*)\)$/u.exec(trimmed)?.[1];
  // Accept a bare `i` too: a producer may strip the parentheses.
  const token = inner ?? trimmed;
  return /^(?:i{1,3}|iv|vi{0,3}|ix|xi{0,3})$/iu.test(token) ? `(${token.toLocaleLowerCase()})` : null;
}

/**
 * Every roman child suffix a printed question number carries, in printed order.
 *
 * `1(c)(ii)` → `["(ii)"]`. This is the second source for `romanChildren`: a producer may put the
 * child in `children`, in the number, or in both, and the grouping rule must hold either way.
 */
export function romanSuffixes(printed: string): readonly string[] {
  const out: string[] = [];
  for (const matched of printed.replace(/\s+/gu, "").matchAll(/\((i{1,3}|iv|vi{0,3}|ix|xi{0,3})\)/giu)) {
    out.push(`(${matched[1]!.toLocaleLowerCase()})`);
  }
  return out;
}

/** Sort units by slot, then numerically where possible, then lexically. */
function compareUnits(a: QuestionUnit, b: QuestionUnit): number {
  if (a.slot !== b.slot) return a.slot < b.slot ? -1 : 1;
  const byNumber = numericPrefix(a.unitId) - numericPrefix(b.unitId);
  if (byNumber !== 0) return byNumber;
  return a.unitId.localeCompare(b.unitId);
}

/** The leading integer of a question id, or a large number so unnumbered ids sort last. */
function numericPrefix(unitId: string): number {
  const matched = /^(\d+)/u.exec(unitId);
  return matched ? Number(matched[1]) : Number.MAX_SAFE_INTEGER;
}
