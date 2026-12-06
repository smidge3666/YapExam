import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appPaths } from "../paths.js";
import {
  headingMatches,
  loadSchema,
  normaliseHeadingPatterns,
  parseSchemaText,
  resolveSectionTag,
  SchemaParseError,
  UNSPECIFIED_SECTION,
} from "./schema-parser.js";
import { trackTempDir } from "../test-support/temp-dirs.js";

async function tmpRoot(): Promise<string> {
  return trackTempDir("spm-schema-");
}

describe("headingMatches — line-wise bilingual matching (decisions §2)", () => {
  it("matches a two-line bilingual heading against a one-line pattern", () => {
    expect(headingMatches("Bahagian A\nSection A", ["Bahagian A"])).toBe(true);
  });

  it("matches the second line too — any line may match", () => {
    expect(headingMatches("Bahagian A\nSection A", ["Section A"])).toBe(true);
  });

  it("matches a one-line heading with a pattern list", () => {
    expect(headingMatches("Bahagian A", ["Bahagian A", "Section A"])).toBe(true);
  });

  it("does not match a non-matching line", () => {
    expect(headingMatches("Bahagian B\nSection B", ["Bahagian A"])).toBe(false);
  });

  it("is case-insensitive", () => {
    expect(headingMatches("BAHAGIAN A", ["bahagian a"])).toBe(true);
  });

  it("tolerates extra and odd whitespace on both sides", () => {
    expect(headingMatches("  Bahagian    A  ", ["Bahagian A"])).toBe(true);
    expect(headingMatches("Bahagian A", ["  bahagian    a  "])).toBe(true);
  });

  it("normalises CRLF line endings", () => {
    expect(headingMatches("Bahagian A\r\nSection A", ["Section A"])).toBe(true);
  });

  it("never matches when the pattern list is empty", () => {
    expect(headingMatches("Bahagian A", [])).toBe(false);
  });
});

describe("normaliseHeadingPatterns — string or list, backward compatible", () => {
  it("wraps a string", () => {
    expect(normaliseHeadingPatterns("Bahagian A", "t")).toEqual(["Bahagian A"]);
  });

  it("passes a list through", () => {
    expect(normaliseHeadingPatterns(["A", "B"], "t")).toEqual(["A", "B"]);
  });

  it("treats null/undefined as no patterns", () => {
    expect(normaliseHeadingPatterns(null, "t")).toEqual([]);
    expect(normaliseHeadingPatterns(undefined, "t")).toEqual([]);
  });

  it("rejects a non-string list member instead of coercing", () => {
    expect(() => normaliseHeadingPatterns(["A", 3], "t")).toThrow(SchemaParseError);
  });

  it("rejects a number", () => {
    expect(() => normaliseHeadingPatterns(7, "t")).toThrow(SchemaParseError);
  });
});

