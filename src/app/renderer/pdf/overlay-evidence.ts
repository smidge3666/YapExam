import type { AppStrings } from "../i18n.js";
import type { Box, GradeRow, ReviewRegion, StructureSummary } from "@shared/analysis.js";
import type { DriftFlag } from "@shared/pairing.js";
import type { GradableUnit } from "@shared/gradable-unit.js";
import { isValidUnitBox, isVersion4Unit, sameUnitBox, unitAnswerSpaceRegions, unitAutoStimulusRegions, unitManualStimulusRegions, unitQuestionRegions } from "@shared/ink-regions.js";
import { correctnessOnly } from "@shared/gradable-unit.js";
import { currentAppLanguage } from "../i18n.js";
import { choiceVerdict, reviewCode, savedMaximum, savedScore } from "../ui/mark-display.js";

/** Bind both activation paths to the same unit selection. */
export function bindOverlayActivation(entry: EventTarget, unitId: string, selectUnit: (id: string) => void): void {
  const select = () => selectUnit(unitId);
  entry.addEventListener("click", select);
  entry.addEventListener("keydown", (event) => {
    const { key, repeat, ctrlKey, altKey, shiftKey, metaKey, isComposing } = event as KeyboardEvent;
    if (event.defaultPrevented || repeat || ctrlKey || altKey || shiftKey || metaKey || isComposing) return;
    if (key === "Enter" || key === " ") {
      event.preventDefault();
      select();
    }
  });
}

