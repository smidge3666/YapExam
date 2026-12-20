import { copyFile, mkdir, open, type FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { AnalysisManifestDoc } from "./analysis-docs.js";
import { SUBJECT, SESSION, RUN, startCountingEndpoint, deps, openSession, installHandlers, seedCommittedPage, seedPartialRun, blankRaster } from "../test-support/analysis-ipc-fixture.js";

describe("Gate 4 — the channels it adds are REGISTERED, not just declared", () => {
  it("registers every channel the renderer may invoke for scope, estimate and the overlay", async () => {
    const endpoint = await startCountingEndpoint();
    try {
      const { service, paths } = await openSession();
      const ipc = installHandlers(service, paths, endpoint);
      // `analysis:unit` was allowlisted and unregistered at Gate 3c round 1. Asserting the
      // registration set is the only way a missing handler fails here rather than in the app.
      expect(ipc.channels).toEqual(expect.arrayContaining([
        "analysis:state",
        "analysis:start",
        "analysis:stop",
        "analysis:retryPage",
        "analysis:retryFailed",
        "analysis:retryStructure",
        "analysis:page",
        "analysis:unit",
        "analysis:units",
        "analysis:removeUnit",
        "analysis:estimate",
        "analysis:submitBitmap",
        "analysis:closeHarness",
      ]));
      const analysisChannels = ipc.channels.filter((channel) => channel.startsWith("analysis:"));
      expect(analysisChannels).toHaveLength(13);
      await expect(ipc.invoke("analysis:retryStructure", { subjectId: SUBJECT, sessionId: SESSION, runId: RUN })).rejects.toThrow(/Invalid structuring retry/);
      expect(analysisChannels).not.toContain("analysis:rerun");
    } finally {
      await endpoint.close();
    }
  });
});

describe("admission and departure", () => {
  it.each(["question", "scheme"] as const)("preserves the run and saved scope if the %s digest hits unreadable scan data", async slot => {
    const endpoint = await startCountingEndpoint();
    const f = await openSession(1);
    try {
      const path = join(f.dir, `${slot}.pdf`);
      await copyFile("fixtures/40-scan.pdf", path);
      const harness = await seedCommittedPage(f.service, { pageNumber: 1, box: { x: 10, y: 20, width: 30, height: 40 } });
      f.service.beginAgentLogVisit(SUBJECT, SESSION, 1)();
      await f.service.setPageRanges(SUBJECT, SESSION, { question: null, scheme: null });
      const before = await harness.snapshot(AnalysisManifestDoc, BACKGROUND_CONTEXT);
      const admit = vi.spyOn(f.service, "startAdmitted");
      const saveRanges = vi.spyOn(f.service, "setPageRanges");
      const requested: string[] = [];
      const ipc = installHandlers(f.service, f.paths, endpoint);
      blankRaster(f, requested);
      const start = () => ipc.invoke("analysis:start", {
        subjectId: SUBJECT, sessionId: SESSION, questionPageRange: "1", schemePageRange: "1",
        questionPageCount: slot === "question" ? 40 : 1, schemePageCount: slot === "scheme" ? 40 : 1,
      });

      // PDF.js can count the scan without touching this byte. The sequential hash cannot.
      const probe = await open(path, "r");
      const prototype: FileHandle = Object.getPrototypeOf(probe);
      await probe.close();
      const original = prototype.read;
      const positions = new WeakMap<FileHandle, number>();
      const badByte = 16 * 1024 * 1024;
      const read = vi.spyOn(prototype, "read").mockImplementation(function (this: FileHandle, ...args: unknown[]) {
        const [, , length, position] = args;
        const offset = typeof position === "number" ? position : positions.get(this) ?? 0;
        if (typeof length === "number" && offset <= badByte && offset + length > badByte)
          return Promise.reject(new Error(`I/O failure reading ${path}`));
        return Reflect.apply(original, this, args).then((result: Awaited<ReturnType<FileHandle["read"]>>) => {
          if (position == null) positions.set(this, offset + result.bytesRead);
          return result;
        });
      });
      try {
        const label = slot === "question" ? "Question paper" : "Answer scheme";
        await expect(start()).rejects.toMatchObject({
          code: "E_INVALID", message: `${label}: could not verify the entire PDF.`, detail: null,
        });
      } finally { read.mockRestore(); }
      expect(admit).not.toHaveBeenCalled();
      expect(saveRanges).not.toHaveBeenCalled();
      expect(await harness.snapshot(AnalysisManifestDoc, BACKGROUND_CONTEXT)).toEqual(before);
      expect(requested).toEqual([]);
      expect(endpoint.calls).toEqual([]);

      await expect(start()).resolves.toMatchObject({ status: "running" });
      await f.service.runnerForTest(SUBJECT, SESSION)!.waitForIdle();
      expect(admit).toHaveBeenCalledTimes(1);
      expect(requested.sort()).toEqual(["q:01", "s:01"]);
      expect(await f.service.manifest(SUBJECT, SESSION)).toMatchObject({
        questionSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
        schemeSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
        pageRanges: { question: "1", scheme: "1" },
      });
      expect(endpoint.calls).toEqual([]);
    } finally { await f.service.closeAll(); await endpoint.close(); }
  });

  it.each(["finish", "reenter", "stop"] as const)("detached pending Retry can %s without losing the active Harness", async action => {
    const endpoint = await startCountingEndpoint();
    const f = await openSession();
    const ids = { subjectId: SUBJECT, sessionId: SESSION, runId: RUN };
    let enter!: () => void, release!: () => void;
    const entered = new Promise<void>(resolve => { enter = resolve; });
    const finish = new Promise<void>(resolve => { release = resolve; });
    let retry: Promise<unknown> | undefined;
    try {
      await seedPartialRun(f);
      const ipc = installHandlers(f.service, f.paths, endpoint, async () => { enter(); await finish; return null; });
      f.service.beginAgentLogVisit(SUBJECT, SESSION, 1)();
      const requested: string[] = [];
      blankRaster(f, requested);
      retry = ipc.invoke("analysis:retryFailed", ids);
      void retry.catch(() => {});
      await entered;
      expect(await ipc.invoke("analysis:closeHarness", { ...ids, keepActiveAnalysis: true })).toEqual({ closed: false, analysisActive: true });
      expect(f.service.isForeground(SUBJECT, SESSION)).toBe(false);
      expect(f.service.isOpen(SUBJECT, SESSION)).toBe(true);
      if (action === "reenter") f.service.beginAgentLogVisit(SUBJECT, SESSION, 1)();
      if (action === "stop") await ipc.invoke("analysis:stop", ids);
      release();
      expect(await retry).toEqual({ runId: RUN, status: action === "stop" ? "stopped" : "complete" });
      // Join the lifecycle queue behind the settlement cleanup.
      await f.service.withLifecycle(SUBJECT, SESSION, async () => {});
      expect(f.service.isOpen(SUBJECT, SESSION)).toBe(action === "reenter");
      expect(requested.sort()).toEqual(action === "stop" ? [] : ["q:02", "s:01"]);
      expect(endpoint.calls).toHaveLength(0);
      expect(await ipc.invoke("analysis:state", { ...ids, background: true })).toMatchObject({ runId: RUN, status: action === "stop" ? "stopped" : "complete" });
      expect(f.service.isOpen(SUBJECT, SESSION)).toBe(action === "reenter");
    } finally { release(); await retry?.catch(() => {}); await f.service.close(SUBJECT, SESSION); await endpoint.close(); }
  });

  it("keeps a detached Start running while a second paper opens, then releases its idle Harness", async () => {
    const endpoint = await startCountingEndpoint();
    const f = await openSession();
    const ids = { subjectId: SUBJECT, sessionId: SESSION };
    const second = { subjectId: SUBJECT, sessionId: "e".repeat(32) };
    let release!: () => void;
    const finish = new Promise<void>(resolve => { release = resolve; });
    try {
      await seedPartialRun(f, true);
      const ipc = installHandlers(f.service, f.paths, endpoint);
      f.service.beginAgentLogVisit(SUBJECT, SESSION, 1)();
      const requested: string[] = [];
      f.service.setPageRequester(req => {
        requested.push(req.pageKey);
        void finish.then(() => f.service.submitBitmap({ ...req, senderId: 1, kind: "blank", pixelWidth: 1200, pixelHeight: 1600 })).catch(() => {});
        return 1;
      });
      await ipc.invoke("analysis:start", { ...ids, questionPageRange: null, schemePageRange: null, questionPageCount: 3, schemePageCount: 3 });
      const runner = f.service.runnerForTest(SUBJECT, SESSION)!;
      expect(await ipc.invoke("analysis:closeHarness", { ...ids, keepActiveAnalysis: true })).toEqual({ closed: false, analysisActive: true });
      expect(runner.isStopping).toBe(false);
      await mkdir(join(f.paths.subjectsDir, SUBJECT, "sessions", second.sessionId), { recursive: true });
      await f.service.open({ ...second, deps: deps(), resolveTarget: deps().resolveTarget, resolveApiKey: async () => null });
      f.service.beginAgentLogVisit(SUBJECT, second.sessionId, 1)();
      expect(f.service.openCount).toBe(2);
      release();
      await runner.waitForIdle();
      await vi.waitFor(() => expect(f.service.isOpen(SUBJECT, SESSION)).toBe(false));
      expect(f.service.isOpen(SUBJECT, second.sessionId)).toBe(true);
      expect(requested.sort()).toEqual(["q:03", "s:02", "s:03"]);
      expect(endpoint.calls).toHaveLength(0);
    } finally { release(); await f.service.closeAll(); await endpoint.close(); }
  });

  it("checks departure without stopping a claimed run or opening a closed session", async () => {
    const { service, paths } = await openSession();
    const ipc = installHandlers(service, paths, { baseUrl: "http://127.0.0.1:1" });
    const ids = { subjectId: SUBJECT, sessionId: SESSION };
    const runner = service.runnerForTest(SUBJECT, SESSION)!;
    const claim = runner.claim(RUN);
    try {
      expect(await ipc.invoke("analysis:closeHarness", { ...ids, checkOnly: true })).toEqual({ closed: false, analysisActive: true });
      expect(runner.isRunning).toBe(true);
      expect(runner.isStopping).toBe(false);
      expect(service.openCount).toBe(1);
    } finally { runner.abandon(claim); }
    expect(await ipc.invoke("analysis:closeHarness", { ...ids, checkOnly: true })).toEqual({ closed: false, analysisActive: false });
    await ipc.invoke("analysis:closeHarness", ids);
    expect(await ipc.invoke("analysis:closeHarness", { ...ids, checkOnly: true })).toEqual({ closed: false, analysisActive: false });
    expect(service.openCount).toBe(0);
  });
});
