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
  readonly fallback?: number;
  readonly committed?: (runId: string, pageKey: string) => boolean;
  readonly selected?: (runId: string, pageKey: string) => boolean;
}) {
  return new BitmapBroker({
    imageBytesCap: options?.cap ?? 1_000,
    fallbackLongEdgePx: options?.fallback ?? 1024,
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

/**
 * The shipped fallback sequence (review round 3, finding 1).
 *
 * Round 3's finding was decisive: the broker rejected AND REMOVED the pending request on the
 * first over-cap submission, so the renderer's one permitted re-render had no outstanding
 * request to land on. The 1024 px fallback could never succeed in the product; the earlier
 * tests passed only because they manually opened a second request that the shipped path does
 * not create.
 *
 * These tests therefore drive ONE request through the whole sequence, exactly as the bridge and
 * page Task do: `request()` once, then `accept()` at 1600 px, then at 1024 px.
 */
describe("the over-cap fallback keeps ONE outstanding request (review round 3, finding 1)", () => {
  const over = (longEdgePx: number, size: number) => ({
    runId: "run-1",
    pageKey: "s:01",
    bytes: bytes(size),
    mimeType: "image/png",
    pixelWidth: 1,
    pixelHeight: 1,
    longEdgePx,
    textRuns: 0,
  });

  it("the FIRST over-cap render is refused but NOT terminal, and names the fallback size", async () => {
    const b = broker({ cap: 100, fallback: 1024 });
    const pending = b.request(REQUEST);
    await new Promise((resolve) => setTimeout(resolve, 0));

    const refusal = await b.accept(over(1600, 150));

    expect(refusal).toMatchObject({ accepted: false, code: "too_large", retryLongEdgePx: 1024 });
    // The crucial assertion: the SAME request is still waiting. Before the fix it was 0.
    expect(b.pendingCount).toBe(1);
    expect(b.inFlightCount).toBe(1);

    // And the page task's promise has not settled: no failure, no model call, still in progress.
    let settled = false;
    void pending.then(
      () => (settled = true),
      () => (settled = true),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settled).toBe(false);

    b.abortAll("test over");
    await expect(pending).rejects.toBeDefined();
  });

  it("a 1024 px fallback that FITS is accepted on that same request: one model call", async () => {
    const b = broker({ cap: 100, fallback: 1024 });
    const pending = b.request(REQUEST);
    await new Promise((resolve) => setTimeout(resolve, 0));

    const refusal = await b.accept(over(1600, 150));
    expect(refusal).toMatchObject({ accepted: false, retryLongEdgePx: 1024 });

    // The renderer renders once smaller and resubmits onto the still-pending request.
    const accepted = await b.accept(over(1024, 80));
    expect(accepted).toMatchObject({ accepted: true, pageKey: "s:01" });

    // Resolves ONCE, at the fallback size. This is the shipped sequence that previously failed.
    await expect(pending).resolves.toMatchObject({ longEdgePx: 1024 });
    expect(b.pendingCount).toBe(0);
    expect(b.inFlightCount).toBe(0);
  });

  it("a 1024 px fallback that is STILL too large is terminal, with no third render", async () => {
    const b = broker({ cap: 100, fallback: 1024 });
    const pending = b.request(REQUEST);
    await new Promise((resolve) => setTimeout(resolve, 0));

    await b.accept(over(1600, 150));
    const terminal = await b.accept(over(1024, 120));

    expect(terminal).toMatchObject({ accepted: false, code: "too_large" });
    expect(terminal.accepted === false && terminal.retryLongEdgePx).toBeUndefined();
    // Settled now, as a typed failure, without waiting for the request timer.
    await expect(pending).rejects.toMatchObject({ code: "too_large" });
    expect(b.pendingCount).toBe(0);
    expect(b.inFlightCount).toBe(0);

    // A third submission finds nothing outstanding: the one permitted fallback is spent.
    const third = await b.accept(over(1024, 50));
    expect(third.accepted).toBe(false);
  });

  it("a submission at the wrong render size is refused, so a third render cannot be smuggled in", async () => {
    const b = broker({ cap: 100, fallback: 1024 });
    const pending = b.request(REQUEST);
    await new Promise((resolve) => setTimeout(resolve, 0));

    // Before any refusal, main expects 1600 px. Answering at 900 px is not the render asked for.
    const wrong = await b.accept(over(900, 10));
    expect(wrong).toMatchObject({ accepted: false, code: "too_large" });
    expect(b.pendingCount).toBe(1);

    b.abortAll("test over");
    await expect(pending).rejects.toBeDefined();
  });

  it("a submission for a different run cannot settle this request", async () => {
    const b = broker({ cap: 100, fallback: 1024 });
    const pending = b.request(REQUEST);
    await new Promise((resolve) => setTimeout(resolve, 0));

    const wrongRun = await b.accept({ ...over(1600, 10), runId: "run-2" });
    expect(wrongRun).toMatchObject({ accepted: false, code: "unknown_run" });
    expect(b.pendingCount).toBe(1);

    b.abortAll("test over");
    await expect(pending).rejects.toBeDefined();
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
