import { openAnalysisHarness } from "../test-support/analysis.js";
import { describe, expect, it, vi } from "vitest";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { AnalysisManifestDoc, PageAnalysisDoc } from "./analysis-docs.js";
import { pageDocKey, pageKeyFor } from "./run-manifest.js";
import { AnalysisRunner, type RunProgress } from "./analysis-runner.js";
import { AnalyzePageTask, type PageTaskDeps } from "./page-task.js";
import { ctx, PNG, openRun, heldEndpoint, inputFor, v4InputFor, heldV4Endpoint } from "../test-support/runner-fixture.js";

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

    const harness = await openAnalysisHarness(f.dbPath, AnalysisRunner.registry());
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

    const harness = await openAnalysisHarness(f.dbPath, AnalysisRunner.registry());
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
      const reopened = await openAnalysisHarness(f2.dbPath, AnalysisRunner.registry());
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
