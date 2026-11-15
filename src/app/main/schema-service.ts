import { readdir, readFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import type { SchemaRef } from "@shared/types.js";
import type { AppPaths } from "./paths.js";

export async function listSchemas(paths: AppPaths, resourcesDir: string): Promise<readonly SchemaRef[]> {
  const byId = new Map<string, SchemaRef>();
  for (const [dir, source] of [[join(resourcesDir, "schemas"), "bundled"], [paths.userSchemasDir, "user"]] as const) {
    try {
      const entries = await readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || extname(entry.name).toLowerCase() !== ".md") continue;
        const id = basename(entry.name, ".md");
        byId.set(id, { id, fileName: entry.name, displayName: title(id), source });
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return [...byId.values()].sort((a, b) => a.displayName.localeCompare(b.displayName));
}
function title(id: string): string { return id.split("-").map((s) => s ? s[0]!.toUpperCase() + s.slice(1) : s).join(" "); }
