import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { trackTempDir } from "../src/app/main/test-support/temp-dirs.js";
import { ensureElectronPath } from "./ensure-electron.mjs";

async function createFakeElectronPackage(version = "45.3.2") {
  const dir = await trackTempDir("yapexam-ensure-electron-");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "electron", version }));
  writeFileSync(join(dir, "install.js"), "// stub installer\n");
  return dir;
}

function writeInstalledBinary(dir, version = "45.3.2", relativePath = "electron") {
  const distDir = join(dir, "dist");
  mkdirSync(distDir, { recursive: true });
  writeFileSync(join(dir, "path.txt"), relativePath);
  writeFileSync(join(distDir, "version"), `v${version}\n`);
  const binaryPath = join(distDir, relativePath);
  writeFileSync(binaryPath, "fake-binary");
  return binaryPath;
}

describe("ensureElectronPath", () => {
  it("honors ELECTRON_EXEC_PATH without running the installer", async () => {
    const dir = await createFakeElectronPackage();
    const runInstall = vi.fn();
    const resolved = ensureElectronPath({
      electronDir: dir,
      env: { ELECTRON_EXEC_PATH: "/custom/path/to/electron" },
      runInstall,
    });
    expect(resolved).toBe("/custom/path/to/electron");
    expect(runInstall).not.toHaveBeenCalled();
  });

  it("returns immediately when path.txt, version, and binary already match", async () => {
    const dir = await createFakeElectronPackage("45.3.2");
    const binaryPath = writeInstalledBinary(dir, "45.3.2");
    const runInstall = vi.fn();
    const resolved = ensureElectronPath({ electronDir: dir, env: {}, runInstall });
    expect(resolved).toBe(binaryPath);
    expect(runInstall).not.toHaveBeenCalled();
  });

  it("reads version and binary from ELECTRON_OVERRIDE_DIST_PATH when set", async () => {
    const dir = await createFakeElectronPackage("45.3.2");
    const overrideDist = await trackTempDir("yapexam-electron-override-dist-");
    writeFileSync(join(dir, "path.txt"), "electron");
    writeFileSync(join(overrideDist, "version"), "v45.3.2\n");
    const overrideBinary = join(overrideDist, "electron");
    writeFileSync(overrideBinary, "fake-override-binary");
    const runInstall = vi.fn();

    const resolved = ensureElectronPath({
      electronDir: dir,
      env: { ELECTRON_OVERRIDE_DIST_PATH: overrideDist },
      runInstall,
    });
    expect(resolved).toBe(overrideBinary);
    expect(runInstall).not.toHaveBeenCalled();
  });

  it("invokes Electron install.js when path.txt and dist are missing after npm ci", async () => {
    const dir = await createFakeElectronPackage("45.3.2");
    let expectedBinary = "";
    const runInstall = vi.fn((scriptPath) => {
      expect(scriptPath).toBe(join(dir, "install.js"));
      expectedBinary = writeInstalledBinary(dir, "45.3.2");
      return { status: 0 };
    });
    const resolved = ensureElectronPath({ electronDir: dir, env: {}, runInstall });
    expect(runInstall).toHaveBeenCalledTimes(1);
    expect(resolved).toBe(expectedBinary);
  });

  it("re-runs Electron install.js when the extracted binary version is stale", async () => {
    const dir = await createFakeElectronPackage("45.3.2");
    writeInstalledBinary(dir, "44.0.0");
    const runInstall = vi.fn(() => {
      writeInstalledBinary(dir, "45.3.2");
      return { status: 0 };
    });
    const resolved = ensureElectronPath({ electronDir: dir, env: {}, runInstall });
    expect(runInstall).toHaveBeenCalledTimes(1);
    expect(resolved).toBe(join(dir, "dist", "electron"));
  });

  it("fails closed when install.js exits non-zero", async () => {
    const dir = await createFakeElectronPackage("45.3.2");
    const runInstall = vi.fn(() => ({ status: 1 }));
    expect(() => ensureElectronPath({ electronDir: dir, env: {}, runInstall })).toThrow(
      /Electron 45\.3\.2 binary installation failed \(exit 1\)/,
    );
  });

  it("reports signal termination when install.js is killed by a signal", async () => {
    const dir = await createFakeElectronPackage("45.3.2");
    const runInstall = vi.fn(() => ({ status: null, signal: "SIGTERM" }));
    expect(() => ensureElectronPath({ electronDir: dir, env: {}, runInstall })).toThrow(
      /Electron 45\.3\.2 binary installation failed \(signal SIGTERM\)/,
    );
  });

  it("fails closed when install.js exits 0 without producing path.txt and the binary", async () => {
    const dir = await createFakeElectronPackage("45.3.2");
    const runInstall = vi.fn(() => ({ status: 0 }));
    expect(() => ensureElectronPath({ electronDir: dir, env: {}, runInstall })).toThrow(
      /path\.txt.*still missing/,
    );
  });
});
