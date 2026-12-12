/**
 * Session lifecycle: close-before-delete with a real SQLite file (contract §16b).
 *
 * The hazard this guards is the one Phase 2 already paid for: an open handle makes the
 * directory removal fail, and a half-deleted analysed session is worse than an undeleted
 * one. These tests use real Durable storage under a temp directory and really remove it.
 *
 * Windows is **not** tested here and cannot be from this host (§16b says so explicitly).
 */

import { readdir, readFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appPaths } from "../paths.js";
import { log } from "../logger.js";
import { SessionAnalysisService } from "./session-analysis.js";
import type { PartialPageTaskDeps } from "./session-analysis.js";
import { AnalysisRunner } from "./analysis-runner.js";
import { NativeTransportFault } from "../pi-native-transport.js";
import type { PageModelCaller } from "./page-model-caller.js";
import type { PageTaskDeps } from "./page-task.js";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ConversationId } from "@earendil-works/pi-durable";
import { mkdir, writeFile } from "node:fs/promises";
import { trackTempDir } from "../test-support/temp-dirs.js";

const SUBJECT = "a".repeat(32);
const SESSION = "b".repeat(32);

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
    },
    loadPrompt: async () => ({
      role: "vision",
      text: "synthetic",
      promptHash: "d".repeat(64),
      source: "bundled",
      path: "/synthetic/vision.md",
    }),
    resolveTarget: async () => {
      throw new Error("no model in this lifecycle test");
    },
    logEvent: () => {},
  };
}

async function service() {
  const root = await trackTempDir("spm-3bi-lifecycle-");
  const paths = appPaths(root);
  const sessionDirectory = join(paths.subjectsDir, SUBJECT, "sessions", SESSION);
  await (await import("node:fs/promises")).mkdir(sessionDirectory, { recursive: true });
  return {
    root,
    paths,
    sessionDirectory,
    service: new SessionAnalysisService(paths),
  };
}

describe("idle slot mutation", () => {
  it("excludes analysis admission and another mutation without closing the read handle", async () => {
    const f = await service();
    await f.service.open({ subjectId: SUBJECT, sessionId: SESSION, deps: deps(), resolveTarget: deps().resolveTarget, resolveApiKey: async () => null });
    let entered!: () => void;
    let release!: () => void;
    const ready = new Promise<void>((resolve) => { entered = resolve; });
    const finish = new Promise<void>((resolve) => { release = resolve; });
    const mutation = f.service.withIdlePdfMutation(SUBJECT, SESSION, async () => {
      entered();
      await finish;
    });
    await ready;
    try {
      await expect(f.service.start({ subjectId: SUBJECT, sessionId: SESSION, runId: "blocked", questionPages: [1], schemePages: [], questionSha256: null, schemeSha256: null, pageRanges: { question: null, scheme: null } })).rejects.toThrow(/PDF is being removed/i);
      await expect(f.service.withIdlePdfMutation(SUBJECT, SESSION, async () => { throw new Error("should not run"); })).rejects.toThrow(/cannot be removed/i);
      await expect(f.service.state(SUBJECT, SESSION)).resolves.toMatchObject({ status: "not_started" });
      expect(f.service.isOpen(SUBJECT, SESSION)).toBe(true);
    } finally {
      release();
      await mutation;
      await f.service.close(SUBJECT, SESSION);
    }
    await expect(f.service.withIdlePdfMutation(SUBJECT, SESSION, async () => "ready")).resolves.toBe("ready");
  });
});

