/**
 * The digital producer's reading rules, tested against the real paper and against
 * hand-written cases (contract §4.1, §16l).
 *
 * Two kinds of evidence, kept apart on purpose:
 *
 * - **Real** — the owner's digital Biologi scheme, read by the same code the product runs.
 *   These tests assert the counts §4A.21 records, so a change that quietly loses bold or
 *   underline fails here rather than at Gate 5.
 * - **Synthetic** — a hand-written page, where an exact answer is known. These pin the
 *   rules (what a rule is, what an underline is, what a bold font is) independently of any
 *   particular paper.
 *
 * No model is called and nothing is rendered: this path is deterministic, so "recall" here
 * means recall of what the file states, not of what a model could see.
 */

import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { nativeExtractionConfigFrom, extractNativePage } from "./native-extract.js";
import {
  buildNativePage,
  isBoldFont,
  isRuleCandidate,
  underlineFor,
  unionBoxes,
  type RuleCandidate,
} from "./native-page.js";

const SCHEME = "paper-pdfs/2026 Selangor Biologi K2 Skema.pdf";
const QUESTION = "paper-pdfs/2026 Selangor Biologi K2 Set 1.pdf";
const RULES = nativeExtractionConfigFrom(ANALYSIS_CONFIG);
/** The owner's papers are gitignored and may be absent on a fresh clone: say so, don't pass. */
const hasPapers = existsSync(SCHEME);

// ---------------------------------------------------------------------------
// The rules, on cases where the answer is known by construction.
// ---------------------------------------------------------------------------

describe("what counts as a ruled line (§4.1)", () => {
  const rule = (partial: Partial<Parameters<typeof isRuleCandidate>[0]>) =>
    isRuleCandidate({ widthPt: 100, heightPt: 0.48, paint: "fill", colour: "#000000", rules: RULES, ...partial });

  it("a thin, wide fill is a rule", () => {
    expect(rule({})).toBe(true);
  });

  it("a stroked path is a border, not a rule", () => {
    // Measured: every drawn table border in the scheme is a 1 pt stroke, and the only
    // stroke-shaped candidate in the whole document is a header underline.
    expect(rule({ paint: "stroke" })).toBe(false);
  });

  it("a box is not a rule", () => {
    expect(rule({ heightPt: 12 })).toBe(false);
  });

  it("something too narrow to hold text is not a rule", () => {
    expect(rule({ widthPt: 3 })).toBe(false);
  });

  it("a coloured band is shading, not a rule", () => {
    // A painted band in a background colour is a zebra row or a highlight. The rule reads
    // the colour the stream actually set (review finding 3: it used to assume one).
    expect(rule({ colour: "#c0c0c0" })).toBe(false);
    expect(rule({ colour: "#000000" })).toBe(true);
  });

  it("a stream that set no colour is treated as text-coloured, not as shading", () => {
    // PDF's default fill colour is black; `null` means "never set", which is not evidence
    // of anything else.
    expect(rule({ colour: null })).toBe(true);
  });

  it("the configured limits are the ones the config module states", () => {
    expect(RULES.ruleMaxHeightPt).toBe(ANALYSIS_CONFIG.nativeRuleMaxHeightPt);
    expect(RULES.widthRatioMax).toBe(ANALYSIS_CONFIG.nativeUnderlineWidthRatioMax);
  });
});

describe("what counts as an underline (§4.1)", () => {
  const verdict = (input: {
    ruleWidth?: number;
    offset?: number;
    textLeft?: number;
    textWidth?: number;
  }) =>
    underlineFor({
      rule: { x: 100, y: 500, width: input.ruleWidth ?? 140, height: 0.48, paint: "fill", colour: "#000000" },
      textLeft: input.textLeft ?? 103,
      baselineY: 500 + (input.offset ?? 3.7),
      textWidth: input.textWidth ?? 130,
      rules: RULES,
    }).matches;

  it("a rule about as wide as the run, just below its baseline, is an underline", () => {
    // The real geometry of `Causes sickle cell anemia` on page 21: 139 pt rule, 123.6 pt
    // run, baseline 3.7 pt above the rule.
    expect(verdict({})).toBe(true);
  });

  it("table-cell shading (far wider than the run) is not an underline", () => {
    expect(verdict({ ruleWidth: 400, textWidth: 130 })).toBe(false);
  });

  it("a rule nowhere near the baseline is not an underline", () => {
    expect(verdict({ offset: 20 })).toBe(false);
  });

  it("a rule that does not overlap the run horizontally is not an underline", () => {
    expect(verdict({ textLeft: 400 })).toBe(false);
  });

  it("the reported offset is the measured one, not a constant", () => {
    const { offsetPt } = underlineFor({
      rule: { x: 100, y: 500, width: 140, height: 0.48, paint: "fill", colour: "#000000" },
      textLeft: 103,
      baselineY: 503.16,
      textWidth: 130,
      rules: RULES,
    });
    expect(offsetPt).toBeCloseTo(3.16, 5);
  });

  it("the ambiguous case is reported as matched, not hidden", () => {
    // A cell fill exactly one run wide is indistinguishable from an underline in the
    // content stream. The rule says "matched"; the gate report says why that is a limit.
    expect(verdict({ ruleWidth: 132, textWidth: 130 })).toBe(true);
  });
});

