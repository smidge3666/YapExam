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
import { ANALYSIS_CONFIG } from "./analysis-config.js";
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
 * The default mark-unit vocabulary, used when a caller passes none.
 *
 * Imported from the config module rather than written out again: a second copy of this list
 * is how the shipped path silently used a hardcoded default while `nativeMarkUnits` sat
 * unpassed (review round 3). Configuration may be defaulted here for a fixture, but there is
 * now exactly one list, so a fourth language is still a config change.
 */
const DEFAULT_MARK_UNITS: readonly string[] = ANALYSIS_CONFIG.nativeMarkUnits;

/**
 * Read one printed mark cell from its source item.
 *
 * A printed mark is **read**, not guessed: the value is the number the cell prints and the
 * label is the cell's text exactly as the file has it. Bare digits are the common case (`1`,
 * `10`), but `[2 markah]` and `2 marks` print a number just as legibly — review round 2 caught
 * the previous version calling those unreadable and failing two pages whose maximum was right
 * there in front of it. `value: null` is therefore reserved for a cell that is mark-shaped but
 * whose number is genuinely absent or lost (`[?]`, `[ markah ]`), which is the case decisions
 * §3 says must fail the page rather than disappear.
 *
 * **The WHOLE label must match a supported mark form, and its quantity must be one complete
 * number** (review rounds 3–5). This is a grammar, not a digit scan: "is this a mark cell?" and
 * "what number does it print?" are decided together, because the two rounds of review were both
 * caused by deciding them separately. Three forms are supported, and nothing else:
 *
 * | Form | Readable when | Examples |
 * |---|---|---|
 * | bare digits | the whole label is one number | `2`, `10` |
 * | bracketed `[quantity]` / `(quantity)` | the interior is one number, optionally followed by one unit word | `[2]`, `[2 markah]`, `[10 marks]`, `(1)` |
 * | number + unit | the digits and the unit are the whole label, whitespace only between | `2 markah`, `2 marks` |
 *
 * Anything else that is *mark-shaped* — a bracket containing a digit, `?` or a unit word, or a
 * label that starts with digits and ends with a unit — is **unreadable**: the exact label is
 * preserved, `value` is `null`, and the page retries then fails `null_mark_value`. That is the
 * case decisions §3 says must fail the page rather than disappear, and it is what the reviewer's
 * `[2? markah]`, `[2 + 2 markah]` and `[2 markah]` (a replacement glyph for a lost character)
 * all are: none of them prints one complete number, so none of them yields one. An assigned
 * cell therefore cannot vanish into "not a mark" and cannot commit a guess.
 *
 * Prose is excluded by form: `Answer text` matches no form, and a sub-part label (`(a)`, `(i)`)
 * is an identifier, never a mark, however short.
 */
export function readPrintedMark(
  item: NativeItem,
  maxLabelChars: number,
  unitWords: readonly string[] = DEFAULT_MARK_UNITS,
): PrintedMark | null {
  const label = cleanText(item.text);
  if (label.length === 0) return null;
  if (label.length > maxLabelChars) return null;

  // A sub-part label (`(a)`, `(i)`, `(A)`) is an identifier, never a mark cell, however
  // short it is: it is the one bracketed form that is not a mark.
  if (isSubpartLabel(label)) return null;

  // A bare number is the value (`1`, `10`).
  if (/^\d{1,4}$/u.test(label)) {
    return { itemId: item.itemId, label, value: Number(label) };
  }

  const parsed = parseMarkCell(label, unitWords);
  if (parsed === null) return null;
  // `null` here is the unreadable case, not a mark-cell absence: the label is kept verbatim so
  // the page can fail with the cell named, and an ASSIGNED cell can never silently vanish.
  return { itemId: item.itemId, label, value: parsed.value };
}

/**
 * The mark grammar: the whole label against the three supported forms, at once.
 *
 * Returns `null` when the label is not a mark cell at all (prose, an identifier, furniture),
 * and `{ value: N }` or `{ value: null }` when it is — the number it prints, or unreadable.
 * One function decides both, which is what the previous split into `markShape` + a digit scan
 * could not guarantee: a shape test that accepted `[2? markah]` as mark-shaped and a scan that
 * then took the `2` produced a confident maximum from an ambiguous cell (review round 3), and
 * the same split made `2? marks` look like prose, so an ASSIGNED maximum silently vanished
 * (review round 5).
 */
function parseMarkCell(
  label: string,
  unitWords: readonly string[],
): { readonly value: number | null } | null {
  // Bare digits: the whole label is one number.
  if (/^\d{1,4}$/u.test(label)) return { value: Number(label) };

  // Bracketed: `[quantity]` or `(quantity)`. The interior may carry one unit word after the
  // number (`[2 markah]`), because that is how the papers print it, but nothing else.
  const bracketed = /^[[(]\s*([^\])]*)[\])]$/u.exec(label);
  if (bracketed !== null) {
    const inner = bracketed[1]!.trim();
    const stripped = stripTrailingUnit(inner, unitWords);
    if (/^\d{1,3}$/u.test(stripped)) return { value: Number(stripped) };
    // Mark-shaped interior: a digit, a lost-value marker, or a unit word, but not ONE number.
    // `[?]`, `[? markah]`, `[2? markah]`, `[2 + 2 markah]`, `[2 markah]`.
    if (isMarkCellInterior(inner, unitWords)) return { value: null };
    // `[Section A]`, `[betul]`: a bracket with neither a quantity nor a mark word. Furniture.
    return null;
  }

  // Number + unit: the digits and one configured unit are the whole label, whitespace only
  // between them. `2 markah`, `2 marks`, `2MARKS`.
  for (const unit of unitWords) {
    const matched = new RegExp(`^(\\d{1,3})\\s*${unit}$`, "iu").exec(label);
    if (matched !== null) return { value: Number(matched[1]) };
  }
  // Mark-shaped without brackets: starts with a number and ends with a unit, but the two are
  // not adjacent (`2? marks`, `2 / 3 marks`). Unreadable, never prose, so an assigned cell
  // cannot vanish.
  if (/^\d/u.test(label) && endsWithUnit(label, unitWords)) return { value: null };

  return null;
}

