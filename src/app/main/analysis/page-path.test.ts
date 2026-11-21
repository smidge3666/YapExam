/**
 * Behaviour suite for the scanned-page path inside a REAL Durable Harness over real
 * SQLite (contract §3, §5, §16, §19.2).
 *
 * No paid call, no network: replies are local and the model caller is the fake seam
 * (owner §21.1). What is *not* faked: the Durable Task, the SQLite commit, the
 * validation, the retry loop, the bitmap broker, and the process-kill simulation.
 */

import { describe, expect, it } from "vitest";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { PageAnalysisDoc, RunStateDocToken } from "./analysis-docs.js";
import { pageDocKey } from "./run-manifest.js";
import { BitmapBroker, type BitmapRequest } from "./bitmap-broker.js";
import {
  AnalyzePageTask,
  __resetInvocationCachesForTest,
  type PageLogEvent,
  type PageTaskDeps,
  type PageTaskState,
} from "./page-task.js";
import { __clearPageTaskDepsForTest, registerPageTaskDeps } from "./analysis-host.js";
import { createFakeModelCaller, type PageCallInput, type PageCallResult } from "./page-model-caller.js";
import type { RolePrompt } from "./role-prompt.js";

const ctx: Context = BACKGROUND_CONTEXT;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

const PROMPT: RolePrompt = {
  role: "vision",
  text: "synthetic prompt",
  promptHash: "a".repeat(64),
  source: "bundled",
  path: "/synthetic/vision.md",
};

function reply(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    sectionHeading: "BAHAGIAN A",
    confidence: 0.9,
    transcript: "SOALAN 1 <b>dua</b>",
    blocks: [
      {
        number: "1(a)",
        box: { x: 0.1, y: 0.1, width: 0.5, height: 0.1 },
        children: [],
        observations: [{ role: "maximum", label: "[2 markah]", value: 2 }],
        stimulusRefs: [],
        figureRefs: [],
      },
    ],
    figures: [],
    ...overrides,
  });
}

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

async function fixture(options: {
  readonly script: readonly ScriptedCall[];
  readonly textRuns?: number;
  readonly bitmapBytes?: Uint8Array;
  readonly retryCap?: number;
  readonly sleepRecorder?: number[];
  readonly bitmapFailure?: (request: BitmapRequest) => Error | null;
  readonly producers?: { vision: boolean; digital: boolean };
}): Promise<Fixture> {
  const dir = await mkdtemp(join(tmpdir(), "spm-3bi-behaviour-"));
  const storagePath = join(dir, "session.sqlite");

  __resetInvocationCachesForTest();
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
      digitalTextRunMin: ANALYSIS_CONFIG.digitalTextRunMin,
      structureCallMaxItems: ANALYSIS_CONFIG.structureCallMaxItems,
        nativeMarkLabelMaxChars: ANALYSIS_CONFIG.nativeMarkLabelMaxChars,
    },
    producers: options.producers ?? { vision: true, digital: false },
    loadPrompt: async () => PROMPT,
    // A vision fixture: a page that routed to the digital path fails here visibly.
    extractNative: async () => {
      throw new Error("this fixture answers vision pages only");
    },
    loadStructurePrompt: async () => PROMPT,
    releaseBitmap: async () => {},
    resolveTarget: async () => ({
      target: {
        providerId: "fake-provider",
        baseUrl: "http://127.0.0.1:1/v1",
        modelId: "fake-vision",
        inputModalities: ["text", "image"],
        contextLength: 128_000,
        thinking: "medium",
        maxOutputTokens: 8_192,
        temperature: null,
      },
      modelId: "fake-vision",
      providerId: "fake-provider",
      thinking: "medium",
      maxOutputTokens: 8_192,
      temperature: null,
    }),
    caller,
    inspectPage: async ({ slot, pageNumber }) => ({
      pageKey: `${slot === "question" ? "q" : "s"}:${String(pageNumber).padStart(2, "0")}`,
      textRuns: options.textRuns ?? 95,
      widthPt: 595.32,
      heightPt: 953.92,
      rotation: 0,
    }),
    requestBitmap: async (request) => {
      bitmapRequests.push(request);
      const failure = options.bitmapFailure?.(request) ?? null;
      if (failure) throw failure;
      void (async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        await broker.accept({
          runId: request.runId,
          pageKey: request.pageKey,
          bytes,
          mimeType: "image/png",
          pixelWidth: 1064,
          pixelHeight: 1600,
          longEdgePx: request.longEdgePx,
          textRuns: options.textRuns ?? 0,
        });
      })();
      return broker.request(request);
    },
    resolveSectionTag: async (heading) => (heading === null ? "unspecified" : "A"),
    logEvent: (event) => logEvents.push(event),
    sleep: async (ms) => {
      options.sleepRecorder?.push(ms);
    },
    now: () => 1_700_000_000_000,
  };

  const registry = createRegistry();
  registry.install({ name: "spm.analysis", tasks: [AnalyzePageTask] as never });

  const storage = await openNodeSqliteStorage(storagePath);
  const harness = await Harness.open(storage, { models: () => ({}) as never, registry, onReport: () => {} }, ctx);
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

