// Electron 45 removed its npm postinstall hook in favor of lazy binary setup,
// while electron-vite 6 reads node_modules/electron/path.txt directly and
// throws "Electron uninstall" if it is absent after `npm ci` / `npm install`.
// Ensure the matching Electron binary is extracted before launching desktop
// dev/preview or offline test runs without forcing mobile-only CI installs to
// download Electron during `npm ci`.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);

function readTrimmed(filePath) {
  try {
    return readFileSync(filePath, "utf8").trim();
  } catch {
    return "";
  }
}

function readExpectedVersion(electronDir) {
  const pkgPath = join(electronDir, "package.json");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  if (typeof pkg.version !== "string" || !pkg.version.trim()) {
    throw new Error(`Invalid Electron package metadata at ${pkgPath}`);
  }
  return pkg.version.trim();
}

function resolveInstalledBinary(electronDir, expectedVersion, env) {
  const relativeExecutable = readTrimmed(join(electronDir, "path.txt"));
  if (!relativeExecutable) return null;

  const distDir = env.ELECTRON_OVERRIDE_DIST_PATH || join(electronDir, "dist");
  const installedVersion = readTrimmed(join(distDir, "version")).replace(/^v/, "");
  if (installedVersion !== expectedVersion) return null;

  const executablePath = join(distDir, relativeExecutable);
  return existsSync(executablePath) ? executablePath : null;
}

/**
 * Return the Electron executable path, extracting/downloading the pinned
 * Electron binary via Electron's bundled `install.js` if missing or stale.
 */
export function ensureElectronPath(options = {}) {
  const env = options.env ?? process.env;
  if (env.ELECTRON_EXEC_PATH) return env.ELECTRON_EXEC_PATH;

  const electronDir = options.electronDir ?? dirname(require.resolve("electron/package.json"));
  const expectedVersion = readExpectedVersion(electronDir);
  const existing = resolveInstalledBinary(electronDir, expectedVersion, env);
  if (existing) return existing;

  const installScript = join(electronDir, "install.js");
  if (!existsSync(installScript)) {
    throw new Error(
      `Electron installer script not found at ${installScript}. Reinstall dependencies with \`npm ci\`.`,
    );
  }

  console.log(`Installing Electron ${expectedVersion} binary...`);
  const runInstall = options.runInstall ?? ((scriptPath, spawnEnv) =>
    spawnSync(process.execPath, [scriptPath], { stdio: "inherit", env: spawnEnv })
  );
  const result = runInstall(installScript, env);
  if (result?.error) {
    throw new Error(`Failed to run Electron installer (${installScript}): ${result.error.message}`);
  }
  if (result?.status !== 0) {
    const reason = result?.signal ? `signal ${result.signal}` : `exit ${result?.status ?? "unknown"}`;
    throw new Error(
      `Electron ${expectedVersion} binary installation failed (${reason}). Run \`npx install-electron --no\` to diagnose.`,
    );
  }

  const installed = resolveInstalledBinary(electronDir, expectedVersion, env);
  if (!installed) {
    throw new Error(
      `Electron ${expectedVersion} installer exited cleanly, but ${join(electronDir, "path.txt")} or its binary is still missing.`,
    );
  }
  return installed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    ensureElectronPath();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