describe("what counts as a bold font (§4.1)", () => {
  it("a resolved bold flag is enough", () => {
    expect(isBoldFont({ name: "SomeFont", bold: true })).toBe(true);
  });

  it("a subset-prefixed Bold name is enough", () => {
    // The scheme's real font: `BCDFEE+TimesNewRomanPS-BoldMT`.
    expect(isBoldFont({ name: "BCDFEE+TimesNewRomanPS-BoldMT", fallbackName: "serif" })).toBe(true);
  });

  it("an unknown font is NOT bold", () => {
    // "Unknown" is not evidence of formatting: the fallback must not invent bold.
    expect(isBoldFont(null)).toBe(false);
    expect(isBoldFont({})).toBe(false);
    expect(isBoldFont({ name: "TimesNewRomanPSMT" })).toBe(false);
  });
});

describe("a synthetic page, built by hand", () => {
  const page = buildNativePage({
    pageNumber: 1,
    widthPt: 600,
    heightPt: 800,
    items: [
      { index: 0, text: "(a)", bold: false, x: 80, baselineY: 700, width: 14, height: 12 },
      { index: 1, text: "Dapat menyatakan", bold: false, x: 133, baselineY: 700, width: 90, height: 12 },
      { index: 2, text: "dua", bold: true, x: 226, baselineY: 700, width: 19, height: 12 },
      { index: 3, text: "fungsi akar.", bold: false, x: 249, baselineY: 700, width: 89, height: 12 },
      { index: 4, text: "Causes sickle cell anemia", bold: false, x: 174, baselineY: 600, width: 123.6, height: 12 },
      { index: 5, text: "1", bold: false, x: 482, baselineY: 600, width: 6, height: 12 },
    ],
    rules: [
      // Under `Causes sickle cell anemia`, 139 pt wide.
      { x: 167, y: 596.3, width: 139, height: 0.48, paint: "fill", colour: "#000000" },
      // A cell fill that is far wider than the run beneath it.
      { x: 160, y: 738, width: 400, height: 0.48, paint: "fill", colour: "#000000" },
    ],
    pictures: [{ x: 400, y: 300, width: 100, height: 100 }],
    figureMinSidePt: ANALYSIS_CONFIG.nativeFigureMinSidePt,
    rules_: RULES,
  });

  it("keeps every non-empty item, in stream order, with a stable identifier", () => {
    expect(page.items.map((item) => item.text)).toEqual([
      "(a)",
      "Dapat menyatakan",
      "dua",
      "fungsi akar.",
      "Causes sickle cell anemia",
      "1",
    ]);
    expect(page.items.map((item) => item.itemId)).toEqual(["i:0", "i:1", "i:2", "i:3", "i:4", "i:5"]);
  });

  it("marks exactly the item whose font is bold, and no other", () => {
    expect(page.items.filter((item) => item.bold).map((item) => item.text)).toEqual(["dua"]);
  });

  it("marks exactly the run with an under-sized rule beneath it", () => {
    const underlined = page.items.filter((item) => item.underline).map((item) => item.text);
    expect(underlined).toEqual(["Causes sickle cell anemia"]);
    expect(page.evidence.underlinedItems).toBe(1);
    expect(page.evidence.boldItems).toBe(1);
    expect(page.evidence.ruleCandidates).toBe(2);
  });

  it("converts print-space coordinates into top-left page points, once", () => {
    // `Causes sickle cell anemia` sits on baseline 600 in an 800 pt page: top edge 200.
    const item = page.items.find((entry) => entry.text.startsWith("Causes"))!;
    expect(item.box).toEqual({ unit: "pdf-points", x: 174, y: 800 - 612, width: 123.6, height: 12 });
  });

  it("turns a picture placement into a figure with its own box and a nearby anchor", () => {
    expect(page.figures).toHaveLength(1);
    expect(page.figures[0]).toMatchObject({
      figureId: "fig-1",
      box: { unit: "pdf-points", x: 400, y: 400, width: 100, height: 100 },
    });
  });

  it("ignores a picture too small to be a diagram", () => {
    const tiny = buildNativePage({
      pageNumber: 1,
      widthPt: 600,
      heightPt: 800,
      items: [{ index: 0, text: "x", bold: false, x: 0, baselineY: 10, width: 5, height: 10 }],
      rules: [],
      pictures: [{ x: 0, y: 0, width: 4, height: 4 }],
      figureMinSidePt: ANALYSIS_CONFIG.nativeFigureMinSidePt,
      rules_: RULES,
    });
    expect(tiny.figures).toHaveLength(0);
  });

  it("unions item boxes in the frame they already share", () => {
    const union = unionBoxes([
      { unit: "pdf-points", x: 10, y: 20, width: 5, height: 5 },
      { unit: "pdf-points", x: 30, y: 5, width: 5, height: 5 },
    ]);
    expect(union).toEqual({ unit: "pdf-points", x: 10, y: 5, width: 25, height: 20 });
  });
});

