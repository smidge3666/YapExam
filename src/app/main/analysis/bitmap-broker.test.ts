/**
 * The bitmap handoff's terminal rules (contract §8/§9; review finding 2b and 5).
 *
 * The review found the over-cap path returned `too_large` twice and then let the page die on a
 * generic request timeout, and that a reply was not bound to the renderer that was asked.
 * Both are terminal-condition bugs: they turn a precise, actionable failure into a stall.
 */

import { describe, expect, it } from "vitest";
import { BitmapBroker, type BitmapRequest } from "./bitmap-broker.js";

function broker(options?: {
  readonly cap?: number;
  readonly committed?: (runId: string, pageKey: string) => boolean;
  readonly selected?: (runId: string, pageKey: string) => boolean;
}) {
  return new BitmapBroker({
    imageBytesCap: options?.cap ?? 1_000,
    requestTimeoutMs: 5_000,
    isCommitted: async (runId, pageKey) => options?.committed?.(runId, pageKey) ?? false,
    isSelected: async (runId, pageKey) => options?.selected?.(runId, pageKey) ?? true,
  });
}

const REQUEST: BitmapRequest = {
  runId: "run-1",
  pageKey: "s:01",
  slot: "scheme",
  pageNumber: 1,
  longEdgePx: 1600,
  reason: "initial",
};

function bytes(size: number): Uint8Array {
  return new Uint8Array(size);
}

