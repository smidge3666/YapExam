import { beforeEach, describe, expect, it } from "vitest";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { deleteSchema, listSchemas, readSchema, writeSchema } from "./schema-service.js";
import { appPaths } from "./paths.js";
import { trackTempDir } from "./test-support/temp-dirs.js";

const SCHEMA = (title: string) => `---\nschema_id: demo\ndisplay_name: "${title}"\n---\n\nbody\n`;

let paths = appPaths("/tmp/unused");
let resources = "";

beforeEach(async () => {
  const root = await trackTempDir("spm-schema-");
  const userData = join(root, "user-data");
  resources = join(root, "resources");
  await mkdir(join(resources, "schemas"), { recursive: true });
  await mkdir(join(userData, "schemas"), { recursive: true });
  await writeFile(join(resources, "schemas", "bundled-one.md"), SCHEMA("Bundled One"));
  await writeFile(join(resources, "schemas", "notes.txt"), "not a schema");
  await mkdir(join(resources, "schemas", "nested"), { recursive: true });
  await writeFile(join(resources, "schemas", "nested", "hidden.md"), SCHEMA("Hidden"));
  paths = appPaths(userData);
});

describe("listSchemas", () => {
  it("lists direct .md files only, titled from frontmatter", async () => {
    const list = await listSchemas(paths, resources);
    expect(list.map((schema) => schema.id)).toEqual(["bundled-one"]);
    expect(list[0]!.displayName).toBe("Bundled One");
    expect(list[0]!.source).toBe("bundled");
  });

  it("lets a user file shadow a bundled one of the same name", async () => {
    await writeFile(join(paths.userSchemasDir, "bundled-one.md"), SCHEMA("Mine"));
    const list = await listSchemas(paths, resources);
    expect(list).toHaveLength(1);
    expect(list[0]!.source).toBe("user");
    expect(list[0]!.displayName).toBe("Mine");
  });

  it("reads a quoted, single-quoted or bare display_name", async () => {
    await writeFile(join(paths.userSchemasDir, "quoted.md"), SCHEMA("Quoted"));
    await writeFile(join(paths.userSchemasDir, "single.md"), '---\ndisplay_name: \'Single Quoted\'\n---\n');
    await writeFile(join(paths.userSchemasDir, "bare.md"), '---\ndisplay_name: Bare Words\n---\n');
    const list = await listSchemas(paths, resources);
    const name = (id: string) => list.find((schema) => schema.id === id)!.displayName;
    expect(name("quoted")).toBe("Quoted");
    expect(name("single")).toBe("Single Quoted");
    expect(name("bare")).toBe("Bare Words");
  });

  it("shows an edited display name with YAML quoting and comments decoded", async () => {
    const title = 'Science "Paper 2" \\ revision';
    const text = `---\ndisplay_name: ${JSON.stringify(title)} # retain me\n---\n# Body\n`;
    expect((await writeSchema(paths, resources, "bundled-one", text)).displayName).toBe(title);
    expect((await listSchemas(paths, resources))[0]?.displayName).toBe(title);
    expect(await readSchema(paths, resources, "bundled-one")).toBe(text);
  });

  it("falls back to a title-cased stem when frontmatter has none", async () => {
    await writeFile(join(paths.userSchemasDir, "my-own-schema.md"), "# no frontmatter\n");
    const list = await listSchemas(paths, resources);
    expect(list.find((schema) => schema.id === "my-own-schema")!.displayName).toBe("My Own Schema");
  });
});

describe("read / write / delete", () => {
  it("reads a bundled schema verbatim", async () => {
    expect(await readSchema(paths, resources, "bundled-one")).toBe(SCHEMA("Bundled One"));
  });

  it("writes into the user directory only, shadowing the bundled file", async () => {
    const saved = await writeSchema(paths, resources, "bundled-one", SCHEMA("Edited"));
    expect(saved.source).toBe("user");
    expect(await readSchema(paths, resources, "bundled-one")).toBe(SCHEMA("Edited"));
    expect(await readFile(join(resources, "schemas", "bundled-one.md"), "utf8")).toBe(SCHEMA("Bundled One"));
  });

  it("refuses to delete a bundled-only schema", async () => {
    await expect(deleteSchema(paths, resources, "bundled-one")).rejects.toMatchObject({ code: "E_INVALID" });
    expect(await readSchema(paths, resources, "bundled-one")).toBe(SCHEMA("Bundled One"));
  });

  it("deletes a user schema, revealing the bundled file again", async () => {
    await writeSchema(paths, resources, "bundled-one", SCHEMA("Edited"));
    await deleteSchema(paths, resources, "bundled-one");
    const list = await listSchemas(paths, resources);
    expect(list[0]!.source).toBe("bundled");
  });

  it.each([["../escape"], ["a/b"], [""], [".."], ["nul\0byte"]])("rejects the id %j on every call", async (id) => {
    await expect(readSchema(paths, resources, id)).rejects.toMatchObject({ code: "E_INVALID" });
    await expect(writeSchema(paths, resources, id, "x")).rejects.toMatchObject({ code: "E_INVALID" });
    await expect(deleteSchema(paths, resources, id)).rejects.toMatchObject({ code: "E_INVALID" });
  });

  it("refuses a schema file over the size cap", async () => {
    const huge = "x".repeat(512 * 1024 + 1);
    await expect(writeSchema(paths, resources, "huge", huge)).rejects.toMatchObject({ code: "E_INVALID" });
    await writeFile(join(paths.userSchemasDir, "huge.md"), huge);
    await expect(readSchema(paths, resources, "huge")).rejects.toMatchObject({ code: "E_INVALID" });
  });

  it("rejects bad policy on Save without clobbering a good user shadow", async () => {
    const good=SCHEMA("Good");
    await writeSchema(paths,resources,"bundled-one",good);
    await expect(writeSchema(paths,resources,"bundled-one","---\nlanguage: /private/canary\n---\n".replaceAll("\n","\n"))).rejects.toMatchObject({code:"E_INVALID"});
    expect(await readSchema(paths,resources,"bundled-one")).toBe(good);
  });

  it("reports a missing schema as not found", async () => {
    await expect(readSchema(paths, resources, "nope")).rejects.toMatchObject({ code: "E_NOT_FOUND" });
    await expect(deleteSchema(paths, resources, "nope")).rejects.toMatchObject({ code: "E_NOT_FOUND" });
  });
});
