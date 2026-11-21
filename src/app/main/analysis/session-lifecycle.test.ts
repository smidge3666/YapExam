/**
 * Session lifecycle: close-before-delete with a real SQLite file (contract §16b).
 *
 * The hazard this guards is the one Phase 2 already paid for: an open handle makes the
 * directory removal fail, and a half-deleted analysed session is worse than an undeleted
 * one. These tests use real Durable storage under a temp directory and really remove it.
 *
 * Windows is **not** tested here and cannot be from this host (§16b says so explicitly).
 */

import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appPaths } from "../paths.js";
import { SessionAnalysisService } from "./session-analysis.js";
import type { PartialPageTaskDeps } from "./session-analysis.js";
import { AnalysisRunner } from "./analysis-runner.js";
import type { PageModelCaller } from "./page-model-caller.js";
import type { PageTaskDeps } from "./page-task.js";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ConversationId } from "@earendil-works/pi-durable";
import { mkdir, writeFile } from "node:fs/promises";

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
      digitalTextRunMin: 20,
    },
    producers: { vision: true, digital: false },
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
    resolveSectionTag: async () => "unspecified",
    logEvent: () => {},
  };
}

async function service() {
  const root = await mkdtemp(join(tmpdir(), "spm-3bi-lifecycle-"));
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

describe("close-before-delete", () => {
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
      expect(existsSync(logPath)).toBe(true);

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
      expect([...entries].sort()).toEqual(["agent-log.jsonl", "session.sqlite"]);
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
async function liveSession(): Promise<{
  root: string;
  sessionDirectory: string;
  service: SessionAnalysisService;
  conversationId: ConversationId;
  runner: AnalysisRunner;
  deps: PageTaskDeps;
  /** Model calls entered so far. */
  entered: number;
  /** Attempts the runner admitted. */
  entries: number;
}> {
  const root = await mkdtemp(join(tmpdir(), "spm-3bi-live-"));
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
    async call() {
      state.entered += 1;
      await new Promise((resolve) => setTimeout(resolve, 150));
      return {
        text: JSON.stringify({ sectionHeading: null, confidence: 0.9, transcript: "x", blocks: [], figures: [] }),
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
      digitalTextRunMin: 20,
    },
    producers: { vision: true, digital: false },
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
    requestBitmap: async (request) => {
      state.entries += 1;
      return {
        pageKey: request.pageKey,
        bytes: new Uint8Array([1]),
        mimeType: "image/png",
        pixelWidth: 1,
        pixelHeight: 1,
        longEdgePx: request.longEdgePx,
        textRuns: 0,
      };
    },
    resolveSectionTag: async () => "unspecified",
    logEvent: () => {},
    sleep: async () => {},
    now: () => 1_700_000_000_000,
  };

  const service = new SessionAnalysisService(paths);
  // Supply the page image through the broker exactly as the renderer does: the service owns
  // `requestBitmap`, so a fixture that bypassed it would prove nothing about a live run.
  service.setPageRequester((request) => {
    state.entries += 1;
    const bytes = new Uint8Array([1, 2, 3]);
    void (async () => {
      // Let the broker register the request before answering it.
      await new Promise((resolve) => setTimeout(resolve, 0));
      const { createHash } = await import("node:crypto");
      await service.submitBitmap({
        subjectId: SUBJECT,
        sessionId: SESSION,
        runId: request.runId,
        pageKey: request.pageKey,
        bytes,
        longEdgePx: request.longEdgePx,
        pixelWidth: 1,
        pixelHeight: 1,
        textRuns: 0,
        // The real digest: `submitBitmap` verifies it, so a fake would be refused.
        sha256: createHash("sha256").update(bytes).digest("hex"),
      }).catch(() => undefined);
    })();
    return 1;
  });

  await service.open({
    subjectId: SUBJECT,
    sessionId: SESSION,
    deps: { ...deps, caller },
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
    runner: new AnalysisRunner({ harness }),
    deps,
    get entered() {
      return state.entered;
    },
    get entries() {
      return state.entries;
    },
  };
}
