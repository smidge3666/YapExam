import { describe, expect, it } from "vitest";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { loadSchema, parseSchemaText } from "./analysis/schema-parser.js";
import { trackTempDir } from "./test-support/temp-dirs.js";
import { inspectSchemaDraft, editSchemaField, editSchemaBody, editSchemaSections, editSchemaExemptions } from "../renderer/ui/schema-draft.js";
import { appPaths } from "./paths.js";
import { readSchema, writeSchema } from "./schema-service.js";

/**
 * The bundled schema files are user-editable documentation, so the parts a
 * human reads are as much a contract as the frontmatter: this suite holds the
 * shipped files to it.
 */

const BUNDLED = join(process.cwd(), "resources", "schemas");

async function bundled(): Promise<readonly { id: string; text: string }[]> {
  const entries = await readdir(BUNDLED, { withFileTypes: true });
  const files: { id: string; text: string }[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    files.push({ id: entry.name.replace(/\.md$/, ""), text: await readFile(join(BUNDLED, entry.name), "utf8") });
  }
  return files;
}

describe("bundled schema files", () => {
  it("ships at least the SPM science, Sejarah and generic schemas", async () => {
    const ids = (await bundled()).map((file) => file.id).sort();
    expect(ids).toEqual(expect.arrayContaining(["a-level-science", "generic-keyword", "spm-science", "spm-sejarah", "stpm-science"]));
  });

  it.each(["spm-science", "spm-sejarah", "a-level-science", "stpm-science", "generic-keyword"])(
    "%s is human-readable: no empty file, an English body, and prose under the frontmatter",
    async (id) => {
      const file = (await bundled()).find((entry) => entry.id === id)!;
      expect(file.text.trim().length).toBeGreaterThan(400);
      // A heading a reader can scan, then real prose.
      expect(file.text).toMatch(/\n# /);
      expect(file.text).toMatch(/\n\n[A-Z][a-z]/);
      // English documentation, not the old YAML-flavoured notes.
      expect(file.text).not.toMatch(/Prose body|Phase 3 reads only|reserved for quoting/);
    },
  );

  it.each(["spm-science", "spm-sejarah", "a-level-science", "stpm-science", "generic-keyword"])(
    "%s still parses, and its frontmatter id matches the file name",
    async (id) => {
      const file = (await bundled()).find((entry) => entry.id === id)!;
      const parsed = parseSchemaText(file.text, id, "bundled");
      expect(parsed.schemaId).toBe(id);
      expect(parsed.displayName).not.toBe(id);
      expect(parsed.language).toMatchObject({mixedAbove:0.05,wrongAtOrAbove:0.8,minTaggedFraction:0.8});
      expect(parsed.language?.byMedium.get("DLP")?.allowed).toEqual(id==="a-level-science"?["en"]:["en","ms"]);
      for (const section of parsed.sections) expect(section.lengthLimit).toBe(section.id==="A"?"per_scheme":"none");
      expect(parsed.body.length).toBeGreaterThan(200);
    },
  );

  it("declares the section headings the papers print", async () => {
    const files = await bundled();
    const sections = (id: string) =>
      parseSchemaText(files.find((file) => file.id === id)!.text, id, "bundled").sections.map((section) => section.id);

    expect(sections("spm-science")).toEqual(["A", "B", "C"]);
    // Sejarah Paper 2 prints A and B only (decisions §13).
    expect(sections("spm-sejarah")).toEqual(["A", "B"]);
    // The generic schema deliberately declares no headings.
    expect(sections("generic-keyword")).toEqual([]);
  });

  it("activates only the frontmatter fields the parser reads", async () => {
    for (const file of await bundled()) {
      const header = /^---\r?\n([\s\S]*?)\r?\n---/.exec(file.text)?.[1] ?? "";
      const keys = [...header.matchAll(/^([a-z_]+):/gm)].map((match) => match[1]);
      // Live top-level keys must be one of the three the parser understands. A
      // stray key would be silently ignored and mislead a human editor.
      for (const key of keys) expect(["schema_id", "display_name", "sections", "language", "matching_policy", "diagram_policy"]).toContain(key);
    }
  });

  it("activates matching and diagram policies while classifier-only keys stay parked", async () => {
    for (const file of await bundled()) {
      const parsed = parseSchemaText(file.text, file.id, "bundled");
      expect(parsed.grading).toEqual({ boldUnderline: "required_near_exact", synonyms: "no_mark",
        alternatives: "as_listed_in_scheme", alternativeSeparators: ["or", "atau"], diagram: "attach_before_call" });
      expect(file.text).toMatch(/^# judge:/m);
      expect(file.text).not.toMatch(/^judge:/m);
    }
  });

  it("names no checker role anywhere, in the frontmatter or the prose", async () => {
    // The dual-model cross-checking architecture was removed at v4.18 (owner
    // decision §32). No parked key has a second reader, so no shipped schema may
    // describe one: a rule with two readers is a rule that can be read two ways.
    // `grader` is legitimate — `diagram_policy.placeholder_behaviour` is
    // `grader_requests_image` — so this pins the *role*, not the word.
    for (const file of await bundled()) {
      expect(file.text).not.toMatch(/checker/i);
      expect(file.text).not.toMatch(/grader\s+and\s+(role|roles)/i);
    }
  });

  it("round-trips through a user copy unchanged", async () => {
    // What the editor does: read the bundled text, save it as a user copy.
    const dir = await trackTempDir("spm-bundled-");
    await mkdir(join(dir, "schemas"), { recursive: true });
    const file = (await bundled()).find((entry) => entry.id === "spm-science")!;
    await writeFile(join(dir, "schemas", "spm-science.md"), file.text);
    const copy = await readFile(join(dir, "schemas", "spm-science.md"), "utf8");
    expect(copy).toBe(file.text);
    expect(parseSchemaText(copy, "spm-science", "user").source).toBe("user");
  });
});

describe("source-preserving schema drafts", () => {
  it("exposes every shipped schema and leaves an unchanged field byte-identical", async () => {
    for (const file of await bundled()) {
      const draft = inspectSchemaDraft(file.text);
      expect(draft.mode, file.id).toBe("structured");
      expect(draft.body).toBe(parseSchemaText(file.text,file.id,"bundled").body);
      expect(draft.fields.map(f => f.label)).toEqual(expect.arrayContaining([
        "display_name", "allowed", "normalize_to", "mixed_above", "wrong_at_or_above",
        "min_tagged_fraction", "bold_underline", "alternative_separators",
      ]));
      for (const field of draft.fields) expect(editSchemaField(file.text,field.path,field.value)).toBe(file.text);
      expect(editSchemaBody(file.text,draft.body)).toBe(file.text);
      const changed = editSchemaField(file.text,["matching_policy","bold_underline"],"required_exact");
      expect(changed).toBe(file.text.replace("bold_underline: required_near_exact",'bold_underline: "required_exact"'));
      const body = draft.body + "\n## Underlining\n\n- Keep key terms exact.\n";
      const combined = editSchemaBody(changed,body);
      const parsed = parseSchemaText(combined,file.id,"user");
      expect(parsed.schemaId).toBe(file.id);
      expect(parsed.grading?.boldUnderline).toBe("required_exact");
      expect(parsed.body).toBe(body);
      expect(inspectSchemaDraft(combined).mode).toBe("structured");
    }
  });

  it("edits only the changed token in a flow list and keeps all other bytes", async () => {
    const file = (await bundled()).find(f => f.id === "spm-science")!;
    const changed = editSchemaField(file.text,["sections",0,"heading_pattern"],["Bahagian A","Section I"]);
    expect(changed).toBe(file.text.replace('"Section A"','"Section I"'));
    expect(parseSchemaText(changed,file.id,"user").sections[0]?.headingPatterns).toEqual(["Bahagian A","Section I"]);
    const more = editSchemaField(changed,["language","by_medium","DLP","allowed"],["en","ms","zh"]);
    expect(parseSchemaText(more,file.id,"user").language?.byMedium.get("DLP")?.allowed).toEqual(["en","ms","zh"]);
    const term = editSchemaField(more,["language","exempt_terms",0,"terms"],["mitochondria","cell wall"]);
    expect(parseSchemaText(term,file.id,"user").language?.exemptions[0]?.phrases).toEqual([["mitochondria"],["cell","wall"]]);
  });

  it("adds and removes exempt-term groups without changing existing policies or body", async () => {
    for (const file of (await bundled()).filter(file => ["spm-science", "spm-sejarah"].includes(file.id))) {
      const original = parseSchemaText(file.text, file.id, "bundled");
      const count = original.language!.exemptions.length;
      const added = editSchemaExemptions(file.text, "add");
      expect(inspectSchemaDraft(added).mode).toBe("structured");
      const filled = editSchemaField(added, ["language", "exempt_terms", count, "terms"], ["new example term"]);
      const changed = parseSchemaText(filled, file.id, "user");
      expect(changed.language!.exemptions.slice(0, count)).toEqual(original.language!.exemptions);
      expect(changed.language!.exemptions[count]?.phrases).toEqual([["new", "example", "term"]]);
      expect(changed.body).toBe(original.body);
      const removed = parseSchemaText(editSchemaExemptions(filled, "remove", count), file.id, "user");
      expect(removed.language).toEqual(original.language);
      expect(removed.sections).toEqual(original.sections);
    }
  });

  it("changes length modes, including omitted, in block and flow sections", () => {
    for (const section of ["  - id: A\n    heading_pattern: A\n    # untouched\n    length_limit: none # retain this\n", "  - {id: A, heading_pattern: A, length_limit: none}\n"]) {
      const text = "---\r\nschema_id: custom\r\nsections:\r\n" + section.replaceAll("\n","\r\n") + "---\r\n\r\n# Body\r\n";
      const path = ["sections",0,"length_limit"];
      const changed = editSchemaField(text,path,{mode:"max_words",maxWords:43});
      expect(parseSchemaText(changed,"custom","user").sections[0]?.lengthLimit).toEqual({maxWords:43});
      expect(changed).toContain("\r\n\r\n# Body\r\n");
      const omitted = editSchemaField(changed,path,{mode:"omitted",maxWords:43});
      expect(omitted).not.toContain("length_limit:");
      if (text.includes("# untouched")) {
        expect(omitted).toContain("# untouched");
        expect(omitted).toContain("# retain this");
      }
      const restored = editSchemaField(omitted,path,{mode:"per_scheme",maxWords:43});
      expect(parseSchemaText(restored,"custom","user").sections[0]?.lengthLimit).toBe("per_scheme");
      expect(inspectSchemaDraft(restored).mode).toBe("structured");
      expect(editSchemaField(restored,["display_name"],"Custom # title")).toContain('display_name: "Custom # title"');
    }
  });

  it("adds and removes sections in a new, sectionless, or prose-only draft", () => {
    for (const text of [
      "---\nschema_id: custom\nsections: []\n---\n# Body\n",
      "---\nschema_id: custom\n---\n# Body\n",
      "---\nschema_id: custom\nsections: null\n---\n# Body\n",
      "# Body\n",
    ]) {
      const added = editSchemaSections(text, "add");
      expect(inspectSchemaDraft(added).mode).toBe("structured");
      expect(inspectSchemaDraft(added).fields.some(f => f.label === "heading_pattern")).toBe(false);
      const named = editSchemaField(added, ["sections",0,"id"], "Part I");
      const bounded = editSchemaField(named, ["sections",0,"length_limit"], {mode:"max_words",maxWords:50});
      const parsed = parseSchemaText(bounded, "custom", "user");
      expect(parsed.sections[0]).toMatchObject({id:"Part I", headingPatterns:["Part I"], lengthLimit:{maxWords:50}});
      expect(parsed.body).toBe("# Body\n");
      const empty = editSchemaSections(bounded, "remove", 0);
      expect(parseSchemaText(empty, "custom", "user").sections).toEqual([]);
      expect(inspectSchemaDraft(empty).mode).toBe("structured");
      expect(inspectSchemaDraft(empty).body).toBe("# Body\n");
    }
  });

  it("preserves existing section aliases and unrelated source when changing section structure", async () => {
    for (const file of await bundled()) {
      const original = parseSchemaText(file.text, file.id, "bundled");
      const added = editSchemaSections(file.text, "add");
      const named = editSchemaField(added, ["sections",original.sections.length,"id"], "Part I");
      expect(parseSchemaText(named,file.id,"user").sections.slice(0,-1)).toEqual(original.sections);
      expect(editSchemaSections(named,"remove",original.sections.length)).toBe(file.text);
      let cleared = file.text;
      for (let i = original.sections.length - 1; i >= 0; i--) cleared = editSchemaSections(cleared,"remove",i);
      const after = parseSchemaText(cleared,file.id,"user");
      expect(after.sections).toEqual([]);
      expect(after.body).toBe(original.body);
      expect(after.language).toEqual(original.language);
      expect(after.grading).toEqual(original.grading);
    }
    const flow = "---\r\nschema_id: custom # keep\r\nsections: [{id: A, heading_pattern: [A, Alias]}, {id: B, length_limit: none}]\r\n---\r\nBody";
    const added = editSchemaSections(flow,"add");
    const removed = editSchemaSections(added,"remove",1);
    expect(removed).toContain("heading_pattern: [A, Alias]");
    expect(removed).toContain("schema_id: custom # keep");
    expect(editSchemaSections(added,"remove",2)).toBe(flow);
    const indentless = "---\nsections:\n- id: A\n---\nBody";
    expect(parseSchemaText(editSchemaSections(indentless,"remove",0),"custom","user").sections).toEqual([]);
    const commented = "---\nsections:\n  - id: A\n    # original section\n# root\n---\nBody";
    const withSection = editSchemaSections(commented,"add");
    expect(withSection.indexOf("# original section")).toBeLessThan(withSection.indexOf('- {"id":""}'));
    expect(editSchemaSections(withSection,"remove",1)).toBe(commented);
  });

  it("leaves invalid semantic interim values visible for main-side validation", async () => {
    const file = (await bundled()).find(f => f.id === "spm-science")!;
    const changed = editSchemaField(file.text,["language","by_medium","DLP","allowed"],[]);
    expect(inspectSchemaDraft(changed).mode).toBe("structured");
    expect(() => parseSchemaText(changed,file.id,"user")).toThrow();
    const fixed = editSchemaField(changed,["language","by_medium","DLP","allowed"],["en"]);
    expect(parseSchemaText(fixed,file.id,"user").language?.byMedium.get("DLP")?.allowed).toEqual(["en"]);
  });

  it("persists a real draft through the existing save service without changing the bundled original", async () => {
    const file = (await bundled()).find(f => f.id === "spm-science")!;
    const root = await trackTempDir("spm-draft-save-");
    const resources = join(root,"resources"), paths = appPaths(join(root,"user-data"));
    const original = join(resources,"schemas",file.id + ".md");
    await mkdir(join(resources,"schemas"),{recursive:true});
    await writeFile(original,file.text);
    const read = await readSchema(paths,resources,file.id);
    const body = inspectSchemaDraft(read).body + "\nA newly added marking instruction.\n";
    const changed = editSchemaBody(editSchemaField(read,["matching_policy","bold_underline"],"required_exact"),body);
    const saved = await writeSchema(paths,resources,file.id,changed);
    expect(saved).toMatchObject({id:file.id,source:"user"});
    expect(await readFile(original,"utf8")).toBe(file.text);
    expect(await readSchema(paths,resources,file.id)).toBe(changed);
    expect(await loadSchema(paths,resources,file.id)).toMatchObject({
      schemaId:file.id, source:"user",body,grading:{boldUnderline:"required_exact"},
    });
    const invalid = editSchemaField(changed,["language","by_medium","DLP","allowed"],[]);
    await expect(writeSchema(paths,resources,file.id,invalid)).rejects.toMatchObject({code:"E_INVALID"});
    expect(await readSchema(paths,resources,file.id)).toBe(changed);
  });

  it("handles block lists, quoted hash characters and an EOF closing delimiter", () => {
    const text = "---\nsections:\n  - id: A\n    heading_pattern:\n      - 'A # 1'\n      - B\n---";
    const body = editSchemaBody(text,"# New body");
    expect(body).toBe(text+"\n# New body");
    const next = editSchemaField(body,["sections",0,"heading_pattern"],["A # 1","B","C"]);
    expect(inspectSchemaDraft(next).mode).toBe("structured");
    expect(parseSchemaText(next,"custom","user").sections[0]?.headingPatterns).toEqual(["A # 1","B","C"]);
    expect(parseSchemaText(next,"custom","user").body).toBe("# New body");
  });

  it("falls back losslessly for ambiguous or unsafe headers and allows prose-only drafts", () => {
    for (const text of [
      "---\nsections: [\n---\n# Body",
      "---\ndisplay_name: &name Sample\n---\n# Body",
      "---\ndisplay_name: |\n  Multiline\n  name\n---\n# Body",
      "---\nsections:\n  - id: A\n    heading_pattern:\n      - First # comment\n      - Second\n---\n# Body",
      "---\nsections:\n  - id: A\n    heading_pattern: [First, Second # comment\n      ]\n---\n# Body",
      "---\nsections: []",
    ]) {
      expect(inspectSchemaDraft(text)).toEqual({mode:"raw",body:text,fields:[]});
      expect(() => editSchemaField(text,["display_name"],"New")).toThrow();
      expect(() => editSchemaBody(text,"# Replacement")).toThrow();
    }
    expect(inspectSchemaDraft("# Prose only")).toEqual({mode:"structured",body:"# Prose only",fields:[]});
    expect(editSchemaBody("# Prose only","# Changed")).toBe("# Changed");
  });
});
