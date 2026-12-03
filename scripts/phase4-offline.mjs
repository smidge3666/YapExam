// Phase 4d only. Run after npm run build and npm run fixtures, on a dedicated Linux display.
// The generated entry lives outside the app and never exposes its probes in production IPC.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { access, readFile, readdir, readlink, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { platform, release, arch } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { seedVoicePaper } from "./smoke.mjs";
import { connectTestPage, eventually, freePort, openSessionByName, withTestElectron } from "./test-electron.mjs";
import { recoveryChecks, writeGate } from "./phase4-recovery.mjs";
import { privacyDiskChecks, privacyIpcChecks, privacyUiCheck } from "./phase4-privacy.mjs";
import { faultAndVoiceChecks, setupServices, teardownChecks, withLoopback } from "./phase4-voice-loop.mjs";

const results = [];
const check = (name, pass, detail = "") => {
  results.push({ name, pass: Boolean(pass) });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
};
const suffix = randomUUID().replaceAll("-", "");
const marks = Object.fromEntries(["baseline", "interrupted", "pre", "post", "typed", "spoken", "normalized", "late", "full"]
  .map(key => [key, `phase4-${key}-${suffix}`]));
Object.assign(marks, { credential: `offline-stt-${suffix}`, providerKey: `offline-llm-${suffix}`, audio: `pcm-phase4-${suffix}z`,
  sourcePath: `/private/offline-source-${suffix}/candidate.pdf` });
const names = { main: "Offline Voice A", vision: "Offline Voice B", typed: "Offline Voice B" };
const A = { subjectId: "4".repeat(32), sessionId: "a".repeat(32), runId: "run-offline-a", unitId: "1(a)" };
const B = { ...A, sessionId: "b".repeat(32), runId: "run-offline-b" };

