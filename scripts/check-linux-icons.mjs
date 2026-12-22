// Inspect the finished archives without installing the DEB or mounting the AppImage.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cleanupTempDirs, trackTempDir } from "../src/app/main/test-support/temp-dirs.ts";

assert.equal(process.argv.length, 4, "Supply one DEB and one AppImage from the current build.");
const [deb, appImage] = process.argv.slice(2);
const root = await trackTempDir("yapexam-linux-icons-");
try {
  const installed = join(root, "deb");
  const portable = join(root, "squashfs-root");
  execFileSync("dpkg-deb", ["--extract", deb, installed]);
  execFileSync(resolve(appImage), ["--appimage-extract"], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });

  for (const dir of [installed, portable]) {
    // The main process imports ACP before creating a window. Exercise its actual
    // packaged module graph, not the dev checkout (which also has npm peers).
    const app = dir === installed ? join(dir, "opt/YapExam") : dir;
    execFileSync(join(app, "yapexam"), ["--input-type=module", "-e", `
      import { createRequire } from "node:module";
      import { pathToFileURL } from "node:url";
      const require = createRequire(process.argv[1]);
      await import(pathToFileURL(require.resolve("@agentclientprotocol/sdk")));
    `, join(app, "resources/app.asar/package.json")], {
      cwd: root, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdio: "inherit",
    });
    const launcher = dir === installed ? join(dir, "usr/share/applications") : dir;
    const entry = readFileSync(join(launcher, "yapexam.desktop"), "utf8");
    assert.match(entry, /^Icon=yapexam$/m);
    assert.match(entry, /^StartupWMClass=yapexam$/m);
    assert.doesNotMatch(entry, /^Exec=.*--no-sandbox/m);

    for (const size of [16, 24, 32, 48, 64, 128, 256, 512]) {
      const path = join(dir, "usr/share/icons/hicolor", `${size}x${size}`, "apps/yapexam.png");
      const png = readFileSync(path);
      assert.equal(png.toString("hex", 0, 8), "89504e470d0a1a0a", path);
      assert.equal(png.readUInt32BE(16), size, path);
      assert.equal(png.readUInt32BE(20), size, path);
    }
  }

  const largest = readFileSync(join(portable, "usr/share/icons/hicolor/512x512/apps/yapexam.png"));
  for (const name of [".DirIcon", "yapexam.png"]) {
    assert.ok(readFileSync(join(portable, name)).equals(largest), name);
  }
  console.log("Verified both packaged ACP runtimes, launchers, hicolor icons and AppImage thumbnail.");
} finally {
  await cleanupTempDirs();
}
