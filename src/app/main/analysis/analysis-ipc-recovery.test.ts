import { open, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { sha256File } from "../fs.js";
import { StructureCallFault } from "./paper-structure-caller.js";
import { AnalysisManifestDoc, PageAnalysisDoc, RunStateDocToken } from "./analysis-docs.js";
import { pageDocKey } from "./run-manifest.js";
import { SUBJECT, SESSION, RUN, startCountingEndpoint, deps, minimalPdf, openSession, installHandlers, seedCommittedPage, seedPartialRun, blankRaster } from "../test-support/analysis-ipc-fixture.js";

describe("main-owned failed-page retry IPC", () => {
  const ids = { subjectId: SUBJECT, sessionId: SESSION, runId: RUN };
  it("one invocation repairs only failed pages, returns the existing run, and rejects old identities", async () => {
    const endpoint = await startCountingEndpoint();
    const f = await openSession();
    try {
      await seedPartialRun(f);
      const ipc = installHandlers(f.service, f.paths, endpoint);
      const requested: string[] = [];
      blankRaster(f, requested);
      await expect(ipc.invoke("analysis:retryFailed", { ...ids, runId: "old", pageKey: "q:02" })).rejects.toThrow(/no longer current/);
      expect(requested).toHaveLength(0);
      expect(await ipc.invoke("analysis:retryFailed", ids)).toEqual({ runId: RUN, status: "complete" });
      expect(requested.sort()).toEqual(["q:02", "s:01"]);
      expect(await ipc.invoke("analysis:state", ids)).toMatchObject({ runId: RUN, pagesTotal: 3, pagesDone: 3, pagesFailed: 0 });
      expect(endpoint.calls).toHaveLength(0);
    } finally { await f.service.close(SUBJECT, SESSION); await endpoint.close(); }
  });

  it.each(["stop", "close"] as const)("latches %s while IPC retry is held before the runner claim", async action => {
    const endpoint = await startCountingEndpoint();
    const f = await openSession();
    let enter!: () => void, release!: () => void;
    const entered = new Promise<void>(resolve => { enter = resolve; });
    const finish = new Promise<void>(resolve => { release = resolve; });
    let pending: Promise<unknown> | undefined, closing: Promise<unknown> | undefined;
    try {
      await seedPartialRun(f);
      const ipc = installHandlers(f.service, f.paths, endpoint, async () => { enter(); await finish; return null; });
      const requested: string[] = [];
      blankRaster(f, requested);
      pending = ipc.invoke("analysis:retryFailed", ids);
      void pending.catch(() => {});
      await entered;
      expect(f.service.hasActiveAnalysis(SUBJECT, SESSION)).toBe(false);
      expect(await ipc.invoke("analysis:closeHarness", { ...ids, checkOnly: true })).toEqual({ closed: false, analysisActive: true });
      await expect(ipc.invoke("analysis:retryFailed", ids)).rejects.toThrow(/already in progress/);
      await expect(ipc.invoke("analysis:retryPage", { ...ids, pageKey: "q:02" })).rejects.toThrow(/already in progress/);
      if (action === "stop") expect(await ipc.invoke("analysis:stop", ids)).toEqual({ stopping: true });
      else closing = ipc.invoke("analysis:closeHarness", ids);
      release();
      expect(await pending).toEqual({ runId: RUN, status: "stopped" });
      if (closing) expect(await closing).toEqual({ closed: true });
      expect(requested).toHaveLength(0);
      expect(endpoint.calls).toHaveLength(0);
      if (action === "stop") expect(await ipc.invoke("analysis:state", ids)).toMatchObject({ runId: RUN, status: "stopped", pagesFailed: 2 });
      else expect(f.service.isOpen(SUBJECT, SESSION)).toBe(false);
    } finally { release(); await pending?.catch(() => {}); await closing?.catch(() => {}); await f.service.close(SUBJECT, SESSION); await endpoint.close(); }
  });

  it("refuses an explicit type change before altering a resumed run or its saved scope", async () => {
    const endpoint = await startCountingEndpoint();
    const f = await openSession();
    try {
      await seedPartialRun(f, true);
      const harness = await f.service.harnessForTest(SUBJECT, SESSION);
      await harness.commit(async tx => { (await tx.doc(AnalysisManifestDoc)).paperType = "objective"; }, BACKGROUND_CONTEXT);
      f.service.beginAgentLogVisit(SUBJECT, SESSION, 1)();
      const before = await f.service.manifest(SUBJECT, SESSION);
      const ipc = installHandlers(f.service, f.paths, endpoint);
      const ranges = vi.spyOn(f.service, "setPageRanges");
      await expect(ipc.invoke("analysis:start", { ...ids, questionPageRange: null, schemePageRange: null,
        questionPageCount: 3, schemePageCount: 3, paperType: "subjective" })).rejects.toThrow(/paper type changed/);
      expect(ranges).not.toHaveBeenCalled();
      expect(await f.service.manifest(SUBJECT, SESSION)).toEqual(before);
      expect(endpoint.calls).toHaveLength(0);
    } finally { await f.service.close(SUBJECT, SESSION); await endpoint.close(); }
  });

  it("Continue for an incomplete complete_with_failures run preserves identity and skips failed pages", async () => {
    const endpoint = await startCountingEndpoint();
    const f = await openSession();
    try {
      await seedPartialRun(f, true);
      const ipc = installHandlers(f.service, f.paths, endpoint);
      expect(await ipc.invoke("analysis:state", ids)).toMatchObject({
        runId: RUN, pageStates: [
          { pageKey: "q:01", slot: "question", pageNumber: 1, status: "committed" },
          { pageKey: "q:02", slot: "question", pageNumber: 2, status: "failed" },
          { pageKey: "q:03", slot: "question", pageNumber: 3, status: "pending" },
          { pageKey: "s:01", slot: "scheme", pageNumber: 1, status: "failed" },
          { pageKey: "s:02", slot: "scheme", pageNumber: 2, status: "pending" },
          { pageKey: "s:03", slot: "scheme", pageNumber: 3, status: "pending" },
        ],
      });
      const requested: string[] = [];
      blankRaster(f, requested);
      expect(await ipc.invoke("analysis:start", { ...ids, questionPageRange: null, schemePageRange: null, questionPageCount: 3, schemePageCount: 3 })).toMatchObject({ runId: RUN });
      await f.service.runnerForTest(SUBJECT, SESSION)?.waitForIdle();
      expect(requested.sort()).toEqual(["q:03", "s:02", "s:03"]);
      expect(await ipc.invoke("analysis:state", ids)).toMatchObject({ runId: RUN, status: "complete_with_failures", pagesDone: 6, pagesTotal: 6, pagesFailed: 2 });
      expect(await ipc.invoke("analysis:state", ids)).toMatchObject({
        pageStates: [
          { pageKey: "q:01", status: "committed" }, { pageKey: "q:02", status: "failed" },
          { pageKey: "q:03", status: "committed" }, { pageKey: "s:01", status: "failed" },
          { pageKey: "s:02", status: "committed" }, { pageKey: "s:03", status: "committed" },
        ], activePageKeys: { question: null, scheme: null },
      });
      expect(endpoint.calls).toHaveLength(0);
    } finally { await f.service.close(SUBJECT, SESSION); await endpoint.close(); }
  });

  it("Continue starts a fresh run when every attempted page in the prior run failed", async () => {
    const endpoint = await startCountingEndpoint();
    const f = await openSession();
    try {
      await seedPartialRun(f, true);
      const harness = await f.service.harnessForTest(SUBJECT, SESSION);
      const conversationId = await f.service.conversationIdForTest(SUBJECT, SESSION);
      await harness.commit(async tx => {
        (await tx.doc(PageAnalysisDoc, pageDocKey(RUN, "q:01"), "q:01")).status = "failed";
        const run = await tx.doc(RunStateDocToken, conversationId);
        run.pagesDone = 3;
        run.pagesFailed = 3;
      }, BACKGROUND_CONTEXT);
      const ipc = installHandlers(f.service, f.paths, endpoint);
      const requested: string[] = [];
      blankRaster(f, requested);
      const started = await ipc.invoke<{ runId: string }>("analysis:start", { ...ids, questionPageRange: null, schemePageRange: null, questionPageCount: 3, schemePageCount: 3 });
      expect(started.runId).not.toBe(RUN);
      await f.service.runnerForTest(SUBJECT, SESSION)?.waitForIdle();
      expect(requested.sort()).toEqual(["q:01", "q:02", "q:03", "s:01", "s:02", "s:03"]);
      expect(await ipc.invoke("analysis:state", ids)).toMatchObject({ runId: started.runId, status: "complete", pagesDone: 6, pagesTotal: 6, pagesFailed: 0 });
    } finally { await f.service.close(SUBJECT, SESSION); await endpoint.close(); }
  });

  it("Continue preserves the run when a failed page recorded an uncertain plan_interrupted receipt", async () => {
    const endpoint = await startCountingEndpoint();
    const f = await openSession();
    try {
      await seedPartialRun(f, true);
      const harness = await f.service.harnessForTest(SUBJECT, SESSION);
      const conversationId = await f.service.conversationIdForTest(SUBJECT, SESSION);
      await harness.commit(async tx => {
        const q1 = await tx.doc(PageAnalysisDoc, pageDocKey(RUN, "q:01"), "q:01");
        q1.status = "failed";
        q1.error = { code: "plan_interrupted", message: "Interrupted dispatch" };
        const run = await tx.doc(RunStateDocToken, conversationId);
        run.pagesDone = 3;
        run.pagesFailed = 3;
      }, BACKGROUND_CONTEXT);
      const ipc = installHandlers(f.service, f.paths, endpoint);
      const requested: string[] = [];
      blankRaster(f, requested);
      const started = await ipc.invoke<{ runId: string }>("analysis:start", { ...ids, questionPageRange: null, schemePageRange: null, questionPageCount: 3, schemePageCount: 3 });
      expect(started.runId).toBe(RUN);
      await f.service.runnerForTest(SUBJECT, SESSION)?.waitForIdle();
      expect(requested.sort()).toEqual(["q:03", "s:02", "s:03"]);
    } finally { await f.service.close(SUBJECT, SESSION); await endpoint.close(); }
  });
});

describe("Gate 5 — recovered idle state is resumable without changing durable evidence", () => {
  it.each(["running", "stopping"] as const)("projects persisted %s as stopped after a read-only reopen", async (persisted) => {
    const endpoint = await startCountingEndpoint();
    const f = await openSession();
    try {
      const harness = await seedCommittedPage(f.service, { pageNumber: 1, box: { x: 10, y: 20, width: 30, height: 40 } });
      const conversationId = await f.service.conversationIdForTest(SUBJECT, SESSION);
      const questionSha256 = await sha256File(join(f.dir, "question.pdf"));
      const schemeSha256 = await sha256File(join(f.dir, "scheme.pdf"));
      await harness.commit(async (tx) => {
        const manifest = await tx.doc(AnalysisManifestDoc);
        manifest.status = persisted;
        manifest.questionSha256 = questionSha256;
        manifest.schemeSha256 = schemeSha256;
        const run = await tx.doc(RunStateDocToken, conversationId);
        run.status = persisted;
        run.pageKeys = ["q:01", "q:02", "s:01"];
        run.pagesTotal = 3;
        run.modelCalls = 1;
        run.finishedAt = null;
      }, BACKGROUND_CONTEXT);
      const pageBefore = await harness.snapshot(PageAnalysisDoc, pageDocKey(RUN, "q:01"), BACKGROUND_CONTEXT);
      await f.service.close(SUBJECT, SESSION);
      await f.service.ensureOpenForRead(SUBJECT, SESSION);
      const ipc = installHandlers(f.service, f.paths, endpoint);
      for (let i = 0; i < 2; i += 1) {
        expect(await ipc.invoke("analysis:state", { subjectId: SUBJECT, sessionId: SESSION })).toMatchObject({
          status: "stopped", runId: RUN, pagesTotal: 3, pagesDone: 1, pagesFailed: 0, modelCalls: 1, stale: false,
        });
      }
      expect(await f.service.manifest(SUBJECT, SESSION)).toMatchObject({ status: persisted, runId: RUN, questionSha256, schemeSha256 });
      const reopened = await f.service.harnessForTest(SUBJECT, SESSION);
      expect(await reopened.snapshot(RunStateDocToken, conversationId, BACKGROUND_CONTEXT)).toMatchObject({ status: persisted, pagesDone: 1, finishedAt: null });
      expect(await reopened.snapshot(PageAnalysisDoc, pageDocKey(RUN, "q:01"), BACKGROUND_CONTEXT)).toEqual(pageBefore);
      expect(endpoint.calls).toHaveLength(0);
      // Changed inputs must never gain a Continue path merely because the process is idle.
      await writeFile(join(f.dir, "scheme.pdf"), minimalPdf(2));
      expect(await ipc.invoke("analysis:state", { subjectId: SUBJECT, sessionId: SESSION })).toMatchObject({ status: "stale", runId: RUN, stale: true, pageStates: [], activePageKeys: { question: null, scheme: null } });
      expect(endpoint.calls).toHaveLength(0);
    } finally { await f.service.close(SUBJECT, SESSION); await endpoint.close(); }
  });

  it("normal Start preflight reuses a recovered stopping run instead of minting a new analysis", async () => {
    const endpoint = await startCountingEndpoint();
    const f = await openSession(1);
    try {
      const harness = await seedCommittedPage(f.service, { pageNumber: 1, box: { x: 10, y: 20, width: 30, height: 40 } });
      const conversationId = await f.service.conversationIdForTest(SUBJECT, SESSION);
      await harness.commit(async (tx) => {
        const manifest = await tx.doc(AnalysisManifestDoc);
        manifest.status = "stopping";
        manifest.questionSha256 = await sha256File(join(f.dir, "question.pdf"));
        manifest.schemeSha256 = await sha256File(join(f.dir, "scheme.pdf"));
        const run = await tx.doc(RunStateDocToken, conversationId);
        run.status = "stopping";
        run.pageKeys = ["q:01", "s:01"];
        run.pagesTotal = 2;
        run.finishedAt = null;
      }, BACKGROUND_CONTEXT);
      await f.service.close(SUBJECT, SESSION);
      await f.service.ensureOpenForRead(SUBJECT, SESSION);
      const ipc = installHandlers(f.service, f.paths, endpoint);
      expect(await ipc.invoke("analysis:state", { subjectId: SUBJECT, sessionId: SESSION })).toMatchObject({ status: "stopped", runId: RUN });
      expect(await ipc.invoke("analysis:start", { subjectId: SUBJECT, sessionId: SESSION, questionPageRange: null, schemePageRange: null, questionPageCount: 1, schemePageCount: 1 })).toMatchObject({ runId: RUN });
      expect(endpoint.calls).toHaveLength(0);
    } finally { await f.service.close(SUBJECT, SESSION); await endpoint.close(); }
  });

  it("a route admission refusal queues no pages and leaves no new run, including on Retry", async () => {
    const endpoint = await startCountingEndpoint();
    const f = await openSession(1);
    try {
      f.service.beginAgentLogVisit(SUBJECT, SESSION, 1)();
      let requested = 0;
      f.service.setPageRequester(() => { requested++; return 1; });
      const ipc = installHandlers(f.service, f.paths, endpoint, undefined, async () => { throw Error("Renew in the normal app"); });
      const ids = { subjectId: SUBJECT, sessionId: SESSION };
      const before = await f.service.manifest(SUBJECT, SESSION);
      await expect(ipc.invoke("analysis:start", { ...ids, questionPageRange: null, schemePageRange: null, questionPageCount: 1, schemePageCount: 1 })).rejects.toThrow("Renew");
      await expect(ipc.invoke("analysis:retryFailed", { ...ids, runId: RUN })).rejects.toThrow("Renew");
      expect(await f.service.manifest(SUBJECT, SESSION)).toEqual(before);
      expect(requested).toBe(0);
      expect(endpoint.calls).toHaveLength(0);
    } finally { await f.service.close(SUBJECT, SESSION); await endpoint.close(); }
  });

  it("returns a Formatter preparation refusal through Start IPC before any page request", async () => {
    const endpoint = await startCountingEndpoint();
    const f = await openSession(1);
    try {
      f.service.beginAgentLogVisit(SUBJECT, SESSION, 1)();
      const requested: string[] = [];
      blankRaster(f, requested);
      const ipc = installHandlers(f.service, f.paths, endpoint, undefined, undefined, async () => { throw new StructureCallFault("prompt"); });
      await expect(ipc.invoke("analysis:start", { subjectId: SUBJECT, sessionId: SESSION, questionPageRange: null, schemePageRange: null, questionPageCount: 1, schemePageCount: 1 }))
        .rejects.toMatchObject({ code: "E_INVALID", message: expect.stringContaining("Formatter paper-structure prompt") });
      expect(requested).toEqual([]);
      expect(endpoint.calls).toHaveLength(0);
      expect(await f.service.manifest(SUBJECT, SESSION)).toMatchObject({ runId: null, status: "not_started" });
      expect(f.service.hasActiveAnalysis(SUBJECT, SESSION)).toBe(false);
    } finally { await f.service.close(SUBJECT, SESSION); await endpoint.close(); }
  });

  it("latches Stop during Start preflight before either lane can admit a page", async () => {
    const endpoint = await startCountingEndpoint();
    const f = await openSession(2);
    try {
      const ipc = installHandlers(f.service, f.paths, endpoint);
      let requested = 0;
      f.service.setPageRequester(() => { requested++; return 1; });
      const start = ipc.invoke("analysis:start", { subjectId: SUBJECT, sessionId: SESSION, questionPageRange: null, schemePageRange: null, questionPageCount: 2, schemePageCount: 2 });
      expect(await ipc.invoke("analysis:stop", { subjectId: SUBJECT, sessionId: SESSION })).toMatchObject({ stopping: true });
      await start;
      await f.service.runnerForTest(SUBJECT, SESSION)?.waitForIdle();
      expect(await ipc.invoke("analysis:state", { subjectId: SUBJECT, sessionId: SESSION })).toMatchObject({ status: "stopped", pagesDone: 0, pagesTotal: 4 });
      expect(requested).toBe(0);
      expect(endpoint.calls).toHaveLength(0);
    } finally { await f.service.close(SUBJECT, SESSION); await endpoint.close(); }
  });

  it.each(["active", "idle"] as const)("re-reads if an %s run completes during a state read, including an idle-to-idle admission cycle", async (initial) => {
    const f = await openSession(1);
    let taskEntered!: () => void, taskRelease!: () => void;
    let readEntered!: () => void, readRelease!: () => void;
    const taskReady = new Promise<void>((resolve) => { taskEntered = resolve; });
    const taskFinish = new Promise<void>((resolve) => { taskRelease = resolve; });
    const readReady = new Promise<void>((resolve) => { readEntered = resolve; });
    const readFinish = new Promise<void>((resolve) => { readRelease = resolve; });
    let running: Promise<unknown> | undefined, reading: Promise<unknown> | undefined;
    const originalStaleness = f.service.staleness.bind(f.service);
    let restoreStaleness = () => {};
    try {
      const questionSha256 = await sha256File(join(f.dir, "question.pdf"));
      const schemeSha256 = await sha256File(join(f.dir, "scheme.pdf"));
      await f.service.open({ subjectId: SUBJECT, sessionId: SESSION,
        deps: deps(),
        resolveTarget: deps().resolveTarget, resolveApiKey: async () => null });
      const start = () => f.service.start({ subjectId: SUBJECT, sessionId: SESSION, runId: RUN, questionPages: [1], schemePages: [], questionSha256, schemeSha256, pageRanges: { question: null, scheme: null } });
      f.service.setPageRequester(req => { taskEntered(); void taskFinish.then(() => f.service.failPageRender(SUBJECT, SESSION, req.pageKey, "render failed", 1, req)); return 1; });
      if (initial === "idle") {
        const harness = await f.service.harnessForTest(SUBJECT, SESSION);
        const conversationId = await f.service.conversationIdForTest(SUBJECT, SESSION);
        await harness.commit(async (tx) => {
          const manifest = await tx.doc(AnalysisManifestDoc);
          manifest.runId = "run-before-admission";
          manifest.status = "running";
          manifest.questionSha256 = questionSha256;
          manifest.schemeSha256 = schemeSha256;
          const run = await tx.doc(RunStateDocToken, conversationId);
          run.runId = "run-before-admission";
          run.status = "running";
          run.pageKeys = ["q:01"];
          run.pagesTotal = 1;
        }, BACKGROUND_CONTEXT);
      } else {
        running = start();
        await taskReady;
      }
      const spy = vi.spyOn(f.service, "staleness").mockImplementationOnce(async (...args) => {
        readEntered(); await readFinish; return originalStaleness(...args);
      });
      restoreStaleness = () => { spy.mockRestore(); };
      reading = f.service.state(SUBJECT, SESSION);
      await readReady; // manifest/run snapshots still say running; hold the later await
      if (initial === "idle") { running = start(); await taskReady; }
      taskRelease();
      const finished = await running as { status: string; pagesDone: number };
      expect(finished.status).toBe("complete_with_failures"); // injected extraction failure, no model call
      expect(await f.service.manifest(SUBJECT, SESSION)).toMatchObject({ runId: RUN, status: finished.status });
      readRelease();
      expect(await reading).toMatchObject({ status: finished.status, runId: RUN, pagesDone: finished.pagesDone });
      // A transient stopped result would expose unconfirmed Continue for terminal work.
      expect(await reading).not.toMatchObject({ status: "stopped" });
    } finally {
      taskRelease(); readRelease();
      await running; await reading;
      restoreStaleness();
      await f.service.close(SUBJECT, SESSION);
    }
  });

  it("keeps a current runner claim in progress rather than presenting Continue", async () => {
    const f = await openSession();
    let entered!: () => void, release!: () => void;
    const ready = new Promise<void>((resolve) => { entered = resolve; });
    const finish = new Promise<void>((resolve) => { release = resolve; });
    let running: Promise<unknown> | undefined;
    try {
      await f.service.open({ subjectId: SUBJECT, sessionId: SESSION,
        deps: deps(),
        resolveTarget: deps().resolveTarget, resolveApiKey: async () => null });
      f.service.setPageRequester(req => { entered(); void finish.then(() => f.service.failPageRender(SUBJECT, SESSION, req.pageKey, "render failed", 1, req)); return 1; });
      running = f.service.start({ subjectId: SUBJECT, sessionId: SESSION, runId: RUN, questionPages: [1], schemePages: [],
        questionSha256: await sha256File(join(f.dir, "question.pdf")), schemeSha256: await sha256File(join(f.dir, "scheme.pdf")),
        pageRanges: { question: null, scheme: null } });
      await ready;
      expect(await f.service.state(SUBJECT, SESSION)).toMatchObject({ status: "running", runId: RUN });
      f.service.stop(SUBJECT, SESSION);
      expect(await f.service.state(SUBJECT, SESSION)).toMatchObject({ status: "stopping", runId: RUN });
    } finally { release(); await f.service.close(SUBJECT, SESSION); await running; }
  });
});
