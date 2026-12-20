import { requestGate } from "../test-support/loopback.js";
import { rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/chord/context";
import { appPaths } from "../paths.js";
import {
  HarnessAlreadyOpenError,
  HarnessCloseFailedError,
  SessionHarnessManager,
  type HarnessLike,
} from "./harness-manager.js";
import { trackTempDir } from "../test-support/temp-dirs.js";

const SUBJECT = "0123456789abcdef0123456789abcdef";
const SESSION_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const SESSION_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const ctx = {} as Context;

interface FakeLog {
  created: number;
  resumed: number;
  closed: number;
}

/**
 * A factory whose open and close are *controllable*, so tests can force the exact
 * interleavings the review asked for instead of hoping for them.
 */
function controllable(log: FakeLog, opts: {
  openGate?: Promise<void>;
  closeGate?: Promise<void>;
  onClose?: () => void;
  closeThrows?: boolean;
} = {}) {
  return async (): Promise<{ harness: HarnessLike; detachLog: () => void }> => {
    log.created += 1;
    if (opts.openGate) await opts.openGate;
    return {
      harness: {
        resume() {
          log.resumed += 1;
        },
        async close() {
          opts.onClose?.();
          if (opts.closeGate) await opts.closeGate;
          if (opts.closeThrows) throw new Error("EBUSY: resource busy or locked");
          log.closed += 1;
        },
      },
      detachLog: () => {},
    };
  };
}

async function manager(createHarness: (p: string) => Promise<{ harness: HarnessLike; detachLog: () => void }>) {
  const paths = appPaths(join(await trackTempDir("spm-hm-"), "ud"));
  return new SessionHarnessManager(paths, { createHarness });
}

const freshLog = (): FakeLog => ({ created: 0, resumed: 0, closed: 0 });

describe("overlapping open — the guard holds ACROSS the await (finding 1)", () => {
  it("two concurrent opens run the factory exactly once and share the handle", async () => {
    const log = freshLog();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const m = await manager(controllable(log, { openGate: gate }));

    // Both calls issued BEFORE either completes — the real race.
    const first = m.open(SUBJECT, SESSION_A, ctx);
    const second = m.open(SUBJECT, SESSION_A, ctx);

    release();
    const [a, b] = await Promise.all([first, second]);

    // One factory call, one resume, and both callers got the same object.
    expect(log.created).toBe(1);
    expect(log.resumed).toBe(1);
    expect(a).toBe(b);
    expect(m.size).toBe(1);
  });

  it("a duplicate open returns the existing handle instead of throwing (§16b)", async () => {
    const log = freshLog();
    const m = await manager(controllable(log));
    const first = await m.open(SUBJECT, SESSION_A, ctx);
    const second = await m.open(SUBJECT, SESSION_A, ctx);
    expect(second).toBe(first);
    expect(log.created).toBe(1);
  });

  it("three concurrent opens still create one handle", async () => {
    const log = freshLog();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const m = await manager(controllable(log, { openGate: gate }));
    const all = [
      m.open(SUBJECT, SESSION_A, ctx),
      m.open(SUBJECT, SESSION_A, ctx),
      m.open(SUBJECT, SESSION_A, ctx),
    ];
    release();
    await Promise.all(all);
    expect(log.created).toBe(1);
  });

  it("refuses to reuse a CLOSING handle rather than reviving a dying one", async () => {
    const log = freshLog();
    const entered = requestGate();
    const { pending: closeGate, release: releaseClose } = requestGate();
    const m = await manager(controllable(log, { closeGate, onClose: entered.release }));

    await m.open(SUBJECT, SESSION_A, ctx);
    const closing = m.close(SUBJECT, SESSION_A, ctx);
    await entered.pending;
    expect(m.size).toBe(1);
    expect(m.stateOf(SUBJECT, SESSION_A)).toBe("closing");

    await expect(m.open(SUBJECT, SESSION_A, ctx)).rejects.toThrow(HarnessAlreadyOpenError);

    releaseClose();
    await closing;
    expect(m.size).toBe(0);
    // Only now may it be reopened, with a fresh factory call.
    await m.open(SUBJECT, SESSION_A, ctx);
    expect(log.created).toBe(2);
  });

  it("a failed open leaves no phantom guard entry", async () => {
    const m = await manager(async () => {
      throw new Error("open failed");
    });
    await expect(m.open(SUBJECT, SESSION_A, ctx)).rejects.toThrow("open failed");
    expect(m.size).toBe(0);
    expect(m.stateOf(SUBJECT, SESSION_A)).toBeUndefined();
  });

  it("distinct sessions created concurrently both get handles", async () => {
    const log = freshLog();
    const m = await manager(controllable(log));
    await Promise.all([
      m.open(SUBJECT, SESSION_A, ctx),
      m.open(SUBJECT, SESSION_B, ctx),
    ]);
    expect(log.created).toBe(2);
    expect(m.size).toBe(2);
  });
});

describe("close / delete ordering — a closing handle is still a handle (finding 1)", () => {
  it("closeForDeletion during an in-flight close does not report success early", async () => {
    const log = freshLog();
    const entered = requestGate();
    const { pending: closeGate, release: releaseClose } = requestGate();
    const m = await manager(controllable(log, { closeGate, onClose: entered.release }));
    await m.open(SUBJECT, SESSION_A, ctx);

    const closing = m.close(SUBJECT, SESSION_A, ctx);
    const deleting = m.closeForDeletion(SUBJECT, SESSION_A, ctx);

    // The delete check must be blocked, not resolved, while close is in progress.
    let deleteSettled = false;
    void deleting.then(
      () => {
        deleteSettled = true;
      },
      () => {
        deleteSettled = true;
      },
    );
    await new Promise<void>(resolve => setImmediate(resolve));
    await entered.pending;
    expect(deleteSettled).toBe(false);
    expect(m.stateOf(SUBJECT, SESSION_A)).toBe("closing");

    releaseClose();
    await Promise.all([closing, deleting]);
    expect(m.size).toBe(0);
  });

  it("after a failed close, closeForDeletion refuses AGAIN on a repeat call", async () => {
    const log = freshLog();
    const m = await manager(controllable(log, { closeThrows: true }));
    await m.open(SUBJECT, SESSION_A, ctx);

    await expect(m.closeForDeletion(SUBJECT, SESSION_A, ctx)).rejects.toThrow(
      HarnessCloseFailedError,
    );
    // The handle stays recorded, so the second check cannot conclude "safe".
    expect(m.stateOf(SUBJECT, SESSION_A)).toBe("failed");
    expect(m.size).toBe(1);

    await expect(m.closeForDeletion(SUBJECT, SESSION_A, ctx)).rejects.toThrow(
      HarnessCloseFailedError,
    );
    // A plain close after a failure also keeps failing loudly (§16b).
    await expect(m.close(SUBJECT, SESSION_A, ctx)).rejects.toThrow(HarnessCloseFailedError);
    expect(m.size).toBe(1);
  });

  it("a failed close is never swallowed and the handle is not lost", async () => {
    const log = freshLog();
    const m = await manager(controllable(log, { closeThrows: true }));
    await m.open(SUBJECT, SESSION_A, ctx);
    await expect(m.close(SUBJECT, SESSION_A, ctx)).rejects.toThrow(HarnessCloseFailedError);
    expect(m.size).toBe(1);
  });

  it("closeForDeletion on a never-opened session is a no-op", async () => {
    const log = freshLog();
    const m = await manager(controllable(log));
    await expect(m.closeForDeletion(SUBJECT, SESSION_A, ctx)).resolves.toBeUndefined();
    expect(log.closed).toBe(0);
  });

  it("successful closeForDeletion closes exactly once", async () => {
    const log = freshLog();
    const m = await manager(controllable(log));
    await m.open(SUBJECT, SESSION_A, ctx);
    await m.closeForDeletion(SUBJECT, SESSION_A, ctx);
    expect(log.closed).toBe(1);
    expect(m.size).toBe(0);
  });

  it("closeForSubject closes only that subject", async () => {
    const log = freshLog();
    const m = await manager(controllable(log));
    const other = "11111111111111111111111111111111";
    await m.open(SUBJECT, SESSION_A, ctx);
    await m.open(SUBJECT, SESSION_B, ctx);
    await m.open(other, SESSION_A, ctx);

    await m.closeForSubject(SUBJECT, ctx);

    expect(m.stateOf(SUBJECT, SESSION_A)).toBeUndefined();
    expect(m.stateOf(SUBJECT, SESSION_B)).toBeUndefined();
    expect(m.stateOf(other, SESSION_A)).toBe("open");
    expect(m.size).toBe(1);
  });

  it("20 open/close cycles return to zero handles", async () => {
    const log = freshLog();
    const m = await manager(controllable(log));
    for (let i = 0; i < 20; i += 1) {
      const sessionId = i.toString(16).padStart(32, "0");
      await m.open(SUBJECT, sessionId, ctx);
      expect(m.size).toBe(1);
      await m.closeForDeletion(SUBJECT, sessionId, ctx);
      expect(m.size).toBe(0);
    }
    expect(log.created).toBe(20);
    expect(log.closed).toBe(20);
  });

  it("closeAll clears everything", async () => {
    const log = freshLog();
    const m = await manager(controllable(log));
    await m.open(SUBJECT, SESSION_A, ctx);
    await m.open(SUBJECT, SESSION_B, ctx);
    await m.closeAll(ctx);
    expect(m.size).toBe(0);
  });
});

describe("Round 2: one shared close operation (finding: later callers awaited open)", () => {
  it("a caller arriving AFTER close starts waits for it instead of returning early", async () => {
    const log = freshLog();
    const entered = requestGate();
    const { pending: closeGate, release: releaseClose } = requestGate();
    const m = await manager(controllable(log, { closeGate, onClose: entered.release }));
    await m.open(SUBJECT, SESSION_A, ctx);

    // First close starts the operation and blocks on the gate.
    const first = m.close(SUBJECT, SESSION_A, ctx);
    await entered.pending;

    // Second caller arrives strictly AFTER the close began.
    let secondSettled = false;
    const second = m.closeForDeletion(SUBJECT, SESSION_A, ctx).then(
      () => {
        secondSettled = true;
      },
      () => {
        secondSettled = true;
      },
    );

    // It must NOT settle while the underlying close is still running.
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(secondSettled).toBe(false);
    expect(m.stateOf(SUBJECT, SESSION_A)).toBe("closing");

    releaseClose();
    await Promise.all([first, second]);
    // Exactly ONE close invocation, despite two callers.
    expect(log.closed).toBe(1);
    expect(m.size).toBe(0);
  });

  it("two callers both arriving before close starts share ONE close invocation", async () => {
    const log = freshLog();
    const m = await manager(controllable(log));
    await m.open(SUBJECT, SESSION_A, ctx);

    await Promise.all([
      m.close(SUBJECT, SESSION_A, ctx),
      m.closeForDeletion(SUBJECT, SESSION_A, ctx),
    ]);
    expect(log.closed).toBe(1);
    expect(m.size).toBe(0);
  });

  it("three overlapping closes still invoke close exactly once", async () => {
    const log = freshLog();
    const entered = requestGate();
    const { pending: closeGate, release: releaseClose } = requestGate();
    const m = await manager(controllable(log, { closeGate, onClose: entered.release }));
    await m.open(SUBJECT, SESSION_A, ctx);

    const all = [
      m.close(SUBJECT, SESSION_A, ctx),
      m.close(SUBJECT, SESSION_A, ctx),
      m.closeForDeletion(SUBJECT, SESSION_A, ctx),
    ];
    await entered.pending;
    releaseClose();
    await Promise.all(all);
    expect(log.closed).toBe(1);
  });

  it("all callers observe the SAME failure when the shared close fails", async () => {
    const log = freshLog();
    const entered = requestGate();
    const { pending: closeGate, release: releaseClose } = requestGate();
    const m = await manager(
      async () => {
        log.created += 1;
        return {
          harness: {
            resume() {
              log.resumed += 1;
            },
            async close() {
              entered.release();
              await closeGate;
              throw new Error("EBUSY: shared failure");
            },
          },
          detachLog: () => {},
        };
      },
    );
    await m.open(SUBJECT, SESSION_A, ctx);

    const first = m.close(SUBJECT, SESSION_A, ctx).catch((e: unknown) => e);
    await entered.pending;
    const second = m.closeForDeletion(SUBJECT, SESSION_A, ctx).catch((e: unknown) => e);

    releaseClose();
    const [a, b] = await Promise.all([first, second]);
    expect(a).toBeInstanceOf(HarnessCloseFailedError);
    expect(b).toBeInstanceOf(HarnessCloseFailedError);
    // Entry stays guarded after the failure.
    expect(m.stateOf(SUBJECT, SESSION_A)).toBe("failed");
    expect(m.size).toBe(1);
  });

  it("drains the session log before reporting close success", async () => {
    const log = freshLog();
    let drained = false;
    const entered = requestGate();
    let releaseDrain!: () => void;
    const drainGate = new Promise<void>((resolve) => {
      releaseDrain = resolve;
    });
    const m = await manager(async () => {
      log.created += 1;
      return {
        harness: {
          resume() {},
          async close() {
            log.closed += 1;
          },
        },
        detachLog: () => {},
        drainLog: async () => {
          entered.release();
          await drainGate;
          drained = true;
        },
      };
    });
    await m.open(SUBJECT, SESSION_A, ctx);

    let closeSettled = false;
    const closing = m.close(SUBJECT, SESSION_A, ctx).then(() => {
      closeSettled = true;
    });

    await entered.pending;
    // close() must not report success while the log is still draining.
    expect(closeSettled).toBe(false);
    releaseDrain();
    await closing;
    expect(drained).toBe(true);
    expect(m.size).toBe(0);
  });
});

describe("real SQLite — open and close through a real Durable Harness", () => {
  it("opens a real session.sqlite, then closes it and removes the folder", async () => {
    const root = await trackTempDir("spm-hm-real-");
    const paths = appPaths(join(root, "ud"));
    const { createRealHarness } = await import("./harness-manager.js");
    const { createRegistry } = await import("@earendil-works/pi-durable");

    const m = new SessionHarnessManager(paths, {
      createHarness: (storagePath) =>
        createRealHarness(
          storagePath,
          {
            models: () => ({}) as never,
            registry: createRegistry(),
            onReport: () => {},
          },
          BACKGROUND_CONTEXT,
        ),
    });

    const storagePath = m.storagePath(SUBJECT, SESSION_A);

    await m.open(SUBJECT, SESSION_A, BACKGROUND_CONTEXT);
    expect(m.stateOf(SUBJECT, SESSION_A)).toBe("open");
    // The SQLite file really exists on disk.
    const info = await stat(storagePath);
    expect(info.isFile()).toBe(true);

    await m.closeForDeletion(SUBJECT, SESSION_A, BACKGROUND_CONTEXT);
    expect(m.size).toBe(0);

    // With the handle released, removing the session directory must not EBUSY.
    const dir = join(paths.subjectsDir, SUBJECT, "sessions", SESSION_A);
    await expect(rm(dir, { recursive: true, force: true })).resolves.toBeUndefined();
    await rm(root, { recursive: true, force: true });
  }, 30_000);

  it("two real handles for different sessions coexist and both close", async () => {
    const root = await trackTempDir("spm-hm-real2-");
    const paths = appPaths(join(root, "ud"));
    const { createRealHarness } = await import("./harness-manager.js");
    const { createRegistry } = await import("@earendil-works/pi-durable");

    const m = new SessionHarnessManager(paths, {
      createHarness: (storagePath) =>
        createRealHarness(
          storagePath,
          { models: () => ({}) as never, registry: createRegistry(), onReport: () => {} },
          BACKGROUND_CONTEXT,
        ),
    });

    await Promise.all([
      m.open(SUBJECT, SESSION_A, BACKGROUND_CONTEXT),
      m.open(SUBJECT, SESSION_B, BACKGROUND_CONTEXT),
    ]);
    expect(m.size).toBe(2);

    await m.closeAll(BACKGROUND_CONTEXT);
    expect(m.size).toBe(0);
    await rm(root, { recursive: true, force: true });
  }, 30_000);
});
