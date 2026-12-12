/** Filename-based Markdown files. Runtime and Settings share precedence and parsing. */
import { readdir, rename, rm, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { appError, E } from "@shared/errors.js";
import type { SchemaRef } from "@shared/types.js";
import type { AppPaths } from "./paths.js";
import { decodeSchemaSource, loadSchemaResult, parseSchemaText, readSchemaSource, SCHEMA_ID, SchemaParseError } from "./analysis/schema-parser.js";
import { ensureDir } from "./fs.js";
import { SubjectStore } from "./subject-store.js";

const bundledDir = (resourcesDir: string) => join(resourcesDir, "schemas");
function assertSchemaId(id: string): void {
  if (typeof id !== "string" || !SCHEMA_ID.test(id)) throw appError(E.INVALID, "That schema id is not valid.");
}

function schemaError(error: unknown): never {
  if (error instanceof SchemaParseError) {
    throw appError(error.code === "missing_file" ? E.NOT_FOUND : E.INVALID, error.message);
  }
  throw error;
}

export async function listSchemas(paths: AppPaths, resourcesDir: string): Promise<readonly SchemaRef[]> {
  const byId = new Map<string, SchemaRef["source"]>();
  for (const [dir, source] of [[bundledDir(resourcesDir), "bundled"], [paths.userSchemasDir, "user"]] as const) {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
      const id = entry.name.slice(0, -3);
      if (SCHEMA_ID.test(id)) byId.set(id, source);
    }
  }
  const refs = await Promise.all([...byId].map(async ([id, source]): Promise<SchemaRef> => {
    const parsed = await loadSchemaResult(paths, resourcesDir, id);
    return { id, fileName: id + ".md", source: parsed.ok ? parsed.schema.source : source,
      language: parsed.ok ? parsed.schema.language : null, digest: parsed.ok ? parsed.schema.digest : null };
  }));
  return refs.sort((a, b) => a.fileName.localeCompare(b.fileName));
}

export async function readSchema(paths: AppPaths, resourcesDir: string, id: string): Promise<string> {
  assertSchemaId(id);
  try {
    return decodeSchemaSource((await readSchemaSource(paths, resourcesDir, id)).bytes, id);
  } catch (error) { return schemaError(error); }
}

/** Create or replace a user schema atomically; never mutate bundled content. */
export async function writeSchema(paths: AppPaths, _resourcesDir: string, id: string, text: string): Promise<SchemaRef> {
  assertSchemaId(id);
  if (typeof text !== "string") throw appError(E.INVALID, "Schema text is required.");
  let parsed;
  try { parsed = parseSchemaText(text, id, "user"); }
  catch (error) { return schemaError(error); }
  await ensureDir(paths.userSchemasDir);
  const destination = join(paths.userSchemasDir, id + ".md");
  const temp = destination + "." + process.pid + "." + randomBytes(6).toString("hex") + ".tmp";
  try {
    await writeFile(temp, text, { encoding: "utf8", mode: 0o600 });
    await rename(temp, destination);
  } finally {
    await rm(temp, { force: true }).catch(() => undefined);
  }
  return { id, fileName: id + ".md", language: parsed.language, digest: parsed.digest, source: "user" };
}

export async function deleteSchema(paths: AppPaths, resourcesDir: string, id: string): Promise<void> {
  assertSchemaId(id);
  let found;
  try { found = await readSchemaSource(paths, resourcesDir, id); }
  catch (error) { return schemaError(error); }
  if (found.source === "bundled") throw appError(E.INVALID, "Bundled schemas cannot be deleted. Save your own copy instead.");
  if ((await new SubjectStore(paths).list()).some(subject => subject.settings.schemaId === id)) {
    throw appError(E.INVALID, "This schema is assigned to a subject. Select a different schema for that subject before deleting it.");
  }
  await rm(join(paths.userSchemasDir, id + ".md"), { force: true });
}
