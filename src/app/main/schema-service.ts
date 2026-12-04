/**
 * Schema files (spec §16).
 *
 * A schema is a Markdown file in `resources/schemas` (bundled) or
 * `userData/schemas` (yours). The list is read-only metadata; the read/write
 * calls are how the settings page edits one.
 *
 * Discipline:
 * - only direct `*.md` children of either directory are listed, so a stray
 *   file in a subdirectory can never become a schema;
 * - an id is a file stem and must match `SCHEMA_ID`, so a request can never
 *   walk out of the directory;
 * - a write always lands in `userData/schemas`: a bundled file is never
 *   mutated, and a user file of the same name shadows it;
 * - delete refuses a bundled schema, because there would be nothing left to
 *   fall back to.
 */

import { readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { basename, extname, join } from "node:path";
import { appError, E } from "@shared/errors.js";
import type { SchemaRef } from "@shared/types.js";
import type { AppPaths } from "./paths.js";
import { parseSchema, splitFrontmatter } from "./analysis/schema-parser.js";
import { isMap, isScalar, parseDocument } from "yaml";
import { ensureDir } from "./fs.js";

/** File stems, not paths: letters, digits, dash, underscore, dot inside. */
const SCHEMA_ID = /^[a-z0-9][a-z0-9._-]*$/i;
const MAX_SCHEMA_BYTES = 512 * 1024;

const bundledDir = (resourcesDir: string) => join(resourcesDir, "schemas");

function schemaPath(paths: AppPaths, resourcesDir: string, id: string, source: SchemaRef["source"]): string {
  return source === "bundled"
    ? join(bundledDir(resourcesDir), `${id}.md`)
    : join(paths.userSchemasDir, `${id}.md`);
}

/** Which directory holds this id. User files shadow bundled ones. */
async function locate(paths: AppPaths, resourcesDir: string, id: string): Promise<SchemaRef | null> {
  for (const source of ["user", "bundled"] as const) {
    try {
      await readFile(schemaPath(paths, resourcesDir, id, source));
      return { id, fileName: `${id}.md`, displayName: displayName(id, await readFrontmatterTitle(schemaPath(paths, resourcesDir, id, source))), source };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
  }
  return null;
}

/** The frontmatter's own title, when it has one (quoted or bare). */
async function readFrontmatterTitle(path: string): Promise<string | null> {
  try {
    const raw = await readFile(path, "utf8");
    const split = splitFrontmatter(raw);
    if (!split) return null;
    const doc = parseDocument(split.frontmatter, { prettyErrors: false });
    if (doc.errors.length || doc.warnings.length || !isMap(doc.contents)) return null;
    const title: unknown = doc.contents.get("display_name", true);
    return isScalar(title) && typeof title.value === "string" ? title.value.trim() || null : null;
  } catch {
    return null;
  }
}

function displayName(id: string, title: string | null): string {
  if (title) return title;
  return id.split("-").map((part) => (part ? part[0]!.toUpperCase() + part.slice(1) : part)).join(" ");
}

export async function listSchemas(paths: AppPaths, resourcesDir: string): Promise<readonly SchemaRef[]> {
  const byId = new Map<string, SchemaRef>();
  for (const [dir, source] of [[bundledDir(resourcesDir), "bundled"], [paths.userSchemasDir, "user"]] as const) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    for (const entry of entries) {
      if (!entry.isFile() || extname(entry.name).toLowerCase() !== ".md") continue;
      const id = basename(entry.name, ".md");
      if (!SCHEMA_ID.test(id)) continue;
      byId.set(id, {
        id,
        fileName: entry.name,
        displayName: displayName(id, await readFrontmatterTitle(join(dir, entry.name))),
        source,
      });
    }
  }
  return [...byId.values()].sort((a, b) => a.displayName.localeCompare(b.displayName));
}

export async function readSchema(paths: AppPaths, resourcesDir: string, id: string): Promise<string> {
  assertSchemaId(id);
  const found = await locate(paths, resourcesDir, id);
  if (!found) throw appError(E.NOT_FOUND, "That schema file does not exist.");
  const raw = await readFile(schemaPath(paths, resourcesDir, id, found.source), "utf8");
  if (Buffer.byteLength(raw, "utf8") > MAX_SCHEMA_BYTES) throw appError(E.INVALID, "That schema file is too large to edit.");
  return raw;
}

/** Create or replace a user schema. Bundled files are never written. */
export async function writeSchema(paths: AppPaths, resourcesDir: string, id: string, text: string): Promise<SchemaRef> {
  assertSchemaId(id);
  if (Buffer.byteLength(text, "utf8") > MAX_SCHEMA_BYTES) throw appError(E.INVALID, "That schema is too large to save.");
  const checked = parseSchema(text);
  if (!checked.ok) throw appError(E.INVALID, checked.message);
  await ensureDir(paths.userSchemasDir);
  const destination = join(paths.userSchemasDir, `${id}.md`);
  const temp = `${destination}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await writeFile(temp, text, { encoding: "utf8", mode: 0o600 });
    await rename(temp, destination);
  } finally {
    await rm(temp, { force: true }).catch(() => undefined);
  }
  return {
    id,
    fileName: `${id}.md`,
    displayName: displayName(id, await readFrontmatterTitle(destination)),
    source: "user",
  };
}

/** Remove a user schema. A bundled schema cannot be deleted. */
export async function deleteSchema(paths: AppPaths, resourcesDir: string, id: string): Promise<void> {
  assertSchemaId(id);
  const found = await locate(paths, resourcesDir, id);
  if (!found) throw appError(E.NOT_FOUND, "That schema file does not exist.");
  if (found.source === "bundled") throw appError(E.INVALID, "Bundled schemas cannot be deleted. Save your own copy instead.");
  await rm(schemaPath(paths, resourcesDir, id, "user"), { force: true });
}

function assertSchemaId(id: string): void {
  if (typeof id !== "string" || !SCHEMA_ID.test(id)) throw appError(E.INVALID, "That schema id is not valid.");
}
