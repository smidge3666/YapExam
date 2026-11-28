/**
 * The overlay's arithmetic and its evidence rules, tested as numbers.
 *
 * Every case here corresponds to a way a box has gone, or would go, wrong:
 *
 * - a normalised box multiplied by a page width lands off the page;
 * - a points box multiplied by a page width lands off the page;
 * - a box from a superseded run paints a replaced document's geometry;
 * - a `null` safe box is "recovered" from the sources the stitcher rejected;
 * - a stale analysis keeps drawing.
 *
 * The page sizes are the REAL measured ones (contract §3.3: one document in this paper set uses
 * 544.32 × 849.16 pt and 595.32 × 953.92 pt), because a mixed-page-size paper is exactly where a
 * single assumed height produces a plausible box in the wrong place.
 */

import { describe, expect, it } from "vitest";
import type { Box } from "@shared/analysis.js";
import type { QuestionUnitView } from "@shared/question-unit.js";
import { isInsidePage, placeBox, type OverlayFrame } from "./overlay-geometry.js";
import {
  boxesByPage,
  overlayHiddenReason,
  pagesToLoad,
  replyBelongsToRun,
  type OverlayBox,
} from "./overlay-evidence.js";

// The two page sizes measured on the digital Biologi scheme.
const SHORT_PAGE: OverlayFrame = { pageWidthPt: 544.32, pageHeightPt: 849.16, scale: 1 };
const TALL_PAGE: OverlayFrame = { pageWidthPt: 595.32, pageHeightPt: 953.92, scale: 1 };

function pointsBox(x: number, y: number, width: number, height: number): Box {
  return { unit: "pdf-points", x, y, width, height };
}

function normalisedBox(x: number, y: number, width: number, height: number): Box {
  return { unit: "normalised", x, y, width, height };
}

describe("overlay geometry — a stored box names its own frame", () => {
  it("places a pdf-points box with one multiplication by the viewer scale", () => {
    // Measured on the digital scheme: a question box at (72, 96) sized 240 x 40 pt.
    const placed = placeBox(pointsBox(72, 96, 240, 40), { ...TALL_PAGE, scale: 1.25 });
    expect(placed).toEqual({ ok: true, rect: { left: 90, top: 120, width: 300, height: 50 } });
  });

  it("scales a normalised box by the page's OWN size, not a default one", () => {
    // Half the page in, a quarter of the page wide, on the TALL page.
    const box = normalisedBox(0.5, 0.25, 0.25, 0.1);
    const tall = placeBox(box, TALL_PAGE);
    const short = placeBox(box, SHORT_PAGE);
    expect(tall).toEqual({ ok: true, rect: { left: 297.66, top: 238.48, width: 148.83, height: 95.392 } });
    // The same fraction on the other page size is a DIFFERENT rectangle. A single assumed height
    // is the bug this asserts against, so the two must not agree.
    expect(short.ok && tall.ok && short.rect.top).not.toBeCloseTo(tall.ok ? tall.rect.top : -1, 3);
  });

  it("keeps a full-page normalised box inside the page it belongs to", () => {
    const page = { ...TALL_PAGE, scale: 2 };
    const placed = placeBox(normalisedBox(0, 0, 1, 1), page);
    expect(placed.ok).toBe(true);
    if (!placed.ok) return;
    expect(isInsidePage(placed.rect, page)).toBe(true);
    // And it covers the page exactly, rather than "about" the page.
    expect(placed.rect.width).toBeCloseTo(TALL_PAGE.pageWidthPt * 2, 6);
    expect(placed.rect.height).toBeCloseTo(TALL_PAGE.pageHeightPt * 2, 6);
  });

  it("refuses to draw when the page geometry is unknown, the scale is unusable, or the unit is unknown", () => {
    // Owner §33.1: a reader with no page geometry draws NOTHING. It never assumes a page size,
    // because a guessed size produces a plausible box in the wrong place.
    expect(placeBox(pointsBox(1, 2, 3, 4), null)).toEqual({ ok: false, reason: "no_page_geometry" });
    expect(placeBox(pointsBox(1, 2, 3, 4), { ...TALL_PAGE, scale: 0 })).toEqual({ ok: false, reason: "no_scale" });
    expect(placeBox(pointsBox(1, 2, 3, 4), { ...TALL_PAGE, scale: Number.NaN })).toEqual({ ok: false, reason: "no_scale" });
    expect(placeBox(pointsBox(1, 2, 3, 4), { pageWidthPt: 0, pageHeightPt: 0, scale: 1 })).toEqual({
      ok: false,
      reason: "invalid_page_size",
    });
    // A `unit` written by a newer build than this one: refused, not interpreted as points.
    const alien = { unit: "screen-px", x: 1, y: 2, width: 3, height: 4 } as unknown as Box;
    expect(placeBox(alien, TALL_PAGE)).toEqual({ ok: false, reason: "unknown_unit" });
  });

  it("NEGATIVE CONTROL: treating a normalised box as points puts it off the page", () => {
    // This is what the retracted contract §12 sentence ("the stored value is already points")
    // would have produced. A 0.3-wide normalised box drawn as 0.3 POINTS is invisible, and
    // drawing it as points at a large scale is off-page. Either way the arithmetic above is
    // load-bearing, not cosmetic.
    const normalised = normalisedBox(0.1, 0.1, 0.8, 0.8);
    const asPoints = { ...normalised, unit: "pdf-points" } as Box;
    const page = { ...TALL_PAGE, scale: 1 };
    const wrong = placeBox(asPoints, page);
    const right = placeBox(normalised, page);
    expect(wrong.ok && right.ok).toBe(true);
    if (!wrong.ok || !right.ok) return;
    // The wrong reading covers 0.8 pt of a 595 pt page: less than a pixel, i.e. "no overlay".
    expect(wrong.rect.width).toBeLessThan(1);
    // The right reading covers most of the page.
    expect(right.rect.width).toBeGreaterThan(page.pageWidthPt * 0.7);
  });
});

