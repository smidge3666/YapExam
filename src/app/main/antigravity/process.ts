import { spawn, type ChildProcess } from "node:child_process";
import { access, chmod, mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { createReadStream, constants } from "node:fs";
import { createHash } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { AcpFault, type AcpProcess } from "./acp.js";

export type AcpLoginProcess = {
  child: ChildProcess;
  close(): Promise<void>;
};

/** Fixed known install locations. Never execute an arbitrary PATH, IPC or env override. */
export async function findAntigravityExecutable(): Promise<string | null> {
  if (process.platform !== "linux" && process.platform !== "darwin") return null;
  const candidates = process.platform === "darwin"
    ? ["/opt/homebrew/bin/agy", "/usr/local/bin/agy", "/usr/bin/agy", join(homedir(), ".local", "bin", "agy")]
    : ["/usr/local/bin/agy", "/usr/bin/agy", join(homedir(), ".local", "bin", "agy")];
  for (const exe of candidates) {
    try { await access(exe, constants.X_OK); if ((await stat(exe)).isFile()) return exe; } catch { /* try next fixed location */ }
  }
  return null;
}

export async function executableDigest(exe: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(exe)) hash.update(chunk);
  return hash.digest("hex");
}

function keyringEnv(home: string, tmp: string, pathPrefix?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    HOME: home,
    PATH: pathPrefix ? `${pathPrefix}:/usr/bin:/bin` : "/usr/bin:/bin",
    TMPDIR: tmp,
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_DATA_HOME: join(home, ".local", "share"),
    XDG_CACHE_HOME: join(home, ".cache"),
    XDG_STATE_HOME: join(home, ".local", "state"),
  };
  if (process.platform === "linux") {
    const bus = process.env.DBUS_SESSION_BUS_ADDRESS;
    if (bus && /^unix:(?:path|abstract)=[^\s\u0000-\u001f\u007f]+$/.test(bus)) env.DBUS_SESSION_BUS_ADDRESS = bus;
    const runtimeDir = process.env.XDG_RUNTIME_DIR;
    if (runtimeDir && isAbsolute(runtimeDir) && !/[\s\u0000-\u001f\u007f]/.test(runtimeDir)) env.XDG_RUNTIME_DIR = runtimeDir;
  }
  return env;
}

function makeCloser(child: ChildProcess, closed: Promise<void>, root: string) {
  let closing: Promise<void> | undefined;
  return () => closing ??= (async () => {
    child.stdin?.destroy();
    const stopGroup = (signal: NodeJS.Signals) => {
      if (!child.pid) return;
      try { process.kill(-child.pid, signal); } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "ESRCH") throw new AcpFault("unavailable");
      }
    };
    stopGroup("SIGTERM");
    await Promise.race([closed, delay(200)]);
    // Do not leave an isolated process's descendants alive if its leader quit.
    stopGroup("SIGKILL");
    await Promise.race([closed, delay(1000).then(() => { throw new AcpFault("unavailable"); })]);
    await rm(root, { force: true, recursive: true, maxRetries: 3, retryDelay: 25 });
  })();
}

