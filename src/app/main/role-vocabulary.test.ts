import { describe, expect, it } from "vitest";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ROLES } from "@shared/types.js";
import { SettingsStore } from "./settings-store.js";
import { SubjectStore } from "./subject-store.js";
import type { AppPaths } from "./paths.js";
import { appPaths } from "./paths.js";

/**
 * The role vocabulary is three, and a file written under the old four-role
 * vocabulary must still load (owner decision [`decisions.md`](../../../docs/handoff/decisions.md) §32).
 *
 * v4.18 removed `checker`: grading rests on the grader role alone. The removal is
 * a *vocabulary* change, not a migration. A student's `<userData>/settings.json`
 * or a subject file may still hold a `checker` routing entry, and the requirement
 * is explicit — **ignored gracefully, never a validation error, never a block**,
 * and never rewritten just because the app dislikes the key.
 */

function pathsFor(userData: string): AppPaths {
  // Built through the real factory, not a literal: a hand-written stub would
  // stop matching `AppPaths` the moment a path is added, and the failure would
  // look like a role-vocabulary bug rather than a stale fixture.
  return appPaths(userData);
}

const legacyRouting = {
  version: 1,
  roleRouting: {
    // The removed role, exactly as a pre-v4.18 build would have written it.
    checker: {
      model: { providerId: "asai", modelId: "claude-opus-5.5" },
      thinking: { kind: "preset", level: "high" },
      temperature: null,
      maxOutputTokens: null,
    },
    vision: {
      model: { providerId: "asai", modelId: "gpt-6.1-sol" },
      thinking: { kind: "preset", level: "high" },
      temperature: null,
      maxOutputTokens: null,
    },
  },
};

describe("role vocabulary after the checker removal (v4.18, owner decision §32)", () => {
  it("declares exactly three roles, and no checker", () => {
    expect(ROLES).toEqual(["vision", "grader", "formatter"]);
    expect(ROLES as readonly string[]).not.toContain("checker");
  });

  it("loads a settings file that still carries a checker entry, without throwing", async () => {
    const userData = await mkdtemp(join(tmpdir(), "spm-roles-"));
    await writeFile(join(userData, "settings.json"), JSON.stringify(legacyRouting));

    const store = new SettingsStore(pathsFor(userData));
    await expect(store.load()).resolves.toBeUndefined();

    const routing = store.roleRouting as Record<string, unknown>;
    // The live role survives untouched...
    expect(routing["vision"]).toMatchObject({ model: { modelId: "gpt-6.1-sol" } });
    // ...and the retired one is gone from what the app carries, not repaired.
    expect(routing["checker"]).toBeUndefined();
    expect(Object.keys(routing).sort()).toEqual(["vision"]);
  });

  it("leaves the user's file alone on load: an ignored key is not deleted from disk", async () => {
    const userData = await mkdtemp(join(tmpdir(), "spm-roles-"));
    const file = join(userData, "settings.json");
    await writeFile(file, JSON.stringify(legacyRouting));

    await new SettingsStore(pathsFor(userData)).load();

    // Loading must not be a repair pass. The next *save* drops the key because
    // the renderer only ever sends `ROLES`; the load itself is read-only.
    const after = JSON.parse(await readFile(file, "utf8")) as { roleRouting: Record<string, unknown> };
    expect(after.roleRouting["checker"]).toBeDefined();
  });

  it("drops the checker key on the next save, because only ROLES are sent", async () => {
    const userData = await mkdtemp(join(tmpdir(), "spm-roles-"));
    await writeFile(join(userData, "settings.json"), JSON.stringify(legacyRouting));

    const store = new SettingsStore(pathsFor(userData));
    await store.load();
    // Settings → Models re-sends the whole table it holds, which no longer has
    // a checker row.
    await store.update({ vision: (legacyRouting.roleRouting.vision as never) });

    const after = JSON.parse(await readFile(join(userData, "settings.json"), "utf8")) as {
      roleRouting: Record<string, unknown>;
    };
    expect(after.roleRouting["checker"]).toBeUndefined();
    expect(after.roleRouting["vision"]).toBeDefined();
  });

  it("loads a subject whose roleOverrides still carry a checker entry", async () => {
    const userData = await mkdtemp(join(tmpdir(), "spm-roles-"));
    const subjectId = "a".repeat(32);
    const subjectDir = join(userData, "subjects", subjectId);
    await mkdir(subjectDir, { recursive: true });
    await writeFile(
      join(subjectDir, "subject.json"),
      JSON.stringify({
        version: 1,
        id: subjectId,
        name: "Biology",
        createdAt: new Date().toISOString(),
        sessionCount: 0,
        settings: {
          medium: "BM",
          schemaId: "spm-science",
          customModels: [],
          roleOverrides: {
            checker: { model: { providerId: "asai", modelId: "claude-opus-5.5" }, thinking: null, temperature: null, maxOutputTokens: null },
            grader: { model: { providerId: "asai", modelId: "deepseek-v4.1-flash" }, thinking: null, temperature: null, maxOutputTokens: null },
          },
        },
      }),
    );

    const subjects = await new SubjectStore(pathsFor(userData)).list();
    expect(subjects).toHaveLength(1);
    const overrides = subjects[0]!.settings.roleOverrides as Record<string, unknown>;
    expect(overrides["checker"]).toBeUndefined();
    expect(overrides["grader"]).toMatchObject({ model: { modelId: "deepseek-v4.1-flash" } });
  });
});
