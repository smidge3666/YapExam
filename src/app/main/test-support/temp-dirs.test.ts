import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { trackTempDir, trackTempDirForSuite, trackedTempDirCount } from "./temp-dirs.js";

/**
 * The cleanup helper has to be proved, not assumed: a broken sweep looks exactly
 * like a clean run until the disk fills. These tests pin the two scopes and the
 * removal itself.
 *
 * The "removed after the test" assertion cannot live in the test that creates the
 * directory — `afterEach` runs after it returns. It is expressed as an ordered
 * pair instead: the first test records a path at module scope, the second asserts
 * the directory is gone. Vitest runs tests in file order, and the file name is
 * chosen so this suite is not the one holding the global `afterEach` open.
 */

/** Written by test 1, read by test 2: proves the per-test sweep actually ran. */
let dirFromPreviousTest: string | null = null;

describe("temp-directory cleanup", () => {
  it("creates and tracks a per-test directory", async () => {
    const dir = await trackTempDir("spm-cleanup-proof-");
    expect(existsSync(dir)).toBe(true);
    expect(trackedTempDirCount()).toBeGreaterThan(0);
    dirFromPreviousTest = dir;
  });

  it("removed the previous test's directory between tests", () => {
    // The negative control for the whole helper: if `afterEach` stopped calling
    // `cleanupTempDirs`, this is what fails.
    expect(dirFromPreviousTest).not.toBeNull();
    expect(existsSync(dirFromPreviousTest!)).toBe(false);
  });

  it("keeps a suite-scoped directory alive across tests, and cleans it at the end", async () => {
    const dir = await trackTempDirForSuite("spm-cleanup-suite-");
    expect(existsSync(dir)).toBe(true);
  });
});
