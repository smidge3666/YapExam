// Manually invoked from a disposable Linux desktop. Importing this module cannot run a CLI.
import { randomUUID } from "node:crypto";
import { lstat, mkdtemp, open, readdir, realpath, rm, rmdir } from "node:fs/promises";
import { userInfo } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const account = "yapexam-acp-test";
const consent = "ONE SYNTHETIC TEXT TURN";
const safeId = value => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/+@-]{0,254}$/.test(value);
const denied = () => { throw new Error("check"); };
async function syncDir(path) {
  const fd = await open(path, "r");
  try { await fd.sync(); } finally { await fd.close(); }
}
async function reserve(home, name) {
  const fd = await open(join(home, ".yapexam-acp-smoke-" + name), "wx", 0o600);
  try { await fd.writeFile(new Date().toISOString() + "\n"); await fd.sync(); } finally { await fd.close(); }
  await syncDir(home);
}

// Load the reviewed production implementations, not a second implementation of ACP.
// This is a developer smoke run from a checkout with its lockfile dependencies.
export async function production() {
  const { build } = await import("esbuild");
  const tmp = await mkdtemp(join(root, "node_modules", ".acp-check-"));
  try {
    const out = join(tmp, "transport.mjs");
    await build({ stdin: { contents: [
      'export { launchAntigravity, findAntigravityExecutable, executableDigest } from "./src/app/main/antigravity/process.ts";',
      'export { runAcp } from "./src/app/main/antigravity/acp.ts";',
      'export { validateGrade } from "./src/app/main/grading/grader.ts";',
    ].join("\n"), resolveDir: root }, outfile: out, bundle: true, platform: "node", format: "esm", target:"node22",
      packages: "external", alias: { "@shared": join(root, "src/shared") }, logLevel: "silent" });
    return await import(pathToFileURL(out).href);
  } finally { await rm(tmp, { force: true, recursive: true }); }
}

// The live entry point supplies only the fixed resolver, a real stdio TTY and the OS-owned home.
// Tests inject an offline adapter; there is no executable, prompt, profile, model or gate env override.
export async function oneTurn({ runtime, home, executable, ask, print, signal }) {
  if (await ask("This may consume your Google allowance. To use one synthetic text turn, type " + consent + ": ") !== consent)
    return "CANCELLED: no session opened.";
  const digest = await runtime.executableDigest(executable);
  if (!/^[a-f0-9]{64}$/.test(digest)) denied();
  await reserve(home, "started"); // No repeat catalog read or replay, even after an uncertain exit.
  const tmp = await mkdtemp(join(home, ".yapexam-acp-temporary-"));
  const run = async (role, turn, expectedVersion) => {
    const reply = await runtime.runAcp(() => runtime.launchAntigravity(executable, role, tmp, digest), signal, turn, expectedVersion);
    if ((await readdir(tmp)).length !== 0) denied();
    return reply;
  };
  try {
    const { catalog } = await run("Synthetic catalog check only. Do not use tools.");
    if (!safeId(catalog.version)) denied();
    const ids = catalog.models.map(row => row.id).filter(safeId);
    if (!ids.length) denied();
    print("Binary SHA-256: " + digest + "\nACP version 1; CLI " + catalog.version + "\nAvailable model IDs:\n" + ids.join("\n"));
    const model = await ask("Type the exact ID for your one synthetic request (blank cancels): ");
    if (!model) return "CANCELLED: catalog opened; no prompt sent. Do not rerun.";
    if (!ids.includes(model)) denied();
    const nonce = "yap-" + randomUUID();
    // The nonce exists ONLY in trusted role instructions. It is not a user block, file attachment, or command.
    const role = 'Synthetic text-only transport check. No tools, files, links or commands. Return this JSON only, exactly: ' +
      JSON.stringify({ status:"graded", items:[{id:"P1",scope:null,availableMarks:1,awardedMarks:1,reason:nonce}],totalAward:1,confidence:1 });
    const prepared = { unit:{marks:{children:[],schemeMaximum:1,source:"agreement"}}, maximum:1, schemeText:"P1: blue [1]", text:"blue", handwriting:null };
    const result = await run(role, { model, maxOutputBytes: 2048,
      content: [{ type: "text", text: "Synthetic grading fixture: one point for blue. Sample answer: blue. Return the requested grade." }],
      beforeSend: () => reserve(home, "admitted") }, catalog.version);
    if (result.catalog.version !== catalog.version) denied();
    const grade = runtime.validateGrade(prepared, JSON.parse(result.text));
    if (grade.finalMarks !== 1 || grade.items.length !== 1 || grade.items[0].reason !== nonce || grade.items[0].id !== "P1") denied();
    return "TEXT CHECK PASSED for " + model + " (CLI " + catalog.version + ", SHA-256 " + digest + "). " +
      "Role-only marker and bounded grade validated, no client tool call admitted, temp directory emptied. Manual isolation review still required.";
  } finally {
    // Never erase unexpected artifacts before review. No paths, contents, or CLI logs are printed.
    if ((await readdir(tmp)).length === 0) await rmdir(tmp);
  }
}

async function main() {
  const me = userInfo();
  const runtimeDir = "/run/user/" + me.uid;
  if (process.platform !== "linux" || me.username !== account || me.uid < 1000 || process.geteuid() !== me.uid ||
      process.env.HOME !== me.homedir || !process.stdin.isTTY || !process.stdout.isTTY || process.argv.length !== 2 ||
      process.env.SUDO_USER || process.env.YAPEXAM_QA_BUDGET_FILE !== undefined ||
      process.env.XDG_RUNTIME_DIR !== runtimeDir || process.env.DBUS_SESSION_BUS_ADDRESS !== "unix:path=" + runtimeDir + "/bus")
    throw new Error("guard");
  if (await realpath(me.homedir) !== me.homedir || (await lstat(me.homedir)).uid !== me.uid ||
      (await lstat(runtimeDir)).uid !== me.uid || (await lstat(runtimeDir)).mode & 0o077) denied();
  const bus = await lstat(join(runtimeDir, "bus")); if (!bus.isSocket() || bus.uid !== me.uid) denied();
  process.umask(0o077);
  const runtime = await production();
  const executable = await runtime.findAntigravityExecutable(); if (!executable) denied();
  const abort = new AbortController();
  const onSignal = () => abort.abort();
  const tty = createInterface({ input: process.stdin, output: process.stdout });
  process.once("SIGTERM", onSignal); process.once("SIGINT", onSignal); tty.on("SIGINT", onSignal);
  try { console.log(await oneTurn({ runtime, home: me.homedir, executable, signal:abort.signal,
    ask: q => tty.question(q, {signal:abort.signal}), print: s => console.log(s) })); }
  finally { tty.close(); process.off("SIGTERM", onSignal); process.off("SIGINT", onSignal); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(e => {
    // CLI error bodies, filenames and model responses are never diagnostic output.
    console.error(e.message === "guard" ? "BLOCKED: use the dedicated yapexam-acp-test desktop/keyring and its terminal; see docs/antigravity-smoke.md." :
      e.code === "EEXIST" ? "BLOCKED: this account already has a smoke receipt; do not retry." :
      e.kind === "authentication" ? "STOP: isolated CLI could not reuse its login. No retry or credential transfer." :
      "STOP: verification failed or was interrupted. No retry; review the release gate.");
    process.exitCode = 1;
  });
}
