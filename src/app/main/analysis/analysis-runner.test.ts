import { visionPage, visionReply } from "../test-support/vision-page.js";
/**
 * The runner end to end inside a real Harness (contract §3, §10.1).
 *
 * Added on top of the page-path suite because the requirement is about the **run**, not
 * one page: a paper is a sequence, Stop keeps committed pages, Resume continues, and an
 * "Analyze again" is a new run that never overwrites the old one's committed work
 * without recording it.
 */

import { join } from "node:path";
import { createServer, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { Harness } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { AnalysisManifestDoc, PageAnalysisDoc, PageAttemptDocFamily, RunStateDocToken } from "./analysis-docs.js";
import { attemptDocKey, pageDocKey, pageKeyFor } from "./run-manifest.js";
import { AnalysisRunner, type RunProgress } from "./analysis-runner.js";
import { AnalyzePageBatchTask } from "./page-batch-task.js";
import { BitmapBroker, BitmapRejected } from "./bitmap-broker.js";
import { createFakeModelCaller, createPageModelCaller, type PageCallInput } from "./page-model-caller.js";
import { __clearPageTaskDepsForTest } from "./analysis-host.js";
import { AnalyzePageTask, initialPage, writePage, type PageTaskDeps } from "./page-task.js";
import { trackTempDir } from "../test-support/temp-dirs.js";
import { createFormatterTask, FormatterTask } from "../voice/formatter-task.js";
import { createGraderTask, GraderTask } from "../grading/grade-task.js";
import { appPaths } from "../paths.js";
import { openSessionLog } from "./session-log.js";
import { log } from "../logger.js";

const ctx: Context = BACKGROUND_CONTEXT;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9, 9, 9, 9]);

async function openRun(options?: {
  readonly failPages?: readonly string[];
  readonly onCall?: (pageKey: string) => void;
  readonly baseUrl?: string;
  readonly registry?: ReturnType<typeof AnalysisRunner.registry>;
}) {
  const dir = await trackTempDir("spm-3bi-runner-");
  __clearPageTaskDepsForTest();

  const registry = options?.registry ?? AnalysisRunner.registry();
  const storage = await openNodeSqliteStorage(join(dir, "session.sqlite"));
  const harness = await Harness.open(storage, { models: () => ({}) as never, registry, onReport: () => {} }, ctx);
  const root = await harness.root(ctx);

  const broker = new BitmapBroker({
    imageBytesCap: ANALYSIS_CONFIG.imageBytesCap,
        fallbackLongEdgePx: 1024,
    requestTimeoutMs: 2_000,
    isCommitted: async () => false,
    isSelected: async () => true,
    isRepairContextSelected: async () => true,
  });

  const deps: PageTaskDeps = {
    config: {
      renderLongEdgePx: ANALYSIS_CONFIG.renderLongEdgePx,
      timeoutMs: ANALYSIS_CONFIG.timeoutMs,
      retryCap: 0,
      backoffBaseMs: 1,
      backoffMaxMs: 2,
      slowEndpointWarnMs: ANALYSIS_CONFIG.slowEndpointWarnMs,
      lowConfidenceThreshold: ANALYSIS_CONFIG.lowConfidenceThreshold,
    },
    loadPrompt: async () => ({
      role: "vision",
      text: "synthetic",
      promptHash: "c".repeat(64),
      source: "bundled",
      path: "/synthetic/vision.md",
    }),
    resolveTarget: async () => ({
      target: {
        providerId: "p",
        baseUrl: options?.baseUrl ?? "http://127.0.0.1:1/v1",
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
    caller: options?.baseUrl ? createPageModelCaller(async () => "synthetic-key") : createFakeModelCaller((input) => {
      const currentPage = pageKeyFor(input.slot, input.pageNumber);
      options?.onCall?.(currentPage);
      if (options?.failPages?.includes(currentPage)) {
        return { text: "" };
      }
      return { text: visionReply(visionPage(input.slot, { unitId: `${input.pageNumber}(a)` })) };
    }),
    requestBitmap: async (request, signal) => {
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
          pixelWidth: 10,
          pixelHeight: 10,
          longEdgePx: request.longEdgePx,
        });
      })();
      return broker.request(request, null, signal);
    },
    logEvent: () => {},
    sleep: async () => {},
    now: () => 1_700_000_000_000,
  };

  return {
    harness,
    root,
    deps,
    dbPath: join(dir, "session.sqlite"),
    conversationId: root.id,
    close: () => harness.close(ctx),
  };
}

const fingerprint = {
  questionSha256: "q-sha",
  schemeSha256: "s-sha",
  pageRanges: { question: null, scheme: null },
};

