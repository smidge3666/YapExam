import { openAnalysisHarness, fakeVisionTarget } from "./analysis.js";
import { visionPage, visionReply } from "./vision-page.js";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { join } from "node:path";
import { ANALYSIS_CONFIG } from "../analysis/analysis-config.js";
import { BitmapBroker, type BitmapRequest } from "../analysis/bitmap-broker.js";
import { AnalyzePageTask, type PageLogEvent, type PageTaskDeps } from "../analysis/page-task.js";
import { __clearPageTaskDepsForTest, registerPageTaskDeps } from "../analysis/analysis-host.js";
import { createFakeModelCaller, type PageCallInput, type PageCallResult } from "../analysis/page-model-caller.js";
import type { RolePrompt } from "../analysis/role-prompt.js";
import { trackTempDir } from "./temp-dirs.js";

export const ctx: Context = BACKGROUND_CONTEXT;
export const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

export const PROMPT: RolePrompt = {
  role: "vision",
  text: "synthetic prompt",
  promptHash: "a".repeat(64),
  source: "bundled",
  path: "/synthetic/vision.md",
};

export const reply = (overrides = {}) => visionReply({ ...visionPage("scheme"), ...overrides });

/** A reply-producing script: one entry per model call, with per-call failure options. */
interface ScriptedCall {
  readonly text?: string;
  readonly throwError?: Error;
  readonly latencyMs?: number;
  readonly status?: number | null;
  readonly stopReason?: string;
  readonly errorMessage?: string | null;
}

interface Fixture {
  readonly harness: Harness;
  readonly logEvents: PageLogEvent[];
  readonly bitmapRequests: BitmapRequest[];
  readonly calls: number;
  close(): Promise<void>;
}

export async function fixture(options: {
  readonly script: readonly ScriptedCall[];
  readonly textRuns?: number;
  readonly bitmapBytes?: Uint8Array;
  readonly retryCap?: number;
  readonly sleepRecorder?: number[];
  readonly bitmapFailure?: (request: BitmapRequest) => Error | null;
  readonly producers?: { vision: boolean; digital: boolean };
}): Promise<Fixture> {
  const dir = await trackTempDir("spm-3bi-behaviour-");
  const storagePath = join(dir, "session.sqlite");

  __clearPageTaskDepsForTest();

  const logEvents: PageLogEvent[] = [];
  const bitmapRequests: BitmapRequest[] = [];
  const state = { calls: 0 };
  const bytes = options.bitmapBytes ?? PNG;

  const broker = new BitmapBroker({
    imageBytesCap: ANALYSIS_CONFIG.imageBytesCap,
        fallbackLongEdgePx: 1024,
    requestTimeoutMs: 1_000,
    isCommitted: async () => false,
    isSelected: async () => true,
  });

  const caller = createFakeModelCaller((input: PageCallInput): { text: string; latencyMs?: number; failure?: PageCallResult } => {
    const step = options.script[Math.min(state.calls, options.script.length - 1)]!;
    state.calls += 1;
    if (step.throwError) throw step.throwError;
    if (step.status !== undefined && step.status !== null && step.status >= 400) {
      // A transport-level failure is delivered as a result, as pi-ai does.
      return {
        text: "",
        latencyMs: step.latencyMs ?? 1,
        failure: {
          text: "",
          stopReason: step.stopReason ?? "error",
          errorMessage: step.errorMessage ?? `${step.status}: synthetic`,
          usage: { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cost: null },
          latencyMs: step.latencyMs ?? 1,
          status: step.status,
          retryAfterMs: null,
          timedOut: false,
        },
      };
    }
    if (step.stopReason && step.stopReason !== "stop") {
      return {
        text: step.text ?? "",
        latencyMs: step.latencyMs ?? 1,
        failure: {
          text: step.text ?? "",
          stopReason: step.stopReason,
          errorMessage: step.errorMessage ?? null,
          usage: { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cost: null },
          latencyMs: step.latencyMs ?? 1,
          status: step.status ?? null,
          retryAfterMs: null,
          timedOut: false,
        },
      };
    }
    void input;
    return { text: step.text ?? reply(), latencyMs: step.latencyMs ?? 5 };
  });

  const deps: PageTaskDeps = {
    config: {
      renderLongEdgePx: ANALYSIS_CONFIG.renderLongEdgePx,
      timeoutMs: ANALYSIS_CONFIG.timeoutMs,
      retryCap: options.retryCap ?? ANALYSIS_CONFIG.retryCap,
      backoffBaseMs: ANALYSIS_CONFIG.backoffBaseMs,
      backoffMaxMs: ANALYSIS_CONFIG.backoffMaxMs,
      slowEndpointWarnMs: ANALYSIS_CONFIG.slowEndpointWarnMs,
      lowConfidenceThreshold: ANALYSIS_CONFIG.lowConfidenceThreshold,
    },
    loadPrompt: async () => PROMPT,
    resolveTarget: async () => fakeVisionTarget(undefined, "vision"),
    caller,
    requestBitmap: async (request) => {
      bitmapRequests.push(request);
      const failure = options.bitmapFailure?.(request) ?? null;
      if (failure) throw failure;
      void (async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        await broker.accept({
          runId: request.runId,
          pageKey: request.pageKey,
          requestId: request.requestId,
          purpose: request.purpose,
          reason: request.reason,
          bytes,
          mimeType: "image/png",
          pixelWidth: 1064,
          pixelHeight: 1600,
          longEdgePx: request.longEdgePx,
        });
      })();
      return broker.request(request);
    },
    logEvent: (event) => logEvents.push(event),
    sleep: async (ms) => {
      options.sleepRecorder?.push(ms);
    },
    now: () => 1_700_000_000_000,
  };

  const registry = createRegistry();
  registry.install({ name: "spm.analysis", tasks: [AnalyzePageTask] as never });

  const harness = await openAnalysisHarness(storagePath, registry);
  const root = await harness.root(ctx);
  registerPageTaskDeps(String(root.id), deps);
  harness.resume();

  return {
    harness,
    logEvents,
    bitmapRequests,
    get calls() {
      return state.calls;
    },
    close: () => harness.close(ctx),
  };
}

export async function createPage(
  f: Fixture | { harness: Harness },
  page: { runId: string; pageKey: string; slot: "question" | "scheme"; pageNumber: number },
): Promise<unknown> {
  const root = await f.harness.root(ctx);
  const id = await root.commit(
    async (tx) =>
      tx.createTask(AnalyzePageTask, page, {
        ownership: { kind: "conversation" },
        conversationId: root.id,
      }),
    ctx,
  );
  f.harness.resume();
  return (f.harness as Harness).waitForTask(id as never, ctx);
}

// ---------------------------------------------------------------------------
