import { spawn } from "node:child_process";
import { access, mkdir, mkdtemp, rm, readdir, readFile, readlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import WebSocket from "ws";
import { ensureElectronPath } from "./ensure-electron.mjs";

/** Own both the Electron profile and Chromium's process-singleton temp files. */
export async function withTestElectron(prefix, test) {
  const root = await mkdtemp(join(tmpdir(), prefix));
  const userData = join(root, "profile");
  const chromiumTemp = join(root, "tmp");
  const children = new Map();
  const detached = process.platform !== "win32";
  const stop = async electron => {
    const closed = children.get(electron);
    if (!closed) throw Error("Not a tracked Electron child");
    if (electron.pid && detached) {
      // Also signal helpers that outlived their main process, before reusing this profile.
      try { process.kill(-electron.pid, "SIGKILL"); }
      catch (error) { if (error.code !== "ESRCH") throw error; }
    } else {
      electron.kill("SIGKILL");
    }
    const result = await closed;
    children.delete(electron);
    return result;
  };
  try {
    const electronPath = ensureElectronPath();
    await mkdir(chromiumTemp);
    await mkdir(userData);
    await writeFile(join(userData, "workspace-version"), "3\n", { flag: "wx", mode: 0o600 });
    return await test(userData, (port, stdio = "ignore", entry = "out/main/index.mjs", flags = []) => {
      const electron = spawn(electronPath, [
        entry, `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`, ...flags,
        ...(process.env.YAPEXAM_TEST_HEADLESS === "1" ? ["--ozone-platform=headless", "--disable-gpu", "--ozone-override-screen-size=1920,1080"] : []),
      ], {
        env: { ...process.env, NODE_ENV: "production", TMPDIR: chromiumTemp, TMP: chromiumTemp, TEMP: chromiumTemp },
        stdio,
        detached,
      });
      // `close` follows exit (or spawn failure) and the closing of its stdio pipes.
      children.set(electron, new Promise(resolve => electron.once("close", (code, signal) => resolve({ code, signal }))));
      electron.on("error", () => {}); // Startup checks report a missing CDP target.
      return electron;
    }, stop);
  } finally {
    try { await Promise.all([...children.keys()].map(stop)); }
    finally {
      await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      const remaining = await access(root).then(() => true, error => {
        if (error.code !== "ENOENT") throw error;
        return false;
      });
      if (remaining) throw Error("Test Electron root was not removed");
    }
  }
}

/** Wait for the real session entry; never substitute privileged IPC for a UI switch. */
export const openSessionByName = name => `(async () => {
  const find = () => [...document.querySelectorAll(".session-entry-name")].find(node => node.textContent === ${JSON.stringify(name)})?.closest('button');
  for (let attempt = 0; attempt < 150; attempt++) {
    const entry = find();
    if (entry) { entry.click(); return { clicked: true }; }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  return { error: "Session entry not found" };
})()`;

export async function freePort() {
  const server = createServer();
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}

export async function eventually(probe, label, timeout = 10000) {
  const end = performance.now() + timeout;
  do {
    const result = await probe();
    if (result) return result;
    await sleep(40);
  } while (performance.now() < end);
  throw Error(`Timed out: ${label}`);
}

/** Bounded CDP commands; a SIGKILL rejects a pending renderer invoke instead of hanging. */
export async function connectTestPage(port, electron, targetType = "page", commandTimeout = 20_000) {
  const target = await eventually(async () => {
    if (electron.exitCode !== null || electron.signalCode !== null) throw Error("Electron exited before CDP startup");
    try {
      const endpoint = targetType === "browser" ? "version" : "list";
      const targets = await fetch(`http://127.0.0.1:${port}/json/${endpoint}`, { signal: AbortSignal.timeout(500) }).then(res => res.json());
      if (targetType === "browser") return targets.webSocketDebuggerUrl ? targets : null;
      return targets.find(t => t.type === "page" && t.webSocketDebuggerUrl);
    } catch { return null; }
  }, "CDP page startup", 15000);
  const url = new URL(target.webSocketDebuggerUrl);
  if (url.hostname !== "127.0.0.1" || url.port !== String(port)) throw Error("Non-local CDP target");
  const ws = new WebSocket(url, { handshakeTimeout: 3000 });
  let id = 0;
  const pending = new Map(), listeners = new Set();
  ws.on("close", () => {
    for (const request of pending.values()) request.reject(Error("CDP disconnected"));
  });
  ws.on("message", raw => {
    const msg = JSON.parse(raw.toString());
    if (msg.id) {
      const request = pending.get(msg.id);
      if (msg.error) request?.reject(Error(msg.error.message));
      else request?.resolve(msg.result);
    } else {
      for (const listen of listeners) listen(msg);
    }
  });
  try { await new Promise((resolve, reject) => { ws.once("open", resolve); ws.on("error", reject); }); }
  catch (error) { ws.terminate(); throw error; }
  const send = async (method, params = {}) => {
    if (ws.readyState !== WebSocket.OPEN) throw Error("CDP disconnected");
    const key = ++id;
    let timeout;
    try {
      return await new Promise((resolve, reject) => {
        pending.set(key, { resolve, reject });
        timeout = setTimeout(() => reject(Error(`CDP timeout: ${method}`)), commandTimeout);
        ws.send(JSON.stringify({ id: key, method, params }), error => { if (error) reject(error); });
      });
    } finally { clearTimeout(timeout); pending.delete(key); }
  };
  const evaluate = async expression => {
    const res = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw Error("Renderer evaluation failed: " + (res.exceptionDetails.exception?.description ?? res.exceptionDetails.text));
    return res.result.value;
  };
  // Poll via HTTP so debugger-paused renderers can still be inspected.
  const workers = async () => {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) });
    return (await response.json()).filter(t => t.type === "worker").map(t => t.id);
  };
  return { send, evaluate, listeners, workers, close: () => ws.terminate() };
}

// Linux descriptor checks include every live descendant, including the renderer and
// Chromium utility processes. Vanishing children/fds are normal during teardown.
export async function sessionDescriptors(pid, folder) {
  const pendingPids = [pid], seen = new Set(), matches = [];
  const absent = error => ["ENOENT", "ESRCH"].includes(error.code);
  while (pendingPids.length) {
    const current = pendingPids.pop();
    if (seen.has(current)) continue;
    seen.add(current);
    const processDir = `/proc/${current}`;
    let tasks, fds;
    try {
      [tasks, fds] = await Promise.all([readdir(join(processDir, "task")), readdir(join(processDir, "fd"))]);
    } catch (error) { if (absent(error)) continue; throw error; }
    for (const task of tasks) {
      const children = await readFile(join(processDir, "task", task, "children"), "utf8").catch(error => { if (absent(error)) return ""; throw error; });
      pendingPids.push(...children.trim().split(/\s+/).filter(Boolean).map(Number));
    }
    for (const fd of fds) {
      const target = await readlink(join(processDir, "fd", fd)).catch(error => { if (absent(error)) return ""; throw error; });
      if (target.startsWith(`${folder}/`) && /(?:\.pdf|\.sqlite(?:-wal|-shm)?)(?: \(deleted\))?$/.test(target)) matches.push({ pid: current, fd, target });
    }
  }
  return matches;
}
