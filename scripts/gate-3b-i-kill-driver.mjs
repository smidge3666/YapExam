// Reproducible product-path kill driver for Gate 3b-i (review round 2, finding 4).
//
// The reviewer could not independently verify the reported kills because no replay command
// was supplied. This is that command. It drives the BUILT app (out/main/index.mjs) against a
// loopback OpenAI-compatible endpoint, kills it with SIGKILL at a chosen point, reopens the
// same userData and resumes, then prints the endpoint's own call counts.
//
//   0 paid model calls. Nothing leaves localhost.
//
// Usage:
//   node scripts/gate-3b-i-kill-driver.mjs mid-call --pages 1-10
//   node scripts/gate-3b-i-kill-driver.mjs between-pages --pages 1-10
//   node scripts/gate-3b-i-kill-driver.mjs two-lane --pages 1-2
//   node scripts/gate-3b-i-kill-driver.mjs --two-lane-departure
//   node scripts/gate-3b-i-kill-driver.mjs --offline-lifecycle  # includes UI Stop/Resume and teardown
//
// `mid-call`       the final question page is held while the other lane drains: exactly one
//                  provider request is in flight at the kill, and only it may be sent again.
// `between-pages`  both first pages commit; PNG encoding gates the next requests before any
//                  model send, so no provider request is in flight and none may be re-sent.
// `two-lane`       both second-page requests are held after the first page in each lane commits;
//                  compare actual committed SQLite keys and both recovered provider calls.
// `--two-lane-departure` drives real UI Stop, Close, Switch and Delete with provider/bitmap waits.
//
// Requires `npm run build` first (it loads out/main/index.mjs). Generates vector PDF fixtures
// itself. Run with Node 22+ supporting node:sqlite, on an isolated desktop with loopback only.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { access, mkdtemp, mkdir, writeFile, copyFile, readFile, readdir, readlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer as createNet } from "node:net";
import { createServer as createHttp } from "node:http";
import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { DatabaseSync } from "node:sqlite";
import { connectTestPage, sessionDescriptors } from "./test-electron.mjs";

const mode = ["between-pages", "two-lane"].includes(process.argv[2]) ? process.argv[2] : "mid-call";
const offlineLifecycle = process.argv.includes("--offline-lifecycle");
const twoLaneDeparture = process.argv.includes("--two-lane-departure");
const rangeIndex = process.argv.indexOf("--pages");
const rangeArg = rangeIndex === -1 ? (mode === "two-lane" || twoLaneDeparture ? "1-2" : "1-8") : process.argv[rangeIndex + 1] ?? "1-8";
const pageRange = rangeArg;
// "1-8" selects 8 pages; a single number selects one.
const pages = (() => {
  const [from, to] = rangeArg.split("-").map(Number);
  const start = from ?? 1;
  const end = to ?? start;
  return Array.from({ length: end - start + 1 }, (_v, i) => start + i);
})();
const PAGE_COUNT = 40;
assert.ok(pages.length >= 2 && pages.every(p => Number.isInteger(p) && p >= 1 && p <= PAGE_COUNT), "select at least two valid pages per slot");

