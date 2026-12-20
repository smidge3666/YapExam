import { readdir, readFile } from "node:fs/promises";
import { existsSync, readlinkSync, readdirSync, writeFileSync } from "node:fs";
import { Buffer } from "node:buffer";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const binary = value => value instanceof ArrayBuffer ? Buffer.from(value) : ArrayBuffer.isView(value) ? Buffer.from(value.buffer, value.byteOffset, value.byteLength) : null;
const answerNames = ["baseline", "interrupted", "pre", "post", "typed", "spoken", "normalized", "late", "full"];
const secretNames = ["credential", "providerKey", "sourcePath", "profilePath", "audio"];

function hits(value, marks, keys) {
  const bytes = binary(value) ?? Buffer.from(typeof value === "string" ? value : JSON.stringify(value) ?? "");
  return keys.filter(key => {
    const needle = marks[key];
    return [needle, Buffer.from(needle).toString("base64"), Buffer.from(needle).toString("hex")]
      .some(encoded => bytes.includes(encoded)) || bytes.includes(Buffer.from(needle, "utf16le"));
  });
}

function auditPayload(direction, channel, payload, marks) {
  const found = [];
  const walk = (value, path) => {
    if (value && typeof value === "object" && !binary(value)) {
      for (const [key, field] of Object.entries(value)) walk(field, path ? `${path}.${key}` : key);
      return;
    }
    const permitted = (key, at, side) => direction === side && path === at && key;
    const allowedSecret = channel === "deepgram:setCredential" ? permitted("credential", "credential", "in") :
      channel === "provider:save" ? permitted("providerKey", "apiKey", "in") :
      channel === "voice:chunk" ? permitted("audio", "pcm", "in") : false;
    for (const key of hits(value, marks, secretNames)) if (key !== allowedSecret) found.push(key);
    const allowedText = direction === "in" && ((["answer:review", "answer:normalize", "answer:draftSave"].includes(channel) && path === "text") ||
      (channel === "answer:send" && path === "finalText")) || direction !== "in" && (
      channel === "answer:get" && /^(value\.answer\.(finalText|rawTranscript|normalizedText|segments\.\d+\.text))$/.test(path) ||
      (["answer:draftGet", "answer:draftSave"].includes(channel) && path === "value.text") ||
      channel === "answer:normalize" && path === "value.normalizedText" || ["voice:transcript", "voice:utteranceTranscript"].includes(channel) && path === "text" ||
      channel === "voice:pipeline" && path === "finalText" && payload.state === "saved");
    if (!allowedText) found.push(...hits(value, marks, answerNames));
  };
  walk(payload, "");
  return [...new Set(found)];
}

export function mainSessionFds(dir) {
  return readdirSync("/proc/self/fd").flatMap(fd => {
    try { const name = readlinkSync(`/proc/self/fd/${fd}`); return name.startsWith(dir + "/") ? [name.slice(dir.length + 1)] : []; }
    catch (error) { if (error.code !== "ENOENT") throw error; return []; }
  });
}

// Audit the real main boundary (including pushes); only persist counters, never payloads.
export function installAudit({ ipcMain, session, auditFile, marks, deleteFile, resumeDeleteFile, sessionDirs }) {
  const data = { counts: {}, violations: [], notifications: [], delete: [] };
  const flush = () => writeFileSync(auditFile, JSON.stringify(data));
  const record = (direction, channel, value) => {
    const key = `${direction}:${channel}`;
    data.counts[key] = (data.counts[key] ?? 0) + 1;
    for (const violation of auditPayload(direction, channel, value, marks)) data.violations.push({ key, violation });
    if (channel === "notify:push") data.notifications.push({ code: value?.code, operation: value?.context?.operation });
    flush();
  };
  const seenFrames = new WeakSet(), seenContents = new WeakSet();
  const handle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, handler) => handle(channel, async (event, value) => {
    const frame = event.senderFrame;
    if (frame && !seenFrames.has(frame)) {
      seenFrames.add(frame);
      const send = frame.send;
      frame.send = function (name, payload, ...rest) {
        if (!seenContents.has(event.sender) || name !== "notify:push") record("push", name, payload);
        return send.call(this, name, payload, ...rest);
      };
    }
    const contents = event.sender;
    if (!seenContents.has(contents)) {
      seenContents.add(contents);
      const send = contents.send;
      contents.send = function (name, payload, ...rest) {
        record("push", name, payload);
        return send.call(this, name, payload, ...rest);
      };
    }
    record("in", channel, value);
    if (channel === "session:delete") {
      const fds = mainSessionFds(sessionDirs[value.sessionId]);
      data.delete.push({ fds });
      flush();
      writeFileSync(deleteFile, "before-delete");
      for (let i = 0; i < 200; i++) {
        if (existsSync(resumeDeleteFile)) break;
        if (i === 199) throw Error("Offline driver failed to release Delete probe");
        await new Promise(resolve => setTimeout(resolve, 40));
      }
    }
    const result = await handler(event, value);
    record("out", channel, result);
    return result;
  });
  const setPermissionRequestHandler = session.defaultSession.setPermissionRequestHandler.bind(session.defaultSession);
  session.defaultSession.setPermissionRequestHandler = handler => setPermissionRequestHandler((contents, permission, callback, details) => {
    if (permission === "media") { data.counts.media = (data.counts.media ?? 0) + 1; flush(); }
    return handler(contents, permission, callback, details);
  });
  flush();
}

export function privacyControl(marks) {
  return auditPayload("out", "app:bootstrap", { a: marks.credential, b: marks.baseline, c: Buffer.from(marks.audio), d: marks.sourcePath }, marks).length === 4 &&
    !auditPayload("in", "voice:chunk", { pcm: Buffer.from(marks.audio) }, marks).length &&
    !auditPayload("out", "answer:get", { value: { answer: { finalText: marks.typed } } }, marks).length;
}

