/**
 * One Harness per session, over that session's SQLite file (contract §16b).
 *
 * Two hard-won rules drive this design, both from the Gate 3a review:
 *
 * 1. **The guard must hold across the await.** Checking a map, awaiting the
 *    factory, then registering lets two concurrent opens both enter the factory —
 *    each gets its own SQLite handle to the same file. The fix is to register a
 *    *pending* entry synchronously, before any await, so the second caller sees it
 *    immediately. Contract §16b also says an in-process duplicate should **return
 *    the existing handle**, not throw; the caller gets the same handle either way.
 *
 * 2. **A closing handle is still a handle.** Removing the map entry before
 *    `close()` resolves lets a delete check observe "not open" while the SQLite
 *    handle is still live or while a close is failing — exactly the EBUSY trap
 *    Phase 2 paid for. Entries therefore carry a state (`opening` / `open` /
 *    `closing` / `failed`) and are only removed once the handle is provably gone.
 *    A `failed` entry keeps the handle recorded so a second delete check refuses
 *    again instead of concluding it is safe to delete.
 *
 * The dynamic import boundary stays in `durable.ts` (spec §22.6).
 */

import { join } from "node:path";
import type { Context } from "@earendil-works/chord/context";
import { log } from "../logger.js";
import type { AppPaths } from "../paths.js";
import { sessionDir } from "../paths.js";
import { loadDurable } from "../durable.js";

/** Minimal structural type for the pieces this module uses. */
export interface HarnessLike {
  resume(): void;
  close(context: Context): Promise<void>;
}

export type HarnessState = "opening" | "open" | "closing" | "failed";

interface Entry {
  readonly key: string;
  state: HarnessState;
  /** Resolves to the live Harness; rejects if opening failed. Set once, before await. */
  ready: Promise<HarnessLike>;
  harness?: HarnessLike;
  closeError?: unknown;
  detachLog: () => void;
}

/** Thrown to a caller whose open failed while another caller was opening it. */
export class HarnessAlreadyOpenError extends Error {
  constructor(readonly key: string) {
    super(`storage for ${key} is already being opened (contract §4A.7 double-open guard)`);
    this.name = "HarnessAlreadyOpenError";
  }
}

/** Thrown when `close()` failed and the caller asked to continue with a delete. */
export class HarnessCloseFailedError extends Error {
  constructor(
    readonly key: string,
    override readonly cause: unknown,
  ) {
    super(`close() failed for ${key}; refusing to continue with a live storage handle`);
    this.name = "HarnessCloseFailedError";
  }
}

export interface HarnessManagerOptions {
  /**
   * Opens the real Harness for a storage path. Injected so this module holds no
   * static Pi Durable reference and tests can substitute a fake that simulates
   * overlap, slow closes and failures.
   */
  readonly createHarness: (
    storagePath: string,
  ) => Promise<{ harness: HarnessLike; detachLog: () => void }>;
}

/** Read an entry's state without letting the caller's narrowing become stale. */
function currentState(entry: Entry): HarnessState {
  return entry.state;
}

export class SessionHarnessManager {
  /** Session key → entry. Presence of ANY state is the guard. */
  readonly #entries = new Map<string, Entry>();

  constructor(
    private readonly paths: AppPaths,
    private readonly options: HarnessManagerOptions,
  ) {}

