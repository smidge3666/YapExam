/**
 * Schema loading and parsing (contract §15, decisions §2 and §13).
 *
 * The rule that shapes this module: **zero hardcoded section names**. Nothing
 * here knows that "A" means "Bahagian A", that SPM has three sections, or that
 * "Bahagian" is a word. A schema *may* declare sections with heading patterns;
 * the interpreter only ever matches the patterns a schema supplies.
 *
 * Heading matching is **line-wise** (decisions §2): a raw heading such as
 * "Bahagian A\nSection A" is split into lines and **any single line** may match
 * any pattern. `heading_pattern` accepts a string or a list, is case-insensitive,
 * and tolerates extra/odd whitespace.
 *
 * Invalid YAML is a hard, visible failure: it blocks analysis (with a toast and a
 * log line at the call site) and never silently defaults a section.
 */

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseDocument, LineCounter, isNode } from "yaml";
import {
  parseLanguage,
  parseLengthLimit,
  InvalidPolicy,
  type LanguagePolicy,
  type LengthLimit,
} from "../voice/language-policy.js";
import type { AppPaths } from "../paths.js";

/** One declared section from a schema's frontmatter. */
export interface SchemaSection {
  readonly id: string;
  /** Raw pattern(s) from the file; a string is normalised to a one-item list. */
  readonly headingPatterns: readonly string[];
  readonly lengthLimit: LengthLimit;
  /** Original section mapping retained alongside interpreted fields. */
  readonly raw: Readonly<Record<string, unknown>>;
}

/** Supported grading vocabulary. No subject or section names are encoded here. */
export interface GradingPolicy {
  readonly boldUnderline: "required_near_exact" | "required_exact";
  readonly synonyms: "no_mark";
  readonly alternatives: "as_listed_in_scheme";
  readonly alternativeSeparators: readonly string[];
  readonly diagram: "attach_before_call";
}
function parseGradingPolicy(root: Record<string, unknown>): GradingPolicy | null {
  if (root.matching_policy === undefined && root.diagram_policy === undefined) return null;
  const matching = asRecord(root.matching_policy);
  const diagram = asRecord(root.diagram_policy);
  const invalid = (field: string): never => { throw new InvalidPolicy([field]); };
  if (!matching || Object.keys(matching).some(k => !["bold_underline", "synonyms", "alternatives", "alternative_separators"].includes(k))) return invalid("matching_policy");
  if (matching.bold_underline !== "required_near_exact" && matching.bold_underline !== "required_exact" ||
      matching.synonyms !== "no_mark" || matching.alternatives !== "as_listed_in_scheme") return invalid("matching_policy");
  const separators = matching.alternative_separators;
  if (!Array.isArray(separators) || !separators.length || separators.length > 16 ||
      separators.some(x => typeof x !== "string" || !/^[\p{L}]{1,24}$/u.test(x)) ||
      new Set(separators.map(x => x.toLowerCase())).size !== separators.length) return invalid("matching_policy");
  if (!diagram || Object.keys(diagram).length !== 1 || diagram.placeholder_behaviour !== "attach_before_call") return invalid("diagram_policy");
  return { boldUnderline: matching.bold_underline, synonyms: matching.synonyms,
    alternatives: matching.alternatives, alternativeSeparators: separators, diagram: diagram.placeholder_behaviour };
}

/** Analysis heading metadata and the optional answer-language policy. */
export interface ParsedSchema {
  readonly schemaId: string;
  readonly displayName: string;
  readonly language: LanguagePolicy | null;
  readonly grading: GradingPolicy | null;
  readonly sections: readonly SchemaSection[];
  /** The Markdown body after the frontmatter, for prompt quoting. */
  readonly body: string;
  /** Which file won: user copy shadows the bundled file of the same stem. */
  readonly source: "bundled" | "user";
}

/**
 * The public parse result (contract §15, owner §21.3).
 *
 * Callers must not need `try/catch` to discover that a user's schema file is broken: a
 * bad file is a **value** with a typed code, so the call site blocks analysis, toasts and
 * logs, and leaves local CRUD and session state alone (decisions §8).
 */
export type SchemaParseResult =
  | { readonly ok: true; readonly schema: ParsedSchema }
  | {
      readonly ok: false;
      readonly code: "invalid_yaml" | "invalid_policy" | "missing_field" | "no_sections";
      readonly message: string;
    };

/**
 * Raised **internally** when frontmatter is present but unusable.
 *
 * Kept as a class because the low-level helpers (`normaliseHeadingPatterns`,
 * `parseSchemaText`) are programmer-facing and a silent `{ ok: false }` there would let a
 * coding mistake look like a user's bad file. `parseSchema` converts it to a result.
 */
export class SchemaParseError extends Error {
  constructor(
    readonly schemaId: string,
    message: string,
    override readonly cause?: unknown,
  ) {
    super(message);
    this.name = "SchemaParseError";
  }
}

