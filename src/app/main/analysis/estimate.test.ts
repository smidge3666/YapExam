import { expect, it } from "vitest";
import { buildEstimate, estimateRemaining, ESTIMATE_SAMPLE } from "./estimate.js";
it("estimates one image call per selected physical page, before retries", () => {
  const estimate = buildEstimate({ question: { pageCount: 4, pages: [1,3] }, scheme: { pageCount: 8, pages: [5] } });
  expect(estimate).toMatchObject({ question: { pagesSelected: 2, pagesTotal: 4 }, modelCalls: 3,
    timeMs: { p50: 2*ESTIMATE_SAMPLE.p50Ms, p95: 2*ESTIMATE_SAMPLE.p95Ms },
    tokens: { input: 3*ESTIMATE_SAMPLE.inputTokensPerCall, output: 3*ESTIMATE_SAMPLE.outputTokensPerCall }, cost: null });
});
it("uses the longer remaining lane, with fresh samples after Continue", () => {
  const remaining = { question: 2, scheme: 5 };
  expect(estimateRemaining(remaining, { question: [], scheme: [] })).toEqual({ remainingMs: 5 * ESTIMATE_SAMPLE.p50Ms, basis: "sample" });
  expect(estimateRemaining(remaining, { question: [100], scheme: [300] })).toEqual({ remainingMs: 1500, basis: "observed" });
  expect(estimateRemaining({ question: 4, scheme: 0 }, { question: [100, 200], scheme: [] })).toEqual({ remainingMs: 600, basis: "observed" });
  expect(estimateRemaining({ question: 0, scheme: 0 }, { question: [], scheme: [] }).remainingMs).toBe(0);
});
it("reports structuring separately from the Vision estimate", () => {
  const input = { question: { pageCount: 4, pages: [1,3] }, scheme: { pageCount: 8, pages: [5] } };
  expect(buildEstimate(input, true)).toMatchObject({ modelCalls: 3, structureCalls: { initial: 1, maxRepair: 1 } });
  expect(buildEstimate(input).structureCalls).toBeUndefined();
});