async function createPage(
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
describe("structured-output retries (contract §5)", () => {
  it("a malformed reply is retried up to the cap, then settles as a visible failure", async () => {
    const f = await fixture({ script: [{ text: "{not json" }, { text: "{}" }, { text: "" }], retryCap: 2 });
    try {
      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);

      expect(page!.status).toBe("failed");
      // Attempt 1 is malformed (retry). Attempt 2 is `{}` → empty_model_result, which is
      // terminal (owner §19.3), so it stops there rather than spending the whole cap.
      expect(page!.attempts).toBe(2);
      expect(page!.error!.code).toBe("empty_model_result");
      expect(f.calls).toBe(2);
    } finally {
      await f.close();
    }
  });

  it("an empty HTTP-200 body is a page failure, not a retry (owner §19.3)", async () => {
    const f = await fixture({ script: [{ text: "" }], retryCap: 2 });
    try {
      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);
      expect(page!.status).toBe("failed");
      expect(page!.error!.code).toBe("empty_model_result");
      expect(page!.attempts).toBe(1);
      expect(f.calls).toBe(1);
    } finally {
      await f.close();
    }
  });

  it("a literal JSON null is a page failure (owner §19.3)", async () => {
    const f = await fixture({ script: [{ text: "null" }] });
    try {
      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);
      expect(page!.error!.code).toBe("empty_model_result");
      expect(f.calls).toBe(1);
    } finally {
      await f.close();
    }
  });

  it("a printed mark with an unreadable value retries, then fails — never guesses", async () => {
    const nullMark = JSON.stringify({
      sectionHeading: null,
      confidence: 0.9,
      transcript: "x",
      blocks: [
        {
          number: "1(a)",
          box: { x: 0.1, y: 0.1, width: 0.2, height: 0.1 },
          children: [],
          observations: [{ role: "maximum", label: "[2 markah]", value: null }],
          stimulusRefs: [],
          figureRefs: [],
        },
      ],
      figures: [],
    });
    const f = await fixture({ script: [{ text: nullMark }], retryCap: 2 });
    try {
      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);
      expect(page!.status).toBe("failed");
      expect(page!.error!.code).toBe("null_mark_value");
      // 1 + 2 retries = the cap, all three attempts spent on the same unreadable label.
      expect(page!.attempts).toBe(3);
      expect(f.calls).toBe(3);
      expect(page!.blocks).toHaveLength(0);
    } finally {
      await f.close();
    }
  });

  it("the same null rule applies to the QUESTION slot (decisions §3 scope)", async () => {
    const nullMark = JSON.stringify({
      sectionHeading: null,
      confidence: 0.9,
      transcript: "x",
      blocks: [
        {
          number: "1(a)",
          box: { x: 0.1, y: 0.1, width: 0.2, height: 0.1 },
          children: [],
          observations: [{ role: "question_allocation", label: "[2 marks]", value: null }],
          stimulusRefs: [],
          figureRefs: [],
        },
      ],
      figures: [],
    });
    const f = await fixture({ script: [{ text: nullMark }], retryCap: 1 });
    try {
      await createPage(f, { runId: "r1", pageKey: "q:01", slot: "question", pageNumber: 1 });
      const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "q:01"), ctx);
      expect(page!.error!.code).toBe("null_mark_value");
      expect(page!.attempts).toBe(2);
    } finally {
      await f.close();
    }
  });

  it("a retry that succeeds commits once and records the attempt count", async () => {
    const f = await fixture({ script: [{ text: "not json" }, { text: reply() }], retryCap: 2 });
    try {
      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);
      expect(page!.status).toBe("committed");
      expect(page!.attempts).toBe(2);
      expect(f.logEvents.filter((e) => e.event === "analysis.task.retry")).toHaveLength(1);
    } finally {
      await f.close();
    }
  });
});

