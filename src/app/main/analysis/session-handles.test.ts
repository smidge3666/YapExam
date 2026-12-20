import { readdir, readFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { log } from "../logger.js";
import { SUBJECT, SESSION, deps, service, liveSession } from "../test-support/session-fixture.js";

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

describe("session handles", () => {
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
