// End-to-end smoke test of the Phase 1 deliverable.
//
// Drives the real Electron app over CDP: creates a subject, adds a provider,
// discovers its models, and verifies the read-only gate. No mocks.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { withTestElectron, connectTestPage, eventually } from "./test-electron.mjs";
import { dirname, join, resolve } from "node:path";
import { createServer } from "node:net";
import { execFileSync } from "node:child_process";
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

// Only the smoke wrapper can rewrite the fixed production speech URL, and only to loopback.
async function startFakeSpeech(userData, { audioFile = null } = {}) {
  const { WebSocketServer } = await import("ws");
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise((res, rej) => { server.once("listening", res); server.once("error", rej); });
  const stats = { auth: null, url: null, pcm: null, finish: false, takes: 0, frameSizes: [] };
  server.on("connection", (socket, req) => {
    let sentInterim = false;
    stats.takes++;
    stats.auth = req.headers.authorization;
    stats.url = req.url;
    socket.on("message", (data, binary) => {
      if (binary) {
        stats.pcm = [...data]; stats.frameSizes.push(data.length);
        if (stats.interimText && !sentInterim) {
          sentInterim = true;
          socket.send(JSON.stringify({ type:"Results", start:0, is_final:false, channel:{ alternatives:[{ transcript:stats.interimText, words:[] }] } }));
        }
        return;
      }
      if (data.toString() !== '{"type":"CloseStream"}') return;
      stats.finish = true;
      if (stats.emptyFinal) { socket.close(1000); return; }
      const tags = stats.tags ?? ["en"];
      socket.send(JSON.stringify({ type: "Results", start: 0, is_final: true, channel: { alternatives: [{
        transcript: "offline spoken sample", words: tags.map((language, index) => ({
          word: "offline", start: index * 0.1, end: (index + 1) * 0.1, language: language ?? undefined,
        })),
      }] } }));
      socket.close(1000);
    });
  });
  const entry = join(dirname(userData), "smoke-main.mjs");
  await writeFile(entry, `
    const { app } = await import('electron');
    // Fake Chromium input devices only; do NOT bypass either permission handler.
    app.commandLine.appendSwitch('use-fake-device-for-media-stream');
    ${audioFile ? "app.commandLine.appendSwitch('use-file-for-fake-audio-capture', " + JSON.stringify(audioFile) + ");" : ""}
    const nativeFetch = globalThis.fetch;
    globalThis.fetch = (input, init) => {
      if (new URL(typeof input === 'string' || input instanceof URL ? input : input.url).hostname !== '127.0.0.1') {
        throw Error('Only loopback network is allowed in smoke main');
      }
      return nativeFetch(input, init);
    };
    globalThis.WebSocket = new Proxy(globalThis.WebSocket, { construct(target, [source, options]) {
      const url = new URL(source);
      if (url.protocol !== 'wss:' || url.hostname !== 'api.deepgram.com' || url.pathname !== '/v1/listen') {
        throw Error('Unexpected smoke speech route');
      }
      return Reflect.construct(target, [new URL(url.pathname + url.search, 'ws://127.0.0.1:${server.address().port}'), options]);
    } });
    await import(${JSON.stringify(pathToFileURL(resolve("out/main/index.mjs")).href)});
  `);
  return { entry, stats, close: () => new Promise(res => {
    for (const client of server.clients) client.terminate();
    server.close(() => res());
  }) };
}

function voiceFixturePdf() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 480 200] /Resources << >> >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 480 200] /Resources << >> >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  return Buffer.from(pdf + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}

export async function seedVoicePaper(userData, address, pdfBytes, name = "Offline Voice Paper", linked = true,
  { schemeBytes = pdfBytes, status = "complete", fixturePages = null } = {}) {
  const { Harness, createRegistry, defineDoc, defineDocFamily } = await import("@earendil-works/pi-durable");
  const { openNodeSqliteStorage } = await import("@earendil-works/pi-durable/storage/sqlite/node");
  const { BACKGROUND_CONTEXT: context } = await import("@earendil-works/chord/context");
  const { subjectId, sessionId, runId, unitId } = address;
  const dir = join(userData, "subjects", subjectId, "sessions", sessionId);
  const sha = createHash("sha256").update(pdfBytes).digest("hex");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "question.pdf"), pdfBytes);
  const schemeSha = linked ? createHash("sha256").update(schemeBytes).digest("hex") : null;
  if (linked) await writeFile(join(dir, "scheme.pdf"), schemeBytes);
  await writeFile(join(dir, "session.json"), JSON.stringify({ version: 1, id: sessionId, subjectId, name,
    createdAt: new Date().toISOString(), questionPdf: { fileName: "question.pdf", sha256: sha, bytes: pdfBytes.length },
    schemePdf: linked ? { fileName: "scheme.pdf", sha256: schemeSha, bytes: schemeBytes.length } : null,
    pairing: "unknown", pairingNote: null, pageRanges: { question: null, scheme: null },
  }));
  const pageKeys = fixturePages ? Object.keys(fixturePages) : linked ? ["q:01", "q:02", "s:01"] : ["q:01", "q:02"];
  const manifest = defineDoc({ kind: "spm.analysis.manifest", version: 1, scope: "session", initial: () => ({
    runId, status, questionSha256: sha, schemeSha256: schemeSha, pageRanges: { question: null, scheme: null },
    selectedRanges: { question: null, scheme: null }, selectedRangesSaved: true,
    pageKeys: status === "running" ? [...pageKeys, "q:03"] : pageKeys, previous: [],
    pairing: "unknown", pairingReasons: [], pairingCoverage: "none", pairingMissingPages: [], parentTotalMarks: {},
  }), checkpointWhen: () => true });
  const page = defineDocFamily({ kind: "spm.analysis.page", version: 1, scope: "session", family: true, initial: key => {
    const scheme = key.startsWith("s:");
    return {
      runId, status: "committed", slot: scheme ? "scheme" : "question", pageNumber: Number(key.slice(2)),
      pageKey: key, sectionTag: "unspecified", sectionHeading: null,
      units: [{ unitId, questionText: scheme ? "" : "Synthetic Question", isContinuation: key === "q:02", box: scheme ? null : [0.1, 0.1, 0.5, 0.3],
        questionMarks: key === "q:01" ? 2 : null, schemeMaxMarks: scheme ? 3 : null, trailingParentTotal: null,
        scoringRule: scheme ? "any_k_of_n" : "unknown", selectionInstruction: scheme ? "Any two points" : null,
        criteria: scheme ? [{ id: "p2", marks: 2, text: '<b>keyword</b> and <u>anchor</u> <img src="test">' },
          { id: "p1", marks: 1, text: "<u><b>both</b></u>" }] : [], figureRefs: [] }],
      ...fixturePages?.[key],
    };
  }, checkpointWhen: () => true });
  const harness = await Harness.open(await openNodeSqliteStorage(join(dir, "analysis-v5.sqlite")), { registry: createRegistry(), models: () => ({}) }, context);
  try {
    const root = status === "running" ? await harness.root(context) : null;
    await harness.commit(async tx => {
      await tx.doc(manifest);
      for (const key of pageKeys) await tx.doc(page, `${runId}/${key}`, key);
      if (root) {
        const run = defineDoc({ kind: "spm.analysis.runState", version: 1, scope: "conversation", history: "latest", fork: "initial",
          initial: () => ({ runId, status, pageKeys: [...pageKeys, "q:03"], pagesTotal: pageKeys.length + 1,
            pagesDone: pageKeys.length, pagesFailed: 0, modelCalls: pageKeys.length, startedAt: Date.now(), finishedAt: null }),
        });
        await tx.doc(run, root.id);
      }
    }, context);
  } finally { await harness.close(context); }
  return dir;
}

async function run(userData, launch) {
  const cdpPort = await freePort();
  const { server: fake, port: fakePort } = await startFakeProvider();
  let socket;
  try {
    const speech = await startFakeSpeech(userData);
    try {
      await exercise(userData, cdpPort, fakePort, launch(cdpPort, "ignore", speech.entry), (ws) => { socket = ws; }, speech.stats);
    } finally { await speech.close(); }
  } finally {
    socket?.terminate();
    const providerClosed = new Promise((resolve) => fake.close(resolve));
    fake.closeAllConnections();
    await providerClosed;
  }
}

