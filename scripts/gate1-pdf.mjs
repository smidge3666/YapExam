// Gate 1 probe (spec §23 Phase 2, spec §8 "highest-risk component").
//
// Boots the real app in dev or production mode with a real paper PDF already
// installed as a session, opens the session through the UI, and measures:
//   (a) the PDF.js worker loads as a real worker target (not a fake worker)
//   (b) cMaps / standard fonts / wasm are served locally (no CDN requests)
//   (c) page 1 renders real ink, and how long that took
//   plus whether the question:// handler receives HTTP Range requests.
//
// Usage: node scripts/gate1-pdf.mjs [dev|prod] ["paper-pdfs/<file>.pdf"]
import { spawn } from "node:child_process";
import { mkdtemp, rm, mkdir, copyFile, writeFile, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

const mode = process.argv[2] ?? "prod";
const source = process.argv[3] ?? "paper-pdfs/2026 Selangor Biologi K2 Set 1.pdf";
const subjectId = "a".repeat(32);
const sessionId = "b".repeat(32);
const userData = await mkdtemp(join(tmpdir(), `spm-gate1-${mode}-`));
const port = await new Promise((resolve, reject) => {
  const server = createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    server.close(() => resolve(address.port));
  });
});

const sessionPath = join(userData, "subjects", subjectId, "sessions", sessionId);
await mkdir(sessionPath, { recursive: true });
await copyFile(source, join(sessionPath, "question.pdf"));
const bytes = (await stat(join(sessionPath, "question.pdf"))).size;
await writeFile(join(userData, "subjects", subjectId, "subject.json"), JSON.stringify({
  version: 1, id: subjectId, name: "Gate 1", createdAt: new Date().toISOString(),
  settings: { medium: "BM", schemaId: null, customModels: [] }, sessionCount: 1,
}));
await writeFile(join(sessionPath, "session.json"), JSON.stringify({
  version: 1, id: sessionId, subjectId, name: "Gate 1", createdAt: new Date().toISOString(),
  questionPdf: { fileName: "question.pdf", bytes, sha256: "0".repeat(64) },
  schemePdf: null, pairing: "unknown", pairingNote: null,
}));

const args = mode === "dev"
  ? ["node_modules/electron-vite/bin/electron-vite.js", "dev", "--remoteDebuggingPort", String(port), "--", `--user-data-dir=${userData}`]
  : ["out/main/index.mjs", `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`];
const electron = spawn(mode === "dev" ? process.execPath : "node_modules/electron/dist/electron", args, {
  env: { ...process.env, NODE_ENV: mode === "dev" ? "development" : "production" },
  stdio: ["ignore", "pipe", "pipe"],
  // Own process group: dev mode spawns vite + electron, and killing only the
  // launcher would leave the dev server holding port 5173.
  detached: true,
});
let processLog = "";
electron.stdout.on("data", (data) => { processLog += data; });
electron.stderr.on("data", (data) => { processLog += data; });

const cleanup = async () => {
  try { process.kill(-electron.pid, "SIGKILL"); } catch { electron.kill("SIGKILL"); }
  await sleep(300);
  await rm(userData, { recursive: true, force: true });
};

