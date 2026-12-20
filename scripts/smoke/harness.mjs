import { mkdir, writeFile, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { withTestElectron, connectTestPage, eventually, freePort } from "../test-electron.mjs";
import { dirname, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

export { connectTestPage, eventually, freePort, sleep };

export function createChecker() {
  const results = [];
  function check(name, condition, detail = "") {
    results.push({ name, pass: Boolean(condition), detail });
    console.log(`${condition ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  }

  return { check, results };
}

export function createSuite(name) {
  const { check, results } = createChecker();
  const reportError = (label, error) => check("smoke run and cleanup completed without throwing", false, `${label}: ${error?.stack ?? error}`);
  return {
    check, reportError,
    async run(label, test) {
      try {
        await withTestElectron(`spm-smoke-${name}-${label}-`, (userData, launch, stop) =>
          test(userData, launch, stop, check));
      } catch (error) {
        reportError(label, error);
      }
    },
    summarize() {
      const failed = results.filter(result => !result.pass);
      console.log(`[${name}] ${results.length - failed.length}/${results.length} checks passed`);
      if (failed.length) console.log("FAILED:", failed.map(result => result.name).join(", "));
      return { passed: results.length - failed.length, failed: failed.length };
    },
  };
}

// Preserve the combined smoke's no-external-fetch boundary without starting
// an unused speech server in non-voice suites.
const loopbackFetchGuard = `
    const nativeFetch = globalThis.fetch;
    globalThis.fetch = (input, init) => {
      if (new URL(typeof input === 'string' || input instanceof URL ? input : input.url).hostname !== '127.0.0.1') {
        throw Error('Only loopback network is allowed in smoke main');
      }
      return nativeFetch(input, init);
    };
`;

export async function loopbackMainEntry(userData) {
  const entry = join(dirname(userData), "smoke-main.mjs");
  await writeFile(entry, `
    ${loopbackFetchGuard}
    globalThis.WebSocket = new Proxy(globalThis.WebSocket, {
      construct() { throw Error('No speech server configured for this smoke suite'); }
    });
    await import(${JSON.stringify(pathToFileURL(resolve("out/main/index.mjs")).href)});
  `);
  return entry;
}

// A fake OpenAI-compatible provider so discovery is exercised for real.
export async function startFakeProvider() {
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
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    port: server.address().port,
    close: async () => {
      const closed = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      server.closeAllConnections();
      await closed;
    },
  };
}

// Only the smoke wrapper can rewrite the fixed production speech URL, and only to loopback.
export async function startFakeSpeech(userData, { audioFile = null } = {}) {
  const { WebSocketServer } = await import("ws");
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise((res, rej) => { server.once("listening", res); server.once("error", rej); });
  // "takes" remains the historical connection count for legacy callers.
  const stats = { auth: null, url: null, pcm: null, finish: false, takes: 0, frameSizes: [],
    finalizes: 0, keepAlives: 0, closeStreams: 0, cuts: [] };
  server.on("connection", (socket, req) => {
    let sentInterim = false;
    let audioBytes = 0, start = 0, warm = false, closing = false;
    let timer;
    const pending = [];
    // A delayed Finalize must never let subsequent results overtake it.
    const drain = () => {
      if (timer !== undefined || !pending.length || socket.readyState !== 1) return;
      const { delay, run } = pending.shift();
      if (delay) {
        timer = setTimeout(() => { timer = undefined; if (socket.readyState === 1) run(); drain(); }, delay);
      } else { run(); drain(); }
    };
    const queue = (run, delay = 0) => { pending.push({ run, delay }); drain(); };
    socket.once("close", () => { clearTimeout(timer); pending.length = 0; });
    const finish = (fromFinalize) => {
      const tags = [...(stats.tags ?? ["en"])];
      const emptyFinal = stats.emptyFinal;
      const malformed = stats.malformedFinal;
      const transcript = emptyFinal ? "" : stats.finalText ?? "offline spoken sample";
      const segmentStart = start;
      const bytes = audioBytes;
      audioBytes = 0;
      sentInterim = false;
      start += Math.max(0.1, bytes / 32000, tags.length / 10);
      if (fromFinalize) stats.cuts.push({ start: segmentStart, bytes, transcript });
      queue(() => {
        if (malformed) socket.send("{synthetic malformed result");
        else if (fromFinalize || !emptyFinal) socket.send(JSON.stringify({
          type: "Results", start: segmentStart, is_final: true,
          ...(fromFinalize ? { from_finalize: true } : {}),
          channel: { alternatives: [{
            transcript, words: emptyFinal ? [] : tags.map((language, index) => ({
              word: transcript.split(/\s+/)[index] ?? "offline",
              start: segmentStart + index * 0.1, end: segmentStart + (index + 1) * 0.1,
              language: language ?? undefined,
            })),
          }] },
        }));
        if (!fromFinalize) socket.close(1000);
      }, stats.finalDelayMs ?? 0);
    };
    stats.takes++;
    stats.auth = req.headers.authorization;
    stats.url = req.url;
    socket.on("message", (data, binary) => {
      if (binary) {
        audioBytes += data.length;
        stats.pcm = [...data]; stats.frameSizes.push(data.length);
        if (stats.interimText && !sentInterim) {
          sentInterim = true;
          const interim = JSON.stringify({ type:"Results", start, is_final:false, channel:{ alternatives:[{ transcript:stats.interimText, words:[] }] } });
          queue(() => socket.send(interim));
        }
        return;
      }
      if (closing) return;
      switch (data.toString()) {
        case '{"type":"KeepAlive"}':
          warm = true;
          stats.keepAlives++;
          break;
        case '{"type":"Finalize"}':
          warm = true;
          stats.finish = true;
          stats.finalizes++;
          finish(true);
          break;
        case '{"type":"CloseStream"}':
          closing = true;
          stats.finish = true;
          stats.closeStreams++;
          // Preserve single-take Practice/legacy semantics. A warm idle
          // connection already flushed its audio, so emit no extra result.
          if (!warm || audioBytes) finish(false);
          else queue(() => socket.close(1000));
          break;
      }
    });
  });
  const close = () => new Promise((resolve, reject) => {
    for (const client of server.clients) client.terminate();
    server.close(error => error ? reject(error) : resolve());
  });
  const entry = join(dirname(userData), "smoke-main.mjs");
  try {
    await writeFile(entry, `
    const { app } = await import('electron');
    // Fake Chromium input devices only; do NOT bypass either permission handler.
    app.commandLine.appendSwitch('use-fake-device-for-media-stream');
    ${audioFile ? "app.commandLine.appendSwitch('use-file-for-fake-audio-capture', " + JSON.stringify(audioFile) + ");" : ""}
    ${loopbackFetchGuard}
    globalThis.WebSocket = new Proxy(globalThis.WebSocket, { construct(target, [source, options]) {
      const url = new URL(source);
      if (url.protocol !== 'wss:' || url.hostname !== 'api.deepgram.com' || url.pathname !== '/v1/listen') {
        throw Error('Unexpected smoke speech route');
      }
      return Reflect.construct(target, [new URL(url.pathname + url.search, 'ws://127.0.0.1:${server.address().port}'), options]);
    } });
    await import(${JSON.stringify(pathToFileURL(resolve("out/main/index.mjs")).href)});
    `);
    return { entry, stats, close };
  } catch (error) {
    await close();
    throw error;
  }
}

// Assemble PDF objects with byte-accurate offsets, including binary image streams.
export function fixturePdfBytes(objects, header = "%PDF-1.4\n") {
  const chunks = [Buffer.from(header, "latin1")];
  const offsets = [];
  let size = chunks[0].length;
  for (const [i, object] of objects.entries()) {
    offsets.push(size);
    const bytes = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.from(object), Buffer.from("\nendobj\n")]);
    chunks.push(bytes); size += bytes.length;
  }
  chunks.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => String(o).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${size}\n%%EOF\n`));
  return Buffer.concat(chunks);
}

export function voiceFixturePdf() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 480 200] /Resources << >> >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 480 200] /Resources << >> >>",
  ];
  return fixturePdfBytes(objects);
}

