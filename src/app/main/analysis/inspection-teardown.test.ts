/**
 * The measurement handoff: teardown, identity and cache freshness (review round 3).
 *
 * The review's reproduction, which this suite pins:
 *
 * * with the real session service, it let the renderer receive a measurement request, withheld
 *   the reply, then called `close()` / `closeForDeletion()`. Neither settled inside 500 ms, and
 *   both **accepted** the late reply;
 * * an explicit inspection failure went through the bitmap-only failure handler;
 * * the renderer cached inspection PDFs under a constant `inspect` key, so a replaced PDF could
 *   be measured against the previous file's bytes.
 *
 * Every case here is deterministic: a barrier on the request, a latch on the reply, no sleeps
 * used as synchronisation.
 */

import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { appPaths } from "../paths.js";
import { SessionAnalysisService, type PartialPageTaskDeps } from "./session-analysis.js";
import type { PageInspection } from "./renderer-inspection.js";
import { trackTempDir } from "../test-support/temp-dirs.js";

const SUBJECT = "a".repeat(32);
const SESSION = "b".repeat(32);
const RUN = "run-measure";

function deps(): PartialPageTaskDeps {
  return {
    config: {
      renderLongEdgePx: 1600,
      timeoutMs: 60_000,
      slowEndpointWarnMs: 40_000,
      retryCap: 0,
      backoffBaseMs: 1,
      backoffMaxMs: 1,
      lowConfidenceThreshold: 0.8,
      digitalTextRunMin: 20,
      structureCallMaxItems: 400,
      nativeMarkLabelMaxChars: 24,
    },
    producers: { vision: true, digital: false },
    extractNative: async () => {
      throw new Error("this fixture answers measurements only");
    },
    loadStructurePrompt: async () => ({
      role: "structure",
      text: "synthetic",
      promptHash: "d".repeat(64),
      source: "bundled",
      path: "/synthetic/structure.md",
    }),
    loadPrompt: async () => ({
      role: "vision",
      text: "synthetic",
      promptHash: "d".repeat(64),
      source: "bundled",
      path: "/synthetic/vision.md",
    }),
    resolveTarget: async () => {
      throw new Error("no model in a teardown test");
    },
    resolveSectionTag: async () => "unspecified",
    logEvent: () => {},
  };
}

function inspection(pageKey: string): PageInspection {
  return { pageKey, textRuns: 95, widthPt: 595.32, heightPt: 953.92, rotation: 0 };
}

/** A service with one page selected, ready for a measurement. */
async function openSession() {
  const root = await trackTempDir("spm-3bii-inspect-");
  const paths = appPaths(root);
  await mkdir(join(paths.subjectsDir, SUBJECT, "sessions", SESSION), { recursive: true });
  const service = new SessionAnalysisService(paths);
  await service.open({
    subjectId: SUBJECT,
    sessionId: SESSION,
    deps: deps(),
    resolveTarget: deps().resolveTarget,
    resolveApiKey: async () => null,
  });
  return { root, service };
}

/** Start a run in the background, capturing the request main sends to the renderer. */
function startRun(service: SessionAnalysisService) {
  return service.start({
    subjectId: SUBJECT,
    sessionId: SESSION,
    runId: RUN,
    questionPages: [1],
    schemePages: [],
    questionSha256: "q",
    schemeSha256: "s",
    pageRanges: { question: null, scheme: null },
  });
}

/** Resolve which call happened first, without a timeout used as a wait. */
function settledWithin<T>(promise: Promise<T>, ms: number): Promise<boolean> {
  return Promise.race([
    promise.then(() => true).catch(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms)),
  ]);
}

