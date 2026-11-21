/**
 * One normaliser, two producers, one shape (owner §1, contract §3.3).
 *
 * What is asserted here is the property the gate exists for: a page from the digital path
 * and a page from the vision path come out in the **same** shape, with the frame of their
 * boxes named, and neither path can inherit the other's units. Plus the two source-faithful
 * promises of the digital path: text comes from the file, and a block's box is measured
 * from its own items.
 */

import { describe, expect, it } from "vitest";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { nativeExtractionConfigFrom } from "./native-extract.js";
import { buildNativePage, type NativePage } from "./native-page.js";
import { normaliseDigitalPage, normaliseVisionPage } from "./page-normaliser.js";
import type { NormalisedPageContent } from "./page-validation.js";
import type { StructureAssignment } from "./structure-reply.js";

const RULES = nativeExtractionConfigFrom(ANALYSIS_CONFIG);

/** A two-block digital page: `(a)` with a bold term, `(b)` with an underlined one. */
function digitalPage(): NativePage {
  return buildNativePage({
    pageNumber: 2,
    widthPt: 595.32,
    heightPt: 953.92,
    items: [
      { index: 0, text: "SOALAN 1", bold: true, x: 72, baselineY: 800, width: 60, height: 12 },
      { index: 1, text: "(a)", bold: false, x: 79, baselineY: 760, width: 13, height: 12 },
      { index: 2, text: "Dapat menyatakan", bold: false, x: 133, baselineY: 760, width: 90, height: 12 },
      { index: 3, text: "dua", bold: true, x: 226, baselineY: 760, width: 19, height: 12 },
      { index: 4, text: "fungsi.", bold: false, x: 248, baselineY: 760, width: 40, height: 12 },
      { index: 5, text: "2", bold: false, x: 533, baselineY: 760, width: 6, height: 12 },
      { index: 6, text: "(b)", bold: false, x: 79, baselineY: 700, width: 13, height: 12 },
      { index: 7, text: "Causes sickle cell anemia", bold: false, x: 174, baselineY: 700, width: 123.6, height: 12 },
      { index: 8, text: "1", bold: false, x: 482, baselineY: 700, width: 6, height: 12 },
      // A placement after the last character of the line, as a real document emits it.
      { index: 9, text: "", bold: false, x: 444, baselineY: 700, width: 0, height: 12 },
    ],
    rules: [{ x: 167, y: 696.3, width: 139, height: 0.48, paint: "fill", colour: "#000000" }],
    // A diagram beside the `(b)` line: 40 pt tall, centred on that line's band, placed at
    // the same point in the stream where the line ends (index 9).
    pictures: [{ x: 400, y: 686, width: 60, height: 40 }],
    figureMinSidePt: ANALYSIS_CONFIG.nativeFigureMinSidePt,
    rules_: RULES,
  });
}

const ASSIGNMENT: StructureAssignment = {
  sectionItemIds: ["i:0"],
  blocks: [
    { number: "(a)", bodyItemIds: ["i:1", "i:2", "i:3", "i:4"], markItemIds: ["i:5"], totalItemIds: [] },
    // `(b)`'s body is the run and the figure sits inside it, so the figure is its own.
    { number: "(b)", bodyItemIds: ["i:6", "i:7"], markItemIds: ["i:8"], totalItemIds: ["i:8"] },
  ],
  unassignedItemIds: [],
  confidence: 0.9,
};

/** A vision page, in the shape the vision validator produces. */
function visionContent(): NormalisedPageContent {
  return {
    transcript: "1(a) State the type of cell. <figure id=\"fig-1\"/>",
    sectionHeading: "Section A",
    confidence: 0.95,
    blocks: [
      {
        number: "1(a)",
        box: { x: 0.05, y: 0.1, width: 0.9, height: 0.2 },
        children: [],
        observations: [{ observationId: "obs:q:01:1", role: "question_allocation", label: "[2 marks]", value: 2 }],
        stimulusRefs: ["stim-1"],
        figureRefs: ["fig-1"],
      },
    ],
    figures: [
      {
        figureId: "fig-1",
        box: { x: 0.2, y: 0.3, width: 0.4, height: 0.3 },
        caption: null,
        shared: false,
      },
    ],
  };
}

describe("both producers produce the same shape", () => {
  it("the digital page has every field the vision page has", () => {
    const digital = normaliseDigitalPage({ page: digitalPage(), assignment: ASSIGNMENT, slot: "scheme", markLabelMaxChars: 24 });
    const vision = normaliseVisionPage(visionContent(), []);

    expect(Object.keys(digital).sort()).toEqual(Object.keys(vision).sort());
    expect(Object.keys(digital.blocks[0]!).sort()).toEqual(Object.keys(vision.blocks[0]!).sort());
    expect(Object.keys(digital.figures[0]!).sort()).toEqual(Object.keys(vision.figures[0]!).sort());
  });

  it("each box names its own frame, and neither path inherits the other's", () => {
    const digital = normaliseDigitalPage({ page: digitalPage(), assignment: ASSIGNMENT, slot: "scheme", markLabelMaxChars: 24 });
    const vision = normaliseVisionPage(visionContent(), []);
    for (const block of digital.blocks) expect(block.box.unit).toBe("pdf-points");
    for (const figure of digital.figures) expect(figure.box.unit).toBe("pdf-points");
    for (const block of vision.blocks) expect(block.box.unit).toBe("normalised");
    for (const figure of vision.figures) expect(figure.box.unit).toBe("normalised");
  });
});

