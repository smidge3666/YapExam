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
it("scales v4 elapsed time estimates and remaining ETA by configured Vision concurrency", () => {
  const input = { question: { pageCount: 10, pages: [1, 2, 3, 4, 5, 6, 7, 8] }, scheme: { pageCount: 4, pages: [1, 2] } };
  // 10 total pages at concurrency 4 -> ceil(10/4) = 3 waves; calls and tokens stay additive.
  expect(buildEstimate(input, true, 4)).toMatchObject({
    modelCalls: 10,
    timeMs: { p50: 3 * ESTIMATE_SAMPLE.p50Ms, p95: 3 * ESTIMATE_SAMPLE.p95Ms },
    tokens: { input: 10 * ESTIMATE_SAMPLE.inputTokensPerCall, output: 10 * ESTIMATE_SAMPLE.outputTokensPerCall },
  });
  expect(buildEstimate(input, true, 1).timeMs).toEqual({
    p50: 10 * ESTIMATE_SAMPLE.p50Ms,
    p95: 10 * ESTIMATE_SAMPLE.p95Ms,
  });
  expect(estimateRemaining({ question: 6, scheme: 2 }, { question: [100, 100], scheme: [200, 200] }, 4)).toEqual({
    remainingMs: 250,
    basis: "observed",
  });
  expect(estimateRemaining({ question: 2, scheme: 0 }, { question: [100, 100], scheme: [] }, 4)).toEqual({
    remainingMs: 100,
    basis: "observed",
  });
  expect(estimateRemaining({ question: 0, scheme: 0 }, { question: [], scheme: [] }, 4).remainingMs).toBe(0);
});
it("rounds calls up per slot while tokens follow page count", () => {
  const input = {question:{pageCount:5,pages:[1,2,3,4,5]}, scheme:{pageCount:3,pages:[1,2,3]}};
  expect(buildEstimate(input,true,2,2)).toMatchObject({modelCalls:5, tokens:buildEstimate(input).tokens,
    timeMs:{p50:3*ESTIMATE_SAMPLE.p50Ms,p95:3*ESTIMATE_SAMPLE.p95Ms}});
  expect(buildEstimate(input,false,2,2)).toEqual(buildEstimate(input));
});
