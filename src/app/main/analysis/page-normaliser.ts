/**
 * The one normaliser both producers feed (owner decision §1, contract §3.3).
 *
 * There is **one** function that turns a producer's reading of a page into the shared
 * `PageAnalysis` shape, and both paths use it. That is the whole point of the owner's
 * decision: two parallel converters would drift, and the drift would appear as boxes in
 * the wrong place rather than as a failing test.
 *
 * The two producers differ in exactly one place — the frame of their boxes — and the
 * difference is carried in the data (`Box.unit`), never inferred:
 *
 * - **vision** reports 0–1 boxes and is stored unchanged in that space;
 * - **digital** measures PDF points and is stored in that space.
 *
 * Where the content comes from is a different question, answered per path:
 *
 * - the **vision** path's text, marks and figures come from the model's reply, because
 *   nothing else on that page has been read;
 * - the **digital** path's text, formatting and geometry come from the **file**, and the
 *   structure call only says which items belong to which block (contract §16j). A number
 *   the structure call never sees cannot be copied into a block by it.
 *
 * Everything here is pure and deterministic, so re-running it on committed data is free
 * and repeatable (§16k re-tagging relies on that).
 */

import type {
  Box,
  FigureRef,
  MarkObservation,
  PageBlock,
  PageFlag,
} from "@shared/analysis.js";
import { unionBoxes, type NativeItem, type NativePage } from "./native-page.js";
import type { NormalisedPageContent } from "./page-validation.js";
import type { StructureAssignment } from "./structure-reply.js";

/** Which producer a piece of content came from. */
export type Producer = "vision" | "digital";

/** One page's content, in the shape the page document stores. */
export interface NormalisedPage {
  readonly producer: Producer;
  readonly transcript: string;
  readonly sectionHeading: string | null;
  readonly confidence: number;
  readonly blocks: readonly PageBlock[];
  readonly figures: readonly FigureRef[];
  readonly flags: readonly PageFlag[];
}

/** How a page's text is assembled; one token per item, so the transcript is faithful. */
function transcriptForNative(page: NativePage, anchors: ReadonlyMap<string, string>): string {
  const parts: string[] = [];
  const placeholderBefore = new Map<string, string[]>();
  for (const figure of page.figures) {
    const anchor = anchors.get(figure.figureId) ?? null;
    if (anchor === null) continue;
    const list = placeholderBefore.get(anchor) ?? [];
    list.push(`<figure id="${figure.figureId}"/>`);
    placeholderBefore.set(anchor, list);
  }

  for (const item of page.items) {
    for (const placeholder of placeholderBefore.get(item.itemId) ?? []) parts.push(placeholder);
    parts.push(markFormatting(item.text, item));
  }
  // A figure with no anchor at all still needs its placeholder, so nothing silently
  // disappears from the transcript.
  for (const figure of page.figures) {
    if (!anchors.has(figure.figureId)) parts.push(`<figure id="${figure.figureId}"/>`);
  }
  return parts.join("\n");
}

/** Wrap an item's text in the markers its own formatting earns — nothing else. */
function markFormatting(text: string, item: NativeItem): string {
  let out = text;
  if (item.underline) out = `<u>${out}</u>`;
  if (item.bold) out = `<b>${out}</b>`;
  return out;
}

/** The item's visible text without a trailing line break PDF.js may attach. */
function cleanText(text: string): string {
  return text.replace(/[\r\n]+$/u, "").trim();
}

/**
 * Build one block from the page's real items.
 *
 * The box is the union of the body items' rectangles — measured, not reported — and the
 * block's text is those items in the page's order. Nothing here can invent text or
 * geometry, because the only inputs are source items.
 */
function blockFromNative(input: {
  readonly page: NativePage;
  readonly bodyItemIds: readonly string[];
  readonly markItemIds?: readonly string[];
  readonly number: string | null;
  readonly figureIds: readonly string[];
}): PageBlock | null {
  const byId = new Map(input.page.items.map((item) => [item.itemId, item]));
  const items = input.bodyItemIds
    .map((itemId) => byId.get(itemId))
    .filter((item): item is NativeItem => item !== undefined);
  if (items.length === 0) return null;

  const box: Box | null = unionBoxes(items.map((item) => item.box));
  if (!box) return null;

  const number = input.number ?? deriveNumber(items) ?? "";
  // A mark cell can sit outside the body's rectangle (measured: the scheme's `Markah`
  // column is a separate table column), so it is read from the mark items the structure
  // call named, and from the body items only as a fallback when none were named.
  const marks = input.markItemIds && input.markItemIds.length > 0
    ? itemsById(input.page, input.markItemIds)
    : items;
  return {
    number,
    box,
    children: derivedChildren(items),
    // Marks are observations the FILE prints (§16l): no role is asserted here.
    observations: observedMarks(marks),
    stimulusRefs: [],
    figureRefs: [...input.figureIds],
    text: items.map((item) => cleanText(item.text)).filter((text) => text.length > 0).join(" "),
  };
}