describe("the digital page is built from the file, not described", () => {
  const page = normaliseDigitalPage({ page: digitalPage(), assignment: ASSIGNMENT, slot: "scheme", markLabelMaxChars: 24 });

  it("keeps the file's text in order, with the file's own formatting markers", () => {
    expect(page.transcript.split("\n")).toEqual([
      "<b>SOALAN 1</b>",
      "(a)",
      "Dapat menyatakan",
      "<b>dua</b>",
      "fungsi.",
      "2",
      // The picture sits beside `(b)`'s line, so its placeholder leads that line's text.
      "<figure id=\"fig-1\"/>",
      "(b)",
      "<u>Causes sickle cell anemia</u>",
      "1",
    ]);
  });

  it("measures a block's box from its own items, in page points", () => {
    const block = page.blocks[0]!;
    // Items (a)…fungsi. span x 79→288, one 12 pt line on baseline 760 in a 953.92 pt page.
    expect(block.box).toMatchObject({
      unit: "pdf-points",
      x: 79,
      y: 953.92 - 772,
      width: Math.max(13 + 79, 133 + 90, 226 + 19, 248 + 40) - 79,
      height: 12,
    });
  });

  it("groups roman and alphabetic children under their parent, never as units", () => {
    expect(page.blocks.map((block) => block.number)).toEqual(["(a)", "(b)"]);
    // `(a)` sees the `(a)` label as its own number, not as a child of itself.
    expect(page.blocks[0]!.children).toEqual([]);
  });

  it("keeps a block's own text, so later re-derivation needs no model call", () => {
    expect(page.blocks[0]!.text).toContain("Dapat menyatakan dua fungsi.");
  });

  it("records the printed marks as observed numbers, with no invented role", () => {
    const observation = page.blocks[0]!.observations[0]!;
    expect(observation).toEqual({ observationId: "obs:i:5", role: "criterion", label: "2", value: 2 });
  });

  it("attaches a figure to the block that encloses it, and marks the rest shared", () => {
    expect(page.blocks[1]!.figureRefs).toEqual(["fig-1"]);
    expect(page.figures[0]).toMatchObject({ figureId: "fig-1", shared: false });
  });

  it("reads the section heading from the items the structure call named", () => {
    expect(page.sectionHeading).toBe("SOALAN 1");
  });

  it("reports confidence 1 for a page read from the file", () => {
    // Not a model's self-report: the file was read exactly. The structure call's own
    // confidence is its own number and is not blended into this one.
    expect(page.confidence).toBe(1);
  });

  it("produces no blocks and no flags when the structure call gave none", () => {
    const bare = normaliseDigitalPage({ page: digitalPage(), assignment: null, slot: "scheme", markLabelMaxChars: 24 });
    expect(bare.blocks).toHaveLength(0);
    // The transcript is still the file's own: nothing was invented and nothing was lost.
    expect(bare.transcript).toContain("Dapat menyatakan");
    expect(bare.flags).toEqual([]);
  });

  it("is deterministic: the same page and assignment give the same result", () => {
    const again = normaliseDigitalPage({ page: digitalPage(), assignment: ASSIGNMENT, slot: "scheme", markLabelMaxChars: 24 });
    expect(again).toEqual(page);
  });
});

describe("a shared stimulus stays outside every block", () => {
  it("a figure outside the body box is reported shared and referenced by no block", () => {
    const page = buildNativePage({
      pageNumber: 1,
      widthPt: 600,
      heightPt: 800,
      items: [
        { index: 0, text: "(a)", bold: false, x: 80, baselineY: 700, width: 14, height: 12 },
        { index: 1, text: "Nyatakan", bold: false, x: 100, baselineY: 700, width: 60, height: 12 },
      ],
      rules: [],
      // Far below the block: a stimulus shared with the next sub-part.
      pictures: [{ x: 100, y: 200, width: 200, height: 150 }],
      figureMinSidePt: ANALYSIS_CONFIG.nativeFigureMinSidePt,
      rules_: RULES,
    });
    const normalised = normaliseDigitalPage({
      page,
      assignment: {
        sectionItemIds: [],
        blocks: [{ number: "(a)", bodyItemIds: ["i:0", "i:1"], markItemIds: [], totalItemIds: [] }],
        unassignedItemIds: [],
        confidence: 0.9,
      },
      slot: "scheme",
      markLabelMaxChars: 24,
    });
    expect(normalised.blocks[0]!.figureRefs).toEqual([]);
    expect(normalised.figures[0]!.shared).toBe(true);
  });
});