describe("overlay evidence — what may be drawn", () => {
  function unit(input: {
    unitId: string;
    runId?: string;
    slot?: "question" | "scheme";
    sectionTag?: string;
    identity?: "resolved" | "unresolved";
    drift?: readonly string[];
    fragments: readonly { pageNumber: number; box: Box | null }[];
  }): QuestionUnitView {
    return {
      unitId: input.unitId,
      identity: input.identity ?? "resolved",
      runId: input.runId ?? "run-1",
      slot: input.slot ?? "question",
      fragments: input.fragments.map((fragment, index) => ({
        pageAddress: `run-1/q:${String(fragment.pageNumber).padStart(2, "0")}`,
        pageKey: `q:${String(fragment.pageNumber).padStart(2, "0")}`,
        slot: input.slot ?? "question",
        pageNumber: fragment.pageNumber,
        box: fragment.box,
        sources: [{ blockIndex: index, printedNumber: input.unitId, box: pointsBox(1, 1, 2, 2) }],
        pageHeightPt: 953.92,
        text: null,
      })),
      romanChildren: [],
      marks: [],
      duplicateMarks: [],
      stimulusRefs: [],
      figureRefs: [],
      sectionTag: input.sectionTag ?? "unspecified",
      drift: (input.drift ?? []).map((kind) => ({ kind: kind as never, detail: kind })),
    };
  }

  it("gives each page its accepted boxes and no others", () => {
    const index = boxesByPage(
      [
        unit({ unitId: "1(a)", fragments: [{ pageNumber: 2, box: pointsBox(10, 20, 100, 30) }] }),
        unit({ unitId: "1(b)", fragments: [{ pageNumber: 2, box: pointsBox(10, 60, 100, 30) }] }),
        unit({ unitId: "2(a)", fragments: [{ pageNumber: 3, box: pointsBox(10, 20, 100, 30) }] }),
      ],
      { runId: "run-1", hidden: null },
    );
    expect([...index.keys()].sort()).toEqual([2, 3]);
    expect(index.get(2)!.map((box) => box.unitId)).toEqual(["1(a)", "1(b)"]);
    expect(index.get(3)!.map((box) => box.unitId)).toEqual(["2(a)"]);
  });

  it("draws NOTHING for a null safe box instead of recovering one from the sources", () => {
    // Spec §4A.27: a `null` box means the union failed the enclosure test, so the sources are
    // exactly the material that must not be enclosed. A renderer that unions them repaints the
    // rejected region — this is the assertion that forbids it.
    const index = boxesByPage(
      [unit({ unitId: "3(a)", fragments: [{ pageNumber: 4, box: null }] })],
      { runId: "run-1", hidden: null },
    );
    expect(index.size).toBe(0);
  });

  it("drops a unit from a superseded run", () => {
    const index = boxesByPage(
      [
        unit({ unitId: "1(a)", runId: "run-OLD", fragments: [{ pageNumber: 2, box: pointsBox(1, 2, 3, 4) }] }),
        unit({ unitId: "1(b)", runId: "run-1", fragments: [{ pageNumber: 2, box: pointsBox(5, 6, 7, 8) }] }),
      ],
      { runId: "run-1", hidden: null },
    );
    expect(index.get(2)!.map((box) => box.unitId)).toEqual(["1(b)"]);
  });

  it("never draws a scheme unit on the question paper", () => {
    const index = boxesByPage(
      [unit({ unitId: "1(a)", slot: "scheme", fragments: [{ pageNumber: 2, box: pointsBox(1, 2, 3, 4) }] })],
      { runId: "run-1", hidden: null },
    );
    expect(index.size).toBe(0);
  });

  it("hides everything when the analysis is stale, and orders boxes for the keyboard", () => {
    const units = [
      unit({ unitId: "1(b)", fragments: [{ pageNumber: 2, box: pointsBox(10, 60, 100, 30) }] }),
      unit({ unitId: "1(a)", fragments: [{ pageNumber: 2, box: pointsBox(10, 20, 100, 30) }] }),
    ];
    expect(boxesByPage(units, { runId: "run-1", hidden: "stale" }).size).toBe(0);
    // Reading order, not stitcher order: a tab sequence that jumps down the page is a usability
    // defect even when the boxes are right.
    const visible = boxesByPage(units, { runId: "run-1", hidden: null });
    expect(visible.get(2)!.map((box) => box.unitId)).toEqual(["1(a)", "1(b)"]);
  });

  it("binds a page reply to the run on display, and refuses a fallback from an older run", () => {
    const page = { runId: "run-OLD", pageKey: "q:02" } as never;
    // `analysis:page` falls back to an older run on purpose (contract §16g-quater). That answer is
    // readable evidence and WRONG geometry: the file may have been replaced since.
    expect(replyBelongsToRun(page, "run-1")).toBe(false);
    expect(replyBelongsToRun(page, "run-OLD")).toBe(true);
    expect(replyBelongsToRun(page, null)).toBe(false);
    expect(replyBelongsToRun(null, "run-1")).toBe(false);
  });

  it("states WHY the overlay is hidden, with the scheme viewer answered first", () => {
    expect(overlayHiddenReason({ slot: "scheme", status: "complete", hasRun: true })).toBe("scheme_viewer");
    expect(overlayHiddenReason({ slot: "question", status: "not_started", hasRun: false })).toBe("not_analysed");
    expect(overlayHiddenReason({ slot: "question", status: "stale", hasRun: true })).toBe("stale");
    // Running shows what is already committed; failures show the pages that committed.
    expect(overlayHiddenReason({ slot: "question", status: "running", hasRun: true })).toBeNull();
    expect(overlayHiddenReason({ slot: "question", status: "complete_with_failures", hasRun: true })).toBeNull();
    expect(overlayHiddenReason({ slot: "question", status: "complete", hasRun: true })).toBeNull();
  });

  it("asks only about mounted pages that could have boxes", () => {
    const index = boxesByPage(
      [
        unit({ unitId: "1(a)", fragments: [{ pageNumber: 2, box: pointsBox(1, 2, 3, 4) }] }),
        unit({ unitId: "5(a)", fragments: [{ pageNumber: 17, box: pointsBox(1, 2, 3, 4) }] }),
      ],
      { runId: "run-1", hidden: null },
    );
    expect(pagesToLoad(index, [1, 2, 3, 17, 22])).toEqual([2, 17]);
    expect(pagesToLoad(index, [1, 3])).toEqual([]);
  });

  it("keeps the section tag and drift flags on the box without reconciling anything", () => {
    const index = boxesByPage(
      [
        unit({
          unitId: "2(b)(i)",
          identity: "unresolved",
          sectionTag: "Bahagian B",
          drift: ["mark_mismatch", "section_mismatch"],
          fragments: [{ pageNumber: 7, box: pointsBox(40, 80, 300, 60) }],
        }),
      ],
      { runId: "run-1", hidden: null },
    );
    const box: OverlayBox = index.get(7)![0]!;
    expect(box.sectionTag).toBe("Bahagian B");
    expect(box.identity).toBe("unresolved");
    expect(box.drift).toEqual(["mark_mismatch", "section_mismatch"]);
  });
});
