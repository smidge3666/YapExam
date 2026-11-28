import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appPaths } from "../paths.js";
import { loadRolePrompt, MissingRolePromptError, sha256 } from "./role-prompt.js";
import { trackTempDir } from "../test-support/temp-dirs.js";

async function tmpRoot(): Promise<string> {
  return trackTempDir("spm-prompt-");
}

describe("loadRolePrompt — bundled default, user copy shadows", () => {
  it("loads the bundled prompt with a hash and source", async () => {
    const root = await tmpRoot();
    const paths = appPaths(join(root, "ud"));
    const resources = join(root, "resources");
    await mkdir(join(resources, "agents"), { recursive: true });
    await writeFile(join(resources, "agents", "vision.md"), "bundled text", "utf8");

    const prompt = await loadRolePrompt(paths, resources, "vision");
    expect(prompt.text).toBe("bundled text");
    expect(prompt.source).toBe("bundled");
    expect(prompt.promptHash).toBe(sha256("bundled text"));
  });

  it("prefers the user copy over the bundled one", async () => {
    const root = await tmpRoot();
    const paths = appPaths(join(root, "ud"));
    const resources = join(root, "resources");
    await mkdir(join(resources, "agents"), { recursive: true });
    await mkdir(join(paths.userData, "agents"), { recursive: true });
    await writeFile(join(resources, "agents", "vision.md"), "bundled", "utf8");
    await writeFile(join(paths.userData, "agents", "vision.md"), "user", "utf8");

    const prompt = await loadRolePrompt(paths, resources, "vision");
    expect(prompt.text).toBe("user");
    expect(prompt.source).toBe("user");
    expect(prompt.promptHash).toBe(sha256("user"));
  });

  it("re-reads fresh: an edit changes the hash on the next load", async () => {
    const root = await tmpRoot();
    const paths = appPaths(join(root, "ud"));
    const resources = join(root, "resources");
    await mkdir(join(resources, "agents"), { recursive: true });
    const file = join(resources, "agents", "vision.md");
    await writeFile(file, "first", "utf8");

    const before = await loadRolePrompt(paths, resources, "vision");
    await writeFile(file, "second", "utf8");
    const after = await loadRolePrompt(paths, resources, "vision");

    expect(before.promptHash).not.toBe(after.promptHash);
    expect(after.text).toBe("second");
  });

  it("missing prompt is an explicit error, never an inline fallback", async () => {
    const root = await tmpRoot();
    const paths = appPaths(join(root, "ud"));
    await expect(loadRolePrompt(paths, join(root, "resources"), "vision")).rejects.toThrow(
      MissingRolePromptError,
    );
  });

  it("the error names every file it searched", async () => {
    const root = await tmpRoot();
    const paths = appPaths(join(root, "ud"));
    const resources = join(root, "resources");
    try {
      await loadRolePrompt(paths, resources, "vision");
      throw new Error("should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(MissingRolePromptError);
      const searched = (error as MissingRolePromptError).searched;
      expect(searched.some((p) => p.endsWith(join("agents", "vision.md")))).toBe(true);
      expect(searched).toHaveLength(2);
    }
  });

  it("the shipped bundled vision prompt loads", async () => {
    const paths = appPaths(join(await tmpRoot(), "ud"));
    const prompt = await loadRolePrompt(paths, join(process.cwd(), "resources"), "vision");
    expect(prompt.source).toBe("bundled");
    expect(prompt.text.length).toBeGreaterThan(100);
  });
});
