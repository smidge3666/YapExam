import { visionPage, visionReply } from "../test-support/vision-page.js";

import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import {
  createRegistry,
  Harness,
  type Registry,
} from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { AnalysisManifestDoc, PageAnalysisDoc, PageAttemptDocFamily, RunStateDocToken } from "./analysis-docs.js";
import { attemptDocKey, pageDocKey, pageKeyFor } from "./run-manifest.js";
import { BitmapBroker, BitmapRejected, type BitmapRequest } from "./bitmap-broker.js";
import { AnalyzePageTask, initialPage, type PageTaskInput, type PageTaskDeps, type PageLogEvent } from "./page-task.js";
import { createFakeModelCaller, type PageCallInput, type PageCallResult } from "./page-model-caller.js";
import { __clearPageTaskDepsForTest, registerPageTaskDeps } from "./analysis-host.js";
import type { RolePrompt } from "./role-prompt.js";
import { parsePageRange } from "./page-range.js";
import { trackTempDir } from "../test-support/temp-dirs.js";
import type { PageObservation } from "@shared/analysis.js";

const ctx: Context = BACKGROUND_CONTEXT;

// --- fixtures ---------------------------------------------------------------

const PROMPT: RolePrompt = {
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

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]);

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
    resolveTarget: async () => { options?.beforeTarget?.(); return ({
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
    }); },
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

  const storage = await openNodeSqliteStorage(storagePath);
  const harness = await Harness.open(
    storage,
    {
      models: () => ({}) as never,
      registry,
      onReport: () => {},
    },
    ctx,
  );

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

