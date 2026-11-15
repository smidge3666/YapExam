import { describe, expect, it } from "vitest";
import { assertId, appPaths, keyFile, sessionDir, subjectDir } from "./paths.js";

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
