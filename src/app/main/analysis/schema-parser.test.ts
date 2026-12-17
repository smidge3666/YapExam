import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appPaths } from "../paths.js";
import { loadSchema, loadSchemaResult, parseSchema, parseSchemaText, SchemaParseError } from "./schema-parser.js";
import { trackTempDir } from "../test-support/temp-dirs.js";

const schema = (language: string, body = "") => "---\nlanguage: " + language + "\n---\n" + body;

describe("single-language schema parser", () => {
  it.each([["en","en"],["ms","ms"],["'EN-us'","en-US"],['"zh-hant-tw"',"zh-Hant-TW"],["de-DE","de-DE"]])(
    "canonicalizes %s to %s", (input, expected) => {
      const raw = schema(input);
      expect(parseSchemaText(raw,"filename","user")).toEqual({
        schemaId:"filename",language:expected,body:"",source:"user",
        digest:createHash("sha256").update(raw).digest("hex"),
      });
    },
  );
  it("preserves body bytes and filename identity, including CRLF and Unicode", () => {
    const body = "\r\n# Different title\r\nÅ & <content>\r\n";
    const raw = "---\r\nlanguage: en # note\r\n---\r\n" + body;
    expect(parseSchemaText(raw,"actual-name","bundled")).toMatchObject({
      schemaId:"actual-name",body,digest:createHash("sha256").update(Buffer.from(raw)).digest("hex"),
    });
  });
  it("accepts only a boolean visual policy and pins it in the exact digest", () => {
    const automatic = parseSchemaText(schema('en'), 'demo', 'user');
    for (const value of [true,false]) {
      const forced = parseSchemaText(schema('en\nvisionGrading: '+String(value)), 'demo', 'user');
      expect(forced.visionGrading).toBe(value);
      expect(forced.digest).not.toBe(automatic.digest);
    }
    for (const value of ['null','1','"true"','[true]','&x true','!custom true']) expect(parseSchema(schema('en\nvisionGrading: '+value)).ok).toBe(false);
  });
  it("accepts optional scoring settings and rejects malformed defaults", () => {
    expect(parseSchemaText(schema("en\nrequireMaximumMarks: true\ndefaultMcqMarks: 1\ndefaultMarks: 3"), "demo", "user"))
      .toMatchObject({ requireMaximumMarks: true, defaultMcqMarks: 1, defaultMarks: 3 });
    for (const value of ["0", "-1", "1.5", "1001", "true", "'1'", "&x 1", "[1]"])
      expect(parseSchema(schema("en\ndefaultMarks: " + value)).ok).toBe(false);
    expect(parseSchema(schema("en\nrequireMaximumMarks: 1")).ok).toBe(false);
  });
  it("allows a closing delimiter at EOF", () => {
    expect(parseSchema("---\nlanguage: ms\n---")).toMatchObject({ok:true,schema:{language:"ms",body:""}});
  });
  it.each([
    "", "# body only", "---\nlanguage: en", "---\n---\n",
    schema(""), schema("null"), schema("42"), schema("true"), schema("[en, ms]"),
    schema("{by_medium: {BM: ms}}"), schema("en_US"), schema("en ms"),
    schema("' en '"), schema("en\nlanguage: ms"), schema("en\nsections: []"),
    schema("en\nschema_id: old"), schema("en\ndisplay_name: Old"), schema("&tag en"),
    schema("*tag"), schema("!custom en"), schema("[en"), schema("en\n---\n\uD800"),
  ])("rejects invalid source %j", (raw) => {
    expect(parseSchema(raw)).toMatchObject({ok:false});
    expect(() => parseSchemaText(raw,"actual-name","user")).toThrow(SchemaParseError);
  });
  it("does not echo arbitrary invalid language or source content", () => {
    const result = parseSchema(schema("/private/canary"));
    expect(result).toMatchObject({ok:false});
    expect(JSON.stringify(result)).not.toContain("canary");
  });
  it("changes digest when only prose or source spelling changes", () => {
    const digests = [schema("en","A"),schema("en","B"),schema('"en"',"A")].map(raw=>parseSchemaText(raw,"demo","user").digest);
    expect(new Set(digests).size).toBe(3);
  });
});

describe("resolved schema loader", () => {
  it("uses exact bytes and refuses invalid user shadows", async () => {
    const root = await trackTempDir("schema-load-");
    const paths = appPaths(join(root,"profile"));
    const resources = join(root,"resources");
    await mkdir(join(resources,"schemas"),{recursive:true});
    await mkdir(paths.userSchemasDir,{recursive:true});
    const bundled = Buffer.from(schema("en","Bundled"));
    await writeFile(join(resources,"schemas","demo.md"),bundled);
    expect(await loadSchema(paths,resources,"demo")).toMatchObject({source:"bundled",language:"en",digest:createHash("sha256").update(bundled).digest("hex")});
    const override = Buffer.from("---\r\nlanguage: ms\r\n---\r\n\r\n# User\r\n");
    await writeFile(join(paths.userSchemasDir,"demo.md"),override);
    expect(await loadSchema(paths,resources,"demo")).toEqual({schemaId:"demo",source:"user",language:"ms",body:"\r\n# User\r\n",digest:createHash("sha256").update(override).digest("hex")});
    await writeFile(join(paths.userSchemasDir,"demo.md"),schema("[en]"));
    expect(await loadSchemaResult(paths,resources,"demo")).toMatchObject({ok:false,code:"invalid_policy"});
    await writeFile(join(paths.userSchemasDir,"demo.md"),Buffer.from([0xff]));
    expect(await loadSchemaResult(paths,resources,"demo")).toMatchObject({ok:false,code:"invalid_policy"});
    expect(await loadSchemaResult(paths,resources,"missing")).toMatchObject({ok:false,code:"missing_file"});
    expect(await loadSchemaResult(paths,resources,"../demo")).toMatchObject({ok:false,code:"invalid_policy"});
  });
});