describe("v4 physical extraction, durable evidence and historical compatibility", () => {
  const question: PageObservation = {
    version: 4, figures: [{id:"local",caption:null,box:[.15,.4,.3,.2]}],
    fragments: [
      {printedLabel:null,markdown:"Continuation of a printed paragraph.",kind:"text",box:[.1,.02,.8,.1],
        marks:null,requiresVisualGrading:false,figureRefs:[]},
      {printedLabel:"(ii)",markdown:'(ii) State the colour. <figure id="local"/>\n___\n[1]',
        kind:"text",box:[.1,.2,.8,.4],marks:{text:"[1]",amounts:[1]},requiresVisualGrading:true,figureRefs:["local"]},
      {printedLabel:"(ii)",markdown:"Nyatakan warna.",kind:"text",box:[.1,.65,.8,.1],
        marks:{text:"[1]",amounts:[1]},requiresVisualGrading:false,figureRefs:[]},
    ],
  };
  const scheme: PageObservation = {
    version: 4, figures: [{id:"local",caption:null,box:[.3,.5,.3,.2]}],
    fragments: [
      {printedLabel:"II",markdown:"P1: Blue [1]\nP2: Round [1]\nMax 2",
        kind:"table",box:[.1,.1,.8,.25],marks:{text:"[1] [1] Max 2",amounts:[1,1,2]},requiresVisualGrading:false,figureRefs:[]},
      {printedLabel:"II",markdown:'Biru / Bulat <figure id="local"/>',kind:"table",box:[.1,.45,.8,.3],
        marks:null,requiresVisualGrading:true,figureRefs:["local"]},
    ],
  };
  const runId = "physical-run";
  async function manifest(f: HarnessFixture, pageKeys: string[]) {
    const root = await f.harness.root(ctx);
    await root.commit(async tx => {
      const m = await tx.doc(AnalysisManifestDoc);
      m.runId = runId;
      m.extractionVersion = 4;
      m.pageKeys = pageKeys;
      m.schemaSnapshot = {schemaId:"legacy",digest:"digest",body:"Semantic rules excluded from v4",language:"en",source:"bundled"};
    },ctx);
  }
  it("persists both lanes and reopens the exact observations alongside an unchanged historical v3 page", async () => {
    const calls: PageCallInput[] = [];
    const f = await openFixture({replies:[questionReply(), JSON.stringify(question),JSON.stringify(scheme)],onCall:i=>calls.push(i)});
    let closed = false;
    try {
      await runPage(f,{runId:"old-run",pageKey:"q:01",slot:"question",pageNumber:1});
      const old = await f.harness.snapshot(PageAnalysisDoc,pageDocKey("old-run","q:01"),ctx);
      expect(old?.units).toHaveLength(1);
      expect(old).not.toHaveProperty("extractionVersion");
      await manifest(f,["q:02","s:02"]);
      await runPage(f,{runId,extractionVersion:4,pageKey:"q:02",slot:"question",pageNumber:2});
      await runPage(f,{runId,extractionVersion:4,pageKey:"s:02",slot:"scheme",pageNumber:2});
      const q = await f.harness.snapshot(PageAnalysisDoc,pageDocKey(runId,"q:02"),ctx);
      const s = await f.harness.snapshot(PageAnalysisDoc,pageDocKey(runId,"s:02"),ctx);
      for (const [record,source] of [[q,question],[s,scheme]] as const) {
        expect(record).toMatchObject({extractionVersion:4,status:"committed",units:[],figures:[],confidence:null});
        expect(record?.observation?.fragments.map(r=>r.box)).toEqual(source.fragments.map(r=>r.box));
        expect(record?.observation?.fragments.map(r=>r.marks)).toEqual(source.fragments.map(r=>r.marks));
        expect(record?.observation?.figures[0]?.localId).toBe("local");
        expect(record?.observation?.fragments.every(r=>r.fragmentId.startsWith(record.observation!.pageRecordId))).toBe(true);
      }
      expect(q?.observation?.figures[0]?.id).not.toBe(s?.observation?.figures[0]?.id);
      expect(calls).toHaveLength(3);
      for (const call of calls.slice(1)) {
        expect(call.extractionVersion).toBe(4);
        for (const name of ["schemaBody","previousOpenUnitId","previousClosedUnitId","previousSectionHeading","previousSectionInstruction","previousPageFailed","failedPageRepair"])
          expect(call).not.toHaveProperty(name);
      }
      expect(await f.harness.snapshot(PageAttemptDocFamily,attemptDocKey(pageDocKey(runId,"q:02"),1),ctx))
        .toMatchObject({extractionVersion:4,status:"committed",modelCalled:true});
      await f.close();
      closed = true;
      const reopened = await Harness.open(await openNodeSqliteStorage(f.storagePath),
        {models:()=>({}) as never,registry:f.registry,onReport:()=>{}},ctx);
      try {
        expect(await reopened.snapshot(PageAnalysisDoc,pageDocKey("old-run","q:01"),ctx)).toEqual(old);
        expect(await reopened.snapshot(PageAnalysisDoc,pageDocKey(runId,"q:02"),ctx)).toEqual(q);
        expect(await reopened.snapshot(PageAnalysisDoc,pageDocKey(runId,"s:02"),ctx)).toEqual(s);
        expect(await reopened.snapshot(AnalysisManifestDoc,ctx)).toMatchObject({extractionVersion:4,runId});
        expect(calls).toHaveLength(3);
      } finally { await reopened.close(ctx); }
    } finally { if (!closed) await f.close(); }
  });

  const webp = "image/webp";
  const png = "image/png";
  const retryBitmap = (request: BitmapRequest, initialPng = false) => {
    const usePng = initialPng || request.forcePng;
    return Promise.resolve({ pageKey: request.pageKey, bytes: usePng ? PNG : new Uint8Array(4),
      mimeType: usePng ? png : webp, pixelWidth: 1064, pixelHeight: 1600, longEdgePx: request.longEdgePx });
  };
  const rateLimit = { status: 429, retryAfterMs: 1234 };

  it.each([
    { failure: rateLimit, code: "rate_limited" },
    { failure: { status: 503 }, code: "server_error" },
    { failure: { timedOut: true }, code: "timeout" },
    { failure: { errorMessage: "socket hang up" }, code: "network" },
  ])("retains WebP after $code without changing attempts or backoff", async ({ failure, code }) => {
    const sent: PageCallInput["image"][] = [];
    const f = await openFixture({ replies: [JSON.stringify(question)], failures: [failure],
      onCall: call => sent.push(call.image), bitmapOverride: retryBitmap });
    try {
      await manifest(f, ["q:02"]);
      await runPage(f, { runId, extractionVersion: 4, pageKey: "q:02", slot: "question", pageNumber: 2 });
      expect(sent.map(({ mimeType, bytes }) => [mimeType, bytes.length])).toEqual([[webp, 4], [webp, 4]]);
      expect(f.logEvents.find(event => event.event === "analysis.task.retry")).toMatchObject({
        code, backoffMs: code === "rate_limited" ? 1234 : ANALYSIS_CONFIG.backoffBaseMs,
      });
      expect(await f.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, "q:02"), ctx))
        .toMatchObject({ status: "committed", attempts: 2, modelCalls: 2 });
    } finally { await f.close(); }
  });

  it.each([400, 422])("keeps compatibility PNG after %s and a subsequent rate limit", async status => {
    const sent: string[] = [];
    const f = await openFixture({ replies: [JSON.stringify(question)], failures: [{ status }, rateLimit],
      onCall: call => sent.push(call.image.mimeType), bitmapOverride: retryBitmap });
    try {
      await manifest(f, ["q:02"]);
      await runPage(f, { runId, extractionVersion: 4, pageKey: "q:02", slot: "question", pageNumber: 2 });
      expect(sent).toEqual([webp, png, png]);
    } finally { await f.close(); }
  });

  it.each([400,422])("keeps WebP for a rate limit, then switches to PNG after %s", async status => {
    const sent: string[] = [];
    const f = await openFixture({ replies:[JSON.stringify(question)], failures:[rateLimit,{status}],
      onCall: call => sent.push(call.image.mimeType), bitmapOverride:retryBitmap, configOverrides:{retryCap:2} });
    try {
      await manifest(f,["q:02"]);
      await runPage(f,{ runId,extractionVersion:4,pageKey:"q:02",slot:"question",pageNumber:2 });
      expect(sent).toEqual([webp,webp,png]);
      expect(await f.harness.snapshot(PageAnalysisDoc,pageDocKey(runId,"q:02"),ctx))
        .toMatchObject({status:"committed",attempts:3,modelCalls:3});
    } finally { await f.close(); }
  });

  it.each([false,true])("keeps PNG after a rate limit on a legacy retry or an explicit manual repair (%s)", async failedPageRepair => {
    const sent: string[] = [];
    const f = await openFixture({ replies:[JSON.stringify(question)], failures:[rateLimit],
      onCall: call => sent.push(call.image.mimeType), bitmapOverride:retryBitmap, configOverrides:{retryCap:2} });
    try {
      await manifest(f,["q:02"]);
      // priorAttempts=1 starts the real task with the old checkpoint shape:
      // { phase:"call", attempt:2 } and no encoding flag.
      await runPage(f,{ runId,extractionVersion:4,pageKey:"q:02",slot:"question",pageNumber:2,
        priorAttempts:failedPageRepair ? 0 : 1, failedPageRepair });
      expect(sent).toEqual([png,png]);
      expect(f.bitmapRequests.map(request => request.forcePng)).toEqual([true,true]);
      expect(await f.harness.snapshot(PageAnalysisDoc,pageDocKey(runId,"q:02"),ctx))
        .toMatchObject({status:"committed"});
    } finally { await f.close(); }
  });

  it("can switch a transient WebP retry to PNG when WebP encoding then fails", async () => {
    const sent: string[] = [];
    let requested = 0;
    const f = await openFixture({ replies: [JSON.stringify(question)], failures: [rateLimit],
      onCall: call => sent.push(call.image.mimeType), bitmapOverride: request => ++requested === 2
        ? Promise.reject(new BitmapRejected("encode_format", "Cannot encode synthetic image.", webp)) : retryBitmap(request) });
    try {
      await manifest(f, ["q:02"]);
      await runPage(f, { runId, extractionVersion: 4, pageKey: "q:02", slot: "question", pageNumber: 2 });
      expect(sent).toEqual([webp, png]);
      expect(requested).toBe(3);
    } finally { await f.close(); }
  });

  it.each(["malformed JSON", ""])("switches to PNG after unusable evidence (%j)", async text => {
    const sent: string[] = [];
    const f = await openFixture({ replies: [text, JSON.stringify(question)], bitmapOverride: retryBitmap,
      onCall: call => sent.push(call.image.mimeType) });
    try {
      await manifest(f, ["q:02"]);
      await runPage(f, { runId, extractionVersion: 4, pageKey: "q:02", slot: "question", pageNumber: 2 });
      expect(sent).toEqual([webp, png]);
    } finally { await f.close(); }
  });

  it("keeps the configured PNG after a later transient failure", async () => {
    const sent: string[] = [];
    let requested = 0;
    const f = await openFixture({ replies: [JSON.stringify(question)], failures: [rateLimit],
      bitmapOverride: request => retryBitmap(request, ++requested === 1),
      onCall: call => sent.push(call.image.mimeType) });
    try {
      await manifest(f, ["q:02"]);
      await runPage(f, { runId, extractionVersion: 4, pageKey: "q:02", slot: "question", pageNumber: 2 });
      expect(sent).toEqual([png, png]);
      expect(f.bitmapRequests[1]?.forcePng).toBe(true);
    } finally { await f.close(); }
  });

  it("retries only the failed target, keeping v4 validation feedback and original attempt evidence", async () => {
    const calls: PageCallInput[] = [];
    const f = await openFixture({replies:[JSON.stringify({...question,fragments:[]}), JSON.stringify(question)],
      onCall:i=>calls.push(i), bitmapOverride: retryBitmap, configOverrides:{retryCap:0}});
    try {
      await manifest(f,["q:01","q:02","q:03"]);
      await runPage(f,{runId,extractionVersion:4,pageKey:"q:02",slot:"question",pageNumber:2});
      const failed = await f.harness.snapshot(PageAnalysisDoc,pageDocKey(runId,"q:02"),ctx);
      expect(failed).toMatchObject({extractionVersion:4,status:"failed",observation:null,error:{code:"malformed_output"}});
      await runPage(f,{runId,extractionVersion:4,pageKey:"q:02",slot:"question",pageNumber:2,priorAttempts:1,failedPageRepair:true});
      expect(f.bitmapRequests.map(r=>r.pageNumber)).toEqual([2,2]);
      expect(calls.map(call => call.image.mimeType)).toEqual([webp, png]);
      expect(calls[1]).not.toHaveProperty("failedPageRepair");
      expect(calls[1]?.validationFeedback).toEqual({checkName:"observation empty nonblank",fieldPath:"$"});
      expect(await f.harness.snapshot(PageAnalysisDoc,pageDocKey(runId,"q:02"),ctx)).toMatchObject({status:"committed",attempts:2,extractionVersion:4});
      expect(await f.harness.snapshot(PageAttemptDocFamily,attemptDocKey(pageDocKey(runId,"q:02"),1),ctx)).toMatchObject({status:"failed",extractionVersion:4});
      expect(await f.harness.snapshot(PageAttemptDocFamily,attemptDocKey(pageDocKey(runId,"q:02"),2),ctx)).toMatchObject({status:"committed",extractionVersion:4});
    } finally { await f.close(); }
  });

  it("commits only locally proven blank pages with empty v4 evidence and zero model calls", async () => {
    const calls: PageCallInput[] = [];
    const f = await openFixture({onCall:i=>calls.push(i),bitmapOverride:request=>blankBitmap(request)});
    try {
      await manifest(f,["s:01"]);
      await runPage(f,{runId,extractionVersion:4,pageKey:"s:01",slot:"scheme",pageNumber:1});
      expect(await f.harness.snapshot(PageAnalysisDoc,pageDocKey(runId,"s:01"),ctx)).toMatchObject({
        extractionVersion:4,status:"committed",producer:"local_blank",modelCalls:0,observation:{version:4,fragments:[],figures:[]},
      });
      expect(calls).toHaveLength(0);
    } finally { await f.close(); }
  });
});

