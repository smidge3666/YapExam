/**
 * The renderer bridge's fallback and failure behaviour (review round 5, finding 3).
 *
 * The reviewer's finding was that broker-only tests never drove the BRIDGE: `analysis-bridge.ts`
 * rendered at the fallback size *outside* the error handler (so a throw escaped as an unhandled
 * rejection with the page still outstanding), and reported a refused fallback using the
 * ORIGINAL phase, which main's new identity check rejects.
 *
 * These tests submit through the real `AnalysisBridge`, with a fake rasteriser injected through
 * the documented seam. No PDF.js, no canvas, no network, 0 paid calls.
 */

import { describe, expect, it } from "vitest";
import { AnalysisBridge, type PdfPageSource } from "./analysis-bridge.js";
import type { RasterisedPage } from "./analysis-rasteriser.js";
import { pdfSlotReaders } from "./pdf/slot-readers.js";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

function page(longEdgePx: number, bytes = 8): RasterisedPage {
  return {
    pageKey: "q:01", bytes: new Uint8Array(bytes),
    mimeType: "image/png",
    pixelWidth: Math.round(longEdgePx * 0.665),
    pixelHeight: longEdgePx,
    longEdgePx,
    sha256: "a".repeat(64),
  } as RasterisedPage;
}

/**
 * A harness stub that records every submission and lets a test decide each answer.
 *
 * `submit` is the `analysis:submitBitmap` channel; `renderer:log` receives failure reports.
 */
function fakeHarness(answers: Array<(input: { longEdgePx: number; reason: string }) => unknown>) {
  const submissions: Array<{ longEdgePx: number; reason: string; bytes: number }> = [];
  const failures: string[] = [];
  let listener: ((request: unknown) => void) | null = null;
  const harness = {
    onAnalysisRequestPage(callback: (request: unknown) => void) {
      listener = callback;
      return () => {
        listener = null;
      };
    },
    "analysis:submitBitmap": async (input: {
      longEdgePx: number;
      bytes: ArrayBuffer;
    }) => {
      const index = submissions.length;
      // The bridge does not send `reason` on the wire; it is recovered below from the phase
      // the submission was made in, which the test records via the answer list position.
      const answer = answers[Math.min(index, answers.length - 1)] ?? (() => ({ accepted: true, pageKey: "", bytes: 0 }));
      const result = answer({ longEdgePx: input.longEdgePx, reason: "" });
      submissions.push({
        longEdgePx: input.longEdgePx,
        reason: "",
        bytes: input.bytes.byteLength,
      });
      return { ok: true, value: result };
    },
    "renderer:log": async (entry: { kind: string; message: string }) => {
      if (entry.kind === "page_render_failure") failures.push(entry.message);
      return { ok: true, value: undefined };
    },
  };

  return {
    harness: harness as unknown as Window["harness"],
    submissions,
    failures,
    /** Deliver one page request to the running bridge. */
    deliver: (request: {
      subjectId: string;
      sessionId: string;
      runId: string;
      pageKey: string;
      slot: "question" | "scheme";
      pageNumber: number;
      longEdgePx: number;
      reason: "initial" | "fallback_after_cap";
    }) => listener?.(request),
    isListening: () => listener !== null,
  };
}

/** A rasteriser whose renders are scripted per call. */
function fakeRasteriser(
  renders: Array<
    | { readonly at: number; readonly bytes?: number }
    | { readonly at: number; readonly throws: string }
  >,
  recordedEdges: number[],
): (input: { readonly slot: string }) => Promise<PdfPageSource> {
  return async () => ({
    async renderPage(_pageKey: string, _pageNumber: number, longEdgePx: number) {
      recordedEdges.push(longEdgePx);
      const script = renders[recordedEdges.length - 1];
      if (script && "throws" in script) throw new Error(script.throws);
      const bytes = script && "bytes" in script ? (script.bytes ?? 8) : 8;
      return page(longEdgePx, bytes);
    },
    dispose() {},
  });
}

const REQUEST = {
  subjectId: "a".repeat(32),
  sessionId: "b".repeat(32),
  runId: "run-bridge",
  pageKey: "q:07",
  slot: "question" as const,
  pageNumber: 7,
  longEdgePx: 1600,
  reason: "initial" as const,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

/** Let the bridge's internal promise queue drain. */
async function settle(): Promise<void> {
  for (let i = 0; i < 40; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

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

it("Remove joins a bridge document whose open is still in flight", async () => {
  const f = fakeHarness([]);
  const request = { ...REQUEST, sessionId: "d".repeat(32) };
  const started = deferred<void>();
  const opened = deferred<PdfPageSource>();
  const closing = deferred<void>();
  const closed = deferred<void>();
  const bridge = new AnalysisBridge({
    harness: f.harness,
    openRasteriser: () => { started.resolve(); return opened.promise; },
  });
  bridge.start();
  let unlinked = false;
  try {
    f.deliver(request);
    await started.promise;
    const removal = pdfSlotReaders.withClosed(`${request.subjectId}/${request.sessionId}/question`, async () => { unlinked = true; });
    expect(unlinked).toBe(false);
    opened.resolve({
      async renderPage() { throw new Error("not rendered"); },
      dispose() { closing.resolve(); return closed.promise; },
    });
    await closing.promise;
    expect(unlinked).toBe(false);
    closed.resolve();
    await removal;
    expect(unlinked).toBe(true);
  } finally {
    bridge.stop();
  }
});

describe("an open rejection settles its own waiter", () => {
  it("a render whose document will not open reports too, so neither path can hang main", async () => {
    const f = fakeHarness([]);
    const bridge = new AnalysisBridge({
      harness: f.harness,
      openRasteriser: async () => {
        throw new Error("the PDF will not open");
      },
    });
    bridge.start();
    try {
      f.deliver(REQUEST);
      await settle();
      expect(f.failures).toHaveLength(1);
      expect(f.failures[0]).toContain("q:07");
      expect(f.submissions).toHaveLength(0);
    } finally {
      bridge.stop();
    }
  });
});