/** The text after one trailing unit word and the whitespace before it. */
function stripTrailingUnit(text: string, unitWords: readonly string[]): string {
  for (const unit of unitWords) {
    const matched = new RegExp(`^(.*\\S)\\s*${unit}$`, "iu").exec(text);
    if (matched !== null) return matched[1]!.trim();
  }
  return text;
}

/** Does the label end with a configured unit word (case-insensitive)? */
function endsWithUnit(label: string, unitWords: readonly string[]): boolean {
  return unitWords.some((unit) =>
    new RegExp(`\\s*${unit}$`, "iu").test(label),
  );
}

/**
 * Does a bracket's interior say "mark cell" at all? A digit, a lost-value marker or a unit word
 * anywhere does; words with none of those (`Section A`, `betul`) are furniture, not a quantity.
 */
function isMarkCellInterior(text: string, unitWords: readonly string[]): boolean {
  if (/\d/u.test(text)) return true;
  if (text.includes("?")) return true;
  return containsUnit(text, unitWords);
}

function containsUnit(text: string, unitWords: readonly string[]): boolean {
  const lower = text.toLocaleLowerCase();
  return unitWords.some((unit) => lower.includes(unit.toLocaleLowerCase()));
}

/**
 * Is this text shaped like a mark cell, and can its number be read?
 *
 * Three-valued on purpose: `not-a-mark` for prose and identifiers, `unreadable` for a cell
 * whose number is printed as `?` or left out, and `mark` when a number is present —
 * `readPrintedMark` then reads that number from the same label.
 */
function markShape(
  label: string,
  unitWords: readonly string[],
): "mark" | "unreadable" | "not-a-mark" {
  // `[2 markah]`, `(1)`, `[?]`: a bracket whose first token is a quantity (or the lost-value
  // marker, which matters precisely because it is a printed mark that must fail the page).
  const bracketed = /^[[(]\s*([\d?]{1,3})[^\])]*[\])]$/u.exec(label);
  if (bracketed) return bracketed[1] === "?" ? "unreadable" : "mark";

  // A number followed by a short word: a mark only when that word is a configured unit, so
  // `2a` (a sub-part) or `12 b` (an answer reference) stays prose.
  const numberThenWord = /^(\d{1,3})\s*([a-z]{1,8})$/iu.exec(label);
  if (numberThenWord) {
    const word = numberThenWord[2]!.toLocaleLowerCase();
    return unitWords.some((unit) => unit.toLocaleLowerCase() === word) ? "mark" : "not-a-mark";
  }

  // A bracket that says "mark cell" without printing its number: `[ markah ]`, `(markah)`.
  if (/^[[(][^\])]*[\])]$/u.test(label)) {
    const lower = label.toLocaleLowerCase();
    if (label.includes("?") || unitWords.some((unit) => lower.includes(unit.toLocaleLowerCase()))) {
      return "unreadable";
    }
  }

  return "not-a-mark";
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
  /** The words a printed mark cell may carry beside its number (config §6). */
  readonly markUnits: readonly string[];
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

  /**
   * Read every item the structure call EXPLICITLY assigned a mark role.
   *
   * **The invariant (contract §16j, review round 5): an assigned cell yields a valid value or
   * fails visibly. It never disappears.** This is the one place that rule belongs, because this
   * is the only path where the model has named the item and its role — so a parse miss here is
   * not silence about an unknown, it is a contradiction with the assignment.
   *
   * The round-4 and round-5 fixes both narrowed the PARSER, and both left this line as
   * `if (!mark) continue`: a label the grammar did not recognise (`? marks`, `\uFFFD marks`,
   * `[\uFFFD]`) returned no match, and the assigned maximum vanished while the page committed.
   * Requiring the parser to recognise every possible spelling is unbounded; requiring an
   * ASSIGNED cell to be readable is one rule. So the parse result is no longer allowed to
   * decide whether the assignment is honoured:
   *
   * - a readable value is stored;
   * - neither a readable value nor a recognised mark cell is still reported as unreadable,
   *   with the item's own text as the label, so the page retries then fails `null_mark_value`.
   *
   * The label fallback is the mechanism: an unrecognised cell has no parsed label, but the item
   * always has its own text, and that is what the failure must name.
   */
  const addMarks = (itemIds: readonly string[] | undefined, role: MarkRoleForList): void => {
    for (const item of itemsById(input.page, itemIds ?? [])) {
      // A mark cell that the reply also put in the body is a contradiction the validator
      // already refuses; here the list is authoritative for that item's role.
      const mark = readPrintedMark(item, input.markLabelMaxChars, input.markUnits);
      if (!mark || mark.value === null) {
        // ASSIGNED but not readable. Never skipped: reported with the item's own printed text.
        unreadable.push({
          itemId: item.itemId,
          label: mark?.label ?? cleanText(item.text),
          value: null,
        });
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
      const mark = readPrintedMark(item, input.markLabelMaxChars, input.markUnits);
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
  /** The words a printed mark cell may carry beside its number (config §6). */
  readonly markUnits?: readonly string[];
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
        markUnits: input.markUnits ?? DEFAULT_MARK_UNITS,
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
