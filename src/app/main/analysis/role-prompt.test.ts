import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appPaths } from "../paths.js";
import { loadRolePrompt, MissingRolePromptError, sha256, listAgentPrompts, readAgentPrompt, writeAgentPrompt, restoreAgentPrompt } from "./role-prompt.js";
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

describe("Settings agent prompt editing", () => {
  it("edits all editable prompts exactly, without touching bundled files, and restores defaults", async () => {
    const paths = appPaths(join(await tmpRoot(), "ud"));
    const resources = join(process.cwd(), "resources");
    const refs = await listAgentPrompts(paths, resources);
    expect(refs.map(r => r.id)).toEqual(["vision", "grader", "formatter", "cardmaker", "anki:cards"]);
    for (const ref of refs) {
      const original = await readAgentPrompt(paths, resources, ref.id);
      const edited = original + "\n\n## Custom instructions\n\n- Preserve examples.\n";
      expect(ref.source).toBe("bundled");
      expect(await writeAgentPrompt(paths, ref.id, edited)).toMatchObject({ id: ref.id, source: "user" });
      expect(await readFile(join(resources, ref.id === "anki:cards" ? "schemas" : "agents", ref.fileName), "utf8")).toBe(original);
      expect(await loadRolePrompt(paths, resources, ref.id)).toMatchObject({ text: edited, source: "user", promptHash: sha256(edited) });
      expect(await readAgentPrompt(paths, resources, ref.id)).toBe(edited);
      expect((await listAgentPrompts(paths, resources)).find(r => r.id === ref.id)?.source).toBe("user");
      expect(await restoreAgentPrompt(paths, resources, ref.id)).toEqual({ file: ref, text: original });
      expect(await loadRolePrompt(paths, resources, ref.id)).toMatchObject({ text: original, source: "bundled" });
    }
  });

  it("rejects unknown roles, traversal, empty and oversized writes without replacing the saved prompt", async () => {
    const paths = appPaths(join(await tmpRoot(), "ud"));
    const resources = join(process.cwd(), "resources");
    await writeAgentPrompt(paths, "vision", "Saved prompt");
    for (const id of ["../vision", "checker", "vision.md", "handwriting"]) {
      await expect(readAgentPrompt(paths, resources, id)).rejects.toMatchObject({ code: "E_INVALID" });
      await expect(writeAgentPrompt(paths, id, "text")).rejects.toMatchObject({ code: "E_INVALID" });
      await expect(restoreAgentPrompt(paths, resources, id)).rejects.toMatchObject({ code: "E_INVALID" });
    }
    for (const text of ["  \n", "x".repeat(512 * 1024 + 1)]) {
      await expect(writeAgentPrompt(paths, "vision", text)).rejects.toMatchObject({ code: "E_INVALID" });
    }
    expect(await readAgentPrompt(paths, resources, "vision")).toBe("Saved prompt");
  });

  it("keeps the user override if the bundled file cannot be restored", async () => {
    const root = await tmpRoot();
    const paths = appPaths(join(root, "ud"));
    const resources = join(root, "resources");
    await mkdir(join(resources, "agents"), { recursive: true });
    const bundled = join(resources, "agents", "grader.md");
    await writeFile(bundled, "default");
    await writeAgentPrompt(paths, "grader", "custom");
    await rm(bundled);
    await expect(restoreAgentPrompt(paths, resources, "grader")).rejects.toMatchObject({ code: "E_NOT_FOUND" });
    expect(await readAgentPrompt(paths, resources, "grader")).toBe("custom");
  });
});
