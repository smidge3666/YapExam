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
import { readFile, access } from "node:fs/promises";
import { withTestElectron, openSessionByName, eventually } from "./test-electron.mjs";
import { createChecker, seedPdfSubject, withPage } from "./smoke/harness.mjs";
import { join } from "node:path";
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

const { results, check } = createChecker();

async function waitForRemoval(path) {
  return eventually(() => access(path).then(() => false, error => {
    if (error.code === "ENOENT") return true;
    throw error;
  }), "fixture removal");
}

async function run(userData, launch) {
  const seed = (subjectId, subject, id, name, question) =>
    seedPdfSubject(userData, subjectId, subject, [{ id, name, question }]);
  await seed(ids.paper, "Paper", ids.paperSession, "Set 1", realPaper);
  await seed(ids.missing, "Missing", ids.missingSession, "Missing PDF", null);
  await seed(ids.corrupt, "Corrupt", ids.corruptSession, "Corrupt PDF", Buffer.from("%PDF-1.7\nthis is not a valid document\n%%EOF\n"));
  await seed(ids.deletable, "Deletable session", ids.deletableSession, "Delete session fixture", "fixtures/40-text.pdf");
  await seed(ids.deletableSubject, "Deletable subject", ids.deletableSubjectSession, "Delete subject fixture", "fixtures/40-text.pdf");
  await withPage(launch, page => verify(userData, page), { commandTimeout: 30_000 });
}

async function verify(userData, { send, evaluate, listeners }) {
  const consoleErrors = [];
  listeners.add(message => {
    if (message.method === "Log.entryAdded" && message.params.entry.level === "error") consoleErrors.push(message.params.entry.text);
  });
  const workerCount = async () => (await send("Target.getTargets")).targetInfos.filter((target) => target.type === "worker").length;

  await send("Log.enable").catch(() => undefined);
  await eventually(() => evaluate("!!document.querySelector('.session-entry')"), "session list");

  // --- Gate 1: real worker, local assets, page render ---------------------
  // Home can still be rendering cover thumbnails when the session list appears.
  await eventually(async () => await workerCount() === 0, "idle PDF workers before opening paper");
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
  const clickSession = async (session) => {
    const opened = await evaluate(openSessionByName(session));
    await sleep(1600);
    const state = await evaluate(`({ viewer: Boolean(document.querySelector(".pdf-viewer")), toasts: [...document.querySelectorAll(".toast")].map((item) => item.textContent) })`);
    return { ...opened, ...state };
  };

  const beforeSessionDelete = await clickSession("Delete session fixture");
  const deleteClick = `[...document.querySelectorAll(".page-bar button")].find(button => button.textContent?.trim() === "Delete session").click()`;
  const deleteDialog = ".analysis-departure-dialog";
  await evaluate("document.querySelector('.paper-session-menu-toggle').click()");
  await evaluate(deleteClick);
  await eventually(() => evaluate(`!!document.querySelector('${deleteDialog}')`), "deletion confirmation");
  check("delete session requires explicit confirmation", await evaluate(`Boolean(document.querySelector('${deleteDialog}')) && Boolean(document.querySelector('.pdf-viewer'))`));
  await evaluate(`document.querySelector('${deleteDialog} .secondary-button').click()`);
  check("cancel leaves the session and PDF viewer intact", await evaluate(`!document.querySelector('${deleteDialog}') && Boolean(document.querySelector('.pdf-viewer'))`));
  await evaluate("document.querySelector('.paper-session-menu-toggle').click()");
  await evaluate(deleteClick);
  await eventually(() => evaluate(`!!document.querySelector('${deleteDialog}')`), "deletion confirmation");
  await evaluate(`document.querySelector('${deleteDialog} .danger-link').click()`);
  await eventually(() => evaluate("!document.querySelector('.pdf-viewer')"), "deleted session viewer unmounted");
  check("deleting the open session closes the viewer", !beforeSessionDelete.error && beforeSessionDelete.viewer && !(await evaluate("Boolean(document.querySelector('.pdf-viewer'))")));
  check(
    "deleting the open session removes the folder",
    await waitForRemoval(join(userData, "subjects", ids.deletable, "sessions", ids.deletableSession)),
    "folder removal polled after the button click",
  );

  const beforeSubjectDelete = await clickSession("Delete subject fixture");
  const deletedSubject = await evaluate(`(async () => { [...document.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Close")?.click(); await new Promise((resolve) => setTimeout(resolve, 300)); return window.harness["subject:delete"]({ subjectId: ${JSON.stringify(ids.deletableSubject)} }); })()`);
  check("closing the subject session before deletion releases the viewer", !beforeSubjectDelete.error && beforeSubjectDelete.viewer && !(await evaluate("Boolean(document.querySelector('.pdf-viewer'))")));
  check("deleting the subject removes the folder", deletedSubject?.ok && await waitForRemoval(join(userData, "subjects", ids.deletableSubject)), "filesystem removal checked after main IPC");

  await clickSession("Missing PDF");
  await sleep(1200);
  const missingToasts = await evaluate(`[...document.querySelectorAll(".toast")].filter((item) => item.textContent.includes("Question paper error")).length`);
  await clickSession("Corrupt PDF");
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
