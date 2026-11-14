// Gate 1 runner: write in one process (SIGKILL), read back in another.
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const dir = await mkdtemp(join(tmpdir(), "spm-spike-"));
const db = join(dir, "spike.sqlite");

const results = {};

try {
  // Pass 1: write, then SIGKILL itself.
  const write = await run(process.execPath, ["scripts/spike-durable.mjs", "write", db], {
    cwd: process.cwd(),
  }).catch((error) => ({ stdout: error.stdout ?? "", stderr: error.stderr ?? "", killed: true }));
  results.write = { stdout: write.stdout.trim(), stderr: write.stderr.trim() };
  const wrote = JSON.parse(results.write.stdout.split("\n").pop());
  if (!wrote.ok) throw new Error("write pass did not report ok");

  // Pass 2: fresh process, same file.
  const read = await run(process.execPath, ["scripts/spike-durable.mjs", "read", db], {
    cwd: process.cwd(),
  });
  results.read = { stdout: read.stdout.trim(), stderr: read.stderr.trim() };
  const readBack = JSON.parse(results.read.stdout.split("\n").pop());
  if (!readBack.ok) throw new Error("read pass did not report ok");

  const survived = readBack.readBack?.marker === wrote.marker;
  results.assertion = {
    markerWritten: wrote.marker,
    markerReadBack: readBack.readBack?.marker ?? null,
    matches: survived,
  };
  if (!survived) throw new Error("document did not survive the kill");

  console.log(JSON.stringify({ gate: "spike", pass: true, ...results }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ gate: "spike", pass: false, error: String(error), ...results }, null, 2));
  process.exitCode = 1;
} finally {
  await rm(dir, { recursive: true, force: true });
}
