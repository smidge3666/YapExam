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
it.each(["../evil", "/absolute", "a//b", "x/./test", "C:/drive", "a\\bad", "a\0b", "data.json", "assets/DATA.JSON"])("rejects %s", key => {
  expect(() => parsePluginZip(zipSync({ ...files, [key]: new Uint8Array() }), version)).toThrow();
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
