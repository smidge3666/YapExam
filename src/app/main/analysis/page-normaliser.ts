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
import { countAnchors } from "./page-validation.js";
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
  /**
   * Printed marks whose value could not be read.
   *
   * Non-empty is a **page failure** after the retry cap (decisions §3): the caller must not
   * commit a page while a printed mark is unreadable, and must not drop the cell either.
   */
  readonly unreadableMarks: readonly PrintedMark[];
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
 * One printed mark cell, as the file prints it.
 *
 * `value` is `null` when the item's text is a printed label whose number cannot be read —
 * which is **not** a mark of zero and not a reason to drop the cell (decisions §3). The
 * caller turns a `null` here into a page failure after the retry cap.
 */
export interface PrintedMark {
  readonly itemId: string;
  /** The printed text exactly as the file has it. */
  readonly label: string;
  readonly value: number | null;
}

/** The role a replied mark list assigns, in the stored vocabulary. */
export type MarkRoleForList = "criterion" | "maximum" | "question_allocation";

/**
 * Read one printed mark cell from its source item.
 *
 * A bare number is its value. Anything else within `maxLabelChars` is a printed label whose
 * value is **unreadable** — returned as `null` so the caller fails the page, instead of the
 * cell silently vanishing (review finding 1). Prose longer than that is not a mark cell at
 * all and is ignored, which is why answer text containing a digit cannot invent a mark.
 */
export function readPrintedMark(item: NativeItem, maxLabelChars: number): PrintedMark | null {
  const label = cleanText(item.text);
  if (label.length === 0) return null;

  // A sub-part label (`(a)`, `(i)`, `(A)`) is an identifier, never a mark cell, however
  // short it is: it is the one bracketed form that is not a mark.
  if (isSubpartLabel(label)) return null;

  // A bare number is the value.
  if (/^\d{1,4}$/u.test(label)) {
    return { itemId: item.itemId, label, value: Number(label) };
  }

  // Otherwise it must still LOOK like a mark cell: bracketed (`[2 markah]`, `(1)`), or a
  // number followed by a short unit (`2 markah`, `2m`). Length alone is not evidence —
  // `Answer text` is short and is prose — and form alone is not either, so both apply.
  // A bracketed label is a mark when its FIRST token is a quantity: `[2 markah]`, `[?]`,
  // `(1)`. A bracketed word with no quantity (`(betul)`) is furniture, not a mark cell.
  // The `?` case matters: it is precisely a printed mark whose value was lost, which is the
  // cell decisions §3 says must fail the page rather than disappear.
  const looksLikeLabel =
    /^[[(]\s*(?:\d{1,3}|[?])[^\])]*[\])]$/u.test(label) ||
    /^\d{1,3}\s*[a-z]{1,8}$/iu.test(label);
  if (!looksLikeLabel) return null;
  if (label.length > maxLabelChars) return null;

  // A mark-shaped cell whose number we cannot read: reported so the page can fail.
  return { itemId: item.itemId, label, value: null };
}

/**
 * Build one block from the page's real items.
 *
 * The box is the union of the body items' rectangles — measured, not reported. Identity,
 * labels and values all come from the same source items:
 *
 * - the **number** is derived from the block's own printed items, never from the reply's
 *   free text (review finding 1);
 * - each mark list becomes observations with the role that list means, so a printed
 *   maximum is stored as a `maximum` and not flattened into a `criterion`;
 * - a printed mark whose value cannot be read is reported, not dropped.
 */
function blockFromNative(input: {
  readonly page: NativePage;
  readonly bodyItemIds: readonly string[];
  readonly markItemIds?: readonly string[];
  readonly totalItemIds?: readonly string[];
  readonly slot: "question" | "scheme";
  readonly markLabelMaxChars: number;
  readonly figureIds: readonly string[];
}): { readonly block: PageBlock; readonly unreadable: readonly PrintedMark[] } | null {
  const byId = new Map(input.page.items.map((item) => [item.itemId, item]));
  const items = input.bodyItemIds
    .map((itemId) => byId.get(itemId))
    .filter((item): item is NativeItem => item !== undefined);
  if (items.length === 0) return null;

  const box: Box | null = unionBoxes(items.map((item) => item.box));
  if (!box) return null;

  // Identity comes from the block's own printed items: a bare identifier on its own item,
  // or as the leading token of the block's first line (`(a)`, `1(a)`, `1`).
  const number = deriveNumber(items) ?? "";

  const unreadable: PrintedMark[] = [];
  const observations: MarkObservation[] = [];

  const addMarks = (itemIds: readonly string[] | undefined, role: MarkRoleForList): void => {
    for (const item of itemsById(input.page, itemIds ?? [])) {
      // A mark cell that the reply also put in the body is a contradiction the validator
      // already refuses; here the list is authoritative for that item's role.
      const mark = readPrintedMark(item, input.markLabelMaxChars);
      if (!mark) continue;
      if (mark.value === null) {
        unreadable.push(mark);
        continue;
      }
      observations.push({
        observationId: `obs:${mark.itemId}`,
        role,
        label: mark.label,
        value: mark.value,
      });
    }
  };

  // `totalItemIds` is a printed maximum; `markItemIds` is a criterion (or, on a question
  // paper, the printed allocation). Both are observed from the file; the role is the one
  // the structure call asserted, which is what makes a total not a criterion.
  addMarks(input.totalItemIds, "maximum");
  addMarks(input.markItemIds, input.slot === "question" ? "question_allocation" : "criterion");

  // A mark cell can sit outside the body's rectangle (measured: the scheme's `Markah`
  // column is a separate table column), so it is read from the items the structure call
  // named, and from the body items only when NO mark list was given. Falling back whenever
  // a list was empty would re-read a body number as a criterion and, on a question paper,
  // read the question number itself as a mark.
  const noMarkLists = (input.markItemIds ?? []).length === 0 && (input.totalItemIds ?? []).length === 0;
  if (noMarkLists) {
    for (const item of items) {
      const mark = readPrintedMark(item, input.markLabelMaxChars);
      // A bare identifier (`(a)`, `1`) is the block's own number, never its mark.
      if (!mark || mark.itemId === firstIdentifierItemId(items)) continue;
      if (mark.value === null) {
        unreadable.push(mark);
        continue;
      }
      observations.push({
        observationId: `obs:${mark.itemId}`,
        role: input.slot === "question" ? "question_allocation" : "criterion",
        label: mark.label,
        value: mark.value,
      });
    }
  }

  return {
    block: {
      number,
      box,
      children: derivedChildren(items),
      // Observations are what the FILE prints (§16l): the value is read from the item, the
      // role from the list the structure call chose.
      observations,
      stimulusRefs: [],
      figureRefs: [...input.figureIds],
      text: items.map((item) => cleanText(item.text)).filter((text) => text.length > 0).join(" "),
    },
    unreadable,
  };
}