// --- tests ------------------------------------------------------------------

describe("one Durable Task per page commits an immutable PageAnalysis", () => {
  it("commits a vision page with transcript, blocks, marks and provenance", async () => {
    const fixture = await openFixture();
    try {
      await runPage(fixture, { runId: "run-1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });

      const page = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey("run-1", "s:01"), ctx);
      expect(page).toBeDefined();
      expect(page!.status).toBe("committed");
      expect(page!.pageKey).toBe("s:01");
      expect(page!.runId).toBe("run-1");
      expect(page!.producer).toBe("vision");
      expect(page!.sectionHeading).toBe("BAHAGIAN A");
      expect(page!.sectionTag).toBe("bahagian a");
      expect(page!.transcript).toContain("**dua**");
      expect(page!.units).toHaveLength(1);
      expect(page!.units[0]!.schemeMaxMarks).toBe(2);
      expect(page!.prompt?.promptHash).toBe(PROMPT.promptHash);
      expect(page!.prompt?.promptSource).toBe("bundled");
      expect(page!.modelId).toBe("fake-vision");
      expect(page!.providerId).toBe("fake-provider");
      expect(page!.requestSettings?.thinking).toBe("medium");
      expect(page!.renderSettings?.pixelWidth).toBe(1064);
      expect(page!.attempts).toBe(1);
      expect(page!.error).toBeNull();
    } finally {
      await fixture.close();
    }
  });

  it("the page and its attempt record are written in one commit; counters are the runner's job", async () => {
    // Changed in the correction round (review round 2, finding 1). The Task used to increment
    // the run's counters, which double-counted a repaired page. Counters are now DERIVED by the
    // runner from committed pages, so what this test proves is the Task's own contract: one
    // commit writes the page and its attempt evidence, and it does not touch the projection.
    const fixture = await openFixture();
    try {
      const root = await fixture.harness.root(ctx);
      await root.commit(async (tx) => {
        const run = await tx.doc(RunStateDocToken, root.id);
        run.runId = "run-1";
        run.pageKeys = ["q:01", "q:02"];
        run.pagesTotal = 2;
        run.status = "running";
        run.startedAt = 1;
      }, ctx);

      await runPage(fixture, { runId: "run-1", pageKey: "q:01", slot: "question", pageNumber: 1 });

      // The page exists…
      const page = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey("run-1", "q:01"), ctx);
      expect(page?.status).toBe("committed");
      expect(page?.attempts).toBe(1);

      // …and so does its attempt evidence at its own immutable address.
      const { PageAttemptDocFamily } = await import("./analysis-docs.js");
      const { attemptDocKey } = await import("./run-manifest.js");
      const attempt = await fixture.harness.snapshot(
        PageAttemptDocFamily,
        attemptDocKey(pageDocKey("run-1", "q:01"), 1),
        ctx,
      );
      expect(attempt?.status).toBe("committed");
      expect(attempt?.attempt).toBe(1);

      // The Task leaves the projection alone; only the runner recomputes it.
      const run = await fixture.harness.snapshot(RunStateDocToken, root.id, ctx);
      expect(run?.pagesDone).toBe(0);
    } finally {
      await fixture.close();
    }
  });

  it("a second run writes its own address and cannot erase the first run's page", async () => {
    const fixture = await openFixture({ replies: [schemeReply(), questionReply()] });
    try {
      await runPage(fixture, { runId: "run-1", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const first = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey("run-1", "s:01"), ctx);

      await runPage(fixture, { runId: "run-2", pageKey: "s:01", slot: "scheme", pageNumber: 1 });
      const second = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey("run-2", "s:01"), ctx);

      expect(first!.runId).toBe("run-1");
      expect(second!.runId).toBe("run-2");

      // The addresses differ, so run 2 cannot erase run 1's evidence (review finding 3).
      // Both records exist and keep their own transcript.
      expect(second!.transcript).not.toBe(first!.transcript);

      // Re-reading run 1 after run 2 committed still returns run 1's page, unchanged.
      const firstAgain = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey("run-1", "s:01"), ctx);
      expect(firstAgain!.runId).toBe("run-1");
      expect(firstAgain!.transcript).toBe(first!.transcript);
    } finally {
      await fixture.close();
    }
  });

  it("the manifest document exists with the contract §2.3 initial shape", async () => {
    const fixture = await openFixture();
    try {
      // A session singleton is created on first read.
      const root = await fixture.harness.root(ctx);
      await root.commit(async (tx) => {
        await tx.doc(AnalysisManifestDoc);
      }, ctx);
      const manifest = await fixture.harness.snapshot(AnalysisManifestDoc, ctx);
      expect(manifest).toMatchObject({
        runId: null,
        status: "not_started",
        questionSha256: null,
        schemeSha256: null,
        pageRanges: { question: null, scheme: null },
        previous: [],
      });
    } finally {
      await fixture.close();
    }
  });
});

