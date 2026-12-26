import { AcpFault } from "./acp.js";
import { AntigravityProvider } from "./provider.js";
import {
  executableDigest,
  findAntigravityExecutable,
  launchAntigravity,
  launchAntigravityLogin,
  readAntigravityAccountEmail,
  type AcpLoginProcess,
} from "./process.js";

const ALLOWED_LOGIN_HOSTS = new Set(["accounts.google.com", "antigravity.google"]);

function extractLoginUrl(text: string): string | null {
  const matches = text.match(/https:\/\/[^\s"'<>]+(?=\s)/g);
  if (!matches) return null;
  for (const candidate of matches) {
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === "https:" && ALLOWED_LOGIN_HOSTS.has(parsed.hostname)) return parsed.toString();
    } catch { /* ignore malformed URLs */ }
  }
  return null;
}

export function createDesktopAntigravity() {
  const supported = process.platform === "linux" || process.platform === "darwin";
  return new AntigravityProvider(supported ? "disconnected" : "unavailable", async () => {
    const exe = await findAntigravityExecutable();
    if (!exe) throw new AcpFault("unavailable");
    const digest = await executableDigest(exe);
    return {
      launch: instructions => () => launchAntigravity(exe, instructions, undefined, digest),
      login: async (signal, open) => monitorLogin(await launchAntigravityLogin(exe), signal, open),
      readAccountEmail: signal => readAntigravityAccountEmail(exe, signal, undefined, digest),
    };
  });
}

export async function monitorLogin(proc: AcpLoginProcess, signal: AbortSignal, open: (url: string) => void) {
  let stdoutBuf = "";
  let stderrBuf = "";
  let opened = false;
  const onAbort = () => { void proc.close().catch(() => {}); };
  if (signal.aborted) { await proc.close(); return "login"; }
  signal.addEventListener("abort", onAbort, { once: true });

  const checkLoginUrl = (buffer: string) => {
    if (opened || signal.aborted) return;
    const url = extractLoginUrl(buffer);
    if (url) {
      opened = true;
      open(url);
    }
  };
  proc.child.stdout?.on("data", (chunk: Buffer | string) => {
    if (stdoutBuf.length >= 16_384) return;
    stdoutBuf += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    checkLoginUrl(stdoutBuf);
  });
  proc.child.stderr?.on("data", (chunk: Buffer | string) => {
    if (stderrBuf.length >= 8_192) return;
    stderrBuf += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    checkLoginUrl(stderrBuf);
  });

  const code = await new Promise<number | null>(resolve => {
    proc.child.once("exit", exitCode => resolve(exitCode));
    proc.child.once("error", () => resolve(null));
  });
  signal.removeEventListener("abort", onAbort);
  await proc.close().catch(() => {});
  if (code === 0) return null;
  return /keyring|secret\s*service|keychain/i.test(stderrBuf) ? "keyring" as const : "login" as const;
}
