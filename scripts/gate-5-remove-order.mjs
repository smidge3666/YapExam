// Offline Gate 5 negative control: press the real Remove button, then suspend the renderer
// at that JS boundary. If the file disappears while the slot's PDF.js worker still exists,
// main has not waited for viewer teardown. This is not a Windows file-lock test.
// Usage (prepared build): node scripts/gate-5-remove-order.mjs [scheme|question]
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const slot = process.argv[2] ?? "scheme";
assert.ok(slot === "scheme" || slot === "question", "choose the scheme or question slot");
const source = "fixtures/40-text.pdf";
const bytes = await readFile(source);
const digest = (buffer) => createHash("sha256").update(buffer).digest("hex");
const initialDigest = digest(bytes);
const profile = await mkdtemp(join(tmpdir(), "spm-gate5-remove-"));
await writeFile(join(profile, "workspace-version"), "3\n", { flag: "wx", mode: 0o600 });
const subjectId = "a".repeat(32);
const sessionId = "b".repeat(32);
const subject = join(profile, "subjects", subjectId);
const session = join(subject, "sessions", sessionId);
const copy = join(session, `${slot}.pdf`);
const checkedAt = () => Math.round(performance.now());
const exists = async (path) => access(path).then(() => true, (error) => {
  if (error.code === "ENOENT") return false;
  throw error;
});
async function until(check, name, timeoutMs = 12_000) {
  const deadline = performance.now() + timeoutMs;
  do {
    const value = await check();
    if (value) return value;
    await sleep(25);
  } while (performance.now() < deadline);
  throw new Error(`timed out: ${name}`);
}