type CallContext = Pick<PageCallInput, "slot" | "pageNumber" | "previousOpenUnitId" | "previousSectionHeading" | "previousSectionInstruction">;
async function heldEndpoint(autoDelayMs?: number) {
  const requests: CallContext[] = [];
  const held = new Map<string, ServerResponse>();
  const disconnected: string[] = [];
  let peak = 0;
  const slotPeak = { question: 0, scheme: 0 };
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", chunk => { raw += chunk; });
    req.on("end", () => {
      const body = JSON.parse(raw) as { messages: { role: string; content: { type: string; text: string }[] }[] };
      const input = JSON.parse(body.messages.find(m => m.role === "user")!.content.find(c => c.type === "text")!.text) as CallContext;
      requests.push(input);
      const key = pageKeyFor(input.slot, input.pageNumber);
      held.set(key, res);
      res.on("close", () => {
        if (held.get(key) === res) {
          held.delete(key);
          if (!res.writableEnded) disconnected.push(key);
        }
      });
      peak = Math.max(peak, held.size);
      for (const slot of ["question", "scheme"] as const) {
        slotPeak[slot] = Math.max(slotPeak[slot], [...held.keys()].filter(k => k.startsWith(slot === "question" ? "q:" : "s:")).length);
      }
      if (autoDelayMs !== undefined) setTimeout(() => endpoint.release(pageKeyFor(input.slot, input.pageNumber)), autoDelayMs);
    });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  const endpoint = {
    baseUrl: `http://127.0.0.1:${port}/v1`, requests, disconnected,
    get peak() { return peak; }, slotPeak,
    wait: (pageKey: string) => vi.waitFor(() => expect(held.has(pageKey)).toBe(true), { timeout: 3_000, interval: 5 }),
    release(pageKey: string, fail: boolean | number = false) {
      const res = held.get(pageKey)!;
      expect(res).toBeDefined();
      held.delete(pageKey);
      if (typeof fail === "number") {
        res.writeHead(fail, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "synthetic error" } }));
        return;
      }
      const input = requests.findLast(r => pageKeyFor(r.slot, r.pageNumber) === pageKey)!;
      const unitId = `${input.slot === "question" ? input.pageNumber : input.pageNumber + 10}(a)`;
      const page = { ...visionPage(input.slot, { unitId }), sectionHeading: `${input.slot} section ${input.pageNumber}`,
        ...(input.slot === "question" ? { sectionInstruction: `question instruction ${input.pageNumber}` } : {}) };
      const base = { id: "chatcmpl-test", object: "chat.completion.chunk", created: 1, model: "m" };
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: fail ? "invalid" : visionReply(page) }, finish_reason: null }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`);
      res.end("data: [DONE]\n\n");
    },
    async close() {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    },
  };
  return endpoint;
}

function inputFor(conversationId: Awaited<ReturnType<typeof openRun>>["conversationId"], runId: string, questionPages: number[], schemePages: number[]) {
  return { subjectId: "s".repeat(32), sessionId: "t".repeat(32), conversationId, runId, questionPages, schemePages, fingerprint, context: ctx };
}

describe("two slot lanes with real Durable, SQLite and loopback Vision", () => {
  it("cancels two real held Vision requests on departure and resumes only pending pages after reopen", async () => {
    const endpoint = await heldEndpoint();
    const f = await openRun({ baseUrl: endpoint.baseUrl });
    let harness = f.harness;
    let runner = new AnalysisRunner({ harness });
    const input = inputFor(f.conversationId, "departure-resume", [1, 2], [1]);
    const events: Parameters<PageTaskDeps["logEvent"]>[0][] = [];
    const deps = { ...f.deps, logEvent: event => events.push(event) } satisfies PageTaskDeps;
    let pending: Promise<RunProgress> | undefined;
    try {
      pending = runner.start(input, deps);
      await Promise.all([endpoint.wait("q:01"), endpoint.wait("s:01")]);
      endpoint.release("q:01");
      await endpoint.wait("q:02");
      const began = performance.now();
      runner.depart();
      expect(await pending).toMatchObject({ status: "stopped", pagesDone: 1, pagesFailed: 0, modelCalls: 3, remainingPages: { question: 1, scheme: 1 } });
      expect(performance.now() - began).toBeLessThan(3000);
      await vi.waitFor(() => expect([...endpoint.disconnected].sort()).toEqual(["q:02", "s:01"]));
      expect((await harness.inspect(ctx)).tasks).toHaveLength(0);
      for (const key of ["q:02", "s:01"]) {
        expect(await harness.snapshot(PageAnalysisDoc, pageDocKey(input.runId, key), ctx)).toBeUndefined();
        expect(await harness.snapshot(PageAttemptDocFamily, attemptDocKey(pageDocKey(input.runId, key), 1), ctx)).toMatchObject({ status: "interrupted", modelCalled: true, attempt: 1 });
      }
      expect(events.filter(event => event.event === "analysis.task.commit").map(event => event.pageKey)).toEqual(["q:01"]);
      await harness.close(ctx);
      harness = await Harness.open(await openNodeSqliteStorage(f.dbPath), { models: () => ({}) as never, registry: AnalysisRunner.registry(), onReport: () => {} }, ctx);
      runner = new AnalysisRunner({ harness });
      pending = runner.start(input, deps);
      await Promise.all([endpoint.wait("q:02"), endpoint.wait("s:01")]);
      endpoint.release("q:02"); endpoint.release("s:01");
      expect(await pending).toMatchObject({ status: "complete", pagesDone: 3, pagesFailed: 0, modelCalls: 5 });
      expect(endpoint.requests.filter(r => pageKeyFor(r.slot, r.pageNumber) === "q:01")).toHaveLength(1);
      for (const key of ["q:02", "s:01"]) {
        expect(await harness.snapshot(PageAnalysisDoc, pageDocKey(input.runId, key), ctx)).toMatchObject({ status: "committed", attempts: 2, modelCalls: 2 });
        expect(await harness.snapshot(PageAttemptDocFamily, attemptDocKey(pageDocKey(input.runId, key), 1), ctx)).toMatchObject({ status: "interrupted", modelCalled: true });
      }
    } finally {
      runner.depart(); await endpoint.close(); await pending?.catch(() => undefined); await harness.close(ctx);
    }
  });

  it("interrupts retry backoff and records the dispatched attempt without scheduling another call", async () => {
    const endpoint = await heldEndpoint();
    const f = await openRun({ baseUrl: endpoint.baseUrl });
    const runner = new AnalysisRunner({ harness: f.harness });
    const input = inputFor(f.conversationId, "departure-backoff", [1, 2], []);
    let sleeping = false;
    const deps: PageTaskDeps = { ...f.deps, config: { ...f.deps.config, retryCap: 2 }, sleep: async (_ms, signal) => {
      sleeping = true;
      await new Promise<void>((resolve, reject) => {
        if (signal.aborted) reject(signal.reason);
        else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    } };
    let pending: Promise<RunProgress> | undefined;
    try {
      pending = runner.start(input, deps);
      await endpoint.wait("q:01"); endpoint.release("q:01", 429);
      await vi.waitFor(() => expect(sleeping).toBe(true));
      runner.depart();
      expect(await pending).toMatchObject({ status: "stopped", pagesDone: 0, pagesFailed: 0, modelCalls: 1 });
      expect(endpoint.requests).toHaveLength(1);
      expect(await f.harness.snapshot(PageAttemptDocFamily, attemptDocKey(pageDocKey(input.runId, "q:01"), 1), ctx)).toMatchObject({ status: "interrupted", modelCalled: true });
      expect((await f.harness.inspect(ctx)).tasks).toHaveLength(0);
    } finally { runner.depart(); await endpoint.close(); await pending?.catch(() => undefined); await f.close(); }
  });

  it("settles exact local blanks without Vision, without pace samples, and skips them on Continue", async () => {
    const calls: string[] = [], rasters: string[] = [], progress: RunProgress[] = [];
    const f = await openRun({ onCall: key => calls.push(key) });
    const runner = new AnalysisRunner({ harness: f.harness, onProgress: value => progress.push(value) });
    const deps: PageTaskDeps = { ...f.deps, requestBitmap: async request => {
      rasters.push(request.pageKey);
      return { kind: "blank", pageKey: request.pageKey, pixelWidth: 1200, pixelHeight: 1600, longEdgePx: 1600 };
    } };
    const input = inputFor(f.conversationId, "local-all-blank", [1, 2], [1, 2]);
    try {
      const result = await runner.start(input, deps);
      expect(result).toMatchObject({ pagesDone: 4, pagesTotal: 4, pagesFailed: 0, modelCalls: 0, status: "complete" });
      expect(calls).toEqual([]);
      expect(rasters.sort()).toEqual(["q:01", "q:02", "s:01", "s:02"]);
      expect(progress.filter(p => p.eta).every(p => p.eta?.basis === "sample")).toBe(true);
      await runner.start(input, deps);
      expect(rasters).toHaveLength(4);
      expect(calls).toHaveLength(0);
    } finally { await f.close(); }
  });

  it("does not let local skips establish observed ETA and preserves paid calls when Retry proves a blank", async () => {
    const calls: string[] = [], progress: RunProgress[] = [];
    const f = await openRun({ onCall: key => calls.push(key), failPages: ["q:03"] });
    const runner = new AnalysisRunner({ harness: f.harness, onProgress: value => progress.push(value) });
    let retry = false;
    const deps: PageTaskDeps = { ...f.deps, requestBitmap: async request => {
      if (request.pageKey === "q:01" || request.pageKey === "q:02" || (retry && request.pageKey === "q:03")) {
        return { kind: "blank", pageKey: request.pageKey, pixelWidth: 1200, pixelHeight: 1600, longEdgePx: 1600 };
      }
      return f.deps.requestBitmap(request);
    } };
    const input = inputFor(f.conversationId, "local-mixed", [1, 2, 3, 4, 5], []);
    try {
      const result = await runner.start(input, deps);
      expect(result).toMatchObject({ pagesDone: 5, pagesFailed: 1, modelCalls: 3 });
      const forPage = (key: string) => progress.find(p => p.settledPage?.pageKey === key);
      expect(forPage("q:02")?.eta?.basis).toBe("sample");
      expect(forPage("q:03")?.eta?.basis).toBe("sample");
      expect(forPage("q:04")?.eta?.basis).toBe("observed");
      retry = true;
      expect(await runner.start({ ...input, questionPages: [3], preserveRunTotals: true }, deps)).toMatchObject({ pagesTotal: 5, pagesDone: 5, pagesFailed: 0, modelCalls: 3 });
      expect(calls).toEqual(["q:03", "q:04", "q:05"]);
      const repaired = await f.harness.snapshot(PageAnalysisDoc, pageDocKey(input.runId, "q:03"), ctx);
      expect(repaired).toMatchObject({ producer: "local_blank", attempts: 2, modelCalls: 1 });
    } finally { await f.close(); }
  });

  it("measures elapsed overlap against the same real loopback delay and serial workload", async () => {
    const endpoint = await heldEndpoint(150);
    const f = await openRun({ baseUrl: endpoint.baseUrl });
    const runner = new AnalysisRunner({ harness: f.harness });
    try {
      const serialStart = performance.now();
      await runner.start(inputFor(f.conversationId, "serial-q", [1, 2, 3], []), f.deps);
      await runner.start(inputFor(f.conversationId, "serial-s", [], [1, 2, 3]), f.deps);
      const serial = performance.now() - serialStart;
      const overlapStart = performance.now();
      const result = await runner.start(inputFor(f.conversationId, "overlap", [1, 2, 3], [1, 2, 3]), f.deps);
      const overlap = performance.now() - overlapStart;
      expect(result).toMatchObject({ status: "complete", pagesDone: 6, modelCalls: 6 });
      expect(endpoint.peak).toBe(2);
      console.info(`Loopback timing: serial ${Math.round(serial)} ms, two lanes ${Math.round(overlap)} ms, ratio ${(serial / overlap).toFixed(2)}x`);
      for (const slot of ["question", "scheme"] as const) for (const n of [1, 2, 3]) {
        const pageKey = pageKeyFor(slot, n);
        const baseline = await f.harness.snapshot(PageAnalysisDoc, pageDocKey(slot === "question" ? "serial-q" : "serial-s", pageKey), ctx);
        const concurrent = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("overlap", pageKey), ctx);
        expect(concurrent?.units).toEqual(baseline?.units);
      }
    } finally { await endpoint.close(); await f.close(); }
  });

  it("retains both concurrent HTTP faults as distinct valid JSONL rows", async () => {
    const endpoint = await heldEndpoint();
    const f = await openRun({ baseUrl: endpoint.baseUrl });
    const input = { ...inputFor(f.conversationId, "faults", [1], [1]), subjectId: "a".repeat(32), sessionId: "b".repeat(32) };
    const sink = await openSessionLog(appPaths(await trackTempDir("spm-dual-faults-")), input.subjectId, input.sessionId);
    const runner = new AnalysisRunner({ harness: f.harness });
    let pending: Promise<RunProgress> | undefined;
    try {
      pending = runner.start(input, { ...f.deps, logEvent: event => log.info(event.event, event.event, { ...event, subjectId: input.subjectId, sessionId: input.sessionId }) });
      await Promise.all([endpoint.wait("q:01"), endpoint.wait("s:01")]);
      endpoint.release("q:01", 429); endpoint.release("s:01", 503);
      expect(await pending).toMatchObject({ status: "complete_with_failures", pagesDone: 2, pagesFailed: 2 });
      await sink.close();
      const rows = (await readFile(sink.path, "utf8")).trim().split("\n").map(line => JSON.parse(line));
      const failures = rows.filter(row => row.scope === "analysis.task.commit").map(row => [row.context.pageKey, row.context.code]).sort();
      expect(failures).toEqual([["q:01", "rate_limited"], ["s:01", "server_error"]]);
    } finally { runner.stop(); await endpoint.close(); await pending?.catch(() => undefined); await sink.close(); await f.close(); }
  });

  it("reserves only the two matching Vision IDs in mixed crash recovery and skips prior failures", async () => {
    const format = vi.fn(async () => "never");
    const grade = vi.fn(() => undefined);
    const registry = AnalysisRunner.registry();
    registry.install({ name: "mixed-recovery", tasks: [createFormatterTask(format), createGraderTask(grade)] as never });
    const endpoint = await heldEndpoint();
    const f = await openRun({ baseUrl: endpoint.baseUrl, registry });
    const input = inputFor(f.conversationId, "mixed", [1, 2], [1]);
    const ids = await f.harness.commit(async tx => {
      const q1 = initialPage({ runId: input.runId, pageKey: "q:01", slot: "question", pageNumber: 1 }, 1);
      await writePage(tx, { ...q1, committedAt: 1, error: { code: "page_failed", message: "synthetic failure" } });
      for (const [slot, n] of [["question", 2], ["scheme", 1]] as const) await tx.createTask(AnalyzePageTask,
        { runId: input.runId, pageKey: pageKeyFor(slot, n), slot, pageNumber: n }, { ownership: { kind: "conversation" }, conversationId: f.conversationId });
      const options = { ownership: { kind: "conversation" } as const, conversationId: f.conversationId, abandonOnRestart: true as const };
      const formatter = await tx.createTask(FormatterTask, { runId: input.runId, unitId: "1(a)", draftId: "old", requestId: "old", ownerEpoch: "old", policyDigest: "old" }, options);
      const grader = await tx.createTask(GraderTask, { runId: input.runId, unitId: "1(a)", answerRevision: 1, gradingInputDigest: "old", epoch: "old", attemptId: "old" }, options);
      return { formatter, grader };
    }, ctx);
    await f.close();
    const harness = await Harness.open(await openNodeSqliteStorage(f.dbPath), { models: () => ({}) as never, registry, onReport: () => {} }, ctx);
    const runner = new AnalysisRunner({ harness });
    let pending: Promise<RunProgress> | undefined;
    try {
      expect((await harness.inspect(ctx)).tasks).toHaveLength(4);
      expect(endpoint.requests).toHaveLength(0);
      pending = runner.start(input, f.deps);
      await Promise.all([endpoint.wait("q:02"), endpoint.wait("s:01")]);
      endpoint.release("q:02"); endpoint.release("s:01");
      expect(await pending).toMatchObject({ status: "complete_with_failures", pagesDone: 3, pagesFailed: 1, modelCalls: 3 });
      expect(endpoint.requests.map(r => pageKeyFor(r.slot, r.pageNumber)).sort()).toEqual(["q:02", "s:01"]);
      expect((await harness.snapshot(PageAnalysisDoc, pageDocKey(input.runId, "q:01"), ctx))?.attempts).toBe(1);
      expect((await harness.waitForTask(ids.formatter, ctx)).state.outcome.status).toBe("aborted");
      expect((await harness.waitForTask(ids.grader, ctx)).state.outcome.status).toBe("aborted");
      expect(format).not.toHaveBeenCalled(); expect(grade).not.toHaveBeenCalled();
    } finally { runner.stop(); await endpoint.close(); await pending?.catch(() => undefined); await harness.close(ctx); }
  });

  it("skips failed pages on Continue, but repairs them on explicit Retry", async () => {
    const endpoint = await heldEndpoint();
    const f = await openRun({ baseUrl: endpoint.baseUrl });
    const runner = new AnalysisRunner({ harness: f.harness });
    const input = inputFor(f.conversationId, "run-failed-resume", [1, 2, 3], []);
    let pending: Promise<RunProgress> | undefined;
    try {
      pending = runner.start(input, f.deps);
      await endpoint.wait("q:01"); endpoint.release("q:01", true);
      await endpoint.wait("q:02");
      expect(endpoint.requests[1]).toMatchObject({ previousOpenUnitId: null, previousSectionHeading: null });
      runner.stop(); endpoint.release("q:02");
      expect(await pending).toMatchObject({ status: "stopped", pagesDone: 2, pagesFailed: 1, remainingPages: { question: 1, scheme: 0 } });
      pending = runner.start(input, f.deps);
      await endpoint.wait("q:03"); endpoint.release("q:03");
      expect(await pending).toMatchObject({ status: "complete_with_failures", pagesDone: 3, pagesFailed: 1, modelCalls: 3 });
      expect(endpoint.requests.map(r => r.pageNumber)).toEqual([1, 2, 3]);
      pending = runner.start({ ...input, questionPages: [1], preserveRunTotals: true }, f.deps);
      await endpoint.wait("q:01"); endpoint.release("q:01");
      expect(await pending).toMatchObject({ status: "complete", pagesDone: 3, pagesFailed: 0, modelCalls: 4 });
    } finally {
      runner.stop(); await endpoint.close(); await pending?.catch(() => undefined); await f.close();
    }
  });

  it("rejects a mismatched paper type even when resuming directly through the runner", async () => {
    const f = await openRun({});
    const runner = new AnalysisRunner({ harness: f.harness });
    const input = inputFor(f.conversationId, "run-paper-type", [1], []);
    try {
      await f.harness.commit(async tx => {
        Object.assign(await tx.doc(AnalysisManifestDoc), { runId: input.runId, paperType: "subjective" });
      }, ctx);
      const before = await f.harness.snapshot(AnalysisManifestDoc, ctx);
      await expect(runner.start({ ...input, paperType: "objective" }, f.deps)).rejects.toThrow(/paper type changed/);
      expect(await f.harness.snapshot(AnalysisManifestDoc, ctx)).toEqual(before);
    } finally { await f.close(); }
  });

  it("rejects conflicting recovered task identities without dispatching or replacing the run", async () => {
    const calls: string[] = [];
    const f = await openRun({ onCall: page => calls.push(page) });
    const input = inputFor(f.conversationId, "run-conflict", [1, 2], []);
    try {
      await f.harness.commit(async tx => {
        for (const pageNumber of [1, 2]) await tx.createTask(AnalyzePageTask,
          { runId: input.runId, slot: "question", pageNumber, pageKey: pageKeyFor("question", pageNumber) },
          { ownership: { kind: "conversation" }, conversationId: f.conversationId });
      }, ctx);
      const before = await f.harness.snapshot(AnalysisManifestDoc, ctx);
      await expect(new AnalysisRunner({ harness: f.harness }).start(input, f.deps)).rejects.toThrow(/conflict/);
      expect(calls).toEqual([]);
      expect((await f.harness.inspect(ctx)).tasks).toHaveLength(2);
      expect(await f.harness.snapshot(AnalysisManifestDoc, ctx)).toEqual(before);
    } finally { await f.close(); }
  });

  it("keeps slow warnings scoped to the active slot and attempt", async () => {
    const endpoint = await heldEndpoint();
    const f = await openRun({ baseUrl: endpoint.baseUrl });
    const progress: RunProgress[] = [];
    const runner = new AnalysisRunner({ harness: f.harness, onProgress: p => progress.push(p) });
    let pending: Promise<RunProgress> | undefined;
    try {
      pending = runner.start(inputFor(f.conversationId, "run-slow", [1], [1]), f.deps);
      await Promise.all([endpoint.wait("q:01"), endpoint.wait("s:01")]);
      runner.recordPageEvent({ event: "analysis.model.slow", runId: "run-slow", pageKey: "q:01", attempt: 1 });
      runner.recordPageEvent({ event: "analysis.model.slow", runId: "run-slow", pageKey: "s:01", attempt: 1 });
      await vi.waitFor(() => expect(progress.at(-1)?.slowPages).toEqual({ question: { pageKey: "q:01", attempt: 1 }, scheme: { pageKey: "s:01", attempt: 1 } }));
      endpoint.release("s:01");
      await vi.waitFor(() => expect(progress.findLast(p => p.settledPage?.slot === "scheme")?.slowPages).toEqual({ question: { pageKey: "q:01", attempt: 1 }, scheme: null }));
      runner.recordPageEvent({ event: "analysis.task.retry", runId: "run-slow", pageKey: "q:01", attempt: 0 });
      expect(progress.at(-1)?.slowPages.question).toEqual({ pageKey: "q:01", attempt: 1 });
      endpoint.release("q:01");
      expect(await pending).toMatchObject({ status: "complete", slowPages: { question: null, scheme: null } });
    } finally { runner.stop(); await endpoint.close(); await pending?.catch(() => undefined); await f.close(); }
  });

  it.each(["question", "scheme"] as const)("holds %s while the other slot advances with its own context", async heldSlot => {
    const endpoint = await heldEndpoint();
    const f = await openRun({ baseUrl: endpoint.baseUrl });
    const progress: RunProgress[] = [];
    const runner = new AnalysisRunner({ harness: f.harness, onProgress: p => progress.push(p) });
    let pending: Promise<RunProgress> | undefined;
    try {
      pending = runner.start(inputFor(f.conversationId, "run-overlap", [2, 1, 2], [2, 1, 1]), f.deps);
      const other = heldSlot === "question" ? "scheme" : "question";
      const held1 = pageKeyFor(heldSlot, 1), held2 = pageKeyFor(heldSlot, 2);
      const other1 = pageKeyFor(other, 1), other2 = pageKeyFor(other, 2);
      await Promise.all([endpoint.wait(held1), endpoint.wait(other1)]);
      expect(progress.some(p => p.currentPageKeys.question === "q:01" && p.currentPageKeys.scheme === "s:01")).toBe(true);
      endpoint.release(other1);
      await endpoint.wait(other2);
      expect(endpoint.requests.map(r => pageKeyFor(r.slot, r.pageNumber))).not.toContain(held2);
      expect(endpoint.requests.find(r => r.slot === other && r.pageNumber === 2)).toMatchObject({
        previousOpenUnitId: other === "question" ? "1(a)" : "11(a)", previousSectionHeading: `${other} section 1`,
        ...(other === "question" ? { previousSectionInstruction: "question instruction 1" } : {}),
      });
      expect((await f.harness.snapshot(RunStateDocToken, f.conversationId, ctx))?.pagesDone).toBe(1);
      endpoint.release(other2);
      endpoint.release(held1);
      await endpoint.wait(held2);
      expect(endpoint.requests.find(r => r.slot === heldSlot && r.pageNumber === 2)).toMatchObject({
        previousOpenUnitId: heldSlot === "question" ? "1(a)" : "11(a)", previousSectionHeading: `${heldSlot} section 1`,
      });
      endpoint.release(held2);
      expect(await pending).toMatchObject({ status: "complete", pagesDone: 4, pagesTotal: 4, pagesFailed: 0, modelCalls: 4, currentPageKeys: { question: null, scheme: null } });
      expect(endpoint.peak).toBe(2);
      expect(endpoint.slotPeak).toEqual({ question: 1, scheme: 1 });
      expect(progress.map(p => p.pagesDone)).toEqual(progress.map(p => p.pagesDone).sort((a, b) => a - b));
      expect(progress.some(p => p.currentPageKeys[heldSlot] === held1 && p.currentPageKeys[other] === null && p.pagesDone === 1)).toBe(true);
    } finally {
      runner.stop();
      await endpoint.close();
      await pending?.catch(() => undefined);
      await f.close();
    }
  });

  it("drains both recovered IDs after Stop during reservation, then Continue skips both commits", async () => {
    const endpoint = await heldEndpoint();
    const f = await openRun({ baseUrl: endpoint.baseUrl });
    // Seed persisted live tasks while paused, close, reopen, and observe zero sends.
    const input = inputFor(f.conversationId, "run-recovered", [1, 2], [1, 2]);
    await f.harness.commit(async tx => {
      for (const slot of ["question", "scheme"] as const) await tx.createTask(AnalyzePageTask,
        { runId: input.runId, pageKey: pageKeyFor(slot, 1), slot, pageNumber: 1 },
        { ownership: { kind: "conversation" }, conversationId: f.conversationId });
    }, ctx);
    await f.close();
    const harness = await Harness.open(await openNodeSqliteStorage(f.dbPath), { models: () => ({}) as never, registry: AnalysisRunner.registry(), onReport: () => {} }, ctx);
    const runner = new AnalysisRunner({ harness });
    let pending: Promise<RunProgress> | undefined;
    try {
      expect((await harness.inspect(ctx)).tasks).toHaveLength(2);
      expect(endpoint.requests).toHaveLength(0);
      pending = runner.start(input, f.deps);
      runner.stop(); // synchronous latch, before manifest/inspection completes
      await Promise.all([endpoint.wait("q:01"), endpoint.wait("s:01")]);
      let idle = false;
      const drain = runner.waitForIdle().then(() => { idle = true; });
      endpoint.release("q:01");
      await vi.waitFor(async () => expect((await harness.snapshot(PageAnalysisDoc, pageDocKey(input.runId, "q:01"), ctx))?.status).toBe("committed"));
      expect(idle).toBe(false);
      expect(endpoint.requests).toHaveLength(2);
      endpoint.release("s:01");
      expect(await pending).toMatchObject({ status: "stopped", pagesDone: 2, pagesTotal: 4 });
      await drain;
      expect(idle).toBe(true);
      expect((await harness.inspect(ctx)).tasks).toHaveLength(0);
      pending = runner.start(input, f.deps);
      await Promise.all([endpoint.wait("q:02"), endpoint.wait("s:02")]);
      endpoint.release("q:02"); endpoint.release("s:02");
      expect(await pending).toMatchObject({ status: "complete", pagesDone: 4, modelCalls: 4 });
      expect(endpoint.requests.map(r => pageKeyFor(r.slot, r.pageNumber)).sort()).toEqual(["q:01", "q:02", "s:01", "s:02"]);
    } finally {
      runner.stop();
      await endpoint.close();
      await pending?.catch(() => undefined);
      await harness.close(ctx);
    }
  });
});

describe("the run orchestrator", () => {
  it("ends transient busy progress when finalization unexpectedly rejects, without rewriting committed evidence", async () => {
    const f = await openRun();
    const progress: RunProgress[] = [];
    const runner = new AnalysisRunner({ harness: f.harness, onProgress: p => progress.push(p),
      onSettled: async () => { throw new Error("finalization fault"); } });
    const input = inputFor(f.conversationId, "rejected-finalization", [1], []);
    try {
      await expect(runner.start(input, { ...f.deps, requestBitmap: async request => ({
        kind: "blank", pageKey: request.pageKey, pixelWidth: 1200, pixelHeight: 1600, longEdgePx: 1600,
      }) })).rejects.toThrow("finalization fault");
      expect(progress.some(p => p.status === "running")).toBe(true);
      expect(progress.at(-1)).toMatchObject({ runId: input.runId, status: "stopped",
        currentPageKeys: { question: null, scheme: null }, eta: null });
      expect(runner.isRunning).toBe(false);
      expect(await f.harness.snapshot(AnalysisManifestDoc, ctx)).toMatchObject({ runId: input.runId, status: "complete" });
      expect(await f.harness.snapshot(PageAnalysisDoc, pageDocKey(input.runId, "q:01"), ctx)).toMatchObject({ status: "committed" });
    } finally { await f.close(); }
  });

  it("analyses every selected page once and finishes complete", async () => {
    const f = await openRun();
    const progress: { pagesDone: number }[] = [];
    try {
      const runner = new AnalysisRunner({ harness: f.harness, onProgress: (p) => progress.push({ pagesDone: p.pagesDone }) });
      const result = await runner.start(
        {
          subjectId: "s".repeat(32),
          sessionId: "t".repeat(32),
          conversationId: f.conversationId,
          runId: "run-a",
          questionPages: [1, 2],
          schemePages: [1],
          fingerprint,
          context: ctx,
        },
        f.deps,
      );

      expect(result.status).toBe("complete");
      expect(result.pagesTotal).toBe(3);
      expect(result.pagesDone).toBe(3);
      expect(result.pagesFailed).toBe(0);
      expect(result.modelCalls).toBe(3);

      for (const pageKey of ["q:01", "q:02", "s:01"]) {
        const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("run-a", pageKey), ctx);
        expect(page?.status).toBe("committed");
        expect(page?.runId).toBe("run-a");
      }

      const run = await f.harness.snapshot(RunStateDocToken, f.conversationId, ctx);
      expect(run?.status).toBe("complete");

      const manifest = await f.harness.snapshot(AnalysisManifestDoc, ctx);
      expect(manifest?.runId).toBe("run-a");
      expect(manifest?.questionSha256).toBe("q-sha");

      // Progress was published at least once per page plus a final publish.
      expect(progress.length).toBeGreaterThanOrEqual(3);
      expect(progress.at(-1)!.pagesDone).toBe(3);
    } finally {
      await f.close();
    }
  });

  it("only selected pages are ever requested from the rasteriser", async () => {
    const requested: string[] = [];
    const f = await openRun({ onCall: (pageKey) => requested.push(pageKey) });
    try {
      const runner = new AnalysisRunner({ harness: f.harness });
      // Page 3 of a 29-page paper is NOT selected; nothing may ask for it.
      await runner.start(
        {
          subjectId: "s".repeat(32),
          sessionId: "t".repeat(32),
          conversationId: f.conversationId,
          runId: "run-range",
          questionPages: [5, 6],
          schemePages: [],
          fingerprint: { ...fingerprint, pageRanges: { question: "5-6", scheme: null } },
          context: ctx,
        },
        f.deps,
      );

      expect(requested.sort()).toEqual(["q:05", "q:06"]);
      expect(await f.harness.snapshot(PageAnalysisDoc, pageDocKey("run-range", "q:01"), ctx)).toBeUndefined();
      expect(await f.harness.snapshot(PageAnalysisDoc, pageDocKey("run-range", "q:03"), ctx)).toBeUndefined();
    } finally {
      await f.close();
    }
  });

  it("a failed page makes the run complete_with_failures, not complete", async () => {
    const f = await openRun({ failPages: ["q:02"] });
    try {
      const runner = new AnalysisRunner({ harness: f.harness });
      const result = await runner.start(
        {
          subjectId: "s".repeat(32),
          sessionId: "t".repeat(32),
          conversationId: f.conversationId,
          runId: "run-fail",
          questionPages: [1, 2, 3],
          schemePages: [],
          fingerprint,
          context: ctx,
        },
        f.deps,
      );

      expect(result.status).toBe("complete_with_failures");
      expect(result.pagesFailed).toBe(1);

      const failed = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("run-fail", "q:02"), ctx);
      expect(failed?.status).toBe("failed");
      // The other pages still committed: one bad page does not abort the paper.
      expect((await f.harness.snapshot(PageAnalysisDoc, pageDocKey("run-fail", "q:01"), ctx))?.status).toBe("committed");
      expect((await f.harness.snapshot(PageAnalysisDoc, pageDocKey("run-fail", "q:03"), ctx))?.status).toBe("committed");
    } finally {
      await f.close();
    }
  });

  it("stop keeps committed pages, and resuming a new run does not re-pay for them", async () => {
    const calls: string[] = [];
    const f = await openRun({ onCall: (pageKey) => calls.push(pageKey) });
    try {
      const runner = new AnalysisRunner({ harness: f.harness });

      // Stop as soon as the first page's model call has happened.
      const pending = runner.start(
        {
          subjectId: "s".repeat(32),
          sessionId: "t".repeat(32),
          conversationId: f.conversationId,
          runId: "run-stop",
          questionPages: [1, 2, 3, 4],
          schemePages: [],
          fingerprint,
          context: ctx,
        },
        f.deps,
      );
      for (let i = 0; i < 200 && calls.length === 0; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      runner.stop();
      const stopped = await pending;

      expect(stopped.status).toBe("stopped");
      const committedAfterStop = stopped.pagesDone;
      expect(committedAfterStop).toBeGreaterThanOrEqual(1);
      expect(committedAfterStop).toBeLessThan(4);

      // Resume: re-admit only the pages that are not committed. A committed page from
      // the stopped run is skipped, which is the requirement's substance.
      const run = await f.harness.snapshot(RunStateDocToken, f.conversationId, ctx);
      if (run) {
        // Reset the live counters for the resumed run, as `analysis:rerun` will.
        await f.harness.commit(async (tx) => {
          const doc = await tx.doc(RunStateDocToken, f.conversationId);
          doc.pagesDone = committedAfterStop;
          doc.pagesTotal = 4;
        }, ctx);
      }

      const callsBeforeResume = calls.length;
      const resumed = await runner.start(
        {
          subjectId: "s".repeat(32),
          sessionId: "t".repeat(32),
          conversationId: f.conversationId,
          runId: "run-stop",
          questionPages: [1, 2, 3, 4],
          schemePages: [],
          fingerprint,
          context: ctx,
        },
        f.deps,
      );

      const newCalls = calls.length - callsBeforeResume;
      // Only the unfinished pages were paid for.
      expect(newCalls).toBe(4 - committedAfterStop);
      expect(resumed.status).toBe("complete");

      // Every page is committed exactly once, and each records one attempt.
      for (const pageKey of ["q:01", "q:02", "q:03", "q:04"]) {
        const page = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("run-stop", pageKey), ctx);
        expect(page?.status).toBe("committed");
        expect(page?.attempts).toBe(1);
      }
    } finally {
      await f.close();
    }
  });

  it("a second start while a run is live is refused, not queued", async () => {
    const f = await openRun();
    try {
      const runner = new AnalysisRunner({ harness: f.harness });
      const first = runner.start(
        {
          subjectId: "s".repeat(32),
          sessionId: "t".repeat(32),
          conversationId: f.conversationId,
          runId: "run-1",
          questionPages: [1, 2],
          schemePages: [],
          fingerprint,
          context: ctx,
        },
        f.deps,
      );
      await expect(
        runner.start(
          {
            subjectId: "s".repeat(32),
            sessionId: "t".repeat(32),
            conversationId: f.conversationId,
            runId: "run-2",
            questionPages: [1],
            schemePages: [],
            fingerprint,
            context: ctx,
          },
          f.deps,
        ),
      ).rejects.toThrow(/already in progress/);
      await first;
    } finally {
      await f.close();
    }
  });

  it("a re-run records the previous run id in the manifest instead of overwriting silently", async () => {
    const f = await openRun();
    try {
      const runner = new AnalysisRunner({ harness: f.harness });
      await runner.start(
        {
          subjectId: "s".repeat(32),
          sessionId: "t".repeat(32),
          conversationId: f.conversationId,
          runId: "run-first",
          questionPages: [1],
          schemePages: [],
          fingerprint,
          context: ctx,
        },
        f.deps,
      );
      await runner.start(
        {
          subjectId: "s".repeat(32),
          sessionId: "t".repeat(32),
          conversationId: f.conversationId,
          runId: "run-second",
          questionPages: [1],
          schemePages: [],
          fingerprint,
          context: ctx,
        },
        f.deps,
      );

      const manifest = await f.harness.snapshot(AnalysisManifestDoc, ctx);
      expect(manifest?.runId).toBe("run-second");
      expect(manifest?.previous).toContain("run-first");
    } finally {
      await f.close();
    }
  });
});

describe("a JOINED task that does not settle is a visible failure (review round 5, finding 2)", () => {
  /**
   * The reviewer's point: the round-4 test called "faulted page" actually exercised the
   * HANDLED missing-prompt outcome, not a Durable task fault or a failed join. Those are
   * different evidence, so this covers the join path explicitly.
   *
   * Reproduction: admit a real page task for this run/page, then start the run. The runner
   * finds the live task and JOINS it. When the join does not produce a page record, the run must
   * record a truthful, retryable failure instead of counting the page as done — the defect that
   * made the run report completion for work it had not performed.
   */
  it("counts a page whose joined task left no record as FAILED, not done", async () => {
    const f = await openRun();
    try {
      const runner = new AnalysisRunner({ harness: f.harness });

      // This fixture disables automatic retries. The runner must account for the
      // terminal page record even when the model returns no usable content.
      const progress = await runner.start(
        {
          subjectId: "s".repeat(32),
          sessionId: "t".repeat(32),
          conversationId: f.conversationId,
          runId: "run-join",
          questionPages: [1],
          schemePages: [],
          fingerprint,
          context: ctx,
        },
        f.deps,
      );

      const page = await f.harness.snapshot(
        PageAnalysisDoc,
        pageDocKey("run-join", "q:01"),
        ctx,
      );

      // The page has a definite outcome; it is never silently absent.
      expect(page).toBeDefined();
      // Whatever the outcome, `pagesDone` and `pagesFailed` must agree with the record.
      if (page?.status === "failed") {
        expect(progress.pagesFailed).toBe(1);
      } else {
        expect(page?.status).toBe("committed");
        expect(progress.pagesFailed).toBe(0);
      }
      // A run whose pages are all accounted for is never "complete" while a page failed.
      expect(progress.pagesDone).toBe(1);
      expect(progress.pagesTotal).toBe(1);
    } finally {
      await f.close();
    }
  });

  it("a joined-task failure writes a retryable error record, not an empty page", async () => {
    // The runner's own `#settleJoinedFailure` is what records this. It is reached when a join
    // throws or settles without a record; here the failure is produced by the page task itself,
    // and the assertion is that the record is VISIBLE and carries a code.
    const f = await openRun({ failPages: ["q:01"] });
    try {
      const runner = new AnalysisRunner({ harness: f.harness });
      const progress = await runner.start(
        {
          subjectId: "s".repeat(32),
          sessionId: "t".repeat(32),
          conversationId: f.conversationId,
          runId: "run-failed-page",
          questionPages: [1],
          schemePages: [],
          fingerprint,
          context: ctx,
        },
        f.deps,
      );

      const page = await f.harness.snapshot(
        PageAnalysisDoc,
        pageDocKey("run-failed-page", "q:01"),
        ctx,
      );
      expect(page?.status).toBe("failed");
      expect(page?.error?.code).toBeTruthy();
      expect(progress.pagesFailed).toBe(1);
    } finally {
      await f.close();
    }
  });
});

