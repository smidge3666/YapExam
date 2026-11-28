/**
 * Which committed evidence the overlay may draw, and when it must draw nothing.
 *
 * Three separate rules live here, and they are separate on purpose — each one has already been a
 * real defect somewhere in this project's history, so each gets its own function and its own test
 * rather than being folded into "load the overlay data".
 *
 * 1. **Run binding.** `analysis:page` deliberately falls back to an OLDER run when the current run
 *    has no record for a page key (contract §16g-quater). That fallback is right for showing a page
 *    the user already paid for and wrong for painting geometry, because the file may have been
 *    replaced since. A reply whose `runId` is not the run on display is **discarded**.
 * 2. **Staleness.** A stale analysis still exists and is still readable — contract §10.2 hides its
 *    overlay without deleting it. So a stale verdict hides the layer and nothing else.
 * 3. **Accepted geometry only.** The stitcher may set a fragment's `box` to `null` when a union
 *    would enclose unrelated material (spec §4A.27). `null` means "no box", never "recover one from
 *    the sources": the sources are exactly what failed the enclosure test.
 *
 * None of these needs the PDF, a model, or a clock, so all three are pure and cheap to test.
 */

import type { PageAnalysis, Box } from "@shared/analysis.js";
import type { QuestionUnitView, UnitFragmentView } from "@shared/question-unit.js";

/** One drawable box on one page of the question paper. */
export interface OverlayBox {
  /** The stitched unit this box belongs to, e.g. `1(c)`. */
  readonly unitId: string;
  readonly pageNumber: number;
  /** The accepted geometry, in the frame its `unit` names. */
  readonly box: Box;
  /** The section tag to display, verbatim from the paper's own heading. */
  readonly sectionTag: string;
  /** `unresolved` when the printed identity could not be established (owner §30.1). */
  readonly identity: "resolved" | "unresolved";
  /**
   * Non-fatal flags the box must show without blocking anything (contract §16d).
   *
   * `section_mismatch` and `mark_mismatch` come from the unit's drift; they are shown, never
   * "fixed", because nothing is reconciled or overwritten (decisions §9).
   */
  readonly drift: readonly string[];
}

/**
 * Why the overlay is currently empty. Each value is a distinct user-visible state, because
 * "nothing appeared" and "the evidence is out of date" are different messages.
 */
export type OverlayHiddenReason =
  /** No run has committed anything for this session. */
  | "not_analysed"
  /** The stored analysis no longer matches the files or the selection (contract §10.2). */
  | "stale"
  /** The scheme viewer draws no overlay at all (contract §12). */
  | "scheme_viewer";

/**
 * Build the page→boxes index.
 *
 * A unit contributes one box per page fragment, and **only** where the stitcher left a box. Two
 * fragments on the same page (an interrupted unit) both appear; nothing is unioned here.
 */
export function boxesByPage(
  units: readonly QuestionUnitView[],
  options: { readonly runId: string | null; readonly hidden: OverlayHiddenReason | null },
): ReadonlyMap<number, readonly OverlayBox[]> {
  const index = new Map<number, OverlayBox[]>();
  if (options.hidden !== null || options.runId === null) return index;

  for (const unit of units) {
    // The unit's own runId is stored evidence and must match the run being displayed. A unit
    // derived from a superseded run would otherwise draw a previous document's geometry.
    if (unit.runId !== options.runId) continue;
    // A scheme unit has no place on the question paper's overlay, whatever else is true.
    if (unit.slot !== "question") continue;
    for (const fragment of unit.fragments) {
      if (fragment.slot !== "question") continue;
      if (!fragment.box) continue; // `null` is a refusal, not a hint (spec §4A.27).
      const list = index.get(fragment.pageNumber) ?? [];
      list.push({
        unitId: unit.unitId,
        pageNumber: fragment.pageNumber,
        box: fragment.box,
        sectionTag: unit.sectionTag,
        identity: unit.identity,
        drift: unit.drift.map((flag) => flag.kind),
      });
      index.set(fragment.pageNumber, list);
    }
  }

  // Stable order so a re-render cannot reshuffle a keyboard user's tab sequence.
  for (const list of index.values()) {
    list.sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x || a.unitId.localeCompare(b.unitId));
  }
  return index;
}

/**
 * Is this `analysis:page` reply the one the viewport is displaying?
 *
 * Two independent identities must agree: the reply must carry a run, and that run must be the one
 * the session screen is showing. A `null` display run means nothing has been analysed, so nothing
 * can match.
 */
export function replyBelongsToRun(
  page: PageAnalysis | null,
  displayedRunId: string | null,
): page is PageAnalysis {
  if (!page) return false;
  if (displayedRunId === null) return false;
  return page.runId === displayedRunId;
}

/**
 * The one reason the overlay is hidden, or `null` when it is visible.
 *
 * Order matters: "the scheme viewer has no overlay" is a property of the viewer and is true
 * regardless of the analysis, so it is answered first.
 */
export function overlayHiddenReason(input: {
  readonly slot: "question" | "scheme";
  readonly status: string;
  readonly hasRun: boolean;
}): OverlayHiddenReason | null {
  if (input.slot === "scheme") return "scheme_viewer";
  if (!input.hasRun) return "not_analysed";
  // `stale` is the only status that hides the overlay. `running` shows what is already committed
  // (§10.1), and `complete_with_failures` shows the pages that did commit.
  if (input.status === "stale") return "stale";
  return null;
}

/**
 * The pages a viewer should ask about, given the units and the pages it actually has mounted.
 *
 * Asking for every page of a 29-page paper when three are mounted would be 26 wasted IPC round
 * trips on every scroll. The caller passes the mounted page numbers; this intersects them with the
 * pages that could have boxes, and never invents a page.
 */
export function pagesToLoad(
  index: ReadonlyMap<number, readonly OverlayBox[]>,
  mounted: readonly number[],
): readonly number[] {
  return mounted.filter((pageNumber) => (index.get(pageNumber)?.length ?? 0) > 0);
}

/** A fragment's own text, for the accessible name of its box. */
export function fragmentText(fragment: UnitFragmentView): string | null {
  const text = fragment.text?.trim();
  return text && text.length > 0 ? text : null;
}