export async function seedVoicePaper(userData, address, pdfBytes, name = "Offline Voice Paper", linked = true,
  { schemeBytes = pdfBytes, status = "complete", fixturePages = null, schemaId = "spm-science-en" } = {}) {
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
  const source = schemaId ? await readFile(new URL("../../resources/schemas/" + schemaId + ".md", import.meta.url), "utf8") : null;
  const split = source?.match(/^---\r?\nlanguage: ([^\r\n]+)\r?\n---\r?\n/);
  const schemaSnapshot = source && split ? { schemaId, language: new Intl.Locale(split[1]).toString(),
    digest: createHash("sha256").update(source).digest("hex"), source: "bundled", body: source.slice(split[0].length) } : null;
  const manifest = defineDoc({ kind: "spm.analysis.manifest", version: 2, scope: "session", initial: () => ({
    runId, status, schemaSnapshot, questionSha256: sha, schemeSha256: schemeSha, pageRanges: { question: null, scheme: null },
    selectedRanges: { question: null, scheme: null }, selectedRangesSaved: true,
    pageKeys: status === "running" ? [...pageKeys, "q:03"] : pageKeys, previous: [],
    pairing: "unknown", pairingReasons: [], pairingCoverage: "none", pairingMissingPages: [], parentTotalMarks: {},
  }), checkpointWhen: () => true });
  const page = defineDocFamily({ kind: "spm.analysis.page", version: 2, scope: "session", family: true, initial: key => {
    const scheme = key.startsWith("s:");
    return {
      runId, status: "committed", slot: scheme ? "scheme" : "question", pageNumber: Number(key.slice(2)),
      pageKey: key, parentTotals: [], openUnitAtPageEnd: key === "q:01" && !fixturePages ? unitId : null, sectionTag: "unspecified", sectionHeading: null, schemaId: schemaSnapshot?.schemaId ?? null, schemaDigest: schemaSnapshot?.digest ?? null,
      units: [{ unitId, questionText: scheme ? null : "Synthetic Question", isContinuation: key === "q:02", box: [0.1, 0.1, 0.5, 0.3], requiresVisualGrading: false,
        questionMarks: key === "q:01" ? 2 : null, schemeMaxMarks: scheme ? 3 : null,
        ...(scheme ? {schemeText: 'Any two points\n\n**keyword** and <u>anchor</u> <img src="test"> [2]\n\n<u>**both**</u> [1]'} : {}), figureRefs: [] }],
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

/** Each session may have a scheme or a deliberately missing question file. */
export async function seedPdfSubject(userData, subjectId, subjectName, sessions, schemaId = null) {
  const subject = join(userData, "subjects", subjectId);
  const createdAt = new Date().toISOString();
  await mkdir(subject, { recursive: true });
  await writeFile(join(subject, "subject.json"), JSON.stringify({
    version: 1, id: subjectId, name: subjectName, createdAt,
    settings: { schemaId, customModels: [], roleOverrides: {} }, sessionCount: sessions.length,
  }));
  for (const session of sessions) await seedPdfSession(userData, subjectId, session, createdAt);
}

export async function seedPdfSession(userData, subjectId, { id, name, question, scheme, pageRanges }, createdAt = new Date().toISOString()) {
  const subject = join(userData, "subjects", subjectId);
  const dir = join(subject, "sessions", id);
  await mkdir(dir, { recursive: true });
  const save = async (fileName, source) => {
    const data = typeof source === "string" ? await readFile(source) : source;
    await writeFile(join(dir, fileName), data);
    return { fileName, bytes: data.length, sha256: createHash("sha256").update(data).digest("hex") };
  };
  await writeFile(join(dir, "session.json"), JSON.stringify({
    version: 1, id, subjectId, name, createdAt, pageRanges,
    questionPdf: question === null ? { fileName: "question.pdf", bytes: 1, sha256: "0".repeat(64) }
      : await save("question.pdf", question),
    schemePdf: scheme ? await save("scheme.pdf", scheme) : null,
    pairing: "unknown", pairingNote: null,
  }));
  return dir;
}

/** Relaunch on the same disposable profile. The caller owns CDP and explicit stops. */
export async function bootPaperApp(launch, entry, runtimeErrors, flags = []) {
  const port = await freePort();
  const electron = launch(port, ["ignore", "ignore", "pipe"], entry, ["--password-store=basic", ...flags]);
  let startup = "";
  electron.stderr.on("data", data => startup = (startup + data).slice(-2000));
  let page;
  try { page = await connectTestPage(port, electron); }
  catch (error) { throw Error(error.message + "\n" + startup); }
  try {
    page.listeners.add(msg => {
      if (msg.method === "Runtime.exceptionThrown") runtimeErrors.push(msg.params.exceptionDetails.text);
    });
    await page.send("Runtime.enable");
    await page.send("Page.bringToFront");
    await waitForRenderer(page.evaluate, "window.harness && document.querySelector('button[title=Settings]')", "renderer shell ready");
    return { port, electron, page };
  } catch (error) { page.close(); throw error; }
}

export function waitForRenderer(evaluate, expression, label) {
  return eventually(() => evaluate("Boolean(" + expression + ")"), label, 15_000);
}

export function clickEnabled(evaluate, selector, label) {
  return evaluate(`(() => {
    const button = [...document.querySelectorAll(${JSON.stringify(selector)})].find(b => !b.disabled && b.textContent.trim() === ${JSON.stringify(label)});
    if (!button) return false;
    button.click();
    return true;
  })()`);
}

export async function withPage(launch, test, { entry, check, flags, commandTimeout } = {}) {
  const port = await freePort();
  const electron = launch(port, "ignore", entry, flags);
  let page;
  try {
    try {
      page = await connectTestPage(port, electron, "page", commandTimeout);
    } finally {
      if (check) check("app launches and exposes a page", Boolean(page), page ? "CDP target found" : "no CDP target");
    }
    const runtimeErrors = [];
    page.listeners.add(msg => {
      if (msg.method === "Runtime.exceptionThrown") runtimeErrors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    });
    await page.send("Runtime.enable");
    await sleep(1200);
    await test(page, runtimeErrors);
  } finally { page?.close(); }
}

export async function withSpeechPage(userData, launch, test) {
  const fixture = await startFakeSpeech(userData);
  try { await withPage(launch, (page, errors) => test(page, fixture.stats, errors), { entry: fixture.entry }); }
  finally { await fixture.close(); }
}

export function pageHelpers({ evaluate, send }) {
  const focusMic = () => evaluate(`document.querySelector('.hold-to-talk').focus()`);
  const poll = async (expression, label) => {
    for (let i = 0; i < 120; i++) {
      const value = await evaluate(expression);
      if (value) return value;
      await sleep(35);
    }
    throw Error("Timed out: " + label);
  };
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
    await poll(`document.querySelector(".answer-panel")?.textContent.includes("Listening")`, "fake mic live");
  };
  const selectSettingsTab = async (name, selector) => {
    await evaluate(`[...document.querySelectorAll('.settings-nav [role=tab]')].find(b => b.textContent === ${JSON.stringify(name)}).click()`);
    await poll(`document.querySelector(${JSON.stringify(selector)}) && document.querySelector('.settings-nav [aria-selected=true]')?.textContent === ${JSON.stringify(name)}`, name + " settings");
  };
  const openAnswerSettings = async (name = "General") => {
    await evaluate(`document.querySelector('button[title="Settings"]').click()`);
    await poll(`Boolean(document.querySelector('.settings-window'))`, "settings modal");
    await selectSettingsTab(name, name === "Debug" ? '[data-testid="debug-marking-scheme"]' : '.answer-preferences');
  };
  const closeSettings = async () => {
    await evaluate(`document.querySelector('button[title="Close settings"]').click()`);
    await poll(`!document.querySelector('.settings-window')`, "close settings");
  };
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
  const dispatch = (type, key, code, windowsVirtualKeyCode, modifiers = 0, text) =>
    send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode, modifiers, text });
  const focusComposer = () => evaluate(`document.querySelector('.answer-editor textarea').focus()`);

  return { evaluate, send, poll, watchTracks, space, openPaper, openAnswer, startHeld, focusMic,
    selectSettingsTab, openSettingsTab: openAnswerSettings, closeSettings, clickPoint, dispatchKey: dispatch, focusComposer };
}

export async function invoke(evaluate, channel, args) {
  const result = await evaluate(`window.harness[${JSON.stringify(channel)}](${JSON.stringify(args) ?? "undefined"})`);
  if (result?.ok !== true) throw Error(channel + ": " + (result?.error?.code ?? "missing result"));
  return result.value;
}

export const canary = "deepgram-plain-canary-smoke";

export async function configureSpeech(evaluate) {
  await invoke(evaluate, "deepgram:setCredential", { credential: canary });
  await invoke(evaluate, "deepgram:setProfile", { sttProfile: "nova-3-multilingual" });
}

export async function seedPapers(userData, evaluate, { second = true } = {}) {
  const subject = await invoke(evaluate, "subject:create", { name: "Biology (SPM)", settings: { schemaId: "spm-science-en", customModels: [], roleOverrides: {} } });
  const address = { subjectId: subject.id, sessionId: "4".repeat(32), runId: "run-smoke", unitId: "1(a)" };
  const pdfBytes = voiceFixturePdf();
  const dir = await seedVoicePaper(userData, address, pdfBytes);
  const otherAddress = { ...address, sessionId: "5".repeat(32) };
  const other = second ? await seedVoicePaper(userData, otherAddress, pdfBytes, "Offline Second Paper", false) : null;
  return { address, dir, otherAddress, other };
}
