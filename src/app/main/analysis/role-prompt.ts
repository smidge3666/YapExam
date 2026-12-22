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

import { createHash, randomBytes } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { AppPaths } from "../paths.js";
import { ensureDir } from "../fs.js";
import { ROLES, type AgentPromptRef } from "@shared/types.js";
import { E, appError } from "@shared/errors.js";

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

/** Keep legacy/manual bytes exactly as they were. Only the selected version's
 * text is sent and hashed, never the other version's conflicting instructions. */
const VISION_V4_DELIMITER = "\n<!-- yapexam:vision-contract-v4 -->\n";
export function selectVisionPrompt(prompt: RolePrompt, version: 3 | 4): RolePrompt {
  const parts = prompt.text.split(VISION_V4_DELIMITER);
  const text = version === 3 ? parts[0] : parts[1];
  if (parts.length > 2 || !text?.trim() || Buffer.byteLength(text, "utf8") > MAX_PROMPT_BYTES)
    throw new Error("The Vision prompt does not contain the requested extraction contract.");
  return { ...prompt, text, promptHash: sha256(text) };
}

function promptFile(root: string, role: string, user = false) {
  // Separate from subject grading overrides, including a user guide named anki.md.
  return role === "anki:cards" ? join(root, "schemas", user ? "plugins" : "", "anki.md")
    : join(root, "agents", `${role}.md`);
}

/**
 * Load a role prompt, preferring the user copy.
 *
 * A reader returns null only for a missing file. Invalid overrides must not fall back.
 * Returns the text, its hash and which file won. Throws
 * `MissingRolePromptError` when neither file exists.
 */
export async function loadRolePrompt(
  paths: AppPaths,
  resourcesDir: string,
  role: string,
  read = tryRead,
): Promise<RolePrompt> {
  const userPath = promptFile(paths.userData, role, true);
  const bundledPath = promptFile(resourcesDir, role);

  const fromUser = await read(userPath);
  if (fromUser !== null) {
    return { role, text: fromUser, promptHash: sha256(fromUser), source: "user", path: userPath };
  }

  const fromBundled = await read(bundledPath);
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

export const MAX_PROMPT_BYTES = 512 * 1024;

const PROMPT_IDS: readonly AgentPromptRef["id"][] = [...ROLES, "cardmaker", "anki:cards"];

function assertRole(id: string): AgentPromptRef["id"] {
  if (!PROMPT_IDS.includes(id as AgentPromptRef["id"])) throw appError(E.INVALID, "Unknown agent prompt.");
  return id as AgentPromptRef["id"];
}

function promptRef(id: AgentPromptRef["id"], source: AgentPromptRef["source"]): AgentPromptRef {
  if (id === "anki:cards") return { id, fileName: "anki.md", displayName: "Anki", source };
  return { id, fileName: `${id}.md`, displayName: id[0]!.toUpperCase() + id.slice(1), source };
}

function checkSize(text: string): void {
  if (Buffer.byteLength(text, "utf8") > MAX_PROMPT_BYTES) throw appError(E.INVALID, "That agent prompt is too large to edit.");
}

export async function listAgentPrompts(paths: AppPaths, resourcesDir: string): Promise<readonly AgentPromptRef[]> {
  return Promise.all(PROMPT_IDS.map(async id => promptRef(id, (await loadRolePrompt(paths, resourcesDir, id)).source)));
}

export async function readAgentPrompt(paths: AppPaths, resourcesDir: string, id: string): Promise<string> {
  const prompt = await loadRolePrompt(paths, resourcesDir, assertRole(id));
  checkSize(prompt.text);
  return prompt.text;
}

export async function writeAgentPrompt(paths: AppPaths, id: string, text: string): Promise<AgentPromptRef> {
  const role = assertRole(id);
  if (typeof text !== "string" || !text.trim()) throw appError(E.INVALID, "An agent prompt cannot be empty.");
  checkSize(text);
  const destination = promptFile(paths.userData, role, true);
  await ensureDir(dirname(destination));
  const temp = `${destination}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await writeFile(temp, text, { encoding: "utf8", mode: 0o600 });
    await rename(temp, destination);
  } finally {
    await rm(temp, { force: true }).catch(() => undefined);
  }
  return promptRef(role, "user");
}

export async function restoreAgentPrompt(paths: AppPaths, resourcesDir: string, id: string): Promise<{ file: AgentPromptRef; text: string }> {
  const role = assertRole(id);
  const text = await tryRead(promptFile(resourcesDir, role));
  if (text === null || !text.trim()) throw appError(E.NOT_FOUND, "The bundled agent prompt is unavailable.");
  checkSize(text);
  await rm(promptFile(paths.userData, role, true), { force: true });
  return { file: promptRef(role, "bundled"), text };
}
