/**
 * The digital producer's reading of one page, from the PDF's own data (contract §4.1).
 *
 * Everything here is deterministic and free: text, fonts, item rectangles, picture
 * placements and ruled lines all come out of the file. Nothing is asked of a model, and
 * nothing is invented — an item with no bold font is not bold, a page with no drawn rule
 * has no underline.
 *
 * The module is deliberately **PDF.js-shape in, plain data out**, with no rendering and
 * no canvas: the same functions run in main over the analysis document and in a test
 * over a hand-written page, so the rules are proven where they are cheapest to prove.
 *
 * Two boundaries are load-bearing and stated once here:
 *
 * 1. **Formatting is an observation, not a fact** (§16l). `bold` and `underline` say what
 *    the file shows. They never say "this is a grading anchor" or "this is a maximum".
 * 2. **Coordinates are PDF points at scale 1, top-left origin, page-relative** — Phase 2's
 *    viewer frame — because they are measured here and converting them to a pixel space
 *    would require a render this path never does.
 */

import type { Box, NativeEvidence } from "@shared/analysis.js";

/** One text item, as the file prints it. */
export interface NativeItem {
  /** Stable address within the page: `i:<index>`. Never reused, never re-numbered. */
  readonly itemId: string;
  /** The item's text exactly as extracted (PDF.js `str`, unnormalised). */
  readonly text: string;
  /** A font property of the item's font, not a judgement about the word. */
  readonly bold: boolean;
  /** A ruled line sits under this item (see `isUnderlined`). */
  readonly underline: boolean;
  /** The item's rectangle, PDF points, top-left origin. */
  readonly box: Box;
  /** The item stream the text came from: page content or a form XObject. */
  readonly stream: string;
  /** Points below the baseline that a matching rule sat, when `underline` is true. */
  readonly underlineOffsetPt: number | null;
}

/** A picture the page places. */
export interface NativeFigure {
  readonly figureId: string;
  readonly box: Box;
  /** Where the placeholder belongs: the item nearest the picture's top-left corner. */
  readonly anchorItemId: string | null;
}

/** Everything the digital producer read from one page. */
export interface NativePage {
  readonly pageNumber: number;
  readonly widthPt: number;
  readonly heightPt: number;
  readonly items: readonly NativeItem[];
  readonly figures: readonly NativeFigure[];
  /** Lines already recognised as section headings, in stream order. Unused by 3b-ii. */
  readonly sectionHeadingLines: readonly string[];
  readonly evidence: NativeEvidence;
}

/** The rules from config that decide an underline. Names are the ones in §4.1. */
export interface UnderlineRules {
  readonly ruleMaxHeightPt: number;
  readonly ruleMinWidthPt: number;
  readonly baselineMinPt: number;
  readonly baselineMaxPt: number;
  readonly widthRatioMin: number;
  readonly widthRatioMax: number;
}

/** A ruled-line candidate: a very thin, reasonably wide painted path. */
export interface RuleCandidate {
  /** The rule's left edge and its baseline y, PDF points, top-left origin. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** `path` for a stroked path, `paint` for a filled rectangle. */
  readonly kind: "path" | "paint";
}

/**
 * Is a path a ruled line?
 *
 * Measured on the digital Biologi scheme: every cell fill and every body underline is
 * 0.48 pt tall, while every drawn table border is a 1 pt `stroke`. The height test alone
 * therefore cannot tell an underline from a cell fill — width against the run above it
 * does (§`underlineFor`). Keeping this test permissive and the discrimination explicit
 * is what makes the decision reviewable.
 */
export function isRuleCandidate(input: {
  readonly widthPt: number;
  readonly heightPt: number;
  readonly fill: boolean;
  readonly stroke: boolean;
  readonly rules: UnderlineRules;
}): boolean {
  // A rule is painted, not outlined: a stroke would be a border.
  if (!input.fill || input.stroke) return false;
  if (input.widthPt < input.rules.ruleMinWidthPt) return false;
  return input.heightPt > 0 && input.heightPt <= input.rules.ruleMaxHeightPt;
}