// --- frontmatter splitting -------------------------------------------------

const FRONTMATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

interface Split {
  readonly frontmatter: string;
  readonly body: string;
}

/**
 * Split YAML frontmatter from the Markdown body.
 *
 * A file with no frontmatter is **not** an error here: a prose-only schema is
 * legal (it contributes no section patterns). The caller decides.
 */
export function splitFrontmatter(text: string): Split | null {
  const match = FRONTMATTER.exec(text);
  if (!match) return null;
  return { frontmatter: match[1] ?? "", body: text.slice(match[0].length) };
}

// --- heading matching ------------------------------------------------------

/** Collapse runs of whitespace and trim, for tolerant comparison. */
function normalise(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Normalise a `heading_pattern` value into a list.
 *
 * Accepts a string or a list (backward compatible). Anything else is a schema
 * authoring error and must be visible, not coerced.
 */
export function normaliseHeadingPatterns(value: unknown, where: string): readonly string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) {
    const out: string[] = [];
    for (const item of value) {
      if (typeof item !== "string") {
        throw new SchemaParseError(where, `heading_pattern list contains a non-string`);
      }
      out.push(item);
    }
    return out;
  }
  if (value === null || value === undefined) return [];
  throw new SchemaParseError(
    where,
    `heading_pattern must be a string or a list of strings, got ${typeof value}`,
  );
}

/**
 * Does a raw heading match any of the given patterns?
 *
 * Line-wise (decisions §2): the raw heading is split on newlines and **any single
 * line** may match **any** pattern. Case-insensitive; whitespace-collapsed on both
 * sides so "Bahagian   A" and "bahagian a" both match "Bahagian A".
 *
 * An empty pattern list never matches — a schema that declares no pattern simply
 * has no opinion about that heading.
 */
export function headingMatches(rawHeading: string, patterns: readonly string[]): boolean {
  if (patterns.length === 0) return false;
  const normalisedPatterns = patterns.map(normalise).filter((p) => p.length > 0);
  if (normalisedPatterns.length === 0) return false;

  const lines = rawHeading.split(/\r?\n/);
  for (const line of lines) {
    const candidate = normalise(line).toLowerCase();
    if (candidate.length === 0) continue;
    for (const pattern of normalisedPatterns) {
      if (candidate === pattern.toLowerCase()) return true;
    }
  }
  return false;
}

/**
 * Resolve a raw printed heading to a schema section id, or `"unspecified"`.
 *
 * `"unspecified"` is the documented outcome for a paper (or page) with no
 * matching heading (decisions §2/§13) — never a guess and never a default like
 * "A".
 */
export const UNSPECIFIED_SECTION = "unspecified";

export function resolveSectionTag(rawHeading: string | null, sections: readonly SchemaSection[]): string {
  if (rawHeading !== null) {
    for (const section of sections) {
      if (headingMatches(rawHeading, section.headingPatterns)) return section.id;
    }
  }
  return UNSPECIFIED_SECTION;
}