describe("page ranges: pages outside the selection are never requested", () => {
  it("parses and validates a range spec", () => {
    expect(parsePageRange(null, 3)).toEqual({ ok: true, pages: [1, 2, 3] });
    expect(parsePageRange("2-3", 3)).toEqual({ ok: true, pages: [2, 3] });
    expect(parsePageRange(" 3 , 1-2 ", 3)).toEqual({ ok: true, pages: [1, 2, 3] });
    expect(parsePageRange("", 3)).toMatchObject({ ok: false, code: "empty" });
    expect(parsePageRange("4", 3)).toMatchObject({ ok: false, code: "out_of_range" });
    expect(parsePageRange("3-1", 3)).toMatchObject({ ok: false, code: "malformed" });
    expect(parsePageRange("1,,2", 3)).toMatchObject({ ok: false, code: "malformed" });
  });
});

const blankBitmap = (request: BitmapRequest) => Promise.resolve({
  kind: "blank" as const, pageKey: request.pageKey, longEdgePx: request.longEdgePx,
  pixelWidth: 1064, pixelHeight: 1600,
});

async function selectPages(fixture: HarnessFixture, runId: string, pageKeys: string[]) {
  const root = await fixture.harness.root(ctx);
  await root.commit(async tx => {
    const manifest = await tx.doc(AnalysisManifestDoc);
    manifest.runId = runId;
    manifest.pageKeys = pageKeys;
  }, ctx);
}

