/**
 * One Harness per session, over that session's SQLite file (contract §16b).
 *
 * Rules this module exists to enforce, each of which has a real failure mode:
 *
 * 1. **One Harness per session at a time.** Durable documents "one process writes
 *    a storage at a time"; opening the same session twice is a duplicate-handle bug
 *    the review process checks for. The guard here is an in-memory map keyed by
 *    `${subjectId}/${sessionId}`, which is stronger than relying on the SQLite lock
 *    because it fails fast with a typed error instead of an opaque storage error.
 * 2. **Close before delete.** The SQLite handle is the same EBUSY hazard Phase 2
 *    hit with PDF handles. `closeForDeletion` awaits `close()` and returns a typed
 *    result, so the caller can refuse to delete when the close failed.
 * 3. **Close on session switch.** `closeForSubject`/`closeAll` exist so switching
 *    sessions or subjects does not leak handles.
 *
 * The dynamic import boundary stays in `durable.ts` (spec §22.6); nothing here
 * statically imports the package.
 */

import { join } from "node:path";
import type { Context } from "@earendil-works/chord/context";
import { log } from "../logger.js";
import type { AppPaths } from "../paths.js";
import { sessionDir } from "../paths.js";
import { loadDurable } from "../durable.js";

/** Minimal structural type for the pieces this module uses. */
interface HarnessLike {
  resume(): void;
  close(context: Context): Promise<void>;
}

interface Handle {
  readonly key: string;
  readonly harness: HarnessLike;
  readonly closeLog: () => void;
}

/** Raised when a session's storage is already open in this process. */
export class HarnessAlreadyOpenError extends Error {
  constructor(readonly key: string) {
    super(`storage for ${key} is already open in this process (contract §4A.7 double-open guard)`);
    this.name = "HarnessAlreadyOpenError";
  }
}

/** Raised when `close()` failed and the caller asked to delete anyway. */
export class HarnessCloseFailedError extends Error {
  constructor(
    readonly key: string,
    override readonly cause: unknown,
  ) {
    super(`close() failed for ${key}; refusing to continue with a live storage handle`);
    this.name = "HarnessCloseFailedError";
  }
}

/**
 * Owns the open Harnesses. One instance per Electron main process.
 *
 * Not a singleton export: `index.ts` constructs it and passes it to the IPC layer,
 * so tests can build their own without global state leaking between cases.
 */
export class SessionHarnessManager {
  /** Session key → open handle. Presence is the double-open guard. */
  readonly #open = new Map<string, Handle>();

  constructor(private readonly paths: AppPaths) {}

  #key(subjectId: string, sessionId: string): string {
    return `${subjectId}/${sessionId}`;
  }

  /** Storage file for a session. Inside the session dir, so deletion takes it. */
  #storagePath(subjectId: string, sessionId: string): string {
    return join(sessionDir(this.paths, subjectId, sessionId), "session.sqlite");
  }

  isOpen(subjectId: string, sessionId: string): boolean {
    return this.#open.has(this.#key(subjectId, sessionId));
  }

  /** Number of live handles. Used by the leak/cycle checks. */
  get size(): number {
    return this.#open.size;
  }

  /**
   * Open the Harness for a session.
   *
   * `createHarness` is injected rather than imported so this module never holds a
   * static Pi Durable reference and so tests can substitute a fake. The caller
   * supplies `onReport` wiring (toast + log) and the registry.
   */
  async open(
    subjectId: string,
    sessionId: string,
    createHarness: (storagePath: string) => Promise<{ harness: HarnessLike; detachLog: () => void }>,
    context: Context,
  ): Promise<HarnessLike> {
    const key = this.#key(subjectId, sessionId);

    const existing = this.#open.get(key);
    if (existing) {
      log.error("analysis.harness.already_open", `storage already open for ${key}`, undefined, {
        sessionId,
      });
      throw new HarnessAlreadyOpenError(key);
    }

    const storagePath = this.#storagePath(subjectId, sessionId);
    const { harness, detachLog } = await createHarness(storagePath);

    // `resume()` before work is expected to run (contract §19.2 assertion 2).
    harness.resume();

    this.#open.set(key, { key, harness, closeLog: detachLog });
    log.info("analysis.harness.open", "session harness opened", { sessionId });
    return harness;
  }

  /**
   * Close a session's Harness. Idempotent: closing an unopened session is a no-op,
   * so session-switch code can call it unconditionally.
   */
  async close(subjectId: string, sessionId: string, context: Context): Promise<void> {
    const key = this.#key(subjectId, sessionId);
    const handle = this.#open.get(key);
    if (!handle) return;

    this.#open.delete(key);
    try {
      await handle.harness.close(context);
      log.info("analysis.harness.close", "session harness closed", { sessionId });
    } catch (error) {
      log.error("analysis.harness.close_failed", `close() failed for ${key}`, error, { sessionId });
      throw new HarnessCloseFailedError(key, error);
    } finally {
      handle.closeLog();
    }
  }

  /**
   * Close a Harness **before** a delete, and refuse to continue if it failed.
   *
   * Returns normally only when the storage is provably closed. The caller must not
   * unlink the session folder otherwise (contract §16b: same EBUSY hazard as
   * Phase 2's PDF handles).
   */
  async closeForDeletion(subjectId: string, sessionId: string, context: Context): Promise<void> {
    const key = this.#key(subjectId, sessionId);
    if (!this.#open.has(key)) return; // never opened → nothing holds the file
    await this.close(subjectId, sessionId, context);
    if (this.#open.has(key)) throw new HarnessCloseFailedError(key, undefined);
  }

  /** Close every Harness belonging to a subject. Used on subject delete/switch. */
  async closeForSubject(subjectId: string, context: Context): Promise<void> {
    const prefix = `${subjectId}/`;
    const ids = [...this.#open.keys()]
      .filter((key) => key.startsWith(prefix))
      .map((key) => key.slice(prefix.length));
    for (const sessionId of ids) await this.close(subjectId, sessionId, context);
  }

  /** Close everything. Used on app quit. */
  async closeAll(context: Context): Promise<void> {
    const entries = [...this.#open.keys()];
    for (const key of entries) {
      const [subjectId, sessionId] = key.split("/");
      if (subjectId && sessionId) await this.close(subjectId, sessionId, context);
    }
  }
}

/**
 * Convenience wrapper that opens a real Durable Harness with the standard wiring.
 *
 * Kept here (not in `index.ts`) so both the product path and tests share one
 * definition of "a session Harness". `loadDurable()` remains the only import
 * boundary.
 */
export async function createRealHarness(
  storagePath: string,
  options: {
    readonly models: unknown;
    readonly registry: unknown;
    readonly onReport: (report: { kind: string; error: unknown }) => void;
  },
  context: Context,
): Promise<{ harness: HarnessLike; detachLog: () => void }> {
  const durable = await loadDurable();
  const storage = await (
    durable.openNodeSqliteStorage as (p: string) => Promise<unknown>
  )(storagePath);

  const harness = await (
    durable.Harness as {
      open: (s: unknown, o: unknown, c: Context) => Promise<HarnessLike>;
    }
  ).open(
    storage,
    {
      models: options.models,
      registry: options.registry,
      onReport: options.onReport,
    },
    context,
  );

  return { harness, detachLog: () => {} };
}
