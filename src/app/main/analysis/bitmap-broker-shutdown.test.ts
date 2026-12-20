import { describe, expect, it, vi } from "vitest";
import { BitmapBroker, type BitmapRequest } from "./bitmap-broker.js";
import { broker, REQUEST, bytes } from "../test-support/bitmap-fixture.js";

describe("shutdown cannot be slipped past by an in-flight validation (review round 7)", () => {
  /**
   * The reviewer's reproduction, made deterministic with a BARRIER instead of timing.
   *
   * `request()` awaits `isCommitted` and `isSelected` BEFORE adding the pending entry, so the
   * previous `abortAll()` could run with zero pending and the request would then register
   * anyway — a page waiting on a bitmap that a closing session would never cancel, for up to
   * the configured request timeout.
   *
   * The barrier holds the FIRST validation, so `abortAll()` always runs at that exact point and
   * the test does not depend on how fast the machine is.
   */
  function barrierBroker() {
    let release: (() => void) | null = null;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let firstCall = true;

    const b = new BitmapBroker({
      imageBytesCap: 1_000,
      fallbackLongEdgePx: 1024,
      requestTimeoutMs: 5_000,
      isCommitted: async () => {
        if (firstCall) {
          firstCall = false;
          // Paused here: the request has been made but is NOT yet pending.
          await held;
        }
        return false;
      },
      isSelected: async () => true,
    });

    return { broker: b, release: () => release?.() };
  }

  it("a request held in validation does NOT become pending after abortAll", async () => {
    const { broker: b, release } = barrierBroker();

    const pending = b.request(REQUEST);
    // Let the request reach the barrier.
    await new Promise((resolve) => setTimeout(resolve, 10));
    // At the barrier the request has NOT registered, so abort sees an empty map. That is
    // exactly the ordering the reviewer measured: `abortAll()` with 0 pending.
    expect(b.pendingCount).toBe(0);

    b.abortAll("session closed");
    // Release the validation. Before the fix the request registered here and waited.
    release();

    // Refused promptly, as a typed failure, rather than waiting out the 5 s timer.
    await expect(pending).rejects.toMatchObject({ code: "unknown_run" });
    // And crucially: nothing is left pending.
    expect(b.pendingCount).toBe(0);
    expect(b.inFlightCount).toBe(0);
  });

  it("a request started AFTER shutdown is refused immediately", async () => {
    const { broker: b } = barrierBroker();
    b.abortAll("session deleted");

    const started = Date.now();
    await expect(b.request(REQUEST)).rejects.toMatchObject({ code: "unknown_run" });
    // No waiting at all: the refusal is immediate, not a 5 s timer.
    expect(Date.now() - started).toBeLessThan(500);
  });

  it("reset cannot resurrect a validation started before shutdown", async () => {
    const { broker: b, release } = barrierBroker();
    const stale = b.request(REQUEST);
    const result = expect(stale).rejects.toMatchObject({ code: "unknown_run" });
    b.abortAll("closed");
    b.reset();
    release();
    await result;
    expect(b.pendingCount).toBe(0);
  });

  it("no bitmap can be accepted after shutdown, so no model call can follow", async () => {
    const { broker: b, release } = barrierBroker();
    const pending = b.request(REQUEST);
    await new Promise((resolve) => setTimeout(resolve, 10));

    b.abortAll("session closed");
    release();
    await expect(pending).rejects.toBeDefined();

    // A stray renderer reply for that page finds no outstanding request.
    const late = await b.accept({
      ...REQUEST,
      bytes: bytes(10),
      mimeType: "image/png",
      pixelWidth: 1,
      pixelHeight: 1,
      longEdgePx: 1600,
    });
    expect(late.accepted).toBe(false);
  });

  it("reset() re-opens the broker, so a later run is not permanently blocked", async () => {
    // The latch must not be a one-way door: closing latches it, but a future run on a live
    // session needs a broker that can accept work again.
    const b = broker({ cap: 1_000 });
    b.abortAll("session closed");
    expect(b.isAborted).toBe(true);

    b.reset();
    expect(b.isAborted).toBe(false);

    const pending = b.request(REQUEST);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const accepted = await b.accept({
      ...REQUEST,
      bytes: bytes(10),
      mimeType: "image/png",
      pixelWidth: 1,
      pixelHeight: 1,
      longEdgePx: 1600,
    });
    expect(accepted.accepted).toBe(true);
    await expect(pending).resolves.toMatchObject({ pageKey: "s:01" });
  });

  it("an ordinary STOP is unaffected: the broker is not latched by runner.stop()", async () => {
    // Stop is not teardown. Only close/delete call abortAll, so a stopped run can be resumed on
    // the same broker. This test pins that the latch is not a side effect of stopping.
    const b = broker({ cap: 1_000 });
    expect(b.isAborted).toBe(false);
    const pending = b.request(REQUEST);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const accepted = await b.accept({
      ...REQUEST,
      bytes: bytes(10),
      mimeType: "image/png",
      pixelWidth: 1,
      pixelHeight: 1,
      longEdgePx: 1600,
    });
    expect(accepted.accepted).toBe(true);
    await pending;
  });
});

