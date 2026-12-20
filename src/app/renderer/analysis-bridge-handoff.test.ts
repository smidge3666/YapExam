/// <reference types="node" />
import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { AnalysisBridge } from "./analysis-bridge.js";
import type { RasterisedPage, RasterOptions } from "./analysis-rasteriser.js";
import { BitmapBroker, type BitmapRequest } from "../main/analysis/bitmap-broker.js";
import type { IpcRequest } from "@shared/ipc.js";
import { PNG, page, REQUEST, deferred, settle } from "./test-support/analysis-bridge.js";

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
