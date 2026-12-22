import { chmod, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { trackTempDir } from "./temp-dirs.js";
import { AntigravityProvider, type ReviewedBuild } from "../antigravity/provider.js";
import { executableDigest, launchAntigravity } from "../antigravity/process.js";
import { runAcp, type AcpTurn } from "../antigravity/acp.js";

/** All commands go to a tiny local JS executable, even when agy is installed. */
export async function acpFixture(behavior = "ok", answer = '{"mark":1}') {
  const base = await trackTempDir("acp-fixture-"), dir = join(base, "temps"), exe = join(base, "agy"), journal = join(base, "journal");
  await mkdir(dir);
  await writeFile(join(base, "fixture.json"), JSON.stringify({ behavior, journal, answer }));
  const fixture = await readFile(join(process.cwd(), "src/app/main/test-support/antigravity-cli-fixture.cjs"), "utf8");
  // The launcher copies this verified executable into a different private directory per call.
  await writeFile(exe, "#!" + process.execPath + "\n" + fixture.replace("__dirname", JSON.stringify(base))); await chmod(exe, 0o700);
  const proof: ReviewedBuild = { platform: process.platform, arch: process.arch, version: "fixture", sha256: await executableDigest(exe),
    textModels: ["second"], imageModels: [] };
  const launch = (instructions: string) => () => launchAntigravity(exe, instructions, dir, proof.sha256);
  const provider = new AntigravityProvider("disconnected", async () => ({ proof, launch }));
  return { exe, provider, proof,
    run: (turn?: AcpTurn, signal = AbortSignal.timeout(4000)) => runAcp(launch("Synthetic rubric only."), signal, turn),
    rows: async () => (await readFile(journal, "utf8")).trim().split("\n").map(s => JSON.parse(s)), cleanup: () => readdir(dir) };
}
