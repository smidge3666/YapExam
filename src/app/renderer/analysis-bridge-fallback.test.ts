/// <reference types="node" />
import { describe, expect, it } from "vitest";
import { AnalysisBridge } from "./analysis-bridge.js";
import { PNG, page, fakeHarness, fakeRasteriser, REQUEST, settle } from "./test-support/analysis-bridge.js";

describe("the bridge's over-cap fallback (review round 5, finding 3)", () => {
  it("a fallback that FITS is accepted: one submission, at the fallback edge, one model call", async () => {
    const edges: number[] = [];
    // First submission is refused with a retry size; the second is accepted.
    const f = fakeHarness([
      () => ({ accepted: false, code: "too_large", retryLongEdgePx: 1024 }),
      () => ({ accepted: true, pageKey: "q:07", bytes: 8 }),
    ]);
    const bridge = new AnalysisBridge({
      harness: f.harness,
      // The injected rasteriser: first render 1600 px, and the fallback render is recorded.
      openRasteriser: fakeRasteriser(
        [{ at: 1, bytes: 50 }, { at: 2, bytes: 8 }],
        edges,
      ),
    });
    bridge.start();
    f.deliver(REQUEST);
    await settle();

    // Two renders: the initial and exactly one fallback.
    expect(edges).toEqual([1600, 1024]);
    // Two submissions: the refused initial and the accepted fallback.
    expect(f.submissions.map((s) => s.longEdgePx)).toEqual([1600, 1024]);
    expect(f.submissions.map((s) => s.reason)).toEqual(["initial", "fallback_after_cap"]);
    // No failure was reported.
    expect(f.failures).toEqual([]);
  });

  it("a second oversize render stops at two submissions and reports the FALLBACK phase", async () => {
    const edges: number[] = [];
    const f = fakeHarness([
      () => ({ accepted: false, code: "too_large", retryLongEdgePx: 1024 }),
      // The fallback is ALSO over the cap: terminal.
      () => ({ accepted: false, code: "too_large" }),
    ]);
    const bridge = new AnalysisBridge({
      harness: f.harness,
      openRasteriser: fakeRasteriser([{ at: 1, bytes: 50 }, { at: 2, bytes: 40 }], edges),
    });
    bridge.start();
    f.deliver(REQUEST);
    await settle();

    // Exactly two renders and two submissions: there is no third attempt.
    expect(edges).toEqual([1600, 1024]);
    expect(f.submissions).toHaveLength(2);
    // The failure is reported, and the report names the FALLBACK phase, which is the render
    // main is waiting on. Reporting "initial" here is what main's identity check rejects.
    expect(f.failures).toHaveLength(1);
    expect(f.failures[0]).toContain("phase=fallback_after_cap");
    expect(f.failures[0]).toContain("run=run-bridge");
  });

  it("a fallback RENDER failure is reported, not left to escape the queue", async () => {
    const edges: number[] = [];
    const f = fakeHarness([
      // The initial submission is over the cap, so a fallback render is attempted.
      () => ({ accepted: false, code: "too_large", retryLongEdgePx: 1024 }),
    ]);
    const bridge = new AnalysisBridge({
      harness: f.harness,
      openRasteriser: fakeRasteriser(
        [{ at: 1, bytes: 50 }, { at: 2, throws: "canvas exploded" }],
        edges,
      ),
    });
    bridge.start();
    f.deliver(REQUEST);
    await settle();

    // Only the initial submission happened: the fallback never produced bytes.
    expect(f.submissions).toHaveLength(1);
    // But the failure IS reported, as the fallback's own failure, so main settles the page
    // immediately instead of waiting out the broker's request timer.
    expect(f.failures).toHaveLength(1);
    expect(f.failures[0]).toContain("phase=fallback_after_cap");
    expect(f.failures[0]).toContain("canvas exploded");
  });

  it("an INITIAL render failure is reported with the initial phase", async () => {
    const edges: number[] = [];
    const f = fakeHarness([() => ({ accepted: true, pageKey: "q:07", bytes: 8 })]);
    const bridge = new AnalysisBridge({
      harness: f.harness,
      openRasteriser: fakeRasteriser([{ at: 1, throws: "page is encrypted" }], edges),
    });
    bridge.start();
    f.deliver(REQUEST);
    await settle();

    expect(f.submissions).toHaveLength(0);
    expect(f.failures).toHaveLength(1);
    expect(f.failures[0]).toContain("phase=initial");
  });

  it("every failure report carries the run, so a late report cannot settle another request", async () => {
    const edges: number[] = [];
    const f = fakeHarness([() => ({ accepted: false, code: "too_large", retryLongEdgePx: 1024 })]);
    const bridge = new AnalysisBridge({
      harness: f.harness,
      openRasteriser: fakeRasteriser(
        [{ at: 1, bytes: 50 }, { at: 2, throws: "boom" }],
        edges,
      ),
    });
    bridge.start();
    f.deliver({ ...REQUEST, runId: "run-identity" });
    await settle();

    expect(f.failures).toHaveLength(1);
    expect(f.failures[0]).toMatch(/run=run-identity/);
    expect(f.failures[0]).toMatch(/phase=(initial|fallback_after_cap)/);
  });
});

/** A sanity check that the media payload is a copy, never a view over a shared buffer. */
describe("the bridge never shares a buffer", () => {
  it("submits an ArrayBuffer whose length matches the rendered bytes", async () => {
    const f = fakeHarness([() => ({ accepted: true, pageKey: "q:07", bytes: 8 })]);
    const bridge = new AnalysisBridge({
      harness: f.harness,
      openRasteriser: async () => ({
        async renderPage() {
          return page(1600, 16);
        },
        dispose() {},
      }),
    });
    bridge.start();
    f.deliver(REQUEST);
    await settle();
    expect(f.submissions[0]?.bytes).toBe(16);
    expect(PNG.byteLength).toBe(8);
  });
});

// ---------------------------------------------------------------------------
// Cache freshness: a new run must re-open the PDF (review round 3).
// ---------------------------------------------------------------------------
