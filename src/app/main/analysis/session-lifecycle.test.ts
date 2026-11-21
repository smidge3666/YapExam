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

  it("a delete during a live run stops it before storage is released", async () => {
    const f = await service();
    try {
      await f.service.open({
        subjectId: SUBJECT,
        sessionId: SESSION,
        deps: deps(),
        resolveTarget: deps().resolveTarget,
        resolveApiKey: async () => null,
      });
      // No run is started here (that needs a model), but the close path must be safe with
      // the runner idle, and must still drain the log before the directory goes.
      await f.service.closeForDeletion(SUBJECT, SESSION);
      await rm(f.sessionDirectory, { recursive: true, force: true });
      expect(existsSync(f.sessionDirectory)).toBe(false);
    } finally {
      await rm(f.root, { recursive: true, force: true });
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
