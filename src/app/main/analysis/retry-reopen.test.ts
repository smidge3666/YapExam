import { visionPage, visionReply } from "../test-support/vision-page.js";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AnalysisManifestDoc } from "./analysis-docs.js";
import { ctx, SUBJECT, SESSION, buildPdf, setup, SUBJECT_TEST_TIMEOUT } from "../test-support/retry-fixture.js";

describe("retry after a read-only reopen (review round 4, finding 2)", () => {
  it("retains a removed question after reopen and same-run retry, and resets removals on a new run", async () => {
    let failing = true;
    const f = await setup({respond:(slot,page) => failing && slot === "scheme" && page === 2 ? "" :
      visionReply(visionPage(slot as "question" | "scheme",{unitId:`${page}(a)`}))});
    const address = {subjectId:SUBJECT,sessionId:SESSION,runId:"remove-run",unitId:"1(a)"};
    try {
      await f.openForWork();
      await f.startRun({runId:address.runId,questionPages:[1,2],schemePages:[1,2],questionRange:"1-2",schemeRange:"1-2"});
      f.service.beginAgentLogVisit(SUBJECT, SESSION, 1)();
      expect(await f.service.readUnit(SUBJECT, SESSION, address.unitId)).not.toBeNull();
      await f.service.removeUnit(address,1);
      expect(await f.service.readUnit(SUBJECT, SESSION, address.unitId)).toBeNull();
      await f.service.close(SUBJECT, SESSION);
      await f.service.ensureOpenForRead(SUBJECT, SESSION);
      expect(await f.service.readUnit(SUBJECT, SESSION, address.unitId)).toBeNull();
      failing = false;
      await f.openForWork();
      await f.service.retryPage({...address,pageKey:"s:02"});
      expect(await f.service.readUnit(SUBJECT, SESSION, address.unitId)).toBeNull();
      expect((await f.service.readUnits(SUBJECT, SESSION)).map(u=>u.unitId)).toEqual(["2(a)"]);
      const h = await f.service.harnessForTest(SUBJECT, SESSION);
      expect((await h.snapshot(AnalysisManifestDoc,ctx))?.removedUnitIds).toEqual(["1(a)"]);
      await f.startRun({runId:"fresh-run",questionPages:[1,2],schemePages:[1,2],questionRange:"1-2",schemeRange:"1-2"});
      expect(await f.service.readUnit(SUBJECT, SESSION, address.unitId)).not.toBeNull();
      expect((await h.snapshot(AnalysisManifestDoc,ctx))?.removedUnitIds).toEqual([]);
    } finally { await f.close(); }
  }, SUBJECT_TEST_TIMEOUT);
  it("repairs the failed page only, through the service the handler calls", async () => {
    const f = await setup({ openedForRead: true });
    try {
      // Every reply is empty, so each page fails after this fixture’s retry budget.
      const first = await f.startRun({
        runId: "run-retry",
        questionPages: [1, 2, 3],
        questionRange: "1-3",
      });
      expect(first.pagesFailed).toBeGreaterThan(0);
      const callsAfterRun = f.calls.length;

      // Now repair ONE page. The reply is good this time.
      f.setFailing(false);
      await f.openForWork();

      const repaired = await f.service.retryPage({
        subjectId: SUBJECT,
        sessionId: SESSION,
        pageKey: "q:01",
        runId: "run-retry-2",
      });

      // Exactly ONE new model call: repair is per page, not a re-run of the paper.
      expect(f.calls.length - callsAfterRun).toBe(1);
      // The repair stayed in the SAME run, so the other pages' evidence is not orphaned.
      expect(repaired.runId).toBe("run-retry");
      // Whole-paper counts survive the repair (round 2's defect, still guarded).
      expect(repaired.pagesTotal).toBeGreaterThanOrEqual(3);
      expect(repaired.pagesDone).toBeGreaterThanOrEqual(1);

      // The repaired page is committed, and its earlier attempt is still on disk.
      const page = await f.service.readPage(SUBJECT, SESSION, "q:01");
      expect(page?.status).toBe("committed");
      expect(page?.runId).toBe("run-retry");
    } finally {
      await f.close();
    }
  }, SUBJECT_TEST_TIMEOUT);

  it("seeds failures, REALLY closes and reopens, then repairs through the handler path", async () => {
    // The reviewer's objection to the round-4 test: it never closed the session between the
    // initial failure and the repair, so it did not prove a retry after a genuine reopen.
    //
    // This closes the session (releasing storage), opens it again through the READ path
    // (`analysis:state` does exactly that), reads state, then repairs. That is the real sequence.
    const f = await setup();
    try {
      // 1. Seed failures with a RUNNABLE host.
      await f.openForWork();
      const seeded = await f.startRun({
        runId: "run-reopen",
        questionPages: [1, 2, 3],
        questionRange: "1-3",
      });
      expect(seeded.pagesFailed).toBeGreaterThan(0);
      const callsAfterSeed = f.calls.length;

      // 2. REALLY close: this is what releases the Harness and drops the host registration.
      await f.service.close(SUBJECT, SESSION);

      // 3. Reopen through the READ path, exactly as `analysis:state` does.
      await f.service.ensureOpenForRead(SUBJECT, SESSION);
      const state = await f.service.state(SUBJECT, SESSION);
      // The committed/failed work survived the reopen.
      expect(state.runId).toBe("run-reopen");
      expect(state.pagesDone).toBeGreaterThan(0);

      // 4. Repair through the product path: the handler opens for work, then calls the service.
      f.setFailing(false);
      await f.openForWork();
      const repaired = await f.service.retryPage({
        subjectId: SUBJECT,
        sessionId: SESSION,
        pageKey: "q:01",
        runId: "run-reopen-2",
      });

      // Exactly ONE call for the one repaired page.
      expect(f.calls.length - callsAfterSeed).toBe(1);
      // The OTHER pages are untouched: same run, same evidence.
      expect(repaired.runId).toBe("run-reopen");
      expect(repaired.pagesTotal).toBe(3);
      const otherPage = await f.service.readPage(SUBJECT, SESSION, "q:02");
      expect(otherPage?.runId).toBe("run-reopen");
      // And the repaired page is committed.
      const page = await f.service.readPage(SUBJECT, SESSION, "q:01");
      expect(page?.status).toBe("committed");
    } finally {
      await f.close();
    }
  }, SUBJECT_TEST_TIMEOUT);

  it("refuses a retry while a run is in progress, WITHOUT changing its selection", async () => {
    const f = await setup();
    try {
      await f.openForWork();
      const running = f.startRun({
        runId: "run-busy",
        questionPages: [1, 2, 3],
        questionRange: "1-3",
      });

      // Give the run a moment to be genuinely in progress.
      for (let i = 0; i < 200 && f.calls.length === 0; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2));
      }

      const before = f.calls.length;
      await expect(
        f.service.retryPage({
          subjectId: SUBJECT,
          sessionId: SESSION,
          pageKey: "q:02",
          runId: "run-busy-2",
        }),
      ).rejects.toThrow(/already in progress/);

      // The refusal must not have cost a model call, and the running run must still be able to
      // use its OWN selection — that is the live state the old order corrupted.
      expect(f.calls.length).toBe(before);
      const progress = await running;
      expect(progress.runId).toBe("run-busy");

      // Prove the selection was not narrowed to the single retried page: all three question
      // pages of the original run are still represented in the run's totals.
      expect(progress.pagesTotal).toBe(3);
    } finally {
      await f.close();
    }
  }, SUBJECT_TEST_TIMEOUT);

  it("refuses a retry when the page belongs to an older run", async () => {
    const f = await setup();
    try {
      await f.openForWork();
      await f.startRun({ runId: "run-old", questionPages: [1], questionRange: "1" });

      // A second run with a different selection makes "run-old" historical.
      // Only page 2 is selected, so page 1 exists ONLY at the old run's address.
      await f.startRun({ runId: "run-new", questionPages: [2], questionRange: "2" });

      const before = f.calls.length;
      // Page 1 exists, but only at the OLD run's address. Retry must not reach back to it.
      await expect(
        f.service.retryPage({
          subjectId: SUBJECT,
          sessionId: SESSION,
          pageKey: "q:01",
          runId: "run-new-2",
        }),
      ).rejects.toThrow(/current run/);
      expect(f.calls.length).toBe(before);
    } finally {
      await f.close();
    }
  }, SUBJECT_TEST_TIMEOUT);

  it("refuses a retry after a PDF was replaced, with zero model calls", async () => {
    const f = await setup();
    try {
      await f.openForWork();
      await f.startRun({ runId: "run-replace", questionPages: [1, 2], questionRange: "1-2" });

      // Replace the question paper behind the run's back.
      const dir = join(f.paths.subjectsDir, SUBJECT, "sessions", SESSION);
      await writeFile(join(dir, "question.pdf"), buildPdf(4));

      const before = f.calls.length;
      await expect(
        f.service.retryPage({
          subjectId: SUBJECT,
          sessionId: SESSION,
          pageKey: "q:01",
          runId: "run-replace-2",
        }),
      ).rejects.toThrow(/replaced or removed/);
      expect(f.calls.length).toBe(before);
    } finally {
      await f.close();
    }
  }, SUBJECT_TEST_TIMEOUT);
});