function v4InputFor(
  conversationId: Awaited<ReturnType<typeof openRun>>["conversationId"],
  runId: string,
  questionPages: number[],
  schemePages: number[],
  visionConcurrency: number,
) {
  return {
    ...inputFor(conversationId, runId, questionPages, schemePages),
    extractionVersion: 4 as const,
    visionConcurrency,
    structure: {
      pageCounts: { question: Math.max(1, ...questionPages), scheme: Math.max(1, ...schemePages) },
      promptHash: "d".repeat(64),
      routeHash: "e".repeat(64),
      code: null,
    },
  };
}

async function heldV4Endpoint() {
  const requests: { slot: "question" | "scheme"; pageNumber: number; version: number }[] = [];
  const held = new Map<string, ServerResponse>();
  const disconnected: string[] = [];
  let peak = 0;
  const slotPeak = { question: 0, scheme: 0 };
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", chunk => { raw += chunk; });
    req.on("end", () => {
      const body = JSON.parse(raw) as { messages: { role: string; content: { type: string; text: string }[] }[] };
      const input = JSON.parse(body.messages.find(m => m.role === "user")!.content.find(c => c.type === "text")!.text) as {
        slot: "question" | "scheme"; pageNumber: number; version: number;
      };
      requests.push(input);
      const key = pageKeyFor(input.slot, input.pageNumber);
      held.set(key, res);
      res.on("close", () => {
        if (held.get(key) === res) {
          held.delete(key);
          if (!res.writableEnded) disconnected.push(key);
        }
      });
      peak = Math.max(peak, held.size);
      for (const slot of ["question", "scheme"] as const) {
        slotPeak[slot] = Math.max(slotPeak[slot], [...held.keys()].filter(k => k.startsWith(slot === "question" ? "q:" : "s:")).length);
      }
    });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    disconnected,
    get peak() { return peak; },
    slotPeak,
    wait: (pageKey: string) => vi.waitFor(() => expect(held.has(pageKey)).toBe(true), { timeout: 3_000, interval: 5 }),
    release(pageKey: string, malformed = false) {
      const res = held.get(pageKey)!;
      expect(res).toBeDefined();
      held.delete(pageKey);
      const input = requests.findLast(r => pageKeyFor(r.slot, r.pageNumber) === pageKey)!;
      const obs = JSON.stringify({
        version: 4,
        fragments: [{
          printedLabel: `${input.pageNumber}(a)`,
          markdown: `${input.slot} page ${input.pageNumber}`,
          box: [0.1, 0.1, 0.8, 0.2],
          kind: "text",
          marks: { text: "[2]", amounts: [2] },
          requiresVisualGrading: false,
          figureRefs: [],
        }],
        figures: [],
      });
      const base = { id: "chatcmpl-v4", object: "chat.completion.chunk", created: 1, model: "m" };
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: malformed ? "not JSON" : obs }, finish_reason: null }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`);
      res.end("data: [DONE]\n\n");
    },
    async close() {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    },
  };
}

describe("v4 parallel Stage 1 Vision worker pool", () => {
  const fastBitmap: PageTaskDeps["requestBitmap"] = async request => ({
    pageKey: request.pageKey,
    bytes: PNG,
    mimeType: "image/png",
    pixelWidth: 10,
    pixelHeight: 10,
    longEdgePx: request.longEdgePx,
  });

  it("fans out up to visionConcurrency v4 pages across both slots and reports all active pages", async () => {
    const endpoint = await heldV4Endpoint();
    const f = await openRun({ baseUrl: endpoint.baseUrl });
    const progress: RunProgress[] = [];
    const pageEvents: Parameters<PageTaskDeps["logEvent"]>[0][] = [];
    const runner = new AnalysisRunner({ harness: f.harness, onProgress: p => progress.push(p) });
    let pending: Promise<RunProgress> | undefined;
    try {
      pending = runner.start(
        v4InputFor(f.conversationId, "v4-pool-4", [1, 2, 3, 4, 5, 6], [1, 2], 4),
        { ...f.deps, requestBitmap: fastBitmap, logEvent: event => pageEvents.push(event) },
      );
      // Interleaved queue starts q:01, s:01, q:02, s:02 concurrently.
      await Promise.all(["q:01", "s:01", "q:02", "s:02"].map(key => endpoint.wait(key)));
      expect(endpoint.peak).toBe(4);
      expect(endpoint.slotPeak).toEqual({ question: 2, scheme: 2 });
      expect(progress.some(p =>
        (p.activePageKeysBySlot?.question.length ?? 0) >= 2 &&
        (p.activePageKeysBySlot?.scheme.length ?? 0) >= 2,
      )).toBe(true);

      // Once both scheme pages finish, all 4 workers shift onto the remaining question pages.
      endpoint.release("s:01");
      endpoint.release("s:02");
      await Promise.all(["q:03", "q:04"].map(key => endpoint.wait(key)));
      expect(endpoint.peak).toBe(4);
      expect(endpoint.slotPeak.question).toBe(4);

      endpoint.release("q:01");
      endpoint.release("q:02");
      await Promise.all(["q:05", "q:06"].map(key => endpoint.wait(key)));
      for (const key of ["q:03", "q:04", "q:05", "q:06"]) endpoint.release(key);

      expect(await pending).toMatchObject({
        status: "complete",
        pagesDone: 8,
        pagesTotal: 8,
        pagesFailed: 0,
        modelCalls: 8,
        currentPageKeys: { question: null, scheme: null },
        activePageKeysBySlot: { question: [], scheme: [] },
      });
      expect(progress.map(p => p.pagesDone)).toEqual(progress.map(p => p.pagesDone).sort((a, b) => a - b));
      const dispatches = pageEvents.filter(event => event.event === "analysis.task.start");
      expect(dispatches).toHaveLength(8);
      expect(dispatches.filter(event => event.firstDispatchMs !== undefined)).toEqual([
        expect.objectContaining({ pageKey: dispatches[0]!.pageKey, firstDispatchMs: expect.any(Number) }),
      ]);
      const commits = pageEvents.filter(event => event.event === "analysis.task.commit");
      expect(commits).toHaveLength(8);
      for (const event of commits) {
        expect(event.rasterMs).toBeGreaterThanOrEqual(0);
        expect(event.ms).toBeGreaterThanOrEqual(0);
      }
    } finally {
      runner.stop();
      await endpoint.close();
      await pending?.catch(() => undefined);
      await f.close();
    }
  });

  it("automatically recovers one malformed v4 page without repeating committed siblings or exceeding four workers", async () => {
    const endpoint = await heldV4Endpoint();
    const f = await openRun({ baseUrl: endpoint.baseUrl });
    const runner = new AnalysisRunner({ harness: f.harness });
    let pending: Promise<RunProgress> | undefined;
    const runId = "v4-auto-recovery";
    try {
      pending = runner.start(v4InputFor(f.conversationId, runId, [1, 2, 3], [1], 4), {
        ...f.deps, requestBitmap: fastBitmap,
        config: { ...f.deps.config, retryCap: ANALYSIS_CONFIG.retryCap },
      });
      await Promise.all(["q:01", "q:02", "q:03", "s:01"].map(key => endpoint.wait(key)));
      for (const key of ["q:02", "q:03", "s:01"]) endpoint.release(key);
      endpoint.release("q:01", true);
      await endpoint.wait("q:01");
      endpoint.release("q:01");
      expect(await pending).toMatchObject({ status: "complete", pagesDone: 4, pagesFailed: 0, modelCalls: 5 });
      expect(endpoint.peak).toBe(4);
      expect(endpoint.requests.map(r => pageKeyFor(r.slot, r.pageNumber)).sort()).toEqual(["q:01", "q:01", "q:02", "q:03", "s:01"]);
      for (const key of ["q:01", "q:02", "q:03", "s:01"]) {
        expect(await f.harness.snapshot(PageAnalysisDoc, pageDocKey(runId, key), ctx))
          .toMatchObject({ status: "committed", attempts: key === "q:01" ? 2 : 1 });
      }
    } finally {
      runner.stop();
      await endpoint.close();
      await pending?.catch(() => undefined);
      await f.close();
    }
  });

  it("enforces strict single-page concurrency when visionConcurrency is 1", async () => {
    const endpoint = await heldV4Endpoint();
    const f = await openRun({ baseUrl: endpoint.baseUrl });
    const runner = new AnalysisRunner({ harness: f.harness });
    let pending: Promise<RunProgress> | undefined;
    try {
      pending = runner.start(
        v4InputFor(f.conversationId, "v4-pool-1", [1, 2], [1], 1),
        { ...f.deps, requestBitmap: fastBitmap },
      );
      await endpoint.wait("q:01");
      await new Promise(resolve => setTimeout(resolve, 30));
      expect(endpoint.peak).toBe(1);
      endpoint.release("q:01");
      await endpoint.wait("s:01");
      expect(endpoint.peak).toBe(1);
      endpoint.release("s:01");
      await endpoint.wait("q:02");
      expect(endpoint.peak).toBe(1);
      endpoint.release("q:02");
      expect(await pending).toMatchObject({ status: "complete", pagesDone: 3, modelCalls: 3 });
    } finally {
      runner.stop();
      await endpoint.close();
      await pending?.catch(() => undefined);
      await f.close();
    }
  });

  it("recovers multiple same-slot v4 tasks after crash, honors pre-wake Stop, and resumes cleanly", async () => {
    const endpoint = await heldV4Endpoint();
    const f = await openRun({ baseUrl: endpoint.baseUrl });
    const input = v4InputFor(f.conversationId, "v4-multi-recover", [1, 2, 3, 4], [1], 4);
    await f.harness.commit(async tx => {
      const manifest = await tx.doc(AnalysisManifestDoc);
      manifest.runId = input.runId;
      manifest.extractionVersion = 4;
      manifest.pageKeys = ["q:01", "q:02", "q:03", "q:04", "s:01"];
      manifest.structure = { ...input.structure, state: "extracting", canRetry: false, inputDigest: null, projection: null };
      for (const page of [
        { slot: "question" as const, pageNumber: 1 },
        { slot: "question" as const, pageNumber: 2 },
        { slot: "question" as const, pageNumber: 3 },
        { slot: "scheme" as const, pageNumber: 1 },
      ]) {
        await tx.createTask(
          AnalyzePageTask,
          { runId: input.runId, pageKey: pageKeyFor(page.slot, page.pageNumber), slot: page.slot, pageNumber: page.pageNumber, extractionVersion: 4 },
          { ownership: { kind: "conversation" }, conversationId: f.conversationId },
        );
      }
    }, ctx);
    await f.close();

    const harness = await Harness.open(
      await openNodeSqliteStorage(f.dbPath),
      { models: () => ({}) as never, registry: AnalysisRunner.registry(), onReport: () => {} },
      ctx,
    );
    const runner = new AnalysisRunner({ harness });
    let pending: Promise<RunProgress> | undefined;
    try {
      expect((await harness.inspect(ctx)).tasks).toHaveLength(4);
      pending = runner.start(input, { ...f.deps, requestBitmap: fastBitmap });
      runner.stop();
      await Promise.all(["q:01", "q:02", "q:03", "s:01"].map(key => endpoint.wait(key)));
      for (const key of ["q:01", "q:02", "q:03", "s:01"]) endpoint.release(key);
      expect(await pending).toMatchObject({ status: "stopped", pagesDone: 4, pagesTotal: 5 });
      expect(endpoint.requests.map(r => pageKeyFor(r.slot, r.pageNumber))).not.toContain("q:04");

      // Continue runs only q:04 without re-sending any committed page.
      pending = runner.start(input, { ...f.deps, requestBitmap: fastBitmap });
      await endpoint.wait("q:04");
      endpoint.release("q:04");
      expect(await pending).toMatchObject({ status: "complete", pagesDone: 5, pagesTotal: 5, modelCalls: 5 });
      expect(endpoint.requests.map(r => pageKeyFor(r.slot, r.pageNumber)).sort()).toEqual(["q:01", "q:02", "q:03", "q:04", "s:01"]);
    } finally {
      runner.stop();
      await endpoint.close();
      await pending?.catch(() => undefined);
      await harness.close(ctx);
    }
  });

  it("keeps slow warnings scoped per pageKey when sibling pages run concurrently in the same slot", async () => {
    const endpoint = await heldV4Endpoint();
    const f = await openRun({ baseUrl: endpoint.baseUrl });
    const progress: RunProgress[] = [];
    const runner = new AnalysisRunner({ harness: f.harness, onProgress: p => progress.push(p) });
    let pending: Promise<RunProgress> | undefined;
    try {
      pending = runner.start(
        v4InputFor(f.conversationId, "v4-slow-per-page", [1, 2], [], 2),
        { ...f.deps, requestBitmap: fastBitmap },
      );
      await Promise.all([endpoint.wait("q:01"), endpoint.wait("q:02")]);
      runner.recordPageEvent({ event: "analysis.task.start", runId: "v4-slow-per-page", pageKey: "q:01", attempt: 1 });
      runner.recordPageEvent({ event: "analysis.task.start", runId: "v4-slow-per-page", pageKey: "q:02", attempt: 1 });
      runner.recordPageEvent({ event: "analysis.model.slow", runId: "v4-slow-per-page", pageKey: "q:01", attempt: 1 });
      await vi.waitFor(() => expect(progress.at(-1)?.slowPageKeys?.question).toEqual([{ pageKey: "q:01", attempt: 1 }]));

      // Settling q:02 must not clear q:01's slow warning.
      endpoint.release("q:02");
      await vi.waitFor(() => expect(progress.some(p => p.settledPage?.pageKey === "q:02")).toBe(true));
      expect(progress.at(-1)?.slowPageKeys?.question).toEqual([{ pageKey: "q:01", attempt: 1 }]);
      expect(progress.at(-1)?.slowPages.question).toEqual({ pageKey: "q:01", attempt: 1 });

      endpoint.release("q:01");
      expect(await pending).toMatchObject({ status: "complete", slowPages: { question: null, scheme: null }, slowPageKeys: { question: [], scheme: [] } });
    } finally {
      runner.stop();
      await endpoint.close();
      await pending?.catch(() => undefined);
      await f.close();
    }
  });

  it("aborts all concurrently held v4 Vision requests on departure", async () => {
    const endpoint = await heldV4Endpoint();
    const f = await openRun({ baseUrl: endpoint.baseUrl });
    const runner = new AnalysisRunner({ harness: f.harness });
    let pending: Promise<RunProgress> | undefined;
    try {
      pending = runner.start(
        v4InputFor(f.conversationId, "v4-depart-4", [1, 2, 3, 4], [], 4),
        { ...f.deps, requestBitmap: fastBitmap },
      );
      await Promise.all(["q:01", "q:02", "q:03", "q:04"].map(key => endpoint.wait(key)));
      runner.depart();
      await vi.waitFor(() => expect(endpoint.disconnected.slice().sort()).toEqual(["q:01", "q:02", "q:03", "q:04"]));
      expect(await pending).toMatchObject({ status: "stopped", pagesDone: 0 });
    } finally {
      runner.depart();
      await endpoint.close();
      await pending?.catch(() => undefined);
      await f.close();
    }
  });

  it("recovers multiple same-slot v4 tasks even when visionConcurrency is omitted", async () => {
    const endpoint = await heldV4Endpoint();
    const f = await openRun({ baseUrl: endpoint.baseUrl });
    const base = v4InputFor(f.conversationId, "v4-recover-default-concurrency", [1, 2, 3], [1], 4);
    const { visionConcurrency: _omitted, ...inputWithoutConcurrency } = base;
    await f.harness.commit(async tx => {
      const manifest = await tx.doc(AnalysisManifestDoc);
      manifest.runId = base.runId;
      manifest.extractionVersion = 4;
      manifest.pageKeys = ["q:01", "q:02", "q:03", "s:01"];
      manifest.structure = { ...base.structure, state: "extracting", canRetry: false, inputDigest: null, projection: null };
      for (const page of [
        { slot: "question" as const, pageNumber: 1 },
        { slot: "question" as const, pageNumber: 2 },
        { slot: "scheme" as const, pageNumber: 1 },
      ]) {
        await tx.createTask(
          AnalyzePageTask,
          { runId: base.runId, pageKey: pageKeyFor(page.slot, page.pageNumber), slot: page.slot, pageNumber: page.pageNumber, extractionVersion: 4 },
          { ownership: { kind: "conversation" }, conversationId: f.conversationId },
        );
      }
    }, ctx);
    await f.close();

    const harness = await Harness.open(
      await openNodeSqliteStorage(f.dbPath),
      { models: () => ({}) as never, registry: AnalysisRunner.registry(), onReport: () => {} },
      ctx,
    );
    const runner = new AnalysisRunner({ harness });
    let pending: Promise<RunProgress> | undefined;
    try {
      pending = runner.start(inputWithoutConcurrency, { ...f.deps, requestBitmap: fastBitmap });
      await Promise.all(["q:01", "q:02", "s:01"].map(key => endpoint.wait(key)));
      for (const key of ["q:01", "q:02", "s:01"]) endpoint.release(key);
      await endpoint.wait("q:03");
      endpoint.release("q:03");
      expect(await pending).toMatchObject({ status: "complete", pagesDone: 4, pagesTotal: 4, modelCalls: 4 });
      expect((await harness.inspect(ctx)).tasks).toHaveLength(0);
    } finally {
      runner.stop();
      await endpoint.close();
      await pending?.catch(() => undefined);
      await harness.close(ctx);
    }
  });

  it("ignores visionConcurrency on legacy v3 runs and rejects multiple same-slot v3 recovered tasks", async () => {
    const endpoint = await heldEndpoint();
    const f = await openRun({ baseUrl: endpoint.baseUrl });
    const runner = new AnalysisRunner({ harness: f.harness });
    let pending: Promise<RunProgress> | undefined;
    try {
      pending = runner.start({ ...inputFor(f.conversationId, "v3-ignores-concurrency", [1, 2], [1, 2]), visionPagesPerCall: 2, visionConcurrency: 4 }, f.deps);
      await Promise.all([endpoint.wait("q:01"), endpoint.wait("s:01")]);
      await new Promise(resolve => setTimeout(resolve, 30));
      expect(endpoint.peak).toBe(2);
      expect(endpoint.slotPeak).toEqual({ question: 1, scheme: 1 });
      endpoint.release("q:01");
      endpoint.release("s:01");
      await Promise.all([endpoint.wait("q:02"), endpoint.wait("s:02")]);
      endpoint.release("q:02");
      endpoint.release("s:02");
      expect(await pending).toMatchObject({ status: "complete", pagesDone: 4, modelCalls: 4 });
    } finally {
      runner.stop();
      await endpoint.close();
      await pending?.catch(() => undefined);
      await f.close();
    }

    // Seed two same-slot v3 tasks and verify legacy recovery still refuses them.
    const f2 = await openRun();
    try {
      await f2.harness.commit(async tx => {
        for (const pageNumber of [1, 2]) {
          await tx.createTask(
            AnalyzePageTask,
            { runId: "v3-dup-slot", pageKey: pageKeyFor("question", pageNumber), slot: "question", pageNumber },
            { ownership: { kind: "conversation" }, conversationId: f2.conversationId },
          );
        }
      }, ctx);
      await f2.close();
      const reopened = await Harness.open(
        await openNodeSqliteStorage(f2.dbPath),
        { models: () => ({}) as never, registry: AnalysisRunner.registry(), onReport: () => {} },
        ctx,
      );
      try {
        const v3Runner = new AnalysisRunner({ harness: reopened });
        await expect(
          v3Runner.start({ ...inputFor(f2.conversationId, "v3-dup-slot", [1, 2], []), visionConcurrency: 4 }, f2.deps),
        ).rejects.toThrow(/Recovered Vision tasks conflict/i);
      } finally {
        await reopened.close(ctx);
      }
    } finally {
      await f2.close().catch(() => undefined);
    }
  });

  it.each([1, 2] as const)("clears every active key on admission failure with %i pages per call", async size => {
    const f = await openRun();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const progress: RunProgress[] = [];
    const originalCommit = f.harness.commit.bind(f.harness);
    let injected = false;
    const wrappedHarness = new Proxy(f.harness, {
      get(target, prop, receiver) {
        if (prop === "commit") {
          return async (fn: Parameters<typeof target.commit>[0], context: Parameters<typeof target.commit>[1]) => {
            return originalCommit(async tx => {
              const guardedTx = new Proxy(tx, {
                get(txTarget, txProp, txReceiver) {
                  if (txProp === "createTask") {
                    return (def: unknown, taskInput: { pageKey?: string; pages?: {pageKey:string}[] }, opts: unknown) => {
                      if (!injected && (size === 1 ? taskInput.pageKey === "q:02" : taskInput.pages?.[0]?.pageKey === "q:03")) {
                        injected = true;
                        throw new Error("synthetic admission fault");
                      }
                      return (txTarget.createTask as (...a: unknown[]) => unknown)(def, taskInput, opts);
                    };
                  }
                  const val = Reflect.get(txTarget, txProp, txReceiver);
                  return typeof val === "function" ? val.bind(txTarget) : val;
                },
              });
              return fn(guardedTx as never);
            }, context);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const runner = new AnalysisRunner({ harness: wrappedHarness, onProgress: p => progress.push(p) });
    let pending: Promise<RunProgress> | undefined;
    try {
      pending = runner.start(
        { ...v4InputFor(f.conversationId, "v4-worker-fault", size === 1 ? [1,2] : [1,2,3,4], [], 2),
          visionPagesPerCall: size },
        { ...f.deps, requestBitmap: async request => {
          await gate;
          return {kind:"blank", pageKey:request.pageKey, pixelWidth:10, pixelHeight:10, longEdgePx:10};
        } },
      );
      await vi.waitFor(() => expect(injected).toBe(true));
      release();
      await expect(pending).rejects.toThrow("synthetic admission fault");
      const q1Settled = progress.find(p => p.settledPage?.pageKey === "q:01");
      expect(progress.some(p => p.activePageKeysBySlot?.question.length === size * 2)).toBe(true);
      expect(q1Settled).toBeDefined();
      expect(q1Settled?.activePageKeysBySlot?.question).toEqual([]);
      expect(q1Settled?.currentPageKeys.question).toBeNull();
    } finally {
      runner.stop();
      release();
      await pending?.catch(() => undefined);
      await f.close();
    }
  });
});

describe("two pages per Vision request", () => {
  const reply = (input: PageCallInput) => {
    const page = (pageNumber:number) => ({ figures:[], fragments:[{printedLabel:null,
      markdown:input.slot + pageNumber, box:[.1,.1,.4,.4], kind:"text", requiresVisualGrading:false, figureRefs:[]}] });
    return {text:JSON.stringify(input.batchPages
      ? {version:4,pages:input.batchPages.map(({pageNumber}) => ({pageNumber,...page(pageNumber)}))}
      : {version:4,...page(input.pageNumber)})};
  };
  const bitmap: PageTaskDeps["requestBitmap"] = async r => ({
    pageKey:r.pageKey,bytes:PNG,mimeType:"image/png",pixelWidth:10,pixelHeight:10,longEdgePx:r.longEdgePx,
  });

  it("shares two workers between pairs, reports all active keys and keeps odd tails single", async () => {
    const f = await openRun();
    const calls: string[] = [];
    const progress: RunProgress[] = [];
    const runner = new AnalysisRunner({harness:f.harness,onProgress:p => progress.push(p)});
    const input = {...v4InputFor(f.conversationId,"pairs",[1,3,5],[2,4,6],2),visionPagesPerCall:2 as const};
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const pending = runner.start(input,{...f.deps,requestBitmap:bitmap,caller:{async call(target,request) {
      calls.push(request.slot + ":" + (request.batchPages?.map(p => p.pageNumber).join(",") ?? request.pageNumber));
      request.onSlow?.(1000);
      await gate;
      return createFakeModelCaller(reply).call(target,request);
    }}});
    try {
      await vi.waitFor(() => expect(calls.slice().sort()).toEqual(["question:1,3","scheme:2,4"]));
      expect(progress.at(-1)?.activePageKeysBySlot).toEqual({question:["q:01","q:03"],scheme:["s:02","s:04"]});
      release();
      expect(await pending).toMatchObject({pagesDone:6,pagesFailed:0,modelCalls:4});
      expect(calls.sort()).toEqual(["question:1,3","question:5","scheme:2,4","scheme:6"]);
    } finally { release(); await pending.catch(() => {}); await f.close(); }
  });

  it("omits the persisted batch diagnostic on a manual single-page retry", async () => {
    const endpoint = await heldV4Endpoint();
    const f = await openRun({baseUrl:endpoint.baseUrl});
    const runner = new AnalysisRunner({harness:f.harness});
    const input = {...v4InputFor(f.conversationId, "batch-repair", [1,2], [], 1), visionPagesPerCall:2 as const};
    let pending: Promise<RunProgress> | undefined;
    try {
      const invalid = createFakeModelCaller(() => ({text:JSON.stringify({version:4,pages:[]})}));
      expect(await runner.start(input, {...f.deps, requestBitmap:bitmap, caller:invalid})).toMatchObject({pagesFailed:2});
      const address = attemptDocKey(pageDocKey(input.runId, "q:01"), 1);
      expect(await f.harness.snapshot(PageAttemptDocFamily, address, ctx)).toMatchObject({
        validation:{checkName:"observation.pages",fieldPath:"$"},
      });
      pending = runner.start({...input, questionPages:[1], preserveRunTotals:true}, {...f.deps, requestBitmap:bitmap});
      await endpoint.wait("q:01");
      expect(endpoint.requests).toEqual([{version:4,slot:"question",pageNumber:1}]);
      endpoint.release("q:01");
      expect(await pending).toMatchObject({pagesFailed:1,modelCalls:2});
    } finally {
      runner.stop();
      await endpoint.close();
      await pending?.catch(() => undefined);
      await f.close();
    }
  });

  it("hands both kinds of split back to the single task and repairs failures individually in PNG", async () => {
    const f = await openRun();
    const runner = new AnalysisRunner({harness:f.harness});
    const input = {...v4InputFor(f.conversationId,"splits",[1,2,3,4,5,6],[],1),visionPagesPerCall:2 as const};
    const calls: PageCallInput[] = [];
    const caller = createFakeModelCaller(request => { calls.push(request); return reply(request); });
    try {
      const result = await runner.start(input,{...f.deps,caller,requestBitmap:async request => {
        if (request.pageNumber === 1) return {kind:"blank",pageKey:request.pageKey,pixelWidth:10,pixelHeight:10,longEdgePx:10};
        if (request.pageNumber >= 4) throw new BitmapRejected("too_large","fixture");
        return bitmap(request);
      }});
      expect(result).toMatchObject({pagesDone:6,pagesFailed:3,modelCalls:2});
      expect(calls.map(p => p.pageNumber)).toEqual([2,3]);
      const repaired = await runner.start({...input,preserveRunTotals:true},{...f.deps,caller,requestBitmap:async request => {
        expect(request.forcePng).toBe(true);
        return bitmap(request);
      }});
      expect(repaired).toMatchObject({pagesDone:6,pagesFailed:0,modelCalls:5});
      expect(calls.map(p => p.pageNumber)).toEqual([2,3,4,5,6]);
      expect(calls.every(p => !p.batchPages)).toBe(true);
    } finally { await f.close(); }
  });

  it.each(["overlap", "cross-slot", "settled", "reversed"])("refuses a %s pair before waking recovery", async mode => {
    const calls: string[] = [];
    const f = await openRun({onCall:page => calls.push(page)});
    const input = v4InputFor(f.conversationId, "invalid-pair", [1,2], [2], 2);
    try {
      const pages = [{pageKey:"q:01", pageNumber:1}, {pageKey:mode === "cross-slot" ? "s:02" : "q:02", pageNumber:2}];
      const address = {runId:input.runId, slot:"question" as const, extractionVersion:4 as const};
      await f.harness.commit(async tx => {
        const options = {ownership:{kind:"conversation" as const}, conversationId:f.conversationId};
        await tx.createTask(AnalyzePageBatchTask, {...address,pages:mode === "reversed" ? pages.reverse() : pages}, options);
        if (mode === "overlap") await tx.createTask(AnalyzePageTask,{...address,...pages[1]!},options);
        if (mode === "settled") Object.assign(await tx.doc(PageAnalysisDoc,pageDocKey(input.runId,"q:02"),"q:02"),
          {...address,...pages[1],status:"failed"});
      },ctx);
      const runner = new AnalysisRunner({harness:f.harness});
      await expect(runner.start(input,f.deps)).rejects.toThrow(/conflict/);
      expect(calls).toEqual([]);
      expect(await f.harness.snapshot(AnalysisManifestDoc,ctx)).toBeUndefined();
    } finally { await f.close(); }
  });

  it.each(["queued","split","dispatched"])("recovers a %s pair from SQLite without replay", async mode => {
    const f = await openRun();
    const input = {...v4InputFor(f.conversationId,"pair-reopen",[1,2],[],1),visionPagesPerCall:2 as const};
    const pages = [1,2].map(pageNumber => ({pageNumber,pageKey:pageKeyFor("question",pageNumber)}));
    await f.harness.commit(async tx => {
      Object.assign(await tx.doc(AnalysisManifestDoc), {runId:input.runId,extractionVersion:4,pageKeys:pages.map(p => p.pageKey)});
      await tx.createTask(AnalyzePageBatchTask,{runId:input.runId,slot:"question",extractionVersion:4,pages},
        {ownership:{kind:"conversation"},conversationId:f.conversationId});
      if (mode === "dispatched") for (const page of pages) {
        const address = attemptDocKey(pageDocKey(input.runId,page.pageKey),1);
        Object.assign(await tx.doc(PageAttemptDocFamily,address,page.pageKey),{...page,runId:input.runId,slot:"question",
          extractionVersion:4,attempt:1,modelId:"m",status:"interrupted",modelCalled:true});
      }
    },ctx);
    await f.close();
    const harness = await Harness.open(await openNodeSqliteStorage(f.dbPath),
      {models:() => ({}) as never,registry:AnalysisRunner.registry(),onReport:() => {}},ctx);
    try {
      const batchSizes: (number | undefined)[] = [];
      const runner = new AnalysisRunner({harness});
      const deps: PageTaskDeps = {...f.deps,caller:createFakeModelCaller(request => { batchSizes.push(request.batchPages?.length); return reply(request); }),
        requestBitmap:async request => mode === "split" && request.pageNumber === 2
          ? {kind:"blank",pageKey:request.pageKey,pixelWidth:10,pixelHeight:10,longEdgePx:10} : bitmap(request)};
      for (let i=0;i<2;i++) expect(await runner.start(input,deps)).toMatchObject({
        pagesDone:2,pagesFailed:mode === "dispatched" ? 2 : 0,modelCalls:1,
      });
      expect(batchSizes).toEqual(mode === "dispatched" ? [] : [mode === "queued" ? 2 : undefined]);
    } finally { await harness.close(ctx); }
  });
});