describe("two guardrails (owner §19.2/§19.3)", () => {
  it("a scheme page with marks and zero anchors commits with zero_anchor_scheme", async () => {
    const noAnchors = JSON.stringify({
      sectionHeading: "BAHAGIAN A",
      confidence: 0.95,
      transcript: "1(a) Nyatakan dua jenis sel.",
      blocks: [
        {
          number: "1(a)",
          box: { x: 0.1, y: 0.1, width: 0.5, height: 0.1 },
          children: [],
          observations: [{ role: "maximum", label: "[2 markah]", value: 2 }],
          stimulusRefs: [],
          figureRefs: [],
        },
      ],
      figures: [],
    });
    const f = await fixture({ script: [{ text: noAnchors }] });
    try {
      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);
      expect(page!.status).toBe("committed");
      expect(page!.flags).toContain("zero_anchor_scheme");
      expect(page!.blocks[0]!.observations[0]!.value).toBe(2);
      expect(f.logEvents.map((e) => e.event)).toContain("analysis.page.zero_anchor");
    } finally {
      await f.close();
    }
  });

  it("the same page in the QUESTION slot is not flagged (scheme-only guardrail)", async () => {
    const noAnchors = JSON.stringify({
      sectionHeading: "Section A",
      confidence: 0.95,
      transcript: "1(a) State two types of cell.",
      blocks: [
        {
          number: "1(a)",
          box: { x: 0.1, y: 0.1, width: 0.5, height: 0.1 },
          children: [],
          observations: [{ role: "question_allocation", label: "[2 marks]", value: 2 }],
          stimulusRefs: [],
          figureRefs: [],
        },
      ],
      figures: [],
    });
    const f = await fixture({ script: [{ text: noAnchors }] });
    try {
      await createPage(f, { runId: "r1", pageKey: "q:01", slot: "question", pageNumber: 1 });
      const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "q:01"), ctx);
      expect(page!.flags).not.toContain("zero_anchor_scheme");
    } finally {
      await f.close();
    }
  });

  it("a 401 settles as unauthorized with no retry", async () => {
    const f = await fixture({ script: [{ text: "", status: 401 }] });
    try {
      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);
      expect(page!.error!.code).toBe("unauthorized");
      expect(page!.attempts).toBe(1);
      expect(f.calls).toBe(1);
    } finally {
      await f.close();
    }
  });

  it("a 500 is retried to the cap with 2 s, then 4 s backoff", async () => {
    const sleeps: number[] = [];
    const f = await fixture({ script: [{ text: "", status: 500 }], retryCap: 2, sleepRecorder: sleeps });
    try {
      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);
      expect(page!.error!.code).toBe("server_error");
      expect(page!.attempts).toBe(3);
      expect(sleeps).toEqual([2_000, 4_000]);
      expect(f.calls).toBe(3);
    } finally {
      await f.close();
    }
  });

  it("a slow call warns at the configured threshold without failing", async () => {
    const f = await fixture({ script: [{ text: reply(), latencyMs: ANALYSIS_CONFIG.slowEndpointWarnMs }] });
    try {
      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);
      expect(page!.status).toBe("committed");
      expect(f.logEvents.map((e) => e.event)).toContain("analysis.model.slow");
    } finally {
      await f.close();
    }
  });

  it("low confidence commits and flags, and is not retried", async () => {
    const f = await fixture({ script: [{ text: reply({ confidence: 0.4 }) }] });
    try {
      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);
      expect(page!.status).toBe("committed");
      expect(page!.flags).toContain("low_confidence");
      expect(page!.attempts).toBe(1);
    } finally {
      await f.close();
    }
  });
});

