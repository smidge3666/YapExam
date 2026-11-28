/**
 * The pre-Start estimate (contract §9.6, §11).
 *
 * This module decides a number a user reads immediately before spending money, so the tests are
 * about the ways such a number lies: counting a narrowed selection as the whole paper, promising
 * a digital page's cheaper call while no digital producer exists, reporting an unmeasured split as
 * "all scanned", or inventing a cost.
 */

import { describe, expect, it } from "vitest";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { buildEstimate, ESTIMATE_SAMPLE, type SlotEstimateInput } from "./estimate.js";

const BOTH_PRODUCERS = { vision: true, digital: true };
const VISION_ONLY = { vision: true, digital: false };

/** A slot with `total` pages, all selected, with the given per-page operator counts. */
function slot(total: number, textRuns: ReadonlyMap<number, number>, pages?: readonly number[]): SlotEstimateInput {
  return { pageCount: total, pages: pages ?? Array.from({ length: total }, (_, index) => index + 1), textRuns };
}

/** Measured routing evidence: digital pages carry 72–290 runs, scanned pages 0–2. */
function allRuns(pages: readonly number[], runs: number): ReadonlyMap<number, number> {
  return new Map(pages.map((page) => [page, runs]));
}

describe("analysis:estimate — the numbers before Start", () => {
  it("splits a real pair: 29 scanned question pages and 29 digital scheme pages", () => {
    const questionPages = Array.from({ length: 29 }, (_, index) => index + 1);
    const estimate = buildEstimate({
      question: slot(29, allRuns(questionPages, 0)),
      scheme: slot(29, allRuns(questionPages, 95)),
      config: ANALYSIS_CONFIG,
      producers: BOTH_PRODUCERS,
    });
    expect(estimate.question).toEqual({ pagesTotal: 29, pagesSelected: 29, digital: 0, scanned: 29 });
    expect(estimate.scheme).toEqual({ pagesTotal: 29, pagesSelected: 29, digital: 29, scanned: 0 });
    expect(estimate.basis).toBe("measured");
    // Both slots cost one call per page: a digital page still makes its structure call (§11).
    expect(estimate.modelCalls).toBe(58);
    // The §11 worked example: 58 calls → p50 42.3 min, p95 80.8 min.
    expect(estimate.timeMs!.p50).toBe(58 * ESTIMATE_SAMPLE.p50Ms);
    expect(estimate.timeMs!.p95).toBe(58 * ESTIMATE_SAMPLE.p95Ms);
    expect(Math.round(estimate.timeMs!.p50 / 60_000)).toBe(42);
    expect(Math.round(estimate.timeMs!.p95 / 60_000)).toBe(81);
  });

  it("counts the SELECTED pages, never the whole paper (contract §11)", () => {
    const estimate = buildEstimate({
      question: slot(29, allRuns([1, 2, 3], 0), [1, 2, 3]),
      scheme: slot(29, allRuns([1, 2, 3], 95), [1, 2, 3]),
      config: ANALYSIS_CONFIG,
      producers: BOTH_PRODUCERS,
    });
    expect(estimate.question.pagesSelected).toBe(3);
    expect(estimate.question.pagesTotal).toBe(29);
    expect(estimate.modelCalls).toBe(6);
    expect(estimate.tokens).toEqual({ input: 6 * ESTIMATE_SAMPLE.inputTokensPerCall, output: 6 * ESTIMATE_SAMPLE.outputTokensPerCall });
  });

  it("costs every page as a model call even when it routes digital", () => {
    // The routing split changes the price per call, not the call count. A digital page is cheaper,
    // so costing it as a full image call is conservative — the honest direction to be wrong in.
    const pages = Array.from({ length: 10 }, (_, index) => index + 1);
    const digital = buildEstimate({
      question: slot(10, allRuns(pages, 200)),
      scheme: slot(10, allRuns(pages, 200)),
      config: ANALYSIS_CONFIG,
      producers: BOTH_PRODUCERS,
    });
    expect(digital.modelCalls).toBe(20);
    expect(digital.timeMs!.p50).toBe(20 * ESTIMATE_SAMPLE.p50Ms);
  });

  it("follows the SHIPPED routing rule: with no digital producer a digital page costs a vision call", () => {
    const pages = Array.from({ length: 5 }, (_, index) => index + 1);
    const estimate = buildEstimate({
      question: slot(5, allRuns(pages, 200)),
      scheme: slot(5, allRuns(pages, 200)),
      config: ANALYSIS_CONFIG,
      producers: VISION_ONLY,
    });
    // The pages carry a text layer, but the build cannot use it, so they are scanned as far as
    // the estimate is concerned. A promise of the cheap path the run would not take is a lie.
    expect(estimate.question.digital).toBe(0);
    expect(estimate.question.scanned).toBe(5);
    expect(estimate.basis).toBe("measured");
  });

  it("reports an unmeasured page as an unknown split, never as zero and never as all-scanned", () => {
    // Page 3 has no routing evidence yet: the renderer could not measure it.
    const estimate = buildEstimate({
      question: slot(3, allRuns([1, 2], 95)),
      scheme: slot(3, allRuns([1, 2, 3], 95)),
      config: ANALYSIS_CONFIG,
      producers: BOTH_PRODUCERS,
    });
    expect(estimate.question.digital).toBeNull();
    expect(estimate.question.scanned).toBeNull();
    // One gap downgrades the WHOLE estimate: a half-measured figure presented as measured is the
    // defect the `basis` field exists to prevent.
    expect(estimate.basis).toBe("pages_only");
    // The call count is still exact, because it depends only on the selection.
    expect(estimate.modelCalls).toBe(6);
  });

  it("never invents a cost", () => {
    const estimate = buildEstimate({
      question: slot(1, allRuns([1], 0)),
      scheme: slot(1, allRuns([1], 0)),
      config: ANALYSIS_CONFIG,
      producers: BOTH_PRODUCERS,
    });
    // No measured call reported pricing (contract §11, owner §15b.4).
    expect(estimate.cost).toBeNull();
  });

  it("treats an empty selection as zero calls rather than as all pages", () => {
    // The range parser refuses an empty selection, so this cannot arise from the UI — but if it
    // did, "no pages selected" must not become "every page analysed".
    const estimate = buildEstimate({
      question: slot(29, new Map(), []),
      scheme: slot(29, new Map(), []),
      config: ANALYSIS_CONFIG,
      producers: BOTH_PRODUCERS,
    });
    expect(estimate.modelCalls).toBe(0);
    expect(estimate.question.pagesSelected).toBe(0);
    expect(estimate.question.digital).toBe(0);
    expect(estimate.question.scanned).toBe(0);
  });

  it("uses the configured threshold rather than a copy of it", () => {
    const page = { count: 1, runs: 30 };
    const atDefault = buildEstimate({
      question: slot(1, new Map([[1, page.runs]])),
      scheme: slot(1, new Map()),
      config: ANALYSIS_CONFIG,
      producers: BOTH_PRODUCERS,
    });
    // 30 runs clears the shipped threshold of 20, so it is digital.
    expect(atDefault.question.digital).toBe(1);
    const withRaisedThreshold = buildEstimate({
      question: slot(1, new Map([[1, page.runs]])),
      scheme: slot(1, new Map()),
      config: { digitalTextRunMin: 40 },
      producers: BOTH_PRODUCERS,
    });
    // With a higher threshold the same page is scanned. If this module held its own copy of the
    // number, both runs would agree and the config would be decorative.
    expect(withRaisedThreshold.question.digital).toBe(0);
    expect(withRaisedThreshold.question.scanned).toBe(1);
  });
});