let child;
let exited;
let socket;
try {
  await mkdir(session, { recursive: true });
  const seeded = { question: bytes, scheme: Buffer.concat([bytes, Buffer.from("\n")]) };
  const metadata = {};
  for (const name of ["question", "scheme"]) {
    const fileName = `${name}.pdf`;
    await writeFile(join(session, fileName), seeded[name]);
    metadata[`${name}Pdf`] = { fileName, bytes: seeded[name].length, sha256: digest(seeded[name]) };
  }
  const createdAt = new Date().toISOString();
  await writeFile(join(subject, "subject.json"), JSON.stringify({
    version: 1, id: subjectId, name: "Gate 5 local fixture", createdAt,
    settings: { schemaId: null, customModels: [], roleOverrides: {} }, sessionCount: 1,
  }));
  await writeFile(join(session, "session.json"), JSON.stringify({
    version: 1, id: sessionId, subjectId, name: "Gate 5 local session", createdAt, ...metadata,
    pairing: "unknown", pairingNote: null, pageRanges: { question: null, scheme: null },
  }));
  const portProbe = createServer();
  portProbe.listen(0, "127.0.0.1");
  await once(portProbe, "listening");
  const port = portProbe.address().port;
  await new Promise((resolve, reject) => portProbe.close((error) => error ? reject(error) : resolve()));
  child = spawn("node_modules/electron/dist/electron", [
    "out/main/index.mjs", ...(process.env.YAPEXAM_TEST_HEADLESS === "1" ? ["--ozone-platform=headless", "--disable-gpu", "--ozone-override-screen-size=1920,1080"] : []), `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`,
  ], { env: { ...process.env, NODE_ENV: "production" }, stdio: "ignore" });
  exited = once(child, "exit");
  const targets = async () => (await fetch(`http://127.0.0.1:${port}/json/list`, {
    signal: AbortSignal.timeout(2_000),
  })).json();
  const workers = async () => (await targets()).filter((target) => target.type === "worker").map((target) => target.id);
  const page = await until(async () => {
    try { return (await targets()).find((target) => target.type === "page"); } catch { return null; }
  }, "the app's CDP target");
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let seq = 0;
  let pausedAt = null;
  const pending = new Map();
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === "Debugger.paused") pausedAt = checkedAt();
    const task = pending.get(message.id);
    if (!task) return;
    pending.delete(message.id);
    clearTimeout(task.timer);
    if (message.error) task.reject(new Error(message.error.message));
    else task.resolve(message.result);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 10_000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evalInApp = async (expression) => {
    const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  await send("Debugger.enable");
  await until(() => evalInApp(`Boolean(document.querySelector('.session-entry'))`), "session list");
  await evalInApp(`document.querySelector('.session-entry').click()`);
  await until(() => evalInApp(`Boolean(document.querySelector('.pdf-pane canvas'))`), "question canvas");
  if (slot === "scheme") {
    await evalInApp(`document.querySelector('#session-tab-scheme').click()`);
    await until(() => evalInApp(`Boolean(document.querySelector('.scheme-pane canvas'))`), "scheme canvas");
  }
  const selector = slot === "scheme" ? ".scheme-pane canvas" : ".pdf-pane:not(.scheme-pane) canvas";
  const buttonExpr = `[...document.querySelectorAll('.analysis-panel button')].find(b => /^Remove:/i.test(b.getAttribute('aria-label') ?? '') && ${slot === "scheme" ? "!/question/i" : "/question/i"}.test(b.getAttribute('aria-label') ?? ''))`;
  assert.equal(await evalInApp(`Boolean(${buttonExpr})`), true, "target Remove button is present");
  assert.equal(await evalInApp(`Boolean(document.querySelector(${JSON.stringify(selector)}))`), true,
    "the target viewer must be painted immediately before the click");
  const beforeWorkers = await workers();
  assert.ok(beforeWorkers.length >= (slot === "scheme" ? 2 : 1), "PDF.js workers must actually be live");
  assert.equal(await exists(copy), true, "the session copy exists before click");
  // While the renderer is paused it cannot consume the pending Remove result and unmount.
  const click = evalInApp(`(() => {
    const button = ${buttonExpr};
    button.click();
    const paintedAfterClick = Boolean(document.querySelector(${JSON.stringify(selector)}));
    debugger;
    return paintedAfterClick;
  })()`);
  // Attach a handler while the CDP evaluation is suspended so errors cannot be unhandled.
  void click.catch(() => {});
  await until(() => pausedAt, "renderer paused immediately after Remove click");
  const observationEnd = Date.now() + 1_000;
  while (Date.now() < observationEnd && await exists(copy)) await sleep(20);
  const absentDuringPause = !await exists(copy);
  const observedAt = checkedAt();
  const stillPresentWorkers = (await workers()).filter((worker) => beforeWorkers.includes(worker));
  await send("Debugger.resume");
  const paintedAfterClick = await click;
  await until(async () => !await exists(copy), "copied PDF removed on this Linux host");
  await until(() => evalInApp(`!Boolean(${buttonExpr})`), "Remove action clears after session refresh");
  const paintedAfterRefresh = await evalInApp(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
  const other = slot === "scheme" ? "question" : "scheme";
  const otherUnchanged = digest(await readFile(join(session, `${other}.pdf`))) === digest(seeded[other]);
  const originalUnchanged = digest(await readFile(source)) === initialDigest;
  console.log(JSON.stringify({ slot, absentDuringPause, observedMsAfterPause: observedAt - pausedAt,
    workersBeforeClick: beforeWorkers.length, sameWorkersAtObservation: stillPresentWorkers.length,
    paintedAfterClick, paintedAfterRefresh, copyRemovedAfterResume: !await exists(copy),
    otherUnchanged, originalUnchanged }, null, 2));
  assert.equal(otherUnchanged && originalUnchanged, true, "only the targeted session copy may be removed");
  assert.equal(absentDuringPause && stillPresentWorkers.length === beforeWorkers.length, false,
    "session copy was removed before the renderer could close its still-live viewer");
} finally {
  socket?.close();
  if (child) {
    child.kill("SIGKILL");
    await exited.catch(() => {});
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 120 });
}
