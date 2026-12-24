import { readStored, STORAGE_KEYS, writeStored } from "../storage.js";
import { isMobile } from "../mobile-lifecycle.js";
import { currentAppLanguage } from "../i18n.js";
import { shortcutFromKey, type HoldShortcut } from "../voice/shortcut.js";
import { DRAWING_KEYS, voiceUsesDrawingKey, type DrawingShortcuts } from "./drawing-shortcuts.js";
import { isValidUnitBox } from "@shared/ink-regions.js";
import type { OverlayBox } from "../pdf/overlay-evidence.js";
import type { Box } from "@shared/analysis.js";

export type QuestionShortcuts = { previous: string; next: string };
export const DEFAULT_QUESTION_SHORTCUTS: QuestionShortcuts = { previous: "w", next: "s" };
export const QUESTION_KEYS = [...DRAWING_KEYS, "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
const MALAY_ARROWS: Record<string, string> = { ArrowUp: "Anak panah atas", ArrowDown: "Anak panah bawah", ArrowLeft: "Anak panah kiri", ArrowRight: "Anak panah kanan" };
export const questionKeyLabel = (key: string) => key.startsWith("Arrow")
  ? currentAppLanguage() === "ms" ? MALAY_ARROWS[key] ?? key : key.slice(5) + " arrow"
  : key.toUpperCase();

export function questionKeyAvailable(key: string, voice: HoldShortcut, drawing: DrawingShortcuts): boolean {
  return QUESTION_KEYS.includes(key) && !voiceUsesDrawingKey(voice, key.toLowerCase()) && !Object.values(drawing).includes(key);
}

export function resolveQuestionShortcuts(raw: unknown, voice: HoldShortcut, drawing: DrawingShortcuts): QuestionShortcuts {
  const value = raw && typeof raw === "object" ? raw as Partial<QuestionShortcuts> : {};
  const pick = (preferred: unknown, fallback: string, excluded?: string) =>
    [preferred, fallback, ...QUESTION_KEYS].find((key): key is string =>
      typeof key === "string" && key !== excluded && questionKeyAvailable(key, voice, drawing))!;
  // Android preserves the inactive previous binding even when an active key overlaps it.
  if (isMobile()) {
    const previous = typeof value.previous === "string" && QUESTION_KEYS.includes(value.previous) ? value.previous : DEFAULT_QUESTION_SHORTCUTS.previous;
    return { previous, next: pick(value.next, DEFAULT_QUESTION_SHORTCUTS.next) };
  }
  const previous = pick(value.previous, DEFAULT_QUESTION_SHORTCUTS.previous);
  return { previous, next: pick(value.next, DEFAULT_QUESTION_SHORTCUTS.next, previous) };
}

export function readQuestionShortcuts(voice: HoldShortcut, drawing: DrawingShortcuts): QuestionShortcuts {
  try { return resolveQuestionShortcuts(JSON.parse(readStored(STORAGE_KEYS.questionShortcuts) ?? "null"), voice, drawing); }
  catch { return resolveQuestionShortcuts(null, voice, drawing); }
}

export function writeQuestionShortcuts(value: QuestionShortcuts): void {
  writeStored(STORAGE_KEYS.questionShortcuts, JSON.stringify(value));
}

/** Match only active shortcuts; an inactive previous binding must not shadow next on Android. */
export function questionAction(event: KeyboardEvent, bindings: QuestionShortcuts): keyof QuestionShortcuts | null {
  const key = shortcutFromKey(event);
  if (typeof key === "string" || key.ctrlKey || key.altKey || key.shiftKey || key.metaKey) return null;
  return !isMobile() && key.key === bindings.previous ? "previous" : key.key === bindings.next ? "next" : null;
}

/** Consume a matched shortcut even at a list boundary, except arrows in an open side pane. */
export function consumeQuestionShortcut(event: KeyboardEvent, bindings: QuestionShortcuts): keyof QuestionShortcuts | null {
  const action = questionAction(event, bindings);
  if (!action) return null;
  if (event.key.startsWith("Arrow") && event.target instanceof Element &&
      event.target.closest('.scheme-pane[data-open="true"], .controls-pane[data-open="true"]')) return null;
  event.preventDefault();
  return action;
}

export type FramedRegion = {
  page: number; left: number; top: number; right: number; bottom: number;
  continuesNextPage?: boolean;
};

export type QuestionTarget = {
  unitId: string; page: number; top: number; left: number; right: number;
  optionRegion?: FramedRegion;
};

const ranked = (item: OverlayBox) => typeof item.sourceOrder === "number" &&
  Number.isSafeInteger(item.sourceOrder) && item.sourceOrder >= 0;

function regionBounds(boxes: OverlayBox[]) {
  return {
    left: Math.min(...boxes.map(({ box }) => box[0])),
    top: Math.min(...boxes.map(({ box }) => box[1])),
    right: Math.max(...boxes.map(({ box }) => box[0] + box[2])),
    bottom: Math.max(...boxes.map(({ box }) => box[1] + box[3])),
  };
}

const wrapGap = .15;
type DiscardedColumn = { splitX: number; side: "left" | "right" };

/** Only split across an empty gutter with a substantial vertical restart. */
function pickFirstColumnCluster(boxes: OverlayBox[], anchor?: OverlayBox, discarded: DiscardedColumn[] = []):
    { cluster: OverlayBox[]; discarded: DiscardedColumn[] } {
  for (const { box: [splitX] } of [...boxes].sort((a, b) => a.box[0] - b.box[0])) {
    const left = boxes.filter(({ box }) => box[0] + box[2] <= splitX);
    if (!left.length) continue;
    const right = boxes.filter(({ box }) => box[0] >= splitX);
    if (left.length + right.length !== boxes.length) continue;
    const l = regionBounds(left), r = regionBounds(right);
    const ltr = l.top >= r.bottom + wrapGap;
    if (!ltr && r.top < l.bottom + wrapGap) continue;

    // Filtering preserves committed order, so the first ranked box has the lowest rank.
    const leftRank = left.find(ranked)?.sourceOrder;
    const rightRank = right.find(ranked)?.sourceOrder;
    const keepLeft = anchor ? left.includes(anchor) :
      leftRank !== undefined && rightRank !== undefined && leftRank !== rightRank ? leftRank < rightRank : ltr;
    discarded.push({ splitX, side: keepLeft ? "right" : "left" });
    return pickFirstColumnCluster(keepLeft ? left : right, anchor, discarded);
  }
  return { cluster: boxes, discarded };
}

function collectSameColumnPrompts(options: OverlayBox[], prompts: OverlayBox[]) {
  const { cluster, discarded } = pickFirstColumnCluster(options);
  const remaining = new Set(prompts.filter(({ box }) => !discarded.some(({ splitX, side }) =>
    side === "right" ? box[0] >= splitX : box[0] + box[2] <= splitX)));

  // A wide stem may bridge a narrow choice and an otherwise disjoint diagram.
  let bounds = regionBounds(cluster);
  while (remaining.size) {
    const connected = [...remaining].filter(({ box }) => box[0] < bounds.right && box[0] + box[2] > bounds.left);
    if (!connected.length) break;
    for (const item of connected) remaining.delete(item);
    cluster.push(...connected);
    bounds = regionBounds(cluster);
  }
  for (const item of remaining) {
    const [, top, , height] = item.box;
    const bottom = top + height;
    if (top < bounds.bottom + wrapGap && bounds.top < bottom + wrapGap && bottom <= bounds.bottom + wrapGap) {
      cluster.push(item);
    }
  }
  return regionBounds(cluster);
}

function sameColumn(a: Box, b: Box): boolean {
  const overlap = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]);
  return overlap > 0 && overlap >= Math.min(a[2], b[2]) * .25;
}