const freePort = () =>
  new Promise((resolve) => {
    const s = createNet();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

let received = 0;
let withhold = false;
let holdWhen = () => withhold;
const held = [];
/**
 * Every model call the endpoint has ever seen, by page.
 *
 * Round 3, finding 3 asked for per-page IDs and a verified kill condition: a summary count
 * cannot show whether an already-finished page was re-sent, and the previous driver printed a
 * warm-up count as if it were the kill-point count.
 */
const callsByPage = [];

const modelServer = createHttp((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    if (req.url.endsWith("/models")) {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "fake-vision", context_length: 128000, input_modalities: ["text", "image"] }] }));
      return;
    }
    received += 1;
    // The wire carries no page label, so the page is identified by its IMAGE: each rendered
    // page has distinct bytes. Hashing them gives a real per-page audit (round 3, finding 3)
    // without inventing a field the product does not send.
    // `body` is the RAW request text, so it must be parsed before it can be inspected.
    let parsed = {};
    try {
      parsed = body.length > 0 ? JSON.parse(body) : {};
    } catch {
      parsed = {};
    }
    // The OpenAI-compatible wire format wraps the bitmap as `image_url` with a data URI, so the
    // bytes are inside that string. Both shapes are handled so a format change is visible.
    const parts = Array.isArray(parsed?.messages)
      ? parsed.messages.flatMap((message) => (Array.isArray(message?.content) ? message.content : []))
      : [];
    const imagePart = parts.find((part) => part?.type === "image" || part?.type === "image_url");
    const base64 =
      typeof imagePart?.data === "string"
        ? imagePart.data
        : typeof imagePart?.image_url?.url === "string"
          ? imagePart.image_url.url.replace(/^data:[^,]*,/, "")
          : typeof imagePart?.image_url === "string"
            ? imagePart.image_url.replace(/^data:[^,]*,/, "")
            : "";
    // The bitmap alone is not a page identity when the fixture's pages differ only in TEXT and
    // the render has no font data (all pages then rasterise identically). The prompt text is
    // part of every request, so the digest covers both: this is a per-CALL identity, which is
    // exactly what the audit needs ("was this same request sent twice?").
    const textPart = parts.find((part) => part?.type === "text");
    const promptText = typeof textPart?.text === "string" ? textPart.text : "";
    const imageBytes = base64.length > 0 ? Buffer.from(base64, "base64") : Buffer.alloc(0);
    const pageDigest = createHash("sha256")
      .update(imageBytes)
      .update(promptText)
      .digest("hex")
      .slice(0, 12);
    const { slot, pageNumber, previousOpenUnitId, previousSectionHeading } = JSON.parse(promptText);
    const pageKey = `${slot === "question" ? "q" : "s"}:${String(pageNumber).padStart(2, "0")}`;
    const shouldHold = holdWhen({ slot, pageNumber, pageKey });
    const call = { pageDigest, pageKey, slot, pageNumber, previousOpenUnitId, previousSectionHeading, phase: shouldHold ? "held" : "answered" };
    callsByPage.push(call);
    if (process.env.KILL_DRIVER_DEBUG) {
      console.error(`DBG call ${received} digest=${pageDigest} b64len=${base64.length}`);
    }
    const base = { id: "c", object: "chat.completion.chunk", created: 1, model: "fake-vision" };
    const question = slot === "question";
    const continuation = question && previousOpenUnitId === "1(a)";
    const distinctContext = mode === "two-lane" || twoLaneDeparture;
    const unitId = distinctContext ? `${question ? pageNumber : pageNumber + PAGE_COUNT}(a)` : "1(a)";
    const answer = JSON.stringify(question ? {
      pageKind: slot, confidence: 0.93, openUnitAtPageEnd: unitId, figures: [],
      sectionHeading: offlineLifecycle ? (question ? (pageNumber === 2 ? "Part I" : "Part II") : null) : distinctContext ? `Section ${slot} ${pageNumber}` : "Section A",
      units: [{ unitId, isContinuation: distinctContext ? false : continuation, questionText: question ? "State two." : null,
        box: question ? [0.1,0.1,0.5,0.1] : null, questionMarks: question && !continuation ? 2 : null, figureRefs:[], requiresVisualGrading:false }]
    } : {pageKind: "scheme", confidence: 0.95, sectionHeading: offlineLifecycle ? null : distinctContext ? `Section ${slot} ${pageNumber}` : "Section A", openUnitAtPageEnd: unitId, parentTotals: [], units: [{unitId, isContinuation: distinctContext ? false : continuation, schemeMaxMarks: offlineLifecycle ? 3 : 2, box: [0.1,0.1,0.5,0.1], requiresVisualGrading: false, schemeText: "**two** [2]"}]});
    const respond = () => {
      call.phase = "answered";
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: answer }, finish_reason: null }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 900, completion_tokens: 60, total_tokens: 960 } })}\n\n`);
      res.end("data: [DONE]\n\n");
    };
    if (shouldHold) {
      // CONFIRMED received, reply withheld: the kill genuinely lands inside the call.
      held.push(Object.assign(respond, { pageKey }));
      return;
    }
    respond();
  });
});
await new Promise((r) => modelServer.listen(0, "127.0.0.1", r));
const modelPort = modelServer.address().port;

const SUBJECT = "a".repeat(32);
const SESSION = "b".repeat(32);
const OTHER_SESSION = "d".repeat(32);
const userData = await mkdtemp(join(tmpdir(), "spm-3bi-killdriver-"));
await writeFile(join(userData, "workspace-version"), "3\n", { flag: "wx", mode: 0o600 });
const liveApps = new Set();
const sessionFolder = (sessionId = SESSION) => join(userData, "subjects", SUBJECT, "sessions", sessionId);
const pageKey = (slot, n) => `${slot === "question" ? "q" : "s"}:${String(n).padStart(2, "0")}`;
const selectedKeys = pages.flatMap(n => [pageKey("question", n), pageKey("scheme", n)]).sort();
const firstKeys = [pageKey("question", pages[0]), pageKey("scheme", pages[0])];
const secondKeys = [pageKey("question", pages[1]), pageKey("scheme", pages[1])];
const sorted = keys => [...keys].sort();

async function until(test, description, ms = 20_000) {
  const deadline = performance.now() + ms;
  do {
    const value = await test();
    if (value) return value;
    await sleep(30);
  } while (performance.now() < deadline);
  throw new Error(`Timed out waiting for ${description}`);
}

// Read the latest durable revision of every page in the run, independently of the runner's
// asynchronous projection or endpoint response counters. The read-only handle closes on every poll.
function durablePages(runId, sessionId = SESSION) {
  const db = new DatabaseSync(join(sessionFolder(sessionId), "analysis-v5.sqlite"), { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout = 1000");
    const rows = db.prepare(`SELECT r.content FROM document_revisions r JOIN documents d ON d.id=r.document_id
      WHERE d.kind='spm.analysis.page' ORDER BY r.seq DESC`).all();
    const latest = new Map();
    for (const row of rows) {
      const page = JSON.parse(String(row.content));
      if (page.runId === runId && !latest.has(page.pageKey)) latest.set(page.pageKey, page);
    }
    return latest;
  } finally { db.close(); }
}

const committedKeys = (runId, sessionId) => sorted([...durablePages(runId, sessionId).values()]
  .filter(page => page.status === "committed").map(page => page.pageKey));

function assertContext(calls, durable, selection = selectedKeys) {
  for (const call of calls) {
    const predecessorKey = pageKey(call.slot, call.pageNumber - 1);
    const predecessor = selection.includes(predecessorKey) ? durable.get(predecessorKey) : null;
    const committed = predecessor?.status === "committed" ? predecessor : null;
    assert.equal(call.previousOpenUnitId, committed?.openUnitAtPageEnd ?? null, `${call.pageKey} previous open unit`);
    assert.equal(call.previousSectionHeading, committed?.sectionHeading ?? null, `${call.pageKey} previous section`);
  }
}

// Pause encoding after the real PDF render has started. Only detached analysis canvases
// qualify; visible viewer canvases and any other toBlob use retain the original behavior.
// The test releases a genuine PNG callback, exercising a late bitmap submit after departure.
async function gateBitmap(app) {
  await app.evaluate(`(() => {
    const original = HTMLCanvasElement.prototype.toBlob;
    const callbacks = [];
    window.driverBitmap = { callbacks, captured: 0, first: null, release() {
      HTMLCanvasElement.prototype.toBlob = original;
      for (const callback of callbacks.splice(0)) callback();
    } };
    HTMLCanvasElement.prototype.toBlob = function(callback, ...args) {
      if (this.isConnected || Math.max(this.width, this.height) !== 1600) return original.call(this, callback, ...args);
      window.driverBitmap.captured++;
      const width = this.width, height = this.height;
      return original.call(this, blob => {
        window.driverBitmap.first ??= { blob, width, height };
        callbacks.push(() => callback(blob));
      }, ...args);
    };
  })()`);
}

const bitmapPending = app => app.evaluate(`window.driverBitmap?.callbacks.length ?? 0`);
const releaseBitmap = app => app.evaluate(`window.driverBitmap?.release()`);

async function killApp(app) {
  app.close();
  if (app.child.exitCode === null && app.child.signalCode === null) {
    const exited = once(app.child, "close");
    if (process.platform === "linux") process.kill(-app.child.pid, "SIGKILL");
    else app.child.kill("SIGKILL");
    assert.deepEqual(await exited, [null, "SIGKILL"]);
  }
  liveApps.delete(app);
}

async function seed() {
  const dir = join(userData, "subjects", SUBJECT, "sessions", SESSION);
  await mkdir(dir, { recursive: true });
  // A page-distinct PDF, generated here rather than copied from `fixtures/`.
  //
  // `fixtures/40-text.pdf` differs between pages only in its TEXT, and the analysis rasteriser
  // renders without font data, so every page produced byte-identical bitmaps. That made a
  // per-page audit impossible: the wire genuinely carried nothing that distinguished page 1
  // from page 4, which is a property of the fixture, not of the product. Each page here carries
  // a distinct filled rectangle, so the bitmap itself identifies the page.
  // The two slots get DIFFERENT documents. If they shared one, a question page and a scheme
  // page would carry the same bytes and the per-page audit could not tell them apart, which
  // would show up as a false "already-done page re-sent".
  await writeFile(join(dir, "question.pdf"), buildDistinctPdf(PAGE_COUNT, 0));
  await writeFile(join(dir, "scheme.pdf"), buildDistinctPdf(PAGE_COUNT, 7));
  await writeFile(
    join(userData, "subjects", SUBJECT, "subject.json"),
    JSON.stringify({ version: 1, id: SUBJECT, name: "Kill driver", createdAt: new Date().toISOString(), settings: { schemaId: null, customModels: [], roleOverrides: {} }, sessionCount: 1 }),
  );
  // Hash the REAL bytes: a fake digest would make the resulting analysis permanently stale,
  // which is a seeding artefact rather than a product behaviour.
  const hashOf = async (name) => createHash("sha256").update(await readFile(join(dir, name))).digest("hex");
  await writeFile(
    join(dir, "session.json"),
    JSON.stringify({ version: 1, id: SESSION, subjectId: SUBJECT, name: offlineLifecycle ? "Gate 5 lifecycle" : "Kill driver", createdAt: new Date().toISOString(), questionPdf: { fileName: "question.pdf", bytes: 1, sha256: await hashOf("question.pdf") }, schemePdf: { fileName: "scheme.pdf", bytes: 1, sha256: await hashOf("scheme.pdf") }, pairing: "unknown", pairingNote: null, ...(offlineLifecycle ? { pageRanges: { question: "2-3", scheme: "2" } } : twoLaneDeparture ? { pageRanges: { question: pageRange, scheme: pageRange } } : {}) }),
  );
  if (offlineLifecycle || twoLaneDeparture) {
    const other = join(dir, "..", OTHER_SESSION);
    await mkdir(other, { recursive: true });
    for (const slot of ["question", "scheme"]) await writeFile(join(other, `${slot}.pdf`), await readFile(join(dir, `${slot}.pdf`)));
    const data = JSON.parse(await readFile(join(dir, "session.json"), "utf8"));
    await writeFile(join(other, "session.json"), JSON.stringify({ ...data, id: OTHER_SESSION, name: "Switch target" }));
    if (offlineLifecycle) return; // Assert the real app starts with no provider first.
  }
  await writeFile(
    join(userData, "providers.json"),
    JSON.stringify({ version: 1, providers: [{ id: "c".repeat(32), label: "loopback", baseUrl: `http://127.0.0.1:${modelPort}/v1`, hasKey: true, manualModelIds: [], thinkingLevelMap: {}, models: [{ id: "fake-vision", ownedBy: null, contextLength: 128000, inputModalities: ["text", "image"], reportedThinkingLevelMap: null }], modelConfigs: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), lastDiscovery: null }] }),
  );
  await writeFile(
    join(userData, "settings.json"),
    JSON.stringify({ version: 1, roleRouting: { vision: { model: { providerId: "c".repeat(32), modelId: "fake-vision" }, thinking: { kind: "preset", level: "medium" }, temperature: null, maxOutputTokens: 4096 } } }),
  );
}

