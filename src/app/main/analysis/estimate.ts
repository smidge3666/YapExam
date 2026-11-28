/**
 * The pre-Start estimate (contract §9.6, §11; owner §15b.2/§15b.4).
 *
 * Two rules shape this module and neither is a preference:
 *
 * 1. **It is a pure function.** Everything it needs is passed in: the real page counts, each
 *    selected page's routing evidence, and the config. That keeps the routing threshold in
 *    `analysis-config.ts` — the one module allowed to hold it (spec §22 rule 12) — instead of a
 *    second copy here, and it makes the whole thing testable without a PDF, a Harness or a
 *    renderer.
 * 2. **It starts nothing.** No model call, no render, no Harness. It projects what is already
 *    known. The one thing it may cause is a *measurement* of a page's operator count, which is
 *    local PDF.js work in the renderer and never leaves the machine (contract §4.1).
 *
 * The measured sample it multiplies by is the Gate 1 n=31 image-call distribution already
 * recorded in contract §11. Those numbers live here, in main, for the same reason the routing
 * threshold does: the renderer must not hold a second copy of a measured constant.
 */

import type { AnalysisEstimate, SlotEstimate } from "@shared/analysis.js";
import type { AnalysisConfig } from "./analysis-config.js";
import { decideApproach, type ProducerCapabilities } from "./page-routing.js";

/**
 * The Gate 1 n=31 measured image-call sample (contract §11).
 *
 * `p50Ms` 43.754 s and `p95Ms` 83.630 s are the measured per-call duration percentiles; the
 * token figures are the medians over the same 31 calls (6 898 in, 1 410 out). They are
 * deliberately the *image* call's numbers: a digital page's structure call is cheaper, so this
 * estimate is conservative for a digital page rather than optimistic, and the Gate 5
 * measurement is what replaces it with per-path figures.
 */
export const ESTIMATE_SAMPLE = Object.freeze({
  p50Ms: 43_754,
  p95Ms: 83_630,
  inputTokensPerCall: 6_898,
  outputTokensPerCall: 1_410,
});

/** One slot's input: its real page count, its selected pages, and their routing evidence. */
export interface SlotEstimateInput {
  readonly pageCount: number;
  readonly pages: readonly number[];
  /**
   * Measured `showText` counts by page number.
   *
   * A page absent from this map has no routing evidence yet: the estimate stays honest about
   * that instead of assuming the page is scanned (which would silently inflate the figure) or
   * digital (which would silently deflate it).
   */
  readonly textRuns: ReadonlyMap<number, number>;
}

export interface EstimateInput {
  readonly question: SlotEstimateInput;
  readonly scheme: SlotEstimateInput;
  readonly config: Pick<AnalysisConfig, "digitalTextRunMin">;
  readonly producers: ProducerCapabilities;
}

/**
 * Project one slot.
 *
 * A page is counted as digital only when the SHIPPED routing rule says so, including its
 * producer-capability check: if no digital producer were installed, `decideApproach` returns
 * vision and the page is costed as a vision call. The estimate therefore cannot promise a
 * cheap path the run would not take.
 */
function estimateSlot(slot: SlotEstimateInput, config: EstimateInput["config"], producers: ProducerCapabilities): SlotEstimate {
  let digital = 0;
  let scanned = 0;
  let unmeasured = 0;
  for (const pageNumber of slot.pages) {
    const textRuns = slot.textRuns.get(pageNumber);
    if (textRuns === undefined) {
      unmeasured += 1;
      continue;
    }
    const decision = decideApproach({ textRuns, digitalTextRunMin: config.digitalTextRunMin, producers });
    if (decision.approach === "digital") digital += 1;
    else scanned += 1;
  }
  return {
    pagesTotal: slot.pageCount,
    pagesSelected: slot.pages.length,
    // Unknown is `null`, never 0: "0 digital" would be a claim, and a claim that is wrong makes
    // the call count wrong in the direction that spends money.
    digital: unmeasured > 0 ? null : digital,
    scanned: unmeasured > 0 ? null : scanned,
  };
}

/**
 * Build the estimate.
 *
 * `basis` is `"measured"` only when EVERY selected page of both slots has routing evidence. Any
 * gap downgrades the whole estimate, because a half-measured figure presented as measured is
 * the defect this field exists to prevent.
 */
export function buildEstimate(input: EstimateInput): AnalysisEstimate {
  const question = estimateSlot(input.question, input.config, input.producers);
  const scheme = estimateSlot(input.scheme, input.config, input.producers);
  const measured = question.digital !== null && scheme.digital !== null;

  // A digital page still makes one model call (a structure pass), so every selected page costs
  // one call whether or not it needs a bitmap. That is why the count is the selection size and
  // not the scanned count: the routing split changes the *price per call*, not the call count.
  const modelCalls = input.question.pages.length + input.scheme.pages.length;

  return {
    question,
    scheme,
    modelCalls,
    timeMs: {
      p50: modelCalls * ESTIMATE_SAMPLE.p50Ms,
      p95: modelCalls * ESTIMATE_SAMPLE.p95Ms,
    },
    tokens: {
      input: modelCalls * ESTIMATE_SAMPLE.inputTokensPerCall,
      output: modelCalls * ESTIMATE_SAMPLE.outputTokensPerCall,
    },
    // No measured call reported pricing (contract §11, owner §15b.4). This is a `null` literal,
    // not a computed value that could ever become a number by accident.
    cost: null,
    basis: measured ? "measured" : "pages_only",
  };
}

/** Which pages of a slot the estimate must measure before it can claim `"measured"`. */
export function pagesNeedingMeasurement(
  question: readonly number[],
  scheme: readonly number[],
): { readonly question: readonly number[]; readonly scheme: readonly number[] } {
  return { question: [...question], scheme: [...scheme] };
}