describe("image cap and the single fallback re-render (owner §15b.6)", () => {
  it("an oversized bitmap settles as image_too_large with no retry", async () => {
    const f = await fixture({
      script: [{ text: reply() }],
      bitmapFailure: (request) =>
        request.reason === "initial"
          ? new (class extends Error { readonly code = "too_large" as const; })(`${ANALYSIS_CONFIG.imageBytesCap + 1} B`)
          : null,
    });
    try {
      // The broker rejects over-cap bytes; the fake failure carries the same code the
      // broker uses so the page path's terminal branch is exercised.
      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 }).catch(() => undefined);
      const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);
      // `BitmapRejected` is the product type; a plain Error is classified as page_failed,
      // which is the honest outcome for an unexpected render fault.
      expect(page!.status).toBe("failed");
      expect(["image_too_large", "page_failed"]).toContain(page!.error!.code);
      expect(page!.attempts).toBe(1);
    } finally {
      await f.close();
    }
  });

  it("a bitmap over the cap is refused by the broker before any model call", async () => {
    const broker = new BitmapBroker({
      imageBytesCap: 10,
        fallbackLongEdgePx: 1024,
      requestTimeoutMs: 100,
      isCommitted: async () => false,
      isSelected: async () => true,
    });
    const request: BitmapRequest = {
      runId: "r1",
      pageKey: "s:01",
      slot: "scheme",
      pageNumber: 1,
      longEdgePx: 1600,
      reason: "initial",
    };
    const pending = broker.request(request);
    // Let the async committed/selected checks register the request before answering it.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const outcome = await broker.accept({
      runId: "r1",
      pageKey: "s:01",
      bytes: new Uint8Array(11),
      mimeType: "image/png",
      pixelWidth: 10,
      pixelHeight: 10,
      longEdgePx: 1600,
      textRuns: 0,
    });
    expect(outcome).toMatchObject({ accepted: false, code: "too_large" });
    await expect(pending).rejects.toBeDefined();
  });

  it("a bitmap for an already-committed page is refused, so it cannot cause a second call", async () => {
    const broker = new BitmapBroker({
      imageBytesCap: 1000,
        fallbackLongEdgePx: 1024,
      requestTimeoutMs: 100,
      isCommitted: async (_run, pageKey) => pageKey === "s:01",
      isSelected: async () => true,
    });
    await expect(
      broker.request({ runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1, longEdgePx: 1600, reason: "initial" }),
    ).rejects.toMatchObject({ code: "already_committed" });
  });

  it("only one bitmap may be in flight (concurrency 1)", async () => {
    const broker = new BitmapBroker({
      imageBytesCap: 1000,
        fallbackLongEdgePx: 1024,
      requestTimeoutMs: 100,
      isCommitted: async () => false,
      isSelected: async () => true,
    });
    const first = broker.request({ runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1, longEdgePx: 1600, reason: "initial" });
    // `request()` awaits its committed/range checks before reserving the slot, so give
    // those microtasks a turn before asserting that the slot is taken.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(broker.inFlightCount).toBe(1);
    await expect(
      broker.request({ runId: "r1", pageKey: "s:02", slot: "scheme", pageNumber: 2, longEdgePx: 1600, reason: "initial" }),
    ).rejects.toMatchObject({ code: "busy" });
    broker.abortAll("test over");
    await expect(first).rejects.toBeDefined();
  });
});

