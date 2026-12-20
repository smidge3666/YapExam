/// <reference types="node" />
import { describe, expect, it } from "vitest";
import { AnalysisBridge } from "./analysis-bridge.js";
import type { RasterOptions } from "./analysis-rasteriser.js";
import { PNG, page, fakeHarness, REQUEST, deferred } from "./test-support/analysis-bridge.js";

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