async function main(userData, launch, stop, loop) {
  marks.profilePath = userData;
  const root = dirname(userData), auditFiles = [], errors = [], consoleErrors = [];
  const [question, scheme] = await Promise.all([readFile("fixtures/40-text.pdf"), readFile("fixtures/40-scan.pdf")]);
  const dirA = await seedVoicePaper(userData, A, question, names.main, true, { schemeBytes: scheme });
  const dirB = await seedVoicePaper(userData, B, question, names.typed, true, { status: "running" });
  const sessionDirs = { [A.sessionId]: dirA, [B.sessionId]: dirB };
  await writeFile(join(userData, "subjects", A.subjectId, "subject.json"), JSON.stringify({
    version: 1, id: A.subjectId, name: "Offline voices", createdAt: new Date().toISOString(), sessionCount: 2,
    settings: { medium: "DLP", schemaId: "spm-science", roleOverrides: {}, customModels: [] },
  }));
  const gateFile = join(root, "sqlite-gate.json"), signalFile = join(root, "sqlite-signal"),
    deleteFile = join(root, "delete-signal"), resumeDeleteFile = join(root, "delete-resume");
  const lateArm = join(root, "late-format-arm"), lateReady = join(root, "late-format-ready"), lateReleased = join(root, "late-format-released");
  let electron, page, auditFile, bootNo = 0;
  const boot = async () => {
    const trial = ++bootNo;
    auditFile = join(root, `audit-${trial}.json`);
    auditFiles.push(auditFile);
    const entry = join(root, `phase4-main-${trial}.mjs`);
    await writeFile(entry, `
      import { app, ipcMain, session } from 'electron';
      import { existsSync, unlinkSync, writeFileSync } from 'node:fs';
      import { installAudit } from ${JSON.stringify(new URL('./phase4-privacy.mjs', import.meta.url).href)};
      import { installSqliteProbe } from ${JSON.stringify(new URL('./phase4-recovery.mjs', import.meta.url).href)};
      app.commandLine.appendSwitch('use-fake-device-for-media-stream');
      app.commandLine.appendSwitch('disable-background-networking');
      app.commandLine.appendSwitch('no-proxy-server');
      app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1');
      const nativeFetch = fetch;
      globalThis.fetch = async (input, init) => {
        const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
        if (url.origin !== 'http://127.0.0.1:${loop.providerPort}') throw Error('Blocked non-fixture network route');
        const response = await nativeFetch(input, { ...init, redirect: 'error' });
        const arm = ${JSON.stringify(lateArm)};
        if (url.pathname !== '/v1/chat/completions' || !existsSync(arm)) return response;
        unlinkSync(arm);
        // Test-only handoff: the real HTTP response completed, but its delivery to
        // the adapter is held until Delete aborts the task. No permission or IPC bypass.
        const bytes = await response.arrayBuffer();
        writeFileSync(${JSON.stringify(lateReady)}, 'ready');
        const signal = init.signal;
        if (!signal.aborted) await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(Error('Delete did not abort the late-response probe')), 9000);
          signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
        });
        writeFileSync(${JSON.stringify(lateReleased)}, 'released');
        return new Response(bytes, { status: response.status, headers: response.headers });
      };
      globalThis.WebSocket = new Proxy(WebSocket, { construct(target, [source, opts]) {
        const url = new URL(source);
        if (url.origin !== 'wss://api.deepgram.com' || url.pathname !== '/v1/listen') throw Error('Blocked non-fixture STT route');
        return Reflect.construct(target, [new URL(url.pathname + url.search,'ws://127.0.0.1:${loop.sttPort}'), opts]);
      } });
      void app.whenReady().then(() => {
        session.defaultSession.webRequest.onBeforeRequest(({ url }, callback) => {
          callback({ cancel: /^(https?|wss?):/.test(url) });
        });
        installAudit({ ipcMain, session, ...${JSON.stringify({ auditFile, marks, deleteFile, resumeDeleteFile, sessionDirs })} });
      });
      installSqliteProbe(${JSON.stringify({ gateFile, signalFile, dbPath: join(dirA, "analysis-v5.sqlite"), pathCanary: marks.sourcePath })});
      await import(${JSON.stringify(new URL('../out/main/index.mjs', import.meta.url).href)});
    `);
    const port = await freePort();
    electron = launch(port, ["ignore", "ignore", "pipe"], entry, ["--password-store=basic"]);
    let startupLog = "";
    electron.stderr.on("data", bytes => { startupLog = (startupLog + bytes).slice(-3000); });
    try { page = await connectTestPage(port, electron); }
    catch (error) { throw Error(`${error.message}\n${startupLog}`); }
    page.listeners.add(msg => {
      if (msg.method === "Runtime.exceptionThrown") errors.push(msg.params.exceptionDetails.text);
      // A context disappearing on an intentional restart is not a renderer exception.
      if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") consoleErrors.push(msg.params.entry.text);
    });
    await page.send("Runtime.enable");
    await page.send("Log.enable");
    await page.send("Page.bringToFront");
    await poll(`window.harness && document.querySelector('button[title="Settings"]')`, "renderer shell ready");
    await page.evaluate(`(() => {
      window.confirm = () => { throw Error("Unexpected native confirmation"); };
      window.phase4Tracks = [];
      const getMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async constraints => {
        const stream = await getMedia(constraints);
        window.phase4Tracks.push(...stream.getAudioTracks());
        return stream;
      };
    })()`);
  };
  const evaluate = expression => page.evaluate(expression);
  const poll = (expression, label) => eventually(() => evaluate(`Boolean(${expression})`), label, 12000);
  const invoke = (name, args) => evaluate(`window.harness[${JSON.stringify(name)}](${JSON.stringify(args)})`);
  const value = async (name, args) => {
    const result = await invoke(name, args);
    assert.ok(result?.ok, `${name}: ${result?.error?.code ?? "no result"}`);
    return result.value;
  };
  const key = (type, code, num) => page.send("Input.dispatchKeyEvent", { type, key: code === "Space" ? " " : code, code, windowsVirtualKeyCode: num });
  const revealTools = () => evaluate(`(() => { const b = document.querySelector('.answer-more'); if (b && !b.hidden && b.getAttribute('aria-expanded') !== 'true') b.click(); })()`);
  const focusMic = async () => { await revealTools(); await evaluate(`document.querySelector('.hold-to-talk').focus()`); };
  const readSaved = async (text) => {
    await poll(`document.querySelector('.pdf-overlay-saved-control:not([hidden])')`, 'saved answer control');
    await poll(`(() => { const b = document.querySelector('.pdf-overlay-saved-control:not([hidden])'); if (!b) return false;
      if (b.getAttribute('aria-expanded') !== 'true') { b.scrollIntoView({block:'center',inline:'nearest'}); b.click(); }
      return document.querySelector('[data-testid=saved-answer-text]')?.textContent === ${JSON.stringify(text)};
    })()`, 'saved answer in UI');
    const result = await evaluate(`document.querySelector('.answer-saved').textContent`);
    await evaluate(`document.querySelector('.pdf-overlay-saved-control[aria-expanded=true]')?.click()`);
    return result;
  };
  const click = async (selector, text) => { if (text === "Normalize") await revealTools(); return eventually(() => evaluate(`(() => {
    const button = [...document.querySelectorAll(${JSON.stringify(selector)})].find(el => (el.getAttribute('aria-label') || el.textContent.trim()) === ${JSON.stringify(text)});
    if (!button || button.disabled) return false;
    button.click(); return true;
  })()`), `action ${text}`); };
  const open = async name => {
    if (await evaluate(`document.querySelector('.question-paper-page .page-bar h1')?.textContent === ${JSON.stringify(name)}`)) return;
    await evaluate(`document.querySelector('button[title="Show sidebar"]')?.click()`);
    assert.ok((await evaluate(openSessionByName(name))).clicked, `open session ${name}`);
    await poll(`document.querySelector('.question-paper-page .page-bar h1')?.textContent === ${JSON.stringify(name)}`, `active ${name}`);
  };
  const openAnswer = async ids => {
    await open(ids === A ? names.main : names.typed);
    await poll(`document.querySelector('.pdf-overlay-box')`, "committed overlay");
    if (!await evaluate(`Boolean(document.querySelector('.answer-panel'))`)) await evaluate(`document.querySelector('.pdf-overlay-box').click()`);
    await poll(`document.querySelector('.hold-to-talk')?.disabled === false && !document.querySelector('.answer-editor textarea').readOnly`, "answer panel ready");
  };
  const workers = async () => (await page.send("Target.getTargets")).targetInfos.filter(t => t.type === "worker").map(t => t.targetId);
  const auditAt = path => eventually(async () => {
    try { return JSON.parse(await readFile(path, "utf8")); }
    catch (error) { if (error.code === "ENOENT" || error instanceof SyntaxError) return null; throw error; }
  }, "test audit snapshot");
  const ctx = {
    A, B, names, marks, loop, userData, dir: ids => sessionDirs[ids.sessionId], check, boot, open, openAnswer, invoke, value, key, click, evaluate, poll,
    audit: () => auditAt(auditFile), allAudits: () => Promise.all(auditFiles.map(auditAt)),
    waitSaved: readSaved,
    tracksEnded: () => evaluate(`window.phase4Tracks.every(track => track.readyState === 'ended')`),
    workers: async () => (await workers()).length,
    workerIds: workers,
    noFds: async ids => {
      const base = `/proc/${electron.pid}/fd`;
      const targets = await Promise.all((await readdir(base)).map(fd => readlink(join(base, fd)).catch(error => {
        if (error.code !== "ENOENT") throw error;
        return "";
      })));
      return targets.every(target => !target.startsWith(sessionDirs[ids.sessionId] + "/"));
    },
    type: async text => {
      assert.ok(await evaluate(`(() => { const input = document.querySelector('.answer-editor textarea'); if (!input || input.readOnly) return false;
        input.focus(); input.select(); return true; })()`));
      await page.send("Input.insertText", { text });
      await poll(`document.querySelector('.answer-editor textarea').value === ${JSON.stringify(text)}`, "editor input");
    },
    startHold: async (code = "Space") => {
      await page.send("Page.bringToFront");
      await poll(`document.hasFocus()`, "focused test window");
      await focusMic();
      const vk = code === "Space" ? 32 : 113;
      await key("keyDown", code, vk);
      await poll(`document.querySelector('.discard-confirm') || document.querySelector('.answer-status')?.textContent.includes('Listening')`, "hold or confirmation");
      if (await evaluate(`Boolean(document.querySelector('.discard-confirm'))`)) {
        await key("keyUp", code, vk);
        await evaluate(`document.querySelector('.discard-confirm').click()`);
        await poll(`!document.querySelector('.answer-discard') && !document.querySelector('.hold-to-talk').disabled`, "discard confirmed");
        await focusMic();
        await key("keyDown", code, vk);
      }
      await poll(`document.querySelector('.answer-status')?.textContent.includes('Listening')`, "live fake mic");
    },
    endHold: (code = "Space") => key("keyUp", code, code === "Space" ? 32 : 113),
    kill: async () => {
      const exit = await stop(electron);
      page.close();
      return exit;
    },
    closeApp: async () => {
      const exited = new Promise(resolve => electron.once("close", (code, signal) => resolve({ code, signal })));
      await evaluate(`{ void window.harness['window:close'](); true }`).catch(error => {
        if (!/CDP disconnected/.test(error.message)) throw error;
      });
      const exit = await Promise.race([exited, sleep(10000, "timeout", { ref: false })]);
      assert.deepEqual(exit, { code: 0, signal: null });
      await stop(electron); // also clean up Chromium helpers from this launch
      page.close();
    },
    arm: async (mode, marker) => { await rm(signalFile, { force: true }); await writeGate(gateFile, mode, marker); },
    signal: signal => eventually(async () => (await readFile(signalFile, "utf8").catch(error => {
      if (error.code !== "ENOENT") throw error;
      return "";
    })) === signal, `SQLite ${signal}`),
    armLate: () => writeFile(lateArm, "arm"),
    waitLate: (released = false) => eventually(() => access(released ? lateReleased : lateReady).then(() => true, () => false), "late Formatter response boundary"),
    scanBeforeDelete: () => privacyDiskChecks(ctx),
    waitDelete: () => eventually(() => access(deleteFile).then(() => true, () => false), "Delete entry barrier"),
    resumeDelete: () => writeFile(resumeDeleteFile, "continue"),
    waitRemoved: ids => eventually(() => access(sessionDirs[ids.sessionId]).then(() => false, error => {
      if (error.code !== "ENOENT") throw error;
      return true;
    }), "selected session removed"),
    dualScroll: async () => {
      await evaluate(`document.querySelector('.pdf-pane-actions button[aria-pressed="false"]').click()`);
      await poll(`document.querySelectorAll('.pdf-scroll').length === 2 && [...document.querySelectorAll('.pdf-scroll')].every(el=>el.querySelectorAll('.pdf-page').length === 40)`, "dual 40-page viewers");
      for (const n of [1, 20, 40, 1]) {
        const selector = `.pdf-page[data-page="${n}"]`;
        await evaluate(`for (const el of document.querySelectorAll('.pdf-scroll')) {
          const target = el.querySelector(${JSON.stringify(selector)}); el.scrollTop += target.getBoundingClientRect().top - el.getBoundingClientRect().top;
        }`);
        await poll(`[...document.querySelectorAll('.pdf-scroll')].every(el=>!!el.querySelector(${JSON.stringify(`${selector} canvas`)}))`, `both viewers render page ${n}`);
      }
      const ids = await workers();
      assert.equal(ids.length, 2);
      return ids;
    },
  };
  try {
    await boot();
    await setupServices(ctx);
    await recoveryChecks(ctx);
    await faultAndVoiceChecks(ctx);
    await privacyUiCheck(ctx);
    await teardownChecks(ctx);
    await ctx.closeApp();
    await privacyIpcChecks(ctx);
    check("all Electron launches have zero unexpected renderer exceptions or console errors", !errors.length && !consoleErrors.length,
      `${errors.length} runtime exceptions, ${consoleErrors.length} console errors`);
    check("exact loopback totals; no unexpected routes or active connections", loop.speech === 9 && loop.format === 7 &&
      loop.vision === 0 && !loop.other && !loop.clients.size && !loop.held.some(x => x.active),
      `${loop.speech} STT handshakes, ${loop.format} Formatter requests, ${loop.vision} Vision, ${loop.closes} STT closes, ${loop.frames} PCM frames; ${bootNo} app launches`);
  } finally { page?.close(); }
}

try {
  if (platform() !== "linux") throw Error("Offline gate probes Linux SIGKILL and /proc; this runner has not been validated on other OSes");
  console.log(`Phase 4d offline — ${platform()} ${release()} ${arch()}`);
  await withTestElectron("spm-phase4-offline-", (profile, launch, stop) => withLoopback(marks, loop => main(profile, launch, stop, loop)));
  check("tracked profile and Chromium temp root removed", true);
} catch (error) {
  let detail = error.stack ?? String(error);
  for (const [key, value] of Object.entries(marks)) detail = detail.replaceAll(value, `[${key}]`);
  check("4d runner completed without throwing", false, detail);
}
console.log(`\n${results.filter(item => item.pass).length}/${results.length} checks passed`);
if (results.some(item => !item.pass)) process.exitCode = 1;
