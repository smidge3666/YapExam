import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocketServer } from "ws";
import { eventually } from "./test-electron.mjs";
import { activeFormatTasks, readCell } from "./phase4-recovery.mjs";

const listen = server => new Promise((resolve, reject) => {
  server.on("error", reject);
  server.listen(0, "127.0.0.1", () => resolve(server.address().port));
});

export async function withLoopback(marks, run) {
  const loop = { frames: 0, speech: 0, format: 0, vision: 0, other: 0, tagged: false,
    closes: 0, auth: 0, finish: 0, sawAudio: false, held: [], served: [], upgrades: [], sizes: new Set() };
  loop.counts = () => Object.fromEntries(["frames", "speech", "format", "vision", "other"].map(key => [key, loop[key]]));
  const failure = res => `${res} ${marks.sourcePath} ${marks.credential} ${marks.providerKey}`;
  const finalSpeech = (text, finalized = false) => JSON.stringify({ type: "Results", start: 0, is_final: true, from_finalize: finalized,
    channel: { alternatives: [{ transcript: text, words: [{ word: "sample", start: 0, end: 0.2, ...(loop.tagged ? { language: "en" } : {}) }] }] } });
  const ws = new WebSocketServer({ noServer: true });
  loop.clients = ws.clients;
  loop.lateSpeech = () => {
    const client = [...ws.clients][0];
    if (!client || client.readyState !== 1) return false;
    client.send(finalSpeech(marks.late), () => {});
    return true;
  };
  const speech = createServer((req, res) => { loop.other++; res.writeHead(404).end(); });
  speech.on("upgrade", (req, socket, head) => {
    assert.match(req.url, /^\/v1\/listen\?/);
    loop.speech++;
    loop.upgrades.push({ status: loop.speechStatus ?? 101, key: req.headers["sec-websocket-key"] });
    if (req.headers.authorization === `Token ${marks.credential}` && !req.url.includes(marks.credential)) loop.auth++;
    if (loop.speechStatus) {
      const body = failure("Speech error");
      socket.end(`HTTP/1.1 ${loop.speechStatus} Rejected\r\nConnection: close\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
      return;
    }
    ws.handleUpgrade(req, socket, head, client => {
      client.on("error", () => {}); // Killed peers can reset an active socket.
      client.on("close", () => loop.closes++);
      client.on("message", (data, binary) => {
        if (binary) {
          loop.frames++; loop.sizes.add(data.length);
          loop.sawAudio ||= data.includes(marks.audio);
          return;
        }
        if (data.toString() === '{"type":"KeepAlive"}') return;
        if (data.toString() === '{"type":"Finalize"}') {
          client.send(finalSpeech(marks.spoken, true));
          return;
        }
        if (data.toString() !== '{"type":"CloseStream"}') { loop.other++; return; }
        loop.finish++;
        client.send(finalSpeech(marks.spoken));
        client.close(1000);
      });
    });
  });
  const sockets = new Set();
  const provider = createServer(async (req, res) => {
    const chunks = [];
    try { for await (const chunk of req) chunks.push(chunk); }
    catch (error) { if (req.aborted) return; throw error; }
    if (req.url === "/v1/models") {
      return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        data: [{ id: "offline-formatter", context_length: 128000 }, { id: "offline-vision", context_length: 128000 }],
      }));
    }
    if (req.url !== "/v1/chat/completions") { loop.other++; return res.writeHead(404).end(); }
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (body.model === "offline-vision") { loop.vision++; return res.writeHead(500).end(); }
    if (body.model !== "offline-formatter") { loop.other++; return res.writeHead(400).end(); }
    const user = body.messages.find(message => message.role === "user");
    const content = typeof user?.content === "string" ? user.content : user?.content?.find(part => part.type === "text")?.text;
    let payload;
    try { payload = JSON.parse(content); } catch { loop.other++; return res.writeHead(400).end(); }
    if (!payload || Object.keys(payload).sort().join(",") !== "targetLanguage,text" ||
        payload.targetLanguage !== "en" || typeof payload.text !== "string" || !payload.text.trim()) {
      loop.other++; return res.writeHead(400).end();
    }
    loop.format++;
    if (req.headers.authorization === `Bearer ${marks.providerKey}`) loop.formatAuth = (loop.formatAuth ?? 0) + 1;
    const status = loop.formatStatus ?? 200;
    const finish = text => {
      loop.served.push(status);
      if (status !== 200) return res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: failure("Formatter error") } }));
      const completion = { id: "offline-completion", object: "chat.completion", created: 1, model: body.model,
        choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: "stop" }],
        usage: { prompt_tokens: 32, completion_tokens: 5, total_tokens: 37 } };
      return res.writeHead(200, { "content-type": "text/event-stream" }).end(`data: ${JSON.stringify(completion)}\n\ndata: [DONE]\n\n`);
    };
    if (loop.holdFormatter) {
      const held = { active: true, finish };
      loop.held.push(held);
      res.on("close", () => held.active = false);
      return;
    }
    finish(marks.normalized);
  });
  for (const server of [speech, provider]) server.on("connection", socket => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  try {
    loop.sttPort = await listen(speech);
    loop.providerPort = await listen(provider);
    return await run(loop);
  } finally {
    for (const client of ws.clients) client.terminate();
    for (const socket of sockets) socket.destroy();
    await Promise.all([speech, provider, ws].map(server => new Promise(resolve => server.close(resolve))));
  }
}

export async function setupServices(ctx) {
  const { marks, loop } = ctx;
  const provider = await ctx.value("provider:save", { id: null, label: "Offline loopback", baseUrl: `http://127.0.0.1:${loop.providerPort}/v1`,
    apiKey: marks.providerKey, thinkingLevelMap: { off: "off", low: "low", medium: "medium", high: "high" } });
  ctx.routes = {
    formatter: { model: { providerId: provider.id, modelId: "offline-formatter" }, thinking: { kind: "preset", level: "off" }, temperature: null, maxOutputTokens: null },
    vision: { model: { providerId: provider.id, modelId: "offline-vision" }, thinking: { kind: "preset", level: "off" }, temperature: null, maxOutputTokens: null },
  };
  await ctx.value("settings:updateRoleRouting", { routing: ctx.routes });
  await ctx.value("deepgram:setCredential", { credential: marks.credential });
  await ctx.value("deepgram:setProfile", { sttProfile: "nova-3-multilingual" });
}

async function review(ctx, address, text) {
  const reviewed = await ctx.value("answer:review", { ...address, draftId: null, text });
  return { ...address, draftId: reviewed.draftId, reviewId: reviewed.reviewId, text };
}
const assertFault = (result, code) => assert.equal(result.error?.code, code);

export async function faultAndVoiceChecks(ctx) {
  const { A, B, loop, check, marks, userData } = ctx;
  const prev = readCell(ctx.dir(A));
  await ctx.arm("full", marks.full);
  const reviewed = await review(ctx, A, marks.full);
  const { text, ...ids } = reviewed;
  const failed = await ctx.invoke("answer:send", { ...ids, submissionId: "offline-full", expectedRevision: 2, finalText: text, formatId: null, proceedWrong: false });
  await ctx.signal("SQLITE_FULL");
  assertFault(failed, "E_ANSWER_WRITE");
  check("native SQLITE_FULL rolls back answer and receipt; safe retryable write error", failed.error.retryable &&
    JSON.stringify(readCell(ctx.dir(A))) === JSON.stringify(prev));
  // Follow the actual recovery instruction for a failed storage transaction.
  await ctx.click(".page-bar button", "Close");
  await ctx.poll(`!document.querySelector('.question-paper-page')`, "close after disk full");
  await ctx.openAnswer(A);
  check("reopening after SQLITE_FULL restores the last valid answer", (await ctx.value("answer:get", A)).answer?.finalText === marks.post);
  const startStats = loop.counts();
  const schemaDir = join(userData, "schemas"), promptDir = join(userData, "agents");
  const schema = join(schemaDir, "spm-science-en.md"), prompt = join(promptDir, "formatter.md");
  await mkdir(schemaDir, { recursive: true });
  await mkdir(promptDir, { recursive: true });
  await writeFile(schema, "---\nlanguage: [not closed\n---\n");
  try {
    const invalid = await ctx.value("answer:review", { ...A, draftId: null, text: marks.post });
    check("invalid schema permits editing and unassessed review with no normalization target",
      invalid.assessment.language === null && invalid.assessment.status === "unassessed" && invalid.formatId === null &&
      !("lengthHint" in invalid));
    assertFault(await ctx.invoke("answer:normalize", { ...A, draftId: invalid.draftId, reviewId: invalid.reviewId,
      text: marks.post, requestId: "fault-schema" }), "E_ANSWER_SCHEMA");
  } finally { await rm(schema); }
  const draft = await review(ctx, A, marks.post);
  const normalize = suffix => ctx.invoke("answer:normalize", { ...draft, requestId: `fault-${suffix}` });
  await ctx.value("settings:updateRoleRouting", { routing: { ...ctx.routes, formatter: { ...ctx.routes.formatter,
    thinking: { kind: "custom", json: "{not valid json" } } } });
  try { assertFault(await normalize("route"), "E_ANSWER_ROUTE"); }
  finally { await ctx.value("settings:updateRoleRouting", { routing: ctx.routes }); }
  await writeFile(prompt, " \n");
  try { assertFault(await normalize("prompt"), "E_ANSWER_PROMPT"); }
  finally { await rm(prompt); }
  check("malformed schema, route and prompt block Normalize without transport calls", loop.speech === startStats.speech && loop.format === startStats.format);

  for (const [status, code] of [[401, "E_VOICE_AUTH"], [429, "E_VOICE_QUOTA"], [503, "E_VOICE_SERVER"]]) {
    const before = loop.counts();
    loop.speechStatus = status;
    try { assertFault(await ctx.invoke("voice:start", A), code); }
    finally { loop.speechStatus = undefined; }
    const forFormat = await review(ctx, A, marks.post);
    loop.formatStatus = status;
    try { assertFault(await ctx.invoke("answer:normalize", { ...forFormat, requestId: `http-${status}` }), "E_ANSWER_FORMAT"); }
    finally { loop.formatStatus = undefined; }
    // Electron 45.3.2's built-in Undici WebSocket uses useURLCredentials and
    // repeats one 401 authentication fetch with the SAME WebSocket key.
    const upgrades = loop.upgrades.slice(before.speech);
    check(`speech and Formatter HTTP ${status}: safe errors, one logical attempt each`,
      upgrades.length === (status === 401 ? 2 : 1) && upgrades.every(x => x.status === status && !!x.key && x.key === upgrades[0].key) &&
      loop.format === before.format + 1 && loop.served.at(-1) === status,
      `STT=${upgrades.length} wire handshakes, Formatter=${loop.format - before.format}`);
  }
  const audit = await ctx.audit();
  const codes = ["E_ANSWER_WRITE", "E_ANSWER_SCHEMA", "E_ANSWER_ROUTE", "E_ANSWER_PROMPT", "E_VOICE_AUTH", "E_VOICE_QUOTA", "E_VOICE_SERVER", "E_ANSWER_FORMAT"];
  const mainLog = await readFile(join(userData, "logs/main.log"), "utf8");
  check("faults surface as notifications and safe log codes", codes.every(code => audit.notifications.some(item => item.code === code) && mainLog.includes(`"code":"${code}"`)));

  // Test the canary at the real PCM ingress with a known sample in addition to the
  // independently verified Chromium fake mic/worklet path below.
  const taken = await ctx.value("voice:start", A);
  const take = { ...A, captureId: taken.captureId };
  await ctx.evaluate(`window.harness['voice:chunk']({ ...${JSON.stringify(take)}, seq: 0,
    pcm: new TextEncoder().encode(${JSON.stringify(marks.audio)}).buffer }).then(r => { if (!r.ok) throw Error(r.error.code); })`);
  await eventually(() => loop.sawAudio, "PCM canary reached only speech server");
  await ctx.value("voice:stop", { ...take, mode: "cancel", lastSeq: null, reason: "leave" });
  await ctx.startHold();
  const n = loop.frames;
  await eventually(() => loop.frames >= n + 2, "real worklet sent PCM");
  await ctx.endHold();
  await ctx.waitSaved(marks.normalized);
  const spoken = readCell(ctx.dir(A)).current;
  check("fake mic → PCM → untagged speech → automatic formatting and submission saves exact provenance", spoken.revision === 3 &&
    spoken.rawTranscript === marks.spoken && spoken.normalizedText === marks.normalized && spoken.finalText === marks.normalized &&
    spoken.language.status === "unassessed" && spoken.language.language === "en" && spoken.language.taggedWords === 0 && spoken.language.basis === "spoken_final" &&
    loop.sizes.has(3200) && loop.auth === loop.speech && loop.formatAuth === loop.format && loop.clients.size === 1);
  check("paper microphone stays warm between holds", !await ctx.tracksEnded());

  // 4c.5: bind F2 while keeping Debug OFF, persist a typed-only answer with no STT access.
  await ctx.evaluate(`document.querySelector('button[title="Settings"]').click()`);
  await ctx.poll(`document.querySelector('.settings-nav')`, "settings navigation");
  await ctx.evaluate(`[...document.querySelectorAll('.settings-nav [role=tab]')].find(b => b.textContent === 'Debug').click()`);
  await ctx.poll(`document.querySelector('[data-testid=debug-marking-scheme]')`, "debug preferences");
  check("Debug checkbox defaults OFF", await ctx.evaluate(`!document.querySelector('[data-testid=debug-marking-scheme]').checked`));
  await ctx.evaluate(`[...document.querySelectorAll('.settings-nav [role=tab]')].find(b => b.textContent === 'General').click()`);
  await ctx.poll(`document.querySelector('.answer-preferences')`, "general preferences");
  await ctx.evaluate(`(() => { const button = [...document.querySelectorAll('.answer-preferences button')].find(b => b.textContent.trim() === 'Change shortcut'); button.focus(); button.click(); })()`);
  await ctx.key("keyDown", "F2", 113); await ctx.key("keyUp", "F2", 113);
  await ctx.poll(`document.querySelector('.answer-preferences').textContent.includes('Current shortcut: F2')`, "binding set");
  await ctx.evaluate(`document.querySelector('button[title="Close settings"]').click()`);
  await ctx.poll(`!document.querySelector('.settings-window')`, "settings modal closed");
  await ctx.openAnswer(B);
  await eventually(async () => !loop.clients.size && await ctx.tracksEnded(), "warm tracks released on departure");
  const noVoice = loop.speech;
  await ctx.value("deepgram:deleteCredential");
  await ctx.type(marks.typed);
  await ctx.click(".answer-panel button", "Send");
  await ctx.waitSaved(marks.typed);
  await ctx.closeApp();
  await ctx.boot();
  await ctx.openAnswer(B);
  const typed = (await ctx.value("answer:get", B)).answer;
  check("typed-only answer and F2 survive app restart without STT or speech warning", typed.revision === 1 && typed.finalText === marks.typed &&
    !typed.rawTranscript && !typed.segments.length && typed.language.status === "unassessed" && typed.language.language === "en" && typed.language.basis === "typed_only" &&
    loop.speech === noVoice && await ctx.evaluate(`document.querySelector('.hold-to-talk').getAttribute('aria-label').includes('F2') && !document.querySelector('.answer-warning')`));
  await ctx.value("deepgram:setCredential", { credential: marks.credential });
}

export async function teardownChecks(ctx) {
  const { A, B, loop, check, marks, names } = ctx;
  const bCell = readCell(ctx.dir(B)), aCell = readCell(ctx.dir(A));
  for (const action of ["Close", "Switch", "Delete session"]) {
    await ctx.openAnswer(A);
    // Both workers have actually rendered (not just allocated placeholders).
    const oldWorkers = await ctx.dualScroll();
    let pendingFormat;
    if (action === "Close") {
      await ctx.startHold("F2");
      assert.equal(await ctx.evaluate(`window.phase4Tracks.at(-1)?.readyState`), "live");
    } else {
      loop.holdFormatter = true;
      if (action === "Delete session") await ctx.armLate();
      const input = await review(ctx, A, marks.late);
      const before = loop.held.length;
      pendingFormat = ctx.invoke("answer:normalize", { ...input, requestId: "late-" + action.split(" ")[0] });
      await eventually(() => loop.held.length === before + 1 && loop.held.at(-1).active, `admitted Formatter before ${action}`);
      assert.equal(activeFormatTasks(ctx.dir(A)), 1);
      if (action === "Delete session") {
        loop.held.at(-1).finish(marks.late);
        await ctx.waitLate();
      }
    }
    const old = action === "Close" ? undefined : loop.held.at(-1);
    if (action === "Switch") await ctx.open(names.typed);
    else {
      if (action === "Delete session") await ctx.evaluate("document.querySelector('.paper-session-menu-toggle').click()");
      await ctx.click(".page-bar button", action);
    }
    if (action === "Delete session") await ctx.click(".analysis-departure-dialog button", "Delete session");
    if (action === "Close") {
      await ctx.endHold("F2");
    } else {
      await eventually(() => !old.active, `Formatter HTTP response closed on ${action}`);
      if (action === "Switch") old.finish(marks.late); // provider attempts to complete after the real transport abort
      else await ctx.waitLate(true); // already buffered bytes reach the adapter only AFTER Delete abort
      loop.holdFormatter = false;
      assert.equal((await pendingFormat).ok, false, "departure rejects the interrupted normalization");
    }
    if (action === "Delete session") {
      await ctx.waitDelete();
      const audit = await ctx.audit();
      check("Delete entry observes zero SQLite/PDF descriptors, workers, mic tracks and sockets before unlink",
        audit.delete.length === 1 && !audit.delete[0].fds.length && await ctx.workers() === 0 && await ctx.tracksEnded() && !loop.clients.size && !old.active &&
        activeFormatTasks(ctx.dir(A)) === 0 && JSON.stringify(readCell(ctx.dir(A))) === JSON.stringify(aCell));
      await ctx.scanBeforeDelete();
      await ctx.resumeDelete();
      await ctx.waitRemoved(A);
    } else {
      if (action === "Close") await ctx.poll(`!document.querySelector('.question-paper-page')`, "viewer closed");
      await eventually(async () => !loop.clients.size && await ctx.noFds(A) &&
        (await ctx.workerIds()).every(id => !oldWorkers.includes(id)), `${action} drained slot workers and main handles`);
      check(`${action}: both PDF workers/slot readers, SQLite, tracks and external work drained`, await ctx.tracksEnded() &&
        JSON.stringify(readCell(ctx.dir(A))) === JSON.stringify(aCell) && !loop.held.some(x => x.active) && activeFormatTasks(ctx.dir(A)) === 0);
    }
    if (action !== "Close") {
      await ctx.openAnswer(B);
      check(`${action}: late Formatter completion cannot change the other session's answer/UI`,
        JSON.stringify(readCell(ctx.dir(B))) === JSON.stringify(bCell) &&
        (await ctx.waitSaved(marks.typed)).includes(marks.typed) && await ctx.evaluate(`!document.body.textContent.includes(${JSON.stringify(marks.late)}) && document.querySelector('.answer-editor textarea').value === ''`));
    }
    if (action === "Switch") {
      await ctx.openAnswer(A);
      await ctx.startHold("F2");
      const currentPushes = (await ctx.audit()).counts["push:voice:utteranceTranscript"] ?? 0;
      const switched = ctx.open(names.typed);
      // Depending on the close handshake, a final may be sent just before cancellation
      // or be refused by the already closed peer. Neither may apply across the switch.
      const sent = loop.lateSpeech();
      await switched;
      await ctx.endHold("F2");
      await ctx.openAnswer(B);
      await eventually(() => loop.clients.size === 0, "switched STT socket closed");
      check("Switch during a live fake capture cannot apply late STT to the next session", sent && await ctx.tracksEnded() &&
        ((await ctx.audit()).counts["push:voice:utteranceTranscript"] ?? 0) <= currentPushes + 1 &&
        await ctx.evaluate(`document.querySelector('.answer-editor textarea').value === '' && !document.body.textContent.includes(${JSON.stringify(marks.late)})`) &&
        JSON.stringify(readCell(ctx.dir(B))) === JSON.stringify(bCell));
    }
    await sleep(100);
  }
}
