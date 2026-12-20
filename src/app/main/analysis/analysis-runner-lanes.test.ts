import { openAnalysisHarness, fixturePage } from "../test-support/analysis.js";
import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { AnalysisManifestDoc, PageAnalysisDoc, PageAttemptDocFamily, RunStateDocToken } from "./analysis-docs.js";
import { attemptDocKey, pageDocKey, pageKeyFor } from "./run-manifest.js";
import { AnalysisRunner, type RunProgress } from "./analysis-runner.js";
import { AnalyzePageTask, initialPage, writePage, type PageTaskDeps } from "./page-task.js";
import { trackTempDir } from "../test-support/temp-dirs.js";
import { createFormatterTask, FormatterTask } from "../voice/formatter-task.js";
import { createGraderTask, GraderTask } from "../grading/grade-task.js";
import { appPaths } from "../paths.js";
import { openSessionLog } from "./session-log.js";
import { log } from "../logger.js";
import { ctx, openRun, heldEndpoint, inputFor } from "../test-support/runner-fixture.js";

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
      harness = await openAnalysisHarness(f.dbPath, AnalysisRunner.registry());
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
      const q1 = initialPage(fixturePage(input.runId, "question", 1), 1);
      await writePage(tx, { ...q1, committedAt: 1, error: { code: "page_failed", message: "synthetic failure" } });
      for (const [slot, n] of [["question", 2], ["scheme", 1]] as const) await tx.createTask(AnalyzePageTask,
        fixturePage(input.runId, slot, n), { ownership: { kind: "conversation" }, conversationId: f.conversationId });
      const options = { ownership: { kind: "conversation" } as const, conversationId: f.conversationId, abandonOnRestart: true as const };
      const formatter = await tx.createTask(FormatterTask, { runId: input.runId, unitId: "1(a)", draftId: "old", requestId: "old", ownerEpoch: "old", policyDigest: "old" }, options);
      const grader = await tx.createTask(GraderTask, { runId: input.runId, unitId: "1(a)", answerRevision: 1, gradingInputDigest: "old", epoch: "old", attemptId: "old" }, options);
      return { formatter, grader };
    }, ctx);
    await f.close();
    const harness = await openAnalysisHarness(f.dbPath, registry);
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
    const harness = await openAnalysisHarness(f.dbPath, AnalysisRunner.registry());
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