describe("parseSchemaText", () => {
  it("parses the science A/B/C shape", () => {
    const parsed = parseSchemaText(
      `---\nschema_id: spm-science\ndisplay_name: "SPM Science"\nsections:\n  - id: A\n    heading_pattern: "Bahagian A"\n  - id: B\n    heading_pattern: "Bahagian B"\n  - id: C\n    heading_pattern: "Bahagian C"\n---\nbody here\n`,
      "spm-science",
      "bundled",
    );
    expect(parsed.sections.map((s) => s.id)).toEqual(["A", "B", "C"]);
    expect(parsed.displayName).toBe("SPM Science");
    expect(parsed.body.trim()).toBe("body here");
  });

  it("parses a Sejarah A/B-only shape (no C at all)", () => {
    const parsed = parseSchemaText(
      `---\nschema_id: spm-sejarah\nsections:\n  - id: A\n    heading_pattern: ["Bahagian A", "Section A"]\n  - id: B\n    heading_pattern: ["Bahagian B", "Section B"]\n---\n`,
      "spm-sejarah",
      "bundled",
    );
    expect(parsed.sections.map((s) => s.id)).toEqual(["A", "B"]);
    // A BAHAGIAN C heading finds no pattern in this schema.
    expect(resolveSectionTag("BAHAGIAN C", parsed.sections)).toBe(UNSPECIFIED_SECTION);
  });

  it("parses a made-up non-SPM Part I / Part II schema with distinct mappings", () => {
    const parsed = parseSchemaText(
      `---\nschema_id: custom-parts\ndisplay_name: "Parts"\nsections:\n  - id: "1"\n    heading_pattern: "Part I"\n  - id: "2"\n    heading_pattern: "Part II"\n---\n`,
      "custom-parts",
      "user",
    );
    expect(parsed.sections.map((s) => s.id)).toEqual(["1", "2"]);
    expect(resolveSectionTag("Part I", parsed.sections)).toBe("1");
    expect(resolveSectionTag("Part II", parsed.sections)).toBe("2");
    // Prove the mapping is distinct, not both falling through to one default.
    expect(resolveSectionTag("Part I", parsed.sections)).not.toBe(
      resolveSectionTag("Part II", parsed.sections),
    );
    expect(resolveSectionTag("Part III", parsed.sections)).toBe(UNSPECIFIED_SECTION);
  });

  it("treats a prose-only schema (no frontmatter) as legal with no sections", () => {
    const parsed = parseSchemaText("just prose, no frontmatter", "prose", "user");
    expect(parsed.sections).toEqual([]);
    expect(parsed.body).toBe("just prose, no frontmatter");
  });

  it("uses an ID as the full printed heading only when the explicit legacy pattern is absent", () => {
    const parsed = parseSchemaText(
      '---\nsections:\n  - id: Part I\n    length_limit: {max_words: 15}\n  - id: legacy\n    heading_pattern: [Bahagian B, Section B]\n  - id: disabled\n    heading_pattern: []\n  - id: null-pattern\n    heading_pattern: null\n---\n',
      "custom", "user",
    );
    expect(parsed.sections[0]?.headingPatterns).toEqual(["Part I"]);
    expect(parsed.sections[0]?.lengthLimit).toEqual({ maxWords: 15 });
    expect(resolveSectionTag("PART   I\nOther language", parsed.sections)).toBe("Part I");
    expect(resolveSectionTag("Part II", parsed.sections)).toBe(UNSPECIFIED_SECTION);
    expect(resolveSectionTag("Section B", parsed.sections)).toBe("legacy");
    for (const heading of ["legacy", "disabled", "null-pattern"]) {
      expect(resolveSectionTag(heading, parsed.sections)).toBe(UNSPECIFIED_SECTION);
    }
    expect(parseSchemaText("---\nsections: []\n---\n", "empty", "user").sections).toEqual([]);
  });

  it("throws SchemaParseError on invalid YAML", () => {
    expect(() =>
      parseSchemaText("---\nsections: [unclosed\n---\n", "bad", "bundled"),
    ).toThrow(SchemaParseError);
  });

  it("throws when sections is not a list", () => {
    expect(() => parseSchemaText("---\nsections: nope\n---\n", "bad", "bundled")).toThrow(
      /must be a list/,
    );
  });

  it("throws when a section has no id", () => {
    expect(() =>
      parseSchemaText("---\nsections:\n  - heading_pattern: A\n---\n", "bad", "bundled"),
    ).toThrow(/id must be a non-empty string/);
  });

  it("falls back to the file stem when display_name is absent", () => {
    const parsed = parseSchemaText("---\nschema_id: x\n---\n", "stem-name", "bundled");
    expect(parsed.displayName).toBe("stem-name");
  });
});