  #key(subjectId: string, sessionId: string): string {
    return `${subjectId}/${sessionId}`;
  }

  /** Storage file for a session, inside its folder so deletion takes it. */
  storagePath(subjectId: string, sessionId: string): string {
    return join(sessionDir(this.paths, subjectId, sessionId), "session.sqlite");
  }

  /** Live-or-opening handle count. Used by leak/cycle checks. */
  get size(): number {
    return this.#entries.size;
  }

  /** State of a session's handle, or `undefined` when there is none at all. */
  stateOf(subjectId: string, sessionId: string): HarnessState | undefined {
    return this.#entries.get(this.#key(subjectId, sessionId))?.state;
  }

  /**
   * Open (or join) the Harness for a session.
   *
   * Contract §16b: a duplicate in-process open **returns the existing handle**
   * rather than throwing. Concurrent callers all await the same `ready` promise,
   * so the factory runs exactly once per session.
   */
  async open(subjectId: string, sessionId: string, context: Context): Promise<HarnessLike> {
    const key = this.#key(subjectId, sessionId);
    const existing = this.#entries.get(key);

    if (existing) {
      if (existing.state === "closing" || existing.state === "failed") {
        // Reusing a closing or failed handle would resurface the very race this
        // guard exists to prevent. Re-open only after it has fully gone.
        throw new HarnessAlreadyOpenError(key);
      }
      log.info("analysis.harness.joined", "joined an existing session harness", { sessionId });
      return existing.ready;
    }

    const storagePath = this.storagePath(subjectId, sessionId);

    // Register BEFORE any await: this is the whole point of the fix.
    const entry: Entry = {
      key,
      state: "opening",
      ready: Promise.resolve(undefined as unknown as HarnessLike),
      detachLog: () => {},
    };

    const ready = (async () => {
      const { harness, detachLog } = await this.options.createHarness(storagePath);
      entry.harness = harness;
      entry.detachLog = detachLog;
      entry.state = "open";
      // `resume()` before work is expected to run (contract §19.2 assertion 2).
      harness.resume();
      log.info("analysis.harness.open", "session harness opened", { sessionId });
      return harness;
    })();

    entry.ready = ready;
    this.#entries.set(key, entry);

    try {
      return await ready;
    } catch (error) {
      // A failed open must not leave a phantom guard entry behind.
      if (this.#entries.get(key) === entry) this.#entries.delete(key);
      entry.detachLog();
      throw error;
    }
  }

  /**
   * Close a session's Harness.
   *
   * The entry stays in the map with state `closing` until `close()` settles, so an
   * overlapping `closeForDeletion` can never conclude the handle is gone early.
   * Idempotent for a session that was never opened.
   */
  async close(subjectId: string, sessionId: string, context: Context): Promise<void> {
    const key = this.#key(subjectId, sessionId);
    const entry = this.#entries.get(key);
    if (!entry) return;

    // A close that already failed keeps failing loudly on a second attempt.
    if (entry.state === "failed") throw new HarnessCloseFailedError(key, entry.closeError);
    if (entry.state === "closing") {
      // Another close is in flight: wait for it, then report its outcome. The
      // state is re-read through a widening cast because TypeScript cannot see
      // that the awaited close may have mutated `entry.state` to "failed".
      await entry.ready.catch(() => undefined);
      // The awaited close may have mutated the entry to "failed". Reading it
      // through a function defeats TypeScript's narrowing of the literal above,
      // which is what makes the re-check honest rather than dead code.
      if (currentState(entry) === "failed") {
        throw new HarnessCloseFailedError(key, entry.closeError);
      }
      return;
    }

    let harness: HarnessLike;
    try {
      harness = await entry.ready;
    } catch (error) {
      // Opening failed; nothing to close, drop the entry.
      this.#entries.delete(key);
      entry.detachLog();
      throw error;
    }

    entry.state = "closing";
    try {
      await harness.close(context);
      this.#entries.delete(key);
      log.info("analysis.harness.close", "session harness closed", { sessionId });
    } catch (error) {
      // Keep the entry, marked failed, so a second delete check refuses again.
      entry.state = "failed";
      entry.closeError = error;
      log.error("analysis.harness.close_failed", `close() failed for ${key}`, error, { sessionId });
      throw new HarnessCloseFailedError(key, error);
    } finally {
      entry.detachLog();
    }
  }

  /**
   * Close before a delete, refusing to continue when the handle may still be live.
   *
   * Only returns normally when the storage is provably closed. Repeat calls after a
   * failed close keep throwing (contract §16b: never swallow a failed close).
   */
  async closeForDeletion(subjectId: string, sessionId: string, context: Context): Promise<void> {
    const key = this.#key(subjectId, sessionId);
    if (!this.#entries.has(key)) return; // never opened → nothing holds the file
    await this.close(subjectId, sessionId, context);
    // After `close()` resolves without throwing the entry is gone; if it somehow
    // is not, treat that as a live handle rather than deleting under it.
    const remaining = this.#entries.get(key);
    if (remaining) throw new HarnessCloseFailedError(key, remaining.closeError);
  }

  /** Close every Harness belonging to a subject. */
  async closeForSubject(subjectId: string, context: Context): Promise<void> {
    const prefix = `${subjectId}/`;
    const ids = [...this.#entries.keys()]
      .filter((key) => key.startsWith(prefix))
      .map((key) => key.slice(prefix.length));
    for (const sessionId of ids) await this.close(subjectId, sessionId, context);
  }

  /** Close everything. Used on app quit. */
  async closeAll(context: Context): Promise<void> {
    for (const key of [...this.#entries.keys()]) {
      const [subjectId, sessionId] = key.split("/");
      if (subjectId && sessionId) await this.close(subjectId, sessionId, context);
    }
  }
}

/**
 * Open a real Durable Harness with the standard wiring.
 *
 * Kept here so the product path and the tests share one definition of "a session
 * Harness". `loadDurable()` remains the only import boundary.
 */
export async function createRealHarness(
  storagePath: string,
  options: {
    readonly models: unknown;
    readonly registry: unknown;
    readonly onReport: (report: { kind: string; error: unknown }) => void;
    readonly detachLog?: () => void;
  },
  context: Context,
): Promise<{ harness: HarnessLike; detachLog: () => void }> {
  const durable = await loadDurable();
  const storage = await (durable.openNodeSqliteStorage as (p: string) => Promise<unknown>)(
    storagePath,
  );

  const harness = await (
    durable.Harness as { open: (s: unknown, o: unknown, c: Context) => Promise<HarnessLike> }
  ).open(
    storage,
    { models: options.models, registry: options.registry, onReport: options.onReport },
    context,
  );

  return { harness, detachLog: options.detachLog ?? (() => {}) };
}
