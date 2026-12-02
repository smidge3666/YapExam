import { describe, expect, it } from "vitest";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseSchemaText } from "./analysis/schema-parser.js";
import { trackTempDir } from "./test-support/temp-dirs.js";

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
      for (const key of keys) expect(["schema_id", "display_name", "sections", "language"]).toContain(key);
    }
  });

  it("parks the grading rules as comments so they are authored, not active", async () => {
    // Every bundled schema carries the whole policy vocabulary, parked. One
    // shape everywhere means a reader learns the format once; `sections: []`
    // legitimately has no per-section keys.
    const always = [ "matching_policy:", "diagram_policy:", "judge:"];
    const perSection = ["matching:"];
    for (const file of await bundled()) {
      const header = /^---\r?\n([\s\S]*?)\r?\n---/.exec(file.text)?.[1] ?? "";
      const hasSections = !/^sections:\s*\[\]\s*$/m.test(header);
      for (const key of hasSections ? [...always, ...perSection] : always) {
        // Regex-escaped so `: ` and dots in the key cannot be read as syntax.
        // Present, but only ever behind a '#' — the rule is written down where
        // it belongs without claiming any code applies it.
        expect(header).toContain(`# ${key}`);
        expect(header).not.toMatch(new RegExp(`^${key}`, "m"));
      }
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
