import { beforeEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { deleteSchema, listSchemas, readSchema, writeSchema } from "./schema-service.js";
import { loadSchemaResult } from "./analysis/schema-parser.js";
import { appPaths } from "./paths.js";
import { SubjectStore } from "./subject-store.js";
import { trackTempDir } from "./test-support/temp-dirs.js";

const schema = (language: string, body = "# Title\n") => "---\nlanguage: " + language + "\n---\n" + body;
const bundled = schema("en","\n# Unrelated heading\n");
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
let paths = appPaths("/tmp/unused");
let resources = "";

beforeEach(async () => {
  const root = await trackTempDir("spm-schema-");
  paths = appPaths(join(root,"profile"));
  resources = join(root,"resources");
  await mkdir(join(resources,"schemas","nested"),{recursive:true});
  await mkdir(paths.userSchemasDir,{recursive:true});
  await writeFile(join(resources,"schemas","bundled-one.md"),bundled);
  await writeFile(join(resources,"schemas","notes.txt"),"not a schema");
  await writeFile(join(resources,"schemas","nested","hidden.md"),schema("ms"));
});

describe("schema listing and override resolution", () => {
  it("lists only direct valid stems and uses filenames, canonical language and raw digest", async () => {
    expect(await listSchemas(paths,resources)).toEqual([
      {id:"bundled-one",fileName:"bundled-one.md",source:"bundled",language:"en",digest:digest(bundled)},
    ]);
  });
  it("lists a single user shadow and sorts by filename", async () => {
    const raw = schema('"EN-us"',"# Completely different heading");
    await writeFile(join(paths.userSchemasDir,"bundled-one.md"),raw);
    await writeFile(join(paths.userSchemasDir,"aaa.md"),schema("ms"));
    const list = await listSchemas(paths,resources);
    expect(list.map(x=>x.id)).toEqual(["aaa","bundled-one"]);
    expect(list[1]).toEqual({id:"bundled-one",fileName:"bundled-one.md",source:"user",language:"en-US",digest:digest(raw)});
  });
  it("keeps an invalid user override visible, editable, and ungradable", async () => {
    const raw = "---\nlanguage: {by_medium: {BM: ms}}\n---\n# Legacy";
    await writeFile(join(paths.userSchemasDir,"bundled-one.md"),raw);
    expect(await listSchemas(paths,resources)).toEqual([{id:"bundled-one",fileName:"bundled-one.md",source:"user",language:null,digest:null}]);
    expect(await readSchema(paths,resources,"bundled-one")).toBe(raw);
    expect(await loadSchemaResult(paths,resources,"bundled-one")).toMatchObject({ok:false});
    await deleteSchema(paths,resources,"bundled-one");
    expect(await loadSchemaResult(paths,resources,"bundled-one")).toMatchObject({ok:true,schema:{source:"bundled",language:"en"}});
  });
});

describe("read / write / delete", () => {
  it("reads a bundled schema verbatim", async () => {
    expect(await readSchema(paths,resources,"bundled-one")).toBe(bundled);
  });
  it("writes atomically into user directory only and leaves no temporary files", async () => {
    const raw = schema("ms","\n# Edited\n");
    expect(await writeSchema(paths,resources,"bundled-one",raw)).toEqual({
      id:"bundled-one",fileName:"bundled-one.md",source:"user",language:"ms",digest:digest(raw),
    });
    expect(await readSchema(paths,resources,"bundled-one")).toBe(raw);
    expect(await readFile(join(resources,"schemas","bundled-one.md"),"utf8")).toBe(bundled);
    expect(await readdir(paths.userSchemasDir)).toEqual(["bundled-one.md"]);
  });
  it("refuses deletion of a bundled-only schema", async () => {
    await expect(deleteSchema(paths,resources,"bundled-one")).rejects.toMatchObject({code:"E_INVALID"});
    expect(await readSchema(paths,resources,"bundled-one")).toBe(bundled);
  });
  it("deletes a valid user override and restores the bundled source", async () => {
    await writeSchema(paths,resources,"bundled-one",schema("ms"));
    await deleteSchema(paths,resources,"bundled-one");
    expect(await readSchema(paths,resources,"bundled-one")).toBe(bundled);
    expect((await listSchemas(paths,resources))[0]).toMatchObject({source:"bundled",language:"en"});
  });
  it("blocks deletion of assigned standalone schemas and overrides without changing subject settings", async () => {
    const store = new SubjectStore(paths);
    const settings = { schemaId: "custom", customModels: [], roleOverrides: {} };
    await writeSchema(paths, resources, "custom", schema("ms"));
    await writeSchema(paths, resources, "bundled-one", schema("ms"));
    const subject = await store.create("Chemistry", settings);
    await expect(deleteSchema(paths, resources, "custom")).rejects.toMatchObject({code: "E_INVALID", message: expect.stringContaining("assigned")});
    expect(await readSchema(paths, resources, "custom")).toBe(schema("ms"));
    expect((await new SubjectStore(paths).get(subject.id))?.settings).toEqual(settings);
    // Concurrent metadata writes must not put the previous schema back.
    await Promise.all([
      store.update(subject.id, {settings: {...settings, schemaId: "bundled-one"}}),
      store.update(subject.id, {name: "Renamed"}),
      store.update(subject.id, {sessionCount: 1}),
    ]);
    expect(await store.get(subject.id)).toMatchObject({name: "Renamed", sessionCount: 1, settings: {schemaId: "bundled-one"}});
    await expect(deleteSchema(paths, resources, "bundled-one")).rejects.toMatchObject({code: "E_INVALID"});
    expect(await readSchema(paths, resources, "bundled-one")).toBe(schema("ms"));
    await deleteSchema(paths, resources, "custom");
    const reopenedPaths = appPaths(paths.userData);
    expect(await readSchema(reopenedPaths, resources, "custom").catch(e => e.code)).toBe("E_NOT_FOUND");
    expect((await listSchemas(reopenedPaths, resources)).map(ref => ref.id)).toEqual(["bundled-one"]);
    expect((await new SubjectStore(reopenedPaths).get(subject.id))?.settings.schemaId).toBe("bundled-one");
  });
  it.each(["../escape","a/b","","..","nul\0byte"])("rejects unsafe id %j",async id=>{
    await expect(readSchema(paths,resources,id)).rejects.toMatchObject({code:"E_INVALID"});
    await expect(writeSchema(paths,resources,id,schema("en"))).rejects.toMatchObject({code:"E_INVALID"});
    await expect(deleteSchema(paths,resources,id)).rejects.toMatchObject({code:"E_INVALID"});
    expect(await loadSchemaResult(paths,resources,id)).toMatchObject({ok:false,code:"invalid_policy"});
  });
  it("enforces byte cap consistently for editing and runtime", async () => {
    const huge = schema("en","é".repeat(512*1024));
    await expect(writeSchema(paths,resources,"huge",huge)).rejects.toMatchObject({code:"E_INVALID"});
    await writeFile(join(paths.userSchemasDir,"huge.md"),huge);
    await expect(readSchema(paths,resources,"huge")).rejects.toMatchObject({code:"E_INVALID"});
    expect(await loadSchemaResult(paths,resources,"huge")).toMatchObject({ok:false});
    expect((await listSchemas(paths,resources)).find(x=>x.id==="huge")).toMatchObject({source:"user",language:null,digest:null});
    await deleteSchema(paths,resources,"huge");
  });
  it("rejects bad saves without clobbering a good shadow or exposing user content", async () => {
    const good = schema("ms","Good");
    await writeSchema(paths,resources,"bundled-one",good);
    await expect(writeSchema(paths,resources,"bundled-one",schema("/private/canary"))).rejects.toMatchObject({code:"E_INVALID"});
    expect(await readSchema(paths,resources,"bundled-one")).toBe(good);
  });
  it("reports a missing file separately", async () => {
    await expect(readSchema(paths,resources,"missing")).rejects.toMatchObject({code:"E_NOT_FOUND"});
    await expect(deleteSchema(paths,resources,"missing")).rejects.toMatchObject({code:"E_NOT_FOUND"});
    expect(await loadSchemaResult(paths,resources,"missing")).toMatchObject({ok:false,code:"missing_file"});
  });
});

it("creates a subject with no language override and persists its schema selection", async () => {
  const store = new SubjectStore(paths);
  const subject = await store.create("Chemistry");
  expect(subject.settings).toEqual({schemaId:null,customModels:[],roleOverrides:{}});
  await store.update(subject.id,{settings:{...subject.settings,schemaId:"bundled-one"}});
  const reopened = await new SubjectStore(paths).get(subject.id);
  expect(reopened?.settings).toEqual({schemaId:"bundled-one",customModels:[],roleOverrides:{}});
});