/** Match the drawable prompt boxes, not detached answer areas or review-only regions. */
export function questionTargets(pages: ReadonlyMap<number, readonly OverlayBox[]>): QuestionTarget[] {
  const targets = new Map<string, QuestionTarget>();
  for (const [page, boxes] of [...pages].sort(([a], [b]) => a - b)) {
    // Sort a navigation-only list. Paint and pointer/ink hit order remain geometric.
    const prompts = boxes.filter(item => item.unitId && !item.isAnswerSpace && !item.reviewRegion &&
      !item.stimulusUnitIds && isValidUnitBox(item.box));
    const ordered = prompts.filter(ranked).sort((a, b) => a.sourceOrder! - b.sourceOrder!);
    if (ordered.length && ordered.length < prompts.length) {
      // A full-width header/footer is not a column peer. Detect its overlap
      // with two disjoint ranked boxes without assuming which column reads first.
      const spans = new Set(ordered.filter(item => {
        let latestLeft = 0, earliestRight = 1;
        for (const peer of ordered) if (peer !== item && sameColumn(item.box, peer.box)) {
          latestLeft = Math.max(latestLeft,peer.box[0]);
          earliestRight = Math.min(earliestRight,peer.box[0] + peer.box[2]);
        }
        return latestLeft >= earliestRight;
      }));
      for (const box of prompts) {
        if (ranked(box)) continue;
        const below = (item: OverlayBox) => item.box[1] > box.box[1];
        const matching = ordered.filter(item => sameColumn(item.box, box.box));
        const preferColumn = matching.some(item => !spans.has(item));
        const peer = (item: OverlayBox) => (!preferColumn || !spans.has(item)) && sameColumn(item.box,box.box);
        const next = ordered.findIndex(item => peer(item) && below(item));
        const last = ordered.findLastIndex(peer);
        const fallback = ordered.findIndex(below);
        ordered.splice(next >= 0 ? next : last >= 0 ? last + 1 : fallback >= 0 ? fallback : ordered.length, 0, box);
      }
    }
    const byUnit = new Map<string, OverlayBox[]>();
    for (const item of ordered.length ? ordered : prompts) {
      const group = byUnit.get(item.unitId);
      if (group) group.push(item);
      else byUnit.set(item.unitId, [item]);
    }
    for (const [unitId, group] of byUnit) {
      let target = targets.get(unitId);
      if (!target) {
        const anchor = group[0]!;
        const { left, right } = regionBounds(pickFirstColumnCluster(group, anchor).cluster);
        target = { unitId, page, top: anchor.box[1], left, right };
        targets.set(unitId, target);
      }
      const options = group.filter(item => item.isChoiceOption);
      if (!options.length) continue;
      if (target.optionRegion) target.optionRegion.continuesNextPage = true;
      else target.optionRegion = { page, ...collectSameColumnPrompts(options, group.filter(item => !item.isChoiceOption)) };
    }
  }
  return [...targets.values()];
}

