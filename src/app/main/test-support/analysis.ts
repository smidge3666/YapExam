import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { Harness, type Registry } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { join } from "node:path";
import { ANALYSIS_CONFIG } from "../analysis/analysis-config.js";
import { AnalysisRunner } from "../analysis/analysis-runner.js";
import { __clearPageTaskDepsForTest } from "../analysis/analysis-host.js";
import { BitmapBroker } from "../analysis/bitmap-broker.js";
import { createFakeModelCaller, createPageModelCaller } from "../analysis/page-model-caller.js";
import type { PageTaskDeps } from "../analysis/page-task.js";
import { pageKeyFor } from "../analysis/run-manifest.js";
import type { PartialPageTaskDeps } from "../analysis/session-analysis.js";
import { trackTempDir } from "./temp-dirs.js";
import { visionPage, visionReply } from "./vision-page.js";

/** Keep resume, registration and close under the test's control, including crash tests. */
export async function openAnalysisHarness(path: string, registry: Registry, onReport: Parameters<typeof Harness.open>[1]["onReport"] = () => {}) {
  return Harness.open(await openNodeSqliteStorage(path), {
    models: () => { throw new Error("Unexpected Durable model dispatch"); },
    registry, onReport,
  }, BACKGROUND_CONTEXT);
}

export function fakeVisionTarget(baseUrl = "http://127.0.0.1:1/v1", profile: "small" | "vision" = "small"): Awaited<ReturnType<PageTaskDeps["resolveTarget"]>> {
  const medium = profile === "vision";
  const route = medium
    ? { providerId: "fake-provider", modelId: "fake-vision", thinking: "medium" as const, maxOutputTokens: 8192 }
    : { providerId: "p", modelId: "m", thinking: "off" as const, maxOutputTokens: 1 };
  return { ...route, temperature: null, target: {
    ...route, baseUrl, inputModalities: ["text", "image"], contextLength: medium ? 128_000 : 1, temperature: null,
  } };
}

export function sessionDeps(loadPrompt: PageTaskDeps["loadPrompt"]): PartialPageTaskDeps {
  return {
    config: {
      renderLongEdgePx: 1600, timeoutMs: 60_000, slowEndpointWarnMs: 40_000,
      retryCap: 0, backoffBaseMs: 1, backoffMaxMs: 1, lowConfidenceThreshold: 0.8,
    },
    loadPrompt,
    resolveTarget: async () => { throw new Error("Unexpected model resolution"); },
    logEvent: () => {},
  };
}

export async function openRunnerFixture(options: {
  registry?: Registry;
  baseUrl?: string;
  onCall?: (key: string) => void;
  fails?: (key: string) => boolean;
  promptHash: string;
  png: Uint8Array;
}) {
  const dbPath = join(await trackTempDir("yap-runner-"), "session.sqlite");
  __clearPageTaskDepsForTest();
  const harness = await openAnalysisHarness(dbPath, options.registry ?? AnalysisRunner.registry());
  const root = await harness.root(BACKGROUND_CONTEXT);
  const broker = new BitmapBroker({
    imageBytesCap: ANALYSIS_CONFIG.imageBytesCap, fallbackLongEdgePx: 1024, requestTimeoutMs: 2000,
    isCommitted: async () => false, isSelected: async () => true, isRepairContextSelected: async () => true,
  });
  const deps: PageTaskDeps = {
    config: {
      renderLongEdgePx: ANALYSIS_CONFIG.renderLongEdgePx, timeoutMs: ANALYSIS_CONFIG.timeoutMs,
      retryCap: 0, backoffBaseMs: 1, backoffMaxMs: 2,
      slowEndpointWarnMs: ANALYSIS_CONFIG.slowEndpointWarnMs, lowConfidenceThreshold: ANALYSIS_CONFIG.lowConfidenceThreshold,
    },
    loadPrompt: async () => ({
      role: "vision", text: "synthetic", promptHash: options.promptHash, source: "bundled", path: "/synthetic/vision.md",
    }),
    resolveTarget: async () => fakeVisionTarget(options.baseUrl),
    caller: options.baseUrl ? createPageModelCaller(async () => "synthetic-key") : createFakeModelCaller(input => {
      const key = pageKeyFor(input.slot, input.pageNumber);
      options.onCall?.(key);
      if (options.fails?.(key)) return { text: "" };
      return { text: visionReply(visionPage(input.slot, { unitId: `${input.pageNumber}(a)` })) };
    }),
    // The broker resolves its recipient after validation, then registers the request synchronously.
    requestBitmap: (request, signal) => broker.request(request, () => {
      queueMicrotask(() => void broker.accept({
        ...request, senderId: 1, bytes: options.png, mimeType: "image/png", pixelWidth: 10, pixelHeight: 10,
      }));
      return 1;
    }, signal),
    logEvent: () => {}, sleep: async () => {}, now: () => 1_700_000_000_000,
  };
  return { harness, root, dbPath, deps, conversationId: root.id, close: () => harness.close(BACKGROUND_CONTEXT) };
}

export function fixturePage(runId: string, slot: "question" | "scheme", pageNumber: number) {
  return { runId, slot, pageNumber, pageKey: pageKeyFor(slot, pageNumber) };
}
