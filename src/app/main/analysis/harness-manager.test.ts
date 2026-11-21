import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { Context } from "@earendil-works/chord/context";
import { appPaths } from "../paths.js";
import {
  createRealHarness,
  HarnessAlreadyOpenError,
  HarnessCloseFailedError,
  SessionHarnessManager,
} from "./harness-manager.js";

const SUBJECT = "0123456789abcdef0123456789abcdef";
const SESSION_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const SESSION_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

/** A fake context: these tests never touch a real Harness. */
const ctx = {} as Context;

function fakeFactory(log: { opened: string[]; closed: string[]; resumed: number }) {
  return async () => ({
    harness: {
      resume() {
        log.resumed += 1;
      },
      async close() {
        log.closed.push("x");
      },
    },
    detachLog: () => {},
  });
}

async function manager(): Promise<SessionHarnessManager> {
  const paths = appPaths(join(await mkdtemp(join(tmpdir(), "spm-h-")), "ud"));
  return new SessionHarnessManager(paths);
}

describe("SessionHarnessManager — one Harness per session (contract §16b, §4A.7)", () => {
  it("opens a session and resumes before work runs (§19.2 assertion 2)", async () => {
    const m = await manager();
    const state = { opened: [], closed: [], resumed: 0 };
    const harness = await m.open(SUBJECT, SESSION_A, fakeFactory(state), ctx);
    expect(harness).toBeDefined();
    expect(state.resumed).toBe(1);
    expect(m.isOpen(SUBJECT, SESSION_A)).toBe(true);
    expect(m.size).toBe(1);
  });

  it("refuses a second simultaneous open of the same session", async () => {
    const m = await manager();
    const state = { opened: [], closed: [], resumed: 0 };
    const factory = fakeFactory(state);
    await m.open(SUBJECT, SESSION_A, factory, ctx);
    await expect(m.open(SUBJECT, SESSION_A, factory, ctx)).rejects.toThrow(
      HarnessAlreadyOpenError,
    );
    expect(m.size).toBe(1);
  });

  it("allows the same session id under a different subject (distinct key)", async () => {
    const m = await manager();
    const state = { opened: [], closed: [], resumed: 0 };
    const factory = fakeFactory(state);
    const other = "11111111111111111111111111111111";
    await m.open(SUBJECT, SESSION_A, factory, ctx);
    await m.open(other, SESSION_A, factory, ctx);
    expect(m.size).toBe(2);
  });

  it("opens two different sessions concurrently without collapsing them", async () => {
    const m = await manager();
    const state = { opened: [], closed: [], resumed: 0 };
    const factory = fakeFactory(state);
    await Promise.all([
      m.open(SUBJECT, SESSION_A, factory, ctx),
      m.open(SUBJECT, SESSION_B, factory, ctx),
    ]);
    expect(m.size).toBe(2);
  });

  it("close is idempotent for a session that was never opened", async () => {
    const m = await manager();
    await expect(m.close(SUBJECT, SESSION_A, ctx)).resolves.toBeUndefined();
    expect(m.size).toBe(0);
  });

  it("close removes the handle and allows reopening", async () => {
    const m = await manager();
    const state = { opened: [], closed: [], resumed: 0 };
    const factory = fakeFactory(state);
    await m.open(SUBJECT, SESSION_A, factory, ctx);
    await m.close(SUBJECT, SESSION_A, ctx);
    expect(m.isOpen(SUBJECT, SESSION_A)).toBe(false);
    await expect(m.open(SUBJECT, SESSION_A, factory, ctx)).resolves.toBeDefined();
  });

  it("closeForDeletion closes before the caller deletes", async () => {
    const m = await manager();
    const state = { opened: [], closed: [], resumed: 0 };
    await m.open(SUBJECT, SESSION_A, fakeFactory(state), ctx);
    await m.closeForDeletion(SUBJECT, SESSION_A, ctx);
    expect(state.closed).toHaveLength(1);
    expect(m.isOpen(SUBJECT, SESSION_A)).toBe(false);
  });

  it("a failed close is surfaced, and closeForDeletion refuses to continue", async () => {
    const m = await manager();
    const factory = async () => ({
      harness: {
        resume() {},
        async close() {
          throw new Error("EBUSY: resource busy or locked");
        },
      },
      detachLog: () => {},
    });
    await m.open(SUBJECT, SESSION_A, factory, ctx);
    await expect(m.closeForDeletion(SUBJECT, SESSION_A, ctx)).rejects.toThrow(
      HarnessCloseFailedError,
    );
  });

  it("closeForSubject closes only that subject's sessions", async () => {
    const m = await manager();
    const state = { opened: [], closed: [], resumed: 0 };
    const factory = fakeFactory(state);
    const other = "11111111111111111111111111111111";
    await m.open(SUBJECT, SESSION_A, factory, ctx);
    await m.open(SUBJECT, SESSION_B, factory, ctx);
    await m.open(other, SESSION_A, factory, ctx);

    await m.closeForSubject(SUBJECT, ctx);

    expect(m.isOpen(SUBJECT, SESSION_A)).toBe(false);
    expect(m.isOpen(SUBJECT, SESSION_B)).toBe(false);
    expect(m.isOpen(other, SESSION_A)).toBe(true);
    expect(m.size).toBe(1);
  });

  it("closeAll returns to zero handles (20-cycle leak shape)", async () => {
    const m = await manager();
    const state = { opened: [], closed: [], resumed: 0 };
    const factory = fakeFactory(state);
    for (let i = 0; i < 20; i += 1) {
      const sessionId = i.toString(16).padStart(32, "0");
      await m.open(SUBJECT, sessionId, factory, ctx);
      expect(m.size).toBe(1);
      await m.close(SUBJECT, sessionId, ctx);
      expect(m.size).toBe(0);
    }
    await m.open(SUBJECT, SESSION_A, factory, ctx);
    await m.closeAll(ctx);
    expect(m.size).toBe(0);
  });

  it("does not hold a handle when createHarness throws", async () => {
    const m = await manager();
    const factory = vi.fn(async () => {
      throw new Error("open failed");
    });
    await expect(m.open(SUBJECT, SESSION_A, factory, ctx)).rejects.toThrow("open failed");
    expect(m.size).toBe(0);
    expect(m.isOpen(SUBJECT, SESSION_A)).toBe(false);
  });
});

describe("createRealHarness — the load boundary stays in durable.ts", () => {
  it("is exported and callable (smoke: real Durable wiring exists)", () => {
    expect(typeof createRealHarness).toBe("function");
  });
});