/**
 * Printed answer labels — `J :`, `K :`, `F :`, `P1:` — used only to keep a label out of
 * the printed-mark list, never to decide what a block is.
 */
const ANSWER_LABEL = /^\s*(?:[JKF]\s*:|P\d+\s*:)/u;

/** Is this item a printed sub-part identifier such as `(a)` or `(i)`? */
function isSubpartLabel(text: string): boolean {
  return /^\(\s*(?:[a-z]|[ivx]+|[A-Z])\s*\)$/u.test(text);
}

/** The block number printed on its own line, when the reply did not supply one. */
function deriveNumber(items: readonly NativeItem[]): string | null {
  // The first item of a block is the printed identifier on the digital scheme: `(a)`,
  // `(i)`, `1`, `2`. Anything else is not an identifier and is not guessed.
  const first = items[0];
  if (!first) return null;
  const text = cleanText(first.text);
  if (isSubpartLabel(text)) return text;
  if (/^\d{1,2}\.?$/u.test(text)) return text;
  return null;
}

/** Roman and alphabetic children that sit inside this block, in printed form. */
function derivedChildren(items: readonly NativeItem[]): string[] {
  const out: string[] = [];
  for (const item of items.slice(1)) {
    const text = cleanText(item.text);
    if (isSubpartLabel(text)) out.push(text);
  }
  return out;
}

/** Printed marks on these items, as observations of what the file shows. */
function observedMarks(items: readonly NativeItem[]): MarkObservation[] {
  const out: MarkObservation[] = [];
  for (const item of items) {
    const text = cleanText(item.text);
    if (text.length === 0) continue;
    // Only a bare number can be a printed mark; `12` in a sentence is not.
    if (!/^\d{1,3}$/u.test(text)) continue;
    if (ANSWER_LABEL.test(text)) continue;
    out.push({
      observationId: `obs:${item.itemId}`,
      role: "criterion",
      label: text,
      value: Number(text),
    });
  }
  return out;
}

/**
 * Normalise a **digital** page.
 *
 * `assignment` is the structure call's validated answer. When it is `null` the page has
 * no blocks: the transcript and formatting are still the file's own, but a page with no
 * block structure is reported by the caller as having produced none, rather than being
 * passed off as a page of a paper with no questions.
 */
