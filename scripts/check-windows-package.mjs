// Verify the packaged Windows installer and unpacked Electron runtime.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { openSync, readSync, closeSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const distDir = resolve(process.argv[2] ?? "dist");
const entries = readdirSync(distDir);
const installers = entries.filter(name => /^YapExam-.+-win-.+-setup\.exe$/i.test(name));
assert.equal(
  installers.length,
  1,
  `Expected exactly one Windows setup installer in ${distDir}, found: ${installers.join(", ") || "none"}`,
);

const installerPath = join(distDir, installers[0]);
const installerStat = statSync(installerPath);
assert.ok(installerStat.isFile() && installerStat.size > 0, `Installer is empty: ${installerPath}`);

const header = Buffer.alloc(2);
const fd = openSync(installerPath, "r");
try {
  assert.equal(readSync(fd, header, 0, 2, 0), 2, `Unable to read PE header: ${installerPath}`);
} finally {
  closeSync(fd);
}
assert.equal(header.toString("ascii"), "MZ", `Installer does not start with MZ header: ${installerPath}`);

const unpackedDir = join(distDir, "win-unpacked");
const executable = join(unpackedDir, "YapExam.exe");
const asarPackage = join(unpackedDir, "resources", "app.asar", "package.json");
const bundledResources = join(unpackedDir, "resources", "app-resources");

assert.ok(statSync(executable).isFile(), `Missing unpacked executable: ${executable}`);
assert.ok(statSync(bundledResources).isDirectory(), `Missing extraResources directory: ${bundledResources}`);

// Exercise the packaged main-process module graph without launching a window.
execFileSync(
  executable,
  [
    "--input-type=module",
    "-e",
    `
      import { createRequire } from "node:module";
      import { pathToFileURL } from "node:url";
      const require = createRequire(process.argv[1]);
      await import(pathToFileURL(require.resolve("@agentclientprotocol/sdk")));
    `,
    asarPackage,
  ],
  {
    cwd: unpackedDir,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    stdio: "inherit",
  },
);

console.log(`Verified Windows installer (${installers[0]}) and packaged ACP runtime.`);
