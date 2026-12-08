// Built Electron handwriting acceptance using only temporary fixture files and loopback models.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { seedVoicePaper, voiceFixturePdf, loopbackMainEntry, pageHelpers } from "./smoke/harness.mjs";
import { withTestElectron, connectTestPage, eventually, freePort } from "./test-electron.mjs";

const address = { subjectId: "6".repeat(32), sessionId: "7".repeat(32), runId: "offline-handwriting", unitId: "1(a)" };
const other = { ...address, unitId: "1(b)" };
const text = "light energy";
const requests = [];
const errors = [];
let reading = { text }, hold = false, pending = null;
const server = createServer(async (req, res) => {
  try {
    if (req.url === "/v1/models") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({data: [
      { id: "ink-reader", input_modalities: ["text", "image"], context_length: 32768 },
      { id: "ink-grader", input_modalities: ["text"], context_length: 32768 },
    ]}));
    assert.equal(req.url, "/v1/chat/completions");
    let raw = ""; for await (const chunk of req) raw += chunk;
    const request = JSON.parse(raw);
    const user = request.messages.find(m => m.role === "user");
    let result;
    if (request.model === "ink-reader") {
      const images = user.content.filter(part => part.type === "image_url");
      assert.equal(images.length, 1);
      assert.equal(user.content.filter(part => part.type === "text" && part.text?.trim()).length, 0);
      const png = Buffer.from(images[0].image_url.url.split(",")[1], "base64");
      assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
      const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
      assert.ok(Math.max(width, height) <= 2048 && png.length <= 4*1024*1024);
      requests.push({ type: "read", width, height });
      result = reading;
    } else {
      assert.equal(request.model, "ink-grader");
      const content = typeof user.content === "string" ? user.content : user.content.find(p => p.type === "text").text;
      const delimiter = "\n<exam_schema_context>";
      assert.ok(content.includes(delimiter) && content.endsWith("</exam_schema_context>"));
      const input = JSON.parse(content.slice(0, content.indexOf(delimiter)));
      assert.ok(!("sectionPolicy" in input));
      requests.push({ type: "grade", text: input.studentAnswer });
      assert.equal(input.questionText, "Name the energy source.");
      assert.ok([text, "light energy corrected"].includes(input.studentAnswer));
      result = {status:"graded",items:[{id:"P1",scope:null,availableMarks:1,awardedMarks:1,reason:"Correct energy source"}],totalAward:1,confidence:0.8};
    }
    const finish = () => {
      if (res.destroyed) return;
      const prefix = { id: "offline-ink", object: "chat.completion.chunk", created: 1, model: request.model };
      res.writeHead(200, {"content-type": "text/event-stream"});
      res.write("data: " + JSON.stringify({...prefix, choices: [{index: 0, delta: {role: "assistant", content: JSON.stringify(result)}, finish_reason: null}]}) + "\n\n");
      res.write("data: " + JSON.stringify({...prefix, choices: [{index: 0, delta: {}, finish_reason: "stop"}], usage: {prompt_tokens: 20, completion_tokens: 20}}) + "\n\n");
      res.end("data: [DONE]\n\n");
    };
    if (hold && request.model === "ink-reader") { hold = false; pending = { finish, closed: false }; res.once("close", () => pending.closed = true); return; }
    finish();
  } catch (error) { errors.push(error.message); if (!res.headersSent) res.writeHead(500).end(); else res.destroy(); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const baseUrl = "http://127.0.0.1:" + server.address().port + "/v1";
try {
  await withTestElectron("yapexam-handwriting-", async (userData, launch) => {
    const base = unitId => ({unitId, isContinuation: false, questionText: null, box: null, questionMarks: null, schemeMaxMarks: null,
      figureRefs: []});
    const pageEvidence = (slot, units) => ({ pageKind: slot, sectionHeading: "Section B", sectionTag: "B", figures: [], units });
    const question = (unitId, questionText, box) => ({...base(unitId), questionText, box, questionMarks: 1});
    const scheme = (unitId, word) => ({...base(unitId), schemeMaxMarks: 1, schemeText: "**"+word+"** [1]"});
    const bytes = voiceFixturePdf();
    await seedVoicePaper(userData, address, bytes, "Offline handwriting", true, {fixturePages: {
      "q:01": pageEvidence("question", [question(address.unitId, "Name the energy source.", [0.12,0.10,0.65,0.22]), question(other.unitId, "Name a gas.", [0.12,0.42,0.65,0.22])]),
      "q:02": pageEvidence("question", []),
      "s:01": pageEvidence("scheme", [scheme(address.unitId, text), scheme(other.unitId, "oxygen")]),
    }});
    await writeFile(join(userData, "subjects", address.subjectId, "subject.json"), JSON.stringify({
      version: 1, id: address.subjectId, name: "Offline handwriting", createdAt: new Date().toISOString(), sessionCount: 1,
      settings: { schemaId: "spm-science-en", roleOverrides: {}, customModels: [] },
    }));
    const entry = await loopbackMainEntry(userData);
    const port = await freePort();
    const electron = launch(port, "ignore", entry, ["--password-store=basic"]);
    const page = await connectTestPage(port, electron);
    const { evaluate, send, openPaper, openSettingsTab, closeSettings, dispatchKey } = pageHelpers(page);
    const poll = (expr, label) => eventually(() => evaluate("Boolean("+expr+")"), label, 15000);
    const value = async (channel, input) => {
      const result = await evaluate("window.harness["+JSON.stringify(channel)+"]("+JSON.stringify(input)+")");
      assert.ok(result?.ok, channel + ": " + JSON.stringify(result?.error));
      return result.value;
    };
    const button = (label, root = ".answer-panel") => eventually(() => evaluate(`(() => {
      const b = [...document.querySelectorAll(${JSON.stringify(root+" button")})].find(b => b.textContent.trim()===${JSON.stringify(label)} || b.getAttribute("aria-label")===${JSON.stringify(label)});
      if (!b || b.disabled) return false; b.click(); return true;
    })()`), "button " + label, 15000);
    const select = async i => {
      await evaluate(`document.querySelectorAll(".pdf-overlay-box")[${i}].scrollIntoView({block:"center",inline:"nearest"}); document.querySelectorAll(".pdf-overlay-box")[${i}].click()`);
      await poll(`document.querySelector(".answer-panel")?.getAttribute("aria-label")?.includes(${JSON.stringify(i === 0 ? address.unitId : other.unitId)}) && !document.querySelector(".answer-editor textarea")?.readOnly && !document.querySelector(".answer-editor textarea")?.placeholder.startsWith("Loading") && !document.querySelector(".answer-panel .answer-mic")?.disabled`, "selected question loaded");
    };
    const draw = async (i, pen = false) => {
      const pt = await evaluate(`(() => { const r = document.querySelectorAll(".pdf-overlay-box")[${i}].getBoundingClientRect(); return {x:r.left+r.width*0.4,y:r.top+r.height*0.5}; })()`);
      const pointerType = pen ? "pen" : "mouse";
      await send("Input.dispatchMouseEvent", {type:"mousePressed",pointerType,force:pen ? .1 : .5,button:"left",buttons:1,clickCount:1,...pt});
      await send("Input.dispatchMouseEvent", {type:"mouseMoved",pointerType,force:pen ? .9 : .5,button:"left",buttons:1,x:pt.x+36,y:pt.y+14});
      await send("Input.dispatchMouseEvent", {type:"mouseReleased",pointerType,force:0,button:"left",buttons:0,clickCount:1,x:pt.x+36,y:pt.y+14});
      return pt;
    };
    const key = async (letter, modifiers = 0) => {
      const code = "Key" + letter.toUpperCase(), vk = letter.toUpperCase().charCodeAt(0);
      await dispatchKey("keyDown", letter, code, vk, modifiers, modifiers ? undefined : letter);
      await dispatchKey("keyUp", letter, code, vk, modifiers);
    };
    const toolPressed = tool => evaluate(`[...document.querySelectorAll(".pdf-writing-toolbar button")].find(b => b.textContent.trim()===${JSON.stringify(tool)})?.getAttribute("aria-pressed")==="true"`);
    const check = (label, condition) => { assert.ok(condition, label); console.log("PASS  "+label); };
    try {
      await poll("window.harness && document.querySelector('.sidebar-footer')", "shell ready");
      const provider = await value("provider:save", {id: null, label: "Offline ink", baseUrl, apiKey: "sk-offline-handwriting",
        thinkingLevelMap: {off:"off"}});
      const route = modelId => ({model:{providerId:provider.id,modelId},thinking:{kind:"preset",level:"off"},temperature:null,maxOutputTokens:2048});
      await value("settings:updateRoleRouting",{routing:{vision:route("ink-reader"),grader:route("ink-grader")}});
      await openSettingsTab("General");
      check("default drawing shortcuts P and E", await evaluate(`[...document.querySelectorAll(".drawing-preferences select")].map(s=>s.value).join(",")==="p,e"`));
      await evaluate(`(() => { const [pen, eraser]=document.querySelectorAll(".drawing-preferences select"); pen.value="b"; pen.dispatchEvent(new Event("change",{bubbles:true})); eraser.value="r"; eraser.dispatchEvent(new Event("change",{bubbles:true})); })()`);
      await poll(`[...document.querySelectorAll(".drawing-preferences select")].map(s=>s.value).join(",")==="b,r"`, "custom shortcuts");
      check("drawing shortcuts persist locally", await evaluate(`JSON.parse(localStorage.getItem("yapexam-drawing-shortcuts")).pen==="b" && JSON.parse(localStorage.getItem("yapexam-drawing-shortcuts")).eraser==="r"`));
      check("pressure sensitivity defaults on", await evaluate('document.querySelector(".drawing-pressure-setting input").checked'));
      await evaluate('document.querySelector(".drawing-pressure-setting input").click()');
      await poll('JSON.parse(localStorage.getItem("yapexam-pen-preferences")).pressure===false', "disable pressure setting");
      check("pressure setting persists when disabled", await evaluate('!document.querySelector(".drawing-pressure-setting input").checked'));
      await evaluate('document.querySelector(".drawing-pressure-setting input").click()');
      await poll('JSON.parse(localStorage.getItem("yapexam-pen-preferences")).pressure===true', "enable pressure setting");
      await closeSettings();
      await openPaper("Offline handwriting");
      await poll("document.querySelectorAll('.pdf-overlay-box').length >= 2", "question regions");
      await select(0);
      await button("Write Mode");
      check("default pen size and color controls", await evaluate(`document.querySelector('input[aria-label="Pen size"]').value==="3" && document.querySelector('input[aria-label="Pen color"]').value==="#111111"`));
      const setPenInput = (label, value) => evaluate(`(() => { const e=document.querySelector('input[aria-label="'+${JSON.stringify(label)}+'"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(e,${JSON.stringify(value)}); e.dispatchEvent(new Event("input",{bubbles:true})); e.dispatchEvent(new Event("change",{bubbles:true})); })()`);
      await setPenInput("Pen size","12");
      await poll('JSON.parse(localStorage.getItem("yapexam-pen-preferences")).size===12', "pen size changed");
      await setPenInput("Pen color","#cc2222");
      await poll('JSON.parse(localStorage.getItem("yapexam-pen-preferences")).color==="#cc2222"', "pen color changed");
      check("size and color persist", await evaluate(`document.querySelector('input[aria-label="Pen size"]').value==="12" && document.querySelector('input[aria-label="Pen color"]').value==="#cc2222"`));
      await evaluate(`document.querySelector(".pdf-overlay-box[aria-pressed=true]").focus()`);
      await key("r");
      check("custom eraser hotkey selects Eraser", await toolPressed("Eraser"));
      await key("p");
      check("old pen hotkey no longer selects Pen", await toolPressed("Eraser"));
      await key("b");
      check("custom pen hotkey selects Pen", await toolPressed("Pen"));
      const stylusStart = await draw(0, true);
      await poll("document.querySelector('.pdf-handwriting-ink')", "initial stylus ink rendered");
      const samples = await evaluate(`(() => {
        const c=document.querySelector(".pdf-handwriting-ink"), r=c.getBoundingClientRect(), ctx=c.getContext("2d");
        const point=(x,y)=>[(x-r.left)*c.width/r.width,(y-r.top)*c.height/r.height];
        const sample=(x,y)=>{const [cx,cy]=point(x,y);return [...ctx.getImageData(Math.floor(cx),Math.floor(cy),1,1).data]};
        const count=(x,y)=>{const [cx,cy]=point(x,y);const pixels=ctx.getImageData(Math.round(cx),Math.round(cy)-40,1,81).data;return [...pixels].filter((v,i)=>i%4===3&&v>128).length};
        const x=${stylusStart.x}, y=${stylusStart.y};
        return {color:sample(x+36,y+14),thin:count(x,y),thick:count(x+36,y+14)};
      })()`);
      check("native stylus events render chosen color and variable width", samples.color[0]===204 && samples.color[1]===34 && samples.color[2]===34 && samples.thick>samples.thin+3);
      await key("z", 2);
      await poll("!document.querySelector('.pdf-handwriting-ink')", "Ctrl+Z removes only stroke");
      check("Ctrl+Z undoes drawing without provider requests", requests.length === 0);
      await draw(0);
      check("pen lift sends no requests", requests.length === 0);
      await button("Write Mode");
      await select(1);
      check("other unit remains uncommitted", (await value("answer:get",other)).answer === null);
      await select(0);
      await button("Grade");
      await eventually(async () => {
        const state = await value("grading:state",address);
        return state.rows.some(r => r.unitId === address.unitId && r.state === "committed" && r.revision === 1);
      }, "first handwritten grade", 20000);
      const saved = (await value("answer:get",address)).answer;
      check("one scan, one exact-revision grade and saved text", requests.length === 2 && requests[0].type === "read" && requests[1].text === text && saved.finalText === text && saved.inputBasis === "handwriting" && saved.revision === 1 && saved.language.language === "en" && saved.language.status === "unassessed" && saved.language.basis === "typed_only");
      check("other unit was not graded", (await value("answer:get",other)).answer === null);
      await poll("document.querySelector('.handwriting-transcription')?.textContent === 'light energy'", "matching What we read");
      await button("Correct & regrade");
      await evaluate(`(() => { const e=document.querySelector('textarea[aria-label="What we read"]'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(e, 'light energy corrected'); e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
      await button("Confirm & grade");
      await eventually(async () => (await value("grading:state",address)).rows.some(r => r.unitId===address.unitId && r.state==="committed" && r.revision===2), "corrected grade", 20000);
      check("correction grades new revision without rescanning", requests.length===3 && requests[2].text==="light energy corrected" && (await value("answer:get",address)).answer.revision===2);
      await poll("document.querySelector('.handwriting-transcription')?.textContent === 'light energy corrected'", "corrected What we read");
      await button("Write Mode");
      check("entering Write Mode does not prompt", !await evaluate("!!document.querySelector('.handwriting-replace-dialog')"));
      await draw(0);
      await poll("!!document.querySelector('.handwriting-replace-dialog')", "first pen gesture replacement warning");
      await button("Cancel", ".handwriting-replace-dialog");
      check("cancel first stroke preserves saved answer and grade without ink or scanning", requests.length===3 && (await value("answer:get",address)).answer.revision===2 && (await value("grading:state",address)).rows.some(r=>r.unitId===address.unitId && r.revision===2 && r.state==="committed") && !await evaluate("!!document.querySelector('.pdf-handwriting-ink')"));
      await draw(0);
      await button("Continue drawing", ".handwriting-replace-dialog");
      check("confirmation alone commits no ink or answer", requests.length===3 && !await evaluate("!!document.querySelector('.pdf-handwriting-ink')") && (await value("answer:get",address)).answer.revision===2);
      await draw(0);
      await draw(0);
      check("later strokes do not prompt for same revision", !await evaluate("!!document.querySelector('.handwriting-replace-dialog')") && await evaluate("!!document.querySelector('.pdf-handwriting-ink')"));
      hold=true;
      await button("Grade");
      await eventually(() => pending !== null, "held scan", 15000);
      await button("Cancel");
      await eventually(() => pending.closed, "scan cancelled", 15000);
      pending.finish();
      check("cancelled scan retains answer revision and sends no grade", requests.length===4 && (await value("answer:get",address)).answer.revision===2);
      reading={text,unreadableReason:"Check this reading"};
      await button("Grade");
      await poll("document.querySelector('.handwriting-review img')?.complete && document.querySelector('.handwriting-review img')?.naturalWidth > 0", "uncertain reading preview");
      check("uncertain scan pauses without commit or grade", requests.length===5 && (await value("answer:get",address)).answer.revision===2);
      await button("Confirm & grade");
      await eventually(async () => (await value("grading:state",address)).rows.some(r => r.unitId===address.unitId && r.state==="committed" && r.revision===3), "confirmed grade", 20000);
      check("explicit confirmation saves and grades once", requests.length===6 && requests[5].type==="grade" && (await value("answer:get",address)).answer.revision===3);
      await select(1);
      await evaluate(`(() => { const e=document.querySelector('.answer-editor textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(e, 'typed original'); e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
      await button("Send");
      await eventually(async () => (await value("answer:get",other)).answer?.finalText==="typed original", "saved typed answer", 15000);
      await poll("!document.querySelector('.answer-editor textarea')?.readOnly", "typed submission settled");
      await draw(1);
      await poll("!!document.querySelector('.handwriting-replace-dialog')", "typed answer first-stroke warning");
      await button("Cancel", ".handwriting-replace-dialog");
      check("typed answer survives cancelled drawing", requests.length===6 && (await value("answer:get",other)).answer.finalText==="typed original" && !await evaluate("!!document.querySelector('.pdf-handwriting-ink')"));
      await draw(1);
      await button("Continue drawing", ".handwriting-replace-dialog");
      await draw(1);
      reading={text:"handwritten replacement"};
      await button("Save without grading");
      await eventually(async () => (await value("answer:get",other)).answer?.revision===2, "save-only replacement", 15000);
      check("confirmed handwriting replaces typed answer without grading", requests.length===7 && requests[6].type==="read" && (await value("answer:get",other)).answer.finalText==="handwritten replacement");
      await select(0);
      await poll("!document.querySelector('.answer-editor textarea')?.placeholder.startsWith('Loading')", "saved handwritten answer loaded");
      await draw(0);
      await button("Continue drawing", ".handwriting-replace-dialog");
      await draw(0);
      const preserved = await value("answer:get", address);
      const ink = await evaluate("document.querySelector('.pdf-handwriting-ink')?.toDataURL()");
      assert.ok(ink, "unsaved ink is visible before clearing");
      await button("Clear grade", "#session-panel-grading");
      await button("Clear grade", "[role=alertdialog]");
      await eventually(async () => (await value("grading:state",address)).rows.some(r=>r.unitId===address.unitId&&r.state==="ungraded"&&!r.grade), "handwritten grade cleared");
      assert.deepEqual(await value("answer:get", address), preserved);
      assert.equal(await evaluate("document.querySelector('.pdf-handwriting-ink')?.toDataURL()"), ink);
      check("Clear grade preserves exact saved handwriting transcription and visible unsaved ink, with zero extra provider calls", requests.length===7);
      assert.deepEqual(errors, []);
    } finally { page.close(); }
  });
} finally {
  await new Promise(resolve => { server.closeAllConnections(); server.close(resolve); });
}
