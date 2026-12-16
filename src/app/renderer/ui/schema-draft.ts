import { markSetting, type MarkPolicy } from "@shared/mark-policy.js";
import { isMap, isScalar, parseDocument } from "yaml";

export type SchemaDraft =
  | ({ mode: "structured"; language: string; body: string; visionGrading?: boolean } & MarkPolicy)
  | { mode: "raw"; language: null; body: string; visionGrading?: undefined };

const FRONTMATTER = /^(---[ \t]*\r?\n)([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
function header(text: string) {
  const match = FRONTMATTER.exec(text);
  if (!match) return null;
  const doc = parseDocument(match[2]!, { prettyErrors: false, uniqueKeys: true });
  if (doc.errors.length || doc.warnings.length || !isMap(doc.contents) || (doc.contents.items.length < 1 || doc.contents.items.length > 5)) return null;
  const languageField = doc.contents.items.find(({key}) => isScalar(key) && key.value === 'language');
  if (!languageField) return null;
  const { key, value } = languageField;
  const policy: MarkPolicy = {};
  const ranges = new Map<string, { start: number; end: number }>();
  let vision: {value: boolean; start: number; end: number} | undefined;
  for (const item of doc.contents.items) {
    if (item === languageField) continue;
    const {key, value} = item;
    if (!isScalar(key) || key.tag || key.anchor ||
        !isScalar(value) || value.tag || value.anchor || !value.range) return null;
    const [start, end] = value.range;
    if (/[\r\n]/.test(match[2]!.slice(start, end))) return null;
    if (key.value !== "visionGrading") {
      const setting = markSetting(key.value, value.value);
      if (!setting || typeof key.value !== "string") return null;
      Object.assign(policy, setting);
      ranges.set(key.value, { start: match[1]!.length + start, end: match[1]!.length + end });
      continue;
    }
    if (typeof value.value !== "boolean") return null;
    vision = {value: value.value, start: match[1]!.length + start, end: match[1]!.length + end};
  }
  if (!isScalar(key) || key.value !== "language" || key.tag || key.anchor ||
      !isScalar(value) || value.tag || value.anchor || typeof value.value !== "string" ||
      value.value.trim() !== value.value || !value.range) return null;
  const language = new Intl.Locale(value.value).toString();
  const [start, end] = value.range;
  if (/[\r\n]/.test(match[2]!.slice(start, end))) return null;
  return { policy, ranges, flow: doc.contents.flow, language, body: text.slice(match[0].length), bodyStart: match[0].length, vision,
    frontmatterEnd: match[1]!.length + match[2]!.length, eol: match[1]!.endsWith('\r\n') ? '\r\n' : '\n',
    start: match[1]!.length + start, end: match[1]!.length + end };
}

export function inspectSchemaDraft(text: string): SchemaDraft {
  try {
    const h = header(text);
    if (h) return { mode: "structured", language: h.language, body: h.body, ...h.policy, ...(h.vision ? {visionGrading: h.vision.value} : {}) };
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

export function editSchemaVisionGrading(text: string, enabled: boolean): string {
  const h = header(text);
  if (!h) throw new Error('Edit the complete source to repair the schema.');
  if (enabled === (h.vision?.value ?? false)) return text;
  if (h.vision) return text.slice(0, h.vision.start) + String(enabled) + text.slice(h.vision.end);
  return text.slice(0, h.frontmatterEnd) + h.eol + 'visionGrading: true' + text.slice(h.frontmatterEnd);
}

export function editMarkSetting(text: string, key: keyof MarkPolicy, value: number | boolean | null): string {
  const h = header(text);
  if (!h || !markSetting(key, value)) throw new Error("Invalid mark setting.");
  const range = h.ranges.get(key);
  if (value === null || value === false) {
    if (!range) return text;
    const start = text.lastIndexOf("\n", range.start - 1) + 1;
    const end = text.indexOf("\n", range.end);
    if (h.flow || end < 0) throw new Error("Cannot safely remove this setting.");
    const next = text.slice(0, start) + text.slice(end + 1);
    const updated = header(next);
    if (!updated || updated.ranges.has(key)) throw new Error("Cannot safely remove this setting.");
    return next;
  }
  if (value === h.policy[key]) return text;
  if (h.flow && !range) throw new Error("Cannot safely add this setting.");
  if (range) return text.slice(0, range.start) + String(value) + text.slice(range.end);
  return text.slice(0, h.frontmatterEnd) + h.eol + key + ": " + String(value) + text.slice(h.frontmatterEnd);
}

export function editSchemaBody(text: string, body: string): string {
  const h = header(text);
  if (!h) throw new Error("Edit the complete source to repair the schema.");
  const prefix = text.slice(0, h.bodyStart);
  return prefix + (body && !prefix.endsWith("\n") ? "\n" : "") + body;
}