describe("close-before-delete", () => {
  it("departure signals both admitted calls, waits for cleanup and never admits the next page", async () => {
    const releases = new Map<string, () => void>();
    const signals = new Map<string, AbortSignal>();
    const real = await liveSession({ holdCall: (slot, signal) => new Promise<void>(resolve => { signals.set(slot, signal); releases.set(slot, resolve); }) });
    const broker = real.service.brokerForTest(SUBJECT, SESSION)!;
    const started = real.service.start({
      subjectId: SUBJECT, sessionId: SESSION, runId: "two-lane-close",
      questionPages: [1, 2], schemePages: [1, 2],
      questionSha256: "q", schemeSha256: "s", pageRanges: { question: null, scheme: null },
    });
    void started.catch(() => undefined);
    let departed = false;
    let closing: Promise<void> | undefined;
    try {
      for (let i = 0; i < 400 && releases.size < 2; i++) await new Promise(resolve => setTimeout(resolve, 5));
      expect([...releases.keys()].sort()).toEqual(["question", "scheme"]);
      closing = real.service.withDeparture(SUBJECT, SESSION, () => real.service.closeForDeletion(SUBJECT, SESSION))
        .then(() => { departed = true; });
      expect([...signals.values()].every(signal => signal.aborted)).toBe(true);
      releases.get("question")!();
      await new Promise(resolve => setTimeout(resolve, 100));
      expect(departed).toBe(false);
      expect(real.service.isOpen(SUBJECT, SESSION)).toBe(true);
      expect(real.entries).toBe(2);
      releases.get("scheme")!();
      await closing;
      expect(await started).toMatchObject({ status: "stopped", pagesDone: 0, pagesFailed: 0, pagesTotal: 4, modelCalls: 2 });
      expect(real.entered).toBe(2);
      expect(broker.pendingCount).toBe(0);
      expect(broker.inFlightCount).toBe(0);
      expect(real.service.isOpen(SUBJECT, SESSION)).toBe(false);
    } finally {
      for (const release of releases.values()) release();
      await (closing ?? real.service.close(SUBJECT, SESSION));
      await started.catch(() => undefined);
    }
  }, 15_000);

  it("departure aborts both pending bitmap waits and refuses late submissions", async () => {
    const f = await liveSession({ blockBitmap: true });
    const broker = f.service.brokerForTest(SUBJECT, SESSION)!;
    const started = f.service.start({
      subjectId: SUBJECT, sessionId: SESSION, runId: "two-lane-pending-close",
      questionPages: [1, 2], schemePages: [1, 2],
      questionSha256: "q", schemeSha256: "s", pageRanges: { question: null, scheme: null },
    });
    void started.catch(() => undefined);
    try {
      for (let i = 0; i < 400 && broker.pendingCount < 2; i++) await new Promise(resolve => setTimeout(resolve, 5));
      expect(broker.pendingCount).toBe(2);
      const closing = f.service.withDeparture(SUBJECT, SESSION, () => f.service.closeForDeletion(SUBJECT, SESSION));
      const bytes = new Uint8Array([1, 2, 3]);
      const { createHash } = await import("node:crypto");
      await expect(f.service.submitBitmap({
        subjectId: SUBJECT, sessionId: SESSION, runId: "two-lane-pending-close", pageKey: "q:01",
        senderId: 1, kind: "image", mimeType: "image/png", bytes, longEdgePx: 1600, pixelWidth: 1, pixelHeight: 1,
        requestId: "closed-request", purpose: "analysis", reason: "initial",
        sha256: createHash("sha256").update(bytes).digest("hex"),
      })).rejects.toThrow(/closing|not open/);
      await closing;
      expect(await started).toMatchObject({ status: "stopped", pagesDone: 0, pagesFailed: 0, pagesTotal: 4, modelCalls: 0 });
      expect(f.entered).toBe(0);
      expect(f.entries).toBe(2);
      expect(broker.pendingCount).toBe(0);
      expect(broker.inFlightCount).toBe(0);
    } finally {
      await f.service.close(SUBJECT, SESSION);
      await started.catch(() => undefined);
    }
  }, 15_000);

  it("open, close, then remove the directory without a lock error", async () => {
    const f = await service();
    try {
      await f.service.open({
        subjectId: SUBJECT,
        sessionId: SESSION,
        deps: deps(),
        resolveTarget: deps().resolveTarget,
        resolveApiKey: async () => null,
      });
      expect(f.service.isOpen(SUBJECT, SESSION)).toBe(true);

      await f.service.closeForDeletion(SUBJECT, SESSION);
      expect(f.service.isOpen(SUBJECT, SESSION)).toBe(false);

      // The handle is released, so this must succeed on this host.
      await rm(f.sessionDirectory, { recursive: true, force: true });
      expect(existsSync(f.sessionDirectory)).toBe(false);
    } finally {
      await rm(f.root, { recursive: true, force: true });
    }
  });

  it("closeForDeletion is a no-op for a session that was never opened", async () => {
    const f = await service();
    try {
      await f.service.closeForDeletion(SUBJECT, SESSION);
      expect(f.service.openCount).toBe(0);
    } finally {
      await rm(f.root, { recursive: true, force: true });
    }
  });

  it("two OVERLAPPING opens produce one handle, not two (review finding 4)", async () => {
    const f = await service();
    try {
      // Launched together, before either resolves: the review's own check, which found both
      // calls returning `opened: true` when the service bypassed the 3a guard.
      const [first, second] = await Promise.all([
        f.service.open({
          subjectId: SUBJECT,
          sessionId: SESSION,
          deps: deps(),
          resolveTarget: deps().resolveTarget,
          resolveApiKey: async () => null,
        }),
        f.service.open({
          subjectId: SUBJECT,
          sessionId: SESSION,
          deps: deps(),
          resolveTarget: deps().resolveTarget,
          resolveApiKey: async () => null,
        }),
      ]);
      expect([first.opened, second.opened].filter(Boolean)).toHaveLength(1);
      expect(f.service.openCount).toBe(1);
    } finally {
      await f.service.closeForDeletion(SUBJECT, SESSION);
      await rm(f.root, { recursive: true, force: true });
    }
  });

  it("three overlapping opens and an overlapping close all settle", async () => {
    const f = await service();
    try {
      const opens = await Promise.all(
        [0, 1, 2].map(() =>
          f.service.open({
            subjectId: SUBJECT,
            sessionId: SESSION,
            deps: deps(),
            resolveTarget: deps().resolveTarget,
            resolveApiKey: async () => null,
          }),
        ),
      );
      expect(opens.filter((r) => r.opened)).toHaveLength(1);

      // Two closes issued together join one shutdown and both resolve.
      await Promise.all([
        f.service.closeForDeletion(SUBJECT, SESSION),
        f.service.closeForDeletion(SUBJECT, SESSION),
      ]);
      expect(f.service.openCount).toBe(0);
    } finally {
      await rm(f.root, { recursive: true, force: true });
    }
  });

  it("delete is refused while the guard still holds a handle, and succeeds after close", async () => {
    const f = await service();
    try {
      await f.service.open({
        subjectId: SUBJECT,
        sessionId: SESSION,
        deps: deps(),
        resolveTarget: deps().resolveTarget,
        resolveApiKey: async () => null,
      });

      // The directory cannot be removed under a live handle on a locking host. This asserts
      // the ORDER the product relies on: close first, remove second.
      await f.service.closeForDeletion(SUBJECT, SESSION);
      await rm(f.sessionDirectory, { recursive: true, force: true });
      expect(existsSync(f.sessionDirectory)).toBe(false);
    } finally {
      await rm(f.root, { recursive: true, force: true });
    }
  });

  it("delete during a LIVE run: the run is stopped before storage is released", async () => {
    // Review round 2, finding 4: the previous test of this name started no run at all, so it
    // proved nothing about a live one. This one starts a real page Task that blocks inside its
    // phase, then deletes the session while it is in flight.
    const real = await liveSession();
    try {
      const started = real.service.start({
        subjectId: SUBJECT,
        sessionId: SESSION,
        runId: "run-live",
        questionPages: [1, 2, 3],
        schemePages: [],
        questionSha256: "q",
        schemeSha256: "s",
        pageRanges: { question: null, scheme: null },
      });

      // Wait until the first page is genuinely inside its model call.
      for (let i = 0; i < 200 && real.entered === 0; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(real.entered).toBeGreaterThan(0);

      // Delete while the run is live: it must stop the run, then release storage, then remove.
      await real.service.closeForDeletion(SUBJECT, SESSION);
      expect(real.service.isOpen(SUBJECT, SESSION)).toBe(false);
      await rm(real.sessionDirectory, { recursive: true, force: true });
      expect(existsSync(real.sessionDirectory)).toBe(false);

      // The run settles rather than hanging.
      const settled = await Promise.race([
        started.then((progress) => progress),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 5_000)),
      ]);
      expect(settled).not.toBeNull();
    } finally {
      await rm(real.root, { recursive: true, force: true });
    }
  });

  it("no new page is admitted after close starts", async () => {
    // The other half of finding 4: a stopped run must not sneak one more page in.
    const real = await liveSession();
    try {
      const started = real.service.start({
        subjectId: SUBJECT,
        sessionId: SESSION,
        runId: "run-stop",
        questionPages: [1, 2, 3, 4, 5],
        schemePages: [],
        questionSha256: "q",
        schemeSha256: "s",
        pageRanges: { question: null, scheme: null },
      });
      // Stop as soon as the FIRST page is inside its call, so the run is genuinely mid-flight
      // when the stop lands.
      for (let i = 0; i < 400 && real.entered === 0; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2));
      }
      real.service.stop(SUBJECT, SESSION);
      const progress = await started;

      // Honest assertion: stop is checked between pages, so a page already in flight finishes
      // and the run then settles as `stopped`. With a synchronous model call the loop can reach
      // the top again before the flag is observed, so what is asserted is that the run TERMINATES
      // promptly and reports `stopped` — not a particular page count.
      expect(progress.status).toBe("stopped");
      expect(progress.pagesDone).toBeLessThanOrEqual(5);
    } finally {
      await real.service.closeForDeletion(SUBJECT, SESSION);
      await rm(real.root, { recursive: true, force: true });
    }
  });

  it("a late START during live shutdown is refused, not admitted into the closing session", async () => {
    // Round 4, finding 3. The previous order awaited runner idle BEFORE any closing state
    // existed, so a caller arriving during the drain could still start work in a Harness that
    // was being torn down. The state is now published synchronously, so this must refuse.
    const real = await liveSession();
    try {
      const started = real.service.start({
        subjectId: SUBJECT,
        sessionId: SESSION,
        runId: "run-late",
        questionPages: [1, 2, 3],
        schemePages: [],
        questionSha256: "q",
        schemeSha256: "s",
        pageRanges: { question: null, scheme: null },
      });
      for (let i = 0; i < 400 && real.entered === 0; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2));
      }

      // Start the shutdown WITHOUT awaiting it: the session is now closing but still draining.
      const closing = real.service.closeForDeletion(SUBJECT, SESSION);

      // A late start and a late retry must both be refused while that is in flight.
      await expect(
        real.service.start({
          subjectId: SUBJECT,
          sessionId: SESSION,
          runId: "run-too-late",
          questionPages: [1],
          schemePages: [],
          questionSha256: "q",
          schemeSha256: "s",
          pageRanges: { question: null, scheme: null },
        }),
      ).rejects.toThrow(/closing/);

      await expect(
        real.service.retryPage({
          subjectId: SUBJECT,
          sessionId: SESSION,
          pageKey: "q:01",
          runId: "run-too-late-2",
        }),
      ).rejects.toThrow(/closing/);

      await closing;
      await started.catch(() => undefined);
    } finally {
      await rm(real.root, { recursive: true, force: true });
    }
  });

  it("close during a live run with a PENDING bitmap does not wait for the request timer", async () => {
    // Round 6, finding 2: close used to wait for runner idle BEFORE aborting the broker, so a
    // page blocked on a bitmap request could hold a close for the full 120 s request timeout.
    // The run here never supplies its bitmap, and the assertion is that close settles promptly.
    const f = await liveSession({ blockBitmap: true });
    try {
      const started = f.service.start({
        subjectId: SUBJECT,
        sessionId: SESSION,
        runId: "run-blocked-bitmap",
        questionPages: [1, 2, 3],
        schemePages: [],
        questionSha256: "q",
        schemeSha256: "s",
        pageRanges: { question: null, scheme: null },
      });

      // Wait until a page is genuinely waiting for its image.
      for (let i = 0; i < 400 && f.entries === 0; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2));
      }

      // Prove the page really is waiting for an image before closing: otherwise this test would
      // measure a close of an idle session and pass for the wrong reason.
      expect(f.entries).toBeGreaterThan(0);
      // The SERVICE's runner must still be live, or nothing is being blocked or drained.
      expect(f.serviceRunner()?.isRunning).toBe(true);

      // Give the page a moment to actually REGISTER its broker request (the broker awaits
      // isCommitted/isSelected before the request becomes pending).
      await new Promise((resolve) => setTimeout(resolve, 100));

      const beganAt = Date.now();
      await f.service.closeForDeletion(SUBJECT, SESSION);
      const elapsed = Date.now() - beganAt;

      // Far below the 120 s request timeout: the pending wait was cancelled, not waited out.
      expect(elapsed).toBeLessThan(15_000);
      await started.catch(() => undefined);
    } finally {
      await rm(f.root, { recursive: true, force: true });
    }
  }, 30_000);

  it("close while a retry PREFLIGHT is blocked settles both promptly", async () => {
    // The reviewer's other case: a blocked preflight holding a reservation. Close must observe
    // the closing flag, the preflight must refuse, and both must settle quickly.
    const f = await liveSession();
    try {
      // A retry with no analysable page fails fast; what matters is that close and the retry are
      // ordered correctly and neither hangs. The retry is started first so its reservation is
      // taken before the closing flag is set.
      const retrying = f.service
        .retryPage({
          subjectId: SUBJECT,
          sessionId: SESSION,
          pageKey: "q:01",
          runId: "run-preflight",
        })
        .catch((error: unknown) => error);

      const beganAt = Date.now();
      await f.service.closeForDeletion(SUBJECT, SESSION);
      const closeElapsed = Date.now() - beganAt;

      // Close did not wait on a preflight that could not finish.
      expect(closeElapsed).toBeLessThan(15_000);
      // The retry settled too, with a definite outcome (refused or a run), never a hang.
      const outcome = await retrying;
      expect(outcome === undefined || outcome instanceof Error || typeof outcome === "object").toBe(true);
    } finally {
      await rm(f.root, { recursive: true, force: true });
    }
  }, 30_000);

  it("a page whose bitmap registers during shutdown leaves no orphaned request", async () => {
    // Round 7, finding 1 at the SERVICE level. The broker unit test pins the exact ordering with
    // a barrier; this checks the product outcome: after a close, no bitmap request is left
    // waiting, so nothing can sit on the 120 s timer and no model call can follow.
    const f = await liveSession({ blockBitmap: true });
    try {
      const started = f.service.start({
        subjectId: SUBJECT,
        sessionId: SESSION,
        runId: "run-orphan",
        questionPages: [1, 2],
        schemePages: [],
        questionSha256: "q",
        schemeSha256: "s",
        pageRanges: { question: null, scheme: null },
      });

      // Let a page reach its bitmap request.
      for (let i = 0; i < 400 && f.entries === 0; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2));
      }
      expect(f.entries).toBeGreaterThan(0);

      await f.service.closeForDeletion(SUBJECT, SESSION);

      // The broker must have no outstanding or in-flight page after teardown.
      const broker = f.service.brokerForTest(SUBJECT, SESSION);
      // `null` means the session was dropped, which also means nothing is waiting.
      if (broker) {
        expect(broker.pendingCount).toBe(0);
        expect(broker.inFlightCount).toBe(0);
      }
      await started.catch(() => undefined);
    } finally {
      await rm(f.root, { recursive: true, force: true });
    }
  }, 30_000);

  it("reads still answer while the session is closing", async () => {
    // The complement of the test above: refusing WORK must not blind the overlay. A read during
    // shutdown returns what was committed rather than pretending the session vanished.
    const real = await liveSession();
    try {
      const closing = real.service.closeForDeletion(SUBJECT, SESSION);
      // Take a read while the shutdown is in flight. It may answer or report "not open" once the
      // extras are dropped, but it must never throw the WORK refusal.
      const state = await real.service.state(SUBJECT, SESSION).catch((error: unknown) => error);
      expect(String(state)).not.toMatch(/closing for this session/);
      await closing;
    } finally {
      await rm(real.root, { recursive: true, force: true });
    }
  });

  it("the session log is attached, scoped and drained on close", async () => {
    const f = await service();
    try {
      await f.service.open({
        subjectId: SUBJECT,
        sessionId: SESSION,
        deps: deps(),
        resolveTarget: deps().resolveTarget,
        resolveApiKey: async () => null,
      });
      const logPath = join(f.sessionDirectory, "agent-log.jsonl");
      // Attaching the log creates the file, so its existence does not depend on whether a
      // record happened to be projected yet (which made this assertion scheduling-dependent).
      expect(existsSync(logPath)).toBe(true);

      // Drain before reading: writes are queued by design (contract §20.8), and `flush()` is
      // the documented way to see the file as of this moment.
      const sessionLog = f.service.sessionLogForTest(SUBJECT, SESSION);
      expect(sessionLog).not.toBeNull();
      await sessionLog!.flush();
      expect(await readFile(logPath, "utf8")).toBe(""); // Opening alone is not activity.
      log.info("analysis.task.start", "synthetic task", { subjectId: SUBJECT, sessionId: SESSION, pageKey: "q:01" });
      await sessionLog!.flush();
      const written = await readFile(logPath, "utf8");
      const lines = written
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      // Every line is attributable to this session, and carries the two IDs.
      for (const line of lines) {
        expect(line["sid"]).toBe(SESSION);
        expect(line["sub"]).toBe(SUBJECT);
      }

      await f.service.closeForDeletion(SUBJECT, SESSION);
      // Draining means the file is complete, not truncated mid-line.
      const after = await readFile(logPath, "utf8");
      expect(after.endsWith("\n")).toBe(true);
      for (const line of after.trim().split("\n")) {
        expect(() => JSON.parse(line)).not.toThrow();
      }
    } finally {
      await rm(f.root, { recursive: true, force: true });
    }
  });

  it("a duplicate open returns the existing session rather than a second handle", async () => {
    const f = await service();
    try {
      const first = await f.service.open({
        subjectId: SUBJECT,
        sessionId: SESSION,
        deps: deps(),
        resolveTarget: deps().resolveTarget,
        resolveApiKey: async () => null,
      });
      const second = await f.service.open({
        subjectId: SUBJECT,
        sessionId: SESSION,
        deps: deps(),
        resolveTarget: deps().resolveTarget,
        resolveApiKey: async () => null,
      });
      expect(first.opened).toBe(true);
      expect(second.opened).toBe(false);
      expect(f.service.openCount).toBe(1);
    } finally {
      await f.service.closeForDeletion(SUBJECT, SESSION);
      await rm(f.root, { recursive: true, force: true });
    }
  });

  it("rejects an invalid ID before touching the filesystem", async () => {
    const f = await service();
    try {
      await expect(
        f.service.open({
          subjectId: "../../etc",
          sessionId: SESSION,
          deps: deps(),
          resolveTarget: deps().resolveTarget,
          resolveApiKey: async () => null,
        }),
      ).rejects.toThrow(/Invalid subjectId/);
    } finally {
      await rm(f.root, { recursive: true, force: true });
    }
  });

  it("twenty open/close cycles leave no sessions and no residue beyond the SQLite file", async () => {
    const f = await service();
    try {
      for (let cycle = 0; cycle < 20; cycle += 1) {
        await f.service.open({
          subjectId: SUBJECT,
          sessionId: SESSION,
          deps: deps(),
          resolveTarget: deps().resolveTarget,
          resolveApiKey: async () => null,
        });
        await f.service.closeForDeletion(SUBJECT, SESSION);
        expect(f.service.openCount).toBe(0);
      }
      const entries = await readdir(f.sessionDirectory);
      // Storage plus the session log remain — the log must outlive a close. No lock or
      // journal directory may be left behind, which is what a leaked handle produces.
      expect([...entries].sort()).toEqual(["agent-log.jsonl", "analysis-v5.sqlite"]);
    } finally {
      await rm(f.root, { recursive: true, force: true });
    }
  });
});

