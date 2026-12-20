import { openAnalysisHarness, fakeVisionTarget } from "./analysis.js";
import { visionPage, visionReply } from "./vision-page.js";
import { join } from "node:path";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { createRegistry, Harness, type Registry } from "@earendil-works/pi-durable";
import { ANALYSIS_CONFIG } from "../analysis/analysis-config.js";
import { AnalysisManifestDoc } from "../analysis/analysis-docs.js";
import { BitmapBroker, type BitmapRequest } from "../analysis/bitmap-broker.js";
import { AnalyzePageTask, type PageTaskInput, type PageTaskDeps, type PageLogEvent } from "../analysis/page-task.js";
import { createFakeModelCaller, type PageCallInput, type PageCallResult } from "../analysis/page-model-caller.js";
import { __clearPageTaskDepsForTest, registerPageTaskDeps } from "../analysis/analysis-host.js";
import type { RolePrompt } from "../analysis/role-prompt.js";
import { trackTempDir } from "./temp-dirs.js";

export const ctx: Context = BACKGROUND_CONTEXT;

// --- fixtures ---------------------------------------------------------------

export const PROMPT: RolePrompt = {
  role: "vision",
  text: "synthetic vision prompt",
  promptHash: "0".repeat(64),
  source: "bundled",
  path: "/synthetic/vision.md",
};

/** The structure role prompt, as this fixture supplies it. */
export const schemeReply = () => visionReply(visionPage("scheme"));
export const questionReply = () => visionReply(visionPage("question"));

export interface HarnessFixture {
  readonly harness: Harness;
  readonly registry: Registry;
  readonly storagePath: string;
  readonly logEvents: PageLogEvent[];
  readonly bitmapRequests: BitmapRequest[];
  close(): Promise<void>;
}

export const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]);

export async function openFixture(options?: {
  readonly replies?: readonly string[];
  readonly failures?: readonly (Partial<PageCallResult> | null)[];
  readonly textRuns?: number;
  readonly producers?: { vision: boolean; digital: boolean };
  readonly bitmapOverride?: (request: BitmapRequest) => ReturnType<PageTaskDeps["requestBitmap"]> | null;
  readonly onCall?: (input: PageCallInput) => void;
  readonly beforePrompt?: () => void;
  readonly beforeTarget?: () => void;
  readonly configOverrides?: Partial<PageTaskDeps["config"]>;
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}): Promise<HarnessFixture> {
  const dir = await trackTempDir("spm-3bi-");
  const storagePath = join(dir, "session.sqlite");

  const logEvents: PageLogEvent[] = [];
  const bitmapRequests: BitmapRequest[] = [];
  const replies = options?.replies;

  const broker = new BitmapBroker({
    imageBytesCap: ANALYSIS_CONFIG.imageBytesCap,
    fallbackLongEdgePx: 1024,
    requestTimeoutMs: 2_000,
    isCommitted: async () => false,
    isSelected: async () => true,
  });

  const deps: PageTaskDeps = {
    config: {
      renderLongEdgePx: ANALYSIS_CONFIG.renderLongEdgePx,
      timeoutMs: ANALYSIS_CONFIG.timeoutMs,
      retryCap: ANALYSIS_CONFIG.retryCap,
      backoffBaseMs: ANALYSIS_CONFIG.backoffBaseMs,
      backoffMaxMs: ANALYSIS_CONFIG.backoffMaxMs,
      slowEndpointWarnMs: ANALYSIS_CONFIG.slowEndpointWarnMs,
      lowConfidenceThreshold: ANALYSIS_CONFIG.lowConfidenceThreshold,
      ...options?.configOverrides,
    },
    loadPrompt: async () => { options?.beforePrompt?.(); return PROMPT; },
    resolveTarget: async () => { options?.beforeTarget?.(); return fakeVisionTarget(undefined, "vision"); },
    caller: createFakeModelCaller(
      (() => {
        let call = 0;
        return (input: PageCallInput) => {
          options?.onCall?.(input);
          const text = replies?.[Math.min(call, replies.length - 1)] ?? visionReply(visionPage(input.slot));
          const failure = options?.failures?.[call];
          call += 1;
          if (failure) return { text, failure: { text: "", stopReason: "error", errorMessage: null,
            usage: { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cost: null },
            latencyMs: 0, status: null, retryAfterMs: null, timedOut: false, ...failure } };
          return { text };
        };
      })(),
    ),
    requestBitmap: async (request) => {
      bitmapRequests.push(request);
      const override = options?.bitmapOverride?.(request) ?? null;
      if (override) return override;
      // Supply the bytes asynchronously, exactly as the renderer would.
      void (async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        await broker.accept({
          runId: request.runId,
          pageKey: request.pageKey,
          requestId: request.requestId,
          purpose: request.purpose,
          reason: request.reason,
          bytes: PNG,
          mimeType: "image/png",
          pixelWidth: 1064,
          pixelHeight: 1600,
          longEdgePx: request.longEdgePx,
        });
      })();
      return broker.request(request);
    },
    logEvent: (event) => logEvents.push(event),
    sleep: options?.sleep ?? (async () => {}),
    now: () => 1_700_000_000_000,
  };

  const registry = createRegistry();
  registry.install({
    name: "spm.analysis",
    tasks: [AnalyzePageTask] as never,
  });

  const harness = await openAnalysisHarness(storagePath, registry);

  // Dependencies are registered per conversation, not through HarnessOptions.settings.
  const root = await harness.root(ctx);
  __clearPageTaskDepsForTest();
  registerPageTaskDeps(String(root.id), deps);

  harness.resume();

  return {
    harness,
    registry,
    storagePath,
    logEvents,
    bitmapRequests,
    async close() {
      await harness.close(ctx);
    },
  };
}

/** Create one page task and wait for the terminal receipt. */
export async function runPage(
  fixture: HarnessFixture,
  page: PageTaskInput,
): Promise<unknown> {
  const root = await fixture.harness.root(ctx);
  const id = await root.commit(
    async (tx) =>
      tx.createTask(AnalyzePageTask, page, {
        ownership: { kind: "conversation" },
        conversationId: root.id,
      }),
    ctx,
  );
  fixture.harness.resume();
  return fixture.harness.waitForTask(id as never, ctx);
}

export const blankBitmap = (request: BitmapRequest) => Promise.resolve({
  kind: "blank" as const, pageKey: request.pageKey, longEdgePx: request.longEdgePx,
  pixelWidth: 1064, pixelHeight: 1600,
});

export async function selectPages(fixture: HarnessFixture, runId: string, pageKeys: string[]) {
  const root = await fixture.harness.root(ctx);
  await root.commit(async tx => {
    const manifest = await tx.doc(AnalysisManifestDoc);
    manifest.runId = runId;
    manifest.pageKeys = pageKeys;
  }, ctx);
}
