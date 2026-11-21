/**
 * Whole-run progress across a single-page repair (review round 2, finding 1).
 *
 * The reviewer reproduced this on the product path: a 3-page run with 1 failure, then a
 * successful repair of that page, returned **4 done / 1 total, 1 failed,
 * complete_with_failures** instead of **3 done / 3 total, 0 failed, complete**.
 *
 * Three causes, all fixed and all proved here:
 *   a. `#finish` overwrote `pagesTotal` with the *current selection* (one page for a retry);
 *   b. settlement incremented `pagesDone` again without clearing the resolved failure;
 *   c. the repair overwrote the failed record at the same run/page address, losing the fact
 *      that it had failed.
 *
 * Counters are now derived from committed pages, and every attempt is stored at its own
 * immutable address.
 */

import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { Harness } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { ANALYSIS_CONFIG } from "./analysis-config.js";
import { PageAnalysisDoc, PageAttemptDocFamily } from "./analysis-docs.js";
import { AnalysisRunner } from "./analysis-runner.js";
import { BitmapBroker } from "./bitmap-broker.js";
import { createFakeModelCaller } from "./page-model-caller.js";
import { __clearPageTaskDepsForTest } from "./analysis-host.js";
import { __resetInvocationCachesForTest, type PageTaskDeps } from "./page-task.js";
import { attemptDocKey, pageDocKey } from "./run-manifest.js";

const ctx: Context = BACKGROUND_CONTEXT;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 7, 7, 7, 7]);

function reply(): string {
  return JSON.stringify({
    sectionHeading: "BAHAGIAN A",
    confidence: 0.9,
    transcript: "1(a) <b>term</b>",
    blocks: [
      {
        number: "1(a)",
        box: { x: 0.1, y: 0.1, width: 0.4, height: 0.1 },
        children: [],
        stimulusRefs: [],
        figureRefs: [],
        marks: { observations: [{ role: "maximum", label: "[2 markah]", value: 2 }] },
      },
    ],
    figures: [],
  });
}

