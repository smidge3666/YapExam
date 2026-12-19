/**
 * The prompt a page call uses (`role-prompt.ts`, contract §16e).
 *
 * A thin named wrapper exists so the page path has **one** prompt entry point: the
 * contract requires the prompt to be re-read at every Task invocation (no cache), and a
 * single call site is what makes that auditable. No prompt text lives in TypeScript
 * (spec §22 rules 2–3); this module only reads files.
 */

import type { AppPaths } from "../paths.js";
import { loadRolePrompt, MAX_PROMPT_BYTES, selectVisionPrompt, sha256, type RolePrompt } from "./role-prompt.js";
import type { ExtractionVersion } from "@shared/analysis.js";

/** Read the prompt for a role fresh from disk. Throws `MissingRolePromptError` if absent. */
export async function loadPagePrompt(
  paths: AppPaths, resourcesDir: string, role: string, version: ExtractionVersion = 3, objectiveScheme = false, batched = false,
): Promise<RolePrompt> {
  const prompt = await loadRolePrompt(paths, resourcesDir, role);
  if (role !== "vision") return prompt;
  const base = selectVisionPrompt(prompt, version);
  if (version !== 4 || (!objectiveScheme && !batched)) return base;
  let { text, source } = base;
  for (const name of [objectiveScheme && "vision-mcq", batched && "vision-batch"]) {
    if (!name) continue;
    const extra = await loadRolePrompt(paths, resourcesDir, name);
    text += "\n" + extra.text;
    if (!extra.text.trim() || Buffer.byteLength(text, "utf8") > MAX_PROMPT_BYTES) throw new Error(name === "vision-mcq" ? "Invalid MCQ prompt" : "Invalid batch prompt");
    if (extra.source === "user") source = "user";
  }
  return { ...base, text, promptHash: sha256(text), source };
}
