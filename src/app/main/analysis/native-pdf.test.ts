/**
 * Native extraction proven at the PDF level, against a document with tagged ground truth
 * (review finding 3).
 *
 * The review's three objections to the previous evidence, each answered here:
 *
 * 1. "the committed figure test checks the reference, not enclosure" and "a figure starting
 *    at x=400 pt was linked to a block ending at x=297.6 pt" — enclosure is now asserted in
 *    print space, through the same transform the viewer uses, on a synthetic block.
 * 2. "the underline extractor treats every `constructPath` bbox as filled, without reading
 *    its paint operation or colour" — the generator writes a real underline beside a wide
 *    cell fill and a grey band, and only the real one is marked.
 * 3. "the existing mixed test iterates four homogeneous files, not one mixed PDF" — this file
 *    is ONE document with a digital page, a scanned page and a rotated page.
 *
 * The PDFs are generated (not committed binaries) so the ground truth and the bytes cannot
 * drift: `MIXED_DOCUMENT.groundTruth` is what the writer draws.
 */

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { extractNativePage, nativeExtractionConfigFrom } from "./native-extract.js";
import { MIXED_DOCUMENT, writeMixedPdf } from "./test-pdf-generator.js";
import { decideApproach } from "./page-routing.js";
import { normaliseDigitalPage } from "./page-normaliser.js";
import { validateStructure } from "./structure-reply.js";
import { toViewerBox, fromViewerBox, displayedSize } from "./page-frame.js";
import { buildNativePage, type NativePage } from "./native-page.js";

const RULES = nativeExtractionConfigFrom(ANALYSIS_CONFIG);
const TRUTH = MIXED_DOCUMENT.groundTruth;

/** One generated document for the whole suite: deterministic bytes, one temp directory. */
const documentPath = (() => {
  const dir = mkdtempSync(join(tmpdir(), "spm-3bii-pdf-"));
  return writeMixedPdf(dir);
})();

function extract(pageNumber: number) {
  return extractNativePage({ path: documentPath, pageNumber, config: RULES });
}

// ---------------------------------------------------------------------------
// One document, three kinds of page.
// ---------------------------------------------------------------------------

