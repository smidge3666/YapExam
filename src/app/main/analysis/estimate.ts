import type { AnalysisEstimate, AnalysisEta, RemainingPages, PaperSlot } from "@shared/analysis.js";
export const ESTIMATE_SAMPLE = Object.freeze({
  p50Ms: 43_754,
  p95Ms: 83_630,
  inputTokensPerCall: 6_898,
  outputTokensPerCall: 1_410,
});

type Slot = { pageCount: number; pages: readonly number[] };
export function buildEstimate(input: { question: Slot; scheme: Slot }, includeStructure = false): AnalysisEstimate {
  const slot = (s: Slot) => ({ pagesTotal: s.pageCount, pagesSelected: s.pages.length });
  const modelCalls = input.question.pages.length + input.scheme.pages.length;
  // Calls and tokens are additive; the approximate elapsed time is the longer lane.
  const longestLane = Math.max(input.question.pages.length, input.scheme.pages.length);
  return {
    question: slot(input.question),
    scheme: slot(input.scheme),
    modelCalls,
    ...(includeStructure ? { structureCalls: { initial: 1, maxRepair: 1 } } : {}),
    timeMs: { p50: longestLane * ESTIMATE_SAMPLE.p50Ms, p95: longestLane * ESTIMATE_SAMPLE.p95Ms },
    tokens: {
      input: modelCalls * ESTIMATE_SAMPLE.inputTokensPerCall,
      output: modelCalls * ESTIMATE_SAMPLE.outputTokensPerCall,
    },
    cost: null,
    basis: "pages_only",
  };
}

/** Samples are elapsed non-local-blank page durations in the current uninterrupted invocation only. */
export function estimateRemaining(remaining: RemainingPages, samples: Readonly<Record<PaperSlot, readonly number[]>>): AnalysisEta {
  const combined = [...samples.question, ...samples.scheme];
  const observed = combined.length >= 2;
  const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const pace = (slot: PaperSlot) => observed ? mean(samples[slot].length ? samples[slot] : combined) : ESTIMATE_SAMPLE.p50Ms;
  return { remainingMs: Math.round(Math.max(remaining.question * pace("question"), remaining.scheme * pace("scheme"))),
    basis: observed ? "observed" : "sample" };
}
