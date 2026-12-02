import { expect, it } from "vitest";
import { buildEstimate, ESTIMATE_SAMPLE } from "./estimate.js";
it("estimates one image call per selected physical page, before retries", () => {
  const estimate = buildEstimate({ question: { pageCount: 4, pages: [1,3] }, scheme: { pageCount: 8, pages: [5] } });
  expect(estimate).toMatchObject({ question: { pagesSelected: 2, pagesTotal: 4 }, modelCalls: 3,
    timeMs: { p50: 3*ESTIMATE_SAMPLE.p50Ms }, cost: null });
});