/** The item that prints the block's identifier, if any (excluded from mark inference). */
function firstIdentifierItemId(items: readonly NativeItem[]): string | null {
  const first = items[0];
  if (!first) return null;
  return isIdentifierText(cleanText(first.text)) ? first.itemId : null;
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

/**
 * Is this text a printed block identifier?
 *
 * `(a)`, `(i)`, `1`, `1.`, `2(a)` — and nothing else. Prose that happens to begin with a
 * digit is not an identifier, which is why the whole-item and leading-token cases are
 * checked against this exact shape rather than a loose prefix.
 */
export function isIdentifierText(text: string): boolean {
  const trimmed = text.trim();
  if (isSubpartLabel(trimmed)) return true;
  if (/^\d{1,2}\.?$/u.test(trimmed)) return true;
  if (/^\d{1,2}\s*\(\s*[a-z]\s*\)$/u.test(trimmed)) return true;
  return false;
}

/**
 * The block number printed on the block's own items, or `null`.
 *
 * Taken from the source text, never from the reply. The identifier may be its own item
 * (`(a)`) or lead the block's first line (`1(a) Nyatakan…`).
 */
function deriveNumber(items: readonly NativeItem[]): string | null {
  for (const item of items.slice(0, 2)) {
    const text = cleanText(item.text);
    if (isIdentifierText(text)) return text;
    const leading = /^(\d{1,2}\s*\(\s*[a-z]\s*\)|\d{1,2}\.?|\(\s*[a-z]\s*\))\s+/u.exec(text);
    if (leading && isIdentifierText(leading[1] ?? "")) return (leading[1] ?? "").trim();
  }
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
  /** Which paper: it decides whether a printed mark is an allocation or a criterion. */
  readonly slot: "question" | "scheme";
  /** A printed label longer than this is prose, not a mark cell (config). */
  readonly markLabelMaxChars: number;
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
  const unreadable: PrintedMark[] = [];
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

      const built = blockFromNative({
        page,
        bodyItemIds: structureBlock.bodyItemIds,
        markItemIds: structureBlock.markItemIds,
        totalItemIds: structureBlock.totalItemIds,
        slot: input.slot,
        markLabelMaxChars: input.markLabelMaxChars,
        figureIds,
      });
      if (built) {
        blocks.push(built.block);
        unreadable.push(...built.unreadable);
      }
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

  const transcript = transcriptForNative(page, anchorFor);
  const markCount = blocks.reduce((total, block) => total + block.observations.length, 0);
  const anchorCount = countAnchors(transcript);

  return {
    producer: "digital",
    transcript,
    sectionHeading: heading,
    // The digital path does not have a model-reported page confidence. 1 is the honest
    // value for "read from the file"; the structure call's own confidence is recorded
    // separately on the page, not blended into this number.
    confidence: 1,
    blocks,
    figures: sharedFigures,
    // Owner §19.2 applies to the digital path too: a **scheme** page that prints marks but
    // has no bold/underline anchor anywhere is committed with the warning, not failed. It
    // is the same rule and the same flag as the vision path — a scheme with marks and no
    // anchors usually means a prompt or extraction problem, and the review found this path
    // returning `flags: []` unconditionally.
    flags: input.slot === "scheme" && markCount > 0 && anchorCount === 0 ? ["zero_anchor_scheme"] : [],
    unreadableMarks: unreadable,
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
    // The vision path already refuses an unreadable printed mark in validation
    // (`null_mark_value`), so nothing reaches here to report.
    unreadableMarks: [],
  };
}
