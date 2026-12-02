// Phase 2 end-to-end verification against the real production build.
//
// Merges the former gate1-pdf.mjs and test-phase2-integration.mjs probes into a
// single Electron/CDP harness so there is one boot path, one fixture setup, and
// one place to read Phase 2 assertions.
//
// Covers:
//   Gate 1 — worker is a real worker target, local cMap/font/wasm load and
//            compile, page 1 renders, question:// answers HTTP Range, and the
//            main JSONL log records it.
//   Gate 4 — session click mounts the viewer, deleting the open session or its
//            subject closes the viewer before removal, and a missing or corrupt
//            PDF produces exactly one toast and one error log line per cause.
//
// Usage: npm run fixtures && node scripts/test-phase2.mjs ["path/to/real-paper.pdf"]
import { mkdir, copyFile, writeFile, readFile, access, stat } from "node:fs/promises";
import { withTestElectron } from "./test-electron.mjs";
import { join } from "node:path";
import { createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

const realPaper = process.argv[2] ?? "fixtures/40-text.pdf";
const ids = {
  paper: "1".repeat(32),
  paperSession: "2".repeat(32),
  missing: "3".repeat(32),
  missingSession: "4".repeat(32),
  corrupt: "5".repeat(32),
  corruptSession: "6".repeat(32),
  deletable: "7".repeat(32),
  deletableSession: "8".repeat(32),
  deletableSubject: "9".repeat(32),
  deletableSubjectSession: "a".repeat(32),
};

async function seedSubject(userData, subjectId, subjectName, sessionId, sessionName, pdf) {
  const dir = join(userData, "subjects", subjectId, "sessions", sessionId);
  await mkdir(dir, { recursive: true });
  await writeFile(join(userData, "subjects", subjectId, "subject.json"), JSON.stringify({
    version: 1, id: subjectId, name: subjectName, createdAt: new Date().toISOString(),
    settings: { medium: "BM", schemaId: null, customModels: [] }, sessionCount: 1,
  }));
  await writeFile(join(dir, "session.json"), JSON.stringify({
    version: 1, id: sessionId, subjectId, name: sessionName, createdAt: new Date().toISOString(),
    questionPdf: { fileName: "question.pdf", bytes: 1, sha256: "0".repeat(64) },
    schemePdf: null, pairing: "unknown", pairingNote: null,
  }));
  if (pdf === "corrupt") await writeFile(join(dir, "question.pdf"), "%PDF-1.7\nthis is not a valid document\n%%EOF\n");
  else if (pdf) await copyFile(pdf, join(dir, "question.pdf"));
  return dir;
}

/**
 * Open one session through the CURRENT shell (v4.17 sidebar).
 *
 * The old tree toggle and `.session-row` no longer exist: sessions now render as
 * `.session-entry` in one sidebar list, so a session is opened by its visible
 * name. Returning a reason instead of silently doing nothing keeps a missing
 * entry visible as a failed check rather than a mysterious timeout.
 */
const openSessionByName = (name) => `(async () => {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const find = () => [...document.querySelectorAll(".session-entry")].find((node) => node.textContent?.includes(${JSON.stringify(name)}));
  // The list loads asynchronously from the subject list, so WAIT for the entry
  // instead of assuming it is present on the first frame. Clicking too early
  // silently did nothing and the failure then looked like a render timeout.
  const deadline = performance.now() + 15000;
  let entry = find();
  while (!entry && performance.now() < deadline) { await sleep(100); entry = find(); }
  if (!entry) {
    return { error: "session entry not found after 15 s: " + ${JSON.stringify(name)}, entries: [...document.querySelectorAll(".session-entry")].map((node) => node.textContent?.trim()) };
  }
  entry.click();
  await sleep(300);
  return { clicked: true };
})()`;

/**
 * Poll until a path is gone, with a bound.
 *
 * A fixed sleep made this check flaky in the wrong direction: deletion is
 * correct but involves closing the session Harness and refreshing the subject
 * list, which can exceed any single guessed delay. Polling asserts the outcome
 * ("the folder is removed") instead of asserting that it happens within one
 * arbitrary number of milliseconds.
 */
async function waitForRemoval(path, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const present = await access(path).then(() => true).catch(() => false);
    if (!present) return true;
    await sleep(150);
  }
  return false;
}

const results = [];
const check = (name, pass, detail = "") => {
  results.push({ name, pass: Boolean(pass) });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
};