export function adjacentQuestion(targets: readonly QuestionTarget[], selected: string | null | undefined, direction: keyof QuestionShortcuts): QuestionTarget | undefined {
  const index = targets.findIndex(target => target.unitId === selected);
  if (index < 0) return direction === "next" ? targets[0] : undefined;
  return targets[index + (direction === "next" ? 1 : -1)];
}

/** Place the top of a revealed question at the viewer midpoint while still clearing any top toolbar. */
export function questionRevealTopOffset(viewportHeight: number, minTopOffset: number): number {
  return Math.max(minTopOffset, viewportHeight > 0 ? viewportHeight / 2 : 0);
}

export type QuestionReveal = {
  page: number;
  top: number;
  bottom?: number;
  endPage?: number;
  endBottom?: number;
  left: number;
  right: number;
  overflow?: "top" | "bottom";
  align?: "center" | "top";
  useWritingTopOffset: boolean;
};

/**
 * Compute optimal framing for single-page and multipage questions.
 * - Cross-page stem + options (page N -> N+1): frames across the page break so both stem and
 *   choices appear together when they fit, or pins choices above bottom controls showing max stem.
 * - Options split across pages (continuesNextPage): frames across N -> N+1, top-aligning on overflow
 *   so page N's options and page N+1's continuation remain as visible together as possible.
 * - Multipage written questions (page N -> N+1): frames across the page break with top toolbar
 *   clearance instead of placing the stem at 50% viewport height.
 */
export function resolveQuestionReveal(
  target: QuestionTarget,
  pages: ReadonlyMap<number, readonly OverlayBox[]>,
): QuestionReveal {
  const promptBoxesOnPage = (page: number) => (pages.get(page) ?? []).filter(item =>
    item.unitId === target.unitId && !item.isAnswerSpace && !item.reviewRegion &&
    !item.stimulusUnitIds && isValidUnitBox(item.box));

  // Only merge horizontal bounds across pages when both spans share the same column;
  // a right-column -> left-column page wrap must keep its primary column width for Focus zoom.
  const crossPageHorizontal = (
    primary: { left: number; right: number },
    secondary: { left: number; right: number },
  ) => sameColumn([primary.left, 0, Math.max(0, primary.right - primary.left), 1],
    [secondary.left, 0, Math.max(0, secondary.right - secondary.left), 1])
    ? { left: Math.min(primary.left, secondary.left), right: Math.max(primary.right, secondary.right) }
    : { left: primary.left, right: primary.right };

  const region = target.optionRegion;
  if (region) {
    if (region.continuesNextPage) {
      const nextBoxes = promptBoxesOnPage(region.page + 1);
      if (nextBoxes.length) {
        const nextBounds = regionBounds(pickFirstColumnCluster(nextBoxes).cluster);
        const horizontal = crossPageHorizontal(region, nextBounds);
        return {
          page: region.page,
          top: region.top,
          endPage: region.page + 1,
          endBottom: nextBounds.bottom,
          ...horizontal,
          overflow: "top",
          useWritingTopOffset: true,
        };
      }
      return {
        page: region.page,
        top: region.top,
        bottom: region.bottom,
        left: region.left,
        right: region.right,
        align: "top",
        overflow: "top",
        useWritingTopOffset: true,
      };
    }
    if (target.page + 1 === region.page) {
      const horizontal = crossPageHorizontal(region, target);
      return {
        page: target.page,
        top: target.top,
        endPage: region.page,
        endBottom: region.bottom,
        ...horizontal,
        overflow: "bottom",
        useWritingTopOffset: true,
      };
    }
    return {
      page: region.page,
      top: region.top,
      bottom: region.bottom,
      left: region.left,
      right: region.right,
      overflow: "bottom",
      useWritingTopOffset: true,
    };
  }

  const nextBoxes = promptBoxesOnPage(target.page + 1);
  if (nextBoxes.length) {
    const nextBounds = regionBounds(pickFirstColumnCluster(nextBoxes).cluster);
    const horizontal = crossPageHorizontal(target, nextBounds);
    return {
      page: target.page,
      top: target.top,
      endPage: target.page + 1,
      endBottom: nextBounds.bottom,
      ...horizontal,
      overflow: "top",
      useWritingTopOffset: true,
    };
  }

  return {
    page: target.page,
    top: target.top,
    left: target.left,
    right: target.right,
    useWritingTopOffset: false,
  };
}