describe("teardown cancels a pending measurement instead of waiting out its timer", () => {
  it.each(["close", "closeForDeletion"] as const)(
    "%s settles promptly and refuses the late reply",
    async (method) => {
      const { root, service } = await openSession();
      try {
        // The renderer receives the request and withholds its reply — the review's setup.
        let requested!: () => void;
        const asked = new Promise<void>((resolve) => {
          requested = resolve;
        });
        service.setPageInspector((request) => {
          expect(request.runId).toBe(RUN);
          requested();
          return 1;
        });
        const run = startRun(service);
        await asked;

        // The measurement IS outstanding before teardown, so the assertion below is not
        // vacuous.
        expect(service.pendingInspectionsForTest(SUBJECT, SESSION)).toBe(1);

        const closing = service[method](SUBJECT, SESSION);
        // Closing must CANCEL the measurement rather than wait it out. This is asserted as a
        // state change, not as a wall-clock bound: the bug was the inspection's own 120 s
        // timer holding the close open, and "settled inside 500 ms" is a race that goes red
        // under parallel load while the product is correct (measured: close takes ~20-130 ms
        // idle, and the 500 ms bound flaked only when 36 other files ran at once).
        expect(service.pendingInspectionsForTest(SUBJECT, SESSION)).toBe(0);
        // And a late reply still cannot settle anything, however long the close takes.
        expect(service.settleInspection(SUBJECT, SESSION, inspection("q:01"))).toBe(false);
        // The close still completes: cancellation does not leave it hanging.
        expect(await settledWithin(closing, 30_000)).toBe(true);
        await run.catch(() => undefined);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
    30_000,
  );

  it("a request made while closing is refused at once, with no timer started", async () => {
    const { root, service } = await openSession();
    try {
      let requested!: () => void;
      const asked = new Promise<void>((resolve) => {
        requested = resolve;
      });
      service.setPageInspector(() => {
        requested();
        return 1;
      });
      const run = startRun(service);
      await asked;
      const closing = service.close(SUBJECT, SESSION);
      // A second run started during teardown must not be able to park on a measurement.
      const second = service.start({
        subjectId: SUBJECT,
        sessionId: SESSION,
        runId: "run-during-close",
        questionPages: [2],
        schemePages: [],
        questionSha256: "q",
        schemeSha256: "s",
        pageRanges: { question: null, scheme: null },
      });
      expect(await settledWithin(second.catch(() => undefined), 2_000)).toBe(true);
      await closing;
      await run.catch(() => undefined);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("a reply is bound to the request it answers", () => {
  it("refuses a reply naming a different run", async () => {
    const { root, service } = await openSession();
    try {
      let requested!: () => void;
      const asked = new Promise<void>((resolve) => {
        requested = resolve;
      });
      service.setPageInspector(() => {
        requested();
        return 1;
      });
      const run = startRun(service);
      await asked;

      // The right page, the wrong run: it must not settle the outstanding measurement.
      expect(
        service.settleInspection(SUBJECT, SESSION, inspection("q:01"), { runId: "some-other-run" }),
      ).toBe(false);
      // The right run does settle it.
      expect(service.settleInspection(SUBJECT, SESSION, inspection("q:01"), { runId: RUN })).toBe(true);
      await settledWithin(run, 5_000);
      await service.close(SUBJECT, SESSION);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  it("refuses a reply from a renderer that was not the one asked", async () => {
    const { root, service } = await openSession();
    try {
      let requested!: () => void;
      const asked = new Promise<void>((resolve) => {
        requested = resolve;
      });
      service.setPageInspector(() => {
        requested();
        // The request was delivered to window 7.
        return 7;
      });
      const run = startRun(service);
      await asked;

      // A different window answers for a page it never measured.
      expect(
        service.settleInspection(SUBJECT, SESSION, inspection("q:01"), { runId: RUN, senderId: 9 }),
      ).toBe(false);
      // The window that was actually asked may answer.
      expect(
        service.settleInspection(SUBJECT, SESSION, inspection("q:01"), { runId: RUN, senderId: 7 }),
      ).toBe(true);
      await settledWithin(run, 5_000);
      await service.close(SUBJECT, SESSION);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("a failed measurement settles its own request", () => {
  it("fails the pending inspection, and a stale failure cannot settle a newer request", async () => {
    const { root, service } = await openSession();
    try {
      let requested!: () => void;
      const asked = new Promise<void>((resolve) => {
        requested = resolve;
      });
      service.setPageInspector(() => {
        requested();
        return 1;
      });
      const run = startRun(service);
      await asked;

      // A failure report for a DIFFERENT run must not settle this measurement.
      expect(
        service.failInspection(SUBJECT, SESSION, "q:01", "measurement failed", { runId: "older-run" }),
      ).toBe(false);
      // The right run's failure does settle it, and the run visibly fails the page.
      expect(
        service.failInspection(SUBJECT, SESSION, "q:01", "measurement failed", { runId: RUN }),
      ).toBe(true);
      await settledWithin(run, 5_000);
      // A second failure for the same page finds nothing and says so.
      expect(service.failInspection(SUBJECT, SESSION, "q:01", "measurement failed", { runId: RUN })).toBe(
        false,
      );
      await service.close(SUBJECT, SESSION);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);

  it("a failure report for a session that is closing is refused", async () => {
    const { root, service } = await openSession();
    try {
      let requested!: () => void;
      const asked = new Promise<void>((resolve) => {
        requested = resolve;
      });
      service.setPageInspector(() => {
        requested();
        return 1;
      });
      const run = startRun(service);
      await asked;
      const closing = service.close(SUBJECT, SESSION);
      expect(service.failInspection(SUBJECT, SESSION, "q:01", "late failure", { runId: RUN })).toBe(false);
      await closing;
      await run.catch(() => undefined);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);
});

// ---------------------------------------------------------------------------
// The failure the renderer now sends must actually settle main's waiter
// (review round 3, blocker 2).
// ---------------------------------------------------------------------------

describe("a reported open failure settles the page promptly", () => {
  /**
   * The renderer test proves the REPORT is sent. This proves the other half the reviewer asked
   * for: that the report reaches the waiter and the page fails, rather than main sitting on its
   * 120 s inspection timer. The message shape is the renderer's own
   * (`<pageKey> run=<runId> phase=<reason>: …`), because that is what `ipc-handlers.ts` parses.
   */
  it("fails the pending measurement instead of waiting out the timer", async () => {
    const { root, service } = await openSession();
    try {
      let requested!: () => void;
      const asked = new Promise<void>((resolve) => {
        requested = resolve;
      });
      service.setPageInspector(() => {
        requested();
        return 1;
      });
      const run = startRun(service);
      await asked;
      expect(service.pendingInspectionsForTest(SUBJECT, SESSION)).toBe(1);

      // The exact string the bridge sends for an open rejection.
      const message = "s:01 run=run-measure phase=inspect: the page document could not be opened";
      expect(service.failInspection(SUBJECT, SESSION, "q:01", message, { runId: RUN, senderId: 1 })).toBe(
        true,
      );
      // The waiter is gone, so no 120 s timer can still be running for it.
      expect(service.pendingInspectionsForTest(SUBJECT, SESSION)).toBe(0);

      // The run settles rather than hanging: this is the property the reviewer measured as a
      // 120 s stall.
      const outcome = await Promise.race([
        run.then(() => "settled").catch(() => "settled"),
        new Promise<string>((resolve) => setTimeout(() => resolve("hung"), 5_000)),
      ]);
      expect(outcome).toBe("settled");
      await service.close(SUBJECT, SESSION);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 30_000);
});
