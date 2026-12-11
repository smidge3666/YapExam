import type { AppStrings } from "../i18n.js";
import type { Box, GradeRow, ReviewRegion, StructureSummary } from "@shared/analysis.js";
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

export interface DisclosureAnchor {
  readonly fragmentId: string;
  readonly kind: "grade" | "saved";
  readonly revision: number;
  readonly identity: string;
  readonly button: HTMLButtonElement;
}

/** Transfer the open region to a replacement control only if its evidence is still current. */
export function reanchorDisclosure(open: DisclosureAnchor & { host: HTMLDivElement }, next: DisclosureAnchor): boolean {
  if (next.button.hidden || open.fragmentId !== next.fragmentId || open.kind !== next.kind ||
      open.revision !== next.revision || open.identity !== next.identity) return false;
  open.button.setAttribute("aria-expanded", "false");
  open.button.removeAttribute("aria-controls");
  next.button.setAttribute("aria-expanded", "true");
  next.button.setAttribute("aria-controls", open.host.id);
  open.host.setAttribute("aria-label", next.button.getAttribute("aria-label") ?? "");
  return true;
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
  /** Run-scoped fragment identity independent of neighboring boxes and sort order. */
  readonly id: string;
  /** The stitched unit this box belongs to, e.g. `1(c)`. */
  readonly unitId: string;
  readonly box: Box;
  readonly questionMarks: number | null;
  readonly schemeMaxMarks: number | null;
  readonly sectionTag: string;
  readonly mark: OverlayMark | null;
  readonly marks?: GradableUnit["marks"];
  readonly drift: readonly DriftFlag[];
  /** Existing shared source part, drawn once and admitted only for linked answering units. */
  readonly stimulusUnitIds?: readonly string[];
  /** Review evidence has no answer address. It can only open manual repair. */
  readonly reviewRegion?: ReviewRegion;
  /** Explicit source identity for v4 ink admission. */
  readonly sourceId?: string;
  readonly isAnswerSpace?: boolean;
  readonly requiresVisualGrading?: boolean;
}

export function admitsInk(box: OverlayBox, unitId: string): boolean {
  return !!unitId && !box.reviewRegion && (box.stimulusUnitIds ? box.stimulusUnitIds.includes(unitId) : box.unitId === unitId);
}

export function admitsStoredInk(box: OverlayBox, fragment: {unitId: string; box: Box; sourceId?: string}): boolean {
  return admitsInk(box, fragment.unitId) && box.sourceId === fragment.sourceId &&
    box.box.every((value, i) => value === fragment.box[i]);
}

export function structureAllowsUnits(structure?: StructureSummary): boolean {
  return !structure || structure.state === "ready" || structure.state === "review";
}

/** A pipeline fault quarantines raw observations, not individually repairable questions.
 * The task may report a generic `validation` code while its raw regions carry
 * a more precise global failure reason. Those regions must remain inert too. */
const pipelineFaults = new Set([
  "route", "prompt", "unknown_capacity", "oversize", "timeout", "response", "interrupted", "snapshot", "task_failed", "unverified",
  "invalid_structure", "stale_digest", "invalid_snapshot", "invalid_hierarchy", "invalid_partition", "unscoped_review", "isolation_unproved",
]);
export function reviewRegionRepairable(structure: StructureSummary | undefined, region: ReviewRegion, units: readonly GradableUnit[]): boolean {
  if (!structure || !structureAllowsUnits(structure)) return false;
  if (pipelineFaults.has(region.reason)) return false;
  if (!pipelineFaults.has(structure.code ?? "")) return true;
  return units.some(unit => !unit.structureReview);
}

function validBox(box: Box): boolean {
  const [x, y, w, h] = box;
  return box.every(Number.isFinite) && x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 1 && y + h <= 1;
}

