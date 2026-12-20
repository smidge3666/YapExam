import { requestGate } from "../test-support/loopback.js";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { pageTaskDeps } from "./analysis-host.js";
import { describe, expect, it, vi } from "vitest";
import { appPaths } from "../paths.js";
import { SessionAnalysisService } from "./session-analysis.js";
import { NativeTransportFault } from "../pi-native-transport.js";
import type { PageModelCaller } from "./page-model-caller.js";
import type { PageTaskDeps } from "./page-task.js";
import { mkdir, writeFile } from "node:fs/promises";
import { trackTempDir } from "../test-support/temp-dirs.js";
import { SUBJECT, SESSION, deps } from "../test-support/session-fixture.js";

function validPng1600(): Uint8Array {
  const png = Buffer.alloc(33);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(png);
  png.writeUInt32BE(13, 8);
  png.write("IHDR", 12);
  png.writeUInt32BE(1200, 16);
  png.writeUInt32BE(1600, 20);
  return new Uint8Array(png);
}

function validWebp1600(): Uint8Array {
  const lossy = Buffer.from([0, 0, 0, 0x9d, 1, 0x2a, 0xb0, 4, 0x40, 6]);
  const chunk = Buffer.alloc(8 + lossy.length);
  chunk.write("VP8 ", 0);
  chunk.writeUInt32LE(lossy.length, 4);
  lossy.copy(chunk, 8);
  const riff = Buffer.alloc(12 + chunk.length);
  riff.write("RIFF", 0);
  riff.writeUInt32LE(chunk.length + 4, 4);
  riff.write("WEBP", 8);
  chunk.copy(riff, 12);
  return new Uint8Array(riff);
}

async function rasterService(format: () => "webp" | "png") {
  const paths = appPaths(await trackTempDir("yap-raster-"));
  const dir = join(paths.subjectsDir, SUBJECT, "sessions", SESSION);
  await mkdir(dir, { recursive: true });
  for (const slot of ["question", "scheme"]) await writeFile(join(dir, slot + ".pdf"), "%PDF-1.4\n");
  return new SessionAnalysisService(paths, undefined, undefined, format);
}

async function openRaster(service: SessionAnalysisService, caller: PageModelCaller) {
  const resolveTarget: PageTaskDeps["resolveTarget"] = async () => ({
    target: {
      providerId: "p",
      baseUrl: "http://127.0.0.1:1/v1",
      modelId: "m",
      inputModalities: ["text", "image"],
      contextLength: 100_000,
      thinking: "off",
      maxOutputTokens: 2048,
      temperature: null,
    },
    modelId: "m",
    providerId: "p",
    thinking: "off",
    maxOutputTokens: 2048,
    temperature: null,
  });

  await service.open({
    subjectId: SUBJECT,
    sessionId: SESSION,
    deps: {
      ...deps(),
      config: { ...deps().config, retryCap: 1, backoffBaseMs: 1, backoffMaxMs: 2 },
      caller,
      sleep: async () => {},
    },
    resolveTarget,
    resolveApiKey: async () => null,
    prepareStructure: async () => ({
      promptHash: "a".repeat(64),
      provenance: {
        providerId: "fixture",
        modelId: "fixture",
        routeHash: "fixture",
        promptHash: "a".repeat(64),
        promptSource: "bundled",
        contextLength: null,
        maxOutputTokens: 32768,
        maxOutputBytes: 131072,
        timeoutMs: 180000,
      },
      preflight: () => ({ inputBytes: 1 }),
      call: async (content, _signal, beforeDispatch) => {
        await beforeDispatch?.();
        const parsed = JSON.parse(content) as { input: { inputDigest: string } };
        return JSON.stringify({ version: 5, inputDigest: parsed.input.inputDigest, units: [] });
      },
    }),
  });
}