/** The only intentionally shared account facility is the OS keyring. */
export async function launchAntigravity(executable: string, instructions: string, tempRoot = tmpdir(), expectedDigest?: string): Promise<AcpProcess> {
  if (process.platform === "win32" || !isAbsolute(executable) || basename(executable) !== "agy")
    throw new AcpFault("unavailable");
  if (Buffer.byteLength(instructions) > 2 * 1024 * 1024) throw new AcpFault("unsupported");
  const root = await mkdtemp(join(tempRoot, "yapexam-acp-"));
  const home = join(root, "home"), workspace = join(root, "work"), tmp = join(root, "tmp");
  const gemini = join(home, ".gemini"), data = join(gemini, "antigravity-cli");
  try {
    const agents = join(workspace, ".agents", "agents");
    await Promise.all([mkdir(agents, { recursive: true }), mkdir(data, { recursive: true }), mkdir(tmp)]);
    // Nothing from the exam enters YAML. Only a trusted configured role prompt
    // is written below the closing delimiter; paper data is separate ACP content.
    await writeFile(join(agents, "yapexam-role.md"), [
      "---", "name: yapexam-role", "description: YapExam model request", "mainAgent: true", "subagent: false",
      "excludeDefaultComponents: true", "tools: []", "mcpServers: []", 'commandExecutionPolicy: "off"', "---", instructions,
    ].join("\n"), { mode: 0o600 });
    await writeFile(join(data, "settings.json"), JSON.stringify({
      deny: ["read_file(*)", "write_file(*)", "command(*)", "unsandboxed(*)", "mcp(*)", "read_url(*)", "execute_url(*)"],
    }), { mode: 0o600 });
    // `agy` only queries its unified OS keyring entry when this 0-byte sentinel exists
    // under `$HOME/.gemini`. Creating it in the isolated temp HOME lets ACP reuse the
    // keyring login without reading or copying anything from the user's real HOME.
    await writeFile(join(gemini, "antigravity-unified-session"), "", { mode: 0o600 });
    const env = keyringEnv(home, tmp);
    // Re-check the binary digest in place before spawning (without copying a 350+ MB
    // binary into /tmp on every turn) so a mid-session CLI update fails closed.
    if (expectedDigest !== undefined && await executableDigest(executable) !== expectedDigest)
      throw new AcpFault("unsupported");
    const child = spawn(executable, ["acp", "--stdio", "--agent", "yapexam-role", "--sandbox", "--include-default-customizations=false", "--disable-telemetry"], {
      cwd: workspace, env, shell: false, detached: true, windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
    });
    // Attach before returning to handle ENOENT and early exits.
    const closed = new Promise<void>(resolve => child.once("close", () => resolve()));
    await new Promise<void>((resolve, reject) => { child.once("spawn", resolve); child.once("error", reject); });
    return { child, cwd: workspace, close: makeCloser(child, closed, root) };
  } catch (err) {
    await rm(root, { force: true, recursive: true, maxRetries: 3, retryDelay: 25 });
    throw err instanceof AcpFault ? err : new AcpFault("unavailable");
  }
}

/**
 * Launch `agy login` in a private home while sharing the OS keyring. A no-op browser
 * opener in PATH prevents the CLI from launching an isolated browser profile; main
 * extracts the printed Google OAuth URL and opens it with Electron's shell.openExternal.
 */
export async function launchAntigravityLogin(executable: string, tempRoot = tmpdir()): Promise<AcpLoginProcess> {
  if (process.platform === "win32" || !isAbsolute(executable) || basename(executable) !== "agy")
    throw new AcpFault("unavailable");
  const root = await mkdtemp(join(tempRoot, "yapexam-acp-login-"));
  const home = join(root, "home"), tmp = join(root, "tmp"), bin = join(root, "bin");
  try {
    await Promise.all([mkdir(home, { recursive: true }), mkdir(tmp), mkdir(bin, { mode: 0o700 })]);
    const opener = join(bin, process.platform === "darwin" ? "open" : "xdg-open");
    await writeFile(opener, "#!/bin/sh\nexit 0\n", { mode: 0o700 });
    await chmod(opener, 0o700);
    const env = keyringEnv(home, tmp, bin);
    if (process.platform === "linux") {
      const display = process.env.DISPLAY;
      env.DISPLAY = display && !/[\s\u0000-\u001f\u007f]/.test(display) ? display : ":0";
      const wayland = process.env.WAYLAND_DISPLAY;
      if (wayland && !/[\s\u0000-\u001f\u007f]/.test(wayland)) env.WAYLAND_DISPLAY = wayland;
    }
    const child = spawn(executable, ["login"], {
      cwd: tmp, env, shell: false, detached: true, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    });
    const closed = new Promise<void>(resolve => child.once("close", () => resolve()));
    await new Promise<void>((resolve, reject) => { child.once("spawn", resolve); child.once("error", reject); });
    return { child, close: makeCloser(child, closed, root) };
  } catch (err) {
    await rm(root, { force: true, recursive: true, maxRetries: 3, retryDelay: 25 });
    throw err instanceof AcpFault ? err : new AcpFault("unavailable");
  }
}