/**
 * A valid PDF whose every page renders differently.
 *
 * Each page gets one filled rectangle at a page-specific offset, plus a page-specific border
 * width. Vector content rasterises without any font resources, so the rendered bitmap is a
 * genuine page identity.
 */
function buildDistinctPdf(pageCount, seed = 0) {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>"];
  const firstPageObject = 3;
  const leaves = Array.from({ length: pageCount }, (_v, i) => firstPageObject + i);
  objects.push(`<< /Type /Pages /Kids [${leaves.map((n) => `${n} 0 R`).join(" ")}] /Count ${pageCount} >>`);

  // Object numbering: catalog, pages root, then (page, contents) pairs.
  const contentStart = firstPageObject + pageCount;
  const pageObjects = [];
  const contentObjects = [];
  for (let index = 0; index < pageCount; index += 1) {
    const pageObject = firstPageObject + index;
    const contentObject = contentStart + index;
    // A distinct bar height and horizontal offset per page.
    const offsetX = 20 + (index % 10) * 30 + seed * 5;
    const height = 40 + ((index + seed) % 7) * 25;
    const stream = `0 0 1 rg\n${offsetX} 700 ${40 + index} ${height} re f\n0 0 0 RG\n${2 + ((index + seed) % 5)} w\n10 10 ${500 - index} 780 re S\n`;
    pageObjects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${contentObject} 0 R >>`,
    );
    contentObjects.push(
      `<< /Length ${stream.length} >>\nstream\n${stream}endstream`,
    );
  }
  objects.push(...pageObjects, ...contentObjects);

  const header = "%PDF-1.7\n";
  let body = "";
  const offsets = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(header + body, "latin1"));
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(header + body, "latin1");
  let tail = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) tail += `${String(offset).padStart(10, "0")} 00000 n \n`;
  tail += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(header + body + tail, "latin1");
}

async function launch() {
  const cdpPort = await freePort();
  const chromiumTemp = join(userData, "chromium-tmp");
  await mkdir(chromiumTemp, { recursive: true });
  const child = spawn("node_modules/electron/dist/electron", ["out/main/index.mjs", `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${userData}`, "--password-store=basic"], {
    env: { ...process.env, NODE_ENV: "production", TMPDIR: chromiumTemp, TMP: chromiumTemp, TEMP: chromiumTemp },
    detached: process.platform === "linux",
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", () => {});
  child.stderr.on("data", () => {});
  const tracked = { child, close: () => {} };
  liveApps.add(tracked);

  const page = await connectTestPage(cdpPort, child);
  const { send, evaluate } = page;
  await send("Runtime.enable");
  await sleep(1500);
  const workers = async () => (await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json()).filter((target) => target.type === "worker").length;
  Object.assign(tracked, { evaluate, send, workers, close: page.close });
  return tracked;
}

const stateExpr = `window.harness["analysis:state"]({ subjectId: "${SUBJECT}", sessionId: "${SESSION}" })`;
// The scheme slot is deliberately narrowed to the same range, so the run covers exactly the
// pages this driver reports. `null` would mean "all 40", which is a different experiment.
const startExpr = `window.harness["analysis:start"]({ subjectId: "${SUBJECT}", sessionId: "${SESSION}", questionPageRange: "${pageRange}", schemePageRange: "${pageRange}", questionPageCount: ${PAGE_COUNT}, schemePageCount: ${PAGE_COUNT} })`;
const TOTAL_PAGES = pages.length * 2;
const checkUnits = process.argv.includes("--check-units");

async function checkOfflineLifecycle(app) {
  const ids = { subjectId: SUBJECT, sessionId: SESSION };
  const invoke = (channel, input) => app.evaluate(`window.harness[${JSON.stringify(channel)}](${JSON.stringify(input)})`);
  const expectOk = async (channel, input) => {
    const result = await invoke(channel, input);
    assert.equal(result?.ok, true, `${channel}: ${result?.error?.message ?? "no result"}`);
    return result.value;
  };
  const until = async (test, name, ms = 15_000) => {
    const timeout = performance.now() + ms;
    do {
      const value = await test();
      if (value) return value;
      await sleep(30);
    } while (performance.now() < timeout);
    throw new Error(`Timed out waiting for ${name}`);
  };
  const click = (selector, label) => app.evaluate(`(() => {
    const button = [...document.querySelectorAll(${JSON.stringify(selector)})].find(b => !b.disabled && b.textContent.trim() === ${JSON.stringify(label)});
    if (!button) return false;
    button.click();
    return true;
  })()`);
  // Session-entry text includes date/subject; scope by the seeded title instead.
  const openSession = (title = "Gate 5 lifecycle") => app.evaluate(`(() => {
    const entry = [...document.querySelectorAll('.session-entry')].find(b => b.querySelector('.session-entry-name')?.textContent === ${JSON.stringify(title)});
    if (!entry) return false;
    entry.click();
    return true;
  })()`);
  const runInput = { ...ids, questionPageRange: "2-3", schemePageRange: "2", questionPageCount: PAGE_COUNT, schemePageCount: PAGE_COUNT };
  const state = () => expectOk("analysis:state", ids);
  const pageValue = async (pageKey) => expectOk("analysis:page", { ...ids, pageKey });
  const folder = join(userData, "subjects", SUBJECT, "sessions", SESSION);
  const fileExists = (path) => access(path).then(() => true, () => false);
  const sqliteHandles = async () => {
    const dir = `/proc/${app.child.pid}/fd`;
    const links = await Promise.all((await readdir(dir)).map((fd) => readlink(join(dir, fd)).catch(() => "")));
    return links.filter((target) => target.startsWith(`${folder}/analysis-v5.sqlite`)).length;
  };
  const rendererSnapshot = async () => ({
    ...(await app.evaluate(`({ viewers: document.querySelectorAll('.pdf-viewer').length, boxes: document.querySelectorAll('.pdf-overlay-box').length })`)),
    heap: (await app.send("Runtime.getHeapUsage")).usedSize,
    workers: await app.workers(),
    sqliteHandles: await sqliteHandles(),
  });
  const bootstrap = await expectOk("app:bootstrap");
  assert.equal(bootstrap.providers.length, 0);
  await until(() => app.evaluate(`document.querySelectorAll('.session-status-action.red').length === 2`), "background rows loaded");
  assert.equal(await fileExists(join(folder, "analysis-v5.sqlite")), false, "explorer rows don't create a database");
  const subject = await expectOk("subject:create", { name: "No-provider CRUD", settings: { schemaId: null, customModels: [], roleOverrides: {} } });
  await expectOk("subject:rename", { subjectId: subject.id, name: "Renamed offline" });
  await expectOk("subject:delete", { subjectId: subject.id });
  await until(openSession, "seeded session");
  await until(() => app.evaluate(`Boolean(document.querySelector('.pdf-page canvas'))`), "local viewer");
  const noProvider = await invoke("analysis:start", runInput);
  assert.equal(noProvider.ok, false);
  assert.match(noProvider.error.message, /provider/i);
  assert.equal(received, 0);
  await until(() => click(".page-bar button", "Close"), "close no-provider session");
  await until(() => app.evaluate(`!document.querySelector('.question-paper-page')`), "no-provider session closed");
  console.log("PASS no-provider subject create/rename/delete, seeded PDF viewer, and Start refusal; zero calls");

  const provider = await expectOk("provider:save", { id: null, label: "Gate 5 loopback", baseUrl: `http://127.0.0.1:${modelPort}/v1`, apiKey: "sk-offline-test-only", thinkingLevelMap: {}, manualModelIds: [], modelConfigs: [] });
  const schemaId = "gate-five-nonspm";
  const schemaText = (body) => "---\nlanguage: en\n---\n# Parts test\n" + body + "\n";
  await expectOk("schema:write", { id: schemaId, text: schemaText("first") });
  await expectOk("subject:updateSettings", { subjectId: SUBJECT, settings: { schemaId, customModels: [], roleOverrides: { vision: { model: { providerId: provider.id, modelId: "fake-vision" }, thinking: { kind: "preset", level: "off" }, temperature: null, maxOutputTokens: null } } } });
  await until(openSession, "reopen with explicit loopback provider");
  await until(() => app.evaluate(`Boolean(document.querySelector('.analysis-panel .analysis-actions button.primary-button:not(:disabled)'))`), "Start enabled after local estimate");
  await until(() => click(".analysis-actions button", "Start analysis"), "Analyze control");
  withhold = true;
  await until(() => click('[role="dialog"] button', "Start analysis"), "confirmation Start");
  try {
    await until(() => held.length === 2, "held first request in both lanes");
  } catch (error) {
    console.log("test start alert: " + await app.evaluate(`document.querySelector('.banner.error')?.textContent ?? ''`));
    throw error;
  }
  await until(() => click(".analysis-actions button", "Stop"), "Stop control");
  await until(async () => (await readFile(join(userData, "logs", "main.log"), "utf8")).includes('"scope":"analysis.run.stop"'), "Stop reached main");
  withhold = false;
  for (const respond of held.splice(0)) respond();
  const stopped = await until(async () => { const s = await state(); return s.status === "stopped" && s; }, "stopped run");
  assert.equal(stopped.pagesDone, 2);
  assert.equal(received, 2);
  await until(() => click(".analysis-actions button", "Continue analysis"), "Resume control");
  const done = await until(async () => { const s = await state(); return s.status === "complete" && s; }, "completed run");
  assert.equal(done.runId, stopped.runId);
  assert.equal(done.pagesDone, 3);
  assert.equal(received, 3);
  assert.equal(new Set(callsByPage.map((entry) => entry.pageDigest)).size, 3);
  console.log("PASS UI Stop during both first calls, resumed same run, 2 + 1 distinct sends for 3 selected pages");
  const fragments = await until(() => app.evaluate(`(() => {
    const boxes = [...document.querySelectorAll('.pdf-overlay-box')];
    if (boxes.length !== 2 || !boxes.every(box => box.querySelector('.pdf-overlay-warning'))) return null;
    return boxes.map(box => ({page: box.dataset.page, unitId: box.dataset.unitId, title: box.title}));
  })()`), "both committed fragments with warnings");
  assert.deepEqual(fragments.map(box => [box.page, box.unitId]), [["2", "1(a)"], ["3", "1(a)"]]);
  assert.ok(fragments.every(box => box.title.includes("Question: 2 marks · Scheme: 3 marks")));
  await app.evaluate(`document.querySelector('.pdf-overlay-box').click()`);
  await until(() => app.evaluate(`document.querySelectorAll('.pdf-overlay-box[aria-pressed="true"]').length === 2`), "all fragments highlight as one unit");
  const page2 = '.pdf-pane:not(.scheme-pane) .pdf-page[data-page="2"]';
  await app.evaluate(`document.querySelector(${JSON.stringify(page2)}).scrollIntoView()`);
  await until(() => app.evaluate(`Boolean(document.querySelector(${JSON.stringify(`${page2} canvas`)}))`), "page 2 canvas before release");
  const widthBeforeZoom = await app.evaluate(`document.querySelector(${JSON.stringify(page2)}).getBoundingClientRect().width`);
  await app.evaluate(`(() => {
    const page = document.querySelector(${JSON.stringify(page2)});
    page.querySelector('.pdf-overlay-box').dataset.releaseCheck = 'same-node';
    document.querySelector('.pdf-pane:not(.scheme-pane) .pdf-page[data-page="40"]').scrollIntoView();
  })()`);
  await until(() => app.evaluate(`!document.querySelector(${JSON.stringify(`${page2} canvas`)})`), "page 2 canvas released");
  assert.equal(await app.evaluate(`(() => {
    const page = document.querySelector(${JSON.stringify(page2)});
    return Boolean(page.querySelector('.pdf-page-inner + .pdf-overlay-layer [data-release-check="same-node"]'));
  })()`), true, "releasing the canvas must keep the overlay sibling and its existing child");
  await app.evaluate(`(() => {
    const zoom = document.querySelector('.pdf-pane:not(.scheme-pane) .pdf-toolbar select');
    zoom.value = '1.5';
    zoom.dispatchEvent(new Event('change', { bubbles: true }));
    document.querySelector(${JSON.stringify(page2)}).scrollIntoView();
  })()`);
  await until(() => app.evaluate(`(() => {
    const canvas = document.querySelector(${JSON.stringify(`${page2} canvas`)});
    return canvas && canvas.getBoundingClientRect().width > ${widthBeforeZoom};
  })()`), "page 2 canvas rendered again at larger zoom");
  const geometry = await app.evaluate(`(() => {
    const page = document.querySelector(${JSON.stringify(page2)});
    const c = page.querySelector('canvas').getBoundingClientRect();
    const b = page.querySelector('.pdf-overlay-box').getBoundingClientRect();
    return [b.left - c.left - c.width * .1, b.top - c.top - c.height * .1, b.width - c.width * .5, b.height - c.height * .1];
  })()`);
  assert.ok(geometry.every(error => Math.abs(error) < 0.05), JSON.stringify(geometry));
  console.log("PASS two question fragments, mark drift tooltip, shared selection, sibling survives release and placement matches rendered canvas");
  const pageKeys = ["q:02", "q:03", "s:02"];
  const tags = async () => Promise.all(pageKeys.map(async (key) => (await pageValue(key))?.sectionTag));
  assert.deepEqual(await tags(), ["part i", "part ii", "unspecified"]);
  assert.equal(await pageValue("q:01"), null);
  assert.equal(await pageValue("s:01"), null);
  await expectOk("schema:write", { id: schemaId, text: schemaText("edited prose") });
  assert.deepEqual(await tags(), ["part i", "part ii", "unspecified"]);
  assert.equal(received, 3);
  assert.equal((await state()).schemaContextChanged, true);
  console.log("PASS printed section keys survive schema edit; stale context flagged without new calls");

  await until(() => app.evaluate(`(() => { const toggle = document.querySelector('[aria-label="Show sidebar"]'); if (!toggle) return false; toggle.click(); return true; })()`), "expand sidebar");
  await until(() => openSession("Switch target"), "switch to other session");
  await until(() => app.evaluate(`document.querySelector('.page-bar h1')?.textContent === 'Switch target'`), "second session shown");
  await until(async () => (await sqliteHandles()) === 0, "old SQLite handle released on switch");
  assert.equal(await app.evaluate(`document.querySelectorAll('.pdf-overlay-box').length`), 0, "old run must not paint on switched document");
  await until(openSession, "switch back to analysed session");
  await until(() => app.evaluate(`Boolean(document.querySelector('.pdf-overlay-box'))`), "durable overlay after switch back");
  await until(() => app.evaluate(`(() => { const toggle = document.querySelector('[aria-label="Show sidebar"]'); if (!toggle) return false; toggle.click(); return true; })()`), "expand sidebar before Settings");
  await until(() => app.evaluate(`(() => { const settings = document.querySelector('.sidebar-footer button[title="Settings"]'); if (!settings) return false; settings.click(); return true; })()`), "leave to Settings");
  await until(() => app.evaluate(`document.querySelector('.page-bar h1')?.textContent === 'Settings'`), "settings shown");
  await until(async () => (await sqliteHandles()) === 0, "old SQLite handle released in Settings");
  assert.equal(received, 3, "switching never resumes or starts a run");
  console.log("PASS switching and leaving for Settings close old handles and preserve analysis, with no sends");

  await until(openSession, "reopen analysed session");
  await until(() => app.evaluate(`Boolean(document.querySelector('.pdf-overlay-box'))`), "durable overlay before ordinary Close");
  await until(() => click(".page-bar button", "Close"), "close analysed session");
  await until(() => app.evaluate(`!document.querySelector('.question-paper-page')`), "analysed session closed");
  await until(async () => (await sqliteHandles()) === 0, "explorer status read released its borrowed handle");
  await until(async () => (await app.workers()) === 0, "worker quiescence after Close");
  await app.send("HeapProfiler.collectGarbage");
  const baseline = await rendererSnapshot();
  const cycles = [];
  for (let index = 1; index <= 20; index += 1) {
    await until(openSession, `cycle ${index} open`);
    await until(() => app.evaluate(`Boolean(document.querySelector('.pdf-overlay-box'))`), "real committed overlay box");
    await until(() => click(".paper-side-navigation button", "Open marking scheme"), "marking scheme toggle");
    await until(() => app.evaluate(`Boolean(document.querySelector('.scheme-pane canvas'))`), "scheme canvas");
    const opened = await rendererSnapshot();
    await until(() => click(".page-bar button", "Close"), `cycle ${index} close`);
    await until(() => app.evaluate(`!document.querySelector('.pdf-viewer')`), "viewer unmounted");
    await until(async () => (await sqliteHandles()) === 0 && (await app.workers()) === 0, "handles released after Close");
    cycles.push({ index, opened, closed: await rendererSnapshot() });
  }
  const workerWaitStarted = performance.now();
  // Report a residual even if the estimate worker exceeds the bounded drain;
  // still run the independent remove and analysed-session deletion checks.
  await until(async () => (await app.workers()) === 0, "worker quiescence", 2_000).catch(() => {});
  const workerWaitMs = Math.round(performance.now() - workerWaitStarted);
  await app.send("HeapProfiler.collectGarbage");
  const final = await rendererSnapshot();
  console.log("LIFECYCLE " + JSON.stringify({ baseline, cycles, final, workerWaitMs }));
  assert.ok(cycles.every(({ opened, closed }) => opened.boxes > 0 && opened.viewers === 2 && opened.sqliteHandles > 0 && closed.boxes === 0 && closed.viewers === 0 && closed.sqliteHandles === 0 && closed.workers === 0));
  console.log("PASS 20/20 analysed-session Close cycles release SQLite, PDF workers and overlay DOM");
  assert.equal(received, 3);

  await until(openSession, "reopen before removal");
  await until(() => app.evaluate(`Boolean(document.querySelector('.pdf-overlay-box'))`), "overlay before removal");
  assert.equal(await app.evaluate(`[...document.querySelectorAll('.analysis-slot button')].find(b => /^Remove:.*scheme/i.test(b.getAttribute('aria-label') ?? '')).click(); true`), true);
  const stale = await until(async () => { const s = await state(); return s.status === "stale" && s; }, "stale status after slot removal");
  assert.equal(stale.runId, done.runId);
  assert.equal(await fileExists(join(folder, "scheme.pdf")), false);
  assert.equal((await pageValue("q:02"))?.runId, done.runId);
  await until(() => app.evaluate(`!document.querySelector('.pdf-overlay-box')`), "stale overlay hidden");
  await until(() => app.evaluate(`document.querySelector('.session-row.selected .session-status-action.red')?.getAttribute('aria-label')?.includes('Analysis out of date')`), "stale explorer action");
  await until(() => click(".paper-session-menu-toggle", "⋯"), "Session actions");
  await until(() => click(".page-bar button", "Delete session"), "Delete analysed session");
  await until(() => click(".analysis-departure-dialog button", "Delete session"), "Confirm deletion");
  await until(async () => !await fileExists(folder), "session folder removed");
  assert.equal(await sqliteHandles(), 0);
  assert.equal(received, 3);
  console.log("PASS scheme removal makes session stale, preserves committed evidence, hides overlay; analysed-session delete releases SQLite handles");

  // An active provider response must settle before Close completes; the next page must not send.
  await until(() => openSession("Switch target"), "open active-close fixture");
  await until(() => app.evaluate(`Boolean(document.querySelector('.analysis-panel .analysis-actions button.primary-button:not(:disabled)'))`), "Start enabled for active-close fixture");
  await until(() => click(".analysis-actions button", "Start analysis"), "active-close Analyze");
  withhold = true;
  await until(() => click('[role="dialog"] button', "Start analysis"), "active-close confirmation");
  await until(() => held.length === 2, "both first live requests held for Close");
  const mainLog = join(userData, "logs", "main.log");
  const beforeClose = (await readFile(mainLog, "utf8")).length;
  await until(() => click(".page-bar button", "Close"), "Close during held request");
  await until(async () => (await readFile(mainLog, "utf8")).slice(beforeClose).includes('"scope":"analysis.harness.stopping"'), "main began Close and asked the runner to stop");
  assert.equal(await app.evaluate(`Array.from(document.querySelectorAll('.page-bar button')).some(b => b.textContent.trim() === 'Close' && b.disabled)`), true);
  withhold = false;
  for (const respond of held.splice(0)) respond();
  await until(() => app.evaluate(`!document.querySelector('.question-paper-page')`), "closed after response settles");
  const activeState = await expectOk("analysis:state", { subjectId: SUBJECT, sessionId: OTHER_SESSION, background: true });
  assert.deepEqual([activeState.status, activeState.pagesDone, received], ["stopped", 2, 5]);
  console.log("PASS Close during both held calls waits for their commits, stops the run, and sends no next page");
  assert.deepEqual({ workers: final.workers, sqliteHandles: final.sqliteHandles }, { workers: 0, sqliteHandles: 0 }, "live handles after normal Close");
}

async function checkCrash() {
  const first = await launch();
  console.log("BOOT first process; configure fixture provider");
  const provider = await first.evaluate(`window.harness["provider:save"]({ id: "${"c".repeat(32)}", label: "loopback", baseUrl: "http://127.0.0.1:${modelPort}/v1", apiKey: "sk-driver-dummy", thinkingLevelMap: {}, modelConfigs: [], manualModelIds: [] })`);
  assert.equal(provider.ok, true);
  console.log("START first process");
  const heldKeys = mode === "two-lane" ? secondKeys : mode === "mid-call" ? [pageKey("question", pages.at(-1))] : firstKeys;
  holdWhen = call => heldKeys.includes(call.pageKey);
  const started = await first.evaluate(startExpr);
  assert.equal(started.ok, true, JSON.stringify(started));
  const runId = started.value.runId;
  let expectedCommitted;
  if (mode === "between-pages") {
    // Block further rasters before replying to either first call, so both lanes commit
    // their first page and the endpoint is deterministically between model requests.
    await until(() => held.length === 2, "both first-page requests");
    await gateBitmap(first);
    holdWhen = () => false;
    for (const respond of held.splice(0)) respond();
    await until(() => bitmapPending(first), "next bitmap pending before model send");
    expectedCommitted = sorted(firstKeys);
  } else {
    await until(() => held.length === heldKeys.length, "all intended held requests");
    assert.deepEqual(sorted(held.map(call => call.pageKey)), sorted(heldKeys));
    expectedCommitted = mode === "two-lane" ? sorted(firstKeys) : selectedKeys.filter(key => !heldKeys.includes(key));
  }
  await until(() => {
    const keys = committedKeys(runId);
    return JSON.stringify(keys) === JSON.stringify(expectedCommitted);
  }, "exact committed keys at crash boundary");
  const before = callsByPage.slice();
  const atKill = await first.evaluate(stateExpr);
  assert.equal(atKill.value.runId, runId);
  assert.deepEqual(sorted(before.map(call => call.pageKey)), sorted([...expectedCommitted, ...(mode === "between-pages" ? [] : heldKeys)]));
  assert.deepEqual(sorted(before.filter(call => call.phase === "held").map(call => call.pageKey)), mode === "between-pages" ? [] : sorted(heldKeys));
  assertContext(before, durablePages(runId));
  if (mode === "two-lane") {
    const durable = durablePages(runId);
    assert.notEqual(durable.get(firstKeys[0]).openUnitAtPageEnd, durable.get(firstKeys[1]).openUnitAtPageEnd);
    assert.notEqual(durable.get(firstKeys[0]).sectionHeading, durable.get(firstKeys[1]).sectionHeading);
  }
  const receivedAtKill = received;
  await killApp(first);
  held.length = 0;
  holdWhen = () => false;
  assert.deepEqual(committedKeys(runId), expectedCommitted);
  console.log("CRASH " + JSON.stringify({ mode, runId, committedKeys: expectedCommitted, heldKeys: mode === "between-pages" ? [] : heldKeys, calls: before }));

  const second = await launch();
  const reopen = await second.evaluate(stateExpr);
  assert.equal(reopen.ok, true);
  assert.equal(reopen.value.runId, runId);
  assert.equal(reopen.value.status, "stopped");
  await sleep(700);
  assert.equal(received, receivedAtKill, "reopen and status inspection sent nothing");
  await second.evaluate(`(() => {
    window.gate3cEvents = [];
    window.gate3cRemoved = 0;
    window.harness.onAnalysisProgress(event => window.gate3cEvents.push(event));
    const unsubscribe = window.harness.onAnalysisProgress(() => window.gate3cRemoved++);
    unsubscribe();
  })()`);
  const resumed = await second.evaluate(startExpr);
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  assert.equal(resumed.value.runId, runId);
  const after = await until(async () => {
    const state = await second.evaluate(stateExpr);
    return ["complete", "complete_with_failures"].includes(state.value?.status) && state.value;
  }, "resumed run completes", 45_000);
  assert.deepEqual([after.status, after.pagesDone, after.pagesTotal, after.pagesFailed], ["complete", TOTAL_PAGES, TOTAL_PAGES, 0]);
  const durable = durablePages(runId);
  assert.deepEqual(committedKeys(runId), selectedKeys);
  const post = callsByPage.slice(before.length);
  const remaining = selectedKeys.filter(key => !expectedCommitted.includes(key));
  assert.deepEqual(sorted(post.map(call => call.pageKey)), remaining, "exactly one send for each uncommitted page, no committed key resends");
  assertContext(post, durable);
  const repeated = before.filter(call => post.some(next => next.pageKey === call.pageKey)).map(call => call.pageKey);
  assert.deepEqual(sorted(repeated), mode === "between-pages" ? [] : sorted(heldKeys));
  for (const key of repeated) {
    assert.equal(before.find(call => call.pageKey === key).pageDigest, post.find(call => call.pageKey === key).pageDigest, `${key} replay uses the same image and prompt`);
  }
  const { events, removed } = await second.evaluate(`({events: window.gate3cEvents, removed: window.gate3cRemoved})`);
  assert.equal(removed, 0);
  assert.ok(events.length > 0 && events.at(-1)?.status === "complete", JSON.stringify(events));
  assert.ok(events.every((event, i) => event.runId === runId && event.subjectId === SUBJECT && event.sessionId === SESSION &&
    (!i || (event.seq > events[i-1].seq && event.pagesDone >= events[i-1].pagesDone && event.modelCalls >= events[i-1].modelCalls))));
  if (mode === "two-lane") {
    assert.ok(events.some(event => event.currentPageKeys?.question === secondKeys[0] && event.currentPageKeys?.scheme === secondKeys[1]), "both recovered keys published together before scheduling");
    assert.deepEqual(events.at(-1).currentPageKeys, { question: null, scheme: null });
  }
  if (checkUnits) {
    const unit = unitId => second.evaluate(`window.harness['analysis:unit'](${JSON.stringify({ subjectId: SUBJECT, sessionId: SESSION, unitId })})`);
    const found = await unit("1(a)");
    const missing = await unit("99(a)");
    const invalid = await unit("");
    assert.ok(found.ok && found.value?.runId === runId && found.value.fragments.length === pages.length && found.value.schemeMaxMarks === 2);
    assert.deepEqual(missing, { ok: true, value: null });
    assert.equal(invalid.error?.code, "E_INVALID");
  }
  console.log("PASS " + JSON.stringify({ mode, runId, sendsOnReopen: 0, committedAtKill: expectedCommitted, repeatedKeys: sorted(repeated), post, totals: { done: after.pagesDone, total: after.pagesTotal, failed: after.pagesFailed }, progressEvents: events.length }));
  await killApp(second);
}

async function checkTwoLaneDeparture() {
  assert.equal(process.platform, "linux", "descriptor proof requires Linux /proc");
  const scenarios = ["Stop", "Close", "Switch", "Delete"].flatMap(action => ["provider", "bitmap"].map(cut => ({
    action, cut, name: `${action} ${cut}`, id: createHash("md5").update(`${action}/${cut}`).digest("hex"),
  })));
  const originalDir = join(userData, "original-fixtures");
  await mkdir(originalDir);
  const originalHashes = {};
  const seedData = JSON.parse(await readFile(join(sessionFolder(), "session.json"), "utf8"));
  for (const slot of ["question", "scheme"]) {
    const file = `${slot}.pdf`;
    await copyFile(join(sessionFolder(), file), join(originalDir, file));
    originalHashes[file] = createHash("sha256").update(await readFile(join(originalDir, file))).digest("hex");
  }
  for (const scenario of scenarios) {
    const folder = sessionFolder(scenario.id);
    await mkdir(folder, { recursive: true });
    for (const file of Object.keys(originalHashes)) await copyFile(join(originalDir, file), join(folder, file));
    await writeFile(join(folder, "session.json"), JSON.stringify({ ...seedData, id: scenario.id, name: scenario.name }));
  }
  const subjectPath = join(userData, "subjects", SUBJECT, "subject.json");
  const subject = JSON.parse(await readFile(subjectPath, "utf8"));
  await writeFile(subjectPath, JSON.stringify({ ...subject, sessionCount: scenarios.length + 2 }));

  const app = await launch();
  const invoke = (channel, input) => app.evaluate(`window.harness[${JSON.stringify(channel)}](${JSON.stringify(input)})`);
  const provider = await invoke("provider:save", { id: "c".repeat(32), label: "loopback", baseUrl: `http://127.0.0.1:${modelPort}/v1`, apiKey: "sk-driver-dummy", thinkingLevelMap: {}, modelConfigs: [], manualModelIds: [] });
  assert.equal(provider.ok, true);
  const click = (selector, label) => app.evaluate(`(() => {
    const button = [...document.querySelectorAll(${JSON.stringify(selector)})].find(b => !b.disabled && b.textContent.trim() === ${JSON.stringify(label)});
    if (!button) return false;
    button.click(); return true;
  })()`);
  const open = name => app.evaluate(`(() => {
    const entry = [...document.querySelectorAll('.session-entry')].find(b => b.querySelector('.session-entry-name')?.textContent === ${JSON.stringify(name)});
    if (!entry) return false;
    entry.click(); return true;
  })()`);
  const showSidebar = () => app.evaluate(`(() => { document.querySelector('[aria-label="Show sidebar"]')?.click(); return true; })()`);
  const title = () => app.evaluate(`document.querySelector('.page-bar h1')?.textContent`);
  const closed = () => app.evaluate(`!document.querySelector('.question-paper-page')`);
  const exists = path => access(path).then(() => true, error => { if (error.code === "ENOENT") return false; throw error; });
  const logPath = join(userData, "logs", "main.log");
  const logText = () => readFile(logPath, "utf8").catch(error => { if (error.code === "ENOENT") return ""; throw error; });
  const scopeSince = async (offset, scope) => (await logText()).slice(offset).includes(`"scope":"${scope}"`);
  const requestKeys = () => app.evaluate(`window.driverRequests.map(request => request.pageKey)`);
  const noDescriptors = async (folder, name) => {
    await until(async () => (await sessionDescriptors(app.child.pid, folder)).length === 0, `no session descriptors after ${name}`);
    assert.deepEqual(await sessionDescriptors(app.child.pid, folder), []);
  };
  await app.evaluate(`(() => {
    window.driverRequests = [];
    window.harness.onAnalysisRequestPage(request => window.driverRequests.push(request));
  })()`);

  for (const scenario of scenarios) {
    const { action, cut, name, id } = scenario;
    const ids = { subjectId: SUBJECT, sessionId: id };
    const folder = sessionFolder(id);
    const state = async () => {
      const result = await invoke("analysis:state", ids);
      assert.equal(result.ok, true);
      return result.value;
    };
    await until(() => open(name), `open ${name}`);
    await until(async () => (await title()) === name, `${name} shown`);
    await until(() => app.evaluate(`Boolean(document.querySelector('.analysis-panel .analysis-actions button.primary-button:not(:disabled)'))`), `${name} Start enabled`);
    await app.evaluate(`window.driverRequests.length = 0`);
    const callOffset = callsByPage.length;
    holdWhen = () => true;
    if (cut === "bitmap") await gateBitmap(app);
    await until(() => click(".analysis-actions button", "Start analysis"), `${name} Start`);
    await until(() => click('[role="dialog"] button', "Start analysis"), `${name} confirmation`);
    await until(async () => sorted(await requestKeys()).join() === sorted(firstKeys).join(), `${name} two admitted first-page bitmap requests`);
    if (cut === "provider") {
      await until(() => held.length === 2, `${name} both provider receipts`);
      assert.deepEqual(sorted(held.map(call => call.pageKey)), sorted(firstKeys));
    } else {
      await until(() => bitmapPending(app), `${name} real raster awaiting PNG callback`);
      assert.equal(callsByPage.length, callOffset, "no model call before the first bitmap handoff");
    }
    const runId = (await state()).runId;
    const liveDescriptors = await sessionDescriptors(app.child.pid, folder);
    assert.ok(liveDescriptors.some(entry => entry.target.endsWith("analysis-v5.sqlite")), `${name} database descriptor must be live before departure`);
    const offset = (await logText()).length;
    if (action === "Stop") await until(() => click(".analysis-actions button", "Stop"), `${name} click`);
    else if (action === "Switch") {
      await showSidebar();
      await until(() => open("Switch target"), `${name} click`);
    } else {
      if (action === "Delete") await until(() => click(".paper-session-menu-toggle", "⋯"), "Session actions");
      await until(() => click(".page-bar button", action === "Delete" ? "Delete session" : "Close"), `${name} click`);
    }
    if (action === "Delete") await until(() => click(".analysis-departure-dialog button", "Stop and delete"), `${name} confirm deletion`);
    if (action === "Stop") await until(() => scopeSince(offset, "analysis.run.stop"), `${name} stop reached main`);
    else if (cut === "provider") await until(() => scopeSince(offset, "analysis.harness.stopping"), `${name} departure reached main`);
    else await until(() => scopeSince(offset, "analysis.harness.close"), `${name} main aborted bitmap waits without waiting for renderer`, 8_000);
    assert.equal(await title(), name, `${name} must retain old screen until admitted work drains`);
    assert.equal(await exists(folder), true, "must not unlink during drain");

    if (cut === "bitmap") {
      await releaseBitmap(app);
      if (action === "Stop") await until(() => held.length === 2, "ordinary Stop lets admitted bitmap work reach the provider");
    }
    if (cut === "provider" || action === "Stop") {
      const first = held.shift();
      const second = held.shift();
      assert.ok(first && second);
      holdWhen = () => false;
      first();
      await until(() => committedKeys(runId, id).includes(first.pageKey), `${name} first response committed`);
      assert.equal(await title(), name, `${name} must wait for the second provider response`);
      assert.equal(await exists(folder), true);
      if (action === "Stop") assert.ok(["running", "stopping"].includes((await state()).status), "Stop is not idle before second response");
      assert.deepEqual(sorted(await requestKeys()), sorted(firstKeys), "no new bitmap admission after stopping");
      assert.equal(callsByPage.length - callOffset, 2);
      second();
    } else holdWhen = () => false;

    if (action === "Stop") {
      const stopped = await until(async () => { const result = await state(); return result.status === "stopped" && result; }, `${name} settled`);
      assert.equal(stopped.runId, runId);
      assert.deepEqual([stopped.pagesDone, stopped.pagesFailed], [2, 0]);
      assert.deepEqual(committedKeys(runId, id), sorted(firstKeys));
      // Ordinary Stop retains the session. Close explicitly before asserting descriptor release.
      assert.ok((await sessionDescriptors(app.child.pid, folder)).some(entry => entry.target.endsWith("analysis-v5.sqlite")));
      await until(() => click(".page-bar button", "Close"), `${name} subsequent Close`);
      await until(closed, `${name} closed`);
    } else if (action === "Switch") await until(async () => (await title()) === "Switch target", `${name} switched`);
    else if (action === "Delete") await until(async () => !await exists(folder) && await closed(), `${name} unlinked and closed`);
    else await until(closed, `${name} closed`);

    if (cut === "bitmap" && action !== "Stop") {
      // The renderer's normal bridge just drained a late submission. Replay a real captured
      // PNG with its original request identity to observe the explicit refusal, not infer it.
      const stale = await app.evaluate(`(async () => {
        const request = window.driverRequests[0], capture = window.driverBitmap.first;
        const bytes = await capture.blob.arrayBuffer();
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
        const sha256 = Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
        return window.harness['analysis:submitBitmap']({ subjectId: request.subjectId, sessionId: request.sessionId,
          runId: request.runId, pageKey: request.pageKey, requestId: request.requestId, purpose: request.purpose, reason: request.reason, kind: "image", mimeType: capture.blob.type, bytes, sha256,
          longEdgePx: request.longEdgePx, pixelWidth: capture.width, pixelHeight: capture.height });
      })()`);
      assert.equal(stale.ok, true, JSON.stringify(stale));
      assert.equal(stale.value.accepted, false, JSON.stringify(stale));
      assert.equal(stale.value.code, "unknown_run", JSON.stringify(stale));
    }
    assert.deepEqual(sorted(await requestKeys()), sorted(firstKeys), `${name} no late admissions`);
    assert.equal(callsByPage.length - callOffset, cut === "provider" || action === "Stop" ? 2 : 0);
    if (action !== "Delete") {
      assert.equal(await exists(folder), true);
      const durable = durablePages(runId, id);
      assert.deepEqual(committedKeys(runId, id), cut === "provider" || action === "Stop" ? sorted(firstKeys) : []);
      if (cut === "bitmap" && action !== "Stop") assert.ok([...durable.values()].every(page => page.status !== "committed"));
    }
    await noDescriptors(folder, name);
    if (action === "Switch") {
      await until(() => click(".page-bar button", "Close"), `${name} close target`);
      await until(closed, `${name} target closed`);
    }
    await until(async () => (await app.workers()) === 0, `${name} no outstanding PDF workers`);
    for (const [file, hash] of Object.entries(originalHashes)) assert.equal(createHash("sha256").update(await readFile(join(originalDir, file))).digest("hex"), hash);
    assert.equal(held.length, 0);
    console.log("PASS departure " + JSON.stringify({ name, runId, endpointCalls: callsByPage.length - callOffset, oldDescriptors: 0, workers: 0, originalPdfsIntact: true }));

    // Repeat close/reopen/delete with real retained data and prove no descriptor survives unlink.
    if (action !== "Delete") {
      await until(() => open(name), `${name} reopen`);
      await until(async () => (await title()) === name, `${name} reopened`);
      await until(() => click(".page-bar button", "Close"), `${name} repeat Close`);
      await until(closed, `${name} repeat closed`);
      await noDescriptors(folder, `${name} repeat Close`);
      await until(() => open(name), `${name} reopen for Delete`);
      await until(async () => (await title()) === name, `${name} reopened for Delete`);
      await until(() => click(".paper-session-menu-toggle", "⋯"), "Session actions");
      await until(() => click(".page-bar button", "Delete session"), `${name} repeat Delete`);
      await until(() => click(".analysis-departure-dialog button", "Delete session"), `${name} confirm repeat Delete`);
      await until(async () => !await exists(folder) && await closed(), `${name} repeat unlinked`);
      await noDescriptors(folder, `${name} repeat Delete`);
      await until(async () => (await app.workers()) === 0, `${name} repeat worker quiescence`);
      assert.equal(callsByPage.length - callOffset, cut === "provider" || action === "Stop" ? 2 : 0, "reopening and deleting must send nothing");
    }
  }
  for (const [file, hash] of Object.entries(originalHashes)) assert.equal(createHash("sha256").update(await readFile(join(originalDir, file))).digest("hex"), hash);
  console.log("PASS eight Linux Stop/Close/Switch/Delete provider and bitmap drain scenarios, with repeated reopen/close/delete");
  await killApp(app);
}

let lifecycleApp;
try {
  await seed();
  if (offlineLifecycle) {
    lifecycleApp = await launch();
    await checkOfflineLifecycle(lifecycleApp);
  } else if (twoLaneDeparture) {
    await checkTwoLaneDeparture();
  } else {
    await checkCrash();
  }
} finally {
  for (const app of liveApps) await killApp(app);
  modelServer.closeAllConnections();
  await new Promise(resolve => modelServer.close(resolve));
  await rm(userData, { recursive: true, force: true, maxRetries: 8, retryDelay: 120 });
}
