import { isAlias, isMap, isNode, isScalar, isSeq, parseDocument, visit } from "yaml";

export type SchemaPath = (string | number)[];
export type LengthDraft = { mode: "omitted" | "none" | "per_scheme" | "max_words"; maxWords: number };
export type SchemaField = {
  path: SchemaPath;
  label: string;
  group: string;
  kind: "text" | "list" | "number" | "choice" | "length";
  value: string | string[] | number | LengthDraft;
  options?: string[];
};
export type SchemaDraft = { mode: "structured" | "raw"; body: string; fields: SchemaField[] };

// Same delimiters as the main parser. The offsets refer to the original UTF-16
// string, including any CRLF, delimiter whitespace and leading body newlines.
const FRONTMATTER = /^(---[ \t]*\r?\n)([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const OPEN = /^---[ \t]*(?:\r?\n|$)/;
type RecordValue = Record<string, unknown>;
const record = (v: unknown): v is RecordValue => !!v && typeof v === "object" && !Array.isArray(v);
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(x => typeof x === "string");
const fail = (): never => { throw new Error("Schema header cannot be edited safely as structured settings."); };
const range = (v: unknown): [number, number, number] => {
  if (!isNode(v) || !v.range) return fail();
  return v.range;
};
const samePath = (a: SchemaPath, b: SchemaPath) => a.length === b.length && a.every((v, i) => v === b[i]);
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (record(value)) return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]));
  return value;
}
const equal = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const isSingleLine = (s: string) => !/[\r\n]/.test(s);

// Source tokens distinguish actual comments from '#' inside quoted scalars.
// Collect offsets once, including comments in flow collections before ']'/'}'.
function commentOffsets(token: unknown): number[] {
  if (Array.isArray(token)) return token.flatMap(commentOffsets);
  if (!record(token)) return [];
  if (token.type === "comment" && typeof token.offset === "number") return [token.offset];
  return Object.values(token).flatMap(commentOffsets);
}

function header(text: string) {
  const match = FRONTMATTER.exec(text);
  if (!match) return OPEN.test(text) ? fail() : null;
  const source = match[2]!;
  const doc = parseDocument(source, { prettyErrors: false, keepSourceTokens: true });
  if (doc.errors.length || doc.warnings.length || !isMap(doc.contents)) return fail();
  // Aliases, tagged values, complex keys and multiline scalars are legal in
  // some YAML documents, but editing a single value may change other values or
  // consume source beyond its visible setting. Use the existing raw editor.
  visit(doc, {
    Node(_, node) {
      if (isAlias(node) || node.tag || ("anchor" in node && node.anchor)) fail();
      if (!node.range) fail();
      if (isScalar(node) && !isSingleLine(source.slice(node.range![0], node.range![1]))) fail();
    },
    Pair(_, pair) {
      if (!isScalar(pair.key) || typeof pair.key.value !== "string" || !pair.value ||
          pair.key.value === "<<" || ["__proto__", "constructor", "prototype"].includes(pair.key.value)) fail();
    },
  });
  const root: unknown = doc.toJS({ maxAliasCount: 0 });
  if (!record(root)) return fail();
  const comments = commentOffsets(doc.contents.srcToken);
  return { doc, root, source, comments, offset: match[1]!.length, bodyStart: match[0].length, body: text.slice(match[0].length) };
}
type Header = NonNullable<ReturnType<typeof header>>;
const containsComment = (h: Header, start: number, end: number) => h.comments.some(at => at >= start && at < end);

