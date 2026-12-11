// Actual Electron close/quit, with a temporary profile and a synthetic write failure.
// The only HTTP endpoint is loopback model discovery; no grading/speech requests.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { loopbackMainEntry, pageHelpers, seedVoicePaper, startFakeProvider, voiceFixturePdf } from "./smoke/harness.mjs";
import { connectTestPage, eventually, freePort, withTestElectron } from "./test-electron.mjs";

const address = { subjectId: "6".repeat(32), sessionId: "7".repeat(32), runId: "offline-draft-close", unitId: "1(a)" };
const provider = await startFakeProvider();
try {
  await withTestElectron("yapexam-draft-close-", async (profile, launch) => {
    await seedVoicePaper(profile, address, voiceFixturePdf(), "Draft close paper");
    await writeFile(join(profile, "subjects", address.subjectId, "subject.json"), JSON.stringify({
      version: 1, id: address.subjectId, name: "Draft close subject", createdAt: new Date().toISOString(), sessionCount: 1,
      settings: { schemaId: "spm-science-en", roleOverrides: {}, customModels: [] },
    }));
    const entry = await loopbackMainEntry(profile);
    const tracePath = join(profile, "close-trace"), quitPath = join(profile, "request-quit");
    await writeFile(tracePath, "");
    const wrapper = await readFile(entry, "utf8");
    await writeFile(entry, `
      import { app, ipcMain, dialog } from "electron";
      import { appendFileSync, existsSync, unlinkSync } from "node:fs";
      const trace = message => appendFileSync(${JSON.stringify(tracePath)}, message+"\\n");
      const handle = ipcMain.handle.bind(ipcMain);
      ipcMain.handle = (channel, fn) => handle(channel, async (event, request) => {
        if (channel === "window:close") trace("close");
        if (channel === "answer:draftSave") {
          trace("save:"+request.text);
          if (request.text === "fail flush") return {ok:false,error:{code:"E_ANSWER_WRITE",message:"Synthetic write failure",detail:null,retryable:true}};
        }
        if (channel === "window:draftFlushResult") trace("ack:"+request.saved);
        return fn(event, request);
      });
      dialog.showMessageBox = async (_window, options) => {
        trace("dialog:"+options.defaultId+":"+options.buttons.join("|"));
        return {response:0,checkboxChecked:false};
      };
      app.on("before-quit", () => trace("quit"));
      setInterval(() => {
        const file = ${JSON.stringify(quitPath)};
        if (existsSync(file)) { unlinkSync(file); app.quit(); }
      }, 10).unref();
      ${wrapper}
    `);
    const open = async () => {
      const port = await freePort(), electron = launch(port, "ignore", entry, ["--password-store=basic"]);
      const page = await connectTestPage(port, electron);
      const { evaluate, openPaper } = pageHelpers(page);
      const value = async (channel, request) => {
        const result = await evaluate(`window.harness[${JSON.stringify(channel)}](${JSON.stringify(request)})`);
        assert.ok(result?.ok, channel+": "+JSON.stringify(result?.error));
        return result.value;
      };
      await eventually(() => evaluate("!!document.querySelector('.sidebar-footer')"), "shell ready");
      return { electron, page, evaluate, openPaper, value };
    };
    const answer = async ({ evaluate, openPaper }) => {
      await openPaper("Draft close paper");
      await eventually(() => evaluate("!!document.querySelector('.pdf-overlay-box')"), "question ready");
      await evaluate("document.querySelector('.pdf-overlay-box').click()");
      await eventually(() => evaluate("!!document.querySelector('.answer-editor textarea') && !document.querySelector('.answer-editor textarea').readOnly"), "answer ready");
    };
    const edit = text => `{ const e=document.querySelector('.answer-editor textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,${JSON.stringify(text)}); e.dispatchEvent(new Event('input',{bubbles:true})); }`;
    const readTrace = () => readFile(tracePath, "utf8");
    const waitExit = async electron => {
      await eventually(() => electron.exitCode !== null || electron.signalCode !== null, "normal Electron exit", 15000);
      assert.equal(electron.exitCode, 0);
    };
    let current = await open();
    try {
      await current.value("provider:save", {id:null,label:"Offline draft test",baseUrl:"http://127.0.0.1:"+provider.port+"/v1",apiKey:"sk-test-key-123456",thinkingLevelMap:{off:"off"}});
      await answer(current);
      await current.evaluate(edit("only question autosaved"));
      await eventually(async () => (await current.value("answer:draftGet", address)).text === "only question autosaved", "last question autosave");
      assert.equal((await current.value("answer:get", address)).answer, null);
      await current.evaluate(edit("fail flush") + "; void window.harness['window:close'](); true");
      await eventually(async () => (await readTrace()).includes("dialog:0:Keep open|Close without saving"), "save failure prompted");
      await eventually(() => current.evaluate("!document.querySelector('.app-frame').inert && !!document.querySelector('.banner.error')"), "failed close keeps editor open");
      assert.equal(await current.evaluate("document.querySelector('.answer-editor textarea').value"), "fail flush");
      assert.equal(current.electron.exitCode, null);
      console.log("PASS last-question autosave; failed native close preserves the editable draft and defaults to Keep open");
      await current.evaluate(edit("native window flush") + "; void window.harness['window:close'](); true").catch(e => { if (!/CDP disconnected/.test(e.message)) throw e; });
      await waitExit(current.electron);
      const trace = await readTrace();
      assert.match(trace, /close\nsave:native window flush\nack:true/);
    } finally { current.page.close(); }
    current = await open();
    try {
      await answer(current);
      assert.equal(await current.evaluate("document.querySelector('.answer-editor textarea').value"), "native window flush");
      await current.evaluate(edit("native quit flush"));
      await writeFile(quitPath, "");
      await waitExit(current.electron);
      const trace = await readTrace();
      assert.match(trace, /quit\nsave:native quit flush\nack:true/);
    } finally { current.page.close(); }
    current = await open();
    try {
      await answer(current);
      assert.equal(await current.evaluate("document.querySelector('.answer-editor textarea').value"), "native quit flush");
      assert.equal((await current.value("answer:get", address)).answer, null);
      await current.evaluate("void window.harness['window:close']()").catch(e => { if (!/CDP disconnected/.test(e.message)) throw e; });
      await waitExit(current.electron);
      console.log("PASS immediate BrowserWindow.close and app.quit drain pending writes; both drafts survive process restart without submission");
    } finally { current.page.close(); }
  });
} finally { await provider.close(); }
