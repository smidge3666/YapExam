/**
 * Role prompt loading (contract §16e).
 *
 * Bundled default at `<resources>/agents/vision.md`; an optional user copy at
 * `<userData>/agents/vision.md` takes priority, using the same shadowing rule as
 * schemas. Read **fresh at every Task invocation** so a mid-run edit is picked up
 * and visible per page through the recorded `promptHash` / `promptSource`.
 *
 * There is **no inline fallback**. If neither file exists, loading fails with a
 * typed error and the caller blocks analysis. A hardcoded prompt string in
 * TypeScript would be exactly the "no role prompts in TypeScript" rule violation
 * (spec §22 rules 3–4), so the absence is a visible, correct failure mode.
 */

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { AppPaths } from "../paths.js";

export interface RolePrompt {
  readonly role: string;
  readonly text: string;
  /** sha256 of the exact text sent, so a mid-run edit is visible per page. */
  readonly promptHash: string;
  readonly source: "bundled" | "user";
  readonly path: string;
}

export class MissingRolePromptError extends Error {
  constructor(
    readonly role: string,
    readonly searched: readonly string[],
  ) {
    super(
      `no role prompt for "${role}": searched ${searched.join(", ")}. ` +
        `Provide a bundled resources/agents/${role}.md or a user copy at <userData>/agents/${role}.md.`,
    );
    this.name = "MissingRolePromptError";
  }
}

export function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * Load a role prompt, preferring the user copy.
 *
 * Returns the text, its hash and which file won. Throws
 * `MissingRolePromptError` when neither file exists.
 */
export async function loadRolePrompt(
  paths: AppPaths,
  resourcesDir: string,
  role: string,
): Promise<RolePrompt> {
  const userPath = join(paths.userData, "agents", `${role}.md`);
  const bundledPath = join(resourcesDir, "agents", `${role}.md`);

  const fromUser = await tryRead(userPath);
  if (fromUser !== null) {
    return { role, text: fromUser, promptHash: sha256(fromUser), source: "user", path: userPath };
  }

  const fromBundled = await tryRead(bundledPath);
  if (fromBundled !== null) {
    return {
      role,
      text: fromBundled,
      promptHash: sha256(fromBundled),
      source: "bundled",
      path: bundledPath,
    };
  }

  throw new MissingRolePromptError(role, [bundledPath, userPath]);
}

async function tryRead(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