async function run(userData, launch) {
  await seedSubject(userData, ids.paper, "Paper", ids.paperSession, "Set 1", realPaper);
  await seedSubject(userData, ids.missing, "Missing", ids.missingSession, "Missing PDF", null);
  await seedSubject(userData, ids.corrupt, "Corrupt", ids.corruptSession, "Corrupt PDF", "corrupt");
  await seedSubject(userData, ids.deletable, "Deletable session", ids.deletableSession, "Delete session fixture", "fixtures/40-text.pdf");
  await seedSubject(userData, ids.deletableSubject, "Deletable subject", ids.deletableSubjectSession, "Delete subject fixture", "fixtures/40-text.pdf");
  const port = await new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
  const electron = launch(port, ["ignore", "pipe", "pipe"]);
  let exited = false;
  let processLog = "";
  electron.once("close", () => { exited = true; });
  electron.stdout.on("data", (data) => { processLog += data; });
  electron.stderr.on("data", (data) => { processLog += data; });
  let page = null;
  for (let attempt = 0; attempt < 200 && !exited; attempt++) {
    try {
      const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json());
      page = targets.find((target) => target.type === "page" && target.webSocketDebuggerUrl);
      if (page) break;
    } catch {}
    await sleep(150);
  }
  if (!page) throw new Error(`No CDP page target. ${processLog.slice(-800)}`);

  const { default: WebSocket } = await import("ws");
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); });

  let id = 0;
  const pending = new Map();
  const consoleErrors = [];
  socket.on("message", (raw) => {
    const message = JSON.parse(raw.toString());
    if (message.id && pending.has(message.id)) {
      const item = pending.get(message.id);
      pending.delete(message.id);
      message.error ? item.reject(new Error(message.error.message)) : item.resolve(message.result);
    }
    if (message.method === "Log.entryAdded" && message.params.entry.level === "error") consoleErrors.push(message.params.entry.text);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const messageId = ++id;
    pending.set(messageId, { resolve, reject });
    socket.send(JSON.stringify({ id: messageId, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? "evaluation failed");
    return result.result?.value;
  };
  const workerCount = async () => (await send("Target.getTargets")).targetInfos.filter((target) => target.type === "worker").length;

  await send("Runtime.enable");
  await send("Log.enable").catch(() => undefined);
  await sleep(1300);

  // --- Gate 1: real worker, local assets, page render ---------------------
  const workersBefore = await workerCount();
  const openerResult = await evaluate(openSessionByName("Set 1"));
  const opened = await evaluate(`(async () => {
    const started = performance.now();
    const deadline = started + 20000;
    let painted = 0;
    let canvas = null;
    while (performance.now() < deadline) {
      canvas = document.querySelector(".pdf-toolbar") ? document.querySelector(".pdf-scroll canvas") : null;
      if (canvas && canvas.width > 1) {
        const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, Math.min(canvas.height, 40)).data;
        painted = 0;
        for (let index = 3; index < data.length; index += 4 * 31) if (data[index] > 0) painted += 1;
        if (painted > 5) break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    const scroll = document.querySelector(".pdf-scroll");
    return {
      firstPageMs: Math.round(performance.now() - started),
      canvas: Boolean(canvas),
      width: canvas?.width ?? 0,
      height: canvas?.height ?? 0,
      painted,
      pages: document.querySelectorAll(".pdf-page").length,
      diag: {
        viewer: Boolean(document.querySelector(".pdf-viewer")),
        scrollW: scroll ? Math.round(scroll.getBoundingClientRect().width) : null,
        scrollH: scroll ? Math.round(scroll.getBoundingClientRect().height) : null,
        canvasCount: document.querySelectorAll(".pdf-scroll canvas").length,
        mainW: Math.round(document.querySelector(".main-content")?.getBoundingClientRect().width ?? -1),
        shellCols: getComputedStyle(document.querySelector(".app-shell")).gridTemplateColumns,
        innerW: window.innerWidth,
      },
    };
  })()`);
  const workersAfter = await workerCount();

  check("session entry is reachable in the shell", !openerResult?.error, openerResult?.error ?? "clicked");
  check("session click mounts the viewer", opened.canvas);
  check("page 1 renders real ink", opened.painted > 5, `${opened.width}x${opened.height}, first page ${opened.firstPageMs} ms, ${opened.pages} pages, diag ${JSON.stringify(opened.diag)}`);
  check("PDF.js worker is a real worker target", workersBefore === 0 && workersAfter === 1, `${workersBefore} before, ${workersAfter} after`);

  const assets = await evaluate(`(async () => {
    const result = {};
    for (const [name, path] of [["cmap", "pdf-assets/cmaps/UniJIS-UCS2-H.bcmap"], ["font", "pdf-assets/standard_fonts/FoxitSerif.pfb"], ["wasm", "pdf-assets/wasm/openjpeg.wasm"]]) {
      try {
        const response = await fetch(new URL(path, document.baseURI));
        const body = await response.arrayBuffer();
        result[name] = { status: response.status, bytes: body.byteLength };
      } catch (error) { result[name] = { error: String(error) }; }
    }
    try {
      const response = await fetch(new URL("pdf-assets/wasm/openjpeg.wasm", document.baseURI));
      result.wasmCompiled = Boolean(await WebAssembly.compile(await response.arrayBuffer()));
    } catch (error) { result.wasmCompiled = String(error); }
    return result;
  })()`);
  check("local cMap loads", assets.cmap?.status === 200 && assets.cmap.bytes > 0, `${assets.cmap?.bytes} bytes`);
  check("local standard font loads", assets.font?.status === 200 && assets.font.bytes > 0, `${assets.font?.bytes} bytes`);
  check("local wasm loads and compiles", assets.wasm?.status === 200 && assets.wasmCompiled === true, `${assets.wasm?.bytes} bytes`);

  const range = await evaluate(`(async () => {
    try {
      const response = await fetch("question://id-${ids.paper}/${ids.paperSession}?slot=question", { headers: { Range: "bytes=0-65535" } });
      const body = await response.arrayBuffer();
      return { status: response.status, length: body.byteLength, contentRange: response.headers.get("content-range"), acceptRanges: response.headers.get("accept-ranges") };
    } catch (error) { return { error: String(error) }; }
  })()`);
  check("question:// answers HTTP Range", range.status === 206 && range.acceptRanges === "bytes", `${range.contentRange}`);

  // --- Gate 4: deletion order and error taxonomy -------------------------
  const clickSession = async (subject, session) => {
    const opened = await evaluate(openSessionByName(session));
    await sleep(1600);
    const state = await evaluate(`({ viewer: Boolean(document.querySelector(".pdf-viewer")), toasts: [...document.querySelectorAll(".toast")].map((item) => item.textContent) })`);
    return { ...opened, ...state };
  };

  const beforeSessionDelete = await clickSession("Deletable session", "Delete session fixture");
  await evaluate(`(async () => { [...document.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Delete session")?.click(); await new Promise((resolve) => setTimeout(resolve, 700)); })()`);
  check("deleting the open session closes the viewer", !beforeSessionDelete.error && beforeSessionDelete.viewer && !(await evaluate("Boolean(document.querySelector('.pdf-viewer'))")));
  check(
    "deleting the open session removes the folder",
    await waitForRemoval(join(userData, "subjects", ids.deletable, "sessions", ids.deletableSession)),
    "folder removal polled after the button click",
  );

  const beforeSubjectDelete = await clickSession("Deletable subject", "Delete subject fixture");
  const deletedSubject = await evaluate(`(async () => { [...document.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Close")?.click(); await new Promise((resolve) => setTimeout(resolve, 300)); return window.harness["subject:delete"]({ subjectId: ${JSON.stringify(ids.deletableSubject)} }); })()`);
  check("closing the subject session before deletion releases the viewer", !beforeSubjectDelete.error && beforeSubjectDelete.viewer && !(await evaluate("Boolean(document.querySelector('.pdf-viewer'))")));
  check("deleting the subject removes the folder", deletedSubject?.ok && await waitForRemoval(join(userData, "subjects", ids.deletableSubject)), "filesystem removal checked after main IPC");

  await clickSession("Missing", "Missing PDF");
  await sleep(1200);
  const missingToasts = await evaluate(`[...document.querySelectorAll(".toast")].filter((item) => item.textContent.includes("Question paper error")).length`);
  await clickSession("Corrupt", "Corrupt PDF");
  await sleep(1200);
  const corruptToasts = await evaluate(`[...document.querySelectorAll(".toast")].filter((item) => item.textContent.includes("Question paper error")).length`);
  check("missing PDF shows one toast", missingToasts === 1, String(missingToasts));
  check("corrupt PDF shows one toast", corruptToasts === 2, `${corruptToasts} total error toasts`);

  const mainLog = await readFile(join(userData, "logs", "main.log"), "utf8").catch(() => "");
  const count = (needle) => mainLog.split("\n").filter((line) => line.includes(needle)).length;
  check("missing PDF logs one error line", count('"scope":"pdf.render.missing_file"') === 1, `${count('"scope":"pdf.render.missing_file"')} line(s)`);
  check("corrupt PDF logs one error line", count('"scope":"pdf.render.invalid_pdf"') === 1, `${count('"scope":"pdf.render.invalid_pdf"')} line(s)`);
  check("range request logged to JSONL", count('"scope":"pdf.range"') >= 1, `${count('"scope":"pdf.range"')} line(s)`);
  const unexpectedConsoleErrors = consoleErrors.filter((text) => !/404|Failed to load resource/.test(text));
  check("no unexpected renderer console errors", unexpectedConsoleErrors.length === 0, unexpectedConsoleErrors.slice(0, 2).join(" | "));

  socket.close();
}

try {
  await withTestElectron("spm-phase2-", run);
} catch (error) {
  check("phase 2 verification and cleanup completed", false, String(error));
}

const failed = results.filter((result) => !result.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length > 0) {
  console.log("FAILED:", failed.map((item) => item.name).join(", "));
  process.exitCode = 1;
}