export async function privacyDiskChecks(ctx) {
  const { A, B, marks, check } = ctx;
  const files = ["logs/main.log", "settings.json", "providers.json", "keys/deepgram-stt.bin"];
  const keyFiles = (await readdir(join(ctx.userData, "keys"))).filter(name => name.endsWith(".bin") && name !== "deepgram-stt.bin");
  files.push(...keyFiles.map(name => `keys/${name}`));
  for (const ids of [A, B]) {
    const dir = ctx.dir(ids).slice(ctx.userData.length + 1);
    for (const file of ["session.json", "agent-log.jsonl", "session-log.jsonl"]) {
      const path = join(dir, file);
      // Session B is typed-only and may never create a voice log; scan it if present.
      if (ids !== B || file !== "session-log.jsonl" || existsSync(join(ctx.userData, path))) files.push(path);
    }
  }
  files.push(ctx.dir(A).split("/sessions/")[0].slice(ctx.userData.length + 1) + "/subject.json");
  const leaks = [];
  for (const file of files) {
    if (hits(await readFile(join(ctx.userData, file)), marks, [...secretNames, ...answerNames]).length) leaks.push(file.split("/").at(-1));
  }
  const local = await ctx.evaluate(`JSON.stringify(Object.fromEntries(Object.entries(localStorage)))`);
  check("log, manifest, settings, encrypted credential and localStorage canary scan", leaks.length === 0 &&
    hits(local, marks, [...secretNames, ...answerNames]).length === 0, `${files.length} required files + renderer preferences; ${leaks.length} file leaks`);
  let tableCount = 0, binaryCount = 0;
  const persisted = new Set(), dbLeaks = [];
  for (const ids of [A, B]) {
    const dir = ctx.dir(ids);
    const db = new DatabaseSync(join(dir, "analysis-v5.sqlite"), { readOnly: true });
    try {
      const owners = new Set(db.prepare("SELECT id FROM documents WHERE kind IN (?, ?)").all("spm.voice.answer", "spm.voice.answer-draft").map(row => row.id));
      if (owners.size === 0) throw new Error("Privacy check found no saved answer documents");
      for (const { name } of db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all()) {
        tableCount++;
        for (const row of db.prepare(`SELECT * FROM "${name.replaceAll('"', '""')}"`).all()) {
          for (const [col, value] of Object.entries(row)) {
            const authorized = name === "document_revisions" && col === "content" && owners.has(row.document_id);
            const found = hits(value, marks, [...secretNames, ...answerNames]);
            for (const key of found) {
              if (authorized && ["baseline", "post", "typed", "spoken", "normalized"].includes(key)) persisted.add(key);
              else dbLeaks.push(`${name}/${key}`);
            }
          }
        }
      }
      for (const file of (await readdir(dir)).filter(name => /^analysis-v5\.sqlite(?:-wal|-shm)?$/.test(name))) {
        binaryCount++;
        for (const key of hits(await readFile(join(dir, file)), marks, [...secretNames, "interrupted", "late"])) dbLeaks.push(`raw/${key}`);
      }
    } finally { db.close(); }
  }
  check("SQLite logical rows restrict plaintext to answer revisions; raw SQLite files omit secrets/audio and discarded Formatter drafts",
    !dbLeaks.length && ["typed", "spoken", "normalized"].every(key => persisted.has(key)),
    `${tableCount} logical tables, ${binaryCount} SQLite files, ${dbLeaks.length} leaks`);
}

export async function privacyIpcChecks(ctx) {
  const { marks, check } = ctx;
  const audits = await ctx.allAudits();
  const probes = audits.map(a => a.counts);
  check("IPC canary audit catches controls and permits only designated input and authorized answer fields",
    privacyControl(marks) && audits.every(a => !a.violations.length) &&
    ["in:deepgram:setCredential", "out:answer:get", "in:voice:chunk", "push:voice:utteranceTranscript", "push:voice:pipeline", "push:notify:push"]
      .every(key => probes.some(a => a[key] > 0)),
    `${probes.reduce((count, a) => count + Object.values(a).reduce((x, y) => x + y, 0), 0)} IPC/permission observations, ${audits.flatMap(a => a.violations).length} leaks`);
}

export async function privacyUiCheck(ctx) {
  const { marks, check } = ctx;
  const closed = await ctx.evaluate("document.body.textContent");
  await ctx.poll(`(() => {
    const button = document.querySelector('.pdf-overlay-saved-control:not([hidden])');
    if (!button) return false;
    if (button.getAttribute('aria-expanded') !== 'true') button.click();
    return document.querySelector('[data-testid=saved-answer-text]')?.textContent === ${JSON.stringify(marks.typed)};
  })()`, "authorized saved answer popup");
  try {
    const rendered = await ctx.evaluate(`(() => {
      const authorized = document.querySelector('[data-testid=saved-answer-review]');
      const outside = document.body.cloneNode(true);
      outside.querySelector('[data-testid=saved-answer-review]')?.remove();
      return { inside: authorized?.textContent, outside: outside.textContent };
    })()`);
    check("saved wording is visible in authorized answer UI only; Debug defaults OFF",
      rendered.inside?.includes(marks.typed) &&
      !hits(closed, marks, [...secretNames, ...answerNames]).length &&
      !hits(rendered.outside, marks, [...secretNames, ...answerNames]).length &&
      await ctx.evaluate(`!document.querySelector('.answer-debug') && !document.querySelector('.answer-panel').textContent.includes('keyword')`));
  } finally {
    await ctx.evaluate(`document.querySelector('.pdf-overlay-saved-control[aria-expanded=true]')?.click()`);
  }
}
