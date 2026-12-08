import { mkdirSync, readdirSync, readFileSync, writeFileSync, lstatSync } from "node:fs";
import { appPaths } from "./paths.js";

export const WORKSPACE_VERSION = "3\n";
export const WORKSPACE_REJECTION_MESSAGE =
  "This workspace uses an older or unsupported data format. Choose a fresh empty workspace. Your existing files have not been migrated or deleted.";

/** Must run before Electron or application stores can write to this profile. */
export function ensureWorkspaceVersion(root: string): void {
  mkdirSync(root, { recursive: true });
  const marker = appPaths(root).workspaceVersionFile;
  const entries = readdirSync(root);
  if (entries.includes("workspace-version")) {
    if (!lstatSync(marker).isFile() || readFileSync(marker, "utf8") !== WORKSPACE_VERSION) {
      throw new Error(WORKSPACE_REJECTION_MESSAGE);
    }
    return;
  }
  if (entries.length !== 0) throw new Error(WORKSPACE_REJECTION_MESSAGE);
  // Exclusive creation: never replace an existing marker.
  writeFileSync(marker, WORKSPACE_VERSION, { flag: "wx", mode: 0o600 });
}
