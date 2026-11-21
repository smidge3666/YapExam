/**
 * Session lifecycle: close-before-delete with a real SQLite file (contract §16b).
 *
 * The hazard this guards is the one Phase 2 already paid for: an open handle makes the
 * directory removal fail, and a half-deleted analysed session is worse than an undeleted
 * one. These tests use real Durable storage under a temp directory and really remove it.
 *
 * Windows is **not** tested here and cannot be from this host (§16b says so explicitly).
 */

import { mkdtemp, readdir, rm } from "node:fs/promises";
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
      retryCap: 0,
      backoffBaseMs: 1,
      backoffMaxMs: 1,
      slowEndpointWarnMs: 40_000,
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
      // Only storage artefacts remain; no leaked lock or journal directory.
      expect(entries.every((name) => name.startsWith("session.sqlite"))).toBe(true);
    } finally {
      await rm(f.root, { recursive: true, force: true });
    }
  });
});