type MarkLabels = AppStrings["overlay.mark"];
export interface OverlayMark {
  readonly kind: keyof MarkLabels;
  readonly choiceVerdict?: boolean;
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

export function savedMark(row: GradeRow, labels: MarkLabels): OverlayMark | null {
  if (reviewCode(undefined, row)) return { kind: "review", label: labels.review };
  if (row.state !== "committed" || !row.grade) return null;
  const { finalMarks } = row.grade;
  if (row.grade.choiceResult) {
    const { selected, correct } = row.grade.choiceResult;
    return { kind: selected === correct ? "full" : "zero", label: choiceVerdict(row.grade.choiceResult, currentAppLanguage()), choiceVerdict: true };
  }
  const maximum = savedMaximum(row.grade);
  const kind = finalMarks === 0 ? "zero" : maximum === null ? "unknownMax"
    : finalMarks === maximum ? "full" : "partial";
  return { kind, label: `${savedScore(row.grade)} · ${labels[kind]}` };
}

/** One drawable box on one page of the question paper. */
export interface OverlayBox {
  readonly isChoice?: boolean;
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
  /** Committed position within this PDF page, used for reading order. */
  readonly sourceOrder?: number;
  readonly isAnswerSpace?: boolean;
  readonly isChoiceOption?: boolean;
  readonly requiresVisualGrading?: boolean;
}

export function admitsInk(box: OverlayBox, unitId: string): boolean {
  return !!unitId && !box.isChoice && !box.reviewRegion && (box.stimulusUnitIds ? box.stimulusUnitIds.includes(unitId) : box.unitId === unitId);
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

function overlaps(a: Box, b: Box): boolean {
  return Math.min(a[0] + a[2], b[0] + b[2]) > Math.max(a[0], b[0]) &&
    Math.min(a[1] + a[3], b[1] + b[3]) > Math.max(a[1], b[1]);
}

function unionBox(boxes: readonly Box[]): Box {
  const left = Math.min(...boxes.map(b => b[0]));
  const top = Math.min(...boxes.map(b => b[1]));
  const right = Math.max(...boxes.map(b => b[0] + b[2]));
  const bottom = Math.max(...boxes.map(b => b[1] + b[3]));
  return [left, top, right - left, bottom - top];
}

/** Split same-page option fragments across a column wrap so disjoint columns stay separate. */
function splitOptionColumns(boxes: readonly OverlayBox[]): OverlayBox[][] {
  if (boxes.length < 2) return [boxes.slice()];
  const ordered = [...boxes].sort((a, b) => a.box[0] - b.box[0]);
  for (const right of ordered) {
    const splitX = right.box[0];
    const leftColumn = boxes.filter(item => item.box[0] + item.box[2] <= splitX);
    if (!leftColumn.length) continue;
    const rightColumn = boxes.filter(item => item.box[0] >= splitX);
    if (leftColumn.length + rightColumn.length !== boxes.length) continue;
    const leftMinTop = Math.min(...leftColumn.map(item => item.box[1]));
    const rightMaxBottom = Math.max(...rightColumn.map(item => item.box[1] + item.box[3]));
    if (leftMinTop >= rightMaxBottom + .15) {
      return [...splitOptionColumns(leftColumn), ...splitOptionColumns(rightColumn)];
    }
  }
  return [boxes.slice()];
}

function compareReadingOrder(a: OverlayBox, b: OverlayBox): number {
  return (a.sourceOrder ?? Infinity) - (b.sourceOrder ?? Infinity) ||
    a.box[1] - b.box[1] || a.box[0] - b.box[0] || a.id.localeCompare(b.id);
}

/** Merge contiguous same-page MCQ option boxes of one unit into a single overlay box
 * when Vision split individual A–D options into separate fragments. */
function coalesceChoiceOptions(list: OverlayBox[]): OverlayBox[] {
  const groups = new Map<string, OverlayBox[]>();
  for (const box of list) {
    if (!box.isChoiceOption || !box.unitId) continue;
    const group = groups.get(box.unitId) ?? [];
    group.push(box);
    groups.set(box.unitId, group);
  }
  if (![...groups.values()].some(group => group.length > 1)) return list;
  const merged = new Set<OverlayBox>();
  const replacements: OverlayBox[] = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const groupSet = new Set(group);
    const others = list.filter(box => !groupSet.has(box));
    for (const column of splitOptionColumns(group)) {
      if (column.length < 2) continue;
      const ordered = [...column].sort(compareReadingOrder);
      let cluster: OverlayBox[] = [ordered[0]!];
      const flush = () => {
        if (cluster.length < 2) return;
        for (const item of cluster) merged.add(item);
        const first = cluster[0]!;
        const orders = cluster.flatMap(item => item.sourceOrder !== undefined ? [item.sourceOrder] : []);
        const { sourceId: _sourceId, ...base } = first;
        replacements.push({
          ...base,
          id: cluster.map(item => item.id).join("+"),
          box: unionBox(cluster.map(item => item.box)),
          ...(orders.length ? { sourceOrder: Math.min(...orders) } : {}),
        });
      };
      for (const next of ordered.slice(1)) {
        const candidate = unionBox([...cluster.map(item => item.box), next.box]);
        if (others.some(other => overlaps(candidate, other.box)) ||
            replacements.some(other => overlaps(candidate, other.box))) {
          flush();
          cluster = [next];
        } else {
          cluster.push(next);
        }
      }
      flush();
    }
  }
  if (!merged.size) return list;
  return [...list.filter(box => !merged.has(box)), ...replacements];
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
    const v4 = isVersion4Unit(unit, !!options.structure);
    if (v4 && !unit.manualQuestion && (!unit.fragments.length || unit.fragments.some(fragment => !fragment.fragmentId || !isValidUnitBox(fragment.box)))) continue;
    for (const region of unitManualStimulusRegions(unit, v4)) {
      const list = index.get(region.pageNumber) ?? [];
      list.push({ id: region.id, ...(region.sourceId ? { sourceId: region.sourceId } : {}), box: region.box, unitId: "", stimulusUnitIds: [unit.unitId], isChoice: Boolean(unit.choice), questionMarks: null, schemeMaxMarks: null, sectionTag: "", drift: [], mark: null });
      index.set(region.pageNumber, list);
    }
    for (const stimulus of unitAutoStimulusRegions(unit, v4)) {
      const previous = stimuli.get(stimulus.id);
      if (previous) {
        previous.conflict ||= !sameUnitBox(previous.box, stimulus.box);
        previous.linked.add(unit.unitId);
      } else stimuli.set(stimulus.id, { pageNumber: stimulus.pageNumber, box: stimulus.box, linked: new Set([unit.unitId]), conflict: false, ...(stimulus.sourceId ? { sourceId: stimulus.sourceId } : {}) });
    }
    for (const space of unitAnswerSpaceRegions(unit, v4)) {
      const list = index.get(space.pageNumber) ?? [];
      list.push({ id: space.id, sourceId: space.sourceId, box: space.box, unitId: unit.unitId, isChoice: Boolean(unit.choice), isAnswerSpace: true, requiresVisualGrading: space.requiresVisualGrading,
        questionMarks: null, schemeMaxMarks: null, sectionTag: "", drift: [], mark: null });
      index.set(space.pageNumber, list);
    }
    const optionSourceIds = !unit.manualQuestion && unit.choice?.options.length
      ? new Set(unit.choice.options.flatMap(option => option.sources)) : undefined;
    for (const region of unitQuestionRegions(unit, v4)) {
      const list = index.get(region.pageNumber) ?? [];
      list.push({
        id: region.id,
        ...(region.sourceId ? { sourceId: region.sourceId } : {}),
        ...(v4 && !unit.manualQuestion && region.partIndex !== undefined ? { sourceOrder: region.partIndex } : {}),
        box: region.box,
        ...(region.sourceId && optionSourceIds?.has(region.sourceId) ? { isChoiceOption: true } : {}),
        unitId: unit.unitId, isChoice: Boolean(unit.choice),
        questionMarks: unit.questionMarks,
        schemeMaxMarks: unit.marks?.schemeMaximum ?? null,
        sectionTag: unit.sectionTag,
        drift: unit.driftFlags,
        mark: (unit.marks && unit.marks.status !== "resolved" && !correctnessOnly(unit) || unit.rubric?.completeness === "incomplete") && grades ? { kind: "review", label: grades.labels.review } : marks.get(unit.unitId) ?? null,
        ...(unit.marks ? { marks: unit.marks } : {}),
      });
      index.set(region.pageNumber, list);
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
    if (region.slot !== "question" || !/^q:\d+$/.test(region.pageKey) || !region.fragmentId || !isValidUnitBox(region.box)) continue;
    const pageNumber = Number(region.pageKey.slice(2));
    if (!Number.isSafeInteger(pageNumber) || pageNumber < 1) continue;
    const list = index.get(pageNumber) ?? [];
    list.push({id: `review:${region.fragmentId}`, unitId:"", box:region.box, reviewRegion:region,
      questionMarks:null, schemeMaxMarks:null, sectionTag:"", drift:[], mark:null});
    index.set(pageNumber, list);
  }

  // Stable order so a re-render cannot reshuffle a keyboard user's tab sequence.
  const verdictBoxes = new Map<string, OverlayBox>();
  for (const page of [...index.keys()].sort((a, b) => a - b)) {
    const list = index.get(page)!;
    const coalesced = coalesceChoiceOptions(list);
    coalesced.sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0] || a.unitId.localeCompare(b.unitId));
    index.set(page, coalesced);