function overlaps(a: Box, b: Box): boolean {
  return Math.min(a[0] + a[2], b[0] + b[2]) > Math.max(a[0], b[0]) &&
    Math.min(a[1] + a[3], b[1] + b[3]) > Math.max(a[1], b[1]);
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
  options: { readonly runId: string | null; readonly hidden: OverlayHiddenReason | null; readonly structure?: StructureSummary },
  grades?: { readonly rows: readonly GradeRow[]; readonly labels: MarkLabels },
): ReadonlyMap<number, readonly OverlayBox[]> {
  const index = new Map<number, OverlayBox[]>();
  if (options.hidden !== null || options.runId === null) return index;

  // grading:state is already scoped to this visit, saved revision and input digest.
  // Replace the whole snapshot on refresh; never merge historical rows by unit ID.
  const marks = new Map(grades?.rows.map(row => [row.unitId, savedMark(row, grades.labels)]));
  const stimuli = new Map<string, { pageNumber: number; box: Box; linked: Set<string>; conflict: boolean; sourceId?: string }>();
  for (const unit of structureAllowsUnits(options.structure) ? units : []) {
    // The unit's own runId is stored evidence and must match the run being displayed. A unit
    // derived from a superseded run would otherwise draw a previous document's geometry.
    if (unit.runId !== options.runId || unit.structureReview) continue;
    const v4 = !!options.structure || unit.rubric?.contractVersion === 4 || !!unit.structureRevision;
    if (v4 && !unit.manualQuestion && (!unit.fragments.length || unit.fragments.some(fragment => !fragment.fragmentId || !validBox(fragment.box)))) continue;
    for (const [i, region] of (unit.manualQuestion?.stimulusRegions ?? []).entries()) {
      const {pageNumber, box} = region;
      const [x,y,w,h] = box;
      if (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || !box.every(Number.isFinite) || x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1 || y + h > 1) continue;
      const list = index.get(pageNumber) ?? [];
      const id = JSON.stringify([unit.runId,unit.unitId,"manual-stimulus",unit.manualQuestion!.revision,i]);
      list.push({id, ...(v4 ? {sourceId:id} : {}),box,unitId:"",stimulusUnitIds:[unit.unitId],questionMarks:null,schemeMaxMarks:null,sectionTag:"",drift:[],mark:null});
      index.set(pageNumber,list);
    }
    for (const stimulus of !unit.manualQuestion?.stimulusRegions.length ? unit.stimulusSources ?? [] : []) {
      if (!stimulus.box || !/^q:\d+$/.test(stimulus.pageKey)) continue;
      const pageNumber = Number(stimulus.pageKey.slice(2));
      const [x, y, w, h] = stimulus.box;
      if (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || !stimulus.box.every(Number.isFinite) ||
          x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1 || y + h > 1) continue;
      if (v4 && !stimulus.fragmentId) continue;
      const id = v4 ? stimulus.fragmentId! : JSON.stringify([unit.runId, "stimulus", pageNumber, stimulus.partIndex]);
      const previous = stimuli.get(id);
      if (previous) {
        previous.conflict ||= !previous.box.every((value, i) => value === stimulus.box![i]);
        previous.linked.add(unit.unitId);
      } else stimuli.set(id, { pageNumber, box: stimulus.box, linked: new Set([unit.unitId]), conflict: false, ...(v4 ? {sourceId:id} : {}) });
    }
    const spaces = unit.manualQuestion?.answerSpaceRegions !== undefined
      ? unit.manualQuestion.answerSpaceRegions.map(({pageNumber, box}, i) => ({
          pageKey: `q:${pageNumber}`, box, fragmentId: JSON.stringify([unit.runId, unit.unitId, "manual-answer-space", unit.manualQuestion!.revision, i]), requiresVisualGrading: unit.answerSpaces?.find(space => Number(space.pageKey.slice(2)) === pageNumber && space.box.every((value,j) => value === box[j]))?.requiresVisualGrading ?? unit.manualQuestion!.requiresVisualGrading,
        }))
      : unit.answerSpaces ?? [];
    for (const [i, space] of spaces.entries()) {
      if (!/^q:\d+$/.test(space.pageKey) || !validBox(space.box) || (v4 && !space.fragmentId)) continue;
      const pageNumber = Number(space.pageKey.slice(2));
      if (!Number.isSafeInteger(pageNumber) || pageNumber < 1) continue;
      const id = space.fragmentId ?? JSON.stringify([unit.runId, unit.unitId, "answer-space", pageNumber, i, space.box]);
      const list = index.get(pageNumber) ?? [];
      list.push({id, sourceId:id, box:space.box, unitId:unit.unitId, isAnswerSpace:true, requiresVisualGrading:space.requiresVisualGrading,
        questionMarks:null, schemeMaxMarks:null, sectionTag:"", drift:[], mark:null});
      index.set(pageNumber,list);
    }
    const occurrences = new Map<string, number>();
    const fragments = unit.manualQuestion ? unit.manualQuestion.regions.map(({pageNumber,box}) => ({pageKey:`q:${String(pageNumber).padStart(2,"0")}`,box,partIndex:undefined,fragmentId:undefined})) : unit.fragments;
    for (const fragment of fragments) {
      if (!/^q:\d+$/.test(fragment.pageKey)) continue;
      const pageNumber = Number(fragment.pageKey.slice(2));
      if (!Number.isSafeInteger(pageNumber) || pageNumber < 1) continue;
      const list = index.get(pageNumber) ?? [];
      if (v4 && !validBox(fragment.box)) continue;
      const key = JSON.stringify([unit.runId, unit.unitId, pageNumber, fragment.box, fragment.partIndex ?? null, ...(unit.manualQuestion ? [unit.manualQuestion.revision] : [])]);
      const occurrence = occurrences.get(key) ?? 0;
      occurrences.set(key, occurrence + 1);
      const id = v4 && !unit.manualQuestion ? fragment.fragmentId! : `${key}:${occurrence}`;
      list.push({
        id,
        ...(v4 ? {sourceId:id} : {}),
        box: fragment.box,
        unitId: unit.unitId,
        questionMarks: unit.questionMarks,
        schemeMaxMarks: unit.marks?.schemeMaximum ?? null,
        sectionTag: unit.sectionTag,
        drift: unit.driftFlags,
        mark: (unit.marks && unit.marks.status !== "resolved" || unit.rubric?.completeness === "incomplete") && grades ? { kind: "review", label: grades.labels.review } : marks.get(unit.unitId) ?? null,
        ...(unit.marks ? { marks: unit.marks } : {}),
      });
      index.set(pageNumber, list);
    }
  }

  for (const [id, stimulus] of stimuli) {
    if (stimulus.conflict || [...stimuli.entries()].some(([otherId, other]) => otherId !== id &&
        other.pageNumber === stimulus.pageNumber && overlaps(stimulus.box, other.box))) continue;
    const list = index.get(stimulus.pageNumber) ?? [];
    if (list.some(box => overlaps(stimulus.box, box.box))) continue;
    list.push({ id, ...(stimulus.sourceId ? {sourceId:stimulus.sourceId} : {}), box: stimulus.box, unitId: "", stimulusUnitIds: [...stimulus.linked].sort(),
      questionMarks: null, schemeMaxMarks: null, sectionTag: "", drift: [], mark: null });
    index.set(stimulus.pageNumber, list);
  }

  for (const region of options.structure?.reviewRegions ?? []) {
    if (region.slot !== "question" || !/^q:\d+$/.test(region.pageKey) || !region.fragmentId || !validBox(region.box)) continue;
    const pageNumber = Number(region.pageKey.slice(2));
    if (!Number.isSafeInteger(pageNumber) || pageNumber < 1) continue;
    const list = index.get(pageNumber) ?? [];
    list.push({id: `review:${region.fragmentId}`, unitId:"", box:region.box, reviewRegion:region,
      questionMarks:null, schemeMaxMarks:null, sectionTag:"", drift:[], mark:null});
    index.set(pageNumber, list);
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