export function normaliseDigitalPage(input: {
  readonly page: NativePage;
  readonly assignment: StructureAssignment | null;
}): NormalisedPage {
  const page = input.page;
  const figures: FigureRef[] = page.figures.map((figure) => ({
    figureId: figure.figureId,
    box: figure.box,
    caption: null,
    shared: false,
  }));
  // A placeholder has to go somewhere. When the extractor could not attach a picture to a
  // nearby item (it is alone on its part of the page), the host attaches it to the item
  // whose top edge is closest, so the transcript still shows where the diagram is.
  const anchorFor = new Map<string, string>();
  for (const figure of page.figures) {
    const anchor = figure.anchorItemId ?? nearestItemId(page.items, figure.box.y);
    if (anchor) anchorFor.set(figure.figureId, anchor);
  }

  const blocks: PageBlock[] = [];
  if (input.assignment) {
    // Which figures fall inside a block's own body are that block's figureRefs; the rest
    // are shared and stay outside every box (the brief's stated assumption).
    for (const structureBlock of input.assignment.blocks) {
      const byId = new Map(page.items.map((item) => [item.itemId, item]));
      const bodyItems = structureBlock.bodyItemIds
        .map((itemId) => byId.get(itemId))
        .filter((item): item is NativeItem => item !== undefined);
      const bodyBox = unionBoxes(bodyItems.map((item) => item.box));
      // A block's own figure is one whose placement anchor is an item of that block: the
      // picture is placed in the content stream next to the line it illustrates. The box
      // containment test is the fallback for a picture placed before its line's text.
      const figureIds = figures
        .filter((figure) => {
          const anchor = page.figures.find((entry) => entry.figureId === figure.figureId)?.anchorItemId ?? null;
          if (anchor !== null && structureBlock.bodyItemIds.includes(anchor)) return true;
          return bodyBox !== null && contains(bodyBox, figure.box);
        })
        .map((figure) => figure.figureId);

      const block = blockFromNative({
        page,
        bodyItemIds: structureBlock.bodyItemIds,
        markItemIds: structureBlock.markItemIds,
        number: structureBlock.number,
        figureIds,
      });
      if (block) blocks.push(block);
    }
  }

  const sharedIds = new Set(blocks.flatMap((block) => block.figureRefs));
  const sharedFigures: FigureRef[] = figures.map((figure) => ({
    ...figure,
    shared: !sharedIds.has(figure.figureId),
  }));

  const headingItems = new Set(input.assignment?.sectionItemIds ?? []);
  const heading = headingItems.size > 0
    ? page.items
        .filter((item) => headingItems.has(item.itemId))
        .map((item) => cleanText(item.text))
        .filter((text) => text.length > 0)
        .join("\n")
    : null;

  return {
    producer: "digital",
    transcript: transcriptForNative(page, anchorFor),
    sectionHeading: heading,
    // The digital path does not have a model-reported page confidence. 1 is the honest
    // value for "read from the file"; the structure call's own confidence is recorded
    // separately on the page, not blended into this number.
    confidence: 1,
    blocks,
    figures: sharedFigures,
    // The zero-anchor guardrail (owner §19.2) is a **scheme** rule about marks whose
    // text has no bold/underline anchor. The digital path reads formatting straight from
    // the font table, so the same condition means something else here and the flag is
    // not reused: a digital scheme page with marks and no bold font is a real absence,
    // not an extraction risk. The caller records the counts instead (§16j evidence).
    flags: [],
  };
}

/** Resolve identifiers to items, in the page's own order. */
function itemsById(page: NativePage, itemIds: readonly string[]): NativeItem[] {
  const byId = new Map(page.items.map((item) => [item.itemId, item]));
  return itemIds.map((itemId) => byId.get(itemId)).filter((item): item is NativeItem => item !== undefined);
}

/** The item whose top edge is closest to `y`, for placing a placeholder. */
function nearestItemId(items: readonly NativeItem[], y: number): string | null {
  let best: { itemId: string; distance: number } | null = null;
  for (const item of items) {
    const distance = Math.abs(item.box.y - y);
    if (!best || distance < best.distance) best = { itemId: item.itemId, distance };
  }
  return best?.itemId ?? null;
}

/** Is `inner` completely inside `outer`? A figure that straddles a box is not "its own". */
function contains(outer: Box, inner: Box): boolean {
  return (
    inner.x >= outer.x - 0.5 &&
    inner.y >= outer.y - 0.5 &&
    inner.x + inner.width <= outer.x + outer.width + 0.5 &&
    inner.y + inner.height <= outer.y + outer.height + 0.5
  );
}

/**
 * Normalise a **vision** page from the validated reply (unchanged since Gate 3b-i).
 *
 * Kept in this module so there is exactly one entry point per producer and one shape,
 * and so a change to the shared shape cannot be applied to one path only.
 */
export function normaliseVisionPage(content: NormalisedPageContent, flags: readonly PageFlag[]): NormalisedPage {
  return {
    producer: "vision",
    transcript: content.transcript,
    sectionHeading: content.sectionHeading,
    confidence: content.confidence,
    // The frame is named HERE, at the one boundary where a producer's space becomes the
    // stored shape. The vision path reports 0–1 and is stored unchanged in that space:
    // converting it needs the page size, which only Gate 4's overlay knows (§3.3).
    blocks: content.blocks.map((block) => ({
      number: block.number,
      box: { unit: "normalised" as const, ...block.box },
      children: [...block.children],
      observations: [...block.observations],
      stimulusRefs: [...block.stimulusRefs],
      figureRefs: [...block.figureRefs],
      // The key is present on both producers so the two shapes are literally the same; the
      // vision path has no source item text to put here, so its value is `undefined`.
      text: undefined,
    })),
    figures: content.figures.map((figure) => ({
      figureId: figure.figureId,
      box: { unit: "normalised" as const, ...figure.box },
      caption: figure.caption,
      shared: figure.shared,
    })),
    flags: [...flags],
  };
}