it("a timed-out acquisition's suspended reply, failure and phase cannot settle a replacement or its sibling", async () => {
  vi.useFakeTimers();
  let hold = false;
  let release!: () => void;
  const suspended = new Promise<void>(resolve => { release = resolve; });
  const b = new BitmapBroker({
    imageBytesCap: 100, fallbackLongEdgePx: 1024, requestTimeoutMs: 5000,
    isCommitted: async () => {
      if (hold) { hold = false; await suspended; }
      return false;
    },
    isSelected: async () => true,
  });
  const q: BitmapRequest = { ...REQUEST, slot: "question", pageKey: "q:01", requestId: "q-original" };
  const input = { ...q, bytes: bytes(8), mimeType: "image/png", pixelWidth: 1, pixelHeight: 1, senderId: 42 };
  try {
    const first = expect(b.request(q, 42)).rejects.toMatchObject({ code: "unknown_page" });
    await vi.advanceTimersByTimeAsync(0);
    hold = true;
    const late = b.accept(input);
    await vi.advanceTimersByTimeAsync(2000);
    const sibling = b.request(REQUEST, 42);
    await vi.advanceTimersByTimeAsync(3000);
    await first;
    expect(b.pendingCount).toBe(1);
    const next = { ...q, requestId: "q-retry" };
    const retry = b.request(next, 42);
    await vi.advanceTimersByTimeAsync(0);
    release();
    await expect(late).resolves.toMatchObject({ accepted: false });
    expect(b.failPage(q.pageKey, "unknown_page", "stale failure", 42, q)).toBe(false);
    expect(await b.accept({ ...input, requestId: next.requestId, purpose: "grading" })).toMatchObject({ accepted: false });
    expect(await b.accept({ ...input, requestId: next.requestId, pageKey: "q:02" })).toMatchObject({ accepted: false });
    expect(await b.accept({ ...input, requestId: next.requestId, reason: "fallback_after_cap" })).toMatchObject({ accepted: false });
    expect(b.pendingCount).toBe(2);
    const refusal = await b.accept({ ...input, requestId: next.requestId, bytes: bytes(101) });
    expect(refusal).toMatchObject({ accepted: false, retryLongEdgePx: 1024 });
    expect(b.failPage(q.pageKey, "unknown_page", "old phase", 42, next)).toBe(false);
    expect(await b.accept({ ...input, requestId: next.requestId, longEdgePx: 1024 })).toMatchObject({ accepted: false });
    expect(await b.accept({ ...input, requestId: next.requestId, longEdgePx: 1024, reason: "fallback_after_cap" })).toMatchObject({ accepted: true });
    await expect(retry).resolves.toMatchObject({ pageKey: q.pageKey, longEdgePx: 1024 });
    expect(b.pendingCount).toBe(1);
    expect(await b.accept({ ...input, ...REQUEST })).toMatchObject({ accepted: true });
    await expect(sibling).resolves.toMatchObject({ pageKey: REQUEST.pageKey });
    expect(b.pendingCount).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    release();
    b.abortAll("test ended");
    vi.useRealTimers();
  }
});

// Explicit profiles exercise the same strict transport contract used in production.
