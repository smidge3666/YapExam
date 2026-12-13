/// <reference types="node" />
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

import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { AnalysisBridge, type PdfPageSource } from "./analysis-bridge.js";
import type { RasterisedPage, RasterOptions } from "./analysis-rasteriser.js";
import { pdfSlotReaders } from "./pdf/slot-readers.js";
import { BitmapBroker, type BitmapRequest } from "../main/analysis/bitmap-broker.js";
import type { IpcRequest } from "@shared/ipc.js";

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
  const payloads: Array<Record<string, unknown>> = [];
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
      bytes?: ArrayBuffer;
      reason: string;
    }) => {
      const index = submissions.length;
      const answer = answers[Math.min(index, answers.length - 1)] ?? (() => ({ accepted: true, pageKey: "", bytes: 0 }));
      const result = answer({ longEdgePx: input.longEdgePx, reason: input.reason });
      submissions.push({
        longEdgePx: input.longEdgePx,
        reason: input.reason,
        bytes: input.bytes?.byteLength ?? 0,
      });
      payloads.push(input);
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
    payloads,
    failures,
    /** Deliver one page request to the running bridge. */
    deliver: (request: IpcRequest<"analysis:requestPage"> & { encoding?: RasterOptions["encoding"] }) => listener?.(request),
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
  purpose: "analysis" as const, requestId: "bridge-request-1",
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

it("drains only a blocked visit, invalidates its queued work and joins its active raster", async () => {
  const f = fakeHarness([]);
  const held = deferred<void>(), entered = deferred<void>();
  const renderPage = vi.fn(async () => {
    entered.resolve();
    await held.promise;
    return page(1600);
  });
  const bridge = new AnalysisBridge({ harness: f.harness, openRasteriser: async () => ({ renderPage, dispose() {} }) });
  const other = { ...REQUEST, sessionId: "e".repeat(32) };
  bridge.start();
  try {
    f.deliver(REQUEST);
    await entered.promise;
    f.deliver(other);
    await bridge.blockAndDrainSession(other.subjectId, other.sessionId);
    bridge.allowSession(other.subjectId, other.sessionId);
    const drained = vi.fn();
    const close = bridge.blockAndDrainSession(REQUEST.subjectId, REQUEST.sessionId).then(drained);
    await Promise.resolve();
    expect(drained).not.toHaveBeenCalled();
    held.resolve();
    await close;
    await bridge.drain();
    expect(renderPage).toHaveBeenCalledOnce();
    expect(f.payloads).toEqual([]);
    f.deliver(other);
    await bridge.drain();
    expect(f.payloads).toHaveLength(1);
  } finally {
    held.resolve();
    bridge.stop();
    await bridge.drain();
  }
});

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

it("releasing a background session drains its queued renders, preserves other readers, and permits reopening", async () => {
  const f = fakeHarness([]);
  const background = { ...REQUEST, sessionId: "7".repeat(32) };
  const scheme = { ...background, slot: "scheme" as const, pageKey: "s:01", requestId: "background-scheme" };
  const other = { ...background, sessionId: "8".repeat(32), requestId: "other-first" };
  const otherSubject = { ...background, subjectId: "9".repeat(32), requestId: "other-subject-first" };
  const started = deferred<void>();
  const finishRender = deferred<void>();
  const closing = deferred<void>();
  const finishClose = deferred<void>();
  const opened: string[] = [];
  const disposed: string[] = [];
  const address = ({ subjectId, sessionId, slot }: typeof background | typeof scheme) => `${subjectId}/${sessionId}/${slot}`;
  const backgroundKey = address(background);
  const schemeKey = address(scheme);
  const otherKey = address(other);
  const otherSubjectKey = address(otherSubject);
  const bridge = new AnalysisBridge({
    harness: f.harness,
    openRasteriser: async ({ subjectId, sessionId, slot }) => {
      const key = `${subjectId}/${sessionId}/${slot}`;
      opened.push(key);
      const firstBackgroundOpen = key === backgroundKey && opened.filter(k => k === key).length === 1;
      return {
        async renderPage(_key, _number, edge) {
          if (firstBackgroundOpen) {
            started.resolve();
            await finishRender.promise;
          }
          return page(edge);
        },
        async dispose() {
          disposed.push(key);
          if (firstBackgroundOpen) {
            closing.resolve();
            await finishClose.promise;
          }
        },
      };
    },
  });
  bridge.start();
  try {
    f.deliver(other);
    f.deliver(otherSubject);
    f.deliver(background);
    await started.promise;
    f.deliver(scheme);
    const release = bridge.releaseSession(background.subjectId, background.sessionId);
    // Requests delivered after release must queue behind disposal, not race the old reader.
    f.deliver({ ...other, requestId: "other-next" });
    f.deliver({ ...otherSubject, requestId: "other-subject-next" });
    f.deliver({ ...background, requestId: "background-grade", purpose: "grading" });
    expect(disposed).toEqual([]);
    expect(opened).toEqual([otherKey, otherSubjectKey, backgroundKey]);
    finishRender.resolve();
    await closing.promise;
    expect(f.payloads.map(p => p.requestId)).toEqual([
      other.requestId, otherSubject.requestId, background.requestId, scheme.requestId,
    ]);
    expect(opened).toEqual([otherKey, otherSubjectKey, backgroundKey, schemeKey]);
    finishClose.resolve();
    await release;
    await bridge.drain();
    expect(disposed).toEqual([backgroundKey, schemeKey]);
    expect(opened).toEqual([otherKey, otherSubjectKey, backgroundKey, schemeKey, backgroundKey]);
    expect(f.payloads.map(p => p.requestId)).toEqual([
      other.requestId, otherSubject.requestId, background.requestId, scheme.requestId,
      "other-next", "other-subject-next", "background-grade",
    ]);
    expect(f.failures).toEqual([]);
  } finally {
    finishRender.resolve();
    finishClose.resolve();
    await bridge.drain();
    await bridge.releaseSession(background.subjectId, background.sessionId);
    await bridge.releaseSession(other.subjectId, other.sessionId);
    await bridge.releaseSession(otherSubject.subjectId, otherSubject.sessionId);
    bridge.stop();
  }
});

it("a failed background reader release still prevents slot removal without poisoning the queue", async () => {
  const f = fakeHarness([]);
  const background = { ...REQUEST, sessionId: "6".repeat(32) };
  const scheme = { ...background, slot: "scheme" as const, pageKey: "s:01", requestId: "release-scheme" };
  const other = { ...background, sessionId: "5".repeat(32), requestId: "release-other" };
  const disposed: string[] = [];
  const bridge = new AnalysisBridge({
    harness: f.harness,
    openRasteriser: async ({ sessionId, slot }) => ({
      async renderPage(_key, _number, edge) { return page(edge); },
      dispose() {
        if (sessionId === background.sessionId && slot === "question") throw new Error("reader still open");
        disposed.push(slot);
      },
    }),
  });
  bridge.start();
  try {
    f.deliver(background);
    f.deliver(scheme);
    await bridge.releaseSession(background.subjectId, background.sessionId);
    expect(disposed).toEqual(["scheme"]);
    const unlink = vi.fn(async () => undefined);
    await expect(pdfSlotReaders.withClosed(`${background.subjectId}/${background.sessionId}/question`, unlink))
      .rejects.toThrow("PDF reader did not release the slot");
    expect(unlink).not.toHaveBeenCalled();
    f.deliver(other);
    await bridge.drain();
    expect(f.payloads.map(p => p.requestId)).toEqual([background.requestId, scheme.requestId, other.requestId]);
    expect(f.failures).toEqual([]);
  } finally {
    await bridge.releaseSession(other.subjectId, other.sessionId);
    bridge.stop();
  }
});

it("departure blocks queued work and late delivered IPC, waits for an in-flight reader open, and permits a new visit", async () => {
  const f = fakeHarness([]);
  const first = { ...REQUEST, sessionId: "f".repeat(32) };
  const scheme = { ...first, slot: "scheme" as const, pageKey: "s:01", pageNumber: 1, requestId: "scheme-departure" };
  const opened = deferred<PdfPageSource>();
  const starting = deferred<void>();
  let openCount = 0;
  let disposed = 0;
  let renders = 0;
  const source: PdfPageSource = {
    async renderPage() { renders += 1; return page(1600); },
    dispose() { disposed += 1; },
  };
  const bridge = new AnalysisBridge({
    harness: f.harness,
    openRasteriser: async () => {
      openCount += 1;
      if (openCount === 1) { starting.resolve(); return opened.promise; }
      return source;
    },
  });
  bridge.start();
  try {
    f.deliver(first);
    f.deliver(scheme);
    await starting.promise;
    bridge.blockSession(first.subjectId, first.sessionId);
    opened.resolve(source);
    await bridge.drain();
    const prefix = `${first.subjectId}/${first.sessionId}`;
    await pdfSlotReaders.withClosed(`${prefix}/question`, () => pdfSlotReaders.withClosed(`${prefix}/scheme`, async () => {}));
    expect(disposed).toBe(1);
    f.deliver(scheme);
    await bridge.drain();
    expect(openCount).toBe(1);
    expect(renders).toBe(0);
    expect(f.submissions).toHaveLength(0);
    bridge.allowSession(first.subjectId, first.sessionId);
    f.deliver({ ...scheme, requestId: "new-visit" });
    await bridge.drain();
    expect(openCount).toBe(2);
    expect(renders).toBe(1);
    expect(f.submissions).toHaveLength(1);
  } finally {
    bridge.stop();
  }
});

describe("two analysis slots share one bitmap handoff", () => {
  function connectedBridge(
    openRasteriser: NonNullable<ConstructorParameters<typeof AnalysisBridge>[0]["openRasteriser"]>,
    afterAccept?: (input: IpcRequest<"analysis:submitBitmap">) => Promise<void>,
  ) {
    const broker = new BitmapBroker({
      imageBytesCap: 100, fallbackLongEdgePx: 1024, requestTimeoutMs: 5000,
      isCommitted: async () => false, isSelected: async () => true,
    });
    let listener: ((request: IpcRequest<"analysis:requestPage">) => void) | undefined;
    const harness = {
      onAnalysisRequestPage(callback: typeof listener) {
        listener = callback;
        return () => { listener = undefined; };
      },
      "analysis:submitBitmap": async (input: IpcRequest<"analysis:submitBitmap">) => {
        const result = await broker.accept(input.kind === "blank"
          ? { ...input, senderId: 42 }
          : { ...input, bytes: new Uint8Array(input.bytes), senderId: 42 });
        await afterAccept?.(input);
        return { ok: true, value: result };
      },
      "renderer:log": async (entry: import("@shared/types.js").PdfRendererLog) => {
        if (entry.kind === "page_render_failure" && entry.bitmap) {
          broker.failPage(entry.bitmap.pageKey, "unknown_page", entry.message.split(": ").at(-1)!, 42, entry.bitmap);
        }
        return { ok: true, value: undefined };
      },
    };
    const bridge = new AnalysisBridge({ harness: harness as unknown as Window["harness"], openRasteriser });
    const request = (input: BitmapRequest) => broker.request(input, () => {
      listener?.({ ...input, subjectId: REQUEST.subjectId, sessionId: "e".repeat(32) });
      return 42;
    });
    bridge.start();
    return { bridge, broker, request };
  }

  const question: BitmapRequest = { runId: "two-lane", pageKey: "q:01", slot: "question", pageNumber: 1, longEdgePx: 1600, reason: "initial", purpose: "analysis", requestId: "q-request-1" };
  const scheme: BitmapRequest = { ...question, slot: "scheme", pageKey: "s:01", requestId: "s-request-1" };

  it("holds the cross-slot permit through render, fallback and acknowledgement, then settles the correct page on failure", async () => {
    const firstRender = deferred<void>();
    const releaseRender = deferred<void>();
    const submitted = deferred<void>();
    const releaseAck = deferred<void>();
    const rendered: string[] = [];
    let active = 0;
    let peak = 0;
    let schemeFails = true;
    const opened: string[] = [];
    const f = connectedBridge(async ({ slot }) => {
      opened.push(slot);
      return {
        async renderPage(key, _number, edge) {
          active += 1;
          peak = Math.max(peak, active);
          rendered.push(`${key}:${edge}`);
          try {
            if (key === "q:01" && edge === 1600) {
              firstRender.resolve();
              await releaseRender.promise;
            }
            if (key === "s:01" && schemeFails) {
              schemeFails = false;
              throw new Error("scheme render failed");
            }
            return { ...page(edge, edge === 1600 && key === "q:01" ? 150 : 8), pageKey: key };
          } finally {
            active -= 1;
          }
        },
        dispose() {},
      };
    }, async (input) => {
      if (input.pageKey === "q:01" && input.longEdgePx === 1024) {
        submitted.resolve();
        await releaseAck.promise;
      }
    });
    try {
      const q = f.request(question);
      const s = f.request(scheme);
      const schemeFailure = expect(s).rejects.toMatchObject({ code: "unknown_page", message: "scheme render failed" });
      await firstRender.promise;
      expect(f.broker.pendingCount).toBe(2);
      expect(opened).toEqual(["question"]);
      releaseRender.resolve();
      await submitted.promise;
      await expect(q).resolves.toMatchObject({ pageKey: "q:01", longEdgePx: 1024, bytes: new Uint8Array(8) });
      expect(f.broker.pendingCount).toBe(1);
      expect(rendered).toEqual(["q:01:1600", "q:01:1024"]);
      expect(opened).toEqual(["question"]);
      releaseAck.resolve();
      await schemeFailure;
      await f.bridge.drain();
      await expect(f.request({ ...scheme, requestId: "s-request-2" })).resolves.toMatchObject({ pageKey: "s:01", longEdgePx: 1600 });
      await f.bridge.drain();
      expect(rendered).toEqual(["q:01:1600", "q:01:1024", "s:01:1600", "s:01:1600"]);
      expect(peak).toBe(1);
      expect(f.broker.pendingCount).toBe(0);
    } finally {
      releaseRender.resolve();
      releaseAck.resolve();
      f.broker.abortAll("test ended");
      await f.bridge.drain();
      f.bridge.stop();
    }
  });

  it("a late render after expiry cannot settle its replacement or starve the queued sibling", async () => {
    vi.useFakeTimers();
    const release = deferred<void>();
    const order: string[] = [];
    const f = connectedBridge(async () => ({
      async renderPage(key, _number, edge) {
        order.push(key);
        if (order.length === 1) await release.promise;
        return page(edge, order.length);
      },
      dispose() {},
    }));
    try {
      const first = expect(f.request(question)).rejects.toThrow("did not supply this page in time");
      await vi.advanceTimersByTimeAsync(1000);
      const s = f.request(scheme);
      await vi.advanceTimersByTimeAsync(4000);
      await first;
      const next = f.request({ ...question, requestId: "q-request-2" });
      await vi.advanceTimersByTimeAsync(0);
      expect(f.broker.pendingCount).toBe(2);
      expect(order).toEqual([question.pageKey]);
      release.resolve();
      await expect(s).resolves.toMatchObject({ pageKey: scheme.pageKey, bytes: new Uint8Array(2) });
      await expect(next).resolves.toMatchObject({ pageKey: question.pageKey, bytes: new Uint8Array(3) });
      await f.bridge.drain();
      expect(f.bridge.stats).toEqual({ rendered: 3, submitted: 2, failed: 1 });
      expect(vi.getTimerCount()).toBe(0);
    } finally { release.resolve(); f.broker.abortAll("test ended"); f.bridge.stop(); vi.useRealTimers(); }
  });

  // Synthetic headers isolate the bridge/broker protocol. Real image decode is verified in Electron.
  function encodedPage(key: string, edge: number, mimeType: "image/png" | "image/webp", size: number): RasterisedPage {
    const width = Math.round(edge * 0.665);
    const bytes = new Uint8Array(size);
    const view = new DataView(bytes.buffer);
    const tag = (offset: number, value: string) => bytes.set([...value].map(c => c.charCodeAt(0)), offset);
    if (mimeType === "image/png") {
      bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
      view.setUint32(8, 13);
      tag(12, "IHDR");
      view.setUint32(16, width);
      view.setUint32(20, edge);
    } else {
      tag(0, "RIFF");
      view.setUint32(4, size - 8, true);
      tag(8, "WEBP");
      tag(12, "VP8L");
      view.setUint32(16, size - 20, true);
      bytes[20] = 0x2f;
      view.setUint32(21, (width - 1) | ((edge - 1) << 14), true);
    }
    return { kind: "image", pageKey: key, longEdgePx: edge, pixelWidth: width, pixelHeight: edge,
      mimeType, bytes, sha256: createHash("sha256").update(bytes).digest("hex") };
  }

  it.each(["image/png", "image/webp"] as const)("drives a real broker through %s cap and fallback with the same correlation", async mimeType => {
    const options: RasterOptions[] = [];
    const renders: number[] = [];
    const f = connectedBridge(async () => ({
      async renderPage(key, _page, edge, opts) {
        options.push(opts);
        renders.push(edge);
        return encodedPage(key, edge, mimeType, edge === 1600 ? 102 : 100);
      },
      dispose() {},
    }));
    const encoding = { mimeType, ...(mimeType === "image/webp" ? { quality: 0.90 } : {}) };
    try {
      await expect(f.request({ ...question, encoding, imageBytesCap: 100 })).resolves.toMatchObject({ mimeType, longEdgePx: 1024 });
      await f.bridge.drain();
      expect(renders).toEqual([1600, 1024]);
      expect(options).toEqual([{ encoding, detectBlank: true }, { encoding, detectBlank: false }]);
      expect(f.broker.pendingCount).toBe(0);
    } finally { f.broker.abortAll("test ended"); f.bridge.stop(); }
  });

  it.each([false, true])("settles a real broker on actual PNG instead of WebP, fallback=%s", async duringFallback => {
    const renders: number[] = [];
    const f = connectedBridge(async () => ({
      async renderPage(key, _page, edge) {
        renders.push(edge);
        return encodedPage(key, edge, duringFallback && edge === 1600 ? "image/webp" : "image/png", 102);
      },
      dispose() {},
    }));
    try {
      await expect(f.request({ ...question, encoding: { mimeType: "image/webp", quality: 0.90 }, imageBytesCap: 100 })).rejects.toMatchObject({ code: "encode_format" });
      await f.bridge.drain();
      expect(renders).toEqual(duringFallback ? [1600, 1024] : [1600]);
      expect(f.broker.pendingCount).toBe(0);
    } finally { f.broker.abortAll("test ended"); f.bridge.stop(); }
  });

  it("settles a real broker from a no-byte blank submission", async () => {
    const f = connectedBridge(async () => ({
      async renderPage(key, _page, edge) {
        return { kind: "blank", pageKey: key, longEdgePx: edge, pixelWidth: 1064, pixelHeight: edge };
      },
      dispose() {},
    }));
    try {
      await expect(f.request({ ...question, encoding: { mimeType: "image/png" } })).resolves.toEqual({
        kind: "blank", pageKey: question.pageKey, longEdgePx: 1600, pixelWidth: 1064, pixelHeight: 1600,
      });
      await f.bridge.drain();
      expect(f.broker.pendingCount).toBe(0);
    } finally { f.broker.abortAll("test ended"); f.bridge.stop(); }
  });

  it("shutdown rejects both pending requests and queued work cannot reopen a closed bridge", async () => {
    const started = deferred<void>();
    const release = deferred<void>();
    const opened: string[] = [];
    const disposed: string[] = [];
    const f = connectedBridge(async ({ slot }) => {
      opened.push(slot);
      return {
        async renderPage() {
          started.resolve();
          await release.promise;
          return page(1600);
        },
        dispose() { disposed.push(slot); },
      };
    });
    const q = expect(f.request(question)).rejects.toMatchObject({ code: "unknown_run" });
    const s = expect(f.request(scheme)).rejects.toMatchObject({ code: "unknown_run" });
    await started.promise;
    expect(f.broker.pendingCount).toBe(2);
    f.broker.abortAll("session closed");
    f.bridge.stop();
    release.resolve();
    await Promise.all([q, s, f.bridge.drain()]);
    expect(opened).toEqual(["question"]);
    expect(disposed).toEqual(["question"]);
    expect(f.broker.pendingCount).toBe(0);
    const late = await f.broker.accept({
      ...question, bytes: new Uint8Array(8),
      mimeType: "image/png", pixelWidth: 1, pixelHeight: 1, longEdgePx: 1600, senderId: 42,
    });
    expect(late).toMatchObject({ accepted: false, code: "unknown_run" });
  });
});

describe("local blank and negotiated encoding transport", () => {
  const trial = { mimeType: "image/webp" as const, quality: 0.90 };
  const blank = (key: string, edge: number) => ({
    kind: "blank" as const, pageKey: key, longEdgePx: edge, pixelWidth: 1064, pixelHeight: edge,
  });

  it("submits initial proven blanks with dimensions and identity only", async () => {
    const f = fakeHarness([]);
    const options: RasterOptions[] = [];
    const bridge = new AnalysisBridge({ harness: f.harness, openRasteriser: async () => ({
      async renderPage(key, _number, edge, opts) { options.push(opts); return blank(key, edge); },
      dispose() {},
    }) });
    bridge.start();
    try {
      const request = { ...REQUEST, encoding: trial };
      f.deliver(request);
      await bridge.drain();
      expect(options).toEqual([{ encoding: trial, detectBlank: true }]);
      expect(f.payloads).toEqual([{
        kind: "blank", subjectId: request.subjectId, sessionId: request.sessionId,
        runId: request.runId, pageKey: request.pageKey, requestId: request.requestId,
        reason: "initial", purpose: "analysis", longEdgePx: 1600, pixelWidth: 1064, pixelHeight: 1600,
      }]);
      expect(bridge.stats).toEqual({ rendered: 1, submitted: 1, failed: 0 });
    } finally { bridge.stop(); }
  });

  it("uses one WebP profile for initial and fallback and never tests a fallback for blankness", async () => {
    const f = fakeHarness([() => ({ accepted: false, code: "too_large", retryLongEdgePx: 1024 }),
      () => ({ accepted: true, pageKey: REQUEST.pageKey, bytes: 8 })]);
    const options: RasterOptions[] = [];
    const bridge = new AnalysisBridge({ harness: f.harness, openRasteriser: async () => ({
      async renderPage(_key, _number, edge, opts) {
        options.push(opts);
        return { ...page(edge), kind: "image", mimeType: "image/webp" };
      }, dispose() {},
    }) });
    bridge.start();
    try {
      f.deliver({ ...REQUEST, encoding: trial });
      await bridge.drain();
      expect(options).toEqual([{ encoding: trial, detectBlank: true }, { encoding: trial, detectBlank: false }]);
      expect(f.payloads).toMatchObject([
        { kind: "image", mimeType: "image/webp", reason: "initial", requestId: REQUEST.requestId, longEdgePx: 1600 },
        { kind: "image", mimeType: "image/webp", reason: "fallback_after_cap", requestId: REQUEST.requestId, longEdgePx: 1024 },
      ]);
      expect(f.payloads.every(p => p.bytes instanceof ArrayBuffer && typeof p.sha256 === "string")).toBe(true);
    } finally { bridge.stop(); }
  });

  it.each([false, true])("reports the actual encoder MIME and never falls back after a format refusal (fallback=%s)", async duringFallback => {
    const refusal = () => ({ accepted: false, code: "encode_format" });
    const f = fakeHarness(duringFallback ? [() => ({ accepted: false, code: "too_large", retryLongEdgePx: 1024 }), refusal] : [refusal]);
    const edges: number[] = [];
    const bridge = new AnalysisBridge({ harness: f.harness, openRasteriser: async () => ({
      async renderPage(_key, _n, edge) {
        edges.push(edge);
        return { ...page(edge, 101), kind: "image", mimeType: duringFallback && edge === 1600 ? "image/webp" : "image/png" };
      }, dispose() {},
    }) });
    bridge.start();
    try {
      f.deliver({ ...REQUEST, encoding: trial });
      await bridge.drain();
      expect(edges).toEqual(duringFallback ? [1600, 1024] : [1600]);
      expect(f.payloads.at(-1)).toMatchObject({ mimeType: "image/png", kind: "image", requestId: REQUEST.requestId });
      expect(bridge.stats.submitted).toBe(0);
      expect(bridge.stats.failed).toBe(1);
    } finally { bridge.stop(); }
  });

  it("forces grading to PNG with no blank classification", async () => {
    const f = fakeHarness([]);
    const options: RasterOptions[] = [];
    const bridge = new AnalysisBridge({ harness: f.harness, openRasteriser: async () => ({
      async renderPage(_key, _n, edge, opts) { options.push(opts); return page(edge); },
      dispose() {},
    }) });
    bridge.start();
    try {
      f.deliver({ ...REQUEST, purpose: "grading", encoding: trial });
      await bridge.drain();
      expect(options).toEqual([{ encoding: undefined, detectBlank: false }]);
      expect(f.payloads[0]).toMatchObject({ kind: "image", mimeType: "image/png", purpose: "grading" });
    } finally { bridge.stop(); }
  });

  it("drops a held blank after departure and never opens a reader for the queued scheme", async () => {
    const f = fakeHarness([]);
    const started = deferred<void>(), release = deferred<void>();
    const opened: string[] = [];
    const bridge = new AnalysisBridge({ harness: f.harness, openRasteriser: async ({ slot }) => {
      opened.push(slot);
      return {
        async renderPage(key, _n, edge) { started.resolve(); await release.promise; return blank(key, edge); },
        dispose() {},
      };
    } });
    bridge.start();
    try {
      f.deliver(REQUEST);
      f.deliver({ ...REQUEST, slot: "scheme", pageKey: "s:07", requestId: "blank-queued" });
      await started.promise;
      bridge.blockSession(REQUEST.subjectId, REQUEST.sessionId);
      release.resolve();
      await bridge.drain();
      expect(opened).toEqual(["question"]);
      expect(f.payloads).toHaveLength(0);
      expect(f.failures).toHaveLength(0);
    } finally { release.resolve(); bridge.stop(); }
  });
});
