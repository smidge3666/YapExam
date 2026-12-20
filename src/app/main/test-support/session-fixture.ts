import { fakeVisionTarget, sessionDeps } from "./analysis.js";
import { join } from "node:path";
import { appPaths } from "../paths.js";
import { SessionAnalysisService } from "../analysis/session-analysis.js";
import type { PartialPageTaskDeps } from "../analysis/session-analysis.js";
import { AnalysisRunner } from "../analysis/analysis-runner.js";
import type { PageModelCaller } from "../analysis/page-model-caller.js";
import type { PageTaskDeps } from "../analysis/page-task.js";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ConversationId } from "@earendil-works/pi-durable";
import { mkdir, writeFile } from "node:fs/promises";
import { trackTempDir } from "./temp-dirs.js";

export const SUBJECT = "a".repeat(32);
export const SESSION = "b".repeat(32);

export function deps(): PartialPageTaskDeps {
  return sessionDeps(async () => ({
      role: "vision",
      text: "synthetic",
      promptHash: "d".repeat(64),
      source: "bundled",
      path: "/synthetic/vision.md",
    }));
}

export async function service() {
  const root = await trackTempDir("spm-3bi-lifecycle-");
  const paths = appPaths(root);
  const sessionDirectory = join(paths.subjectsDir, SUBJECT, "sessions", SESSION);
  await (await import("node:fs/promises")).mkdir(sessionDirectory, { recursive: true });
  return {
    root,
    paths,
    sessionDirectory,
    service: new SessionAnalysisService(paths),
  };
}

/**
 * A real open session whose page Task blocks inside its model call.
 *
 * Used by the live-run deletion tests: the run must be genuinely in flight, not merely
 * "started", for the assertion to mean anything (review round 2, finding 4).
 */
export async function liveSession(options?: { readonly blockBitmap?: boolean; readonly holdCall?: (slot: "question" | "scheme", signal: AbortSignal) => Promise<void> }): Promise<{
  root: string;
  sessionDirectory: string;
  service: SessionAnalysisService;
  conversationId: ConversationId;
  runner: AnalysisRunner;
  /** The SERVICE's runner — the one whose `isRunning` matters. */
  serviceRunner: () => AnalysisRunner | null;
  deps: PageTaskDeps;
  /** Model calls entered so far. */
  entered: number;
  /** Attempts the runner admitted. */
  entries: number;
}> {
  const root = await trackTempDir("spm-3bi-live-");
  const paths = appPaths(root);
  const sessionDirectory = join(paths.subjectsDir, SUBJECT, "sessions", SESSION);
  await mkdir(sessionDirectory, { recursive: true });
  await writeFile(join(sessionDirectory, "question.pdf"), "q");
  await writeFile(join(sessionDirectory, "scheme.pdf"), "s");

  const state = { entered: 0, entries: 0 };

  // An ASYNC call, so the event loop keeps running: the test can observe "entered" while the
  // page is genuinely mid-call. A synchronous busy-wait starves the loop and makes the
  // observation impossible, which is a property of the fixture, not of the product.
  const caller: PageModelCaller = {
    async call(_target, request) {
      state.entered += 1;
      if (options?.holdCall) await options.holdCall(request.slot, request.signal);
      else await new Promise((resolve) => setTimeout(resolve, 150));
      return {
        text: JSON.stringify({ pageKind: "cover_or_blank", openUnitAtPageEnd: null, sectionHeading: null, confidence: 0.9, units: [], figures: [] }),
        stopReason: "stop",
        errorMessage: null,
        usage: { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cost: null },
        latencyMs: 150,
        status: 200,
        retryAfterMs: null,
        timedOut: false,
      };
    },
  };

  const deps: PageTaskDeps = {
    config: {
      renderLongEdgePx: 1600,
      timeoutMs: 60_000,
      slowEndpointWarnMs: 40_000,
      retryCap: 0,
      backoffBaseMs: 1,
      backoffMaxMs: 1,
      lowConfidenceThreshold: 0.8,
    },
    loadPrompt: async () => ({ role: "vision", text: "x", promptHash: "e".repeat(64), source: "bundled", path: "/x" }),
    resolveTarget: async () => fakeVisionTarget(),
    caller,
    requestBitmap: async (request: Parameters<PageTaskDeps["requestBitmap"]>[0]) => {
      state.entries += 1;
      return {
        pageKey: request.pageKey,
        bytes: new Uint8Array([1]),
        mimeType: "image/png",
        pixelWidth: 1,
        pixelHeight: 1,
        longEdgePx: request.longEdgePx,
      };
    },
    logEvent: () => {},
    sleep: async () => {},
    now: () => 1_700_000_000_000,
  };

  const service = new SessionAnalysisService(paths);
  // For the blocking case the service must install its OWN broker, because the pending request it
  // holds is exactly what a close has to cancel. Overriding `requestBitmap` would bypass the very
  // path under test.
  const { requestBitmap: _omitForBlocking, ...depsWithoutRequestBitmap } = deps;
  void _omitForBlocking;
  // Supply the page image through the broker exactly as the renderer does: the service owns
  // `requestBitmap`, so a fixture that bypassed it would prove nothing about a live run.
  service.setPageRequester((request) => {
    state.entries += 1;
    // A blocking run never answers: the broker's pending request is what a close must cancel.
    if (options?.blockBitmap) return 1;
    const bytes = Buffer.alloc(33);
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes);
    bytes.writeUInt32BE(13, 8); bytes.write("IHDR", 12);
    bytes.writeUInt32BE(request.longEdgePx, 16); bytes.writeUInt32BE(request.longEdgePx, 20);
    void (async () => {
      // Let the broker register the request before answering it.
      await new Promise((resolve) => setTimeout(resolve, 0));
      const { createHash } = await import("node:crypto");
      await service.submitBitmap({
        senderId: 1,
        subjectId: SUBJECT,
        sessionId: SESSION,
        runId: request.runId,
        pageKey: request.pageKey,
        requestId: request.requestId,
        purpose: request.purpose,
        reason: request.reason,
        kind: "image", mimeType: "image/png", bytes,
        longEdgePx: request.longEdgePx,
        pixelWidth: request.longEdgePx,
        pixelHeight: request.longEdgePx,
        // The real digest: `submitBitmap` verifies it, so a fake would be refused.
        sha256: createHash("sha256").update(bytes).digest("hex"),
      }).catch(() => undefined);
    })();
    return 1;
  });

  await service.open({
    subjectId: SUBJECT,
    sessionId: SESSION,
    // The blocking case omits `requestBitmap`, so the service builds its own broker.
    deps: options?.blockBitmap
      ? { ...(depsWithoutRequestBitmap as PartialPageTaskDeps), caller }
      : { ...deps, caller },
    resolveTarget: deps.resolveTarget,
    resolveApiKey: async () => null,
  });

  // The runner needs the guard-held Harness the service already opened.
  const harness = await service.harnessForTest(SUBJECT, SESSION);
  const rootConversation = await harness.root(BACKGROUND_CONTEXT);

  return {
    root,
    sessionDirectory,
    service,
    conversationId: rootConversation.id,
    // NOTE: this is a SEPARATE runner from the service's. Tests that need the service's own
    // runner must use `serviceRunner()`, because `isRunning` on this copy is always false.
    runner: new AnalysisRunner({ harness }),
    serviceRunner: () => service.runnerForTest(SUBJECT, SESSION),
    deps,
    get entered() {
      return state.entered;
    },
    get entries() {
      return state.entries;
    },
  };
}
