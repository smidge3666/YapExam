// End-to-end smoke test of the Phase 1 deliverable.
//
// Drives the real Electron app over CDP: creates a subject, adds a provider,
// discovers its models, and verifies the read-only gate. No mocks.
import { writeFile } from "node:fs/promises";
import { withTestElectron } from "./test-electron.mjs";
import { join } from "node:path";
import { createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

const results = [];
function check(name, condition, detail = "") {
  results.push({ name, pass: Boolean(condition), detail });
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

// A fake OpenAI-compatible provider so discovery is exercised for real.
async function startFakeProvider() {
  const { createServer: createHttp } = await import("node:http");
  const server = createHttp((req, res) => {
    if (req.url === "/v1/models") {
      if (req.headers.authorization !== "Bearer sk-test-key-123456") {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "bad key" }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          data: [
            { id: "test-vision-model", owned_by: "test", context_length: 128000 },
            { id: "test-reasoning-model", owned_by: "test", context_length: 200000 },
            { id: "test-fast-model", owned_by: "test" },
          ],
        }),
      );
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { server, port: server.address().port };
}

async function run(userData, launch) {
  const cdpPort = await freePort();
  const { server: fake, port: fakePort } = await startFakeProvider();
  let socket;
  try {
    await exercise(userData, cdpPort, fakePort, launch(cdpPort), (ws) => { socket = ws; });
  } finally {
    socket?.terminate();
    const providerClosed = new Promise((resolve) => fake.close(resolve));
    fake.closeAllConnections();
    await providerClosed;
  }
}

async function exercise(userData, cdpPort, fakePort, electron, trackSocket) {
  let exited = false;
  electron.once("close", () => { exited = true; });
  // Wait for the CDP endpoint.
  let target = null;
  for (let i = 0; i < 100 && !exited; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      const list = await res.json();
      target = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
      if (target) break;
    } catch {}
    await sleep(150);
  }
  check("app launches and exposes a page", Boolean(target), target ? "CDP target found" : "no CDP target");

  if (!target) throw new Error("no page target");

  const { default: WebSocket } = await import("ws").catch(() => ({ default: null }));
  if (!WebSocket) throw new Error("ws module unavailable");

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  trackSocket(ws);
  await new Promise((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
  });

  let id = 0;
  const pending = new Map();
  ws.on("message", (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    }
  });

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const messageId = ++id;
      pending.set(messageId, { resolve, reject });
      ws.send(JSON.stringify({ id: messageId, method, params }));
    });

  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? "evaluation failed");
    }
    return result.result.value;
  };

  await send("Runtime.enable");
  await sleep(1200);

  // --- gate 5: read-only with zero providers -----------------------------
  const bootstrap = await evaluate("window.harness['app:bootstrap'](undefined)");
  check("bootstrap resolves", bootstrap?.ok === true);
  check(
    "file explorer is writable with no providers",
    bootstrap?.value?.workspace?.readOnly === false &&
      bootstrap?.value?.workspace?.reason === null,
    JSON.stringify(bootstrap?.value?.workspace),
  );
  check("no providers ship by default", bootstrap?.value?.providers?.length === 0);

  const localSubject = await evaluate(
    `window.harness['subject:create']({ name: 'Local folder', settings: { medium: 'BM', schemaId: null, routing: {} } })`,
  );
  check(
    "subject creation works without a provider",
    localSubject?.ok === true,
    localSubject?.error?.code ?? "",
  );

  // --- providers --------------------------------------------------------
  const saved = await evaluate(
    `window.harness['provider:save'](${JSON.stringify({
      id: null,
      label: "Test Provider",
      baseUrl: `http://127.0.0.1:${fakePort}/v1`,
      apiKey: "sk-test-key-123456",
      thinkingLevelMap: { off: null, low: "low", medium: "medium", high: "high" },
    })})`,
  );
  check("provider saves", saved?.ok === true, saved?.error?.message ?? "");
  check("saved provider reports hasKey", saved?.value?.hasKey === true);
  check("provider summary carries no key field", saved?.value && !("apiKey" in saved.value));

  const discovered = await evaluate(
    `window.harness['provider:test']({ kind: 'saved', providerId: ${JSON.stringify(saved?.value?.id)} })`,
  );
  check("discovery succeeds", discovered?.ok === true && discovered?.value?.ok === true, discovered?.value?.error?.message ?? "");
  check(
    "discovered models are listed",
    discovered?.value?.models?.length === 3,
    `${discovered?.value?.models?.length ?? 0} models`,
  );
  check(
    "model metadata is parsed",
    discovered?.value?.models?.[0]?.contextLength === 128000 &&
      discovered?.value?.models?.[0]?.ownedBy === "test",
  );

  const badKey = await evaluate(
    `window.harness['provider:test']({ kind: 'draft', baseUrl: 'http://127.0.0.1:${fakePort}/v1', apiKey: 'sk-wrong-key-999999' })`,
  );
  check(
    "a bad key is classified as unauthorized",
    badKey?.value?.ok === false && badKey?.value?.error?.kind === "unauthorized",
    badKey?.value?.error?.kind ?? "",
  );

  // The file explorer remains writable; adding a provider changes Settings
  // availability, not subject/session folder permissions.
  const afterProvider = await evaluate("window.harness['app:bootstrap'](undefined)");
  check(
    "file explorer remains writable after provider setup",
    afterProvider?.value?.workspace?.readOnly === false,
  );

  // --- subjects ---------------------------------------------------------
  const subject = await evaluate(
    `window.harness['subject:create']({ name: 'Biology (SPM)', settings: { medium: 'DLP', schemaId: 'spm-science', routing: {} } })`,
  );
  check("subject creates", subject?.ok === true, subject?.error?.message ?? "");
  check("subject settings round-trip", subject?.value?.settings?.medium === "DLP");

  const listed = await evaluate("window.harness['subject:list'](undefined)");
  check("subject is listed", listed?.value?.some((s) => s.id === subject?.value?.id));

  // --- no key in persisted metadata -------------------------------------
  const providersJson = await import("node:fs/promises").then((fs) =>
    fs.readFile(join(userData, "providers.json"), "utf8"),
  );
  check(
    "providers.json contains no API key",
    !providersJson.includes("sk-test-key-123456"),
    providersJson.includes("sk-test-key") ? "KEY LEAKED" : "clean",
  );

  const keyBlob = await import("node:fs/promises").then((fs) =>
    fs.readdir(join(userData, "keys")),
  );
  check("key is stored as a separate encrypted blob", keyBlob.length === 1, keyBlob.join(","));

  const blobBytes = await import("node:fs/promises").then((fs) =>
    fs.readFile(join(userData, "keys", keyBlob[0])),
  );
  check(
    "key blob is not plaintext",
    !blobBytes.toString("utf8").includes("sk-test-key-123456"),
  );

  // --- log redaction ----------------------------------------------------
  const logText = await import("node:fs/promises")
    .then((fs) => fs.readFile(join(userData, "logs", "main.log"), "utf8"))
    .catch(() => "");
  check("main.log exists", logText.length > 0, `${logText.split("\n").filter(Boolean).length} lines`);
  check(
    "main.log contains no API key",
    !logText.includes("sk-test-key-123456"),
    logText.includes("sk-test-key") ? "KEY LEAKED" : "clean",
  );

  // 4a: exercise the write-only field in the real sandboxed renderer. No service probe.
  const canary = 'deepgram-plain-canary-smoke';
  const cleared = await evaluate(`(async()=>{
    const wait=async(fn)=>{for(let i=0;i<100;i++){const v=fn();if(v)return v;await new Promise(r=>setTimeout(r,30));}throw Error('Settings control unavailable');};
    (await wait(()=>document.querySelector('button[title="Settings"]'))).click();
    (await wait(()=>[...document.querySelectorAll('[role="tab"]')].find(t=>t.textContent.toLowerCase().startsWith('providers')))).click();
    const input=await wait(()=>document.querySelector('fieldset:not(:disabled) input[type=password]'));
    input.value=${JSON.stringify(canary)}; input.form.requestSubmit(); return input.value==='';
  })()`);
  check('Deepgram password field clears synchronously on Save',cleared);
  const stt=await evaluate(`window.harness['deepgram:status']()`);
  check('Deepgram status contains presence, no saved credential or default profile', stt.ok && stt.value.configured && stt.value.sttProfile===null && Object.keys(stt.value).sort().join(',')==='configured,storageAvailable,sttProfile,weakStorage');
  check('bootstrap no longer exposes local directory paths', !('schemasDir' in bootstrap.value) && !('userDataPath' in bootstrap.value));
  const fs=await import('node:fs/promises');
  check('Deepgram secret absent from logs, metadata and encrypted blob', (await Promise.all(['logs/main.log','providers.json','keys/deepgram-stt.bin'].map(p=>fs.readFile(join(userData,p))))).every(bytes=>!bytes.includes(canary)));
  check('Deepgram removal leaves model providers alone',(await evaluate(`window.harness['deepgram:deleteCredential']()`)).ok && (await evaluate(`window.harness['provider:list']()`)).value.length===1);

  // --- session creation via explicit slots ------------------------------
  const pdfBytes = Buffer.from(
    "%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
  );
  const questionPath = join(userData, "question-paper.pdf");
  const schemePath = join(userData, "answer-scheme.pdf");
  await writeFile(questionPath, pdfBytes);
  await writeFile(schemePath, pdfBytes);

  // Drive creation through the same main-process path the dialog uses.
  const sessionCreated = await evaluate(`window.harness['session:create']({
    subjectId: ${JSON.stringify(subject?.value?.id)},
    name: '2023 Trial Paper 2',
    pdfs: [
      { slot: 'question', selectionId: 'not-a-real-token' },
      { slot: 'scheme', selectionId: 'not-a-real-token-2' }
    ]
  })`);
  check(
    "session rejects unknown PDF selections",
    sessionCreated?.ok === false,
    sessionCreated?.error?.code ?? "",
  );

}

try {
  await withTestElectron("spm-smoke-", run);
} catch (error) {
  check("smoke run and cleanup completed without throwing", false, String(error));
}

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length > 0) {
  console.log("FAILED:", failed.map((f) => f.name).join(", "));
  process.exitCode = 1;
}