/**
 * Does this rule underline this text item?
 *
 * Three conditions, all measured rather than assumed:
 *
 * 1. the run's baseline sits 0–5 pt above the rule (the confirmed underlines of the
 *    digital scheme are 3.16–4.16 pt below a 12 pt baseline);
 * 2. the rule overlaps the run horizontally at all;
 * 3. the rule's width is 0.85–1.20× the run's width — an underline marks a run, so it is
 *    about as long as one. This is the test that rejects table-cell shading, which is
 *    2–10× wider, and it is the only one that separates the two on this paper.
 *
 * Known ambiguity, reported not hidden: a cell that is exactly one run wide is
 * indistinguishable from an underline in the content stream. Nothing available here
 * resolves it.
 */
export function underlineFor(input: {
  readonly rule: RuleCandidate;
  readonly textLeft: number;
  readonly baselineY: number;
  readonly textWidth: number;
  readonly rules: UnderlineRules;
}): { readonly matches: boolean; readonly offsetPt: number } {
  const offset = input.baselineY - input.rule.y;
  if (offset < input.rules.baselineMinPt || offset > input.rules.baselineMaxPt) {
    return { matches: false, offsetPt: offset };
  }

  const textRight = input.textLeft + input.textWidth;
  const ruleRight = input.rule.x + input.rule.width;
  const overlaps = input.textLeft < ruleRight && input.rule.x < textRight;
  if (!overlaps) return { matches: false, offsetPt: offset };

  const ratio = input.rule.width / Math.max(input.textWidth, Number.EPSILON);
  if (ratio < input.rules.widthRatioMin || ratio > input.rules.widthRatioMax) {
    return { matches: false, offsetPt: offset };
  }
  return { matches: true, offsetPt: offset };
}

/**
 * Is a font bold?
 *
 * Three signals, any one of which is enough, because PDFs disagree about which they
 * carry: the resolved font's `bold`/`black` flags, a `Bold`/`Black`/`Heavy`/`Semibold`
 * word in its name, and the same in the fallback name PDF.js substitutes. Measured on
 * the digital scheme: `BCDFEE+TimesNewRomanPS-BoldMT` (a subset prefix comes before the
 * base name) is recognised by name, and the italic face
 * `BCDHEE+TimesNewRomanPS-BoldItalicMT` is correctly treated as bold-and-italic.
 */
export function isBoldFont(font: {
  readonly name?: string | null;
  readonly fallbackName?: string | null;
  readonly bold?: boolean | null;
  readonly black?: boolean | null;
} | null | undefined): boolean {
  if (!font) return false;
  if (font.bold === true || font.black === true) return true;
  return /bold|black|heavy|semibold/i.test(font.name ?? "") ||
    /bold|black|heavy|semibold/i.test(font.fallbackName ?? "");
}

/**
 * Assemble one page from its extracted parts.
 *
 * Reading order is the item stream's own order: PDF.js already emits items in stream
 * order, and re-sorting by y/x would reorder lines inside two-column tables — measured
 * on the digital scheme's answer tables, where a row's cells are emitted left to right
 * but rows come in content order.
 */