try {
  let page = null;
  for (let attempt = 0; attempt < 200; attempt++) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await response.json();
      page = targets.find((item) => item.type === "page" && item.webSocketDebuggerUrl);
      if (page) break;
    } catch {}
    await sleep(150);
  }
  if (!page) throw new Error(`No CDP page target. ${processLog.slice(-1200)}`);

  const { default: WebSocket } = await import("ws");
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.once("open", resolve); socket.once("error", reject); });

  let id = 0;
  const pending = new Map();
  const consoleEvents = [];
  socket.on("message", (raw) => {
    const message = JSON.parse(raw.toString());
    if (message.id && pending.has(message.id)) {
      const item = pending.get(message.id);
      pending.delete(message.id);
      message.error ? item.reject(new Error(message.error.message)) : item.resolve(message.result);
    }
    if (message.method === "Log.entryAdded") consoleEvents.push({ source: message.params.entry.source, level: message.params.entry.level, text: message.params.entry.text });
    if (message.method === "Runtime.exceptionThrown") consoleEvents.push({ source: "exception", level: "error", text: message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text });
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

  await send("Runtime.enable");
  await send("Log.enable").catch(() => undefined);
  await send("Target.setDiscoverTargets", { discover: true }).catch(() => undefined);
  await sleep(1500);

  // Worker targets present before any PDF is opened. Comparing this with the
  // count after opening proves the PDF.js worker is a real OS/browser worker
  // thread, not PDF.js's main-thread "fake worker" fallback.
  const targetsBefore = await send("Target.getTargets").catch(() => ({ targetInfos: [] }));
  const workersBefore = targetsBefore.targetInfos.filter((target) => target.type === "worker");

  // (c) Open the session through the real UI, then wait for actual ink.
  const viewer = await evaluate(`(async () => {
    const started = performance.now();
    const click = (text, filter) => [...document.querySelectorAll("button")].find((button) => button.textContent?.includes(text) && (!filter || filter(button)));
    click("Gate 1", (button) => button.className.includes("tree-row"))?.click();
    await new Promise((resolve) => setTimeout(resolve, 250));
    click("Sessions")?.click();
    await new Promise((resolve) => setTimeout(resolve, 250));
    click("Gate 1", (button) => button.className.includes("session-row"))?.click();
    const deadline = started + 15000;
    let ink = null;
    let canvas = null;
    while (performance.now() < deadline) {
      canvas = document.querySelector(".pdf-page canvas");
      if (canvas && canvas.width > 1) {
        const context = canvas.getContext("2d");
        const sample = context.getImageData(0, 0, canvas.width, canvas.height).data;
        let painted = 0;
        for (let index = 3; index < sample.length; index += 4 * 97) if (sample[index] > 0) painted += 1;
        if (painted > 10) { ink = painted; break; }
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return {
      firstPageMs: Math.round(performance.now() - started),
      canvas: Boolean(canvas),
      pages: document.querySelectorAll(".pdf-page").length,
      width: canvas?.width ?? 0,
      height: canvas?.height ?? 0,
      paintedSamples: ink,
      indicator: document.querySelector(".pdf-toolbar")?.textContent ?? null,
    };
  })()`);

  // (a) A real worker target is exposed by Chromium's Target domain. A fake
  // worker fallback would not produce this worker target.
  const targets = await send("Target.getTargets").catch(() => ({ targetInfos: [] }));
  const workerTargets = targets.targetInfos
    .filter((target) => target.type === "worker" || target.type === "shared_worker" || target.type === "service_worker")
    .map((target) => ({ type: target.type, url: target.url }));

  const workersAfter = targets.targetInfos.filter((target) => target.type === "worker");
  const workerEvidence = {
    before: workersBefore.length,
    after: workersAfter.length,
    newWorkers: workersAfter.length - workersBefore.length,
    targets: workersAfter.map((target) => ({ type: target.type, title: target.title, url: target.url })),
  };

  const assets = await evaluate(`(async () => {
    const results = {};
    for (const [name, path] of [["cmap", "pdf-assets/cmaps/UniJIS-UCS2-H.bcmap"], ["font", "pdf-assets/standard_fonts/FoxitSerif.pfb"], ["wasm", "pdf-assets/wasm/openjpeg.wasm"]]) {
      try { const response = await fetch(new URL(path, document.baseURI)); const body = await response.arrayBuffer(); results[name] = { status: response.status, bytes: body.byteLength, url: response.url }; }
      catch (error) { results[name] = { error: String(error) }; }
    }
    return results;
  })()`);

  const wasm = await evaluate(`(async () => {
    try { const response = await fetch(new URL("pdf-assets/wasm/openjpeg.wasm", document.baseURI)); const bytes = await response.arrayBuffer(); const module = await WebAssembly.compile(bytes); return { status: response.status, bytes: bytes.byteLength, compiled: Boolean(module) }; }
    catch (error) { return { error: String(error) }; }
  })()`);

  // (b) Local asset fetches and any remote (CDN) attempts.
  const network = await evaluate(`(() => {
    const entries = performance.getEntriesByType("resource").map((entry) => entry.name);
    return {
      worker: entries.filter((name) => name.includes("pdf.worker")),
      assets: entries.filter((name) => name.includes("pdf-assets")).slice(0, 6),
      assetsCount: entries.filter((name) => name.includes("pdf-assets")).length,
      remote: entries.filter((name) => /^https?:\\/\\//.test(name) && !name.startsWith("http://localhost") && !name.startsWith("http://127.0.0.1")),
    };
  })()`);

  // Range support, measured directly against the handler.
  const range = await evaluate(`(async () => {
    try {
      const response = await fetch("question://id-${subjectId}/${sessionId}?slot=question", { headers: { Range: "bytes=0-65535" } });
      const body = await response.arrayBuffer();
      return { status: response.status, length: body.byteLength, contentRange: response.headers.get("content-range"), acceptRanges: response.headers.get("accept-ranges") };
    } catch (error) { return { error: String(error) }; }
  })()`);

  await sleep(400);
  const mainLog = await readFile(join(userData, "logs", "main.log"), "utf8").catch(() => "");
  const lines = mainLog.split("\n").filter(Boolean);
  const rangeLines = lines.filter((line) => line.includes('"scope":"pdf.range"'));
  const requestLines = lines.filter((line) => line.includes('"scope":"pdf.request"'));

  console.log(JSON.stringify({
    mode, source, pdfBytes: bytes,
    viewer, range,
    workerTargets, workerEvidence, assets, wasm,
    network,
    protocolRequests: requestLines.length,
    rangeRequests: rangeLines.length,
    rangeSample: rangeLines[0] ?? null,
    consoleErrors: consoleEvents.filter((event) => event.level === "error"),
  }, null, 2));
  socket.close();
} catch (error) {
  console.log(JSON.stringify({ mode, failed: String(error), processLog: processLog.slice(-1500) }, null, 2));
  process.exitCode = 1;
} finally {
  await cleanup();
}