function fieldsFor(h: Header): SchemaField[] {
  const {root, doc} = h;
  const fields: SchemaField[] = [];
  const add = (path: SchemaPath, group: string, kind: SchemaField["kind"], value: SchemaField["value"], options?: string[]) => {
    const node = doc.getIn(path, true);
    if (isMap(node) || isSeq(node)) {
      // A changed collection may need to be resized. Never consume embedded
      // comments; a trailing comment after its value range remains untouched.
      const [start,end] = range(node);
      if (containsComment(h,start,end)) fail();
    }
    fields.push({path, group, label: String(path.at(-1)), kind, value, ...(options ? { options } : {})});
  };
  const text = (v: unknown): string => typeof v === "string" ? v : fail();
  const list = (v: unknown): string[] => strings(v) ? v : fail();
  const num = (v: unknown): number => typeof v === "number" && Number.isFinite(v) ? v : fail();
  const obj = (v: unknown): RecordValue => record(v) ? v : fail();
  const arr = (v: unknown): unknown[] => Array.isArray(v) ? v : fail();
  const keys = (v: RecordValue, known: string[]) => { if (Object.keys(v).some(k => !known.includes(k))) fail(); };
  keys(root, ["schema_id","display_name","sections","language","matching_policy","diagram_policy"]);
  if (root.schema_id !== undefined) text(root.schema_id);
  add(["display_name"], "general", "text", root.display_name === undefined ? "" : text(root.display_name));
  if (root.sections !== undefined && root.sections !== null) {
    arr(root.sections).forEach((item,i) => {
      const s = obj(item), p = ["sections",i], group = `section:${i+1}`;
      add([...p,"id"],group,"text",text(s.id));
      const patterns = s.heading_pattern;
      // Legacy aliases remain in the file, but are no longer a visible control.
      if (patterns !== undefined) add([...p,"heading_pattern"],group,"list",patterns == null ? [] : typeof patterns === "string" ? [patterns] : list(patterns));
      const length = s.length_limit;
      let value: LengthDraft;
      if (length === undefined || length === "none" || length === "per_scheme") {
        value = {mode: length ?? "omitted",maxWords: 1};
      } else {
        const mapping = obj(length);
        keys(mapping, ["max_words"]);
        value = {mode:"max_words",maxWords:num(mapping.max_words)};
      }
      add([...p,"length_limit"],group,"length",value);
    });
  }
  if (root.language !== undefined) {
    const language = obj(root.language);
    keys(language, ["by_medium","code_switch","exempt_terms"]);
    const media = obj(language.by_medium);
    for (const [id,item] of Object.entries(media)) {
      const m = obj(item), p = ["language","by_medium",id], group = `medium:${id}`;
      keys(m, ["allowed","normalize_to"]);
      const allowed = list(m.allowed);
      add([...p,"allowed"],group,"list",allowed);
      add([...p,"normalize_to"],group,"choice",text(m.normalize_to),allowed);
    }
    const code = obj(language.code_switch);
    keys(code, ["mixed_above","wrong_at_or_above","min_tagged_fraction"]);
    for (const key of ["mixed_above","wrong_at_or_above","min_tagged_fraction"]) {
      add(["language","code_switch",key],"code_switch","number",num(code[key]));
    }
    arr(language.exempt_terms).forEach((item,i) => {
      const e = obj(item), p = ["language","exempt_terms",i], group = `exempt:${i+1}`;
      keys(e, ["for_medium","language","terms"]);
      add([...p,"for_medium"],group,"choice",text(e.for_medium),Object.keys(media));
      add([...p,"language"],group,"text",text(e.language));
      add([...p,"terms"],group,"list",list(e.terms));
    });
  }
  if (root.matching_policy !== undefined || root.diagram_policy !== undefined) {
    const matching = obj(root.matching_policy), diagram = obj(root.diagram_policy);
    keys(matching, ["bold_underline","synonyms","alternatives","alternative_separators"]);
    keys(diagram, ["placeholder_behaviour"]);
    if (matching.synonyms !== "no_mark" || matching.alternatives !== "as_listed_in_scheme" ||
        diagram.placeholder_behaviour !== "attach_before_call") fail();
    const options = ["required_near_exact","required_exact"];
    const mode = text(matching.bold_underline);
    if (!options.includes(mode)) fail();
    add(["matching_policy","bold_underline"],"grading","choice",mode,options);
    add(["matching_policy","alternative_separators"],"grading","list",list(matching.alternative_separators));
  }
  return fields;
}

export function inspectSchemaDraft(text: string): SchemaDraft {
  try {
    const h = header(text);
    return { mode: "structured", body: h?.body ?? text, fields: h ? fieldsFor(h) : [] };
  } catch {
    return { mode: "raw", body: text, fields: [] };
  }
}

type Edit = { start: number; end: number; replacement: string };
const splice = (source: string, edit: Edit) => source.slice(0,edit.start) + edit.replacement + source.slice(edit.end);
const newline = (source: string) => source.includes("\r\n") ? "\r\n" : "\n";
// JSON string literals, arrays and objects are also valid YAML flow values.
// Always quote edited strings to prevent special YAML characters from becoming
// syntax. Untouched scalars retain their exact original quoting and spelling.
const literal = (value: unknown) => JSON.stringify(value);
function replaceNode(h: Header, node: unknown, value: unknown): Edit {
  const [start,end] = range(node);
  const old = h.source.slice(start,end);
  return {start,end,replacement:literal(value) + (old.endsWith("\n") ? newline(old) : "")};
}
function insertKey(h: Header, path: SchemaPath, value: unknown): Edit {
  const parentPath = path.slice(0,-1);
  const parent = parentPath.length ? h.doc.getIn(parentPath,true) : h.doc.contents;
  const key = path.at(-1);
  if (!isMap(parent) || typeof key !== "string") return fail();
  const [start] = range(parent);
  const pair = parent.items[0];
  const entry = key + ": " + literal(value);
  if (parent.flow) {
    const at = pair ? range(pair.key)[0] : start + 1;
    return {start:at,end:at,replacement:entry + (pair ? ", " : "")};
  }
  if (!pair) return fail();
  const at = range(pair.key)[0];
  const indent = at - (h.source.lastIndexOf("\n",at-1)+1);
  return {start:at,end:at,replacement:entry + newline(h.source) + " ".repeat(indent)};
}
function omitKey(h: Header, path: SchemaPath): Edit {
  const parent = h.doc.getIn(path.slice(0,-1),true);
  if (!isMap(parent)) return fail();
  const i = parent.items.findIndex(p => isScalar(p.key) && p.key.value === path.at(-1));
  const pair = parent.items[i];
  if (!pair) return fail();
  let start = range(pair.key)[0], end = range(pair.value)[1];
  let replacement = h.source.slice(start,end).endsWith("\n") ? newline(h.source) : "";
  if (parent.flow) {
    const next = parent.items[i+1], prev = parent.items[i-1];
    if (next) end = range(next.key)[0];
    else if (prev) start = range(prev.value)[1];
    replacement = "";
  }
  // The removed value is optional, but comments between its key and value or
  // neighbouring flow entries still belong to the document.
  if (containsComment(h,start,end)) return fail();
  return {start,end,replacement};
}

