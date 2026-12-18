import { expect, it } from "vitest";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { appPaths, pluginDir } from "./paths.js";
import { PluginStore } from "./plugin-store.js";
import { servePluginAsset } from "./plugin-protocol.js";
import { trackTempDir } from "./test-support/temp-dirs.js";

it("serves only enabled, safe local assets from a dropped plugin and revokes them immediately", async () => {
  const paths = appPaths(await trackTempDir("plugin-protocol-"));
  const id = "test-1", version = "1.0.0", dir = pluginDir(paths, id);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "manifest.json"), JSON.stringify({ id, name: "Plugin", description: "", version,
    apiVersion: 1, minAppVersion: version, capabilities: [] }));
  await writeFile(join(dir, "main.js"), "export default {}");
  await writeFile(join(dir, "styles.css"), "");
  await mkdir(join(dir, "assets"));
  await writeFile(join(dir, "assets", "data.json"), "[]");
  await writeFile(join(dir, "data.json"), "private");
  await writeFile(join(dir, "DATA.JSON"), "private");
  await writeFile(join(dir, "picture.PNG"), "");
  await writeFile(join(dir, "icon.SVG"), "<svg/>");
  await symlink(dir, join(dir, "loop"));
  await symlink(join(dir, "main.js"), join(dir, "link.js"));
  const store = new PluginStore(paths, version);
  const get = (path = "main.js", method = "GET") => servePluginAsset(store, { url: "yapexam-plugin://test-1/" + path, method });
  await store.setConfig({ enabled: { [id]: true } });
  expect((await get()).status).toBe(404);
  await store.setConfig({ thirdPartyEnabled: true });
  const response = await get("main.js?rev=2");
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("Content-Type")).toContain("text/javascript");
  expect(await response.text()).toBe("export default {}");
  expect((await get("styles.css")).headers.get("Content-Type")).toContain("text/css");
  expect((await get("picture.PNG")).headers.get("Content-Type")).toBe("image/png");
  expect((await get("icon.SVG")).headers.get("Content-Type")).toBe("image/svg+xml");
  expect(await (await get("assets/data.json")).text()).toBe("[]");
  for (const path of ["DATA.JSON", "loop/main.js", "link.js", "main.js?foo", "main.js?rev=2&rev=3", "../test-1/main.js",
    "%2e%2e/test-1/main.js", "a%2fb.js", "data.json", "missing.js", "bad.html"]) expect((await get(path)).ok).toBe(false);
  expect((await get("main.js", "POST")).ok).toBe(false);
  await store.setConfig({ safeMode: true });
  expect((await get()).ok).toBe(false);
  await store.setConfig({ safeMode: false });
  await store.recordBootCrash(id);
  expect((await get()).ok).toBe(false);
  expect((await new PluginStore(paths, version).state()).enabled[id]).toBe(false);
});
