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

/**
 * Minimal structural type for the pieces this module uses.
 *
 * Generic so a caller can keep the concrete Harness type it opened (the analysis service
 * needs `snapshot`/`commit`/`waitForTask`, not just lifecycle), while the guard itself stays
 * independent of the Durable API surface.
 */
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
  /**
   * The ONE shutdown operation for this session, published **before** it is
   * awaited so every caller — whether it arrives before or after `close()` starts —
   * joins the same promise and observes the same success or failure.
   *
   * Round 2's finding: the previous code had later callers await `ready` (the
   * open promise, already resolved) instead of the pending close, so they returned
   * immediately while `harness.close()` was still running.
   */
  shutdown?: Promise<void>;
  harness?: HarnessLike;
  closeError?: unknown;
  detachLog: () => void;
  /** Drain queued log writes before a close/delete is reported complete. */
  drainLog?: () => Promise<void>;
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
    /** Which session this handle belongs to, so a fault report can be attributed. */
    identity: { readonly subjectId: string; readonly sessionId: string } | null,
  ) => Promise<{
    harness: HarnessLike;
    detachLog: () => void;
    /** Drains queued log writes; awaited before a close reports success. */
    drainLog?: () => Promise<void>;
  }>;
}

/** Read an entry's state without letting the caller's narrowing become stale. */
function currentState(entry: Entry): HarnessState {
  return entry.state;
}

export class SessionHarnessManager<THarness extends HarnessLike = HarnessLike> {
  /** Session key → entry. Presence of ANY state is the guard. */
  readonly #entries = new Map<string, Entry>();

  constructor(
    private readonly paths: AppPaths,
    private readonly options: HarnessManagerOptions,
  ) {}

  /**
   * The guard's own storage path, so a caller can open its own Harness for the same file
   * without duplicating the path rule.
   */
  storagePathFor(subjectId: string, sessionId: string): string {
    return this.storagePath(subjectId, sessionId);
  }

  #key(subjectId: string, sessionId: string): string {
    return `${subjectId}/${sessionId}`;
  }

  /** Storage file for a session, inside its folder so deletion takes it. */
  storagePath(subjectId: string, sessionId: string): string {
    return join(sessionDir(this.paths, subjectId, sessionId), "analysis-v5.sqlite");
  }

  /** Live-or-opening handle count. Used by leak/cycle checks. */
  get size(): number {
    return this.#entries.size;
  }

  /**
   * Enable scheduling of recovered work for an already-open session.
   *
   * Only meaningful when `open()` was called with `resume: false`. A no-op for a session that
   * is not open, so a caller racing a close cannot resurrect a closed handle.
   */
  resumeSession(subjectId: string, sessionId: string): boolean {
    const entry = this.#entries.get(this.#key(subjectId, sessionId));
    if (!entry || entry.state !== "open" || !entry.harness) return false;
    entry.harness.resume();
    log.info("analysis.harness.resumed", "session harness resumed", { sessionId });
    return true;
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
  async open(
    subjectId: string,
    sessionId: string,
    context: Context,
    /**
     * Resume recovered work as soon as the handle exists.
     *
     * Default `true` preserves the reviewed Gate 3a behaviour for every existing caller.
     * The analysis service passes `false`, because it must install the page-task host and the
     * run's page selection BEFORE a resumed task can start — round 3, finding 2 measured that
     * resuming first let a resumed page begin with no host and no selection. The runner
     * enables scheduling only after it has also reserved recovered page task identities.
     */
    options?: { readonly resume?: boolean },
  ): Promise<THarness> {
    const key = this.#key(subjectId, sessionId);
    const existing = this.#entries.get(key);

    if (existing) {
      if (existing.state === "closing" || existing.state === "failed") {
        // Reusing a closing or failed handle would resurface the very race this
        // guard exists to prevent. Re-open only after it has fully gone.
        throw new HarnessAlreadyOpenError(key);
      }
      log.info("analysis.harness.joined", "joined an existing session harness", { sessionId });
      return existing.ready as Promise<THarness>;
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
      const [subjectId, sessionId] = key.split("/");
      const { harness, detachLog, drainLog } = await this.options.createHarness(storagePath, {
        subjectId: subjectId ?? "unknown",
        sessionId: sessionId ?? "unknown",
      });
      entry.harness = harness;
      entry.detachLog = detachLog;
      entry.drainLog = drainLog;
      entry.state = "open";
      // `resume()` before work is expected to run (contract §19.2 assertion 2), unless the
      // caller has said it needs to install dependencies first.
      if (options?.resume !== false) harness.resume();
      log.info("analysis.harness.open", "session harness opened", { sessionId });
      return harness;
    })();

    entry.ready = ready;
    this.#entries.set(key, entry);

    try {
      return (await ready) as THarness;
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
   * **One close operation per session.** The first caller creates the shutdown
   * promise and stores it on the entry *before* awaiting anything; every later
   * caller joins that same promise. So `harness.close()` runs exactly once, and a
   * caller arriving after the close started waits for it rather than returning
   * early.
   *
   * The entry is removed only after the close resolves. A failed close keeps the
   * entry in state `failed`, so a repeated delete check refuses again instead of
   * concluding the file is safe to unlink.
   *
   * Idempotent for a session that was never opened.
   */
  async close(subjectId: string, sessionId: string, context: Context): Promise<void> {
    const key = this.#key(subjectId, sessionId);
    const entry = this.#entries.get(key);
    if (!entry) return;

    // A close that already failed keeps failing loudly on every later attempt.
    if (currentState(entry) === "failed") {
      throw new HarnessCloseFailedError(key, entry.closeError);
    }

    // Join an existing shutdown, or start the one and publish it immediately.
    if (!entry.shutdown) {
      entry.shutdown = this.#runShutdown(key, entry, context);
    }
    await entry.shutdown;
  }

  /**
   * The single close implementation. Publishes nothing itself: `close()` stores the
   * returned promise before awaiting, which is what makes it shared.
   */
  async #runShutdown(key: string, entry: Entry, context: Context): Promise<void> {
    let harness: HarnessLike;
    try {
      harness = await entry.ready;
    } catch (error) {
      // Opening failed; nothing to close, drop the guard entry.
      this.#entries.delete(key);
      entry.detachLog();
      throw error;
    }

    entry.state = "closing";
    try {
      await harness.close(context);
      // Drain the session log's queued writes BEFORE reporting success, so a delete
      // that follows cannot race a pending append (round 2 finding).
      await entry.drainLog?.();
      this.#entries.delete(key);
      log.info("analysis.harness.close", "session harness closed", {});
    } catch (error) {
      // Keep the entry, marked failed, so a repeat delete check refuses again.
      entry.state = "failed";
      entry.closeError = error;
      try {
        await entry.drainLog?.();
      } catch {
        // Draining is best-effort on the failure path; the close error is the story.
      }
      log.error("analysis.harness.close_failed", `close() failed for ${key}`, error);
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
    // `close()` removed the entry on success. If it somehow remains, treat that as
    // a live handle rather than deleting underneath it.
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
    readonly drainLog?: () => Promise<void>;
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

  return {
    harness,
    detachLog: options.detachLog ?? (() => {}),
    ...(options.drainLog ? { drainLog: options.drainLog } : {}),
  };
}
