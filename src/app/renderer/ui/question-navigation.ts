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

export type QuestionTarget = {
  unitId: string; page: number; top: number;
  optionRegion?: { page: number; top: number; bottom: number; continuesNextPage?: boolean };
};

function sameColumn(a: Box, b: Box): boolean {
  const overlap = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]);
  return overlap > 0 && overlap >= Math.min(a[2], b[2]) * .25;
}

/** Match the drawable prompt boxes, not detached answer areas or review-only regions. */
export function questionTargets(pages: ReadonlyMap<number, readonly OverlayBox[]>): QuestionTarget[] {
  const targets = new Map<string, QuestionTarget>();
  const options = new Map<string, { page: number; boxes: OverlayBox[]; continues: boolean }>();
  for (const [page, boxes] of [...pages].sort(([a], [b]) => a - b)) {
    // Sort a navigation-only list. Paint and pointer/ink hit order remain geometric.
    const prompts = boxes.filter(item => item.unitId && !item.isAnswerSpace && !item.reviewRegion &&
      !item.stimulusUnitIds && isValidUnitBox(item.box));
    const ranked = (item: OverlayBox) => typeof item.sourceOrder === "number" &&
      Number.isSafeInteger(item.sourceOrder) && item.sourceOrder >= 0;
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
    for (const item of ordered.length ? ordered : prompts) {
      if (!targets.has(item.unitId)) targets.set(item.unitId, { unitId: item.unitId, page, top: item.box[1] });
      if (!item.isChoiceOption) continue;
      const region = options.get(item.unitId);
      if (!region) options.set(item.unitId, { page, boxes: [item], continues: false });
      else if (region.page === page) region.boxes.push(item);
      else region.continues = true;
    }
  }
  for (const [unitId, region] of options) {
    const { page, boxes, continues } = region;
    // A substantial upwards jump into a disjoint right column is a column wrap,
    // not a single tall option block. Aligned side-by-side options still combine.
    const ordered = [...boxes].sort((a, b) => a.box[0] - b.box[0]);
    let cluster = boxes;
    for (const right of ordered) {
      const splitX = right.box[0];
      const leftColumn = boxes.filter(item => item.box[0] + item.box[2] <= splitX);
      if (!leftColumn.length) continue;
      const rightColumn = boxes.filter(item => item.box[0] >= splitX);
      if (leftColumn.length + rightColumn.length !== boxes.length) continue; // Straddles the split.
      const leftMinTop = Math.min(...leftColumn.map(item => item.box[1]));
      const rightMaxBottom = Math.max(...rightColumn.map(item => item.box[1] + item.box[3]));
      if (leftMinTop >= rightMaxBottom + .15) {
        cluster = leftColumn;
        break;
      }
    }
    targets.get(unitId)!.optionRegion = {
      page, top: Math.min(...cluster.map(item => item.box[1])),
      bottom: Math.max(...cluster.map(item => item.box[1] + item.box[3])),
      ...(continues ? { continuesNextPage: true } : {}),
    };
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
