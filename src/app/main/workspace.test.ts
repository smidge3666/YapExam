import { describe, expect, it } from "vitest";
import { assertId, appPaths, keyFile, sessionDir, subjectDir } from "./paths.js";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { trackTempDir } from "./test-support/temp-dirs.js";
import { ensureWorkspaceVersion, WORKSPACE_VERSION } from "./workspace-version.js";

const VALID = "0123456789abcdef0123456789abcdef";

describe("assertId", () => {
  it("accepts 32 hex chars", () => {
    expect(assertId(VALID)).toBe(VALID);
  });

  it.each([
    ["traversal", "../../../etc/passwd"],
    ["absolute", "/etc/passwd"],
    ["short", "abc"],
    ["dashes (uuid form)", "01234567-89ab-cdef-0123-456789abcdef"],
    ["uppercase", VALID.toUpperCase()],
    ["separator", "0123456789abcdef/0123456789abcdef"],
    ["empty", ""],
    ["nul byte", `${VALID}\0`],
  ])("rejects %s", (_label, value) => {
    expect(() => assertId(value)).toThrow(/Invalid/);
  });

  it("rejects an id that would escape the subjects directory", () => {
    const paths = appPaths("/tmp/ud");
    expect(() => subjectDir(paths, "../../../root")).toThrow();
    expect(() => sessionDir(paths, VALID, "../../root")).toThrow();
    expect(() => keyFile(paths, "../evil")).toThrow();
  });
});

describe("appPaths", () => {
  it("places every path under userData", () => {
    const paths = appPaths("/tmp/ud");
    for (const value of Object.values(paths)) {
      expect(value.startsWith("/tmp/ud")).toBe(true);
    }
  });
});

describe("workspace version boundary", () => {
  it("initializes an empty or absent workspace and opens it again", async () => {
    const root = join(await trackTempDir("workspace-version-"), "fresh");
    ensureWorkspaceVersion(root);
    expect(await readFile(appPaths(root).workspaceVersionFile, "utf8")).toBe(WORKSPACE_VERSION);
    await writeFile(join(root, "settings.json"), "{}");
    ensureWorkspaceVersion(root);
    expect(await readFile(join(root, "settings.json"), "utf8")).toBe("{}");
  });

  it.each(["subjects", "practice", "schemas", "settings.json"])("rejects unversioned data (%s) without mutation", async name => {
    const root = await trackTempDir("workspace-legacy-");
    await writeFile(join(root, name), "original");
    expect(() => ensureWorkspaceVersion(root)).toThrow(/fresh empty workspace/);
    expect(await readdir(root)).toEqual([name]);
    expect(await readFile(join(root, name), "utf8")).toBe("original");
  });

  it.each(["1\n", "2\n", "4\n", "", "3"])("rejects an unknown or malformed marker %j", async value => {
    const root = await trackTempDir("workspace-unknown-");
    const marker = appPaths(root).workspaceVersionFile;
    await writeFile(marker, value);
    expect(() => ensureWorkspaceVersion(root)).toThrow(/fresh empty workspace/);
    expect(await readFile(marker, "utf8")).toBe(value);
  });

  it("rejects a non-file marker", async () => {
    const root = await trackTempDir("workspace-nonfile-");
    await mkdir(appPaths(root).workspaceVersionFile);
    expect(() => ensureWorkspaceVersion(root)).toThrow(/fresh empty workspace/);
  });
});
