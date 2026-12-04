import type { AppStrings } from "../i18n.js";
import type { Box, GradeRow } from "@shared/analysis.js";
import type { DriftFlag } from "@shared/pairing.js";
import type { GradableUnit } from "@shared/gradable-unit.js";
import { reviewCode, savedMaximum, savedScore } from "../ui/mark-display.js";

/** Bind both activation paths to the same unit selection. */
export function bindOverlayActivation(entry: EventTarget, unitId: string, selectUnit: (id: string) => void): void {
  const select = () => selectUnit(unitId);
  entry.addEventListener("click", select);
  entry.addEventListener("keydown", (event) => {
    const key = (event as KeyboardEvent).key;
    if (key === "Enter" || key === " ") {
      event.preventDefault();
      select();
    }
  });
}

type MarkLabels = AppStrings["overlay.mark"];
export interface OverlayMark {
  readonly kind: keyof MarkLabels;
  readonly label: string;
}

function savedMark(row: GradeRow, labels: MarkLabels): OverlayMark | null {
  if (reviewCode(undefined, row)) return { kind: "review", label: labels.review };
  if (row.state !== "committed" || !row.grade) return null;
  const { finalMarks } = row.grade;
  const maximum = savedMaximum(row.grade);
  const kind = finalMarks === 0 ? "zero" : maximum === null ? "unknownMax"
    : finalMarks === maximum ? "full" : "partial";
  return { kind, label: `${savedScore(row.grade)} · ${labels[kind]}` };
}

/** One drawable box on one page of the question paper. */
export interface OverlayBox {
  /** The stitched unit this box belongs to, e.g. `1(c)`. */
  readonly unitId: string;
  readonly box: Box;
  readonly questionMarks: number | null;
  readonly schemeMaxMarks: number | null;
  readonly sectionTag: string;
  readonly mark: OverlayMark | null;
  readonly marks?: GradableUnit["marks"];
  readonly drift: readonly DriftFlag[];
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
 * Each question fragment contributes its own region, including continuations.
 */
export function boxesByPage(
  units: readonly GradableUnit[],
  options: { readonly runId: string | null; readonly hidden: OverlayHiddenReason | null },
  grades?: { readonly rows: readonly GradeRow[]; readonly labels: MarkLabels },
): ReadonlyMap<number, readonly OverlayBox[]> {
  const index = new Map<number, OverlayBox[]>();
  if (options.hidden !== null || options.runId === null) return index;

  // grading:state is already scoped to this visit, saved revision and input digest.
  // Replace the whole snapshot on refresh; never merge historical rows by unit ID.
  const marks = new Map(grades?.rows.map(row => [row.unitId, savedMark(row, grades.labels)]));
  for (const unit of units) {
    // The unit's own runId is stored evidence and must match the run being displayed. A unit
    // derived from a superseded run would otherwise draw a previous document's geometry.
    if (unit.runId !== options.runId) continue;
    for (const fragment of unit.fragments) {
      if (!/^q:\d+$/.test(fragment.pageKey)) continue;
      const pageNumber = Number(fragment.pageKey.slice(2));
      if (!Number.isSafeInteger(pageNumber) || pageNumber < 1) continue;
      const list = index.get(pageNumber) ?? [];
      list.push({
        box: fragment.box,
        unitId: unit.unitId,
        questionMarks: unit.questionMarks,
        schemeMaxMarks: unit.schemeMaxMarks,
        sectionTag: unit.sectionTag,
        drift: unit.driftFlags,
        mark: unit.marks?.review && grades ? { kind: "review", label: grades.labels.review } : marks.get(unit.unitId) ?? null,
        ...(unit.marks ? { marks: unit.marks } : {}),
      });
      index.set(pageNumber, list);
    }
  }

  // Stable order so a re-render cannot reshuffle a keyboard user's tab sequence.
  for (const list of index.values()) {
    list.sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0] || a.unitId.localeCompare(b.unitId));
  }
  return index;
}

/**
 * The one reason the overlay is hidden, or `null` when it is visible.
 *
 * Order matters: "the scheme viewer has no overlay" is a property of the viewer and is true
 * regardless of the analysis, so it is answered first.
 */
export function overlayHiddenReason(input: {
  readonly slot: "question" | "scheme";
  readonly status: string | null;
  readonly hasRun: boolean;
}): OverlayHiddenReason | null {
  if (input.slot === "scheme") return "scheme_viewer";
  if (!input.hasRun) return "not_analysed";
  // `stale` is the only status that hides the overlay. `running` shows what is already committed
  // (§10.1), and `complete_with_failures` shows the pages that did commit.
  if (input.status === "stale") return "stale";
  return null;
}
