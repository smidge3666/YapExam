import { spawn } from "node:child_process";
import { access, chmod, copyFile, mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { createReadStream, constants } from "node:fs";
import { createHash } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { AcpFault, type AcpProcess } from "./acp.js";

/** Fixed known install locations. Never execute an arbitrary PATH, IPC or env override. */
export async function findAntigravityExecutable(): Promise<string | null> {
  if (process.platform !== "linux") return null;
  for (const exe of ["/usr/local/bin/agy", "/usr/bin/agy", join(homedir(), ".local", "bin", "agy")]) {
    try { await access(exe, constants.X_OK); if ((await stat(exe)).isFile()) return exe; } catch { /* try next fixed location */ }
  }
  return null;
}
export async function executableDigest(exe: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(exe)) hash.update(chunk);
  return hash.digest("hex");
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
    const env: NodeJS.ProcessEnv = {
      HOME: home, PATH: "/usr/bin:/bin", TMPDIR: tmp, XDG_CONFIG_HOME: join(home, ".config"),
      XDG_DATA_HOME: join(home, ".local", "share"), XDG_CACHE_HOME: join(home, ".cache"), XDG_STATE_HOME: join(home, ".local", "state"),
    };
    const bus = process.env.DBUS_SESSION_BUS_ADDRESS;
    if (process.platform === "linux" && bus && /^unix:path=\/[^,;\s]+$/.test(bus)) env.DBUS_SESSION_BUS_ADDRESS = bus;
    // Launch the bytes reviewed, not a replacement following a CLI auto-update.
    // A fresh private copy also prevents a path replacement between check and spawn.
    let program = executable;
    if (expectedDigest !== undefined) {
      program = join(root, "agy");
      await copyFile(executable, program, constants.COPYFILE_FICLONE);
      if (await executableDigest(program) !== expectedDigest) throw new AcpFault("unsupported");
      await chmod(program, 0o500);
    }
    const child = spawn(program, ["acp", "--stdio", "--agent", "yapexam-role", "--sandbox", "--include-default-customizations=false", "--disable-telemetry"], {
      cwd: workspace, env, shell: false, detached: true, windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
    });
    // Attach before returning to handle ENOENT and early exits.
    const closed = new Promise<void>(resolve => child.once("close", () => resolve()));
    await new Promise<void>((resolve, reject) => { child.once("spawn", resolve); child.once("error", reject); });
    let closing: Promise<void> | undefined;
    return { child, cwd: workspace, close: () => closing ??= (async () => {
      child.stdin.destroy();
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
    })() };
  } catch {
    await rm(root, { force: true, recursive: true, maxRetries: 3, retryDelay: 25 });
    throw new AcpFault("unavailable");
  }
}