/**
 * Add/remove a section without rewriting other sections, legacy aliases, or
 * unrelated YAML. A blank ID is an interim draft value; Save validates it.
 */
export function editSchemaSections(text: string, action: "add" | "remove", index?: number): string {
  return editSchemaSequence(text, ["sections"], { id: "" }, action, index);
}

/** A new exemption is intentionally incomplete until the owner supplies terms. */
export function editSchemaExemptions(text: string, action: "add" | "remove", index?: number): string {
  const h = header(text);
  if (!h || !record(h.root.language) || !record(h.root.language.by_medium)) return fail();
  const medium = Object.keys(h.root.language.by_medium)[0];
  const policy = medium && h.root.language.by_medium[medium];
  if (!medium || !record(policy) || typeof policy.normalize_to !== "string") return fail();
  return editSchemaSequence(text, ["language", "exempt_terms"], { for_medium: medium, language: policy.normalize_to, terms: [] }, action, index);
}

function editSchemaSequence(text: string, path: SchemaPath, entry: RecordValue, action: "add" | "remove", index?: number): string {
  const h = header(text);
  if (!h) {
    if (action !== "add" || !samePath(path, ["sections"])) return fail();
    const nl = newline(text);
    return "---" + nl + "sections: " + literal([entry]) + nl + "---" + nl + text;
  }
  fieldsFor(h);
  const node = h.doc.getIn(path, true);
  const existing = path.reduce<unknown>((value, key) => record(value) ? value[String(key)] : Array.isArray(value) && typeof key === "number" ? value[key] : undefined, h.root) ?? [];
  if (!Array.isArray(existing)) return fail();
  const desired = [...existing];
  if (action === "add") desired.push(entry);
  else {
    if (index === undefined || !Number.isInteger(index) || index < 0 || index >= existing.length) return fail();
    desired.splice(index, 1);
  }
  let edit: Edit;
  if (node === undefined) {
    edit = insertKey(h, path, desired);
  } else if (!isSeq(node)) {
    edit = replaceNode(h, node, desired);
  } else if (node.flow) {
    const [start, end] = range(node);
    if (action === "add") {
      const last = node.items.at(-1);
      const at = last ? range(last)[1] : start + 1;
      edit = { start: at, end: at, replacement: (last ? ", " : "") + literal(entry) };
    } else if (node.items.length === 1) {
      edit = { start, end, replacement: "[]" };
    } else {
      const i = index!;
      const item = node.items[i];
      const next = node.items[i + 1], prev = node.items[i - 1];
      edit = next
        ? { start: range(item)[0], end: range(next)[0], replacement: "" }
        : { start: range(prev)[1], end: range(item)[1], replacement: "" };
    }
    if (containsComment(h, edit.start, edit.end)) return fail();
  } else {
    // A block-sequence indicator marks the start of the whole entry, including
    // entries whose mapping starts on the next line after a bare dash.
    const token = node.srcToken;
    if (token?.type !== "block-seq") return fail();
    const itemStart = (i: number) => {
      const indicator = token.items[i]?.start.find(t => t.type === "seq-item-ind");
      if (!indicator) return fail();
      return h.source.lastIndexOf("\n", indicator.offset - 1) + 1;
    };
    const itemEnd = (i: number) => {
      const end = range(node.items[i])[1];
      if (h.source[end - 1] === "\n") return end;
      const nl = h.source.indexOf("\n", end);
      return nl < 0 ? h.source.length : nl + 1;
    };
    const first = itemStart(0);
    const indent = " ".repeat(range(node)[0] - first);
    if (action === "add") {
      // Keep an existing section's indented trailing comments with that
      // section. Stop before root-level comments or the next YAML field.
      let at = itemEnd(node.items.length - 1);
      let cursor = at;
      while (cursor < h.source.length) {
        const next = h.source.indexOf("\n", cursor);
        const end = next < 0 ? h.source.length : next + 1;
        const line = h.source.slice(cursor, end);
        if (!line.trim()) { cursor = end; continue; }
        const comment = /^( +)#/.exec(line);
        if (!comment || comment[1]!.length <= indent.length) break;
        at = end;
        cursor = end;
      }
      const before = h.source[at - 1] === "\n" ? "" : newline(h.source);
      const after = at < h.source.length ? newline(h.source) : "";
      edit = { start: at, end: at, replacement: before + indent + "- " + literal(entry) + after };
    } else {
      let start = itemStart(index!);
      const end = itemEnd(index!);
      const replacement = node.items.length === 1
        // An indentless block list is legal under a map key, but a flow
        // value must be indented when placed on the following line.
        ? (indent || "  ") + "[]" + (h.source[end - 1] === "\n" ? newline(h.source) : "")
        : "";
      if (node.items.length > 1 && end === h.source.length && h.source[end - 1] !== "\n") {
        start -= h.source[start - 2] === "\r" ? 2 : 1;
      }
      edit = { start, end, replacement };
    }
  }
  const source = splice(h.source, edit);
  const expected = h.doc.clone();
  expected.setIn(path, desired);
  const actual = parseDocument(source, { prettyErrors: false });
  if (actual.errors.length || actual.warnings.length || !equal(actual.toJS(), expected.toJS())) return fail();
  return text.slice(0, h.offset) + source + text.slice(h.offset + h.source.length);
}