export function buildNativePage(input: {
  readonly pageNumber: number;
  readonly widthPt: number;
  readonly heightPt: number;
  readonly items: readonly {
    readonly index: number;
    readonly text: string;
    readonly bold: boolean;
    readonly x: number;
    readonly baselineY: number;
    readonly width: number;
    readonly height: number;
    readonly stream?: string;
  }[];
  readonly rules: readonly RuleCandidate[];
  readonly pictures: readonly { readonly x: number; readonly y: number; readonly width: number; readonly height: number }[];
  readonly figureMinSidePt: number;
  readonly rules_: UnderlineRules;
  readonly sectionHeadingLines?: readonly string[];
}): NativePage {
  const items: NativeItem[] = [];
  let underlined = 0;
  let bold = 0;

  for (const item of input.items) {
    const text = item.text;
    if (text.trim().length === 0) continue;

    let underline = false;
    let offsetPt: number | null = null;
    for (const rule of input.rules) {
      const verdict = underlineFor({
        rule,
        textLeft: item.x,
        baselineY: item.baselineY,
        textWidth: item.width,
        rules: input.rules_,
      });
      if (verdict.matches) {
        underline = true;
        // Keep the closest rule: a run marked by two nested rules is still one underline.
        offsetPt = offsetPt === null ? verdict.offsetPt : Math.min(offsetPt, verdict.offsetPt);
      }
    }

    if (item.bold) bold += 1;
    if (underline) underlined += 1;

    items.push({
      itemId: `i:${item.index}`,
      text,
      bold: item.bold,
      underline,
      box: {
        unit: "pdf-points",
        x: item.x,
        y: input.heightPt - (item.baselineY + item.height),
        width: Math.max(item.width, 0),
        height: item.height,
      },
      stream: item.stream ?? "page",
      underlineOffsetPt: offsetPt,
    });
  }

  const figures: NativeFigure[] = [];
  for (const [index, picture] of input.pictures.entries()) {
    if (picture.width < input.figureMinSidePt || picture.height < input.figureMinSidePt) continue;
    const box: Box = {
      unit: "pdf-points",
      x: picture.x,
      y: input.heightPt - (picture.y + picture.height),
      width: picture.width,
      height: picture.height,
    };
    // The picture's vertical centre, in the same frame as the items: a diagram sits beside
    // the line it illustrates, and a tall one reaches above that line.
    const centre: Box = { ...box, y: box.y + box.height / 2, height: 0 };
    figures.push({
      figureId: `fig-${index + 1}`,
      box,
      anchorItemId: nearestItem(items, centre),
    });
  }

  return {
    pageNumber: input.pageNumber,
    widthPt: input.widthPt,
    heightPt: input.heightPt,
    items,
    figures,
    sectionHeadingLines: [...(input.sectionHeadingLines ?? [])],
    evidence: {
      items: items.length,
      boldItems: bold,
      underlinedItems: underlined,
      figures: figures.length,
      ruleCandidates: input.rules.length,
    },
  };
}

/**
 * The item a picture's placeholder belongs next to.
 *
 * The item whose vertical band contains the picture's top edge, else the closest one within
 * one item-height of it. A wider search would attach a small stamp in the header to whatever
 * line happened to be nearest, which is how a placeholder ends up in the middle of a
 * question it has nothing to do with.
 */
function nearestItem(items: readonly NativeItem[], picture: Box): string | null {
  // Both boxes are already top-left page points, so the comparison is frame-consistent:
  // `picture.y` is the picture's TOP edge, and an item's band is its own top and bottom.
  let best: { itemId: string; distance: number; height: number } | null = null;
  for (const item of items) {
    const insideBand = item.box.y <= picture.y && picture.y <= item.box.y + item.box.height;
    const distance = insideBand ? 0 : Math.abs(item.box.y - picture.y);
    const height = Math.max(item.box.height, 1);
    if (!best || distance < best.distance) best = { itemId: item.itemId, distance, height };
  }
  if (!best) return null;
  return best.distance <= best.height ? best.itemId : null;
}

/** Union of several boxes, in the frame they already share. */
export function unionBoxes(boxes: readonly Box[]): Box | null {
  if (boxes.length === 0) return null;
  const first = boxes[0]!;
  let minX = first.x;
  let minY = first.y;
  let maxX = first.x + first.width;
  let maxY = first.y + first.height;
  for (const box of boxes.slice(1)) {
    minX = Math.min(minX, box.x);
    minY = Math.min(minY, box.y);
    maxX = Math.max(maxX, box.x + box.width);
    maxY = Math.max(maxY, box.y + box.height);
  }
  return {
    unit: first.unit,
    x: minX,
    y: minY,
    width: Math.max(maxX - minX, Number.EPSILON),
    height: Math.max(maxY - minY, Number.EPSILON),
  };
}

/** True when a box has no area, which no real block should. */
export function isEmptyBox(box: Box): boolean {
  return box.width <= 0 || box.height <= 0;
}