describe("the over-cap path settles the page immediately (review finding 2b)", () => {
  it("an oversized FIRST render settles as too_large without waiting for a timeout", async () => {
    const b = broker({ cap: 100 });
    const pending = b.request(REQUEST);
    // Give the async isCommitted/isSelected checks a turn so the request is registered.
    await new Promise((resolve) => setTimeout(resolve, 0));

    const started = Date.now();
    const refusal = await b.accept({
      runId: "run-1",
      pageKey: "s:01",
      bytes: bytes(101),
      mimeType: "image/png",
      pixelWidth: 1,
      pixelHeight: 1,
      longEdgePx: 1600,
      textRuns: 0,
    });

    // Main is told `too_large`, which is what makes the renderer re-render ONCE at 1024 px.
    expect(refusal).toMatchObject({ accepted: false, code: "too_large" });
    // And the waiting page is settled now, not in five seconds.
    await expect(pending).rejects.toMatchObject({ code: "too_large" });
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(b.pendingCount).toBe(0);
    expect(b.inFlightCount).toBe(0);
  });

  it("an oversized SECOND render is terminal: no third attempt and no model call", async () => {
    const b = broker({ cap: 100 });

    // First: 1600 px, over the cap -> refused, page settled.
    const first = b.request(REQUEST);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await b.accept({ runId: "run-1", pageKey: "s:01", bytes: bytes(150), mimeType: "image/png", pixelWidth: 1, pixelHeight: 1, longEdgePx: 1600, textRuns: 0 });
    await expect(first).rejects.toMatchObject({ code: "too_large" });

    // Then the single fallback render, still over the cap: also refused, and it is terminal.
    const fallback = b.request({ ...REQUEST, reason: "fallback_after_cap", longEdgePx: 1024 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const refusal = await b.accept({ runId: "run-1", pageKey: "s:01", bytes: bytes(120), mimeType: "image/png", pixelWidth: 1, pixelHeight: 1, longEdgePx: 1024, textRuns: 0 });

    expect(refusal).toMatchObject({ accepted: false, code: "too_large" });
    await expect(fallback).rejects.toMatchObject({ code: "too_large" });

    // A THIRD attempt finds no outstanding request: the page is not waiting any more.
    const third = await b.accept({ runId: "run-1", pageKey: "s:01", bytes: bytes(90), mimeType: "image/png", pixelWidth: 1, pixelHeight: 1, longEdgePx: 1024, textRuns: 0 });
    expect(third.accepted).toBe(false);
    expect(b.pendingCount).toBe(0);
  });

  it("a fallback render that fits is accepted", async () => {
    const b = broker({ cap: 100 });
    const pending = b.request({ ...REQUEST, reason: "fallback_after_cap", longEdgePx: 1024 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const acceptance = await b.accept({
      runId: "run-1",
      pageKey: "s:01",
      bytes: bytes(80),
      mimeType: "image/png",
      pixelWidth: 724,
      pixelHeight: 1024,
      longEdgePx: 1024,
      textRuns: 0,
    });
    expect(acceptance).toMatchObject({ accepted: true });
    await expect(pending).resolves.toMatchObject({ longEdgePx: 1024 });
  });
});

describe("the PRODUCT routing: fallback accepted, second oversize terminal (review round 2, finding 2)", () => {
  /**
   * These drive the same sequence the shipped renderer and IPC now produce:
   *   1600 px over cap -> `too_large` (page settled, renderer re-renders once)
   *   -> 1024 px under cap -> accepted
   *   1600 px over cap -> `too_large`; 1024 px ALSO over cap -> `too_large`, terminal.
   *
   * The previous IPC short-circuited `too_large` before the broker, so this sequence never
   * happened in the product and the waiting page died on a timer.
   */
  it("accepts exactly one 1024 px fallback after an over-cap first render", async () => {
    const b = broker({ cap: 100 });

    const first = b.request(REQUEST);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const refused = await b.accept({
      runId: "run-1", pageKey: "s:01", bytes: bytes(150), mimeType: "image/png",
      pixelWidth: 1064, pixelHeight: 1600, longEdgePx: 1600, textRuns: 0,
    });
    expect(refused).toMatchObject({ accepted: false, code: "too_large" });
    await expect(first).rejects.toMatchObject({ code: "too_large" });

    // The renderer re-renders once at the fallback edge, and that one IS accepted.
    const fallback = b.request({ ...REQUEST, reason: "fallback_after_cap", longEdgePx: 1024 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const accepted = await b.accept({
      runId: "run-1", pageKey: "s:01", bytes: bytes(80), mimeType: "image/png",
      pixelWidth: 724, pixelHeight: 1024, longEdgePx: 1024, textRuns: 0,
    });
    expect(accepted).toMatchObject({ accepted: true });
    await expect(fallback).resolves.toMatchObject({ longEdgePx: 1024 });
  });

  it("a second oversize render is terminal: the page settles and no third render is possible", async () => {
    const b = broker({ cap: 100 });

    const first = b.request(REQUEST);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await b.accept({ runId: "run-1", pageKey: "s:01", bytes: bytes(150), mimeType: "image/png", pixelWidth: 1, pixelHeight: 1, longEdgePx: 1600, textRuns: 0 });
    await expect(first).rejects.toMatchObject({ code: "too_large" });

    const fallback = b.request({ ...REQUEST, reason: "fallback_after_cap", longEdgePx: 1024 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const refused = await b.accept({ runId: "run-1", pageKey: "s:01", bytes: bytes(120), mimeType: "image/png", pixelWidth: 1, pixelHeight: 1, longEdgePx: 1024, textRuns: 0 });
    expect(refused).toMatchObject({ accepted: false, code: "too_large" });
    await expect(fallback).rejects.toMatchObject({ code: "too_large" });

    // Nothing is left waiting, so there is no third attempt to make.
    expect(b.pendingCount).toBe(0);
    expect(b.inFlightCount).toBe(0);
  });
});

describe("a reply is bound to the renderer that was asked (review finding 5)", () => {
  it("a bitmap from a different renderer is refused", async () => {
    const b = broker();
    const pending = b.request(REQUEST, 42); // asked renderer 42
    await new Promise((resolve) => setTimeout(resolve, 0));

    const wrong = await b.accept({
      runId: "run-1",
      pageKey: "s:01",
      bytes: bytes(10),
      mimeType: "image/png",
      pixelWidth: 1,
      pixelHeight: 1,
      longEdgePx: 1600,
      textRuns: 0,
      senderId: 99, // a different webContents
    });
    expect(wrong).toMatchObject({ accepted: false });
    // The real request is still outstanding, so the correct renderer can still answer.
    expect(b.pendingCount).toBe(1);

    const right = await b.accept({
      runId: "run-1",
      pageKey: "s:01",
      bytes: bytes(10),
      mimeType: "image/png",
      pixelWidth: 1,
      pixelHeight: 1,
      longEdgePx: 1600,
      textRuns: 0,
      senderId: 42,
    });
    expect(right).toMatchObject({ accepted: true });
    await pending;
  });

  it("a bitmap for an already-committed page is refused before any model call", async () => {
    const b = broker({ committed: (_run, pageKey) => pageKey === "s:01" });
    await expect(b.request(REQUEST)).rejects.toMatchObject({ code: "already_committed" });
  });

  it("a page outside the selected range is never requested from the renderer", async () => {
    const b = broker({ selected: (_run, pageKey) => pageKey !== "s:01" });
    await expect(b.request(REQUEST)).rejects.toMatchObject({ code: "page_out_of_range" });
  });

  it("only one page is in flight at a time", async () => {
    const b = broker();
    const first = b.request(REQUEST);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await expect(b.request({ ...REQUEST, pageKey: "s:02", pageNumber: 2 })).rejects.toMatchObject({ code: "busy" });
    b.abortAll("test over");
    await expect(first).rejects.toBeDefined();
  });
});