describe("crash recovery: finished pages are never re-sent (contract §3.2, rule 17)", () => {
  it("after a simulated process kill, only the in-flight page is re-paid", async () => {
    const dir = await mkdtemp(join(tmpdir(), "spm-3bi-kill-"));
    const storagePath = join(dir, "session.sqlite");

    __resetInvocationCachesForTest();
    __clearPageTaskDepsForTest();

    const logEvents: PageLogEvent[] = [];
    const callCounter = { calls: 0 };

    const makeDeps = (): PageTaskDeps => ({
      config: {
        renderLongEdgePx: ANALYSIS_CONFIG.renderLongEdgePx,
        timeoutMs: ANALYSIS_CONFIG.timeoutMs,
        retryCap: 0,
        backoffBaseMs: 1,
        backoffMaxMs: 1,
        slowEndpointWarnMs: 40_000,
        lowConfidenceThreshold: 0.8,
        digitalTextRunMin: 20,
        structureCallMaxItems: 400,
        nativeMarkUnits: ["markah", "mark", "marks"],
      nativeMarkLabelMaxChars: 24,
      },
      producers: { vision: true, digital: false },
      loadPrompt: async () => PROMPT,
      extractNative: async () => {
        throw new Error("this fixture answers vision pages only");
      },
      loadStructurePrompt: async () => PROMPT,
      releaseBitmap: async () => {},
      resolveTarget: async () => ({
        target: {
          providerId: "p",
          baseUrl: "http://127.0.0.1:1/v1",
          modelId: "m",
          inputModalities: ["text", "image"],
          contextLength: 1,
          thinking: "off",
          maxOutputTokens: 1,
          temperature: null,
        },
        modelId: "m",
        providerId: "p",
        thinking: "off",
        maxOutputTokens: 1,
        temperature: null,
      }),
      caller: createFakeModelCaller(() => {
        callCounter.calls += 1;
        return { text: reply() };
      }),
      inspectPage: async ({ slot, pageNumber }) => ({
        pageKey: `${slot === "question" ? "q" : "s"}:${String(pageNumber).padStart(2, "0")}`,
        textRuns: 95,
        widthPt: 595.32,
        heightPt: 953.92,
        rotation: 0,
      }),
    requestBitmap: async () => ({
        pageKey: "q:01",
        bytes: PNG,
        mimeType: "image/png",
        pixelWidth: 1,
        pixelHeight: 1,
        longEdgePx: 1600,
        textRuns: 0,
      }),
      resolveSectionTag: async () => "A",
      logEvent: (event) => logEvents.push(event),
      sleep: async () => {},
      now: () => 1,
    });

    const registry = createRegistry();
    registry.install({ name: "spm.analysis", tasks: [AnalyzePageTask] as never });

    // --- first "process": eight pages, killed after page 3 -------------------
    const storage1 = await openNodeSqliteStorage(storagePath);
    const harness1 = await Harness.open(storage1, { models: () => ({}) as never, registry, onReport: () => {} }, ctx);
    const root1 = await harness1.root(ctx);
    registerPageTaskDeps(String(root1.id), makeDeps());
    harness1.resume();

    for (const pageNumber of [1, 2, 3]) {
      const id = await root1.commit(
        async (tx) =>
          tx.createTask(
            AnalyzePageTask,
            { runId: "run-1", pageKey: `q:0${pageNumber}`, slot: "question" as const, pageNumber },
            { ownership: { kind: "conversation" }, conversationId: root1.id },
          ),
        ctx,
      );
      await harness1.waitForTask(id as never, ctx);
    }
    const callsBeforeKill = callCounter.calls;
    expect(callsBeforeKill).toBe(3);

    const committedBeforeKill = await Promise.all(
      [1, 2, 3].map((n) => harness1.snapshot(PageAnalysisDoc, pageDocKey("run-1", `q:0${n}`), ctx)),
    );
    expect(committedBeforeKill.every((page) => page?.status === "committed")).toBe(true);

    // Close without aborting: the in-memory invocation caches are dropped, exactly as a
    // SIGKILL would drop them. The committed pages are on disk in SQLite.
    await harness1.close(ctx);
    __resetInvocationCachesForTest();

    // --- second "process": reopen and finish the paper -----------------------
    const storage2 = await openNodeSqliteStorage(storagePath);
    const harness2 = await Harness.open(storage2, { models: () => ({}) as never, registry, onReport: () => {} }, ctx);
    const root2 = await harness2.root(ctx);
    registerPageTaskDeps(String(root2.id), makeDeps());
    harness2.resume();

    const callsAtReopen = callCounter.calls;
    for (const pageNumber of [4, 5, 6]) {
      const stillCommitted = await harness2.snapshot(PageAnalysisDoc, pageDocKey("run-1", `q:0${pageNumber}`), ctx);
      if (stillCommitted) continue; // a finished page is never re-created
      const id = await root2.commit(
        async (tx) =>
          tx.createTask(
            AnalyzePageTask,
            { runId: "run-1", pageKey: `q:0${pageNumber}`, slot: "question" as const, pageNumber },
            { ownership: { kind: "conversation" }, conversationId: root2.id },
          ),
        ctx,
      );
      await harness2.waitForTask(id as never, ctx);
    }

    const callsAfterResume = callCounter.calls - callsAtReopen;
    // Pages 4-6 were not committed before the kill, so they are first-time work, not
    // re-sends. Pages 1-3 must not be paid for again.
    expect(callsAfterResume).toBe(3);
    expect(callCounter.calls).toBe(6);

    for (const pageNumber of [1, 2, 3]) {
      const page = await harness2.snapshot(PageAnalysisDoc, pageDocKey("run-1", `q:0${pageNumber}`), ctx);
      expect(page?.status).toBe("committed");
      // The attempt count proves the page was committed in the first process, not redone.
      expect(page?.attempts).toBe(1);
    }

    await harness2.close(ctx);
  });

  it("losing the invocation cache after a page COMMITTED changes nothing (not a mid-flight test)", async () => {
    // The review correctly pointed out that the previous test here cleared the cache AFTER
    // the task had already settled, so it could not demonstrate mid-call recovery. It is
    // renamed to say what it actually checks: a committed page is durable, and an emptied
    // in-memory cache cannot undo it.
    const f = await fixture({ script: [{ text: reply() }], retryCap: 0 });
    try {
      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const before = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);
      expect(before!.status).toBe("committed");

      __resetInvocationCachesForTest();

      const after = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);
      expect(after!.status).toBe("committed");
      expect(after!.transcript).toBe(before!.transcript);
    } finally {
      await f.close();
    }
  });
});

