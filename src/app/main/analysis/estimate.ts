import type { AnalysisEstimate } from "@shared/analysis.js";
export const ESTIMATE_SAMPLE = Object.freeze({
  p50Ms: 43_754,
  p95Ms: 83_630,
  inputTokensPerCall: 6_898,
  outputTokensPerCall: 1_410,
});

type Slot = { pageCount: number; pages: readonly number[] };
export function buildEstimate(input: { question: Slot; scheme: Slot }): AnalysisEstimate {
  const slot = (s: Slot) => ({ pagesTotal: s.pageCount, pagesSelected: s.pages.length });
  const modelCalls = input.question.pages.length + input.scheme.pages.length;
  return {
    question: slot(input.question),
    scheme: slot(input.scheme),
    modelCalls,
    timeMs: { p50: modelCalls * ESTIMATE_SAMPLE.p50Ms, p95: modelCalls * ESTIMATE_SAMPLE.p95Ms },
    tokens: {
      input: modelCalls * ESTIMATE_SAMPLE.inputTokensPerCall,
      output: modelCalls * ESTIMATE_SAMPLE.outputTokensPerCall,
    },
    cost: null,
    basis: "pages_only",
  };
}
