import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Own both the Electron profile and Chromium's process-singleton temp files. */
export async function withTestElectron(prefix, test) {
  const root = await mkdtemp(join(tmpdir(), prefix));
  const userData = join(root, "profile");
  const chromiumTemp = join(root, "tmp");
  let electron;
  let closed;
  const detached = process.platform !== "win32";
  try {
    await mkdir(chromiumTemp);
    return await test(userData, (port, stdio = "ignore", entry = "out/main/index.mjs") => {
      electron = spawn("node_modules/electron/dist/electron", [
        entry, `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`,
      ], {
        env: { ...process.env, NODE_ENV: "production", TMPDIR: chromiumTemp, TMP: chromiumTemp, TEMP: chromiumTemp },
        stdio,
        detached,
      });
      // `close` follows exit (or spawn failure) and the closing of its stdio pipes.
      closed = new Promise((resolve) => electron.once("close", resolve));
      electron.on("error", () => {}); // Startup checks report a missing CDP target.
      return electron;
    });
  } finally {
    if (electron?.pid && detached) {
      // Signal only this test's group, including any helper that outlived the main process.
      try { process.kill(-electron.pid, "SIGKILL"); }
      catch (error) { if (error.code !== "ESRCH") throw error; }
    } else {
      electron?.kill("SIGKILL");
    }
    await closed;
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