describe("resolveSectionTag — no heading is 'unspecified', never a guess", () => {
  const sections = parseSchemaText(
    `---\nsections:\n  - id: A\n    heading_pattern: ["Bahagian A", "Section A"]\n  - id: B\n    heading_pattern: "Bahagian B"\n---\n`,
    "t",
    "bundled",
  ).sections;

  it("returns unspecified for a null heading", () => {
    expect(resolveSectionTag(null, sections)).toBe(UNSPECIFIED_SECTION);
  });

  it("returns unspecified for an unmatched heading", () => {
    expect(resolveSectionTag("BAHAGIAN Z", sections)).toBe(UNSPECIFIED_SECTION);
  });

  it("does not default to the first section", () => {
    expect(resolveSectionTag("random heading", sections)).not.toBe("A");
  });

  it("resolves a bilingual heading to its section id", () => {
    expect(resolveSectionTag("Bahagian B\nSection B", sections)).toBe("B");
  });
});

describe("loadSchema — user copy shadows the bundled file", () => {
  it("prefers the user copy and marks the source", async () => {
    const root = await tmpRoot();
    const paths = appPaths(join(root, "userData"));
    const resources = join(root, "resources");
    await mkdir(paths.userSchemasDir, { recursive: true });
    await mkdir(join(resources, "schemas"), { recursive: true });

    await writeFile(
      join(resources, "schemas", "dup.md"),
      '---\nschema_id: dup\ndisplay_name: "Bundled"\n---\n',
      "utf8",
    );
    await writeFile(
      join(paths.userSchemasDir, "dup.md"),
      '---\nschema_id: dup\ndisplay_name: "User"\n---\n',
      "utf8",
    );

    const loaded = await loadSchema(paths, resources, "dup");
    expect(loaded.displayName).toBe("User");
    expect(loaded.source).toBe("user");
  });

  it("falls back to the bundled copy when no user copy exists", async () => {
    const root = await tmpRoot();
    const paths = appPaths(join(root, "userData"));
    const resources = join(root, "resources");
    await mkdir(join(resources, "schemas"), { recursive: true });
    await writeFile(
      join(resources, "schemas", "only-bundled.md"),
      '---\nschema_id: only-bundled\ndisplay_name: "Bundled"\n---\n',
      "utf8",
    );

    const loaded = await loadSchema(paths, resources, "only-bundled");
    expect(loaded.source).toBe("bundled");
  });

  it("a broken user copy is an error, not a silent fallback to bundled", async () => {
    const root = await tmpRoot();
    const paths = appPaths(join(root, "userData"));
    const resources = join(root, "resources");
    await mkdir(paths.userSchemasDir, { recursive: true });
    await mkdir(join(resources, "schemas"), { recursive: true });
    await writeFile(
      join(resources, "schemas", "broken.md"),
      '---\nschema_id: broken\nsections: [{id: A}]\n---\n',
      "utf8",
    );
    await writeFile(join(paths.userSchemasDir, "broken.md"), "---\nsections: [oops\n---\n", "utf8");

    await expect(loadSchema(paths, resources, "broken")).rejects.toThrow(SchemaParseError);
  });

  it("throws for a schema that does not exist in either place", async () => {
    const root = await tmpRoot();
    const paths = appPaths(join(root, "userData"));
    await expect(loadSchema(paths, join(root, "resources"), "missing")).rejects.toThrow(
      /schema not found/,
    );
  });
});

describe("the shipped SPM schemas parse (no hardcoded names in code)", () => {
  it("spm-science declares A/B/C from the real paper", async () => {
    const paths = appPaths(join(await tmpRoot(), "ud"));
    const loaded = await loadSchema(paths, join(process.cwd(), "resources"), "spm-science");
    expect(loaded.sections.map((s) => s.id)).toEqual(["A", "B", "C"]);
    expect(resolveSectionTag("BAHAGIAN A", loaded.sections)).toBe("A");
  });

  it("spm-sejarah declares A/B only", async () => {
    const paths = appPaths(join(await tmpRoot(), "ud"));
    const loaded = await loadSchema(paths, join(process.cwd(), "resources"), "spm-sejarah");
    expect(loaded.sections.map((s) => s.id)).toEqual(["A", "B"]);
    expect(resolveSectionTag("BAHAGIAN B", loaded.sections)).toBe("B");
  });
});
