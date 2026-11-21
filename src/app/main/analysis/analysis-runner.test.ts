/**
 * The runner end to end inside a real Harness (contract §3, §10.1).
 *
 * Added on top of the page-path suite because the requirement is about the **run**, not
 * one page: a paper is a sequence, Stop keeps committed pages, Resume continues, and an
 * "Analyze again" is a new run that never overwrites the old one's committed work
 * without recording it.
 */

import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { Harness } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { AnalysisManifestDoc, PageAnalysisDoc, RunStateDocToken } from "./analysis-docs.js";
import { pageDocKey } from "./run-manifest.js";
import { AnalysisRunner } from "./analysis-runner.js";
import { BitmapBroker } from "./bitmap-broker.js";
import { createFakeModelCaller } from "./page-model-caller.js";
import { __clearPageTaskDepsForTest } from "./analysis-host.js";
import { __resetInvocationCachesForTest, type PageTaskDeps } from "./page-task.js";

const ctx: Context = BACKGROUND_CONTEXT;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9, 9, 9, 9]);

function synthReply(questionNumber: string): string {
  return JSON.stringify({
    sectionHeading: "BAHAGIAN A",
    confidence: 0.9,
    transcript: `${questionNumber} <b>term</b>`,
    blocks: [
      {
        number: questionNumber,
        box: { x: 0.1, y: 0.1, width: 0.4, height: 0.1 },
        children: [],
        observations: [{ role: "maximum", label: "[2 markah]", value: 2 }],
        stimulusRefs: [],
        figureRefs: [],
      },
    ],
    figures: [],
  });
}

async function openRun(options?: {
  readonly failPages?: readonly string[];
  readonly onCall?: (pageKey: string) => void;
}) {
  const dir = await mkdtemp(join(tmpdir(), "spm-3bi-runner-"));
  __resetInvocationCachesForTest();
  __clearPageTaskDepsForTest();

  const registry = AnalysisRunner.registry();
  const storage = await openNodeSqliteStorage(join(dir, "session.sqlite"));
  const harness = await Harness.open(storage, { models: () => ({}) as never, registry, onReport: () => {} }, ctx);
  const root = await harness.root(ctx);

  const broker = new BitmapBroker({
    imageBytesCap: ANALYSIS_CONFIG.imageBytesCap,
        fallbackLongEdgePx: 1024,
    requestTimeoutMs: 2_000,
    isCommitted: async () => false,
    isSelected: async () => true,
  });

  let currentPage = "unknown";
  const deps: PageTaskDeps = {
    config: {
      renderLongEdgePx: ANALYSIS_CONFIG.renderLongEdgePx,
      timeoutMs: ANALYSIS_CONFIG.timeoutMs,
      retryCap: 0,
      backoffBaseMs: 1,
      backoffMaxMs: 2,
      slowEndpointWarnMs: ANALYSIS_CONFIG.slowEndpointWarnMs,
      lowConfidenceThreshold: ANALYSIS_CONFIG.lowConfidenceThreshold,
      digitalTextRunMin: ANALYSIS_CONFIG.digitalTextRunMin,
    },
    producers: { vision: true, digital: false },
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
      options?.onCall?.(currentPage);
      if (options?.failPages?.includes(currentPage)) {
        return { text: "" };
      }
      return { text: synthReply("1(a)") };
    }),
    requestBitmap: async (request) => {
      currentPage = request.pageKey;
      void (async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        await broker.accept({
          runId: request.runId,
          pageKey: request.pageKey,
          bytes: PNG,
          mimeType: "image/png",
          pixelWidth: 10,
          pixelHeight: 10,
          longEdgePx: request.longEdgePx,
          textRuns: 0,
        });
      })();
      return broker.request(request);
    },
    resolveSectionTag: async () => "A",
    logEvent: () => {},
    sleep: async () => {},
    now: () => 1_700_000_000_000,
  };

  harness.resume();

  return {
    harness,
    root,
    deps,
    conversationId: root.id,
    close: () => harness.close(ctx),
  };
}

const fingerprint = {
  questionSha256: "q-sha",
  schemeSha256: "s-sha",
  pageRanges: { question: null, scheme: null },
};

describe("the run orchestrator", () => {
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