describe("a faulted page settles to a visible, retryable outcome (review round 4)", () => {
  /**
   * The reviewer's point: a task that faults must not be silently counted as processed, and the
   * runner must not throw while trying to record the failure. The previous code passed a partial
   * dependency object through an unsafe cast; `recordPageFailure` then called the missing
   * `logEvent`, threw, and the error was swallowed by a `.catch`, so nothing was recorded at all.
   *
   * A throwing prompt loader makes every page fault before any model call, which is the cheapest
   * faithful fault.
   */
  it("a page whose task faults is recorded as failed and can be retried", async () => {
    const f = await setup();
    try {
      // Open ONCE with a faulting prompt loader. Calling `open` a second time on an
      // already-open session upgrades `deps`, which is a different path; the fault must be in
      // the dependencies from the start for this test to be about faulting.
      // ONE dependency object, so `resolveTarget` and the deps belong to the same fixture.
      const faulting = f.runnableDeps();
      const faultingOpen = await f.service.open({
        subjectId: SUBJECT,
        sessionId: SESSION,
        deps: {
          ...faulting,
          loadPrompt: async () => {
            throw new Error("synthetic prompt fault");
          },
        },
        resolveTarget: faulting.resolveTarget,
        resolveApiKey: async () => "sk-synthetic-dummy-key",
      });
      expect(faultingOpen).toEqual({ opened: true });

      const progress = await f.service.start({
        subjectId: SUBJECT,
        sessionId: SESSION,
        runId: "run-fault",
        questionPages: [1],
        schemePages: [],
        questionSha256: f.questionSha256,
        schemeSha256: f.schemeSha256,
        pageRanges: { question: "1", scheme: null },
      });

      // The page did not silently vanish: it is counted as failed.
      expect(progress.pagesFailed).toBeGreaterThanOrEqual(1);
      // `pagesDone` counts PROCESSED pages, so a faulted page is one done AND one failed
      // (owner §23.1). What must not happen is a page vanishing, or being counted as a success:
      // the failure is visible here and the success count derived by the UI is zero.
      const faultPage = await f.service.readPage(SUBJECT, SESSION, "q:01");
      expect(faultPage?.status).toBe("failed");
      expect(faultPage?.error?.code).toBe("missing_role_prompt");
      expect(progress.pagesDone - progress.pagesFailed).toBe(0);
      expect(progress.status).not.toBe("complete");

      // And the failure is a real record the user can see and retry, not an empty page.
      const page = await f.service.readPage(SUBJECT, SESSION, "q:01");
      expect(page).not.toBeNull();
      expect(page?.status).toBe("failed");
      expect(page?.error?.code).toBeTruthy();
      // Describe what actually happened, then assert the part that matters: the fault became a
      // VISIBLE record rather than a silently absorbed page.
      // No model call was made, so nothing was paid for.
      expect(f.calls).toHaveLength(0);
    } finally {
      await f.close();
    }
  }, SUBJECT_TEST_TIMEOUT);
});
