/**
 * Temp-directory tracking for tests.
 *
 * Why this exists: every suite that needed a disposable `userData` called
 * `mkdtemp` and never removed it. Twenty-six files did that in the same way, so
 * one `npm test` run left ~200 directories and 40+ MB in the system temp
 * directory — 413 of them had accumulated before this was noticed. `AGENTS.MD`
 * requires temp files to be removed when a phase finishes; that requirement is
 * unenforceable while the suites litter on every run.
 *
 * The fix is one mechanism instead of twenty-six: `trackTempDir` registers what
 * it created, and `cleanupTempDirs` removes everything registered, driven by a
 * single `afterEach` in `vitest.setup.ts`. A suite therefore cannot forget.
 *
 * Deliberately **not** a `try/finally` per test: a failing assertion throws past
 * it, and the directory that leaked would be exactly the one from the run that
 * broke. `afterEach` runs whether the test passed, failed or threw.
 */

import { mkdtempSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Directories created by `trackTempDir` and not yet removed. */
const tracked = new Set<string>();

/**
 * Directories built once per FILE rather than once per test.
 *
 * Two suites generate a fixture PDF at module scope so every test reads the same
 * deterministic bytes. Those cannot be per-test: the first `afterEach` would
 * delete the file the remaining tests need, which is exactly what happened when
 * this helper was first wired to a single global `afterEach`. They are removed
 * once, at the end of the file.
 */
const suiteTracked = new Set<string>();

/**
 * Create a temp directory and register it for cleanup.
 *
 * Use in place of `mkdtemp(join(tmpdir(), prefix))`. The prefix convention is
 * kept so a directory that *does* leak is still identifiable by eye.
 */
export async function trackTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tracked.add(dir);
  return dir;
}

/**
 * Synchronous form, for a directory built once at module scope.
 *
 * A few suites generate a fixture PDF at import time so every test in the file
 * reads the same bytes; that cannot await, so `trackTempDir` is unavailable
 * there. Same tracking, same cleanup — only the creation call differs.
 */
export function trackTempDirSync(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  suiteTracked.add(dir);
  return dir;
}

/**
 * Register a directory whose lifetime is the whole file, not one test.
 *
 * Used for fixtures shared by a suite. Cleaned by `cleanupSuiteTempDirs` in the
 * global `afterAll`, never by the per-test sweep.
 */
export function trackTempDirForSuite(prefix: string): Promise<string> {
  return mkdtemp(join(tmpdir(), prefix)).then((dir) => {
    suiteTracked.add(dir);
    return dir;
  });
}

/**
 * Remove every tracked directory. Wired to `afterEach`; safe to call directly.
 *
 * Never throws. A cleanup failure must not turn a passing test into a failure,
 * nor hide the real failure of a failing one — so errors are retried once and
 * then dropped. The `ENOTEMPTY`/`EBUSY` retry matters on Linux: a SQLite handle
 * or a Chromium cache file can still be closing when the test returns. That flake
 * is already documented for `scripts/smoke.mjs`, and the same remedy applies.
 */
export async function cleanupTempDirs(): Promise<void> {
  await removeAll(tracked);
}

/** Remove the file-scoped directories. Wired to `afterAll`; safe to call directly. */
export async function cleanupSuiteTempDirs(): Promise<void> {
  await removeAll(suiteTracked);
}

async function removeAll(set: Set<string>): Promise<void> {
  const dirs = [...set];
  set.clear();
  for (const dir of dirs) {
    try {
      await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 25 });
    } catch {
      // One deliberate second attempt after the event loop turns: the handle
      // that was closing is usually gone by then.
      await new Promise((resolve) => setTimeout(resolve, 50));
      await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 25 }).catch(() => undefined);
    }
  }
}

/** How many directories are currently awaiting cleanup (for this helper's own test). */
export function trackedTempDirCount(): number {
  return tracked.size + suiteTracked.size;
}