describe("benchmark P0 durable evidence", () => {
  it("supplies closed Q9(c) context while retrying an incorrectly inherited sibling on Q10's first page", async () => {
    const closed = { ...visionPage("question", { unitId: "9(c)", questionText: "9 (c) Explain the result." }), openUnitAtPageEnd: null };
    const wrong = visionPage("question", { unitId: "(a)", questionText: "(a) (i) State the observation." });
    const next = visionPage("question", { unitId: "10(a)", questionText: "10 (a) (i) State the observation." });
    const calls: PageCallInput[] = [];
    const f = await openFixture({ replies: [closed, wrong, next].map(p => visionReply(p)),
      configOverrides: { retryCap: 1 }, onCall: i => calls.push(i) });
    const runId = "closed-q9";
    try {
      await selectPages(f, runId, ["q:20", "q:21"]);
      await runPage(f, { runId, slot: "question", pageKey: "q:20", pageNumber: 20 });
      await runPage(f, { runId, slot: "question", pageKey: "q:21", pageNumber: 21 });
      expect(calls).toHaveLength(3);
      expect(calls[0]?.previousClosedUnitId).toBeUndefined();
      for (const call of calls.slice(1)) {
        expect(call).toMatchObject({ previousOpenUnitId: null, previousClosedUnitId: "9(c)" });
        expect(JSON.stringify(call)).not.toContain("Explain the result.");
      }
      expect(calls[2]?.validationFeedback).toEqual({ checkName: "repeated or reversed question unit", fieldPath: "units[0].unitId" });
      expect(await f.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, "q:21"), ctx))
        .toMatchObject({ status: "committed", attempts: 2, units: [{ unitId: "10(a)", questionText: "10 (a) (i) State the observation." }] });
    } finally { await f.close(); }
  });

  it("passes only the immediately preceding same-page validation check and path to an automatic retry", async () => {
    const bad = visionPage("scheme");
    Object.assign(bad.units[0]!, { schemeMaxMarks: "PRIVATE_REPLY", schemeText: "PRIVATE_SPAN" });
    const calls: PageCallInput[] = [];
    const f = await openFixture({ replies: [visionReply(bad), "", schemeReply(), schemeReply()],
      configOverrides: { retryCap: 2 }, onCall: i => calls.push(i) });
    try {
      await runPage(f, { runId: "feedback", slot: "scheme", pageKey: "s:04", pageNumber: 4 });
      await runPage(f, { runId: "feedback", slot: "scheme", pageKey: "s:05", pageNumber: 5 });
      expect(calls.map(c => c.validationFeedback)).toEqual([
        undefined, { checkName: "unit.schemeMaxMarks", fieldPath: "units[0].schemeMaxMarks" },
        { checkName: "empty reply", fieldPath: "$" }, undefined,
      ]);
      expect(JSON.stringify(calls)).not.toContain("PRIVATE_");
      expect(await f.harness.snapshot(PageAnalysisDoc, pageDocKey("feedback", "s:04"), ctx))
        .toMatchObject({ status: "committed", attempts: 3, modelCalls: 3 });
    } finally { await f.close(); }
  });

  it("uses the immediately preceding terminal validation failure in explicit failed-page repair", async () => {
    const calls: PageCallInput[] = [];
    const f = await openFixture({ replies: ["invalid PRIVATE_REPLY", schemeReply()],
      configOverrides: { retryCap: 0 }, onCall: i => calls.push(i) });
    try {
      await runPage(f, { runId: "manual-feedback", slot: "scheme", pageKey: "s:04", pageNumber: 4 });
      await runPage(f, { runId: "manual-feedback", slot: "scheme", pageKey: "s:04", pageNumber: 4, priorAttempts: 1, failedPageRepair: true });
      expect(calls.map(c => c.validationFeedback)).toEqual([undefined, { checkName: "JSON syntax", fieldPath: "$" }]);
      expect(calls[1]?.failedPageRepair).toEqual({ neighbors: [] });
    } finally { await f.close(); }
  });

  it("does not send older validation feedback past an interrupted attempt", async () => {
    const calls: PageCallInput[] = [];
    const f = await openFixture({ replies: ["null", schemeReply()],
      configOverrides: { retryCap: 0 }, onCall: i => calls.push(i) });
    const runId = "interrupted-feedback", pageKey = "s:04";
    try {
      await runPage(f, { runId, slot: "scheme", pageKey, pageNumber: 4 });
      const root = await f.harness.root(ctx);
      await root.commit(async tx => {
        const record = await tx.doc(PageAttemptDocFamily, attemptDocKey(pageDocKey(runId, pageKey), 2), pageKey);
        Object.assign(record, { runId, pageKey, slot: "scheme", pageNumber: 4, attempt: 2,
          status: "interrupted", modelCalled: true, errorCode: "empty_model_result",
          validation: { checkName: "empty reply", fieldPath: "$", summary: "null" } });
      }, ctx);
      await runPage(f, { runId, slot: "scheme", pageKey, pageNumber: 4, priorAttempts: 2, failedPageRepair: true });
      expect(calls.map(c => c.validationFeedback)).toEqual([undefined, undefined]);
    } finally { await f.close(); }
  });

  it("recovers N9 q:17 as provisional after q:16 duplicate, without passing stale context", async () => {
    const first = visionPage("question", { unitId: "7(b)" });
    const typo = visionPage("question", { unitId: "7(b)", isContinuation: true });
    typo.units.push(...visionPage("question", { unitId: "(b)" }).units);
    const next = visionPage("question", { unitId: "(d)", questionText: "(d) Refer to Diagram 7.2." });
    const calls: PageCallInput[] = [];
    const f = await openFixture({ replies: [first, typo, next].map(p => visionReply(p)),
      configOverrides: { retryCap: 0 }, onCall: i => calls.push(i) });
    const runId = "n9";
    try {
      await selectPages(f, runId, ["q:15", "q:16", "q:17"]);
      for (const n of [15,16,17]) await runPage(f, { runId, slot: "question", pageNumber: n, pageKey: "q:" + n });
      expect(calls[2]).toMatchObject({ previousPageFailed: true, previousOpenUnitId: null, previousSectionHeading: null });
      expect(await f.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, "q:16"), ctx)).toMatchObject({
        status: "failed", error: { validation: { checkName: "duplicate unit ID" } } });
      expect(await f.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, "q:17"), ctx)).toMatchObject({
        status: "committed", units: [{ unitId: "7(d)", provisionalFamily: true, questionMarks: 2 }] });
    } finally { await f.close(); }
  });

  it("stores fixed field path and safe summary in the attempt, not the event stream", async () => {
    const bad = visionPage("scheme");
    Object.assign(bad.units[0]!, { schemeMaxMarks: "PRIVATE_REPLY", schemeText: "PRIVATE_SPAN" });
    const f = await openFixture({ replies: [visionReply(bad)], configOverrides: { retryCap: 0 } });
    try {
      await runPage(f, { runId: "d", slot: "scheme", pageKey: "s:04", pageNumber: 4 });
      const record = await f.harness.snapshot(PageAttemptDocFamily, attemptDocKey(pageDocKey("d", "s:04"), 1), ctx);
      expect(record?.validation).toEqual({ checkName: "unit.schemeMaxMarks", fieldPath: "units[0].schemeMaxMarks", summary: "string" });
      expect(JSON.stringify([record, f.logEvents])).not.toContain("PRIVATE_");
      expect(JSON.stringify(f.logEvents)).not.toContain("fieldPath");
    } finally { await f.close(); }
  });
});

