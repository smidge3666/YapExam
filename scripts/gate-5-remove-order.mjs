// Offline Gate 5 negative control: press the real Remove button, then suspend the renderer
// at that JS boundary. If the file disappears while the slot's PDF.js worker still exists,
// main has not waited for viewer teardown. This is not a Windows file-lock test.
// Usage (prepared build): node scripts/gate-5-remove-order.mjs [scheme|question]
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { access, readFile } from "node:fs/promises";
import { withTestElectron, eventually } from "./test-electron.mjs";
import { seedPdfSubject, withPage } from "./smoke/harness.mjs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const slot = process.argv[2] ?? "scheme";
assert.ok(slot === "scheme" || slot === "question", "choose the scheme or question slot");
const source = "fixtures/40-text.pdf";
const bytes = await readFile(source);
const digest = (buffer) => createHash("sha256").update(buffer).digest("hex");
const initialDigest = digest(bytes);
const subjectId = "a".repeat(32);
const sessionId = "b".repeat(32);
const checkedAt = () => Math.round(performance.now());
const exists = async (path) => access(path).then(() => true, (error) => {
  if (error.code === "ENOENT") return false;
  throw error;
});
const seeded = { question: bytes, scheme: Buffer.concat([bytes, Buffer.from("\n")]) };
await withTestElectron("spm-gate5-remove-", async (profile, launch) => {
  await seedPdfSubject(profile, subjectId, "Gate 5 local fixture", [
    { id: sessionId, name: "Gate 5 local session", ...seeded, pageRanges: { question: null, scheme: null } },
  ]);
  const session = join(profile, "subjects", subjectId, "sessions", sessionId);
  await withPage(launch, page => verify(session, page));
});

async function verify(session, { send, evaluate: evalInApp, workers, listeners }) {
  const copy = join(session, `${slot}.pdf`);
  let pausedAt = null;
  listeners.add(message => {
    if (message.method === "Debugger.paused") pausedAt = checkedAt();
  });
  await send("Debugger.enable");
  await eventually(() => evalInApp(`Boolean(document.querySelector('.session-entry'))`), "session list");
  await evalInApp(`document.querySelector('.session-entry').click()`);
  await eventually(() => evalInApp(`Boolean(document.querySelector('.pdf-pane canvas'))`), "question canvas");
  if (slot === "scheme") {
    await evalInApp(`document.querySelector('#session-tab-scheme').click()`);
    await eventually(() => evalInApp(`Boolean(document.querySelector('.scheme-pane canvas'))`), "scheme canvas");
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
  await eventually(() => pausedAt, "renderer paused immediately after Remove click");
  const observationEnd = Date.now() + 1_000;
  while (Date.now() < observationEnd && await exists(copy)) await sleep(20);
  const absentDuringPause = !await exists(copy);
  const observedAt = checkedAt();
  const stillPresentWorkers = (await workers()).filter((worker) => beforeWorkers.includes(worker));
  await send("Debugger.resume");
  const paintedAfterClick = await click;
  await eventually(async () => !await exists(copy), "copied PDF removed on this Linux host");
  await eventually(() => evalInApp(`!Boolean(${buttonExpr})`), "Remove action clears after session refresh");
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
}
