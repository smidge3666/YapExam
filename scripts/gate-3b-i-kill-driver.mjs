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
//
// `mid-call`       the server CONFIRMS receipt of the next request and withholds the reply, so
//                  the kill lands inside a real model call; that page may be re-paid once.
// `between-pages`  replies keep flowing; the kill lands with nothing in flight, so no page
//                  may be re-sent at all.
//
// Requires `npm run build` first (it loads out/main/index.mjs) and `npm run fixtures` for the
// synthetic PDFs.

import { spawn } from "node:child_process";
import { mkdtemp, mkdir, writeFile, copyFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer as createNet } from "node:net";
import { createServer as createHttp } from "node:http";
import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

const mode = process.argv[2] === "between-pages" ? "between-pages" : "mid-call";
const rangeArg = process.argv[process.argv.indexOf("--pages") + 1] ?? "1-8";
const pageRange = rangeArg;
// "1-8" selects 8 pages; a single number selects one.
const pages = (() => {
  const [from, to] = rangeArg.split("-").map(Number);
  const start = from ?? 1;
  const end = to ?? start;
  return Array.from({ length: end - start + 1 }, (_v, i) => start + i);
})();
const PAGE_COUNT = 40;

const REPLY = JSON.stringify({
  sectionHeading: "BAHAGIAN A",
  confidence: 0.93,
  transcript: "1(a) <b>dua</b> jenis sel.",
  blocks: [
    {
      number: "1(a)",
      box: { x: 0.1, y: 0.1, width: 0.5, height: 0.1 },
      children: [],
      stimulusRefs: [],
      figureRefs: [],
      marks: { observations: [{ role: "maximum", label: "[2 markah]", value: 2 }] },
    },
  ],
  figures: [],
});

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
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [] }));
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
    callsByPage.push({ pageDigest, phase: withhold ? "held" : "answered" });
    if (process.env.KILL_DRIVER_DEBUG) {
      console.error(`DBG call ${received} digest=${pageDigest} b64len=${base64.length}`);
    }
    const base = { id: "c", object: "chat.completion.chunk", created: 1, model: "fake-vision" };
    const respond = () => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: REPLY }, finish_reason: null }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 900, completion_tokens: 60, total_tokens: 960 } })}\n\n`);
      res.end("data: [DONE]\n\n");
    };
    if (withhold && mode === "mid-call") {
      // CONFIRMED received, reply withheld: the kill genuinely lands inside the call.
      held.push(respond);
      return;
    }
    respond();
  });
});
await new Promise((r) => modelServer.listen(0, "127.0.0.1", r));
const modelPort = modelServer.address().port;

const SUBJECT = "a".repeat(32);
const SESSION = "b".repeat(32);
const userData = await mkdtemp(join(tmpdir(), "spm-3bi-killdriver-"));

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
    JSON.stringify({ version: 1, id: SUBJECT, name: "Kill driver", createdAt: new Date().toISOString(), settings: { medium: "BM", schemaId: null, customModels: [], roleOverrides: {} }, sessionCount: 1 }),
  );
  // Hash the REAL bytes: a fake digest would make the resulting analysis permanently stale,
  // which is a seeding artefact rather than a product behaviour.
  const hashOf = async (name) => createHash("sha256").update(await readFile(join(dir, name))).digest("hex");
  await writeFile(
    join(dir, "session.json"),
    JSON.stringify({ version: 1, id: SESSION, subjectId: SUBJECT, name: "Kill driver", createdAt: new Date().toISOString(), questionPdf: { fileName: "question.pdf", bytes: 1, sha256: await hashOf("question.pdf") }, schemePdf: { fileName: "scheme.pdf", bytes: 1, sha256: await hashOf("scheme.pdf") }, pairing: "unknown", pairingNote: null }),
  );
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
  const child = spawn("node_modules/electron/dist/electron", ["out/main/index.mjs", `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${userData}`], {
    env: { ...process.env, NODE_ENV: "production" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", () => {});
  child.stderr.on("data", () => {});

  let target = null;
  for (let i = 0; i < 140; i += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      const list = await response.json();
      target = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
      if (target) break;
    } catch {
      /* not up yet */
    }
    await sleep(150);
  }
  if (!target) throw new Error("the app did not expose a CDP page");

  const { default: WebSocket } = await import("ws");
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
  });

  let id = 0;
  const pending = new Map();
  ws.on("message", (raw) => {
    const message = JSON.parse(raw.toString());
    if (message.id && pending.has(message.id)) {
      const entry = pending.get(message.id);
      pending.delete(message.id);
      message.error ? entry.reject(new Error(message.error.message)) : entry.resolve(message.result);
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const messageId = ++id;
      pending.set(messageId, { resolve, reject });
      ws.send(JSON.stringify({ id: messageId, method, params }));
    });
  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? "evaluation failed");
    return result.result.value;
  };
  await send("Runtime.enable");
  await sleep(1500);
  return { child, evaluate, close: () => ws.close() };
}

const stateExpr = `window.harness["analysis:state"]({ subjectId: "${SUBJECT}", sessionId: "${SESSION}" })`;
// The scheme slot is deliberately narrowed to the same range, so the run covers exactly the
// pages this driver reports. `null` would mean "all 40", which is a different experiment.
const startExpr = `window.harness["analysis:start"]({ subjectId: "${SUBJECT}", sessionId: "${SESSION}", questionPageRange: "${pageRange}", schemePageRange: "${pageRange}", questionPageCount: ${PAGE_COUNT}, schemePageCount: ${PAGE_COUNT} })`;
const TOTAL_PAGES = pages.length * 2;
const checkUnits = process.argv.includes("--check-units");

try {
  await seed();

  // ---- process 1: run, then kill at the chosen point ----------------------
  const first = await launch();
  await first.evaluate(`window.harness["provider:save"]({ id: "${"c".repeat(32)}", label: "loopback", baseUrl: "http://127.0.0.1:${modelPort}/v1", apiKey: "sk-driver-dummy", thinkingLevelMap: {}, modelConfigs: [], manualModelIds: [] })`);

  // ---- deterministic kill boundary ---------------------------------------
  //
  // Round 4, finding 1: the previous `between-pages` mode waited for a call COUNT, which let all
  // the pages finish before the kill, and `analysis:start` then correctly began a NEW run. That
  // measured nothing about resuming. The boundary is now a DURABLE COMMIT plus a margin of
  // remaining work, so there is always unfinished work when the kill lands.
  //
  // The run is deliberately larger than the window we let it complete: `TOTAL_PAGES` is the
  // whole selection, and we stop after roughly a third of it is durably committed.
  const targetCommit = Math.max(1, Math.floor(TOTAL_PAGES / 3));

  // Read the durable commit count from main's own log: a reply received is not a commit.
  const countCommits = async () => {
    const text = await readFile(join(userData, "logs", "main.log"), "utf8").catch(() => "");
    return text
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .filter((entry) => entry.scope === "analysis.task.commit" && entry.level === "info").length;
  };

  await first.evaluate(startExpr);

  if (mode === "mid-call") {
    // Wait for SOME durable work, then hold the NEXT request in flight and kill.
    for (let i = 0; i < 600 && (await countCommits()) < 1; i += 1) await sleep(50);
    withhold = true;
    const heldAt = received;
    for (let i = 0; i < 600 && received <= heldAt; i += 1) await sleep(50);
  } else {
    // Between pages: wait until the durable commit count reaches the target, then kill at once.
    for (let i = 0; i < 900 && (await countCommits()) < targetCommit; i += 1) await sleep(50);
  }

  const atKill = await first.evaluate(stateExpr);
  const confirmedInFlight =
    mode === "mid-call" && callsByPage.filter((call) => call.phase === "held").length === 1;
  // Round 4, finding 1: an endpoint call is NOT a commit. Both are reported so the number at the
  // kill is the durable one, not a warm-up count or a receipt.
  const receivedAtKill = received;
  // The kill condition is ASSERTED, not inferred from the mode: these commands must fail loudly
  // if the endpoint did not actually reach the intended state.
  if (mode === "mid-call") {
    const heldCount = callsByPage.filter((call) => call.phase === "held").length;
    if (heldCount !== 1) {
      throw new Error(`mid-call: expected exactly 1 request held in flight at the kill, saw ${heldCount}`);
    }
  } else {
    const inFlight = callsByPage.filter((call) => call.phase === "held").length;
    if (inFlight !== 0) {
      throw new Error(`between-pages: expected nothing in flight at the kill, saw ${inFlight}`);
    }
  }
  // The durable commit count at the kill, from main's own log. This cannot race the in-memory
  // projection the way a state read can, and it is what "committed at kill" means.
  const committedAtKill = await countCommits();
  // Mark the kill in the call log itself: segmentation by "the held call" only works in
  // mid-call mode, and a mode-dependent slice is how the previous audit mixed the two phases.
  callsByPage.push({ pageDigest: "--kill--", phase: "kill" });
  first.child.kill("SIGKILL");
  first.close();
  await sleep(1500);
  held.length = 0; // replies die with the process, exactly as a real kill would

  // ---- process 2: reopen and resume --------------------------------------
  withhold = false;
  const second = await launch();
  const atReopen = received;
  const reopen = await second.evaluate(stateExpr);
  if (checkUnits) await second.evaluate(`(() => {
    window.gate3cEvents = [];
    window.gate3cRemoved = 0;
    window.harness.onAnalysisProgress((event) => window.gate3cEvents.push(event));
    const unsubscribe = window.harness.onAnalysisProgress(() => window.gate3cRemoved++);
    unsubscribe();
  })()`);
  const resume = await second.evaluate(startExpr);
  await sleep(2000 + TOTAL_PAGES * 900);
  const after = await second.evaluate(stateExpr);
  if (checkUnits) {
    const ids = { subjectId: SUBJECT, sessionId: SESSION };
    const unit = (unitId) => second.evaluate(`window.harness['analysis:unit'](${JSON.stringify({ ...ids, unitId })})`);
    const found = await unit("1(a)");
    const missing = await unit("99(a)");
    const invalid = await unit("");
    const { events, removed } = await second.evaluate(`({events: window.gate3cEvents, removed: window.gate3cRemoved})`);
    if (!found?.ok || found.value?.unitId !== "1(a)" || found.value.runId !== resume?.value?.runId ||
      found.value.fragments.length !== pages.length || found.value.marks.length !== 1 ||
      missing?.ok !== true || missing.value !== null || invalid?.ok !== false || invalid.error?.code !== "E_INVALID") {
      throw new Error("Gate 3c unit IPC did not return the expected current, absent and invalid results");
    }
    if (removed !== 0 || !events.some((event) => event.currentPageKey !== null) || events.at(-1)?.status !== "complete" ||
      events.some((event, i) => event.runId !== resume?.value?.runId || event.sessionId !== SESSION || event.subjectId !== SUBJECT ||
        (i > 0 && event.seq <= events[i - 1].seq))) throw new Error("Gate 3c progress or unsubscribe failed");
    console.log(`Gate 3c: ${found.value.fragments.length} fragments, ${found.value.marks.length} mark, ${events.length} scoped progress events, ${removed} after unsubscribe; absent/invalid reads passed`);
  }
  const newCalls = received - atReopen;
  second.child.kill("SIGKILL");
  second.close();
  await sleep(400);

  const log = (await readFile(join(userData, "logs", "main.log"), "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const commits = log.filter((entry) => entry.scope === "analysis.task.commit");

  console.log("");
  console.log(`mode                ${mode}`);
  console.log(`range               ${pageRange} on BOTH slots (${TOTAL_PAGES} pages)`);
  console.log(`confirmed in flight ${confirmedInFlight}`);
  console.log(`state read at kill  pagesDone=${atKill?.value?.pagesDone ?? "?"}`);
  console.log(`endpoint calls at kill ${receivedAtKill} (received; a reply is not a commit)`);
  console.log(`durably committed at kill ${committedAtKill}`);
  console.log(`reopen state        ${JSON.stringify(reopen?.value?.status)} runId=${reopen?.value?.runId}`);
  console.log(`resume runId        ${resume?.value?.runId}`);
  console.log(`same run id         ${resume?.value?.runId === atKill?.value?.runId}`);
  console.log(`new calls on resume ${newCalls}   (pages ${TOTAL_PAGES} − committed ${committedAtKill})`);
  console.log(`final               done=${after?.value?.pagesDone} total=${after?.value?.pagesTotal} failed=${after?.value?.pagesFailed} status=${after?.value?.status}`);
  console.log(`page commits logged ${commits.length}`);
  console.log(`endpoint calls      ${received}`);

  // Per-page audit, segmented on the explicit kill marker.
  const killIndex = callsByPage.findIndex((call) => call.phase === "kill");
  const callsBefore = killIndex >= 0 ? callsByPage.slice(0, killIndex) : callsByPage;
  const callsAfter = killIndex >= 0 ? callsByPage.slice(killIndex + 1) : [];
  // Only calls the endpoint has ANSWERED count as "already finished". A held call was never
  // completed, so re-sending that page is expected and correct; counting it as a re-send would
  // make the in-flight case look like a defect.
  // An ANSWERED pre-kill call means that page finished. A held call never finished, so
  // re-sending it is expected and must not be reported as a defect.
  const answeredBeforeKill = new Set(
    callsBefore.filter((call) => call.phase === "answered").map((call) => call.pageDigest),
  );
  const pagesBeforeKill = answeredBeforeKill;
  const resent = [...answeredBeforeKill].filter((digest) =>
    callsAfter.some((call) => call.pageDigest === digest && call.phase === "answered"),
  );
  console.log(`distinct pages pre-kill ${pagesBeforeKill.size}`);
  console.log(`distinct pages post-kill ${new Set(callsAfter.map((c) => c.pageDigest)).size}`);
  console.log(`already-done pages re-sent ${resent.length === 0 ? "none" : resent.join(",")}`);

  // ---- assertions: the driver fails rather than describing a bad run -------------
  //
  // Round 4, finding 1 asked for the same run id, the final state, and exact call counts in
  // BOTH modes. A driver that only printed them let a broken between-pages case exit 1 without
  // saying which expectation failed, and let an all-pages-finished run look like a resume.
  const failures = [];

  // The kill must have landed with work remaining, or nothing about resuming is measured.
  if (committedAtKill < 1) {
    failures.push(`no page was durably committed before the kill (${committedAtKill})`);
  }
  if (committedAtKill >= TOTAL_PAGES) {
    failures.push(
      `the run finished before the kill (${committedAtKill}/${TOTAL_PAGES}); no work was left to resume`,
    );
  }
  // Same run id: a new run would mean the resume silently discarded committed work.
  if (resume?.value?.runId !== atKill?.value?.runId) {
    failures.push(
      `the resumed run id ${resume?.value?.runId} is not the killed run ${atKill?.value?.runId}`,
    );
  }
  // Final state: every selected page accounted for, none silently dropped.
  const final = after?.value;
  if (final?.status !== "complete" || final?.pagesDone !== TOTAL_PAGES || final?.pagesFailed !== 0) {
    failures.push(
      `final state was done=${final?.pagesDone} total=${final?.pagesTotal} failed=${final?.pagesFailed} status=${final?.status}, expected ${TOTAL_PAGES}/${TOTAL_PAGES} complete with 0 failed`,
    );
  }
  // Exact call budget: one call per page not already committed, plus at most the single
  // in-flight request that a mid-call kill legitimately re-pays.
  const expectedNewCalls = TOTAL_PAGES - committedAtKill;
  if (newCalls !== expectedNewCalls && !(confirmedInFlight && newCalls === expectedNewCalls + 1)) {
    failures.push(
      `expected ${expectedNewCalls} new calls${confirmedInFlight ? " (or +1 for the in-flight page)" : ""}, saw ${newCalls}`,
    );
  }
  // No page the endpoint had already ANSWERED may be requested again, in EITHER mode.
  if (resent.length > 0) {
    failures.push(`already-completed pages were re-sent: ${resent.join(",")}`);
  }
  if (mode === "between-pages" && callsByPage.some((call) => call.phase === "held")) {
    failures.push("between-pages held a request open, so it did not kill between pages");
  }

  if (failures.length > 0) {
    throw new Error(`kill driver expectations failed:\n  - ${failures.join("\n  - ")}`);
  }
} finally {
  modelServer.close();
  await rm(userData, { recursive: true, force: true });
}
