import type { AnalysisEstimate, AnalysisEta, RemainingPages, PaperSlot } from "@shared/analysis.js";
export const ESTIMATE_SAMPLE = Object.freeze({
  p50Ms: 43_754,
  p95Ms: 83_630,
  inputTokensPerCall: 6_898,
  outputTokensPerCall: 1_410,
});

type Slot = { pageCount: number; pages: readonly number[] };
export function buildEstimate(
  input: { question: Slot; scheme: Slot },
  includeStructure = false,
  visionConcurrency?: number,
  visionPagesPerCall = 1,
): AnalysisEstimate {
  const slot = (s: Slot) => ({ pagesTotal: s.pageCount, pagesSelected: s.pages.length });
  const totalPages = input.question.pages.length + input.scheme.pages.length;
  const paired = includeStructure && visionPagesPerCall === 2;
  const modelCalls = paired ? Math.ceil(input.question.pages.length / 2) + Math.ceil(input.scheme.pages.length / 2) : totalPages;
  // Calls and tokens are additive. With a v4 shared worker pool, elapsed waves scale
  // by configured concurrency; otherwise elapsed time follows the longer sequential lane.
  const waves = includeStructure && typeof visionConcurrency === "number" && Number.isInteger(visionConcurrency) && visionConcurrency >= 1
    ? (modelCalls === 0 ? 0 : Math.ceil(modelCalls / Math.min(visionConcurrency, modelCalls)))
    : Math.ceil(Math.max(input.question.pages.length, input.scheme.pages.length) / (paired ? 2 : 1));
  return {
    question: slot(input.question),
    scheme: slot(input.scheme),
    modelCalls,
    ...(includeStructure ? { structureCalls: { initial: 1, maxRepair: 1 } } : {}),
    timeMs: { p50: waves * ESTIMATE_SAMPLE.p50Ms, p95: waves * ESTIMATE_SAMPLE.p95Ms },
    tokens: {
      input: totalPages * ESTIMATE_SAMPLE.inputTokensPerCall,
      output: totalPages * ESTIMATE_SAMPLE.outputTokensPerCall,
    },
    cost: null,
    basis: "pages_only",
  };
}

/** Samples are elapsed non-local-blank page durations in the current uninterrupted invocation only. */
export function estimateRemaining(
  remaining: RemainingPages,
  samples: Readonly<Record<PaperSlot, readonly number[]>>,
  visionConcurrency?: number,
): AnalysisEta {
  const combined = [...samples.question, ...samples.scheme];
  const observed = combined.length >= 2;
  const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const pace = (slot: PaperSlot) => observed ? mean(samples[slot].length ? samples[slot] : combined) : ESTIMATE_SAMPLE.p50Ms;
  if (typeof visionConcurrency === "number" && Number.isInteger(visionConcurrency) && visionConcurrency >= 1) {
    const totalRemaining = remaining.question + remaining.scheme;
    if (totalRemaining <= 0) return { remainingMs: 0, basis: observed ? "observed" : "sample" };
    const workMs = remaining.question * pace("question") + remaining.scheme * pace("scheme");
    return {
      remainingMs: Math.round(workMs / Math.min(visionConcurrency, totalRemaining)),
      basis: observed ? "observed" : "sample",
    };
  }
  return { remainingMs: Math.round(Math.max(remaining.question * pace("question"), remaining.scheme * pace("scheme"))),
    basis: observed ? "observed" : "sample" };
}
