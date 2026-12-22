/** Single-language Markdown schema contract. All runtime readers share this loader. */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { markSetting, type MarkPolicy } from "@shared/mark-policy.js";
import { isMap, isScalar, parseDocument } from "yaml";
import type { AppPaths } from "../paths.js";

export type SchemaSource = "bundled" | "user";
export type ParsedSchema = MarkPolicy & {
  readonly schemaId: string;
  readonly language: string;
  readonly visionGrading?: boolean;
  readonly body: string;
  readonly source: SchemaSource;
  readonly digest: string;
};

export const SCHEMA_ID = /^[a-z0-9][a-z0-9._-]*$/i;
export const MAX_SCHEMA_BYTES = 512 * 1024;
// The bundled Anki contract shares the directory, but is never a grading guide.
export const isPluginSchema = (source: SchemaSource, fileName: string) =>
  source === "bundled" && fileName.toLowerCase() === "anki.md";

type FailureCode = "invalid_yaml" | "invalid_policy" | "missing_field" | "missing_file" | "unreadable";
export type SchemaParseResult =
  | { readonly ok: true; readonly schema: ParsedSchema }
  | { readonly ok: false; readonly code: FailureCode; readonly message: string };

export class SchemaParseError extends Error {
  constructor(readonly schemaId: string, readonly code: FailureCode, message: string) {
    super(message);
    this.name = "SchemaParseError";
  }
}

const FRONTMATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

export function splitFrontmatter(text: string): { frontmatter: string; body: string } | null {
  const match = FRONTMATTER.exec(text);
  return match ? { frontmatter: match[1]!, body: text.slice(match[0].length) } : null;
}

export function parseSchemaText(text: string, schemaId: string, source: SchemaSource): ParsedSchema {
  const fail = (code: FailureCode, message: string): never => { throw new SchemaParseError(schemaId, code, message); };
  if (!SCHEMA_ID.test(schemaId)) return fail("invalid_policy", "That schema id is not valid.");
  if (Buffer.byteLength(text, "utf8") > MAX_SCHEMA_BYTES) return fail("invalid_policy", "That schema file is too large.");
  // Reject unpaired UTF-16 surrogates rather than silently replacing source bytes on write.
  if (Buffer.from(text, "utf8").toString("utf8") !== text) return fail("invalid_policy", "Schema text is not valid UTF-8.");
  const split = splitFrontmatter(text);
  if (!split) return fail("invalid_yaml", "Schema must begin with a closed YAML frontmatter block.");
  const doc = parseDocument(split.frontmatter, { prettyErrors: false, uniqueKeys: true });
  if (doc.errors.length || doc.warnings.length) return fail("invalid_yaml", "Invalid YAML frontmatter.");
  if (!isMap(doc.contents) || doc.contents.items.length < 1 || doc.contents.items.length > 5) {
    return fail("missing_field", "Schema frontmatter must contain language and supported settings.");
  }
  const languageField = doc.contents.items.find(({key}) => isScalar(key) && key.value === "language");
  if (!languageField) return fail("missing_field", "Schema language is required.");
  const { key, value } = languageField;
  const policy: MarkPolicy = {};
  let visionGrading: boolean | undefined;
  for (const field of doc.contents.items) {
    if (field === languageField) continue;
    const {key, value} = field;
    if (!isScalar(key) || key.tag || key.anchor)
      return fail("missing_field", "Schema frontmatter contains an unsupported field.");
    if (key.value !== "visionGrading") {
      if (!["defaultMarks", "defaultMcqMarks", "requireMaximumMarks"].includes(String(key.value)))
        return fail("missing_field", "Schema frontmatter contains an unsupported field.");
      const setting = isScalar(value) && !value.anchor && !value.tag && markSetting(key.value, value.value);
      if (!setting) return fail("invalid_policy", "Use a supported setting, a boolean for requireMaximumMarks and whole default marks from 1 to 1000.");
      Object.assign(policy, setting);
      continue;
    }
    if (!isScalar(value) || typeof value.value !== "boolean" || value.tag || value.anchor)
      return fail("invalid_policy", "Schema visionGrading must be a boolean.");
    visionGrading = value.value;
  }
  if (!isScalar(key) || key.value !== "language" || key.tag || key.anchor ||
      !isScalar(value) || typeof value.value !== "string" || value.tag || value.anchor ||
      !value.value || value.value.trim() !== value.value) {
    return fail("invalid_policy", "Schema language must be a single valid BCP-47 language tag.");
  }
  let language: string;
  try { language = new Intl.Locale(value.value).toString(); }
  catch { return fail("invalid_policy", "Schema language must be a single valid BCP-47 language tag."); }
  return {
    schemaId, language, body: split.body, source, ...policy,
    ...(visionGrading === undefined ? {} : { visionGrading }),
    digest: createHash("sha256").update(text, "utf8").digest("hex"),
  };
}

/** Read the winning source once. An invalid or unreadable override never falls back. */
export async function readSchemaSource(paths: AppPaths, resourcesDir: string, schemaId: string): Promise<{ source: SchemaSource; bytes: Buffer }> {
  if (typeof schemaId !== "string" || !SCHEMA_ID.test(schemaId)) {
    throw new SchemaParseError(schemaId, "invalid_policy", "That schema id is not valid.");
  }
  for (const [dir, source] of [[paths.userSchemasDir, "user"], [join(resourcesDir, "schemas"), "bundled"]] as const) {
    if (isPluginSchema(source, schemaId + ".md")) continue;
    try { return { source, bytes: await readFile(join(dir, schemaId + ".md")) }; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw new SchemaParseError(schemaId, "unreadable", "Schema file could not be read.");
      }
    }
  }
  throw new SchemaParseError(schemaId, "missing_file", "That schema file does not exist.");
}

export function decodeSchemaSource(bytes: Buffer, schemaId: string): string {
  if (bytes.length > MAX_SCHEMA_BYTES) throw new SchemaParseError(schemaId, "invalid_policy", "That schema file is too large.");
  // Preserve all original bytes, including CRLF and a possible leading BOM.
  try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw new SchemaParseError(schemaId, "invalid_policy", "Schema file is not valid UTF-8."); }
}

export async function loadSchema(paths: AppPaths, resourcesDir: string, schemaId: string): Promise<ParsedSchema> {
  const { source, bytes } = await readSchemaSource(paths, resourcesDir, schemaId);
  return parseSchemaText(decodeSchemaSource(bytes, schemaId), schemaId, source);
}

function safeParseFailure(error: unknown): SchemaParseResult {
  return error instanceof SchemaParseError
    ? { ok: false, code: error.code, message: error.message }
    : { ok: false, code: "unreadable", message: "Schema could not be read." };
}

export function parseSchema(text: string): SchemaParseResult {
  try { return { ok: true, schema: parseSchemaText(text, "inline", "bundled") }; }
  catch (error) { return safeParseFailure(error); }
}

export async function loadSchemaResult(paths: AppPaths, resourcesDir: string, schemaId: string): Promise<SchemaParseResult> {
  try { return { ok: true, schema: await loadSchema(paths, resourcesDir, schemaId) }; }
  catch (error) { return safeParseFailure(error); }
}