async function exercise(userData, cdpPort, fakePort, electron, trackSocket, speech) {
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
  const runtimeErrors = [];
  const pending = new Map();
  ws.on("message", (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.method === "Runtime.exceptionThrown") runtimeErrors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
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
  const shellGeometry = await evaluate(`(() => {
    const sidebar = document.querySelector('.sidebar-clip'), chrome = document.querySelector('.window-chrome');
    const header = sidebar.querySelector('.sidebar-header'), toggle = chrome.querySelector('.sidebar-toggle'), brand = header.querySelector('.brand-button');
    const r = toggle.getBoundingClientRect(), edge = sidebar.getBoundingClientRect(), c = chrome.getBoundingClientRect();
    const footer = sidebar.querySelector('.sidebar-footer');
    return { seamless: getComputedStyle(sidebar,'::after').width === '1px' && getComputedStyle(chrome).borderBottomWidth === '0px' && getComputedStyle(footer).borderTopWidth === '0px',
      layout: r.left >= edge.right && r.left - edge.right <= 20 && Math.abs(r.top + r.height / 2 - (c.top + c.height / 2)) < 2 && !!footer.querySelector('button[title="Settings"]') && !chrome.querySelector('.brand-button'),
      drag: getComputedStyle(chrome).getPropertyValue('-webkit-app-region') === 'drag' && getComputedStyle(toggle).getPropertyValue('-webkit-app-region') === 'no-drag' && getComputedStyle(brand).getPropertyValue('-webkit-app-region') === 'no-drag',
      width: edge.width, point: { x: r.x+r.width/2, y:r.y+r.height/2 } };
  })()`);
  check('sidebar divider is restored, toggle is outside its right edge and drag regions are safe', shellGeometry.seamless && shellGeometry.layout && shellGeometry.drag);
  await send('Input.dispatchMouseEvent', {type:'mousePressed',button:'left',clickCount:1,...shellGeometry.point});
  await send('Input.dispatchMouseEvent', {type:'mouseReleased',button:'left',clickCount:1,...shellGeometry.point});
  const transition = await evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {const pane=document.querySelector('.sidebar-clip'); resolve({width:pane.getBoundingClientRect().width, inert:pane.inert, reduced:matchMedia('(prefers-reduced-motion: reduce)').matches});})))`);
  check('sidebar collapses with a width transition and inactive hidden controls', transition.inert && (transition.reduced || (transition.width > 0 && transition.width < shellGeometry.width)));
  await sleep(300);
  const collapsedGeometry = await evaluate(`(() => { const b = document.querySelector('.window-chrome .sidebar-toggle'); const r = b.getBoundingClientRect(); return { collapsed: document.querySelector('.sidebar-clip').getBoundingClientRect().width < 1 && r.left < 40 && b.getAttribute('aria-expanded') === 'false', point:{x:r.x+r.width/2,y:r.y+r.height/2} }; })()`);
  check('sidebar toggle stays at the top left when collapsed', collapsedGeometry?.collapsed);
  await send('Input.dispatchMouseEvent', {type:'mousePressed',button:'left',clickCount:1,...collapsedGeometry.point});
  await send('Input.dispatchMouseEvent', {type:'mouseReleased',button:'left',clickCount:1,...collapsedGeometry.point});
  await sleep(300);
  check('sidebar opens again through the same visible toggle', await evaluate(`document.querySelector('.sidebar-clip').getBoundingClientRect().width >= 299 && !document.querySelector('.sidebar-clip').inert && document.querySelector('.window-chrome .sidebar-toggle').getAttribute('aria-expanded') === 'true'`));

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
  check('Deepgram credential input uses themed panel and text colors', await evaluate(`(() => {
    const input = document.querySelector('.deepgram-settings input[type=password]');
    const probe = document.createElement('div'); probe.style.backgroundColor = 'var(--panel)'; probe.style.color = 'var(--text)';
    document.body.append(probe);
    const actual = getComputedStyle(input), expected = getComputedStyle(probe);
    const matches = actual.backgroundColor === expected.backgroundColor && actual.color === expected.color;
    probe.remove(); return matches;
  })()`));

  const stt=await evaluate(`window.harness['deepgram:status']()`);
  check('Deepgram status contains presence, no saved credential or default profile', stt.ok && stt.value.configured && stt.value.sttProfile===null && Object.keys(stt.value).sort().join(',')==='configured,storageAvailable,sttProfile,weakStorage');
  check('bootstrap no longer exposes local directory paths', !('schemasDir' in bootstrap.value) && !('userDataPath' in bootstrap.value));
  const fs=await import('node:fs/promises');
  check('Deepgram secret absent from logs, metadata and encrypted blob', (await Promise.all(['logs/main.log','providers.json','keys/deepgram-stt.bin'].map(p=>fs.readFile(join(userData,p))))).every(bytes=>!bytes.includes(canary)));
  check('Deepgram removal leaves model providers alone',(await evaluate(`window.harness['deepgram:deleteCredential']()`)).ok && (await evaluate(`window.harness['provider:list']()`)).value.length===1);

  // --- session creation via explicit slots ------------------------------
  const pdfBytes = voiceFixturePdf();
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

  // Phase 4b: actual built main + sandbox/preload, synthetic PCM and closed loopback socket.
  const address = { subjectId: subject.value.id, sessionId: "4".repeat(32), runId: "run-smoke", unitId: "1(a)" };
  const dir = await seedVoicePaper(userData, address, pdfBytes);
  const voice = await evaluate(`(async () => {
    const invoke = async (channel, args) => {
      const result = await window.harness[channel](args);
      if (!result.ok) throw Error(channel + ': ' + result.error.code);
      return result.value;
    };
    const address = ${JSON.stringify(address)};
    await invoke('deepgram:setCredential', { credential: ${JSON.stringify(canary)} });
    await invoke('deepgram:setProfile', { sttProfile: 'nova-3-multilingual' });
    await invoke('analysis:state', address);
    const events = [];
    const unsubscribe = window.harness.onVoiceTranscript(e => events.push(e));
    try {
      const started = await invoke('voice:start', address);
      const capture = { ...address, captureId: started.captureId };
      const draft = { ...address, draftId: started.draftId };
      const ack = await invoke('voice:chunk', { ...capture, seq: 0, pcm: new Uint8Array([1, 2, 3, 4]).buffer });
      await invoke('voice:stop', { ...capture, mode: 'finish', reason: 'release', lastSeq: 0 });
      const finalText = 'offline edited sample';
      const reviewed = await invoke('answer:review', { ...draft, text: finalText });
      const sent = await invoke('answer:send', { ...draft, reviewId: reviewed.reviewId, submissionId: 'smoke-submit',
        expectedRevision: 0, finalText, formatId: null, proceedWrong: false });
      await invoke('analysis:closeHarness', address);
      const late = await window.harness['voice:chunk']({ ...capture, seq: 1, pcm: new ArrayBuffer(4) });
      await invoke('analysis:state', address);
      const saved = await invoke('answer:get', address);
      await invoke('analysis:closeHarness', address);
      return { ack, sent, late, saved, events };
    } finally { unsubscribe(); }
  })()`);
  check("built Electron sends header auth, PCM and CloseStream only to loopback",
    speech.auth === `Token ${canary}` && !speech.url?.includes(canary) && speech.pcm?.join(',') === '1,2,3,4' && speech.finish && voice.ack.ackSeq === 0);
  check("built preload receives final words and reloads exact committed answer after Close",
    voice.events.length === 1 && voice.events[0].isFinal && voice.sent.revision === 1 && voice.saved.answer?.rawTranscript === 'offline spoken sample' &&
    voice.saved.answer?.finalText === 'offline edited sample' && voice.late.error?.code === 'E_ANSWER_STALE');
  // 4c: real built renderer with Chromium fake devices, real permissions, and only loopback speech.
  const otherAddress = { ...address, sessionId: "5".repeat(32) };
  const other = await seedVoicePaper(userData, otherAddress, pdfBytes, "Offline Second Paper", false);
  await send("Page.reload");
  const poll = async (expression, label) => {
    for (let i = 0; i < 120; i++) {
      const value = await evaluate(expression);
      if (value) return value;
      await sleep(35);
    }
    throw Error("Timed out: " + label);
  };
  // Owner's Phase 4 manual-testing blockers: empty folders must remain reachable,
  // and selecting a real bundled schema must persist through the subject UI.
  await poll(`[...document.querySelectorAll('.folder-name')].some(el => el.textContent.includes('Local folder'))`, 'empty subject folder');
  await poll(`Boolean(document.querySelector('[aria-label="Collapse Biology (SPM)"]')?.closest('.subject-folder')?.querySelector('.session-entry'))`, 'subject session rows loaded');
  const treeCheck = await evaluate(`(() => {
    const name = [...document.querySelectorAll('.folder-name')].find(el => el.textContent.includes('Biology (SPM)'));
    const folder = name.closest('.subject-folder'), toggle = folder.querySelector('[aria-expanded]');
    const before = folder.querySelectorAll('.session-entry').length;
    toggle.click();
    return before > 0;
  })()`);
  await poll(`document.querySelector('[aria-label="Expand Biology (SPM)"]') !== null`, 'collapsed subject');
  check('Subject folders show sessions and collapse without navigation', treeCheck && await evaluate(`!document.querySelector('[aria-label="Expand Biology (SPM)"]').closest('.subject-folder').querySelector('.session-entry')`));
  await evaluate(`document.querySelector('[aria-label="Expand Biology (SPM)"]').click(); [...document.querySelectorAll('.folder-name')].find(b=>b.textContent.includes('Local folder')).click();`);
  await poll(`document.querySelector('.subject-settings-toggle')?.getAttribute('aria-expanded') === 'false'`, 'subject settings collapsed');
  check('subject settings are hidden by default and the gear reveals them', await evaluate(`(() => {const gear=document.querySelector('.subject-settings-toggle'), panel=document.querySelector('#subject-configuration'); if(!panel.hidden) return false; gear.click(); return true;})()`));
  await poll(`!document.querySelector('#subject-configuration').hidden`, 'subject settings revealed');
  await poll(`document.querySelector('.subject-settings select option[value="spm-science"]') !== null`, 'subject schema choices');
  await evaluate(`(() => {
    const [medium] = document.querySelectorAll('.subject-settings select');
    medium.value = 'DLP'; medium.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await poll(`window.harness['subject:list']().then(r => r.value.some(s => s.name === 'Local folder' && s.settings.medium === 'DLP'))`, 'subject medium auto-saved');
  await poll(`!document.querySelectorAll('.subject-settings select')[1]?.disabled`, 'subject schema ready');
  await evaluate(`(() => {
    const schema = document.querySelectorAll('.subject-settings select')[1];
    schema.value = 'spm-science'; schema.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await poll(`window.harness['subject:list']().then(r => r.value.some(s => s.name === 'Local folder' && s.settings.schemaId === 'spm-science'))`, 'subject schema auto-saved');
  await poll(`!document.querySelectorAll('.subject-settings select')[1]?.disabled`, 'subject save settled');
  check('subject settings need no Save button', await evaluate(`!document.querySelector('.subject-settings button[type=submit]') && document.querySelector('.subject-settings option[value=DLP]').textContent === 'English'`));
  await evaluate(`document.querySelector('.subject-settings-toggle').click()`);
  await poll(`document.querySelector('#subject-configuration').hidden`, 'subject gear hides settings');
  await evaluate(`document.querySelector('[aria-label="Settings for Local folder"]').click()`);
  await poll(`!document.querySelector('#subject-configuration').hidden`, 'sidebar gear reopens settings');
  const configuredSubject = await evaluate(`window.harness['subject:list']().then(r => r.value.find(s => s.name === 'Local folder'))`);
  check('Subject settings save the chosen schema and medium', configuredSubject?.settings?.schemaId === 'spm-science' && configuredSubject?.settings?.medium === 'DLP');

  const before = speech.takes;
  await poll(`Boolean(document.querySelector(".question-paper-page")) || (() => {
    const name = [...document.querySelectorAll(".session-entry-name")].find(el => el.textContent === "Offline Voice Paper");
    name?.closest("button")?.click();
    return Boolean(name);
  })()`, "open seeded answer paper");
  await poll(`document.querySelectorAll(".pdf-overlay-box").length >= 2`, "continuation boxes").catch(async error => {
    const diag = await evaluate(`({ pages: document.querySelectorAll('.pdf-page').length, boxes: document.querySelectorAll('.pdf-overlay-box').length,
      banner: document.body?.innerText.slice(0, 800), toasts: document.querySelector('.toasts')?.innerText })`);
    throw Error(error.message + ': ' + JSON.stringify(diag) + ' ' + runtimeErrors.slice(-2).join('\n'));
  });
  const noLease = await evaluate(`navigator.mediaDevices.getUserMedia({audio:true}).then(s => {s.getTracks().forEach(t=>t.stop());return "allowed";}, e=>e.name)`);
  check("built app denies a microphone request without a live lease", noLease === "NotAllowedError", noLease);
  await evaluate(`document.querySelectorAll(".pdf-overlay-box")[0].click()`);
  const savedSelector = '.pdf-overlay-saved-control:not([hidden])';
  const focusMic = () => evaluate(`document.querySelector('.hold-to-talk').focus()`);
  const readSaved = async (expected) => {
    await poll(`document.querySelector(${JSON.stringify(savedSelector)})`, "saved answer control");
    await poll(`(() => { const b = document.querySelector(${JSON.stringify(savedSelector)}); if (!b) return false;
      if (b.getAttribute('aria-expanded') !== 'true') { b.scrollIntoView({block:'center',inline:'nearest'}); b.click(); }
      return document.querySelector('[data-testid=saved-answer-text]')?.textContent === ${JSON.stringify(expected)};
    })()`, "saved answer popup");
    const result = await evaluate(`document.querySelector('.answer-saved').textContent`);
    await evaluate(`document.querySelector(${JSON.stringify(savedSelector)} + '[aria-expanded=true]')?.click()`);
    return result.includes(expected);
  };
  await poll(`document.querySelector(${JSON.stringify(savedSelector)}) && document.querySelector(".hold-to-talk")?.disabled === false`, "saved panel");
  check("idle composer is a single compact row with direct microphone and hidden Normalize", await evaluate(`(() => {
    const panel = document.querySelector('.answer-panel'), editor = panel.querySelector('textarea');
    return !panel.querySelector('header,.answer-saved') && editor.placeholder.includes('Question') && panel.getBoundingClientRect().height <= 52 &&
      !panel.querySelector('.answer-more') && panel.querySelector('.hold-to-talk').getBoundingClientRect().width > 0 && panel.querySelector('.answer-normalize').hidden &&
      Math.abs(editor.getBoundingClientRect().bottom - panel.querySelector('.answer-send').getBoundingClientRect().bottom) <= 2;
  })()`));
  const samePanel = await evaluate(`(() => {
    const panel = document.querySelector(".answer-panel");
    document.querySelectorAll(".pdf-overlay-box")[1].click();
    return document.querySelector(".answer-panel") === panel && !panel.textContent.includes("offline edited sample");
  })()`);
  check("continuation fragments share the same built answer panel and saved answer", samePanel && await readSaved("offline edited sample") && speech.takes === before);
  await send("Page.bringToFront");
  await focusMic();
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
  await poll(`document.querySelector(".answer-panel")?.textContent.includes("Listening") ||
    [...document.querySelectorAll(".toast")].find(el => /denied|disconnected|intact/.test(el.textContent))?.textContent`, "fake mic and worklet ready");
  const recording = await evaluate(`document.querySelector(".answer-panel")?.textContent.includes("Listening")`);
  if (!recording) throw Error("Fake capture could not start: " + await evaluate(`document.querySelector(".toasts")?.textContent`));
  const videoDenied = await evaluate(`navigator.mediaDevices.getUserMedia({video:true}).then(s=>{s.getTracks().forEach(t=>t.stop());return false;}, e=>e.name==="NotAllowedError")`);
  check("built app denies video even while an audio capture lease is eligible", videoDenied);
  await sleep(240);
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
  await poll(`document.querySelector(".answer-editor textarea")?.value === "offline spoken sample" &&
    !document.querySelector(".answer-editor textarea")?.readOnly`, "finished worklet take").catch(async error => {
    const state = await evaluate(`({ status: document.querySelector('.answer-status')?.textContent,
      focused: document.hasFocus(), active: document.activeElement?.className, toasts: document.querySelector('.toasts')?.textContent })`);
    throw Error(error.message + ': ' + JSON.stringify(state) + ` (${speech.frameSizes.length} frames, finished=${speech.finish})`);
  });
  check("local worklet sends nominal and trailing PCM frames to loopback", speech.takes === before + 1 &&
    speech.frameSizes.slice(1).includes(3200) && speech.frameSizes.at(-1) > 0 && speech.frameSizes.at(-1) < 3200);
  await evaluate(`document.querySelector('.answer-send[aria-label="Send"]').click()`);
  await readSaved("offline spoken sample");
  const afterRelease = await evaluate(`navigator.mediaDevices.getUserMedia({audio:true}).then(s=>{s.getTracks().forEach(t=>t.stop());return false;}, e=>e.name==="NotAllowedError")`);
  check("Send shows committed answer and release revokes audio permission", afterRelease);

  const voiceLogs = await Promise.all([join(userData, 'logs/main.log'), join(dir, 'agent-log.jsonl')].map(path => readFile(path, 'utf8')));
  check("built-main logs omit answer text and credential", voiceLogs.every(log => !log.includes(canary) && !log.includes('offline spoken sample') && !log.includes('offline edited sample')));

  const watchTracks = () => evaluate(`(() => {
    // Observe the actual fake-device tracks. Do not intercept permissions or replace the worklet.
    window.__fakeAudioTracks = [];
    window.confirm = () => { throw Error("Unexpected native confirmation"); };
    const getMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => {
      const stream = await getMedia(constraints);
      window.__fakeAudioTracks.push(...stream.getAudioTracks());
      return stream;
    };
  })()`);
  await watchTracks();
  const space = type => send("Input.dispatchKeyEvent", { type, key: " ", code: "Space", windowsVirtualKeyCode: 32 });
  const openPaper = async name => {
    await poll(`[...document.querySelectorAll(".session-entry-name")].some(el=>el.textContent===${JSON.stringify(name)})`, name);
    await evaluate(`[...document.querySelectorAll(".session-entry-name")].find(el=>el.textContent===${JSON.stringify(name)}).closest("button").click()`);
    await poll(`document.querySelector(".page-bar h1")?.textContent === ${JSON.stringify(name)}`, "active paper");
  };
  const openAnswer = async () => {
    await poll(`Boolean(document.querySelector(".pdf-overlay-box"))`, "box");
    await evaluate(`document.querySelector(".pdf-overlay-box").click()`);
    await poll(`document.querySelector(".hold-to-talk")?.disabled === false`, "answer ready");
  };
  const startHeld = async () => {
    await send("Page.bringToFront");
    await focusMic();
    await space("keyDown");
    await poll(`Boolean(document.querySelector(".discard-confirm")) || document.querySelector(".answer-panel")?.textContent.includes("Listening")`, "hold or discard confirmation");
    if (await evaluate(`Boolean(document.querySelector(".discard-confirm"))`)) {
      await space("keyUp");
      await evaluate(`document.querySelector(".discard-confirm").click();`);
      await poll(`!document.querySelector(".answer-discard") && !document.querySelector(".hold-to-talk").disabled`, "discard accepted");
      await focusMic();
      await space("keyDown");
    }
    await poll(`document.querySelector(".answer-panel")?.textContent.includes("Listening")`, "fake mic live");
  };

  for (const [tone, tags] of [["orange", ["ms", "ms", "ms", "ms", "fr"]], ["red", ["fr"]], ["neutral", [null]]]) {
    speech.tags = tags;
    await startHeld();
    await sleep(130);
    await space("keyUp");
    await poll(`Boolean(document.querySelector(".answer-warning.${tone}"))`, `${tone} warning`);
    const sendEnabled = () => evaluate(`document.querySelector('.answer-send[aria-label="Send"]')?.disabled === false`);
    if (tone !== "red") {
      check(`built answer panel shows ${tone} without blocking Send`, await sendEnabled());
    } else {
      const blocked = !await sendEnabled();
      await evaluate(`[...document.querySelectorAll(".answer-warning button")].find(b=>b.textContent==="Proceed anyway").click()`);
      const permitted = await sendEnabled();
      await evaluate(`document.querySelector(".answer-editor textarea").focus()`);
      await send("Input.insertText", { text: "Edited" });
      await poll(`document.querySelector(".answer-editor textarea")?.value.includes("Edited")`, "manual edit");
      check("built red override allows Send but resets on edit", blocked && permitted && !await sendEnabled());
      await focusMic();
      const beforeRetake = speech.takes;
      await space("keyDown");
      await space("keyUp");
      await poll(`Boolean(document.querySelector(".discard-cancel"))`, "in-panel retake confirmation");
      await evaluate(`document.querySelector(".discard-cancel").click()`);
      check("declining a retake preserves edited and saved wording without connecting", speech.takes === beforeRetake &&
        await evaluate(`document.querySelector(".answer-editor textarea")?.value.includes("Edited")`) && await readSaved("offline spoken sample"));

    }
  }
  speech.tags = undefined;

  // Clearing a reviewed spoken draft must not leave a phantom discard prompt.
  // Keep provenance if the student types wording again before starting a new take.
  await evaluate(`document.querySelector(".answer-editor textarea").focus()`);
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: 2 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: 2 });
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
  await poll(`document.querySelector(".answer-editor textarea")?.value === ""`, "cleared reviewed draft");
  check("clearing reviewed wording hides warning but preserves saved answer", await evaluate(`!document.querySelector(".answer-warning")`) && await readSaved("offline spoken sample"));
  await send("Input.insertText", { text: " " });
  await focusMic();
  await space("keyDown");
  await poll(`document.querySelector(".answer-panel")?.textContent.includes("Listening")`, "blank retake starts without confirmation");
  check("blank or whitespace-only reviewed draft starts a retake without discard dialog", await evaluate(`!document.querySelector(".answer-discard")`));
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await space("keyUp");
  await poll(`document.querySelector('.hold-to-talk')?.getAttribute('aria-pressed') === 'false' && !document.querySelector('.answer-editor textarea')?.readOnly`, "blank retake cancellation");


  const toggleMic = async () => {
    const point = await evaluate(`(() => { const r = document.querySelector('.hold-to-talk').getBoundingClientRect(); return { x:r.x+r.width/2,y:r.y+r.height/2 }; })()`);
    await send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, ...point });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, ...point });
  };
  await toggleMic();
  await poll(`document.querySelector(".answer-panel")?.textContent.includes("Listening")`, "click toggles dictation on");
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await poll(`document.querySelector('.hold-to-talk')?.getAttribute('aria-pressed') === 'false' && !document.querySelector('.answer-editor textarea')?.readOnly`, "Escape cancellation");
  check("click starts capture and Escape cancels without producing a draft",
    await evaluate(`window.__fakeAudioTracks.at(-1)?.readyState === "ended" && document.querySelector(".answer-editor textarea")?.value === ""`));
  const beforeToggle = speech.takes;
  await toggleMic();
  await poll(`document.querySelector('.answer-status')?.textContent.includes('Listening')`, "click starts a second take");
  await sleep(180);
  await toggleMic();
  await poll(`document.querySelector('.answer-editor textarea')?.value === 'offline spoken sample' && !document.querySelector('.answer-editor textarea')?.readOnly`, "click stops and reviews dictation");
  check("toggle dictation releases tracks, yields editable text and makes one speech connection", speech.takes === beforeToggle + 1 &&
    await evaluate(`window.__fakeAudioTracks.at(-1)?.readyState === 'ended' && document.querySelector('.hold-to-talk')?.getAttribute('aria-pressed') === 'false'`));

  // Exercise a genuine error notification from loopback, then use pointer input,
  // not HTMLElement.click(), for its close button and the underlying composer.
  speech.emptyFinal = true;
  await startHeld();
  await sleep(130);
  await space("keyUp");
  await poll(`[...document.querySelectorAll('.toast')].some(el=>el.textContent.includes('No final speech was received'))`, 'empty speech notification');
  await poll(`!document.querySelector('.answer-editor textarea')?.readOnly`, 'failed capture released composer');
  const clickPoint = async point => {
    if (process.env.SPM_NATIVE_MOUSE === "1") {
      const origin = await evaluate(`({ x: window.screenX, y: window.screenY, scale: window.devicePixelRatio })`);
      execFileSync("xdotool", ["mousemove", String(Math.round((origin.x + point.x) * origin.scale)),
        String(Math.round((origin.y + point.y) * origin.scale)), "click", "1"]);
      await sleep(100);
    } else {
      await send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, ...point });
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, ...point });
    }
  };
  const geometry = await evaluate(`(() => {
    const stack = document.querySelector('.toasts'), chrome = document.querySelector('.window-chrome');
    const toast = [...stack.querySelectorAll('.toast')].find(el=>el.textContent.includes('No final speech was received'));
    const button = toast.querySelector('button[aria-label="Dismiss notification"]');
    const b = button.getBoundingClientRect(), t = toast.getBoundingClientRect(), c = chrome.getBoundingClientRect();
    return { belowChrome: t.top >= c.bottom, passesGaps: getComputedStyle(stack).pointerEvents === 'none',
      interactive: getComputedStyle(toast).pointerEvents === 'auto',
      noDrag: getComputedStyle(toast).getPropertyValue('-webkit-app-region') === 'no-drag',
      close: { x: b.x + b.width / 2, y: b.y + b.height / 2 } };
  })()`);
  check("voice notification stays below window chrome and only its cards intercept input", geometry.belowChrome && geometry.passesGaps && geometry.interactive && geometry.noDrag);
  const composerPoint = await evaluate(`(() => { const b = document.querySelector('.answer-editor textarea').getBoundingClientRect();
    return { x: b.x + 12, y: b.y + b.height / 2 }; })()`);
  await clickPoint(composerPoint);
  check("composer remains clickable with speech failure notification visible", await evaluate(`document.activeElement === document.querySelector('.answer-editor textarea')`));
  await clickPoint(geometry.close);
  await poll(`![...document.querySelectorAll('.toast')].some(el=>el.textContent.includes('No final speech was received'))`, 'voice notification dismissed by pointer');
  check("voice failure notification can be dismissed with pointer input", true, process.env.SPM_NATIVE_MOUSE === "1" ? "native X11" : "CDP");
  speech.emptyFinal = false;

  // 4c.5: type with no STT configuration, use persisted shortcuts, inspect existing scheme evidence.
  const dispatch = (type, key, code, windowsVirtualKeyCode, modifiers = 0, text) =>
    send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode, modifiers, text });
  const focusComposer = () => evaluate(`document.querySelector('.answer-editor textarea').focus()`);
  const byText = (selector, text) => `[...document.querySelectorAll(${JSON.stringify(selector)})].find(el=>el.textContent===${JSON.stringify(text)})`;
  const clickText = (selector, text) => evaluate(`${byText(selector, text)}.click()`);
  const typedStatus = () => evaluate(`window.harness['answer:get'](${JSON.stringify(otherAddress)})`);
  check("debug mode starts OFF and does not render linked criteria", await evaluate(`!document.querySelector('.answer-debug') && !document.querySelector('.answer-panel').textContent.includes('keyword')`));
  await openPaper("Offline Second Paper");
  await openAnswer();
  const blankBadge = await evaluate(`!document.querySelector('.pdf-overlay-saved-control:not([hidden])')`);
  const typedTakes = speech.takes;
  await focusComposer();
  await send("Input.insertText", { text: "typed" });
  await dispatch("keyDown", " ", "Space", 32, 0, " ");
  await space("keyUp");
  await send("Input.insertText", { text: "without a microphone" });
  await poll(`document.querySelector('.answer-editor textarea')?.value === 'typed without a microphone'`, "Space types inside composer");
  check("Normalize appears for a nonempty typed draft", await evaluate(`!document.querySelector('.answer-normalize').hidden && document.querySelector('.answer-normalize').getBoundingClientRect().width > 0`));
  const sttCleared = await evaluate(`window.harness['deepgram:deleteCredential']().then(r => r.ok)`);
  check("bare Space types in the focused composer without starting capture", speech.takes === typedTakes &&
    await evaluate(`window.__fakeAudioTracks.length > 0 && window.__fakeAudioTracks.every(track=>track.readyState==='ended') && !document.querySelector('.answer-preview')`));
  await evaluate(`document.querySelector('.answer-close').click()`);
  await poll(`Boolean(document.querySelector(".discard-cancel"))`, "in-panel close confirmation");
  await evaluate(`document.querySelector(".discard-cancel").click()`);
  check("declining discard preserves unsent typed wording and does not mark it Answered", blankBadge &&
    await evaluate(`document.querySelector('.answer-editor textarea')?.value === 'typed without a microphone' && !document.querySelector('.pdf-overlay-saved-control:not([hidden])')`));
  const noNormalize = await evaluate(`document.querySelector('.answer-normalize[aria-label="Normalize"]').disabled`);
  await evaluate(`document.querySelector('.answer-send[aria-label="Send"]').click()`);
  await poll(`document.querySelector('.pdf-overlay-saved-control:not([hidden])') !== null`, "typed SQLite ACK");
  check("Send works without a Deepgram credential or Formatter and shows no language warning", sttCleared && noNormalize && speech.takes === typedTakes &&
    await readSaved('typed without a microphone') && await evaluate(`!document.querySelector('.answer-warning')`));
  for (const [index, mods] of [[2, 2], [3, 4]]) { // Ctrl and Cmd respectively.
    await focusComposer();
    await send("Input.insertText", { text: `typed revision ${index}` });
    await dispatch("keyDown", "Enter", "Enter", 13, mods);
    await dispatch("keyUp", "Enter", "Enter", 13, mods);
    await readSaved(`typed revision ${index}`);
  }

  const openAnswerSettings = async () => {
    await evaluate(`document.querySelector('button[title="Settings"]').click()`);
    await poll(`!!document.querySelector('.answer-preferences')`, "answer preferences");
  };
  const armBinding = () => evaluate(`(() => { const b = ${byText(".answer-preferences button", "Change shortcut")}; b.focus(); b.click(); })()`);
  const closeSettings = async () => {
    await evaluate(`document.querySelector('button[title="Close settings"]').click()`);
    await poll(`!document.querySelector('.answer-preferences')`, "close settings");
  };
  await openAnswerSettings();
  check("Settings shows Space and Debug mode defaults to unchecked", await evaluate(`document.querySelector('.answer-preferences').textContent.includes('Current shortcut: Space') && !document.querySelector('.answer-preferences input[type=checkbox]').checked`));
  await armBinding();
  let reserved = true;
  for (const [key, code] of [["Escape", 27], ["Enter", 13], ["Backspace", 8], ["Tab", 9]]) {
    await dispatch("keyDown", key, key, code);
    await dispatch("keyUp", key, key, code);
    reserved &&= await evaluate(`document.querySelector('.answer-preferences [role=status]').textContent.includes('are reserved') && document.querySelector('.answer-preferences').textContent.includes('Current shortcut: Space')`);
  }
  check("shortcut capture rejects Escape, Enter, Backspace and Tab with inline feedback", reserved);
  await armBinding();
  await dispatch("keyDown", "F2", "F2", 113);
  await dispatch("keyUp", "F2", "F2", 113);
  await poll(`document.querySelector('.answer-preferences')?.textContent.includes('Current shortcut: F2')`, "F2 binding");
  await evaluate(`document.querySelector('.answer-preferences input[type=checkbox]').click()`);
  const beforePreferenceReload = await evaluate("performance.timeOrigin");
  await send("Page.reload");
  await poll(`performance.timeOrigin !== ${beforePreferenceReload} && !!document.querySelector('button[title="Settings"]')`, "reload preferences");
  await send("Page.bringToFront");
  await watchTracks();
  await openAnswerSettings();
  check("custom shortcut and debug toggle persist across renderer reload", await evaluate(`document.querySelector('.answer-preferences').textContent.includes('Current shortcut: F2') && document.querySelector('.answer-preferences input[type=checkbox]').checked`));
  await closeSettings();
  await openPaper("Offline Second Paper");
  await openAnswer();
  const typed = (await typedStatus()).value?.answer;
  check("Ctrl+Enter and Cmd+Enter show the final revision after reopening; typed evidence is unassessed", typed?.revision === 3 &&
    typed.finalText === "typed revision 3" && typed.rawTranscript === "" && typed.segments.length === 0 &&
    typed.language.status === "unassessed" && typed.language.basis === "typed_only" && !typed.language.proceeded);
  await evaluate(`document.querySelector('.answer-debug summary').click()`);
  check("debug mode handles a unit without linked criteria", await evaluate(`document.querySelector('.answer-debug').open && document.querySelector('.answer-debug').textContent.includes('No marking scheme criteria linked') && !document.querySelector('.answer-debug ol')`));
  await openPaper("Offline Voice Paper");
  await openAnswer();
  check("debug mode renders the ordered scheme projection and only allowlisted keyword markup", await evaluate(`(() => {
    const details = document.querySelector('.answer-debug');
    if (!details || details.open) return false;
    details.querySelector('summary').click();
    const dd = [...details.querySelectorAll('dd')].map(el=>el.textContent);
    const ids = [...details.querySelectorAll('li code')].map(el=>el.textContent);
    return details.open && details.querySelector('summary').textContent === 'Debug — Marking Scheme' &&
      JSON.stringify(dd) === JSON.stringify(['1(a)', 'unspecified', '2', '3', 'any_k_of_n', 'Any two points', 'mark_mismatch']) &&
      ids.join() === 'p2,p1' && details.querySelector('li').textContent.includes('2 marks') &&
      details.querySelector('b')?.textContent === 'keyword' && details.querySelector('u')?.textContent === 'anchor' &&
      details.querySelector('u b')?.textContent === 'both' && !details.querySelector('img') && details.textContent.includes('<img src="test">');
  })()`));
  const sttRestored = await evaluate(`window.harness['deepgram:setCredential']({credential:${JSON.stringify(canary)}}).then(r=>r.ok)`);
  if (!sttRestored) throw Error("could not restore the synthetic STT credential");
  check("Mic icon exposes F2 in its accessible label and tooltip", await evaluate(`(() => {
    const button = document.querySelector('.hold-to-talk');
    return button.title.includes('F2') && button.getAttribute('aria-label').includes('F2');
  })()`));
  const waitForListening = label => poll(`document.querySelector('.answer-status')?.textContent.includes('Listening')`, label).catch(async error => {
    const state = await evaluate(`({ status: document.querySelector('.answer-status')?.textContent,
      focused: document.hasFocus(), active: document.activeElement?.tagName, toasts: document.querySelector('.toasts')?.textContent })`);
    throw Error(error.message + ': ' + JSON.stringify(state));
  });
  await send("Page.bringToFront");
  await focusComposer();
  await dispatch("keyDown", "F2", "F2", 113);
  await waitForListening("custom F2 starts while composer is focused");
  await sleep(150);
  await dispatch("keyUp", "F2", "F2", 113);
  await poll(`document.querySelector('.answer-editor textarea')?.value === 'offline spoken sample'`, "custom F2 release");
  check("custom F2 records and releases from the focused composer using the fake device", await evaluate(`window.__fakeAudioTracks.at(-1)?.readyState === 'ended'`));

  await openAnswerSettings();
  await armBinding();
  await dispatch("keyDown", "Control", "ControlLeft", 17, 2);
  await dispatch("keyDown", " ", "Space", 32, 2);
  await dispatch("keyUp", " ", "Space", 32, 2);
  await dispatch("keyUp", "Control", "ControlLeft", 17);
  await poll(`document.querySelector('.answer-preferences').textContent.includes('Current shortcut: Ctrl+Space')`, "modified binding");
  await closeSettings();
  await openPaper("Offline Voice Paper");
  await openAnswer();
  await send("Page.bringToFront");
  await focusComposer();
  await dispatch("keyDown", "Control", "ControlLeft", 17, 2);
  await dispatch("keyDown", " ", "Space", 32, 2);
  await waitForListening("Ctrl+Space in composer");
  await sleep(150);
  await dispatch("keyUp", "Control", "ControlLeft", 17);
  await poll(`document.querySelector('.answer-editor textarea')?.value === 'offline spoken sample'`, "modifier releases before primary key");
  await space("keyUp");
  check("Ctrl+Space binds and releases cleanly even when Ctrl lifts first", await evaluate(`window.__fakeAudioTracks.at(-1)?.readyState === 'ended'`));
  await openAnswerSettings();
  await clickText(".answer-preferences button", "Reset to default");
  await evaluate(`document.querySelector('.answer-preferences input[type=checkbox]').click()`);
  await closeSettings();
  await openPaper("Offline Voice Paper");
  await openAnswer();
  check("reset restores Space and turning OFF removes the debug block", await evaluate(`document.querySelector('.hold-to-talk').getAttribute('aria-label').includes('Space') && !document.querySelector('.answer-debug')`));

  // Three real session exit controls must stop local tracks before awaiting the main barrier.
  const noMic = () => evaluate(`navigator.mediaDevices.getUserMedia({audio:true}).then(s=>{s.getTracks().forEach(t=>t.stop());return false;}, e=>e.name==="NotAllowedError")`);
  for (const action of ["Close", "Switch", "Delete session"]) {
    await startHeld();
    const live = await evaluate(`window.__fakeAudioTracks.at(-1)?.readyState === "live"`);
    if (action === "Switch") {
      await evaluate(`document.querySelector('.window-control[title="Show sidebar"]')?.click()`);
      await openPaper("Offline Second Paper");
    } else {
      await evaluate(`[...document.querySelectorAll(".page-bar button")].find(b=>b.textContent===${JSON.stringify(action)}).click()`);
      await poll(`!document.querySelector(".question-paper-page")`, "departed paper");
    }
    await space("keyUp");
    check(`${action} leaves no active fake audio tracks or permission`, live &&
      await evaluate(`window.__fakeAudioTracks.every(track=>track.readyState==="ended")`) && await noMic());
    if (action !== "Delete session") { await openPaper("Offline Voice Paper"); await openAnswer(); }
  }
  check("Delete removed only the selected session after capture teardown",
    await fs.access(dir).then(() => false, error => error.code === "ENOENT") && await fs.access(other).then(() => true, () => false));
}

// A focused built-app schema editor acceptance, using the same disposable
// profile and CDP infrastructure as the rest of this smoke script.
async function runSchemaEditor(userData, launch) {
  const port = await freePort();
  const electron = launch(port, "ignore");
  const page = await connectTestPage(port, electron);
  const { evaluate, send } = page;
  const poll = (expression, label) => eventually(() => evaluate(`Boolean(${expression})`), label);
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const choose = async (selector, value) => {
    await evaluate(`(() => {const el=document.querySelector(${JSON.stringify(selector)});el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  };
  const key = async (key, code, modifiers = 0) => {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key, code, modifiers });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key, code, modifiers });
  };
  const bundledPath = resolve("resources/schemas/spm-science.md");
  const copyPath = join(userData, "schemas/spm-science.md");
  const original = await readFile(bundledPath, "utf8");
  const field = '[data-schema-field="matching_policy.bold_underline"]';
  const editor = ".schema-notebook .cm-content";
  const text = "\n\n## Underlining test\n\n- Underlined definitions need keywords.";
  const finalText = text.slice(0, -1) + " and examples.";
  const selectScience = async () => {
    await click('[data-schema-id="spm-science"]');
    await poll(`document.querySelector('[data-schema-id="spm-science"]').getAttribute("aria-pressed")==="true" && document.querySelector(${JSON.stringify(field)}) && document.querySelector(${JSON.stringify(editor)})`, "science schema detail");
  };
  const end = async () => {
    await evaluate(`document.querySelector(${JSON.stringify(editor)}).focus()`);
    await key("End", "End", 2);
  };
  try {
    await poll('Boolean(document.querySelector(".sidebar-footer .nav-item"))', "app startup");
    const subject = await evaluate(`window.harness['subject:create']({name:'Schema editor subject',settings:{medium:'DLP',schemaId:'spm-science',routing:{}}})`);
    check("subject already points to bundled schema", subject.ok);
    await click(".sidebar-footer .nav-item");
    await evaluate('[...document.querySelectorAll("[role=tab]")].find(b=>b.textContent==="Schemas").click()');
    await poll(`Boolean(document.querySelector('[data-schema-id="spm-science"]'))`, "schema list");
    await selectScience();
    check("schema opens by name with settings and a formatted read-only body", await evaluate(`(() => {
      const notebook=document.querySelector(${JSON.stringify(editor)});
      return document.querySelector('[data-schema-id="spm-science"] strong').textContent==='SPM Science (Paper 2)' &&
        notebook.getAttribute('aria-readonly')==='true' && notebook.getAttribute('contenteditable')==='false' &&
        Boolean(notebook.querySelector('.notebook-heading')) && !document.querySelector('.schema-file-editor textarea') &&
        !notebook.textContent.includes('schema_id: spm-science');
    })()`));
    check("settings uses one title and only the divider below its tabs", await evaluate(`(() => {
      const settings = document.querySelector(".settings-page"), bar = settings.querySelector(".page-bar"), tabs = settings.querySelector(".tabs");
      return bar.querySelector("h1").textContent === "Settings" && !bar.querySelector(".section-label") &&
        getComputedStyle(bar).borderBottomWidth === "0px" && getComputedStyle(tabs).borderBottomWidth !== "0px" &&
        tabs.getBoundingClientRect().top - bar.getBoundingClientRect().bottom < 30;
    })()`));
    check("schema groups are unboxed and save actions follow the notebook in normal flow", await evaluate(`(() => {
      const actions = document.querySelector(".schema-actions"), notebook = document.querySelector(".schema-notebook");
      return [...document.querySelectorAll(".schema-settings-group")].every(g => getComputedStyle(g).borderTopWidth === "0px") &&
        getComputedStyle(actions).position === "static" &&
        actions.getBoundingClientRect().top >= notebook.getBoundingClientRect().bottom &&
        !document.querySelector('[data-schema-field="matching_policy.alternative_separators"]');
    })()`));
    const allowed = '[data-schema-field="language.by_medium.DLP.allowed"]';
    const normalize = '[data-schema-field="language.by_medium.DLP.normalize_to"]';
    await click(allowed + " summary");
    await poll(`document.querySelector(${JSON.stringify(allowed)}).open`, "allowed language dropdown");
    check("allowed languages are a multi-select dropdown with readable names", await evaluate(`(() => {
      const picker = document.querySelector(${JSON.stringify(allowed)});
      return picker.querySelectorAll("input:checked").length === 2 && picker.querySelector("summary").textContent.includes("English") &&
        picker.querySelector("summary").textContent.includes("Malay") && document.querySelector(${JSON.stringify(normalize)}).tagName === "SELECT";
    })()`));
    await click(allowed + ' input[value="ms"]');
    await poll(`document.querySelector(${JSON.stringify(normalize)}).options.length === 1`, "normalization choices follow allowed languages");
    check("unchecking a language changes the draft and normalization choices", await evaluate(`!document.querySelector(".schema-actions .primary-button").disabled &&
      !document.querySelector(${JSON.stringify(allowed + ' input[value="ms"]')}).checked &&
      document.querySelector(${JSON.stringify(normalize)}).value === "en"`));
    await click(".schema-actions .secondary-button");
    await poll(`document.querySelector(${JSON.stringify(normalize)}).options.length === 2 && document.querySelector(".schema-actions .primary-button").disabled`, "cancel language edit");
    await choose(field, "required_exact");
    await click(".schema-pencil");
    await poll(`document.querySelector(${JSON.stringify(editor)}).getAttribute('contenteditable') === 'true'`, "notebook editable");
    await end();
    await key("Enter", "Enter");
    await key("Enter", "Enter");
    await send("Input.insertText", { text: "## Underlining test" });
    await key("Enter", "Enter");
    await key("Enter", "Enter");
    await send("Input.insertText", { text: "- Underlined definitions need keywords." });
    await poll(`document.querySelector(${JSON.stringify(editor)}).textContent.includes('Underlined definitions need keywords.')`, "inserted notebook text");
    await key("Backspace", "Backspace");
    await send("Input.insertText", { text: " and examples." });
    await click(".schema-pencil");
    await poll(`document.querySelector(${JSON.stringify(editor)}).textContent.includes('and examples.')`, "edited bullet");
    check("heading and bullet appear formatted in the same notebook after in-place editing", await evaluate(`(() => {
      const notebook=document.querySelector(${JSON.stringify(editor)});
      return [...notebook.querySelectorAll('.notebook-heading')].some(n=>n.textContent.includes('Underlining test')) &&
        [...notebook.querySelectorAll('.cm-line')].some(n=>n.textContent.includes('Underlined definitions need keywords and examples.') && n.querySelector('.notebook-bullet'));
    })()`));
    check("bundled editor offers Save as your copy", await evaluate('document.querySelector(".schema-actions .primary-button").textContent === "Save as your copy"'));
    await click(".schema-actions .primary-button");
    await poll('document.querySelector(".schema-status")?.textContent === "Saved"', "schema save");
    const saved = await readFile(copyPath, "utf8");
    const expected = original.replace("bold_underline: required_near_exact", 'bold_underline: "required_exact"') + finalText;
    check("save changes only the selected setting and edited body, preserving all other bytes", saved === expected,
      saved === expected ? "" : (() => { let i=0; while(i<saved.length&&i<expected.length&&saved[i]===expected[i]) i++; return `first difference at ${i}; actual ${JSON.stringify(saved.slice(Math.max(0,i-25),i+80))}; expected ${JSON.stringify(expected.slice(Math.max(0,i-25),i+80))}`; })());
    if (saved !== expected) {
      const expectedPath = join(userData, "expected-schema.md");
      await writeFile(expectedPath, expected);
      try { execFileSync("diff", ["-u", expectedPath, copyPath], { stdio: ["ignore", "pipe", "pipe"] }); }
      catch (error) { console.log(String(error.stdout ?? "").split("\n").slice(2).join("\n")); }
    }
    check("bundled original is untouched", await readFile(bundledPath, "utf8") === original);
    await click('[data-schema-id="spm-sejarah"]');
    await poll(`document.querySelector('[data-schema-id="spm-sejarah"]').getAttribute("aria-pressed")==="true"`, "other schema");
    await selectScience();
    check("reopen shows the saved exact matching choice and still uses the same schema ID", await evaluate(`document.querySelector(${JSON.stringify(field)}).value === "required_exact" && document.querySelector(".schema-actions .primary-button").textContent==="Save"`) &&
      (await evaluate(`window.harness['subject:list']().then(r=>r.value.find(s=>s.name==='Schema editor subject').settings.schemaId)`)) === "spm-science");
    await choose(field, "required_near_exact");
    await click(".schema-pencil");
    await end();
    await key("Home", "Home", 8);
    await key("Backspace", "Backspace");
    await poll(`!document.querySelector(${JSON.stringify(editor)}).textContent.includes('Underlined definitions need keywords and examples.')`, "removed bullet");
    await evaluate('[...document.querySelectorAll("[role=tab]")].find(b=>b.textContent==="Appearance").click()');
    await poll('Boolean(document.querySelector("[role=alertdialog]"))', "discard confirmation");
    await click('[role=alertdialog] .secondary-button');
    check("declining discard retains the dirty settings and body", await evaluate(`!document.querySelector('[role=alertdialog]') && document.querySelector(${JSON.stringify(field)}).value==="required_near_exact" && !document.querySelector(".schema-actions .primary-button").disabled`));
    await click(".schema-actions .secondary-button");
    await poll(`document.querySelector(${JSON.stringify(field)}).value === "required_exact" && document.querySelector(".schema-actions .primary-button").disabled`, "cancel restore");
    check("Cancel restores both prior edits and disk bytes", await readFile(copyPath, "utf8") === saved);
    await click('[data-schema-id="spm-sejarah"]');
    await poll(`document.querySelector('[data-schema-id="spm-sejarah"]').getAttribute("aria-pressed")==="true"`, "switch after cancel");
    await selectScience();
    await click(".schema-pencil");
    await end();
    check("saved bullet survived cancel and reopen", await evaluate(`document.querySelector(${JSON.stringify(editor)}).textContent.includes("Underlined definitions need keywords and examples.")`));
    const warningField='[data-schema-field="language.code_switch.mixed_above"]';
    await evaluate(`(() => {const input=document.querySelector(${JSON.stringify(warningField)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'2');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await poll(`document.querySelector(${JSON.stringify(warningField)}).value==="2" && !document.querySelector(".schema-actions .primary-button").disabled`, "invalid draft");
    await click(".schema-actions .primary-button");
    await poll('Boolean(document.querySelector(".schema-status")?.textContent.includes("invalid policy"))', "invalid save status");
    check("invalid policy is rejected without losing the draft or replacing a good copy", await readFile(copyPath,"utf8") === saved &&
      await evaluate(`document.querySelector(${JSON.stringify(warningField)}).value==="2" && !document.querySelector(".schema-actions .primary-button").disabled`));
    await click(".schema-actions .secondary-button");
    await poll(`document.querySelector(".schema-actions .primary-button").disabled`, "cancel invalid draft");
    await click(".schema-source-toggle");
    await poll('Boolean(document.querySelector(".schema-file-editor textarea"))', "whole-file source fallback");
    check("source editor exposes the exact saved file for structural changes", await evaluate(`document.querySelector(".schema-file-editor textarea").value`) === saved);
    await click(".schema-source-toggle");
    await poll(`Boolean(document.querySelector(${JSON.stringify(editor)}))`, "return to settings");
    await click(".schema-pencil");
    await end();
    const pasted = "\n\n## Clipboard check\n\n- A pasted line.\n- A second line.";
    const paste = () => evaluate(`(() => {
      const transfer = new DataTransfer(); transfer.setData("text/plain", ${JSON.stringify(pasted)});
      document.querySelector(${JSON.stringify(editor)}).dispatchEvent(new ClipboardEvent("paste", {clipboardData: transfer,bubbles:true,cancelable:true}));
    })()`);
    await paste();
    await poll(`document.querySelector(${JSON.stringify(editor)}).textContent.includes("A second line.")`, "clipboard paste");
    await key("z", "KeyZ", 2);
    await poll('document.querySelector(".schema-actions .primary-button").disabled', "undo pasted body");
    check("keyboard undo restores the source draft", await evaluate(`!document.querySelector(${JSON.stringify(editor)}).textContent.includes("A second line.")`));
    await paste();
    await poll('!document.querySelector(".schema-actions .primary-button").disabled', "paste again");
    await click(".schema-actions .primary-button");
    await poll('document.querySelector(".schema-status")?.textContent === "Saved" && document.querySelector(".schema-actions .primary-button").disabled', "save pasted source");
    check("multiline clipboard paste preserves all other source bytes", await readFile(copyPath,"utf8") === saved + pasted);

    // Existing aliases must stay intact while the UI offers a single section ID.
    const sectionIds = 'input[data-schema-field^="sections."][data-schema-field$=".id"]';
    const sectionId = index => `[data-schema-field="sections.${index}.id"]`;
    const lengthField = index => `[data-schema-field="sections.${index}.length_limit"]`;
    const removeSection = index => `button[aria-label="Remove section: Section ${index + 1}"]`;
    const addSection = () => evaluate('[...document.querySelectorAll(".schema-settings button")].find(b=>b.textContent.includes("Add section")).click()');
    const setInput = (selector, value) => evaluate(`(() => {
      const input = document.querySelector(${JSON.stringify(selector)});
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,${JSON.stringify(value)});
      input.dispatchEvent(new Event("input",{bubbles:true}));
    })()`);
    const { parse } = await import("yaml");
    const header = source => parse(source.match(/^---\r?\n([\s\S]*?)\r?\n---/)[1]);
    const scienceBefore = await readFile(copyPath, "utf8");
    check("legacy sections show IDs and word-limit controls without a duplicate heading-pattern field",
      await evaluate(`document.querySelectorAll(${JSON.stringify(sectionIds)}).length === 3 &&
        !document.querySelector('[data-schema-field$=".heading_pattern"]') &&
        document.querySelector(${JSON.stringify(sectionId(0))}).closest("label").textContent.includes("Edit source") &&
        document.querySelector(${JSON.stringify(lengthField(0))}).value === "per_scheme"`));
    await click(removeSection(0));
    await poll(`document.querySelectorAll(${JSON.stringify(sectionIds)}).length === 2`, "legacy section removal");
    await click(".schema-actions .secondary-button");
    await poll(`document.querySelectorAll(${JSON.stringify(sectionIds)}).length === 3 && document.querySelector(".schema-actions .primary-button").disabled`, "cancel legacy section removal");
    check("Cancel restores legacy section controls and preserves exact file bytes",
      await readFile(copyPath,"utf8") === scienceBefore &&
      await evaluate(`document.querySelector(${JSON.stringify(sectionId(0))}).value === "A"`));

    const newId = "smoke-sectionless";
    const newPath = join(userData,"schemas",newId+".md");
    const newSelector = `[data-schema-id="${newId}"]`;
    await click('button[aria-label="New schema"]');
    await poll('Boolean(document.querySelector(".schema-file.creating"))', "new schema form");
    check("new schema defaults to zero configured sections",
      header(await evaluate('document.querySelector(".schema-file.creating textarea").value')).sections.length === 0);
    await setInput(".schema-id-input",newId);
    await poll('!document.querySelector(".schema-file.creating .primary-button").disabled', "new schema ID");
    await click(".schema-file.creating .primary-button");
    await poll(`Boolean(document.querySelector(${JSON.stringify(newSelector)}))`, "new schema created");
    const emptyFile = await readFile(newPath,"utf8");
    await click(newSelector);
    await poll('Boolean(document.querySelector(".schema-settings"))', "open new schema");
    check("sectionless schema saves and opens with an Add section control",
      header(emptyFile).sections.length === 0 &&
      await evaluate(`document.querySelectorAll(${JSON.stringify(sectionIds)}).length === 0 &&
        [...document.querySelectorAll(".schema-settings button")].some(b=>b.textContent.includes("Add section"))`));

    await addSection();
    await poll(`Boolean(document.querySelector(${JSON.stringify(sectionId(0))}))`, "first section added");
    await setInput(sectionId(0),"Part I");
    await choose(lengthField(0),"max_words");
    const maxWords = '.schema-length input[type="number"]';
    await setInput(maxWords,"35");
    await addSection();
    await poll(`Boolean(document.querySelector(${JSON.stringify(sectionId(1))}))`, "second section added");
    await setInput(sectionId(1),"Part II");
    await choose(lengthField(1),"none");
    check("added sections expose only ID and independent word-limit settings",
      await evaluate(`document.querySelector(${JSON.stringify(sectionId(0))}).value === "Part I" &&
        document.querySelector(${JSON.stringify(sectionId(1))}).value === "Part II" &&
        document.querySelector(${JSON.stringify(maxWords)}).value === "35" &&
        document.querySelector(${JSON.stringify(lengthField(1))}).value === "none" &&
        !document.querySelector('[data-schema-field$=".heading_pattern"]') &&
        document.querySelector(${JSON.stringify(sectionId(0))}).closest("label").textContent.includes("full heading printed")`));
    await click(".schema-actions .primary-button");
    await poll('document.querySelector(".schema-status")?.textContent === "Saved" && document.querySelector(".schema-actions .primary-button").disabled', "save section settings");
    const twoSections = await readFile(newPath,"utf8");
    const sections = header(twoSections).sections;
    check("Save persists ID-only sections and independent word limits",
      sections.length === 2 && sections[0].id === "Part I" && sections[0].length_limit?.max_words === 35 &&
      sections[1].id === "Part II" && sections[1].length_limit === "none" &&
      sections.every(section => !("heading_pattern" in section)));
    await selectScience();
    await click(newSelector);
    await poll(`document.querySelector(${JSON.stringify(sectionId(1))})?.value === "Part II"`, "reopen saved sections");
    await click(removeSection(0));
    await poll(`document.querySelector(${JSON.stringify(sectionId(0))})?.value === "Part II" && !document.querySelector(${JSON.stringify(sectionId(1))})`, "remove first section");
    await click(removeSection(0));
    await poll(`document.querySelectorAll(${JSON.stringify(sectionIds)}).length === 0`, "remove final section");
    await click(".schema-actions .secondary-button");
    await poll(`document.querySelector(${JSON.stringify(sectionId(1))})?.value === "Part II"`, "cancel all section removals");
    check("Cancel restores both saved sections after removing them", await readFile(newPath,"utf8") === twoSections &&
      await evaluate(`document.querySelector(${JSON.stringify(sectionId(0))}).value === "Part I" && document.querySelector(".schema-actions .primary-button").disabled`));
    await click(removeSection(1));
    await poll(`!document.querySelector(${JSON.stringify(sectionId(1))})`, "remove second section again");
    await click(removeSection(0));
    await poll(`document.querySelectorAll(${JSON.stringify(sectionIds)}).length === 0`, "remove last section again");
    await click(".schema-actions .primary-button");
    await poll('document.querySelector(".schema-status")?.textContent === "Saved" && document.querySelector(".schema-actions .primary-button").disabled', "save zero sections");
    await selectScience();
    await click(newSelector);
    await poll('Boolean(document.querySelector(".schema-settings"))', "reopen sectionless schema");
    check("removing the final section saves and reopens a valid zero-section schema",
      header(await readFile(newPath,"utf8")).sections.length === 0 &&
      await evaluate(`document.querySelectorAll(${JSON.stringify(sectionIds)}).length === 0 && document.querySelector(".schema-actions .primary-button").disabled`));
  } finally { page.close(); }
}

async function runAgentEditor(userData, launch, stop) {
  const original = await readFile(resolve("resources/agents/grader.md"), "utf8");
  const copyPath = join(userData, "agents/grader.md");
  const suffix = "\n\n## Test instruction\n\n- Keep this exact Markdown.";
  const selector = '[data-agent-id="grader"]';
  let electron, page;
  const open = async () => {
    const port = await freePort();
    electron = launch(port, "ignore");
    page = await connectTestPage(port, electron);
    await poll('Boolean(document.querySelector(".sidebar-footer .nav-item"))', "startup");
    await click(".sidebar-footer .nav-item");
    await tab("Agents");
    await poll('document.querySelectorAll("[data-agent-id]").length===3', "agent list");
    await click(selector);
    await poll('Boolean(document.querySelector(".schema-notebook .cm-content"))', "grader notebook");
  };
  const poll = (expression, label) => eventually(() => page.evaluate(`Boolean(${expression})`), label);
  const click = selector => page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const tab = name => page.evaluate(`[...document.querySelectorAll("[role=tab]")].find(b=>b.textContent===${JSON.stringify(name)}).click()`);
  const key = async (key, code, modifiers = 0) => {
    await page.send("Input.dispatchKeyEvent", {type:"keyDown", key, code, modifiers});
    await page.send("Input.dispatchKeyEvent", {type:"keyUp", key, code, modifiers});
  };
  try {
    await open();
    check("Agents shows exactly the three role prompts without schema controls", await page.evaluate(`[...document.querySelectorAll("[data-agent-id]")].map(e=>e.dataset.agentId).join(",")==="vision,grader,formatter" && !document.querySelector("[data-schema-field]") && document.querySelector(".schema-notebook .cm-content").getAttribute("contenteditable")==="false"`));
    await click(".schema-pencil");
    await page.evaluate('document.querySelector(".schema-notebook .cm-content").focus()');
    await key("End", "End", 2);
    await page.evaluate(`(() => { const data=new DataTransfer(); data.setData("text/plain",${JSON.stringify(suffix)}); document.querySelector(".schema-notebook .cm-content").dispatchEvent(new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true})); })()`);
    await poll('!document.querySelector(".schema-actions .primary-button").disabled', "dirty agent prompt");
    await tab("Schemas");
    await poll('Boolean(document.querySelector(".schema-discard-dialog"))', "guarded tab switch");
    await click(".schema-discard-dialog .secondary-button");
    check("Keep editing retains the unsaved prompt", await page.evaluate('document.querySelector("[role=tab][aria-selected=true]").textContent==="Agents" && !document.querySelector(".schema-actions .primary-button").disabled'));
    await click(".schema-actions .primary-button");
    await poll('document.querySelector(".schema-status")?.textContent==="Saved"', "agent saved");
    const actual = await readFile(copyPath, "utf8"), expected = original + suffix;
    let diffAt = 0;
    while (diffAt < actual.length && diffAt < expected.length && actual[diffAt] === expected[diffAt]) diffAt++;
    check("Notebook saves exact source as a user copy", actual === expected && await readFile(resolve("resources/agents/grader.md"), "utf8") === original,
      actual === expected ? "" : `first difference at ${diffAt}; actual ${JSON.stringify(actual.slice(Math.max(0,diffAt-25),diffAt+100))}; expected ${JSON.stringify(expected.slice(Math.max(0,diffAt-25),diffAt+100))}`);
    page.close(); page = null;
    await stop(electron);
    await open();
    await click(".schema-source-toggle");
    await poll('Boolean(document.querySelector(".schema-file-editor textarea"))', "source editor");
    check("Saved agent prompt persists after restart", await page.evaluate('document.querySelector(".schema-file-editor textarea").value') === original + suffix);
    await page.evaluate(`(() => { const el=document.querySelector(".schema-file-editor textarea"); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(el,"unsaved"); el.dispatchEvent(new Event("input",{bubbles:true})); })()`);
    await poll('!document.querySelector(".schema-actions .primary-button").disabled', "source edit");
    await click(".schema-actions .secondary-button");
    await poll('document.querySelector(".schema-actions .primary-button").disabled && Boolean(document.querySelector(".schema-notebook"))', "cancel edit");
    check("Cancel restores saved instructions", await readFile(copyPath,"utf8") === original + suffix);
    await click(".schema-actions .danger-link");
    await poll('document.querySelector(".schema-status")?.textContent==="Default restored"', "restore default");
    check("Restore default removes override and exposes original", await readFile(copyPath,"utf8").then(()=>false,e=>e.code==="ENOENT") && await page.evaluate('window.harness["agent:read"]({id:"grader"}).then(r=>r.value)') === original);
  } finally { page?.close(); }
}

async function runComposer(userData, launch) {
  const address = { subjectId: 'a'.repeat(32), sessionId: 'b'.repeat(32), runId: 'run-composer', unitId: '1(a)' };
  await seedVoicePaper(userData, address, await readFile('fixtures/40-text.pdf'), 'Composer check');
  await writeFile(join(userData, 'subjects', address.subjectId, 'subject.json'), JSON.stringify({
    version: 1, id: address.subjectId, name: 'Composer', createdAt: new Date().toISOString(), sessionCount: 1,
    settings: { medium: 'DLP', schemaId: 'spm-science', roleOverrides: {}, customModels: [] },
  }));
  const entry = join(dirname(userData), 'composer-offline.mjs');
  await writeFile(entry, `globalThis.fetch = async () => { throw new Error('Network disabled for composer check'); }; await import(${JSON.stringify(pathToFileURL(resolve('out/main/index.mjs')).href)});`);
  const port = await freePort();
  const page = await connectTestPage(port, launch(port, 'ignore', entry));
  try {
    const poll = (expr, label) => eventually(() => page.evaluate(expr), label);
    await poll(`Boolean(document.querySelector('.session-entry'))`, 'composer fixture session');
    await page.evaluate(`document.querySelector('.session-entry').click()`);
    await poll(`Boolean(document.querySelector('.pdf-overlay-box'))`, 'composer overlay');
    await page.evaluate(`document.querySelector('.pdf-overlay-box').click()`);
    await poll(`document.querySelector('.hold-to-talk')?.disabled === false`, 'composer ready');
    const layout = () => page.evaluate(`(() => { const panel = document.querySelector('.answer-panel'); const rect = s => panel.querySelector(s).getBoundingClientRect(); return !panel.querySelector('.answer-more') && rect('.hold-to-talk').width > 0 && rect('.answer-send').width > 0 && rect('.hold-to-talk').right <= rect('.answer-send').left; })()`);
    const visible = () => page.evaluate(`document.querySelector('.answer-normalize').getBoundingClientRect().width > 0`);
    const edit = async text => {
      await page.evaluate(`document.querySelector('.answer-editor textarea').focus(); document.querySelector('.answer-editor textarea').select()`);
      if (text) await page.send('Input.insertText', { text });
      else { await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }); await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }); }
      await poll(`document.querySelector('.answer-editor textarea').value === ${JSON.stringify(text)}`, 'draft change');
    };
    check('Empty composer exposes microphone and Send, without plus or Normalize', await layout() && !await visible());
    await edit('   ');
    check('Whitespace-only draft keeps Normalize hidden', !await visible());
    await edit('An answer');
    await poll(`document.querySelector('.answer-normalize').getBoundingClientRect().width > 0`, 'Normalize visible');
    check('Text exposes Normalize between microphone and Send', await page.evaluate(`(() => { const q = s => document.querySelector(s).getBoundingClientRect(); return q('.hold-to-talk').right <= q('.answer-normalize').left && q('.answer-normalize').right <= q('.answer-send').left; })()`));
    await edit('');
    check('Erasing text hides Normalize again', await layout() && !await visible());
  } finally { page.close(); }
}

async function runRecentVoice(userData, launch) {
  const address = {subjectId:"a".repeat(32), sessionId:"b".repeat(32), runId:"run-recent-voice", unitId:"1(a)"};
  const dir = await seedVoicePaper(userData,address,voiceFixturePdf(),"Recent voice fixture");
  await writeFile(join(userData,"subjects",address.subjectId,"subject.json"),JSON.stringify({
    version:1,id:address.subjectId,name:"No schema fixture",createdAt:new Date().toISOString(),sessionCount:1,
    settings:{medium:"DLP",schemaId:null,roleOverrides:{},customModels:[]},
  }));
  const logPath = join(dir,"agent-log.jsonl");
  const safeRow = (scope, pageKey, status) => JSON.stringify({
    sid:address.sessionId,sub:address.subjectId,ts:new Date().toISOString(),scope,status,context:{pageKey},
  })+"\n";
  await writeFile(logPath, Array.from({length:60},(_,i)=>safeRow("analysis.task.start","q:"+String(i+1).padStart(2,"0"),"running")).join(""));
  // Deterministic, varying amplitude PCM into Chromium's real capture path.
  const audioFile = join(dirname(userData),"synthetic-amplitude.wav");
  const rate=48000, samples=rate*4, wav=Buffer.alloc(44+samples*2);
  wav.write("RIFF",0); wav.writeUInt32LE(wav.length-8,4); wav.write("WAVEfmt ",8);
  wav.writeUInt32LE(16,16); wav.writeUInt16LE(1,20); wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(rate,24); wav.writeUInt32LE(rate*2,28); wav.writeUInt16LE(2,32); wav.writeUInt16LE(16,34);
  wav.write("data",36); wav.writeUInt32LE(samples*2,40);
  for(let i=0;i<samples;i++) {
    const amplitude=[0.02,0.10,0.36,0.15][Math.floor(i/(rate/4))%4];
    wav.writeInt16LE(Math.round(32767*amplitude*Math.sin(2*Math.PI*440*i/rate)),44+2*i);
  }
  await writeFile(audioFile,wav);
  const speech=await startFakeSpeech(userData,{audioFile});
  speech.stats.interimText="offline interim sample";
  speech.stats.tags=["fr"];
  let page;
  try {
    const port=await freePort();
    page=await connectTestPage(port,launch(port,"ignore",speech.entry));
    const evaluate=expr=>page.evaluate(expr);
    const poll=(expr,label)=>eventually(()=>evaluate(expr),label);
    const invoke=async(channel,args)=>{
      const result=await evaluate(`window.harness[${JSON.stringify(channel)}](${JSON.stringify(args)??"undefined"})`);
      if(!result.ok) throw Error(channel+": "+result.error.code);
      return result.value;
    };
    await poll("Boolean(document.querySelector('.session-entry'))","fixture session");
    const subjects=await invoke("subject:list");
    check("Fixture subject has no grading schema",subjects.find(s=>s.id===address.subjectId)?.settings.schemaId===null);
    await invoke("deepgram:setCredential",{credential:"synthetic-recent-voice-only"});
    await invoke("deepgram:setProfile",{sttProfile:"nova-3-multilingual"});
    await evaluate("document.querySelector('.session-entry').click()");
    await poll("Boolean(document.querySelector('.agent-log-dock'))","agent log disclosure");
    check("Agent log and Filter start collapsed",await evaluate(`(()=>{
      const dock=document.querySelector('.agent-log-dock'), filter=document.querySelector('.pdf-filter-disclosure');
      return dock.parentElement.classList.contains('session-side-panel') && dock.parentElement.lastElementChild===dock &&
        !dock.querySelector('details').open && !dock.querySelector('.agent-log-recent') && !filter.open;
    })()`));
    await evaluate("document.querySelector('.pdf-filter-disclosure summary').click()");
    check("Filter expands without changing the selected tab",await evaluate("document.querySelector('.pdf-filter-disclosure').open && Boolean(document.querySelector('.pdf-display-filter input[type=range]'))"));
    await evaluate("document.querySelector('.pdf-filter-disclosure summary').click()");
    await evaluate("document.querySelector('.agent-log-toggle').click()");
    await poll("document.querySelectorAll('.agent-log-recent li').length===5","expanded recent activity");
    check("Recent log preserves newest-first preview",await evaluate(`(()=>{
      const recent=document.querySelector('.agent-log-recent');
      return recent.innerText.includes('q:60') && !recent.innerText.includes('q:01');
    })()`));
    await import("node:fs/promises").then(fs=>fs.appendFile(logPath,safeRow("analysis.page.zero_anchor","s:99","warning")));
    await poll("document.querySelector('.agent-log-recent li')?.textContent.includes('s:99')","recent warning refresh");
    check("New log diagnostic appears first without a toast",await evaluate(`document.querySelector('.agent-log-recent li').textContent.includes('No anchors detected') && !document.querySelector('.toast')?.textContent.includes('No anchors')`));
    await poll("document.querySelectorAll('.agent-log-row').length===50","chronological detail first page");
    check("Detail and export retained, with chronological first page",await evaluate(`document.querySelector('.agent-log-panel').open && document.querySelector('.agent-log-rows').textContent.includes('q:01') && !document.querySelector('.agent-log-next').disabled && Boolean(document.querySelector('.agent-log-export'))`));
    await evaluate("document.querySelector('.agent-log-next').click()");
    await poll("document.querySelector('.agent-log-page')?.textContent==='Page 2' && document.querySelector('.agent-log-rows')?.textContent.includes('s:99')","detail next page");
    check("Detail pagination reaches the newest diagnostic",true);
    await evaluate("document.querySelector('.agent-log-toggle').click()");
    await poll("!document.querySelector('.agent-log-panel').open && !document.querySelector('.agent-log-recent') && !document.querySelector('.agent-log-rows')","return to compact disclosure");
    await poll("Boolean(document.querySelector('.pdf-overlay-box'))","question overlay");
    await evaluate("document.querySelector('.pdf-overlay-box').click()");
    await poll("document.querySelector('.hold-to-talk')?.disabled===false","mic enabled without schema");
    await page.send("Page.bringToFront");
    await evaluate("document.querySelector('.hold-to-talk').focus()");
    await page.send("Input.dispatchKeyEvent",{type:"keyDown",key:" ",code:"Space",windowsVirtualKeyCode:32});
    const bars=await poll(`(()=>{const w=document.querySelector('.answer-waveform[data-phase=recording]');if(!w)return false;
      const h=[...w.querySelectorAll('span')].map(b=>parseFloat(b.style.height)); return h.length===36 && Math.max(...h)>3.5 && new Set(h).size>2?h:false;})()`,"real PCM waveform",);
    await poll(`(()=>{const w=document.querySelector('.answer-waveform[data-phase=recording]');if(!w)return false;const h=[...w.querySelectorAll('span')].map(b=>parseFloat(b.style.height));return h.length===36 && Math.max(...h)>3.5 && JSON.stringify(h)!==${JSON.stringify(JSON.stringify(bars))};})()`,"changing waveform levels");
    await poll("document.querySelector('.answer-preview em')?.textContent==='offline interim sample'","interim text alongside waveform");
    check("Real capture PCM produces changing 36-bar waveform and interim text",speech.stats.frameSizes.length>0 && await evaluate("document.querySelector('.answer-waveform').getBoundingClientRect().height>0"));
    await page.send("Input.dispatchKeyEvent",{type:"keyUp",key:" ",code:"Space",windowsVirtualKeyCode:32});
    await poll("document.querySelector('.answer-editor textarea')?.value==='offline spoken sample' && !document.querySelector('.answer-editor textarea').readOnly && !document.querySelector('.answer-waveform')","final dictation and waveform teardown");
    check("No-schema dictation remains editable and stops waveform after release",speech.stats.takes===1 && speech.stats.finish && await evaluate("!document.querySelector('.answer-warning.red') && !document.querySelector('.answer-send').disabled"));
    await evaluate("document.querySelector('.answer-send').click()");
    const saved=await eventually(async()=>{const r=await invoke("answer:get",address);return r.answer?.answered?r.answer:null;},"saved answer");
    check("Schema-independent spoken answer saved unassessed without override",saved.finalText==="offline spoken sample" && saved.rawTranscript==="offline spoken sample" && saved.language.status==="unassessed" && !saved.language.proceeded);
    check("Normalize remains disabled without applicable configuration",await evaluate("document.querySelector('.answer-normalize').disabled"));
    check("Audio permission revoked after capture",await evaluate("navigator.mediaDevices.getUserMedia({audio:true}).then(s=>{s.getTracks().forEach(t=>t.stop());return false},e=>e.name==='NotAllowedError')"));
  } finally {page?.close();await speech.close();}
}

// Isolated, unanalysed paper; no model request or real provider credentials.
async function runUx(userData, launch) {
  const subjectId = "a".repeat(32), sessionId = "b".repeat(32);
  const subjectDir = join(userData,"subjects",subjectId);
  const sessionDir = join(subjectDir,"sessions",sessionId);
  const pdf = voiceFixturePdf();
  const sha256 = createHash("sha256").update(pdf).digest("hex");
  await mkdir(sessionDir,{recursive:true});
  await writeFile(join(subjectDir,"subject.json"), JSON.stringify({
    version:1,id:subjectId,name:"UX Physics",createdAt:new Date().toISOString(),sessionCount:1,
    settings:{medium:"DLP",schemaId:null,roleOverrides:{},customModels:[]},
  }));
  await writeFile(join(sessionDir,"question.pdf"),pdf);
  await writeFile(join(sessionDir,"scheme.pdf"),pdf);
  await writeFile(join(sessionDir,"session.json"),JSON.stringify({
    version:1,id:sessionId,subjectId,name:"Unanalysed UX paper",createdAt:new Date().toISOString(),
    questionPdf:{fileName:"question.pdf",sha256,bytes:pdf.length},schemePdf:{fileName:"scheme.pdf",sha256,bytes:pdf.length},
    pairing:"unknown",pairingNote:null,pageRanges:{question:null,scheme:null},
  }));
  let page;
  try {
    const port = await freePort();
    page = await connectTestPage(port,launch(port));
    const evaluate = expr => page.evaluate(expr);
    const poll = (expr,label) => eventually(() => evaluate(expr),label);
    const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const button = (label,root="document") => `[...${root}.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)})`;
    await poll("Boolean(document.querySelector('.session-entry'))","seeded session");
    check("Distinct Home and Sessions labels",await evaluate("document.querySelector('.sidebar-main-nav button').textContent.includes('HOME') && document.querySelector('.sidebar-section-head .section-label').textContent==='SESSIONS'"));
    await click(".folder-name");
    await poll("Boolean(document.querySelector('.subject-settings-toggle'))","subject page");
    check("Subject header only contains the new-session action",await evaluate("document.querySelector('.page-actions').textContent.includes('New session') && !document.querySelector('.page-actions').textContent.includes('New subject') && document.querySelector('#subject-configuration').hidden"));
    await click(".subject-settings-toggle");
    check("Delete subject is within expanded settings",await poll("!document.querySelector('#subject-configuration').hidden && document.querySelector('.subject-danger-zone button').textContent==='Delete subject'","subject settings"));
    await click(".sidebar-subjects-button");
    await poll("document.querySelector('.page-hero h1')?.textContent==='Subjects'","subjects index");
    check("Subjects index provides New subject",await evaluate(`Boolean(${button("New subject")})`));
    await click(".sidebar-main-nav button");
    await poll("document.querySelector('.page-hero h1')?.textContent==='YapExam'","home navigation");
    check("Home opens dashboard, not subject detail",true);
    await click(".session-entry");
    await poll("document.querySelector('.analysis-disabled-reason')?.textContent.includes('Assign a vision model')","missing vision model");
    check("PDF names are fully visible above separate actions",await evaluate(`[...document.querySelectorAll('.analysis-slot')].every(slot=>{
      const file=slot.querySelector('.analysis-slot-file'), actions=slot.querySelector('.analysis-slot-actions');
      return file.textContent.endsWith('.pdf') && file.scrollWidth<=file.clientWidth+1 && file.getBoundingClientRect().bottom<=actions.getBoundingClientRect().top;
    })`));
    await poll("Boolean(document.querySelector('.agent-log-panel'))","initial log");
    check("Inspector disclosures initially closed",await evaluate("!document.querySelector('.agent-log-panel').open && !document.querySelector('.pdf-filter-disclosure').open && !document.querySelector('.agent-log-recent')"));
    await click(".pdf-filter-disclosure summary");
    check("Filter expands",await evaluate("document.querySelector('.pdf-filter-disclosure').open"));
    await click(".pdf-filter-disclosure summary");
    await click("#session-tab-grading");
    await poll("!document.querySelector('#session-panel-grading').hidden","grading tab");
    check("Blocked grading offers analysis and model setup",await evaluate("document.querySelector('.inspector-recovery').textContent.includes('Open analysis') && document.querySelector('.inspector-recovery').textContent.includes('Configure model')"));
    await evaluate(`${button("Open analysis","document.querySelector('.inspector-recovery')")}.click()`);
    await poll("!document.querySelector('#session-panel-analysis').hidden","return to analysis");
    await evaluate(`${button("Configure model","document.querySelector('.analysis-disabled-reason')")}.click()`);
    await poll("Boolean(document.querySelector('.settings-content[aria-label=models]'))","direct model setup");
    check("Configure model opens Models through departure",await evaluate("!document.querySelector('.question-paper-page') && document.querySelector('.model-setup-note').textContent.includes('Add a provider before assigning models') && document.querySelector('.subject-selection button').disabled"));
    await evaluate(`${button("Configure providers","document.querySelector('.model-setup-note')")}.click()`);
    await poll("Boolean(document.querySelector('.settings-content[aria-label=providers]'))","provider setup");
    check("Provider prerequisite links directly to Providers",true);
    await click(".settings-window button[title='Close settings']");
    await poll("!document.querySelector('.settings-window')","settings closed");
    await click(".session-entry");
    await poll("Boolean(document.querySelector('#session-tab-grading'))","paper reopened");
    await click("#session-tab-grading");
    await poll("Boolean(document.querySelector('.inspector-recovery'))","grading recovery");
    await evaluate(`${button("Configure model","document.querySelector('.inspector-recovery')")}.click()`);
    await poll("Boolean(document.querySelector('.settings-content[aria-label=models]'))","grading direct model setup");
    check("Grading's Configure model opens Models directly",true);
  } finally { page?.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    await withTestElectron("spm-smoke-", process.argv.includes("--ux-only") ? runUx : process.argv.includes("--recent-voice-only") ? runRecentVoice : process.argv.includes("--composer-only") ? runComposer : process.argv.includes("--agents-editor") ? runAgentEditor : process.argv.includes("--schema-editor") ? runSchemaEditor : run);
  } catch (error) {
    check("smoke run and cleanup completed without throwing", false, String(error));
  }
  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length > 0) {
    console.log("FAILED:", failed.map((f) => f.name).join(", "));
    process.exitCode = 1;
  }
}