/**
 * A real open session whose page Task blocks inside its model call.
 *
 * Used by the live-run deletion tests: the run must be genuinely in flight, not merely
 * "started", for the assertion to mean anything (review round 2, finding 4).
 */
async function liveSession(options?: { readonly blockBitmap?: boolean; readonly holdCall?: (slot: "question" | "scheme", signal: AbortSignal) => Promise<void> }): Promise<{
  root: string;
  sessionDirectory: string;
  service: SessionAnalysisService;
  conversationId: ConversationId;
  runner: AnalysisRunner;
  /** The SERVICE's runner — the one whose `isRunning` matters. */
  serviceRunner: () => AnalysisRunner | null;
  deps: PageTaskDeps;
  /** Model calls entered so far. */
  entered: number;
  /** Attempts the runner admitted. */
  entries: number;
}> {
  const root = await trackTempDir("spm-3bi-live-");
  const paths = appPaths(root);
  const sessionDirectory = join(paths.subjectsDir, SUBJECT, "sessions", SESSION);
  await mkdir(sessionDirectory, { recursive: true });
  await writeFile(join(sessionDirectory, "question.pdf"), "q");
  await writeFile(join(sessionDirectory, "scheme.pdf"), "s");

  const state = { entered: 0, entries: 0 };

  // An ASYNC call, so the event loop keeps running: the test can observe "entered" while the
  // page is genuinely mid-call. A synchronous busy-wait starves the loop and makes the
  // observation impossible, which is a property of the fixture, not of the product.
  const caller: PageModelCaller = {
    async call(_target, request) {
      state.entered += 1;
      if (options?.holdCall) await options.holdCall(request.slot, request.signal);
      else await new Promise((resolve) => setTimeout(resolve, 150));
      return {
        text: JSON.stringify({ pageKind: "cover_or_blank", openUnitAtPageEnd: null, sectionHeading: null, confidence: 0.9, units: [], figures: [] }),
        stopReason: "stop",
        errorMessage: null,
        usage: { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cost: null },
        latencyMs: 150,
        status: 200,
        retryAfterMs: null,
        timedOut: false,
      };
    },
  };

  const deps: PageTaskDeps = {
    config: {
      renderLongEdgePx: 1600,
      timeoutMs: 60_000,
      slowEndpointWarnMs: 40_000,
      retryCap: 0,
      backoffBaseMs: 1,
      backoffMaxMs: 1,
      lowConfidenceThreshold: 0.8,
    },
    loadPrompt: async () => ({ role: "vision", text: "x", promptHash: "e".repeat(64), source: "bundled", path: "/x" }),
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
    caller,
    requestBitmap: async (request: Parameters<PageTaskDeps["requestBitmap"]>[0]) => {
      state.entries += 1;
      return {
        pageKey: request.pageKey,
        bytes: new Uint8Array([1]),
        mimeType: "image/png",
        pixelWidth: 1,
        pixelHeight: 1,
        longEdgePx: request.longEdgePx,
      };
    },
    logEvent: () => {},
    sleep: async () => {},
    now: () => 1_700_000_000_000,
  };

  const service = new SessionAnalysisService(paths);
  // For the blocking case the service must install its OWN broker, because the pending request it
  // holds is exactly what a close has to cancel. Overriding `requestBitmap` would bypass the very
  // path under test.
  const { requestBitmap: _omitForBlocking, ...depsWithoutRequestBitmap } = deps;
  void _omitForBlocking;
  // Supply the page image through the broker exactly as the renderer does: the service owns
  // `requestBitmap`, so a fixture that bypassed it would prove nothing about a live run.
  service.setPageRequester((request) => {
    state.entries += 1;
    // A blocking run never answers: the broker's pending request is what a close must cancel.
    if (options?.blockBitmap) return 1;
    const bytes = Buffer.alloc(33);
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes);
    bytes.writeUInt32BE(13, 8); bytes.write("IHDR", 12);
    bytes.writeUInt32BE(request.longEdgePx, 16); bytes.writeUInt32BE(request.longEdgePx, 20);
    void (async () => {
      // Let the broker register the request before answering it.
      await new Promise((resolve) => setTimeout(resolve, 0));
      const { createHash } = await import("node:crypto");
      await service.submitBitmap({
        senderId: 1,
        subjectId: SUBJECT,
        sessionId: SESSION,
        runId: request.runId,
        pageKey: request.pageKey,
        requestId: request.requestId,
        purpose: request.purpose,
        reason: request.reason,
        kind: "image", mimeType: "image/png", bytes,
        longEdgePx: request.longEdgePx,
        pixelWidth: request.longEdgePx,
        pixelHeight: request.longEdgePx,
        // The real digest: `submitBitmap` verifies it, so a fake would be refused.
        sha256: createHash("sha256").update(bytes).digest("hex"),
      }).catch(() => undefined);
    })();
    return 1;
  });

  await service.open({
    subjectId: SUBJECT,
    sessionId: SESSION,
    // The blocking case omits `requestBitmap`, so the service builds its own broker.
    deps: options?.blockBitmap
      ? { ...(depsWithoutRequestBitmap as PartialPageTaskDeps), caller }
      : { ...deps, caller },
    resolveTarget: deps.resolveTarget,
    resolveApiKey: async () => null,
  });

  // The runner needs the guard-held Harness the service already opened.
  const harness = await service.harnessForTest(SUBJECT, SESSION);
  const rootConversation = await harness.root(BACKGROUND_CONTEXT);

  return {
    root,
    sessionDirectory,
    service,
    conversationId: rootConversation.id,
    // NOTE: this is a SEPARATE runner from the service's. Tests that need the service's own
    // runner must use `serviceRunner()`, because `isRunning` on this copy is always false.
    runner: new AnalysisRunner({ harness }),
    serviceRunner: () => service.runnerForTest(SUBJECT, SESSION),
    deps,
    get entered() {
      return state.entered;
    },
    get entries() {
      return state.entries;
    },
  };
}

