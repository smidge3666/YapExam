/**
 * Global test setup, wired through `vitest.config.ts` `test.setupFiles`.
 *
 * It removes what a test created, in two scopes, because the suites use two:
 *
 * - `afterEach` sweeps per-test temp directories whether the test passed, failed
 *   or threw. A `try/finally` inside the test would be skipped by the very throw
 *   it exists to survive.
 * - `afterAll` sweeps the file-scoped ones — fixtures a suite builds once at
 *   module scope and shares across tests. Cleaning those per test deleted the
 *   file the remaining tests needed, which is a real failure this helper caused
 *   before the scopes were separated.
 *
 * See `src/app/main/test-support/temp-dirs.ts` for why any of this exists.
 */

import { afterAll, afterEach } from "vitest";
import { cleanupSuiteTempDirs, cleanupTempDirs } from "./src/app/main/test-support/temp-dirs.js";

afterEach(async () => {
  await cleanupTempDirs();
});

afterAll(async () => {
  await cleanupSuiteTempDirs();
});
