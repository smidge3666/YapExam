/**
 * Retry after a reopen, through the service the product actually uses (review round 4, finding 2).
 *
 * The reviewer's finding was that `analysis:retryPage` called the service directly, so it never
 * opened a session with runnable dependencies and never upgraded one opened for READING. A
 * read-only session's dependencies deliberately throw for prompt/model resolution, so a repair
 * could not run at all. It also set the live selection before checking whether a run was already
 * in progress, so a refused retry still corrupted the running run's selection.
 *
 * These tests drive the real `SessionAnalysisService` against real SQLite and real PDF files on
 * disk — the same boundary the IPC handler now calls after opening for work. 0 paid calls.
 */

import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { appPaths } from "../paths.js";
import { AnalysisManifestDoc, PageAnalysisDoc } from "./analysis-docs.js";
import { SessionAnalysisService, type PartialPageTaskDeps } from "./session-analysis.js";
import { createFakeModelCaller } from "./page-model-caller.js";
import { pageDocKey } from "./run-manifest.js";


const ctx: Context = BACKGROUND_CONTEXT;
const SUBJECT = "c".repeat(32);
const SESSION = "d".repeat(32);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

function reply(): string {
  return JSON.stringify({
    sectionHeading: "BAHAGIAN A",
    confidence: 0.9,
    transcript: "1(a) dua jenis sel.",
    blocks: [
      {
        number: "1(a)",
        box: { x: 0.1, y: 0.1, width: 0.5, height: 0.1 },
        children: [],
        stimulusRefs: [],
        figureRefs: [],
        observations: [{ role: "maximum", label: "[2 markah]", value: 2 }],
      },
    ],
    figures: [],
  });
}

/** A minimal valid PDF; only its bytes matter here (the count check is a separate unit). */
function buildPdf(pageCount: number): Buffer {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>"];
  const leaves = Array.from({ length: pageCount }, (_v, i) => 3 + i);
  objects.push(`<< /Type /Pages /Kids [${leaves.map((n) => `${n} 0 R`).join(" ")}] /Count ${pageCount} >>`);
  for (let index = 0; index < pageCount; index += 1) {
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>`);
  }
  const header = "%PDF-1.7\n";
  let body = "";
  const offsets: number[] = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(header + body, "latin1"));
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(header + body, "latin1");
  let tail = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) tail += `${String(offset).padStart(10, "0")} 00000 n \n`;
  tail += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(header + body + tail, "latin1");
}

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * A session on disk plus a service, with recording call counters.
 *
 * `openedForRead` reproduces the reviewer's case: the session was opened through the READ path
 * first, which installs dependencies that throw if a page call is ever attempted.
 */
async function setup(options?: { readonly openedForRead?: boolean }) {
  const root = await mkdtemp(join(tmpdir(), "spm-3bi-retry-"));
  const paths = appPaths(root);
  const dir = join(paths.subjectsDir, SUBJECT, "sessions", SESSION);
  await mkdir(dir, { recursive: true });

  const question = buildPdf(3);
  const scheme = buildPdf(3);
  await writeFile(join(dir, "question.pdf"), question);
  await writeFile(join(dir, "scheme.pdf"), scheme);

  const questionSha256 = sha256(question);
  const schemeSha256 = sha256(scheme);
  const calls: string[] = [];
  let failing = true;
  const service = new SessionAnalysisService(paths);

  /** The runnable dependencies the IPC handler builds before a start/retry. */
  const runnableDeps = (): PartialPageTaskDeps => ({
    config: {
      renderLongEdgePx: 1600,
      timeoutMs: 5_000,
      slowEndpointWarnMs: 4_000,
      retryCap: 1,
      backoffBaseMs: 1,
      backoffMaxMs: 2,
      lowConfidenceThreshold: 0.8,
      digitalTextRunMin: 20,
    },
    producers: { vision: true, digital: false },
    loadPrompt: async () => ({
      role: "vision",
      text: "synthetic prompt",
      promptHash: "e".repeat(64),
      source: "bundled",
      path: "/synthetic/vision.md",
    }),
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
    // The counters the assertions read.
    caller: createFakeModelCaller((input) => {
      calls.push(String(input));
      return { text: failing ? "" : reply() };
    }),
    resolveSectionTag: async () => "A",
    logEvent: () => {},
    sleep: async () => {},
    now: () => 1_700_000_000_000,
  });

  // The renderer seam: the service asks for a page, and this answers through the service's own
  // broker exactly as the real bridge does. Supplying `requestBitmap` in the deps would bypass
  // the broker the product uses, which is why it is NOT provided here.
  service.setPageRequester((request) => {
    void (async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await service
        .submitBitmap({
          subjectId: SUBJECT,
          sessionId: SESSION,
          runId: request.runId,
          pageKey: request.pageKey,
          bytes: PNG,
          longEdgePx: request.longEdgePx,
          pixelWidth: 10,
          pixelHeight: 10,
          textRuns: 0,
          sha256: sha256(Buffer.from(PNG)),
        })
        .catch(() => undefined);
    })();
    return 1;
  });

  /** Start a run the way the blast-handler does: record the selection, then run. */
  const startRun = async (input: {
    readonly runId: string;
    readonly questionPages: readonly number[];
    readonly questionRange: string | null;
    readonly schemeRange?: string | null;
  }) => {
    await service.setPageRanges(SUBJECT, SESSION, {
      question: input.questionRange,
      scheme: input.schemeRange ?? null,
    });
    return service.start({
      subjectId: SUBJECT,
      sessionId: SESSION,
      runId: input.runId,
      questionPages: input.questionPages,
      schemePages: [],
      questionSha256,
      schemeSha256,
      pageRanges: { question: input.questionRange, scheme: input.schemeRange ?? null },
    });
  };

  const openForWork = () =>
    service.open({
      subjectId: SUBJECT,
      sessionId: SESSION,
      deps: runnableDeps(),
      resolveTarget: runnableDeps().resolveTarget,
      resolveApiKey: async () => "sk-synthetic-dummy-key",
    });

  if (options?.openedForRead) {
    // The reviewer's starting point: a READ-ONLY open, whose deps throw on any page call.
    await service.ensureOpenForRead(SUBJECT, SESSION);
  }

  return {
    root,
    paths,
    service,
    calls,
    openForWork,
    setFailing: (value: boolean) => {
      failing = value;
    },
    questionSha256,
    schemeSha256,
    runnableDeps,
    startRun,
    close: () => service.closeForDeletion(SUBJECT, SESSION),
  };
}

const SUBJECT_TEST_TIMEOUT = 30_000;

describe("retry after a read-only reopen (review round 4, finding 2)", () => {
  it("repairs the failed page only, through the service the handler calls", async () => {
    const f = await setup({ openedForRead: true });
    try {
      // Run all three pages; `failing` makes every reply empty, so all three fail. Empty replies
      // are terminal (`empty_model_result`), so each page is recorded as failed without retries.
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
