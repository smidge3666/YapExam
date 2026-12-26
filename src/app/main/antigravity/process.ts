import { Readable, Writable } from "node:stream";
import { ndJsonStream } from "@agentclientprotocol/sdk";
import { spawn, type ChildProcess } from "node:child_process";
import { access, chmod, mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { createReadStream, constants } from "node:fs";
import { createHash } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { validAccountEmail } from "../pi-native-credentials.js";
import { AcpFault, type AcpProcess } from "./acp.js";

export type AcpLoginProcess = {
  child: ChildProcess;
  close(): Promise<void>;
};

/** Fixed known install locations. Never execute an arbitrary PATH, IPC or env override. */
export async function findAntigravityExecutable(): Promise<string | null> {
  if (process.platform !== "linux" && process.platform !== "darwin") return null;
  const home = homedir();
  const extra = [
    join(home, ".local", "bin", "agy"),
    join(home, ".antigravity", "antigravity", "bin", "agy"),
    join(home, ".antigravity", "bin", "agy"),
  ];
  const candidates = process.platform === "darwin"
    ? ["/opt/homebrew/bin/agy", "/usr/local/bin/agy", "/usr/bin/agy", ...extra]
    : ["/usr/local/bin/agy", "/usr/bin/agy", ...extra];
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
  const safePassthrough = [
    "USER", "LOGNAME", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy",
    "SSL_CERT_FILE", "SSL_CERT_DIR",
  ] as const;
  for (const key of safePassthrough) {
    const val = process.env[key];
    if (val && val.length <= 1024 && !/[\u0000-\u001f\u007f]/.test(val)) env[key] = val;
  }
  if (process.platform === "linux") {
    const runtimeDir = process.env.XDG_RUNTIME_DIR;
    if (runtimeDir && isAbsolute(runtimeDir) && !/[\s\u0000-\u001f\u007f]/.test(runtimeDir)) env.XDG_RUNTIME_DIR = runtimeDir;
    const bus = process.env.DBUS_SESSION_BUS_ADDRESS;
    if (bus && /^unix:(?:path|abstract)=[^\s\u0000-\u001f\u007f]+$/.test(bus)) {
      env.DBUS_SESSION_BUS_ADDRESS = bus;
    } else if (env.XDG_RUNTIME_DIR) {
      // Desktop launchers / AppImages may omit DBUS_SESSION_BUS_ADDRESS while XDG_RUNTIME_DIR/bus exists.
      env.DBUS_SESSION_BUS_ADDRESS = `unix:path=${join(env.XDG_RUNTIME_DIR, "bus")}`;
    }
    for (const key of ["XDG_CURRENT_DESKTOP", "GNOME_KEYRING_CONTROL", "KDE_FULL_SESSION"] as const) {
      const val = process.env[key];
      if (val && val.length <= 256 && !/[\u0000-\u001f\u007f]/.test(val)) env[key] = val;
    }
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
    child.stderr.resume();
    child.on("error", () => child.stdout.destroy());
    return {
      cwd: workspace,
      stream: maxMessageBytes => ndJsonStream(Writable.toWeb(child.stdin) as WritableStream<Uint8Array>,
        Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>, { maxMessageBytes }),
      close: makeCloser(child, closed, root),
    };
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

export function extractStatusEmail(text: string): string | null {
  const clean = text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "");
  const match = clean.match(/[^\s"'<>()[\]]+@[^\s"'<>()[\]]+\.[^\s"'<>()[\].,;:]+/);
  return match && validAccountEmail(match[0]) ? match[0] : null;
}

/**
 * Query `agy login --status` in an isolated temp HOME sharing only the OS keyring
 * to surface the non-secret signed-in email after explicit discovery.
 */
export async function readAntigravityAccountEmail(executable: string, callerSignal: AbortSignal, tempRoot = tmpdir(), expectedDigest?: string): Promise<string | null> {
  if (process.platform === "win32" || !isAbsolute(executable) || basename(executable) !== "agy") return null;
  if (callerSignal.aborted) return null;
  if (expectedDigest && (await executableDigest(executable).catch(() => null)) !== expectedDigest) return null;
  if (callerSignal.aborted) return null;
  const root = await mkdtemp(join(tempRoot, "yapexam-acp-status-"));
  const home = join(root, "home"), tmp = join(root, "tmp"), gemini = join(home, ".gemini");
  try {
    await Promise.all([mkdir(gemini, { recursive: true }), mkdir(tmp)]);
    await writeFile(join(gemini, "antigravity-unified-session"), "", { mode: 0o600 });
    const env = { ...keyringEnv(home, tmp), NO_COLOR: "1" };
    const child = spawn(executable, ["login", "--status"], {
      cwd: tmp, env, shell: false, detached: true, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    });
    const closed = new Promise<number | null>(resolve => {
      child.once("close", exitCode => resolve(exitCode));
      child.once("error", () => resolve(null));
    });
    const close = makeCloser(child, closed.then(() => undefined), root);
    const signal = AbortSignal.any([callerSignal, AbortSignal.timeout(5_000)]);
    let output = "";
    const collect = (chunk: Buffer | string) => {
      if (output.length >= 4096) return;
      output += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    };
    child.stdout?.on("data", collect);
    child.stderr?.on("data", collect);
    const onAbort = () => { void close().catch(() => {}); };
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      const code = await closed;
      if (code !== 0 || signal.aborted) return null;
      return extractStatusEmail(output);
    } finally {
      signal.removeEventListener("abort", onAbort);
      await close().catch(() => {});
    }
  } catch {
    await rm(root, { force: true, recursive: true, maxRetries: 3, retryDelay: 25 }).catch(() => {});
    return null;
  }
}
