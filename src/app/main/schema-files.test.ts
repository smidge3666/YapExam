import { describe, expect, it } from "vitest";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { loadSchema, parseSchemaText } from "./analysis/schema-parser.js";
import { trackTempDir } from "./test-support/temp-dirs.js";
import { appPaths } from "./paths.js";
import { readSchema, writeSchema } from "./schema-service.js";

const inventory = {
  "a-level-science":"en",
  "generic-keyword-en":"en","generic-keyword-ms":"ms",
  "spm-science-en":"en","spm-science-ms":"ms","spm-sejarah":"ms",
  "spm-maths-en":"en","spm-maths-ms":"ms",
  "stpm-science-en":"en","stpm-science-ms":"ms",
} as const;
const resources = join(process.cwd(),"resources");

describe("bundled single-language guides", () => {
  it("ships exactly the seed inventory", async () => {
    const files = (await readdir(join(resources,"schemas"))).filter(x=>x.endsWith(".md")).sort();
    expect(files).toEqual(Object.keys(inventory).map(x=>x+".md").sort());
  });
  it.each(Object.entries(inventory))("parses %s as %s and round-trips an exact user copy", async (id, language) => {
    const raw = await readFile(join(resources,"schemas",id+".md"),"utf8");
    const parsed = parseSchemaText(raw,id,"bundled");
    expect(parsed).toMatchObject({schemaId:id,language,source:"bundled",digest:createHash("sha256").update(raw).digest("hex")});
    expect(parsed.body.trim()).toMatch(/^# /);
    expect(parsed.body).toContain("Marking conventions");
    if (id.startsWith("spm-maths-")) expect(parsed.visionGrading).toBe(true);
    expect(parsed.body).not.toMatch(/by_medium|normalize_to|heading_pattern|matching_policy|schema_id|display_name|exempt_terms/);
    const root = await trackTempDir("schema-bundled-");
    const paths = appPaths(join(root,"profile"));
    await mkdir(paths.userSchemasDir,{recursive:true});
    expect(await writeSchema(paths,resources,id,raw)).toMatchObject({id,language,digest:parsed.digest,source:"user"});
    expect(await readSchema(paths,resources,id)).toBe(raw);
    expect(await loadSchema(paths,resources,id)).toEqual({...parsed,source:"user"});
    expect(await readFile(join(resources,"schemas",id+".md"),"utf8")).toBe(raw);
  });
  it("retains audited SPM distinctions without fixed machine section rules", async () => {
    const science = await readFile(join(resources,"schemas","spm-science-en.md"),"utf8");
    const history = await readFile(join(resources,"schemas","spm-sejarah.md"),"utf8");
    expect(science).toContain("stronger");
    expect(science).toContain("aspect/reason");
    expect(history).toContain("Bahagian A");
    expect(history).toContain("Bahagian B");
    expect(history).not.toContain("Bahagian C");
  });
});