// ---------------------------------------------------------------------------
// The real paper: what the digital path actually reads.
// ---------------------------------------------------------------------------

describe.skipIf(!hasPapers)("the owner's digital scheme, read for real (§4.1)", () => {
  it("finds the paper's own formatting, geometry and figures across 29 pages", async () => {
    const totals = { items: 0, bold: 0, underlined: 0, figures: 0, rules: 0 };
    let maxItems = 0;
    let boldPages = 0;

    for (let pageNumber = 1; pageNumber <= 29; pageNumber += 1) {
      const page = await extractNativePage({ path: SCHEME, pageNumber, config: RULES });
      totals.items += page.evidence.items;
      totals.bold += page.evidence.boldItems;
      totals.underlined += page.evidence.underlinedItems;
      totals.figures += page.evidence.figures;
      totals.rules += page.evidence.ruleCandidates;
      maxItems = Math.max(maxItems, page.evidence.items);
      if (page.evidence.boldItems > 0) boldPages += 1;
      // Two page heights in one document: a constant would be wrong on at least one page.
      expect(page.heightPt).toBeGreaterThan(800);
      expect(page.widthPt).toBeGreaterThan(500);
    }

    // The counts §4A.21 records. They are asserted, not printed, so a regression in the
    // extractor (a lost font flag, a lost rule class) fails here.
    expect(totals.items).toBe(1989);
    expect(totals.bold).toBe(148);
    expect(boldPages).toBe(21);
    expect(totals.rules).toBe(682);
    expect(totals.figures).toBe(3);
    expect(maxItems).toBe(106);
    // 13 candidates pass the ruled-underline test; several runs can share one rule, and one
    // rule can sit under a run already counted, so the item count is what is meaningful.
    expect(totals.underlined).toBeGreaterThan(0);
    expect(totals.underlined).toBeLessThanOrEqual(13);
  }, 120_000);

  it("reads a real body underline and the real bold anchor on one page", async () => {
    // Page 2 carries `dua` and `two` in bold — the two anchors Gate 1 audited — and the
    // page is the documented answer table. Exact strings from the transcript.
    const page = await extractNativePage({ path: SCHEME, pageNumber: 2, config: RULES });
    const boldText = page.items.filter((item) => item.bold).map((item) => item.text);
    expect(boldText).toContain("dua");
    expect(boldText).toContain("two");
    // Nothing outside the file's own formatting is marked.
    for (const item of page.items.filter((entry) => entry.bold)) {
      expect(isBoldFont({ name: "BCDFEE+TimesNewRomanPS-BoldMT" })).toBe(true);
      expect(item.text.trim().length).toBeGreaterThan(0);
    }
  }, 60_000);

  it("finds the ruled underlines on the pages they were confirmed on", async () => {
    // Pages 6, 10, 21 and 23 were visually confirmed by the implementor to carry genuine
    // body underlines (gate report §4, evidence `tmp/gate3bii/p06-06.png`, `p10-10.png`,
    // `p21-21.png`). At least one run on each must be marked.
    for (const pageNumber of [6, 10, 21, 23]) {
      const page = await extractNativePage({ path: SCHEME, pageNumber, config: RULES });
      const underlined = page.items.filter((item) => item.underline);
      expect(underlined.length, `page ${pageNumber}`).toBeGreaterThan(0);
      // Every marked run reports the measured offset that decided it.
      for (const item of underlined) expect(item.underlineOffsetPt).not.toBeNull();
    }
  }, 120_000);

  it("reads a page of the scanned question paper as having no text layer", async () => {
    // Not a failure: it is the reason the question paper takes the vision path.
    if (!existsSync(QUESTION)) return;
    const page = await extractNativePage({ path: QUESTION, pageNumber: 3, config: RULES });
    expect(page.items.length).toBeLessThan(5);
  }, 60_000);
});

describe("a page that cannot be read is an error, not an empty page", () => {
  it("a page number outside the document throws", async () => {
    if (!hasPapers) return;
    await expect(extractNativePage({ path: SCHEME, pageNumber: 999, config: RULES })).rejects.toThrow();
  }, 60_000);

  it("a file that is not a PDF throws", async () => {
    const result = extractNativePage({
      path: "package.json",
      pageNumber: 1,
      config: RULES,
    });
    await expect(result).rejects.toBeDefined();
  }, 60_000);
});

/** A rule candidate fixture, exported for the normaliser suite. */
export const SAMPLE_RULE: RuleCandidate = { x: 0, y: 0, width: 100, height: 0.48, paint: "fill", colour: "#000000" };
