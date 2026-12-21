import { expect, it } from "vitest";
import { mkdir, readFile, rename, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { zipSync, strToU8 } from "fflate";
import { appPaths, pluginBackup, pluginDataFile, pluginDir } from "./paths.js";
import { PluginStore } from "./plugin-store.js";
import { parsePluginZip, ZIP_LIMIT } from "./plugin-zip.js";
import { trackTempDir } from "./test-support/temp-dirs.js";

const id = "math-tools", version = "0.1.0";
const manifest = { id, name: "Math tools", version, apiVersion: 1, minAppVersion: version, description: "", capabilities: ["ui"] };
const files = { "manifest.json": strToU8(JSON.stringify(manifest)), "main.js": strToU8("export default {}") };
const fixture = async () => {
  const paths = appPaths(await trackTempDir("plugin-store-"));
  const path = join(paths.userData, "fixture.zip");
  await writeFile(path, zipSync(files));
  return { store: new PluginStore(paths, version), paths, path };
};

it("imports wrapped and flat bundles, preserving data through updates and optional removal", async () => {
  const { store, paths, path } = await fixture();
  expect(await store.state()).toMatchObject({ thirdPartyEnabled: false, enabled: {}, plugins: [] });
  expect((await store.install(path)).status).toBe("installed");
  await store.writeData(id, { answer: 42 });
  await writeFile(path, zipSync({ package: { ...files, "styles.css": strToU8("body{}") } }));
  expect(await store.install(path)).toMatchObject({ status: "updated", plugin: { styles: "styles.css" } });
  expect(await store.readData(id)).toEqual({ data: { answer: 42 } });
  await store.uninstall(id, false);
  expect((await store.state()).plugins).toEqual([]);
  expect(await store.readData(id)).toEqual({ data: { answer: 42 } });
  await store.install(path);
  await store.uninstall(id, true);
  await expect(readFile(pluginDataFile(paths, id))).rejects.toMatchObject({ code: "ENOENT" });
  await expect(store.uninstall("core-calculator-570ex", true)).rejects.toThrow();
  await expect(store.uninstall(id, true)).rejects.toThrow();
});
it("recovers the old installation when interrupted between publication renames", async () => {
  const { store, paths, path } = await fixture();
  await store.install(path);
  await store.writeData(id, "retained");
  await rename(pluginDir(paths, id), pluginBackup(paths, id));
  const recovered = new PluginStore(paths, version);
  expect((await recovered.state()).plugins.map(p => p.id)).toEqual([id]);
  expect(await recovered.readData(id)).toEqual({ data: "retained" });
});
it.each(["../evil", "/absolute", "a//b", "x/./test", "C:/drive", "a\\bad", "a\0b", "data.json", "DATA.JSON"])("rejects %s", key => {
  expect(() => parsePluginZip(zipSync({ ...files, [key]: new Uint8Array() }), version)).toThrow();
});
it.each([true, false])("keeps nested data.json assets separate from plugin storage (wrapped=%s)", wrapped => {
  const bundle = { ...files, "assets/data.json": strToU8("[]") };
  const pack = (extra = {}) => {
    const contents = { ...bundle, ...extra };
    return zipSync(wrapped ? { package: contents } : contents);
  };
  expect(parsePluginZip(pack(), version).files.get("assets/data.json")).toEqual(bundle["assets/data.json"]);
  expect(() => parsePluginZip(pack({ "Data.JSON": strToU8("{}") }), version)).toThrow();
});

it("allows a small high-ratio CSS file and ignores non-Unix mode bits", () => {
  const css = strToU8("/*" + " ".repeat(48000) + "*/");
  const archive = zipSync({ ...files, "styles.css": [css, { os: 0, attrs: 0xa000 << 16 }] });
  const parsed = parsePluginZip(archive, version);
  expect(parsed.files.get("styles.css")).toEqual(css);
  const macLink = zipSync({ ...files, link: [strToU8("main.js"), { os: 19, attrs: 0xa000 << 16 }] });
  expect(() => parsePluginZip(macLink, version)).toThrow("Invalid or unsafe plugin archive.");
});

it("skips spurious end signatures inside ZIP comments", () => {
  const zip = zipSync(files);
  const bytes = new Uint8Array(zip.length + 30);
  bytes.set(zip);
  const view = new DataView(bytes.buffer);
  view.setUint16(zip.length - 2, 30, true);
  view.setUint32(zip.length, 0x06054b50, true);
  expect(parsePluginZip(bytes, version).plugin.id).toBe(id);
});

it.each(["central", "short header", "local", "name", "extra", "comment", "local extra", "end"])(
  "rejects an out-of-bounds ZIP %s with a controlled error", field => {
    const bytes = zipSync(files);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const end = bytes.length - 22, central = view.getUint32(end + 16, true);
    switch (field) {
      case "central": view.setUint32(end + 16, 0xffffffff, true); break;
      case "short header":
        view.setUint32(end + 16, end - 40, true);
        view.setUint32(end + 12, 40, true);
        break;
      case "local": view.setUint32(central + 42, 0xffffffff, true); break;
      case "name": view.setUint16(central + 28, 0xffff, true); break;
      case "extra": view.setUint16(central + 30, 0xffff, true); break;
      case "comment": view.setUint16(central + 32, 0xffff, true); break;
      case "local extra": view.setUint16(28, 0xffff, true); break;
      case "end": view.setUint16(end + 20, 1, true); break;
    }
    expect(() => parsePluginZip(bytes, version)).toThrow("Invalid or unsafe plugin archive.");
  });

it.each([{ id: "x" }, { id: "core-calculator-570ex" }, { id: "../bad" }, { version: "abc" },
  { minAppVersion: "0.2.0" }, { entry: "absent.js" }, { styles: "absent.css" }, { apiVersion: 2 },
  { capabilities: ["keys"] }, { capabilities: undefined }])("validates manifests %o", patch => {
  const bytes = zipSync({ ...files, "manifest.json": strToU8(JSON.stringify({ ...manifest, ...patch })) });
  expect(() => parsePluginZip(bytes, version)).toThrow();
});
it("refuses links, FIFOs, high compression, file counts and corrupt archives before replacement", async () => {
  const { store, paths, path } = await fixture();
  await store.install(path);
  const corrupt = zipSync(files);
  corrupt[42] = corrupt[42]! ^ 1;
  for (const bytes of [
    ...[0xa000, 0x1000].map(mode => zipSync({ ...files, link: [strToU8("main.js"), { os: 3, attrs: mode << 16 }] })),
    zipSync({ ...files, bomb: new Uint8Array(1024 * 1024) }),
    zipSync({ ...files, ...Object.fromEntries(Array.from({ length: 201 }, (_, i) => [i, new Uint8Array()])) }),
    new Uint8Array(ZIP_LIMIT + 1), corrupt,
  ]) {
    await writeFile(path, bytes);
    await expect(store.install(path)).rejects.toThrow();
  }
  expect(await readFile(join(pluginDir(paths, id), "main.js"), "utf8")).toBe("export default {}");
});
it("omits optional undefined properties while rejecting unsupported values", async () => {
  const { store } = await fixture();
  await store.writeData(id, { omitted: undefined, list: [{ optional: undefined, kept: true }] });
  expect(await store.readData(id)).toStrictEqual({ data: { list: [{ kept: true }] } });
  for (const item of [NaN, Infinity, 123n, Symbol(), () => 1, new Date(), new Map(), [undefined]]) {
    await expect(store.writeData(id, { item })).rejects.toThrow("Expected JSON data.");
  }
  await expect(store.writeData(id, undefined)).rejects.toThrow("Expected JSON data.");
  expect(await store.readData(id)).toStrictEqual({ data: { list: [{ kept: true }] } });
});
it("bounds JSON by bytes, refuses unsafe IDs and linked data directories", async () => {
  const { store, paths, path } = await fixture();
  await expect(store.writeData(id, "€".repeat(800000))).rejects.toThrow();
  await expect(store.writeData(id, { n: Infinity })).rejects.toThrow();
  await expect(store.writeData("../out", 1)).rejects.toThrow();
  await mkdir(pluginDir(paths, id));
  await symlink(path, pluginDataFile(paths, id));
  await expect(store.writeData(id, 1)).rejects.toThrow();
  await expect(store.install(path)).rejects.toThrow();
  await symlink(paths.userData, pluginDir(paths, "another"));
  await expect(store.readData("another")).rejects.toThrow();
});

it("validates agent declarations and bounded UTF-8 prompts before publication and during scans", async () => {
  const role = { id: "help", name: "Help", prompt: "agents/help.md" };
  const archive = (agentRoles: unknown, bytes?: Uint8Array, capabilities = ["agents"]) => zipSync({
    ...files, "manifest.json": strToU8(JSON.stringify({ ...manifest, agentRoles, capabilities })),
    ...(bytes && { [role.prompt]: bytes }),
  }, { level: 0 });
  const text = strToU8("Prompt");
  for (const roles of [null, {}, [role, role], Array.from({ length: 9 }, (_, i) => ({ ...role, id: String(i) })),
    ...[{ id: "A" }, { id: "a:b" }, { name: " " }, { name: "a".repeat(61) }, { description: "\n" },
      { requiresVision: 1 }, { prompt: "../help.md" }, { prompt: "main.js" }].map(patch => [{ ...role, ...patch }])]) {
    expect(() => parsePluginZip(archive(roles, text), version)).toThrow();
  }
  expect(() => parsePluginZip(archive([role], text, ["ui"]), version)).toThrow();
  for (const bytes of [undefined, new Uint8Array([255]), strToU8(" "), new Uint8Array(524289).fill(65)]) {
    expect(() => parsePluginZip(archive([role], bytes), version)).toThrow();
  }
  const { store, path, paths } = await fixture();
  await writeFile(path, archive([role], text));
  await store.install(path);
  await store.setConfig({ enabled: { [id]: true }, thirdPartyEnabled: true });
  expect(await store.readAgentRolePrompt(id, role.id, "resources")).toMatchObject({ role: "plugin:math-tools:help", text: "Prompt" });
  await writeFile(join(pluginDir(paths, id), role.prompt), new Uint8Array([255]));
  await expect(store.readAgentRolePrompt(id, role.id, "resources")).rejects.toThrow();
  expect((await store.state(true)).plugins).toEqual([]);
});
