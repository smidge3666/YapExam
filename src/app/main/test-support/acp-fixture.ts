import { monitorLogin } from "../antigravity/desktop.js";
import { chmod, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { trackTempDir } from "./temp-dirs.js";
import { AntigravityProvider, type AntigravityRuntime } from "../antigravity/provider.js";
import { executableDigest, launchAntigravity, launchAntigravityLogin } from "../antigravity/process.js";
import { runAcp, type AcpTurn } from "../antigravity/acp.js";

/** All commands go to a tiny local JS executable, even when agy is installed. */
export async function acpFixture(behavior = "ok", answer = '{"mark":1}') {
  const base = await trackTempDir("acp-fixture-"), dir = join(base, "temps"), exe = join(base, "agy"), journal = join(base, "journal");
  await mkdir(dir);
  await writeFile(join(base, "fixture.json"), JSON.stringify({ behavior, journal, answer }));
  const fixture = await readFile(join(process.cwd(), "src/app/main/test-support/antigravity-cli-fixture.cjs"), "utf8");
  await writeFile(exe, "#!" + process.execPath + "\n" + fixture.replace("__dirname", JSON.stringify(base))); await chmod(exe, 0o700);
  const digest = await executableDigest(exe);
  const launch = (instructions: string) => () => launchAntigravity(exe, instructions, dir, digest);
  const runtime: AntigravityRuntime = {
    launch,
    login: async (signal, open) => monitorLogin(await launchAntigravityLogin(exe, dir), signal, open),
  };
  const provider = new AntigravityProvider("disconnected", async () => runtime);
  return {
    exe,
    provider,
    runtime,
    setBehavior: (next: string) => writeFile(join(base, "fixture.json"), JSON.stringify({ behavior: next, journal, answer })),
    run: (turn?: AcpTurn, signal = AbortSignal.timeout(4000)) => runAcp(launch("Synthetic rubric only."), signal, turn),
    rows: async () => (await readFile(journal, "utf8")).trim().split("\n").map(s => JSON.parse(s)),
    cleanup: () => readdir(dir),
  };
}