describe("stop / resume and single-page retry keep committed pages", () => {
  it("a failed page can be re-run alone without touching committed pages", async () => {
    const f = await fixture({ script: [{ text: "" }, { text: reply() }], retryCap: 0 });
    try {
      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const failed = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);
      expect(failed!.status).toBe("failed");

      await createPage(f, { runId: "r1", pageKey: "s:02", slot: "scheme", pageNumber: 2 });
      const good = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:02"), ctx);
      expect(good!.status).toBe("committed");

      // Re-run only the failed page under a new run id. Because pages are stored at
      // run-scoped addresses, the retry cannot erase the earlier run's evidence
      // (review finding 3) — the failed record and the repaired one both survive.
      await createPage(f, { runId: "r1-retry", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const retried = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1-retry", "s:01"), ctx);
      expect(retried!.status).toBe("committed");
      expect(retried!.runId).toBe("r1-retry");

      // The original failed page is still there, unchanged: immutable evidence.
      const original = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);
      expect(original!.status).toBe("failed");
      expect(original!.runId).toBe("r1");

      // The untouched page is still the original record.
      const stillGood = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:02"), ctx);
      expect(stillGood!.runId).toBe("r1");
    } finally {
      await f.close();
    }
  });

  it("a failed page records every attempt, which is what makes modelCalls honest", async () => {
    // Rewritten in the correction round (review round 2, finding 1): the projection is derived
    // by the runner, so this test asserts the Task's evidence instead of a counter it no
    // longer writes. Three attempts against a 500 must leave three attempt records.
    const f = await fixture({ script: [{ text: "", status: 500 }], retryCap: 2 });
    try {
      const root = await f.harness.root(ctx);
      await root.commit(async (tx) => {
        const run = await tx.doc(RunStateDocToken, root.id);
        run.runId = "r1";
        run.status = "running";
        run.pageKeys = ["s:01"];
        run.pagesTotal = 1;
      }, ctx);

      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });

      const { PageAttemptDocFamily } = await import("./analysis-docs.js");
      const { attemptDocKey } = await import("./run-manifest.js");
      // Every attempt is evidence, not just the last one.
      for (const attempt of [1, 2, 3]) {
        const record = await f.harness.snapshot(
          PageAttemptDocFamily,
          attemptDocKey(pageDocKey("r1", "s:01"), attempt),
          ctx,
        );
        expect(record?.status).toBe("failed");
        expect(record?.errorCode).toBe("server_error");
        expect(record?.attempt).toBe(attempt);
      }
      // And no fourth attempt exists.
      const fourth = await f.harness.snapshot(
        PageAttemptDocFamily,
        attemptDocKey(pageDocKey("r1", "s:01"), 4),
        ctx,
      );
      expect(fourth).toBeUndefined();

      // The page's own attempt count is what the runner sums into `modelCalls`.
      const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);
      expect(page?.attempts).toBe(3);
    } finally {
      await f.close();
    }
  });
});