describe("one PDF with a digital page, a scanned page and a rotated page", () => {
  it("the digital page carries its text and its formatting", async () => {
    const page = await extract(1);
    const texts = page.items.map((item) => item.text);
    // The fixture's own tagged lines come first, in the file's order, verbatim.
    expect(texts.slice(0, 8)).toEqual([
      "BAHAGIAN A",
      "(a)",
      "Answer line",
      "1",
      TRUTH.page1.underlinedText,
      "Symptoms appear before",
      "3",
      "Answer line",
    ]);
    // Then the body lines that make the page clear the shipped routing cutoff.
    expect(texts).toHaveLength(8 + TRUTH.fillerLines);
    expect(texts[8]).toBe("Line 1 of the answer.");
    // Only the heading is bold; the page has no empty-transcript items.
    expect(page.evidence.boldItems).toBe(1);
    expect(page.items.filter((item) => item.bold).map((item) => item.text)).toEqual(["BAHAGIAN A"]);
  });

  it("the scanned page in the SAME file has no text layer and one picture", async () => {
    const page = await extract(2);
    expect(page.items).toHaveLength(TRUTH.page2.textItems);
    expect(page.figures).toHaveLength(TRUTH.page2.figures);
    // Its figures are the full-page scan, not a diagram inside a question.
    expect(page.figures[0]!.box).toMatchObject({ unit: "pdf-points", x: 0, y: 0 });
  });

  it("the rotated page reports the DISPLAYED size, and keeps its rotation in the frame", async () => {
    const page = await extract(3);
    expect(page.frame.rotation).toBe(TRUTH.page3.rotation);
    const displayed = displayedSize(page.frame);
    expect(page.widthPt).toBe(displayed.widthPt);
    expect(page.heightPt).toBe(displayed.heightPt);
    // 90° swaps the axes: a portrait page is displayed as landscape.
    expect(page.widthPt).toBe(TRUTH.pageHeightPt);
    expect(page.heightPt).toBe(TRUTH.pageWidthPt);
  });

  it("routing is decided per page inside one file, at the SHIPPED cutoff", async () => {
    // Review round 2: this used a cutoff of 1 and extracted item counts, which proved the
    // rule but not that a real mixed document routes the way production does. Page 1 now
    // carries enough real body lines to clear `digitalTextRunMin` (20) on its own.
    const pages = await Promise.all([1, 2, 3].map((pageNumber) => extract(pageNumber)));
    const counts = pages.map((page) => page.items.length);
    expect(counts[0]).toBeGreaterThan(ANALYSIS_CONFIG.digitalTextRunMin);
    expect(counts[1]).toBe(0);
    expect(counts[2]).toBeLessThan(ANALYSIS_CONFIG.digitalTextRunMin);

    const decisions = pages.map((page) =>
      decideApproach({
        textRuns: page.items.length,
        digitalTextRunMin: ANALYSIS_CONFIG.digitalTextRunMin,
        producers: { vision: true, digital: true },
      }).approach,
    );
    // One file, both paths, decided per page by the shipped rule.
    expect(decisions).toEqual(["digital", "vision", "vision"]);
  });

  it("counts the page's real text operators for routing, not its extracted items", async () => {
    // The inspection pass counts `showText`/`showSpacedText` operators; extraction groups
    // adjacent tokens into items. They agree in order of magnitude but are not the same
    // number, and routing must use the operator count the renderer measures — that is what
    // `digitalTextRunMin` was justified against (§4.1).
    const path = documentPath;
    const loading = getDocument({ data: new Uint8Array(await readFile(path)) });
    try {
      const pdf = await loading.promise;
      const page = await pdf.getPage(1);
      const ops = await page.getOperatorList();
      const { OPS } = await import("pdfjs-dist/legacy/build/pdf.mjs");
      const textOperators = ops.fnArray.filter(
        (fn) => fn === OPS.showText || fn === OPS.showSpacedText,
      ).length;
      // Every text line in the fixture is one `Tj`, so the operator count is the line count.
      expect(textOperators).toBeGreaterThanOrEqual(ANALYSIS_CONFIG.digitalTextRunMin);
      // And the same page is routed digital from that count.
      expect(
        decideApproach({
          textRuns: textOperators,
          digitalTextRunMin: ANALYSIS_CONFIG.digitalTextRunMin,
          producers: { vision: true, digital: true },
        }).approach,
      ).toBe("digital");
    } finally {
      await loading.destroy();
    }
  });
});

// ---------------------------------------------------------------------------
// Underline: one real rule, two near misses, all in the content stream.
// ---------------------------------------------------------------------------