    // A later page's first option supersedes a question-only fallback.
    for (const box of coalesced.filter(box => box.mark?.choiceVerdict).sort(compareReadingOrder)) {
      const previous = verdictBoxes.get(box.unitId);
      if (!previous || (box.isChoiceOption && !previous.isChoiceOption)) verdictBoxes.set(box.unitId, box);
    }
  }
  if (verdictBoxes.size) {
    for (const [page, boxes] of index) {
      index.set(page, boxes.map(box => box.mark?.choiceVerdict && verdictBoxes.get(box.unitId) !== box
        ? { ...box, mark: null } : box));
    }
  }
  return index;
}

/**
 * Pick the single highest/first question box per unit across the paper.
 * Follows `boxesByPage` ordering: ascending page number, then top-to-bottom, left-to-right.
 */
export function primaryQuestionBoxes(
  index: ReadonlyMap<number, readonly OverlayBox[]>,
): ReadonlySet<OverlayBox> {
  const seen = new Set<string>();
  const primary = new Set<OverlayBox>();
  for (const pageNumber of [...index.keys()].sort((a, b) => a - b)) {
    for (const box of index.get(pageNumber) ?? []) {
      if (box.reviewRegion || box.isAnswerSpace || box.stimulusUnitIds || !box.unitId) continue;
      if (seen.has(box.unitId)) continue;
      seen.add(box.unitId);
      primary.add(box);
    }
  }
  return primary;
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