export function editSchemaField(text: string, path: SchemaPath, value: SchemaField["value"]): string {
  const h = header(text);
  if (!h) return fail();
  const field = fieldsFor(h).find(f => samePath(f.path,path));
  if (!field) return fail();
  if (equal(value,field.value)) return text;
  const node = h.doc.getIn(path,true);
  let next: unknown = value;
  if (field.kind === "length") {
    if (!record(value) || !["omitted","none","per_scheme","max_words"].includes(String(value.mode)) ||
        typeof value.maxWords !== "number" || !Number.isFinite(value.maxWords)) return fail();
    next = value.mode === "max_words" ? {max_words:value.maxWords} : value.mode === "omitted" ? undefined : value.mode;
  } else if (field.kind === "list") {
    if (!strings(value)) return fail();
    if (path.at(-1) === "heading_pattern" && isScalar(node) && typeof node.value === "string" && value.length === 1) next = value[0];
  } else if (field.kind === "number") {
    if (typeof value !== "number" || !Number.isFinite(value)) return fail();
  } else if (typeof value !== "string") return fail();
  if (field.kind === "choice" && !field.options?.includes(value as string)) return fail();
  const oldValue = h.doc.getIn(path);
  if (next === undefined && node === undefined) return text;
  if (!isNode(oldValue) && equal(oldValue,next)) return text;
  let edits: Edit[];
  if (next === undefined) edits = [omitKey(h,path)];
  else if (node === undefined) edits = [insertKey(h,path,next)];
  else if (isSeq(node) && strings(next) && node.items.length === next.length) {
    edits = node.items.flatMap((item,i) => isScalar(item) && item.value === next[i] ? [] : [replaceNode(h,item,next[i])]);
  } else if (isMap(node) && record(next) && "max_words" in next) {
    edits = [replaceNode(h,node.get("max_words",true),next.max_words)];
  } else edits = [replaceNode(h,node,next)];
  let source = h.source;
  for (const edit of edits.sort((a,b) => b.start-a.start)) {
    if (containsComment(h,edit.start,edit.end)) return fail();
    source = splice(source,edit);
  }
  // A range edit is accepted only if reparsing yields exactly the intended
  // value change. This also catches unusual indentation, delimiters and flow
  // syntax without ever letting an accidental semantic change reach save.
  const expected = h.doc.clone();
  if (next === undefined) expected.deleteIn(path);
  else expected.setIn(path,next);
  const actual = parseDocument(source,{prettyErrors:false});
  if (actual.errors.length || actual.warnings.length || !equal(actual.toJS(),expected.toJS())) return fail();
  return text.slice(0,h.offset) + source + text.slice(h.offset+h.source.length);
}

export function editSchemaBody(text: string, body: string): string {
  const h = header(text);
  if (!h) return body;
  fieldsFor(h);
  const prefix = text.slice(0,h.bodyStart);
  return prefix + (body && !prefix.endsWith("\n") ? newline(prefix) : "") + body;
}