describe("durable exact-white blank results", () => {
  for (const slot of ["question", "scheme"] as const) {
    it(`carries context and continuation through two local blanks in ${slot}`, async () => {
      const calls: PageCallInput[] = [];
      const first = { ...visionPage(slot), ...(slot === "question" ? { sectionInstruction: "Answer all." } : {}) };
      const continuation = { ...visionPage(slot, { isContinuation: true,
        ...(slot === "question" ? { questionText: "(ii) State a reason." } : {
          schemeText: "is <u>stronger</u>.", schemeMaxMarks: null,
        }) }), openUnitAtPageEnd: null, ...(slot === "scheme" ? {parentTotals: [{unitId:"1",marks:9}]} : {}) };
      const fixture = await openFixture({
        replies: [visionReply(first), visionReply(continuation)],
        onCall: input => calls.push(input),
        bitmapOverride: request => [2, 3].includes(request.pageNumber) ? blankBitmap(request) : null,
      });
      const runId = "blank-chain";
      const keys = [1, 2, 3, 4].map(n => pageKeyFor(slot, n));
      try {
        await selectPages(fixture, runId, keys);
        for (let n = 1; n <= 4; n++) await runPage(fixture, { runId, slot, pageNumber: n, pageKey: keys[n-1]! });
        expect(calls).toHaveLength(2);
        expect(calls[1]).toMatchObject({ previousOpenUnitId: "1(a)", previousSectionHeading: "BAHAGIAN A",
          ...(slot === "question" ? { previousSectionInstruction: "Answer all." } : {}) });
        expect(calls[1]?.previousClosedUnitId).toBeUndefined();
        for (const pageKey of keys.slice(1, 3)) {
          const page = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, pageKey), ctx);
          expect(page).toMatchObject({
            producer: "local_blank", status: "committed", pageKind: "cover_or_blank",
            sectionHeading: "BAHAGIAN A", sectionTag: "bahagian a", openUnitAtPageEnd: "1(a)",
            ...(slot === "question" ? { sectionInstruction: "Answer all." } : {}),
            transcript: "", units: [], figures: [], confidence: null, flags: [], attempts: 1, modelCalls: 0,
            prompt: null, modelId: null, providerId: null, renderSettings: null, requestSettings: null, usage: null, latencyMs: null,
          });
          const attempt = await fixture.harness.snapshot(PageAttemptDocFamily, attemptDocKey(pageDocKey(runId, pageKey), 1), ctx);
          expect(attempt).toMatchObject({ producer: "local_blank", modelCalled: false, inputTokens: null, outputTokens: null, modelId: null, latencyMs: null });
          expect(fixture.logEvents.filter(e => e.pageKey === pageKey)).toEqual([
            { event: "analysis.task.commit", pageKey, runId, attempt: 1, status: "committed", imageCount: 0, rasterMs: expect.any(Number) },
          ]);
        }
        const last = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, keys[3]!), ctx);
        expect(last).toMatchObject({ producer: "vision", status: "committed", modelCalls: 1 });
        if (slot === "scheme") expect(last).toMatchObject({ transcript: "is <u>stronger</u>.", flags: [],
          units: [{ schemeText: "is <u>stronger</u>.", schemeMaxMarks: null }], parentTotals: [{unitId:"1",marks:9}] });
      } finally { await fixture.close(); }
    });
  }

  it.each(["unselected", "failed", "foreign", "ordinary-empty"] as const)("does not inherit adjacent unit evidence across a %s page", async boundary => {
    const calls: PageCallInput[] = [];
    const fixture = await openFixture({ onCall: i => calls.push(i), configOverrides: { retryCap: 0 },
      replies: [questionReply(), visionReply(visionPage("question", { isContinuation: true }))],
      bitmapOverride: request => request.pageNumber === 3 ? blankBitmap(request) : null });
    const runId = "boundary";
    try {
      await selectPages(fixture, runId, boundary === "unselected" ? ["q:01", "q:03", "q:04"] : ["q:01", "q:02", "q:03", "q:04"]);
      await runPage(fixture, { runId, slot: "question", pageKey: "q:01", pageNumber: 1 });
      if (boundary !== "unselected") {
        const root = await fixture.harness.root(ctx);
        await root.commit(async tx => {
          const page = await tx.doc(PageAnalysisDoc, pageDocKey(runId, "q:02"), "q:02");
          Object.assign(page, initialPage({ runId, pageKey: "q:02", slot: "question", pageNumber: 2 }, 1),
            boundary === "ordinary-empty" ? { status: "committed" } :
            boundary === "foreign" ? { status: "committed", producer: "local_blank", runId: "another-run" } : {});
        }, ctx);
      }
      await runPage(fixture, { runId, slot: "question", pageKey: "q:03", pageNumber: 3 });
      await runPage(fixture, { runId, slot: "question", pageKey: "q:04", pageNumber: 4 });
      expect(calls[1]).toMatchObject({ previousOpenUnitId: null, previousSectionHeading: null });
      expect(calls[1]?.previousClosedUnitId).toBeUndefined();
      const last = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, "q:04"), ctx);
      expect(last?.status).toBe("failed");
    } finally { await fixture.close(); }
  });

  it("settles a blank without loading a prompt or model and counts no preflight calls", async () => {
    let local = false;
    const fixture = await openFixture({
      beforePrompt: () => { throw new Error("missing prompt"); },
      beforeTarget: () => { throw new Error("model must not be resolved"); },
      bitmapOverride: request => local ? blankBitmap(request) : null,
      onCall: () => { throw new Error("must not call model"); },
    });
    const runId = "retry-local-no-call";
    try {
      await selectPages(fixture, runId, ["q:01"]);
      await runPage(fixture, { runId, slot: "question", pageKey: "q:01", pageNumber: 1 });
      expect(await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, "q:01"), ctx)).toMatchObject({
        status: "failed", attempts: 1, modelCalls: 0, error: { code: "missing_role_prompt" },
      });
      local = true;
      await runPage(fixture, { runId, slot: "question", pageKey: "q:01", pageNumber: 1, priorAttempts: 1 });
      expect(await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, "q:01"), ctx)).toMatchObject({
        status: "committed", producer: "local_blank", attempts: 2, modelCalls: 0,
        prompt: null, requestSettings: null, error: null,
      });
    } finally { await fixture.close(); }
  });

  it.each([undefined, null] as const)("preserves sectionInstruction %s rather than inventing an instruction", async instruction => {
    const first = { ...visionPage("question"), ...(instruction === undefined ? {} : { sectionInstruction: instruction }) };
    const calls: PageCallInput[] = [];
    const fixture = await openFixture({
      replies: [visionReply(first), visionReply(visionPage("question", { isContinuation: true }))],
      bitmapOverride: request => request.pageNumber === 2 ? blankBitmap(request) : null,
      onCall: i => calls.push(i),
    });
    const runId = "instruction";
    try {
      await selectPages(fixture, runId, ["q:01", "q:02", "q:03"]);
      for (let n = 1; n <= 3; n++) await runPage(fixture, { runId, slot: "question", pageKey: pageKeyFor("question", n), pageNumber: n });
      const blank = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, "q:02"), ctx);
      expect(blank?.sectionInstruction).toBe(instruction);
      expect(Object.hasOwn(blank!, "sectionInstruction")).toBe(instruction !== undefined);
      expect(calls[1]?.previousSectionInstruction).toBe(instruction);
      expect(Object.hasOwn(calls[1]!, "previousSectionInstruction")).toBe(instruction !== undefined);
    } finally { await fixture.close(); }
  });

  it("uses both full-manifest bounds across local blanks when retrying a failed page", async () => {
    const replies = [
      visionReply(visionPage("question", { unitId: "1(a)" })),
      "malformed",
      visionReply(visionPage("question", { unitId: "3(a)" })),
      visionReply(visionPage("question", { unitId: "1(b)" })),
      visionReply(visionPage("question", { unitId: "2(a)" })),
    ];
    const fixture = await openFixture({ replies, configOverrides: { retryCap: 0 },
      bitmapOverride: request => [2, 4].includes(request.pageNumber) ? blankBitmap(request) : null });
    const runId = "retry-bounds";
    try {
      await selectPages(fixture, runId, [1, 2, 3, 4, 5].map(n => pageKeyFor("question", n)));
      for (let n = 1; n <= 5; n++) await runPage(fixture, { runId, slot: "question", pageKey: pageKeyFor("question", n), pageNumber: n });
      const failed = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, "q:03"), ctx);
      expect(failed).toMatchObject({ status: "failed", modelCalls: 1, attempts: 1 });
      await runPage(fixture, { runId, slot: "question", pageKey: "q:03", pageNumber: 3, priorAttempts: 1 });
      const invalid = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, "q:03"), ctx);
      expect(invalid).toMatchObject({ status: "failed", modelCalls: 2, attempts: 2 });
      await runPage(fixture, { runId, slot: "question", pageKey: "q:03", pageNumber: 3, priorAttempts: 2 });
      const repaired = await fixture.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, "q:03"), ctx);
      expect(repaired).toMatchObject({ status: "committed", modelCalls: 3, attempts: 3 });
      expect(fixture.bitmapRequests.map(r => r.pageKey)).toEqual(["q:01", "q:02", "q:03", "q:04", "q:05", "q:03", "q:03"]);
    } finally { await fixture.close(); }
  });
});