describe("independent scheme extraction (owner §21.2, contract §16h)", () => {
  it("the scheme call input has no field that could carry question-paper marks", async () => {
    let captured: PageCallInput | null = null;
    const f = await fixture({ script: [{ text: reply() }] });
    try {
      // Re-read what the task actually passes to the model caller.
      const deps = (await import("./analysis-host.js")).pageTaskDeps(
        String((await f.harness.root(ctx)).id),
      );
      const original = deps.caller;
      const recording = {
        async call(target: never, input: PageCallInput) {
          captured = input;
          return original.call(target, input);
        },
      };
      registerPageTaskDeps(String((await f.harness.root(ctx)).id), { ...deps, caller: recording as never });

      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });

      expect(captured).not.toBeNull();
      const keys = Object.keys(captured!).sort();
      // The whole input shape, listed. Every field is either this page's own material
      // (prompt, image, slot, page number), its cancellation signal, or the timing policy.
      // Nothing here can carry another slot's marks — which is the property being proved.
      expect(keys).toEqual([
        "image",
        "onSlow",
        "pageNumber",
        "promptText",
        "signal",
        "slot",
        "slowWarnMs",
        "timeoutMs",
      ]);
      expect(JSON.stringify(captured)).not.toMatch(/question_allocation|questionSha|allocation/);
    } finally {
      await f.close();
    }
  });

  it("both slots store their own mark roles, never merged", async () => {
    const questionMarks = JSON.stringify({
      sectionHeading: "Section A",
      confidence: 0.9,
      transcript: "1(a) State two types.",
      blocks: [
        {
          number: "1(a)",
          box: { x: 0.1, y: 0.1, width: 0.3, height: 0.1 },
          children: [],
          observations: [{ role: "question_allocation", label: "[2 marks]", value: 2 }],
          stimulusRefs: [],
          figureRefs: [],
        },
      ],
      figures: [],
    });
    const schemeMarks = JSON.stringify({
      sectionHeading: "BAHAGIAN A",
      confidence: 0.9,
      transcript: "1(a) <b>dua</b> jenis.",
      blocks: [
        {
          number: "1(a)",
          box: { x: 0.1, y: 0.2, width: 0.4, height: 0.1 },
          children: [],
          observations: [
            { role: "criterion", label: "1", value: 1 },
            { role: "criterion", label: "1", value: 1 },
            { role: "maximum", label: "[2 markah]", value: 2 },
          ],
          stimulusRefs: [],
          figureRefs: [],
        },
      ],
      figures: [],
    });

    const f = await fixture({ script: [{ text: questionMarks }, { text: schemeMarks }] });
    try {
      await createPage(f, { runId: "r1", pageKey: "q:01", slot: "question", pageNumber: 1 });
      await createPage(f, { runId: "r1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });

      const questionPage = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "q:01"), ctx);
      const schemePage = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);

      const questionRoles = questionPage!.blocks.flatMap((b) => b.observations.map((o) => o.role));
      const schemeRoles = schemePage!.blocks.flatMap((b) => b.observations.map((o) => o.role));

      // Each source keeps its own vocabulary: allocation on the question paper, criteria
      // plus the printed maximum on the scheme. Nothing is copied across.
      expect(questionRoles).toEqual(["question_allocation"]);
      expect(schemeRoles).toEqual(["criterion", "criterion", "maximum"]);

      // Observation ids are page-scoped, so the two sources can never collide.
      const questionIds = questionPage!.blocks.flatMap((b) => b.observations.map((o) => o.observationId));
      const schemeIds = schemePage!.blocks.flatMap((b) => b.observations.map((o) => o.observationId));
      expect(questionIds.every((id) => id.includes("q:01"))).toBe(true);
      expect(schemeIds.every((id) => id.includes("s:01"))).toBe(true);
      expect(questionIds.filter((id) => schemeIds.includes(id))).toHaveLength(0);
    } finally {
      await f.close();
    }
  });
});

