import { describe, expect, it } from "vitest";
import { sameCounters } from "./viewer-counters.js";

describe("viewer metric snapshot deduplication", () => {
  it("suppresses only identical snapshots, not cancellation, cache or teardown changes", () => {
    const initial = { liveCanvases: 1, cancelledRenders: 0, cacheHitsL2: 0, queuedJobs: 1 };
    expect(sameCounters(initial, {...initial})).toBe(true);
    for (const key of Object.keys(initial) as (keyof typeof initial)[]) {
      expect(sameCounters(initial, {...initial, [key]: initial[key] + 1})).toBe(false);
    }
    expect(sameCounters(initial, {...initial, liveCanvases: 0, queuedJobs: 0})).toBe(false);
  });
});
