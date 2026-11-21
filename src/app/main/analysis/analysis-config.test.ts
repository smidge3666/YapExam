/**
 * The config module reaches the page Task (review round 3).
 *
 * The finding: `nativeMarkUnits` was defined in `analysis-config.ts` and passed by **no**
 * production path. Nothing failed, because the normaliser carried its own hardcoded copy of
 * the same list — so the shipped product used the right words by luck, the config key was
 * dead weight, and a fourth language would have been a code change after all.
 *
 * This suite pins the two properties that make that impossible to repeat:
 *
 * 1. the SHIPPED projection (`pageTaskConfigFrom`) carries every mark-related key;
 * 2. there is exactly one vocabulary in the codebase — the normaliser's default comes from
 *    the config, not from a second literal that can silently drift.
 *
 * No model, no PDF, no storage: this is a wiring test, which is what was missing.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ANALYSIS_CONFIG, pageTaskConfigFrom } from "./analysis-config.js";
import { readPrintedMark } from "./page-normaliser.js";
import { buildNativePage } from "./native-page.js";
import { nativeExtractionConfigFrom } from "./native-extract.js";

describe("the page Task receives the mark configuration the product declares", () => {
  const shipped = pageTaskConfigFrom(ANALYSIS_CONFIG);

  it("passes the mark-unit vocabulary, not just the label length", () => {
    // The exact regression: `nativeMarkUnits` was absent here, and nothing noticed.
    expect(shipped.nativeMarkUnits).toEqual(ANALYSIS_CONFIG.nativeMarkUnits);
    expect(shipped.nativeMarkLabelMaxChars).toBe(ANALYSIS_CONFIG.nativeMarkLabelMaxChars);
  });

  it("passes every key the digital normaliser reads", () => {
    // Named individually rather than spreading the object, so a new key that the task needs
    // cannot be added to the config and forgotten here.
    expect(shipped).toMatchObject({
      renderLongEdgePx: ANALYSIS_CONFIG.renderLongEdgePx,
      timeoutMs: ANALYSIS_CONFIG.timeoutMs,
      slowEndpointWarnMs: ANALYSIS_CONFIG.slowEndpointWarnMs,
      retryCap: ANALYSIS_CONFIG.retryCap,
      backoffBaseMs: ANALYSIS_CONFIG.backoffBaseMs,
      backoffMaxMs: ANALYSIS_CONFIG.backoffMaxMs,
      lowConfidenceThreshold: ANALYSIS_CONFIG.lowConfidenceThreshold,
      digitalTextRunMin: ANALYSIS_CONFIG.digitalTextRunMin,
      structureCallMaxItems: ANALYSIS_CONFIG.structureCallMaxItems,
    });
  });

  it("is a projection, not a second source of truth", () => {
    // A copy would be free to drift from the config the rest of the app reads.
    for (const value of Object.values(shipped)) {
      expect(value).toBeDefined();
    }
    expect(Object.keys(shipped).sort()).toEqual(
      [
        "backoffBaseMs",
        "backoffMaxMs",
        "digitalTextRunMin",
        "lowConfidenceThreshold",
        "nativeMarkLabelMaxChars",
        "nativeMarkUnits",
        "renderLongEdgePx",
        "retryCap",
        "slowEndpointWarnMs",
        "structureCallMaxItems",
        "timeoutMs",
      ].sort(),
    );
  });
});

describe("there is one mark-unit vocabulary in the code", () => {
  /**
   * The normaliser defaults to the config's list. The previous version held its own literal,
   * which is what let the missing wiring go unnoticed: every unit test passed against the
   * duplicate while the product passed nothing at all.
   */
  const page = buildNativePage({
    pageNumber: 1,
    widthPt: 595,
    heightPt: 842,
    items: [
      { index: 0, text: "[2 markah]", bold: false, x: 470, baselineY: 700, width: 50, height: 12 },
      { index: 1, text: "2 marks", bold: false, x: 470, baselineY: 680, width: 50, height: 12 },
      { index: 2, text: "2 ukuran", bold: false, x: 470, baselineY: 660, width: 50, height: 12 },
    ],
    rules: [],
    pictures: [],
    figureMinSidePt: ANALYSIS_CONFIG.nativeFigureMinSidePt,
    rules_: nativeExtractionConfigFrom(ANALYSIS_CONFIG),
  });

  it("a configured unit reads as a mark with no units passed at all", () => {
    expect(readPrintedMark(page.items[0]!, ANALYSIS_CONFIG.nativeMarkLabelMaxChars)).toEqual({
      itemId: "i:0",
      label: "[2 markah]",
      value: 2,
    });
    expect(readPrintedMark(page.items[1]!, ANALYSIS_CONFIG.nativeMarkLabelMaxChars)).toEqual({
      itemId: "i:1",
      label: "2 marks",
      value: 2,
    });
  });

  it("a word outside the configured vocabulary is NOT a mark", () => {
    // The same shape as `2 marks`, different word: it stays prose, which is what makes the
    // vocabulary load-bearing rather than decorative.
    expect(readPrintedMark(page.items[2]!, ANALYSIS_CONFIG.nativeMarkLabelMaxChars)).toBeNull();
  });

  it("the normaliser holds no second copy of the list", () => {
    // A source-level check, because the defect was a duplicate literal that behaved
    // identically — no behavioural test could have caught it.
    const source = readFileSync(join(process.cwd(), "src/app/main/analysis/page-normaliser.ts"), "utf8");
    expect(source).not.toMatch(/"markah"\s*,\s*"mark"\s*,\s*"marks"/u);
    expect(source).toContain("ANALYSIS_CONFIG.nativeMarkUnits");
  });
});