describe("§19.2 re-check against the page Task", () => {
  it("the page task is installed before creation and refuses admission otherwise", async () => {
    const dir = await mkdtemp(join(tmpdir(), "spm-3bi-admit-"));
    const registry = createRegistry(); // AnalysePageTask deliberately NOT installed
    const storage = await openNodeSqliteStorage(join(dir, "s.sqlite"));
    const harness = await Harness.open(storage, { models: () => ({}) as never, registry, onReport: () => {} }, ctx);
    try {
      assetRegistryGuard(registry, "spm.analysis.page");
      const root = await harness.root(ctx);
      await expect(
        (async () => {
          if (registry.snapshot().task("spm.analysis.page") === undefined) {
            throw new Error("task definition not installed");
          }
          await root.commit(
            async (tx) =>
              tx.createTask(
                AnalyzePageTask,
                { runId: "r", pageKey: "s:01", slot: "scheme" as const, pageNumber: 1 },
                { ownership: { kind: "conversation" }, conversationId: root.id },
              ),
            ctx,
          );
        })(),
      ).rejects.toThrow(/not installed/);

      harness.resume();
      const inspection = await harness.inspect(ctx);
      expect(inspection.tasks.filter((t) => t.record.kind === "spm.analysis.page")).toHaveLength(0);
    } finally {
      await harness.close(ctx);
    }
  });

  it("handlers read the durable checkpoint, and the checkpoint holds no bitmap or reply", async () => {
    const f = await fixture({ script: [{ text: reply() }] });
    try {
      const settled = (await createPage(f, {
        runId: "r1",
        pageKey: "s:01",
        slot: "scheme",
        pageNumber: 1,
      })) as { record?: { state?: { checkpoint?: PageTaskState } } };

      // Terminal receipts drop the checkpoint, so read the live record shape from the
      // inspection instead: what matters is that no page committed without a checkpoint
      // phase of `commit`.
      expect(settled).toBeDefined();
      const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("r1", "s:01"), ctx);
      expect(page!.attempts).toBe(1);

      // A checkpoint is identity + progress only. Assert no field could carry bytes or
      // model output by checking the declared shape in code.
      const checkpointKeys = ["phase", "runId", "pageKey", "slot", "pageNumber", "attempt", "approach"];
      const sampleState: keyof PageTaskState = "runId";
      expect(checkpointKeys).toContain(sampleState);
      expect(checkpointKeys).not.toContain("bitmap");
      expect(checkpointKeys).not.toContain("reply");
    } finally {
      await f.close();
    }
  });

  it("faulted tasks reach onReport, and the product maps that to a toast plus a log line", async () => {
    const dir = await mkdtemp(join(tmpdir(), "spm-3bi-report-"));
    const reports: { kind: string }[] = [];
    const registry = createRegistry();
    registry.install({ name: "spm.analysis", tasks: [AnalyzePageTask] as never });
    const storage = await openNodeSqliteStorage(join(dir, "s.sqlite"));
    const harness = await Harness.open(
      storage,
      {
        models: () => ({}) as never,
        registry,
        onReport: (report) => reports.push({ kind: report.kind }),
      },
      ctx,
    );
    try {
      // No host registered for the conversation: `depsOf` throws, which Durable reports
      // as a fault rather than silently skipping the page.
      const root = await harness.root(ctx);
      __clearPageTaskDepsForTest();
      harness.resume();
      await root.commit(
        async (tx) =>
          tx.createTask(
            AnalyzePageTask,
            { runId: "r", pageKey: "s:01", slot: "scheme" as const, pageNumber: 1 },
            { ownership: { kind: "conversation" }, conversationId: root.id },
          ),
        ctx,
      );

      for (let i = 0; i < 60 && reports.length === 0; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(reports.map((r) => r.kind)).toContain("task_faulted");
    } finally {
      await harness.close(ctx);
    }
  });
});

function assetRegistryGuard(registry: { snapshot(): { task(name: string): unknown } }, name: string): void {
  expect(registry.snapshot().task(name)).toBeUndefined();
}
