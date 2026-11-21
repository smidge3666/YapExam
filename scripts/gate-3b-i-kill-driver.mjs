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

const modelServer = createHttp((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    if (req.url.endsWith("/models")) {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [] }));
      return;
    }
    received += 1;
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
  await copyFile("fixtures/40-text.pdf", join(dir, "question.pdf"));
  await copyFile("fixtures/40-text.pdf", join(dir, "scheme.pdf"));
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

try {
  await seed();

  // ---- process 1: run, then kill at the chosen point ----------------------
  const first = await launch();
  await first.evaluate(`window.harness["provider:save"]({ id: "${"c".repeat(32)}", label: "loopback", baseUrl: "http://127.0.0.1:${modelPort}/v1", apiKey: "sk-driver-dummy", thinkingLevelMap: {}, modelConfigs: [], manualModelIds: [] })`);

  // Let a few pages through so there is committed work, then apply the kill policy.
  const warm = Math.max(1, Math.floor(pages.length / 3));
  await first.evaluate(startExpr);
  for (let i = 0; i < 400 && received < warm; i += 1) await sleep(50);
  await sleep(600);

  const beforeHold = await first.evaluate(stateExpr);
  const baseline = received;
  console.log(`warm state          ${JSON.stringify(beforeHold?.value)}`);
  console.log(`warm calls          ${received}`);

  if (mode === "mid-call") {
    withhold = true;
    // Wait until the NEXT request is confirmed received and left unanswered.
    for (let i = 0; i < 400 && received <= baseline; i += 1) await sleep(50);
  } else {
    // Let a few more commit; nothing will be in flight when the kill lands.
    for (let i = 0; i < 400 && received < baseline + 2; i += 1) await sleep(50);
  }

  const atKill = await first.evaluate(stateExpr);
  const confirmedInFlight = mode === "mid-call" && received > baseline;
  // Count pages committed at the moment of the kill from the durable log, which cannot race
  // the in-memory projection the way a state read can.
  const committedAtKill = (await readFile(join(userData, "logs", "main.log"), "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
    .filter((entry) => entry.scope === "analysis.task.commit" && entry.level === "info").length;
  first.child.kill("SIGKILL");
  first.close();
  await sleep(1500);
  held.length = 0; // replies die with the process, exactly as a real kill would

  // ---- process 2: reopen and resume --------------------------------------
  withhold = false;
  const second = await launch();
  const atReopen = received;
  const reopen = await second.evaluate(stateExpr);
  const resume = await second.evaluate(startExpr);
  await sleep(2000 + TOTAL_PAGES * 900);
  const after = await second.evaluate(stateExpr);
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
  console.log(`committed at kill   ${committedAtKill} (durable log) / ${atKill?.value?.pagesDone ?? "?"} (state read)`);
  console.log(`calls at kill       endpoint saw ${baseline + (confirmedInFlight ? 1 : 0)} before the kill`);
  console.log(`reopen state        ${JSON.stringify(reopen?.value?.status)} runId=${reopen?.value?.runId}`);
  console.log(`resume runId        ${resume?.value?.runId}`);
  console.log(`same run id         ${resume?.value?.runId === atKill?.value?.runId}`);
  console.log(`new calls on resume ${newCalls}   (pages ${TOTAL_PAGES} − committed ${committedAtKill})`);
  console.log(`final               done=${after?.value?.pagesDone} total=${after?.value?.pagesTotal} failed=${after?.value?.pagesFailed} status=${after?.value?.status}`);
  console.log(`page commits logged ${commits.length}`);
  console.log(`endpoint calls      ${received}`);
} finally {
  modelServer.close();
  await rm(userData, { recursive: true, force: true });
}