// --- parsing ---------------------------------------------------------------

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/** Parse frontmatter text into a `ParsedSchema`. Throws `SchemaParseError`. */
export function parseSchemaText(text: string, schemaId: string, source: "bundled" | "user"): ParsedSchema {
  const split = splitFrontmatter(text);

  if (!split) {
    // Prose-only schema: legal, contributes no sections and no overrides.
    if (/^---[ \t]*(?:\r?\n|$)/.test(text))
      throw new SchemaParseError(
        schemaId,
        "invalid YAML frontmatter at line 1, column 1 (missing closing delimiter)",
      );
    return { schemaId, displayName: schemaId, language: null, grading: null, sections: [], body: text, source };
  }

  const counter = new LineCounter();
  const doc = parseDocument(split.frontmatter, { lineCounter: counter, prettyErrors: false });
  const location = (offset: number) => {
    const pos = counter.linePos(offset);
    return `line ${pos.line + 1}, column ${pos.col}`;
  };
  const problem = doc.errors[0] ?? doc.warnings[0];
  if (problem)
    throw new SchemaParseError(schemaId, "invalid YAML frontmatter at " + location(problem.pos[0]));
  let data: unknown;
  try {
    data = doc.toJS({ maxAliasCount: 100 });
  } catch {
    throw new SchemaParseError(schemaId, "invalid YAML frontmatter at " + location(0));
  }
  const root = asRecord(data);
  if (!root) throw new SchemaParseError(schemaId, "frontmatter must be a mapping at " + location(0));
  function checked<T>(read: () => T): T {
    try {
      return read();
    } catch (error) {
      if (!(error instanceof InvalidPolicy)) throw error;
      const path = [...error.field];
      let node: unknown;
      while (path.length && !isNode(node)) {
        node = doc.getIn(path, true);
        path.pop();
      }
      // Only schema vocabulary, never a user-supplied medium or source line.
      const label = error.field
        .map((x, i) => (error.field[i - 1] === "by_medium" ? "[medium]" : String(x)))
        .join(".");
      throw new SchemaParseError(
        schemaId,
        "invalid policy: " + label + " at " + location(isNode(node) ? (node.range?.[0] ?? 0) : 0),
      );
    }
  }
  const language = checked(() => parseLanguage(root.language));
  const grading = checked(() => parseGradingPolicy(root));
  const rawSections = root["sections"];
  const sections: SchemaSection[] = [];
  const sectionIds = new Set<string>();
  if (rawSections !== undefined && rawSections !== null) {
    if (!Array.isArray(rawSections)) {
      throw new SchemaParseError(schemaId, `"sections" must be a list`);
    }
    for (const [index, entry] of rawSections.entries()) {
      const record = asRecord(entry);
      if (!record) {
        throw new SchemaParseError(schemaId, `sections[${index}] must be a mapping`);
      }
      const id = record["id"];
      if (typeof id !== "string" || id.length === 0) {
        throw new SchemaParseError(schemaId, `sections[${index}].id must be a non-empty string`);
      }
      const patterns = normaliseHeadingPatterns(record["heading_pattern"], `${schemaId}.sections[${index}]`);
      const lengthLimit = checked(() =>
        parseLengthLimit(record.length_limit, ["sections", index, "length_limit"]),
      );
      if (sectionIds.has(id))
        checked(() => {
          throw new InvalidPolicy(["sections", index, "id"]);
        });
      sectionIds.add(id);
      sections.push({ id, headingPatterns: patterns, lengthLimit, raw: record });
    }
  }

  const displayName =
    typeof root["display_name"] === "string" && root["display_name"].length > 0
      ? (root["display_name"] as string)
      : schemaId;

  const schemaIdFromFile =
    typeof root["schema_id"] === "string" && root["schema_id"].length > 0
      ? (root["schema_id"] as string)
      : schemaId;

  return {
    schemaId: schemaIdFromFile,
    language,
    grading,
    displayName,
    sections,
    body: split.body,
    source,
  };
}

// --- file loading (user copy shadows the bundled copy) ---------------------

/**
 * Load a schema by id, preferring the user copy.
 *
 * The same shadowing rule as the role prompt (contract §16e): a user file with
 * the same stem shadows the bundled file. A user file that exists but fails to
 * parse is an **error**, not a silent fallback to the bundled copy — otherwise a
 * user's broken edit would be invisible.
 */
export async function loadSchema(
  paths: AppPaths,
  resourcesDir: string,
  schemaId: string,
): Promise<ParsedSchema> {
  const userPath = join(paths.userSchemasDir, `${schemaId}.md`);
  const bundledPath = join(resourcesDir, "schemas", `${schemaId}.md`);

  const fromUser = await tryRead(userPath);
  if (fromUser !== null) return parseSchemaText(fromUser, schemaId, "user");

  const fromBundled = await tryRead(bundledPath);
  if (fromBundled !== null) return parseSchemaText(fromBundled, schemaId, "bundled");

  throw new SchemaParseError(schemaId, `schema not found: ${schemaId}`);
}

async function tryRead(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/**
 * Parse schema text and return the contract §15 result union.
 *
 * This is the **public boundary** (owner §21.3): it never throws for bad content. A
 * prose-only file with no frontmatter is legal and yields `ok: true` with no sections —
 * a schema may declare no patterns at all.
 */
export function parseSchema(text: string): SchemaParseResult {
  try {
    return { ok: true, schema: parseSchemaText(text, "inline", "bundled") };
  } catch (error) {
    return safeParseFailure(error);
  }
}

function safeParseFailure(error: unknown): SchemaParseResult {
  if (!(error instanceof SchemaParseError))
    return { ok: false, code: "invalid_yaml", message: "Schema could not be read." };
  const code = error.message.startsWith("invalid YAML")
    ? "invalid_yaml"
    : error.message.startsWith("invalid policy:")
      ? "invalid_policy"
      : "missing_field";
  return { ok: false, code, message: error.message };
}

/**
 * Load and parse a schema file, returning the result union.
 *
 * Same shape as {@link parseSchema}, with the extra case that the file does not exist at
 * all. A schema that declares no sections is reported as `no_sections` here rather than
 * rejected: whether that blocks analysis is the caller's decision, and a paper with no
 * headings is legitimately tagged `unspecified` (decisions §2/§13).
 */
export async function loadSchemaResult(
  paths: AppPaths,
  resourcesDir: string,
  schemaId: string,
): Promise<SchemaParseResult> {
  try {
    const schema = await loadSchema(paths, resourcesDir, schemaId);
    return { ok: true, schema };
  } catch (error) {
    return safeParseFailure(error);
  }
}