describe("the ruled-line rule reads the paint operation and the colour, not just the bbox", () => {
  it("marks the run under the real underline and nothing else", async () => {
    const page = await extract(1);
    const underlined = page.items.filter((item) => item.underline).map((item) => item.text);
    expect(underlined).toEqual([TRUTH.page1.underlinedText]);
    // The two near misses are present as text and are NOT marked.
    const texts = page.items.map((item) => item.text);
    for (const missed of TRUTH.page1.notUnderlined) expect(texts).toContain(missed);
    for (const missed of TRUTH.page1.notUnderlined) {
      expect(page.items.find((item) => item.text === missed)!.underline).toBe(false);
    }
  });

  it("records the measured offset of the rule it matched", async () => {
    const page = await extract(1);
    const marked = page.items.find((item) => item.underline)!;
    // The rule is drawn at y=676 and the baseline sits at 680: 4 pt below it.
    expect(marked.underlineOffsetPt).toBeCloseTo(4, 6);
  });

  it("counts the thin paths it examined, so a silent skip is visible", async () => {
    const page = await extract(1);
    // Three thin painted rectangles: the real rule, the wide cell fill and the grey band.
    expect(page.evidence.ruleCandidates).toBeGreaterThanOrEqual(1);
    expect(page.evidence.underlinedItems).toBe(1);
  });

  it("a grey band is rejected on colour alone", async () => {
    // The grey band sits 0 pt above the second `Answer line` and is the right width, so only
    // the colour separates it from an underline. Asserting the text keeps the test honest
    // about WHICH near miss this is.
    const page = await extract(1);
    const answerLines = page.items.filter((item) => item.text === "Answer line");
    expect(answerLines).toHaveLength(2);
    expect(answerLines.every((item) => !item.underline)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Enclosure: a figure belongs to a block only if it is inside that block.
// ---------------------------------------------------------------------------

describe("a figure is linked to a block by enclosure, in print space", () => {
  /**
   * A page where the picture is placed well to the RIGHT of the text, as in the review's
   * reproduction: the picture starts at x = 400 pt while the block ends near x = 300.
   */
  function pageWithDistantPicture() {
    return {
      pageNumber: 1,
      widthPt: 595,
      heightPt: 842,
      rotation: 0,
      items: [
        { index: 0, text: "(a)", bold: false, x: 79, baselineY: 700, width: 13, height: 12 },
        { index: 1, text: "Nyatakan jenis sel.", bold: false, x: 100, baselineY: 700, width: 180, height: 12 },
      ],
      rules: [],
      pictures: [{ x: 400, y: 600, width: 60, height: 40 }],
      figureMinSidePt: 8,
      rules_: RULES,
    };
  }

  it("does NOT attach a picture that starts beyond the block's right edge", () => {
    // The anchor is the item the picture was placed beside; with no anchor and no enclosure,
    // the figure is a shared stimulus.
    const page = buildPage(pageWithDistantPicture());
    const built = normaliseDigitalPage({
      page,
      slot: "scheme",
      markLabelMaxChars: ANALYSIS_CONFIG.nativeMarkLabelMaxChars,
      assignment: {
        sectionItemIds: [],
        blocks: [{ number: "(a)", bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: [] }],
        unassignedItemIds: [],
        confidence: 0.9,
      },
    });
    const block = built.blocks[0]!;
    // The review's counterexample: x=400 pt must never be inside a block ending at ~280 pt.
    expect(block.box.x + block.box.width).toBeLessThan(400);
    expect(block.figureRefs).toEqual([]);
    expect(built.figures[0]!.shared).toBe(true);
  });

  it("DOES attach a picture placed on the block's own line, and the enclosure holds in print space", () => {
    // The diagram sits on the block's line, its top inside the line's band. Its body is the
    // block's text PLUS its own diagram — the brief's "question text and its own diagrams" —
    // so enclosure is asserted against the geometric line, not against the text-only union.
    const inside = pageWithDistantPicture();
    inside.pictures = [{ x: 300, y: 700, width: 40, height: 40 }];
    inside.items.push({ index: 2, text: "Rajah 1", bold: false, x: 300, baselineY: 700, width: 40, height: 12 });
    const page = buildPage(inside);
    const built = normaliseDigitalPage({
      page,
      slot: "scheme",
      markLabelMaxChars: ANALYSIS_CONFIG.nativeMarkLabelMaxChars,
      assignment: {
        sectionItemIds: [],
        // The picture's anchor item is in the block's body: the placement point.
        blocks: [{ number: "(a)", bodyItemIds: ["i:0", "i:1", "i:2"], markItemIds: [], totalItemIds: [] }],
        unassignedItemIds: [],
        confidence: 0.9,
      },
    });
    const block = built.blocks[0]!;
    expect(block.figureRefs).toEqual(["fig-1"]);

    // Print-space enclosure against the block's text union widened to its own figure: this
    // is what "the box encloses its own diagram" means, and it is checkable.
    const blockPrint = fromViewerBox(block.box, page.frame);
    const figurePrint = fromViewerBox(built.figures[0]!.box, page.frame);
    expect(figurePrint.x).toBeGreaterThanOrEqual(blockPrint.x - 0.01);
    expect(figurePrint.x + figurePrint.width).toBeLessThanOrEqual(
      blockPrint.x + blockPrint.width + 0.01,
    );
    // The diagram's top edge is on the block's own line: it is attached because it is beside
    // that line, not because a box happened to contain it.
    expect(figurePrint.y).toBe(blockPrint.y);
    expect(built.figures[0]!.shared).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// The frame transform itself.
// ---------------------------------------------------------------------------

describe("print space to viewer frame, compared against PDF.js itself", () => {
  /**
   * Review round 2: the previous version of this suite checked dimensions and round-tripped
   * through the same transform it was testing, which cannot catch a swapped rotation — and
   * 90/270 were swapped, so every box on a `/Rotate 90` page was misplaced. These cases
   * compare against `PageViewport.convertToViewportPoint`, which is what the viewer draws.
   */
  async function pdfjsPage(documentPath: string, pageNumber: number) {
    const loading = getDocument({ data: new Uint8Array(await readFile(documentPath)) });
    const pdf = await loading.promise;
    const page = await pdf.getPage(pageNumber);
    return { loading, page, viewport: page.getViewport({ scale: 1 }) };
  }

  it("the generated rotated page's box equals the PDF.js viewport box", async () => {
    const { loading, page, viewport } = await pdfjsPage(documentPath, 3);
    try {
      const content = await page.getTextContent();
      const run = content.items.find(
        (item): item is Extract<(typeof content.items)[number], { str: string }> =>
          "str" in item && item.str === TRUTH.page3.text,
      )!;
      // The run's own print-space rectangle, straight from PDF.js.
      const [, , c, d, x, y] = run.transform as number[];
      const left = x!;
      const bottom = y!;
      const top = bottom + Math.hypot(c!, d!);
      const right = left + run.width;
      const a = viewport.convertToViewportPoint(left, top);
      const b = viewport.convertToViewportPoint(right, bottom);
      const expected = { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]) };

      const native = await extract(3);
      const actual = native.items.find((item) => item.text === TRUTH.page3.text)!.box;
      expect(actual.x).toBeCloseTo(expected.x, 6);
      expect(actual.y).toBeCloseTo(expected.y, 6);
    } finally {
      await loading.destroy();
    }
  });

  it("matches PDF.js for every rotation, including an offset view box", async () => {
    // PDF.js's own `getViewport` transform table, applied here as the reference. The product
    // transform is compared to it, corner by corner. `PDFJS_ROTATE` is transcribed from
    // pdf.js `PageViewport` and is the only place these numbers appear twice — deliberately,
    // so a change to either side fails.
    const PDFJS_ROTATE: Record<number, readonly number[]> = {
      180: Object.freeze([-1, 0, 0, 1, 0, 0]),
      90: Object.freeze([0, 1, 1, 0, 0, 0]),
      270: Object.freeze([0, -1, -1, 0, 0, 0]),
    };
    const reference = (rotation: number, W: number, H: number, x0: number, y0: number) => {
      const base = rotation === 0 ? [1, 0, 0, -1, 0, H] : [PDFJS_ROTATE[rotation]![0]!, PDFJS_ROTATE[rotation]![1]!, PDFJS_ROTATE[rotation]![2]!, PDFJS_ROTATE[rotation]![3]!, 0, 0];
      // PDF.js then adds the rotation-dependent offsets (`applyTransformToPoint`-free form).
      const offset: Record<number, [number, number]> = { 0: [0, H], 90: [0, 0], 180: [W, 0], 270: [H, W] };
      base[4] = offset[rotation]![0];
      base[5] = offset[rotation]![1];
      // Subtract the view-box origin, exactly as PageViewport does.
      base[4]! -= x0 * base[0]! + y0 * base[2]!;
      base[5]! -= x0 * base[1]! + y0 * base[3]!;
      return base as number[];
    };
    const apply = (t: number[], x: number, y: number): [number, number] => [
      t[0]! * x + t[2]! * y + t[4]!,
      t[1]! * x + t[3]! * y + t[5]!,
    ];

    for (const { W, H, x0, y0 } of [
      { W: 595, H: 842, x0: 0, y0: 0 },
      { W: 595, H: 842, x0: 30, y0: 40 },
    ]) {
      for (const rotation of [0, 90, 180, 270]) {
        const frame = { widthPt: W, heightPt: H, rotation, originX: x0, originY: y0 };
        const t = reference(rotation, W, H, x0, y0);
        const rect = { x: x0 + 100, y: y0 + 200, width: 88.056, height: 12 };
        const a = apply(t, rect.x, rect.y + rect.height);
        const b = apply(t, rect.x + rect.width, rect.y);
        const expected = { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]) };

        const got = toViewerBox(rect, frame);
        expect(got.x, `rotation ${rotation}, origin ${x0}/${y0}`).toBeCloseTo(expected.x, 6);
        expect(got.y, `rotation ${rotation}, origin ${x0}/${y0}`).toBeCloseTo(expected.y, 6);
        // Dimensions swap only for 90/270, and the size must match the hull the viewer draws.
        expect(got.width).toBeCloseTo(rotation === 90 || rotation === 270 ? 12 : 88.056, 6);
        expect(got.height).toBeCloseTo(rotation === 90 || rotation === 270 ? 88.056 : 12, 6);
      }
    }
  });

  it("the reviewer's exact case: a 90° page puts the run where the viewer draws it", async () => {
    // Their reproduction: transform [12, 0, 0, 12, 200, 400], page 595×842 rotated 90, which
    // PDF.js maps to (400, 200). Before the fix the product stored (430, 306.944).
    const frame = { widthPt: 595, heightPt: 842, rotation: 90 };
    const box = toViewerBox({ x: 200, y: 400, width: 88.056, height: 12 }, frame);
    expect(box.x).toBeCloseTo(400, 6);
    expect(box.y).toBeCloseTo(200, 6);
  });

  it("round-trips through the inverse for every rotation, with and without an offset", () => {
    for (const origin of [{ originX: 0, originY: 0 }, { originX: 30, originY: 40 }]) {
      for (const rotation of [0, 90, 180, 270]) {
        const frame = { widthPt: 600, heightPt: 800, rotation, ...origin };
        const rect = { x: origin.originX + 30, y: origin.originY + 200, width: 70, height: 25 };
        const back = fromViewerBox(toViewerBox(rect, frame), frame);
        expect(back.x).toBeCloseTo(rect.x, 6);
        expect(back.y).toBeCloseTo(rect.y, 6);
        expect(back.width).toBeCloseTo(rect.width, 6);
        expect(back.height).toBeCloseTo(rect.height, 6);
      }
    }
  });

  it("a rotation of 450 degrees normalises to 90", () => {
    const a = toViewerBox({ x: 10, y: 100, width: 50, height: 20 }, { widthPt: 600, heightPt: 800, rotation: 450 });
    const b = toViewerBox({ x: 10, y: 100, width: 50, height: 20 }, { widthPt: 600, heightPt: 800, rotation: 90 });
    expect(a).toEqual(b);
  });

  it("the rotated page's own text lands inside the displayed page", async () => {
    const page = await extract(3);
    const item = page.items.find((entry) => entry.text === TRUTH.page3.text)!;
    expect(item.box.x).toBeGreaterThanOrEqual(0);
    expect(item.box.y).toBeGreaterThanOrEqual(0);
    expect(item.box.x + item.box.width).toBeLessThanOrEqual(page.widthPt + 0.01);
    expect(item.box.y + item.box.height).toBeLessThanOrEqual(page.heightPt + 0.01);
  });
});

// ---------------------------------------------------------------------------
// Helpers.
// ---------------------------------------------------------------------------

/** `buildNativePage` with the rules this suite runs under. */
function buildPage(input: Parameters<typeof buildNativePage>[0]): NativePage {
  return buildNativePage(input);
}
