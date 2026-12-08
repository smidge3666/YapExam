import { isMap, isScalar, parseDocument } from "yaml";

export type SchemaDraft =
  | { mode: "structured"; language: string; body: string }
  | { mode: "raw"; language: null; body: string };

const FRONTMATTER = /^(---[ \t]*\r?\n)([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
function header(text: string) {
  const match = FRONTMATTER.exec(text);
  if (!match) return null;
  const doc = parseDocument(match[2]!, { prettyErrors: false, uniqueKeys: true });
  if (doc.errors.length || doc.warnings.length || !isMap(doc.contents) || doc.contents.items.length !== 1) return null;
  const { key, value } = doc.contents.items[0]!;
  if (!isScalar(key) || key.value !== "language" || key.tag || key.anchor ||
      !isScalar(value) || value.tag || value.anchor || typeof value.value !== "string" ||
      value.value.trim() !== value.value || !value.range) return null;
  const language = new Intl.Locale(value.value).toString();
  const [start, end] = value.range;
  if (/[\r\n]/.test(match[2]!.slice(start, end))) return null;
  return { language, body: text.slice(match[0].length), bodyStart: match[0].length,
    start: match[1]!.length + start, end: match[1]!.length + end };
}

export function inspectSchemaDraft(text: string): SchemaDraft {
  try {
    const h = header(text);
    if (h) return { mode: "structured", language: h.language, body: h.body };
  } catch { /* Invalid language or YAML: preserve the complete source. */ }
  return { mode: "raw", language: null, body: text };
}

export function editSchemaLanguage(text: string, language: string): string {
  const h = header(text);
  if (!h) throw new Error("Edit the complete source to repair the schema.");
  const tag = new Intl.Locale(language).toString();
  if (tag === h.language) return text;
  return text.slice(0, h.start) + JSON.stringify(tag) + text.slice(h.end);
}

export function editSchemaBody(text: string, body: string): string {
  const h = header(text);
  if (!h) throw new Error("Edit the complete source to repair the schema.");
  const prefix = text.slice(0, h.bodyStart);
  return prefix + (body && !prefix.endsWith("\n") ? "\n" : "") + body;
}