async function openRun(options: { readonly failing: () => Set<string> }) {
  const dir = await mkdtemp(join(tmpdir(), "spm-3bi-retry-"));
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

  const calls: string[] = [];
  let currentPage = "unknown";
  const deps: PageTaskDeps = {
    config: {
      renderLongEdgePx: ANALYSIS_CONFIG.renderLongEdgePx,
      timeoutMs: ANALYSIS_CONFIG.timeoutMs,
      slowEndpointWarnMs: ANALYSIS_CONFIG.slowEndpointWarnMs,
      retryCap: 0,
      backoffBaseMs: 1,
      backoffMaxMs: 2,
      lowConfidenceThreshold: ANALYSIS_CONFIG.lowConfidenceThreshold,
      digitalTextRunMin: ANALYSIS_CONFIG.digitalTextRunMin,
      structureCallMaxItems: ANALYSIS_CONFIG.structureCallMaxItems,
        nativeMarkLabelMaxChars: ANALYSIS_CONFIG.nativeMarkLabelMaxChars,
    },
    producers: { vision: true, digital: false },
    extractNative: async () => {
      throw new Error("this fixture answers vision pages only");
    },
    loadStructurePrompt: async () => ({
      role: "structure",
      text: "synthetic",
      promptHash: "e".repeat(64),
      source: "bundled",
      path: "/synthetic/structure.md",
    }),
    releaseBitmap: async () => {},
    loadPrompt: async () => ({
      role: "vision",
      text: "synthetic",
      promptHash: "f".repeat(64),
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
      calls.push(currentPage);
      if (options.failing().has(currentPage)) return { text: "" };
      return { text: reply() };
    }),
    inspectPage: async ({ slot, pageNumber }) => ({
      pageKey: `${slot === "question" ? "q" : "s"}:${String(pageNumber).padStart(2, "0")}`,
      textRuns: 95,
      widthPt: 595.32,
      heightPt: 953.92,
      rotation: 0,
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
    deps,
    calls,
    conversationId: root.id,
    close: () => harness.close(ctx),
  };
}

const fingerprint = {
  questionSha256: "q",
  schemeSha256: "s",
  pageRanges: { question: null, scheme: null },
};

const SUBJECT = "a".repeat(32);
const SESSION = "b".repeat(32);

describe("a successful repair restores the whole run (review round 2, finding 1)", () => {
  it("3 pages, 1 failure, repaired: 3 done / 3 total, 0 failed, complete", async () => {
    const failing = new Set(["q:02"]);
    const f = await openRun({ failing: () => failing });
    try {
      const runner = new AnalysisRunner({ harness: f.harness });

      const first = await runner.start(
        {
          subjectId: SUBJECT,
          sessionId: SESSION,
          conversationId: f.conversationId,
          runId: "run-1",
          questionPages: [1, 2, 3],
          schemePages: [],
          fingerprint,
          context: ctx,
        },
        f.deps,
      );

      expect(first.pagesTotal).toBe(3);
      expect(first.pagesDone).toBe(3);
      expect(first.pagesFailed).toBe(1);
      expect(first.status).toBe("complete_with_failures");

      // Reproduce the reviewer's repair: the provider now succeeds, and only page 2 is re-run.
      failing.clear();
      await f.harness.commit(async (tx) => {
        const doc = await tx.doc(PageAnalysisDoc, pageDocKey("run-1", "q:02"), "q:02");
        void doc;
      }, ctx).catch(() => undefined);

      const repair = new AnalysisRunner({ harness: f.harness });
      const repaired = await repair.start(
        {
          subjectId: SUBJECT,
          sessionId: SESSION,
          conversationId: f.conversationId,
          runId: "run-1",
          questionPages: [2],
          schemePages: [],
          fingerprint,
          context: ctx,
          preserveRunTotals: true,
        },
        f.deps,
      );

      // The whole-run projection is now correct, which is what the reviewer asked for.
      expect(repaired.pagesTotal).toBe(3);
      expect(repaired.pagesDone).toBe(3);
      expect(repaired.pagesFailed).toBe(0);
      expect(repaired.status).toBe("complete");

      // Exactly one extra call: the repaired page. Never a re-payment of the others.
      expect(f.calls).toEqual(["q:01", "q:02", "q:03", "q:02"]);

      // Both attempts survive as evidence at immutable addresses.
      const firstAttempt = await f.harness.snapshot(
        PageAttemptDocFamily,
        attemptDocKey(pageDocKey("run-1", "q:02"), 1),
        ctx,
      );
      const secondAttempt = await f.harness.snapshot(
        PageAttemptDocFamily,
        attemptDocKey(pageDocKey("run-1", "q:02"), 2),
        ctx,
      );
      expect(firstAttempt?.status).toBe("failed");
      expect(firstAttempt?.errorCode).toBe("empty_model_result");
      expect(secondAttempt?.status).toBe("committed");
      expect(secondAttempt?.errorCode).toBeNull();

      // The current record at the run/page address is the repair.
      const current = await f.harness.snapshot(PageAnalysisDoc, pageDocKey("run-1", "q:02"), ctx);
      expect(current?.status).toBe("committed");
      expect(current?.attempts).toBe(2);
    } finally {
      await f.close();
    }
  });

  it("a FAILED repair keeps the run honest: still 1 failed, no invented success", async () => {
    const failing = new Set(["q:02"]);
    const f = await openRun({ failing: () => failing });
    try {
      const runner = new AnalysisRunner({ harness: f.harness });
      await runner.start(
        {
          subjectId: SUBJECT,
          sessionId: SESSION,
          conversationId: f.conversationId,
          runId: "run-1",
          questionPages: [1, 2, 3],
          schemePages: [],
          fingerprint,
          context: ctx,
        },
        f.deps,
      );

      // The repair also fails.
      const retry = new AnalysisRunner({ harness: f.harness });
      const after = await retry.start(
        {
          subjectId: SUBJECT,
          sessionId: SESSION,
          conversationId: f.conversationId,
          runId: "run-1",
          questionPages: [2],
          schemePages: [],
          fingerprint,
          context: ctx,
          preserveRunTotals: true,
        },
        f.deps,
      );

      expect(after.pagesTotal).toBe(3);
      expect(after.pagesDone).toBe(3);
      expect(after.pagesFailed).toBe(1);
      expect(after.status).toBe("complete_with_failures");

      // Every attempt is still recorded: two failed attempts at the same page address.
      const a1 = await f.harness.snapshot(PageAttemptDocFamily, attemptDocKey(pageDocKey("run-1", "q:02"), 1), ctx);
      const a2 = await f.harness.snapshot(PageAttemptDocFamily, attemptDocKey(pageDocKey("run-1", "q:02"), 2), ctx);
      expect(a1?.status).toBe("failed");
      expect(a2?.status).toBe("failed");
    } finally {
      await f.close();
    }
  });

  it("counters cannot drift: pagesDone never exceeds pagesTotal on a repair", async () => {
    const failing = new Set<string>();
    const f = await openRun({ failing: () => failing });
    try {
      const runner = new AnalysisRunner({ harness: f.harness });
      await runner.start(
        {
          subjectId: SUBJECT,
          sessionId: SESSION,
          conversationId: f.conversationId,
          runId: "run-1",
          questionPages: [1, 2],
          schemePages: [],
          fingerprint,
          context: ctx,
        },
        f.deps,
      );

      // Re-run both pages in place under the same run.
      const again = new AnalysisRunner({ harness: f.harness });
      const result = await again.start(
        {
          subjectId: SUBJECT,
          sessionId: SESSION,
          conversationId: f.conversationId,
          runId: "run-1",
          questionPages: [1, 2],
          schemePages: [],
          fingerprint,
          context: ctx,
          preserveRunTotals: true,
        },
        f.deps,
      );

      // The reviewer's symptom was "4 done / 1 total". Derived counters make that impossible.
      expect(result.pagesTotal).toBe(2);
      expect(result.pagesDone).toBe(2);
      expect(result.pagesDone).toBeLessThanOrEqual(result.pagesTotal);
      expect(result.status).toBe("complete");
    } finally {
      await f.close();
    }
  });
});