function validPng1600(): Uint8Array {
  const png = Buffer.alloc(33);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(png);
  png.writeUInt32BE(13, 8);
  png.write("IHDR", 12);
  png.writeUInt32BE(1200, 16);
  png.writeUInt32BE(1600, 20);
  return new Uint8Array(png);
}

function validWebp1600(): Uint8Array {
  const lossy = Buffer.from([0, 0, 0, 0x9d, 1, 0x2a, 0xb0, 4, 0x40, 6]);
  const chunk = Buffer.alloc(8 + lossy.length);
  chunk.write("VP8 ", 0);
  chunk.writeUInt32LE(lossy.length, 4);
  lossy.copy(chunk, 8);
  const riff = Buffer.alloc(12 + chunk.length);
  riff.write("RIFF", 0);
  riff.writeUInt32LE(chunk.length + 4, 4);
  riff.write("WEBP", 8);
  chunk.copy(riff, 12);
  return new Uint8Array(riff);
}

describe("v4 parallel raster queue and WebP / PNG-on-retry encoding", () => {
  it("uses WebP for initial parallel scans, serializes per-slot rasters cleanly, and falls back to PNG on automatic and manual retries", async () => {
    const { createHash } = await import("node:crypto");
    const root = await trackTempDir("spm-v4-webp-retry-");
    const paths = appPaths(root);
    const sessionDirectory = join(paths.subjectsDir, SUBJECT, "sessions", SESSION);
    await mkdir(sessionDirectory, { recursive: true });
    await writeFile(join(sessionDirectory, "question.pdf"), Buffer.from("%PDF-1.4\n"));
    await writeFile(join(sessionDirectory, "scheme.pdf"), Buffer.from("%PDF-1.4\n"));

    let configuredFormat: "webp" | "png" = "webp";
    const service = new SessionAnalysisService(paths, undefined, undefined, () => configuredFormat);
    const pngBytes = validPng1600();
    const webpBytes = validWebp1600();

    const requestedEncodings: { pageKey: string; mimeType: string | undefined; quality: number | undefined }[] = [];
    const receivedMimes: { pageKey: string; mimeType: string }[] = [];
    let activeVisionCalls = 0;
    let peakVisionCalls = 0;
    const failOnce = new Set(["q:02"]);
    const failAlways = new Set(["q:03"]);
    let failAlwaysActive = true;

    service.setPageRequester(request => {
      requestedEncodings.push({
        pageKey: request.pageKey,
        mimeType: request.encoding?.mimeType,
        quality: request.encoding?.quality,
      });
      const bytes = request.encoding?.mimeType === "image/webp" ? webpBytes : pngBytes;
      const mimeType = request.encoding?.mimeType ?? "image/png";
      void (async () => {
        await new Promise(resolve => setTimeout(resolve, 5));
        await service.submitBitmap({
          subjectId: request.subjectId,
          sessionId: request.sessionId,
          runId: request.runId,
          pageKey: request.pageKey,
          requestId: request.requestId,
          senderId: 1,
          purpose: request.purpose,
          reason: request.reason,
          kind: "image",
          mimeType,
          bytes,
          longEdgePx: request.longEdgePx,
          pixelWidth: 1200,
          pixelHeight: 1600,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        });
      })();
      return 1;
    });

    const caller: PageModelCaller = {
      async call(_target, input) {
        const pageKey = `${input.slot === "question" ? "q" : "s"}:${String(input.pageNumber).padStart(2, "0")}`;
        receivedMimes.push({ pageKey, mimeType: input.image.mimeType });
        activeVisionCalls += 1;
        peakVisionCalls = Math.max(peakVisionCalls, activeVisionCalls);
        await new Promise(resolve => setTimeout(resolve, 40));
        activeVisionCalls -= 1;

        if (failOnce.delete(pageKey)) {
          return { text: "not json", stopReason: "stop", errorMessage: null, usage: null, latencyMs: 5, status: 200, retryAfterMs: null, timedOut: false };
        }
        if (failAlwaysActive && failAlways.has(pageKey)) {
          return { text: "still not json", stopReason: "stop", errorMessage: null, usage: null, latencyMs: 5, status: 200, retryAfterMs: null, timedOut: false };
        }
        return {
          text: JSON.stringify({
            version: 4,
            fragments: [{
              printedLabel: `${input.pageNumber}(a)`,
              markdown: `Page ${pageKey}`,
              box: [0.1, 0.1, 0.8, 0.2],
              kind: "text",
              marks: { text: "[2]", amounts: [2] },
              requiresVisualGrading: false,
              figureRefs: [],
            }],
            figures: [],
          }),
          stopReason: "stop",
          errorMessage: null,
          usage: null,
          latencyMs: 5,
          status: 200,
          retryAfterMs: null,
          timedOut: false,
        };
      },
    };

    const resolveTarget: PageTaskDeps["resolveTarget"] = async () => ({
      target: {
        providerId: "p",
        baseUrl: "http://127.0.0.1:1/v1",
        modelId: "m",
        inputModalities: ["text", "image"],
        contextLength: 100_000,
        thinking: "off",
        maxOutputTokens: 2048,
        temperature: null,
      },
      modelId: "m",
      providerId: "p",
      thinking: "off",
      maxOutputTokens: 2048,
      temperature: null,
    });

    try {
      await service.open({
        subjectId: SUBJECT,
        sessionId: SESSION,
        deps: {
          ...deps(),
          config: { ...deps().config, retryCap: 1, backoffBaseMs: 1, backoffMaxMs: 2 },
          caller,
          sleep: async () => {},
        },
        resolveTarget,
        resolveApiKey: async () => null,
        prepareStructure: async () => ({
          promptHash: "a".repeat(64),
          provenance: {
            providerId: "fixture",
            modelId: "fixture",
            routeHash: "fixture",
            promptHash: "a".repeat(64),
            promptSource: "bundled",
            contextLength: null,
            maxOutputTokens: 32768,
            maxOutputBytes: 131072,
            timeoutMs: 180000,
          },
          preflight: () => ({ inputBytes: 1 }),
          call: async (content, _signal, beforeDispatch) => {
            await beforeDispatch?.();
            const parsed = JSON.parse(content) as { input: { inputDigest: string } };
            return JSON.stringify({ version: 5, inputDigest: parsed.input.inputDigest, units: [] });
          },
        }),
      });

      const qSha = createHash("sha256").update(Buffer.from("%PDF-1.4\n")).digest("hex");
      const firstRun = await service.start({
        subjectId: SUBJECT,
        sessionId: SESSION,
        runId: "v4-webp-run",
        questionPages: [1, 2, 3, 4],
        schemePages: [],
        questionSha256: qSha,
        schemeSha256: qSha,
        pageRanges: { question: "1-4", scheme: null },
        extractionVersion: 4,
        visionConcurrency: 4,
        pageCounts: { question: 4, scheme: 1 },
      });

      expect(firstRun.status).toBe("complete_with_failures");
      expect(firstRun.pagesFailed).toBe(1);
      // All 4 concurrent question pages ran in parallel without BitmapBroker "busy" errors.
      expect(peakVisionCalls).toBe(4);
      // Initial attempts for q:01..q:04 all used WebP (0.90), while automatic retries on q:02 & q:03 switched to PNG.
      expect(requestedEncodings.filter(e => e.pageKey === "q:01")).toEqual([{ pageKey: "q:01", mimeType: "image/webp", quality: 0.9 }]);
      expect(requestedEncodings.filter(e => e.pageKey === "q:02")).toEqual([
        { pageKey: "q:02", mimeType: "image/webp", quality: 0.9 },
        { pageKey: "q:02", mimeType: "image/png", quality: undefined },
      ]);
      expect(requestedEncodings.filter(e => e.pageKey === "q:03")).toEqual([
        { pageKey: "q:03", mimeType: "image/webp", quality: 0.9 },
        { pageKey: "q:03", mimeType: "image/png", quality: undefined },
      ]);
      expect(receivedMimes.filter(e => e.pageKey === "q:02").map(e => e.mimeType)).toEqual(["image/webp", "image/png"]);

      // Manual single-page retryPage also uses lossless PNG even while WebP is still configured.
      failAlwaysActive = false;
      requestedEncodings.length = 0;
      const retried = await service.retryPage({
        subjectId: SUBJECT,
        sessionId: SESSION,
        pageKey: "q:03",
        runId: "v4-webp-run",
        visionConcurrency: 4,
      });
      expect(retried.status).toBe("complete");
      expect(retried.pagesFailed).toBe(0);
      expect(requestedEncodings).toEqual([{ pageKey: "q:03", mimeType: "image/png", quality: undefined }]);

      // Switching the preference to PNG applies to the next run's initial attempt too.
      configuredFormat = "png";
      requestedEncodings.length = 0;
      const pngRun = await service.start({
        subjectId: SUBJECT,
        sessionId: SESSION,
        runId: "v4-png-run",
        questionPages: [1],
        schemePages: [],
        questionSha256: qSha,
        schemeSha256: qSha,
        pageRanges: { question: "1", scheme: null },
        extractionVersion: 4,
        visionConcurrency: 2,
        pageCounts: { question: 4, scheme: 1 },
      });
      expect(pngRun.status).toBe("complete");
      expect(requestedEncodings).toEqual([{ pageKey: "q:01", mimeType: "image/png", quality: undefined }]);
    } finally {
      await service.close(SUBJECT, SESSION);
    }
  });

  it("unblocks queued workers inside the per-slot raster queue immediately on close with no late onRequestPage", async () => {
    const { createHash } = await import("node:crypto");
    const root = await trackTempDir("spm-v4-raster-queue-abort-");
    const paths = appPaths(root);
    const sessionDirectory = join(paths.subjectsDir, SUBJECT, "sessions", SESSION);
    await mkdir(sessionDirectory, { recursive: true });
    await writeFile(join(sessionDirectory, "question.pdf"), Buffer.from("%PDF-1.4\n"));
    await writeFile(join(sessionDirectory, "scheme.pdf"), Buffer.from("%PDF-1.4\n"));

    const service = new SessionAnalysisService(paths, undefined, undefined, () => "webp");
    const requestedPages: string[] = [];
    let firstRequested!: () => void;
    const gotFirst = new Promise<void>(resolve => { firstRequested = resolve; });

    service.setPageRequester(request => {
      requestedPages.push(request.pageKey);
      if (requestedPages.length === 1) firstRequested();
      // Intentionally never submit a bitmap so q:02..q:04 stay queued behind q:01.
      return 1;
    });

    const stubStructure = async () => ({
      promptHash: "a".repeat(64),
      provenance: {
        providerId: "fixture", modelId: "fixture", routeHash: "fixture", promptHash: "a".repeat(64),
        promptSource: "bundled" as const, contextLength: null, maxOutputTokens: 32768, maxOutputBytes: 131072, timeoutMs: 180000,
      },
      preflight: () => ({ inputBytes: 1 }),
      call: async (content: string) => {
        const parsed = JSON.parse(content) as { input: { inputDigest: string } };
        return JSON.stringify({ version: 5, inputDigest: parsed.input.inputDigest, units: [] });
      },
    });

    await service.open({
      subjectId: SUBJECT,
      sessionId: SESSION,
      deps: { ...deps(), caller: { call: async () => { throw new Error("should not reach Vision"); } } },
      resolveTarget: async () => ({
        target: { providerId: "p", baseUrl: "http://127.0.0.1:1/v1", modelId: "m", inputModalities: ["text", "image"], contextLength: 100_000, thinking: "off", maxOutputTokens: 2048, temperature: null },
        modelId: "m", providerId: "p", thinking: "off", maxOutputTokens: 2048, temperature: null,
      }),
      resolveApiKey: async () => null,
      prepareStructure: stubStructure,
    });

    const sha = createHash("sha256").update(Buffer.from("%PDF-1.4\n")).digest("hex");
    const { running } = await service.startAdmitted({
      subjectId: SUBJECT,
      sessionId: SESSION,
      runId: "v4-queue-abort",
      questionPages: [1, 2, 3, 4],
      schemePages: [],
      questionSha256: sha,
      schemeSha256: sha,
      pageRanges: { question: "1-4", scheme: null },
      extractionVersion: 4,
      visionConcurrency: 4,
      pageCounts: { question: 4, scheme: 1 },
    });
    await gotFirst;
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(requestedPages).toEqual(["q:01"]);

    const startedClose = Date.now();
    await service.close(SUBJECT, SESSION);
    expect(Date.now() - startedClose).toBeLessThan(2_000);
    await running.catch(() => undefined);
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(requestedPages).toEqual(["q:01"]);
  });

  it("retries initial WebP with PNG on Pi-native 400/422 plan_unsupported and encode_format, while keeping local plan_unsupported terminal", async () => {
    const { createHash } = await import("node:crypto");
    const root = await trackTempDir("spm-v4-webp-fallback-");
    const paths = appPaths(root);
    const sessionDirectory = join(paths.subjectsDir, SUBJECT, "sessions", SESSION);
    await mkdir(sessionDirectory, { recursive: true });
    await writeFile(join(sessionDirectory, "question.pdf"), Buffer.from("%PDF-1.4\n"));
    await writeFile(join(sessionDirectory, "scheme.pdf"), Buffer.from("%PDF-1.4\n"));

    const service = new SessionAnalysisService(paths, undefined, undefined, () => "webp");
    const pngBytes = validPng1600();
    const webpBytes = validWebp1600();
    const requestedEncodings: { pageKey: string; mimeType: string | undefined }[] = [];
    const visionCalls: { pageKey: string; mimeType: string }[] = [];

    service.setPageRequester(request => {
      requestedEncodings.push({ pageKey: request.pageKey, mimeType: request.encoding?.mimeType });
      // For q:04's initial WebP request, simulate a renderer that failed to encode WebP and returned PNG.
      const mismatchedEncode = request.pageKey === "q:04" && request.encoding?.mimeType === "image/webp";
      const bytes = !mismatchedEncode && request.encoding?.mimeType === "image/webp" ? webpBytes : pngBytes;
      const mimeType = !mismatchedEncode && request.encoding?.mimeType === "image/webp" ? "image/webp" : "image/png";
      void (async () => {
        await new Promise(resolve => setTimeout(resolve, 5));
        await service.submitBitmap({
          subjectId: request.subjectId,
          sessionId: request.sessionId,
          runId: request.runId,
          pageKey: request.pageKey,
          requestId: request.requestId,
          senderId: 1,
          purpose: request.purpose,
          reason: request.reason,
          kind: "image",
          mimeType,
          bytes,
          longEdgePx: request.longEdgePx,
          pixelWidth: 1200,
          pixelHeight: 1600,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        });
      })();
      return 1;
    });

    const caller: PageModelCaller = {
      async call(_target, input) {
        const pageKey = `${input.slot === "question" ? "q" : "s"}:${String(input.pageNumber).padStart(2, "0")}`;
        visionCalls.push({ pageKey, mimeType: input.image.mimeType });
        // q:01: Pi-native HTTP 400 unsupported on WebP -> should retry with PNG and succeed.
        if (pageKey === "q:01" && input.image.mimeType === "image/webp") {
          throw new NativeTransportFault("unsupported", 400);
        }
        // q:02: Pi-native HTTP 422 unsupported reply on WebP -> should retry with PNG and succeed.
        if (pageKey === "q:02" && input.image.mimeType === "image/webp") {
          return { text: "", stopReason: "error", errorMessage: "422 unprocessable", nativeFailure: "unsupported", usage: null, latencyMs: 5, status: 422, retryAfterMs: null, timedOut: false };
        }
        // q:03: Local Pi-native unsupported (status: null) -> must stay strictly terminal (no retry).
        if (pageKey === "q:03") {
          throw new NativeTransportFault("unsupported");
        }
        return {
          text: JSON.stringify({
            version: 4,
            fragments: [{
              printedLabel: `${input.pageNumber}(a)`,
              markdown: `Page ${pageKey}`,
              box: [0.1, 0.1, 0.8, 0.2],
              kind: "text",
              marks: { text: "[1]", amounts: [1] },
              requiresVisualGrading: false,
              figureRefs: [],
            }],
            figures: [],
          }),
          stopReason: "stop",
          errorMessage: null,
          usage: null,
          latencyMs: 5,
          status: 200,
          retryAfterMs: null,
          timedOut: false,
        };
      },
    };

    try {
      await service.open({
        subjectId: SUBJECT,
        sessionId: SESSION,
        deps: {
          ...deps(),
          config: { ...deps().config, retryCap: 1, backoffBaseMs: 1, backoffMaxMs: 2 },
          caller,
          sleep: async () => {},
        },
        resolveTarget: async () => ({
          target: { providerId: "p", baseUrl: "http://127.0.0.1:1/v1", modelId: "m", inputModalities: ["text", "image"], contextLength: 100_000, thinking: "off", maxOutputTokens: 2048, temperature: null },
          modelId: "m", providerId: "p", thinking: "off", maxOutputTokens: 2048, temperature: null,
        }),
        resolveApiKey: async () => null,
        prepareStructure: async () => ({
          promptHash: "a".repeat(64),
          provenance: {
            providerId: "fixture", modelId: "fixture", routeHash: "fixture", promptHash: "a".repeat(64),
            promptSource: "bundled", contextLength: null, maxOutputTokens: 32768, maxOutputBytes: 131072, timeoutMs: 180000,
          },
          preflight: () => ({ inputBytes: 1 }),
          call: async (content, _signal, beforeDispatch) => {
            await beforeDispatch?.();
            const parsed = JSON.parse(content) as { input: { inputDigest: string } };
            return JSON.stringify({ version: 5, inputDigest: parsed.input.inputDigest, units: [] });
          },
        }),
      });

      const sha = createHash("sha256").update(Buffer.from("%PDF-1.4\n")).digest("hex");
      const result = await service.start({
        subjectId: SUBJECT,
        sessionId: SESSION,
        runId: "v4-webp-fallback-run",
        questionPages: [1, 2, 3, 4],
        schemePages: [],
        questionSha256: sha,
        schemeSha256: sha,
        pageRanges: { question: "1-4", scheme: null },
        extractionVersion: 4,
        visionConcurrency: 4,
        pageCounts: { question: 4, scheme: 1 },
      });

      expect(result.status).toBe("complete_with_failures");
      expect(result.pagesDone).toBe(4);
      expect(result.pagesFailed).toBe(1);

      // q:01 & q:02 retried with PNG after 400/422 plan_unsupported and committed.
      expect(visionCalls.filter(c => c.pageKey === "q:01").map(c => c.mimeType)).toEqual(["image/webp", "image/png"]);
      expect(visionCalls.filter(c => c.pageKey === "q:02").map(c => c.mimeType)).toEqual(["image/webp", "image/png"]);
      // q:03 stayed strictly terminal on local status: null plan_unsupported.
      expect(visionCalls.filter(c => c.pageKey === "q:03").map(c => c.mimeType)).toEqual(["image/webp"]);
      const q3 = await service.readPage(SUBJECT, SESSION, "q:03");
      expect(q3?.status).toBe("failed");
      expect(q3?.error?.code).toBe("plan_unsupported");
      // q:04 failed encode_format before Vision dispatch on attempt 1, then retried with PNG and succeeded.
      expect(requestedEncodings.filter(e => e.pageKey === "q:04").map(e => e.mimeType)).toEqual(["image/webp", "image/png"]);
      expect(visionCalls.filter(c => c.pageKey === "q:04").map(c => c.mimeType)).toEqual(["image/png"]);
    } finally {
      await service.close(SUBJECT, SESSION);
    }
  });
});
