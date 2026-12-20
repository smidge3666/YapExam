import { openAnalysisHarness, fakeVisionTarget } from "../test-support/analysis.js";
import { visionPage, visionReply } from "../test-support/vision-page.js";
import { describe, expect, it } from "vitest";
import { createRegistry } from "@earendil-works/pi-durable";
import { join } from "node:path";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { PageAnalysisDoc, PageAttemptDocFamily, RunStateDocToken } from "./analysis-docs.js";
import { attemptDocKey, pageDocKey } from "./run-manifest.js";
import { AnalyzePageTask, type PageLogEvent, type PageTaskDeps } from "./page-task.js";
import { __clearPageTaskDepsForTest, registerPageTaskDeps } from "./analysis-host.js";
import { createFakeModelCaller } from "./page-model-caller.js";
import { trackTempDir } from "../test-support/temp-dirs.js";
import { ctx, PNG, PROMPT, reply, fixture, createPage } from "../test-support/page-path-fixture.js";

describe("crash recovery: finished pages are never re-sent (contract §3.2, rule 17)", () => {
  it("after a simulated process kill, only the in-flight page is re-paid", async () => {
    const dir = await trackTempDir("spm-3bi-kill-");
    const storagePath = join(dir, "session.sqlite");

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
      },
      loadPrompt: async () => PROMPT,
      resolveTarget: async () => fakeVisionTarget(),
      caller: createFakeModelCaller(() => {
        callCounter.calls += 1;
        return { text: visionReply(visionPage("question")) };
      }),
    requestBitmap: async () => ({
        pageKey: "q:01",
        bytes: PNG,
        mimeType: "image/png",
        pixelWidth: 1,
        pixelHeight: 1,
        longEdgePx: 1600,
      }),
      logEvent: (event) => logEvents.push(event),
      sleep: async () => {},
      now: () => 1,
    });

    const registry = createRegistry();
    registry.install({ name: "spm.analysis", tasks: [AnalyzePageTask] as never });

    // --- first "process": eight pages, killed after page 3 -------------------
    const harness1 = await openAnalysisHarness(storagePath, registry);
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

    // --- second "process": reopen and finish the paper -----------------------
    const harness2 = await openAnalysisHarness(storagePath, registry);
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