describe("v4 parallel raster queue and WebP / PNG-on-retry encoding", () => {
  it("uses WebP for initial parallel scans, serializes per-slot rasters cleanly, and falls back to PNG on automatic and manual retries", async () => {
    let configuredFormat: "webp" | "png" = "webp";
    const service = await rasterService(() => configuredFormat);
    const pngBytes = validPng1600();
    const webpBytes = validWebp1600();

    const requestedEncodings: { pageKey: string; mimeType: string | undefined; quality: number | undefined }[] = [];
    const receivedMimes: { pageKey: string; mimeType: string }[] = [];
    const poolFull = requestGate();
    let activeVisionCalls = 0;
    let peakVisionCalls = 0;
    const failOnce = new Set(["q:02"]);
    const failAlways = new Set(["q:03"]);
    let failAlwaysActive = true;

    service.setPageRequester(request => {
      requestedEncodings.push({
        pageKey: request.pageKey,
        mimeType: request.encoding?.mimeType,
        quality: request.encoding?.quality,
      });
      const bytes = request.encoding?.mimeType === "image/webp" ? webpBytes : pngBytes;
      const mimeType = request.encoding?.mimeType ?? "image/png";
      void (async () => {
        await Promise.resolve(); // The broker registers synchronously after the requester returns.
        await service.submitBitmap({
          subjectId: request.subjectId,
          sessionId: request.sessionId,
          runId: request.runId,
          pageKey: request.pageKey,
          requestId: request.requestId,
          senderId: 1,
          purpose: request.purpose,
          reason: request.reason,
          kind: "image",
          mimeType,
          bytes,
          longEdgePx: request.longEdgePx,
          pixelWidth: 1200,
          pixelHeight: 1600,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        });
      })();
      return 1;
    });

    const caller: PageModelCaller = {
      async call(_target, input) {
        const pageKey = `${input.slot === "question" ? "q" : "s"}:${String(input.pageNumber).padStart(2, "0")}`;
        receivedMimes.push({ pageKey, mimeType: input.image.mimeType });
        activeVisionCalls += 1;
        peakVisionCalls = Math.max(peakVisionCalls, activeVisionCalls);
        if (activeVisionCalls === 4) poolFull.release();
        await poolFull.pending;
        activeVisionCalls -= 1;

        if (failOnce.delete(pageKey)) {
          return { text: "not json", stopReason: "stop", errorMessage: null, usage: null, latencyMs: 5, status: 200, retryAfterMs: null, timedOut: false };
        }
        if (failAlwaysActive && failAlways.has(pageKey)) {
          return { text: "still not json", stopReason: "stop", errorMessage: null, usage: null, latencyMs: 5, status: 200, retryAfterMs: null, timedOut: false };
        }
        return {
          text: JSON.stringify({
            version: 4,
            fragments: [{
              printedLabel: `${input.pageNumber}(a)`,
              markdown: `Page ${pageKey}`,
              box: [0.1, 0.1, 0.8, 0.2],
              kind: "text",
              marks: { text: "[2]", amounts: [2] },
              requiresVisualGrading: false,
              figureRefs: [],
            }],
            figures: [],
          }),
          stopReason: "stop",
          errorMessage: null,
          usage: null,
          latencyMs: 5,
          status: 200,
          retryAfterMs: null,
          timedOut: false,
        };
      },
    };

    try {
      await openRaster(service, caller);
      const qSha = createHash("sha256").update(Buffer.from("%PDF-1.4\n")).digest("hex");
      const firstRun = await service.start({
        subjectId: SUBJECT,
        sessionId: SESSION,
        runId: "v4-webp-run",
        questionPages: [1, 2, 3, 4],
        schemePages: [],
        questionSha256: qSha,
        schemeSha256: qSha,
        pageRanges: { question: "1-4", scheme: null },
        extractionVersion: 4,
        visionConcurrency: 4,
        pageCounts: { question: 4, scheme: 1 },
      });

      expect(firstRun.status).toBe("complete_with_failures");
      expect(firstRun.pagesFailed).toBe(1);
      // All 4 concurrent question pages ran in parallel without BitmapBroker "busy" errors.
      expect(peakVisionCalls).toBe(4);
      // Initial attempts for q:01..q:04 all used WebP (0.90), while automatic retries on q:02 & q:03 switched to PNG.
      expect(requestedEncodings.filter(e => e.pageKey === "q:01")).toEqual([{ pageKey: "q:01", mimeType: "image/webp", quality: 0.9 }]);
      expect(requestedEncodings.filter(e => e.pageKey === "q:02")).toEqual([
        { pageKey: "q:02", mimeType: "image/webp", quality: 0.9 },
        { pageKey: "q:02", mimeType: "image/png", quality: undefined },
      ]);
      expect(requestedEncodings.filter(e => e.pageKey === "q:03")).toEqual([
        { pageKey: "q:03", mimeType: "image/webp", quality: 0.9 },
        { pageKey: "q:03", mimeType: "image/png", quality: undefined },
      ]);
      expect(receivedMimes.filter(e => e.pageKey === "q:02").map(e => e.mimeType)).toEqual(["image/webp", "image/png"]);

      // Manual single-page retryPage also uses lossless PNG even while WebP is still configured.
      failAlwaysActive = false;
      requestedEncodings.length = 0;
      const retried = await service.retryPage({
        subjectId: SUBJECT,
        sessionId: SESSION,
        pageKey: "q:03",
        runId: "v4-webp-run",
        visionConcurrency: 4,
      });
      expect(retried.status).toBe("complete");
      expect(retried.pagesFailed).toBe(0);
      expect(requestedEncodings).toEqual([{ pageKey: "q:03", mimeType: "image/png", quality: undefined }]);

      // Switching the preference to PNG applies to the next run's initial attempt too.
      configuredFormat = "png";
      requestedEncodings.length = 0;
      const pngRun = await service.start({
        subjectId: SUBJECT,
        sessionId: SESSION,
        runId: "v4-png-run",
        questionPages: [1],
        schemePages: [],
        questionSha256: qSha,
        schemeSha256: qSha,
        pageRanges: { question: "1", scheme: null },
        extractionVersion: 4,
        visionConcurrency: 2,
        pageCounts: { question: 4, scheme: 1 },
      });
      expect(pngRun.status).toBe("complete");
      expect(requestedEncodings).toEqual([{ pageKey: "q:01", mimeType: "image/png", quality: undefined }]);
    } finally {
      await service.close(SUBJECT, SESSION);
    }
  });

  it("unblocks queued workers inside the per-slot raster queue immediately on close with no late onRequestPage", async () => {
    const service = await rasterService(() => "webp");
    const requestedPages: string[] = [];

    service.setPageRequester(request => {
      requestedPages.push(request.pageKey);
      // Intentionally never submit a bitmap so q:02..q:04 stay queued behind q:01.
      return 1;
    });

    const stubStructure = async () => ({
      promptHash: "a".repeat(64),
      provenance: {
        providerId: "fixture", modelId: "fixture", routeHash: "fixture", promptHash: "a".repeat(64),
        promptSource: "bundled" as const, contextLength: null, maxOutputTokens: 32768, maxOutputBytes: 131072, timeoutMs: 180000,
      },
      preflight: () => ({ inputBytes: 1 }),
      call: async (content: string) => {
        const parsed = JSON.parse(content) as { input: { inputDigest: string } };
        return JSON.stringify({ version: 5, inputDigest: parsed.input.inputDigest, units: [] });
      },
    });

    await service.open({
      subjectId: SUBJECT,
      sessionId: SESSION,
      deps: { ...deps(), caller: { call: async () => { throw new Error("should not reach Vision"); } } },
      resolveTarget: async () => ({
        target: { providerId: "p", baseUrl: "http://127.0.0.1:1/v1", modelId: "m", inputModalities: ["text", "image"], contextLength: 100_000, thinking: "off", maxOutputTokens: 2048, temperature: null },
        modelId: "m", providerId: "p", thinking: "off", maxOutputTokens: 2048, temperature: null,
      }),
      resolveApiKey: async () => null,
      prepareStructure: stubStructure,
    });

    const sha = createHash("sha256").update(Buffer.from("%PDF-1.4\n")).digest("hex");
    // Observe entry to the real per-slot queue, before the broker calls the renderer.
    const conversation = await service.conversationIdForTest(SUBJECT, SESSION);
    const queued = vi.spyOn(pageTaskDeps(String(conversation)), "requestBitmap");
    let running: Promise<unknown> | undefined;
    try {
      ({ running } = await service.startAdmitted({
        subjectId: SUBJECT,
        sessionId: SESSION,
        runId: "v4-queue-abort",
        questionPages: [1, 2, 3, 4],
        schemePages: [],
        questionSha256: sha,
        schemeSha256: sha,
        pageRanges: { question: "1-4", scheme: null },
        extractionVersion: 4,
        visionConcurrency: 4,
        pageCounts: { question: 4, scheme: 1 },
      }));
      await vi.waitFor(() => {
        expect(queued.mock.calls.map(([request]) => request.pageKey).sort()).toEqual(["q:01", "q:02", "q:03", "q:04"]);
        expect(requestedPages).toEqual(["q:01"]);
      }, { timeout: 2_000 });
    } finally {
      queued.mockRestore();
      const startedClose = Date.now();
      await service.close(SUBJECT, SESSION);
      const elapsed = Date.now() - startedClose;
      await running?.catch(() => undefined);
      expect(elapsed).toBeLessThan(2_000);
    }
    expect(requestedPages).toEqual(["q:01"]);
  });

  it("retries initial WebP with PNG on Pi-native 400/422 plan_unsupported and encode_format, while keeping local plan_unsupported terminal", async () => {
    const service = await rasterService(() => "webp");
    const pngBytes = validPng1600();
    const webpBytes = validWebp1600();
    const requestedEncodings: { pageKey: string; mimeType: string | undefined }[] = [];
    const visionCalls: { pageKey: string; mimeType: string }[] = [];

    service.setPageRequester(request => {
      requestedEncodings.push({ pageKey: request.pageKey, mimeType: request.encoding?.mimeType });
      // For q:04's initial WebP request, simulate a renderer that failed to encode WebP and returned PNG.
      const mismatchedEncode = request.pageKey === "q:04" && request.encoding?.mimeType === "image/webp";
      const bytes = !mismatchedEncode && request.encoding?.mimeType === "image/webp" ? webpBytes : pngBytes;
      const mimeType = !mismatchedEncode && request.encoding?.mimeType === "image/webp" ? "image/webp" : "image/png";
      void (async () => {
        await Promise.resolve(); // The broker registers synchronously after the requester returns.
        await service.submitBitmap({
          subjectId: request.subjectId,
          sessionId: request.sessionId,
          runId: request.runId,
          pageKey: request.pageKey,
          requestId: request.requestId,
          senderId: 1,
          purpose: request.purpose,
          reason: request.reason,
          kind: "image",
          mimeType,
          bytes,
          longEdgePx: request.longEdgePx,
          pixelWidth: 1200,
          pixelHeight: 1600,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        });
      })();
      return 1;
    });

    const caller: PageModelCaller = {
      async call(_target, input) {
        const pageKey = `${input.slot === "question" ? "q" : "s"}:${String(input.pageNumber).padStart(2, "0")}`;
        visionCalls.push({ pageKey, mimeType: input.image.mimeType });
        // q:01: Pi-native HTTP 400 unsupported on WebP -> should retry with PNG and succeed.
        if (pageKey === "q:01" && input.image.mimeType === "image/webp") {
          throw new NativeTransportFault("unsupported", 400);
        }
        // q:02: Pi-native HTTP 422 unsupported reply on WebP -> should retry with PNG and succeed.
        if (pageKey === "q:02" && input.image.mimeType === "image/webp") {
          return { text: "", stopReason: "error", errorMessage: "422 unprocessable", nativeFailure: "unsupported", usage: null, latencyMs: 5, status: 422, retryAfterMs: null, timedOut: false };
        }
        // q:03: Local Pi-native unsupported (status: null) -> must stay strictly terminal (no retry).
        if (pageKey === "q:03") {
          throw new NativeTransportFault("unsupported");
        }
        return {
          text: JSON.stringify({
            version: 4,
            fragments: [{
              printedLabel: `${input.pageNumber}(a)`,
              markdown: `Page ${pageKey}`,
              box: [0.1, 0.1, 0.8, 0.2],
              kind: "text",
              marks: { text: "[1]", amounts: [1] },
              requiresVisualGrading: false,
              figureRefs: [],
            }],
            figures: [],
          }),
          stopReason: "stop",
          errorMessage: null,
          usage: null,
          latencyMs: 5,
          status: 200,
          retryAfterMs: null,
          timedOut: false,
        };
      },
    };

    try {
      await openRaster(service, caller);
      const sha = createHash("sha256").update(Buffer.from("%PDF-1.4\n")).digest("hex");
      const result = await service.start({
        subjectId: SUBJECT,
        sessionId: SESSION,
        runId: "v4-webp-fallback-run",
        questionPages: [1, 2, 3, 4],
        schemePages: [],
        questionSha256: sha,
        schemeSha256: sha,
        pageRanges: { question: "1-4", scheme: null },
        extractionVersion: 4,
        visionConcurrency: 4,
        pageCounts: { question: 4, scheme: 1 },
      });

      expect(result.status).toBe("complete_with_failures");
      expect(result.pagesDone).toBe(4);
      expect(result.pagesFailed).toBe(1);

      // q:01 & q:02 retried with PNG after 400/422 plan_unsupported and committed.
      expect(visionCalls.filter(c => c.pageKey === "q:01").map(c => c.mimeType)).toEqual(["image/webp", "image/png"]);
      expect(visionCalls.filter(c => c.pageKey === "q:02").map(c => c.mimeType)).toEqual(["image/webp", "image/png"]);
      // q:03 stayed strictly terminal on local status: null plan_unsupported.
      expect(visionCalls.filter(c => c.pageKey === "q:03").map(c => c.mimeType)).toEqual(["image/webp"]);
      const q3 = await service.readPage(SUBJECT, SESSION, "q:03");
      expect(q3?.status).toBe("failed");
      expect(q3?.error?.code).toBe("plan_unsupported");
      // q:04 failed encode_format before Vision dispatch on attempt 1, then retried with PNG and succeeded.
      expect(requestedEncodings.filter(e => e.pageKey === "q:04").map(e => e.mimeType)).toEqual(["image/webp", "image/png"]);
      expect(visionCalls.filter(c => c.pageKey === "q:04").map(c => c.mimeType)).toEqual(["image/png"]);
    } finally {
      await service.close(SUBJECT, SESSION);
    }
  });
});
