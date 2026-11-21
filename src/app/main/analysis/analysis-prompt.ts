/**
 * The prompt a page call uses (`role-prompt.ts`, contract §16e).
 *
 * A thin named wrapper exists so the page path has **one** prompt entry point: the
 * contract requires the prompt to be re-read at every Task invocation (no cache), and a
 * single call site is what makes that auditable. No prompt text lives in TypeScript
 * (spec §22 rules 2–3); this module only reads files.
 */

import type { AppPaths } from "../paths.js";
import { loadRolePrompt, type RolePrompt } from "./role-prompt.js";

/** Read the prompt for a role fresh from disk. Throws `MissingRolePromptError` if absent. */
export function loadPagePrompt(paths: AppPaths, resourcesDir: string, role: string): Promise<RolePrompt> {
  return loadRolePrompt(paths, resourcesDir, role);
}
