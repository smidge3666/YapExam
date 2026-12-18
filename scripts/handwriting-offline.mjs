// Built Electron handwriting acceptance using only temporary fixture files and loopback models.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { writeFile, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { seedVoicePaper, loopbackMainEntry, pageHelpers } from "./smoke/harness.mjs";
import { withTestElectron, connectTestPage, eventually, freePort } from "./test-electron.mjs";

const address = { subjectId: "6".repeat(32), sessionId: "7".repeat(32), runId: "offline-handwriting", unitId: "1(a)" };
const other = { ...address, unitId: "1(b)" };
const text = "light energy";
const requests = [];
const errors = [];
let review = false;
const graderPrompt = await readFile(new URL("../resources/agents/grader.md", import.meta.url), "utf8");

// Printed black rectangles are synthetic source context; red pen strokes must be
// visible only in the submitted answer, never in clean source attachments.
function fixturePdf() {
  const content = "0 0 0 rg 80 165 20 6 re f 80 101 20 6 re f";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 480 200] /Resources << >> /Contents 5 0 R >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 480 200] /Resources << >> >>",
    "<< /Length " + content.length + " >>\nstream\n" + content + "\nendstream",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += (index + 1) + " 0 obj\n" + object + "\nendobj\n";
    return offset;
  });
  const xref = pdf.length;
  pdf += "xref\n0 " + (offsets.length + 1) + "\n0000000000 65535 f \n";
  for (const offset of offsets) pdf += String(offset).padStart(10, "0") + " 00000 n \n";
  return Buffer.from(pdf + "trailer\n<< /Size " + (objects.length + 1) + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n");
}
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
    assert.equal(request.model, "ink-reader", "handwriting must use the configured Vision model for grading");
    const system = request.messages.find(m => m.role === "system" || m.role === "developer")?.content;
    assert.equal(typeof system === "string" ? system : system?.map(p => p.text).join(""), graderPrompt);
    const parts = user.content;
    assert.ok(Array.isArray(parts));
    const images = parts.filter(part => part.type === "image_url");
    assert.equal(images.length, 3, "one composed answer and two clean source crops");
    const content = parts.find(p => p.type === "text").text;
    const delimiter = "\nClean source evidence in attachment order: ";
    assert.ok(content.includes(delimiter));
    const input = JSON.parse(content.slice(0, content.indexOf(delimiter)));
    assert.equal(input.answerKind, "image");
    assert.equal(input.studentAnswer, null);
    assert.ok(!("sectionPolicy" in input));
    assert.equal(input.questionText, "Name the energy source.");
    const labels = parts.filter(p => p.type === "text").map(p => p.text);
    assert.ok(labels.some(label => label.includes("Submitted student answer")));
    assert.ok(labels.some(label => label.includes("Clean question source")));
    assert.ok(labels.some(label => label.includes("Clean scheme source")));
    const png = Buffer.from(images[0].image_url.url.split(",")[1], "base64");
    assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
    assert.ok(Math.max(width, height) <= 2048 && png.length <= 4*1024*1024);
    requests.push({ type: "grade", answer: png.toString("base64"), clean: images.slice(1).map(p => p.image_url.url) });
    const result = review ? {status:"needs_review", reason:"Synthetic visual review"} :
      {status:"graded",items:[{id:"P1",scope:null,availableMarks:1,awardedMarks:1,reason:"Synthetic grade"}],totalAward:1,confidence:0.8};
    const finish = () => {
      if (res.destroyed) return;
      const prefix = { id: "offline-ink", object: "chat.completion.chunk", created: 1, model: request.model };
      res.writeHead(200, {"content-type": "text/event-stream"});
      res.write("data: " + JSON.stringify({...prefix, choices: [{index: 0, delta: {role: "assistant", content: JSON.stringify(result)}, finish_reason: null}]}) + "\n\n");
      res.write("data: " + JSON.stringify({...prefix, choices: [{index: 0, delta: {}, finish_reason: "stop"}], usage: {prompt_tokens: 20, completion_tokens: 20}}) + "\n\n");
      res.end("data: [DONE]\n\n");
    };
    finish();
  } catch (error) { errors.push(error.message); if (!res.headersSent) res.writeHead(500).end(); else res.destroy(); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const baseUrl = "http://127.0.0.1:" + server.address().port + "/v1";
try {
  await withTestElectron("yapexam-handwriting-", async (userData, launch) => {
    const base = unitId => ({unitId, isContinuation: false, questionText: null, box: null, questionMarks: null, schemeMaxMarks: null,
      figureRefs: [], requiresVisualGrading: false});
    const pageEvidence = (slot, units) => ({ pageKind: slot, sectionHeading: "Section B", sectionTag: "B", figures: [], units });
    const question = (unitId, questionText, box) => ({...base(unitId), questionText, box, questionMarks: 1});
    const scheme = (unitId, word, box) => ({...base(unitId), box, schemeMaxMarks: 1, schemeText: "**"+word+"** [1]"});
    const bytes = fixturePdf();
    await seedVoicePaper(userData, address, bytes, "Offline handwriting", true, {fixturePages: {
      "q:01": pageEvidence("question", [question(address.unitId, "Name the energy source.", [0.12,0.10,0.65,0.22]), question(other.unitId, "Name a gas.", [0.12,0.42,0.65,0.22])]),
      "q:02": pageEvidence("question", []),
      "s:01": pageEvidence("scheme", [scheme(address.unitId, text, [0.12,0.10,0.65,0.22]), scheme(other.unitId, "oxygen", [0.12,0.42,0.65,0.22])]),
    }});
    await writeFile(join(userData, "subjects", address.subjectId, "subject.json"), JSON.stringify({
      version: 1, id: address.subjectId, name: "Offline handwriting", createdAt: new Date().toISOString(), sessionCount: 1,
      settings: { schemaId: "spm-science-en", roleOverrides: {}, customModels: [] },
    }));
    const entry = await loopbackMainEntry(userData);
    const wrapper = await readFile(entry, "utf8");
    await writeFile(entry, `
      import { ipcMain } from "electron";
      const handle = ipcMain.handle.bind(ipcMain);
      ipcMain.handle = (channel, fn) => handle(channel, async (event, request) => {
        if (channel === "answer:draftSave" && request.unitId === "1(a)" && request.ink?.length)
          await new Promise(resolve => setTimeout(resolve, 750));
        return fn(event, request);
      });
      ${wrapper}
    `);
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
      check("smoothing defaults to 5%", await evaluate('document.querySelector(".drawing-smoothing-setting input").value==="5"'));
      await evaluate(`(() => { const e=document.querySelector(".drawing-smoothing-setting input"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(e,"75"); e.dispatchEvent(new Event("input",{bubbles:true})); e.dispatchEvent(new Event("change",{bubbles:true})); })()`);
      await poll('JSON.parse(localStorage.getItem("yapexam-pen-preferences")).smoothing===75', "smoothing stored");
      await closeSettings();
      await openSettingsTab("General");
      check("smoothing survives settings reopen", await evaluate('document.querySelector(".drawing-smoothing-setting input").value==="75"'));
      await closeSettings();
      await openPaper("Offline handwriting");
      await poll("document.querySelectorAll('.pdf-overlay-box').length >= 2", "question regions");
      await select(0);
      const drawHit = `(() => { const b = document.querySelector('.question-pane .write-mode'); if (!b || b.disabled) return false; const r=b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)); })()`;
      const openPanel = async (name, selector) => {
        await button(name, ".question-paper");
        await poll("Boolean(document.querySelector(" + JSON.stringify(selector) + "))", name);
        await poll(drawHit, "Draw mode reachable");
      };
      check("circular pencil toggle sits left of the answer composer in the bottom bar", await evaluate("(() => { const b=document.querySelector('.question-pane .write-mode'), c=document.querySelector('.pdf-composer-island'); return Boolean(b && c && b.closest('.pdf-bottom-center') && b.nextElementSibling===c && b.querySelector('svg') && !b.textContent.trim() && getComputedStyle(b).borderRadius==='50%'); })()"));
      await poll(drawHit, "Draw mode reachable with Analysis/Grading controls");
      check("Draw mode clickable with controls overlay", await evaluate(drawHit));
      await openPanel("Marking scheme", ".question-paper[data-active-panel=scheme]");
      check("Draw mode clickable with marking scheme overlay", await evaluate(drawHit));
      await openPanel("Close marking scheme", ".question-paper[data-active-panel=controls]");
      await button("Draw mode", "body");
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
      const inkPosition = () => evaluate(`(() => {
        const path = document.querySelector(".pdf-handwriting-ink path");
        const box = document.querySelector('.pdf-overlay-box[aria-pressed=true]').getBoundingClientRect();
        const ink = path.getBoundingClientRect();
        return [(ink.x-box.x)/box.width, (ink.y-box.y)/box.height, ink.width/box.width, ink.height/box.height];
      })()`);
      const initialInk = await inkPosition();
      const zoomSelector = ".question-pane .pdf-toolbar select";
      const originalZoom = await evaluate(`document.querySelector('${zoomSelector}').value`);
      const setZoom = value => evaluate(`(() => {
        const select = document.querySelector('${zoomSelector}');
        select.value = '${value}';
        select.dispatchEvent(new Event('change', {bubbles:true}));
      })()`);
      const samples = await evaluate(`(() => {
        const svg=document.querySelector(".pdf-handwriting-ink"), r=svg.getBoundingClientRect(), path=svg.querySelector("path");
        const vb=svg.viewBox.baseVal, scale=1600/Math.max(vb.width,vb.height);
        const c=document.createElement("canvas"); c.width=Math.round(vb.width*scale); c.height=Math.round(vb.height*scale);
        const ctx=c.getContext("2d"); ctx.scale(c.width/vb.width,c.height/vb.height); ctx.fillStyle=path.getAttribute("fill"); ctx.fill(new Path2D(path.getAttribute("d")));
        const point=(x,y)=>[(x-r.left)*c.width/r.width,(y-r.top)*c.height/r.height];
        const sample=(x,y)=>{const [cx,cy]=point(x,y);return [...ctx.getImageData(Math.floor(cx),Math.floor(cy),1,1).data]};
        const count=(x,y)=>{const [cx,cy]=point(x,y);const pixels=ctx.getImageData(Math.round(cx),Math.round(cy)-40,1,81).data;return [...pixels].filter((v,i)=>i%4===3&&v>128).length};
        const x=${stylusStart.x}, y=${stylusStart.y};
        return {vector:svg instanceof SVGSVGElement && path.getAttribute("fill")==="#cc2222" && !!path.getAttribute("clip-path"),color:sample(x+36,y+14),thin:count(x,y),thick:count(x+36,y+14)};
      })()`);
      check("native stylus events render vector ink in chosen color and variable width", samples.vector && samples.color[0]===204 && samples.color[1]===34 && samples.color[2]===34 && samples.thick>samples.thin+3);
      for (const [width,height] of [[800,600],[1024,540],[1440,900],[1920,1080]]) {
        await send("Emulation.setDeviceMetricsOverride", {width,height,deviceScaleFactor:1,mobile:false});
        await evaluate("new Promise(r=>setTimeout(r,300))");
        for (const zoom of ["0.5","2"]) {
          await setZoom(zoom);
          await poll(`document.querySelector('${zoomSelector}').value === '${zoom}'`, "zoom applied");
          const ink = await inkPosition();
          assert.ok(ink.every((v,i)=>Math.abs(v-initialInk[i])<.002), JSON.stringify({width,height,zoom,initialInk,ink}));
        }
        console.log("PASS SVG ink alignment at 50% and 200%", width, height);
      }
      await send("Emulation.clearDeviceMetricsOverride");
      await setZoom(originalZoom);
      await evaluate("new Promise(r=>setTimeout(r,300))");
      await key("z", 2);
      await poll("!document.querySelector('.pdf-handwriting-ink')", "Ctrl+Z removes only stroke");
      check("Ctrl+Z undoes drawing without provider requests", requests.length === 0);
      await eventually(async () => (await value("answer:draftGet", address)).ink.length === 0, "undo persisted after zoom checks");
      await draw(0);
      check("pen lift sends no requests", requests.length === 0);
      // No click or wait for the 250 ms autosave: the second pointer-down
      // must select the other unit and admit its very first stroke.
      await draw(1);
      check("first stroke on the next question selects it synchronously", await evaluate(`document.querySelector('.pdf-overlay-box[aria-pressed="true"]')?.dataset.unitId === ${JSON.stringify(other.unitId)}`));
      await eventually(async () => (await value("answer:draftGet", address)).ink.length === 1, "first vector draft persisted");
      await eventually(async () => (await value("answer:draftGet", other)).ink.length === 1, "immediate second vector draft persisted");
      check("rapid drawing across questions preserves both first strokes", requests.length === 0);
      await button("Clear", ".pdf-writing-toolbar");
      await eventually(async () => (await value("answer:draftGet", other)).ink.length === 0, "second vector draft cleared");
      const unsentInk = (await value("answer:draftGet", address)).ink;
      await select(1);
      check("other unit remains uncommitted", (await value("answer:get", other)).answer === null);
      await evaluate(`(() => { const e=document.querySelector('.answer-editor textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(e, 'unsent typed draft'); e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
      await select(0);
      await poll("!!document.querySelector('.pdf-handwriting-ink')", "vector draft restored on switch");
      await button("Close", ".page-bar-actions");
      await poll("!document.querySelector('.question-paper-page')", "closed paper with drafts");
      await openPaper("Offline handwriting");
      await poll("document.querySelectorAll('.pdf-overlay-box').length >= 2", "reopened question regions");
      await poll("!!document.querySelector('.pdf-handwriting-ink')", "reopened paper vector ink visible before selecting question");
      await select(1);
      await poll("document.querySelector('.answer-editor textarea')?.value === 'unsent typed draft'", "typed draft restored from disk");
      assert.deepEqual((await value("answer:draftGet", address)).ink, unsentInk);
      check("typing and vector ink survive switching and closing/reopening the paper without submissions or provider calls", requests.length === 0 && (await value("answer:get", address)).answer === null && (await value("answer:get", other)).answer === null);
      await evaluate(`(() => { const e=document.querySelector('.answer-editor textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(e, ''); e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
      await select(0);
      await poll("!!document.querySelector('.pdf-handwriting-ink')", "reopened paper vector ink");
      await eventually(async () => (await value("answer:draftGet", other)).text === "", "cleared typed draft persisted");
      if (await evaluate("document.querySelector('.paper-controls-toggle')?.getAttribute('aria-expanded') === 'true'")) await button("Hide paper controls", ".page-bar");
      await button("Draw mode", "body");
      await button("Grade", ".handwriting-actions");
      await eventually(async () => {
        const state = await value("grading:state",address);
        return state.rows.some(r => r.unitId === address.unitId && r.state === "committed" && r.revision === 1);
      }, "first handwritten grade", 20000);
      const saved = (await value("answer:get",address)).answer;
      check("one visual grade request and exact saved image", requests.length === 1 && requests[0].type === "grade" &&
        requests[0].answer === saved.handwritingImage.pngBase64 && saved.handwritingImage.sha256 === createHash("sha256").update(Buffer.from(requests[0].answer,"base64")).digest("hex") &&
        saved.finalText === "" && saved.inputBasis === "handwriting" && saved.revision === 1 && saved.language.status === "unassessed");
      check("other unit was not graded", (await value("answer:get",other)).answer === null);
      await poll("document.querySelector('.handwriting-review img')?.complete && document.querySelector('.handwriting-review img')?.naturalWidth > 0", "saved answer image is displayed");
      check("saved image is the exact submitted PNG", await evaluate(`document.querySelector('.handwriting-review img').src === ${JSON.stringify("data:image/png;base64,"+requests[0].answer)}`));
      const colorCounts = async url => evaluate(`(async () => {
        const img = new Image(); img.src = ${JSON.stringify(url)}; await img.decode();
        const canvas = document.createElement("canvas"); canvas.width=img.naturalWidth; canvas.height=img.naturalHeight;
        const ctx=canvas.getContext("2d"); ctx.drawImage(img,0,0);
        const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
        let black=0,red=0;
        for(let i=0;i<pixels.length;i+=4) {
          if(pixels[i]<40&&pixels[i+1]<40&&pixels[i+2]<40) black++;
          if(pixels[i]>120&&pixels[i+1]<80&&pixels[i+2]<80) red++;
        }
        return {black,red};
      })()`);
      const composited = await colorCounts("data:image/png;base64,"+requests[0].answer);
      const clean = await Promise.all(requests[0].clean.map(colorCounts));
      check("composited answer contains printed black context and red ink; clean crops contain no ink",
        composited.black>0 && composited.red>0 && clean.every(c=>c.black>0&&c.red===0));
      await draw(0);
      await poll("!!document.querySelector('.handwriting-replace-dialog')", "first pen gesture replacement warning");
      await button("Cancel", ".handwriting-replace-dialog");
      check("cancel first stroke preserves saved answer and grade", requests.length===1 && (await value("answer:get",address)).answer.revision===1 &&
        (await value("grading:state",address)).rows.some(r=>r.unitId===address.unitId&&r.revision===1&&r.state==="committed") &&
        !await evaluate("!!document.querySelector('.pdf-handwriting-ink')"));
      await draw(0);
      await button("Continue drawing", ".handwriting-replace-dialog");
      check("confirmation alone commits no image or grade", requests.length===1 && (await value("answer:get",address)).answer.revision===1);
      await draw(0); await draw(0);
      check("later strokes do not prompt for same revision", !await evaluate("!!document.querySelector('.handwriting-replace-dialog')") && await evaluate("!!document.querySelector('.pdf-handwriting-ink')"));
      review=true;
      await button("Grade", ".handwriting-actions");
      await eventually(async () => (await value("answer:get",address)).answer?.revision===2 && requests.length===2, "replacement saved before visual review");
      await poll("!document.querySelector('.handwriting-actions[role=status]') && !!document.querySelector('.handwriting-review img')", "saved image after review");
      const replacement = (await value("answer:get",address)).answer;
      check("review response does not lose the new image revision", replacement.finalText==="" && replacement.handwritingImage.pngBase64===requests[1].answer);
      review=false;
      await button("Grade", ".handwriting-review");
      await eventually(async () => (await value("grading:state",address)).rows.some(r => r.unitId===address.unitId && r.state==="committed" && r.revision===2), "regrade existing image", 20000);
      check("regrading sends retained image without OCR or revision change", requests.length===3 && requests[2].answer===replacement.handwritingImage.pngBase64 &&
        (await value("answer:get",address)).answer.revision===2);
      await select(1);
      await evaluate(`(() => { const e=document.querySelector('.answer-editor textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(e, 'typed original'); e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
      await button("Send");
      await eventually(async () => (await value("answer:get",other)).answer?.finalText==="typed original", "saved typed answer", 15000);
      await poll("!document.querySelector('.answer-editor textarea')?.readOnly", "typed submission settled");
      await draw(1);
      await poll("!!document.querySelector('.handwriting-replace-dialog')", "typed answer first-stroke warning");
      await button("Cancel", ".handwriting-replace-dialog");
      check("typed answer survives cancelled drawing", requests.length===3 && (await value("answer:get",other)).answer.finalText==="typed original" &&
        !await evaluate("!!document.querySelector('.pdf-handwriting-ink')"));
      await draw(1);
      await button("Continue drawing", ".handwriting-replace-dialog");
      await draw(1);
      await button("Save without grading", ".handwriting-actions");
      await eventually(async () => (await value("answer:get",other)).answer?.revision===2, "save-only replacement", 15000);
      const otherSaved = (await value("answer:get",other)).answer;
      check("save without grading replaces typed answer with exact image and makes zero requests", requests.length===3 &&
        otherSaved.finalText==="" && !!otherSaved.handwritingImage?.pngBase64);
      await select(0);
      await draw(0);
      await button("Continue drawing", ".handwriting-replace-dialog");
      await draw(0);
      const preserved = await value("answer:get", address);
      const ink = await evaluate("document.querySelector('.pdf-handwriting-ink')?.outerHTML");
      assert.ok(ink, "unsaved ink is visible before clearing");
      await button("Clear grade", "#session-panel-grading");
      await button("Clear grade", "[role=alertdialog]");
      await eventually(async () => (await value("grading:state",address)).rows.some(r=>r.unitId===address.unitId&&r.state==="ungraded"&&!r.grade), "handwritten grade cleared");
      assert.deepEqual(await value("answer:get", address), preserved);
      assert.equal(await evaluate("document.querySelector('.pdf-handwriting-ink')?.outerHTML"), ink);
      check("Clear grade preserves exact saved handwriting image and visible unsaved ink, with zero extra provider calls", requests.length===3);
      // A compact paper without a printed answer area still needs a drawable
      // answer surface. Use the real toolbar and pointer input, not a save IPC shortcut.
      await button("Clear", ".pdf-writing-toolbar");
      await button("Answer sheet", "body");
      await poll("!!document.querySelector('.answer-sheet-canvas')", "per-unit answer sheet opens");
      const drawSheet = async () => {
        const pt = await evaluate(`(() => { const c=document.querySelector('.answer-sheet-canvas'); c.scrollIntoView({block:'start'}); const r=c.getBoundingClientRect(); return {x:r.left+r.width*.3,y:r.top+Math.min(80,r.height*.2)}; })()`);
        await send("Input.dispatchMouseEvent", {type:"mousePressed",button:"left",buttons:1,clickCount:1,...pt});
        await send("Input.dispatchMouseEvent", {type:"mouseMoved",button:"left",buttons:1,x:pt.x+36,y:pt.y+14});
        const live = await evaluate(`(() => {
          const c=document.querySelector('.answer-sheet-canvas'), r=c.getBoundingClientRect();
          const x=Math.round((${pt.x+36}-r.left)*c.width/r.width), y=Math.round((${pt.y+14}-r.top)*c.height/r.height);
          return c.getContext('2d').getImageData(x-4,y-4,9,9).data.some((v,i)=>i%4===3&&v>0);
        })()`);
        await send("Input.dispatchMouseEvent", {type:"mouseReleased",button:"left",buttons:0,clickCount:1,x:pt.x+36,y:pt.y+14});
        return live;
      };
      let sheetLive = await drawSheet();
      if (await evaluate("!!document.querySelector('.handwriting-replace-dialog')")) {
        await button("Continue drawing", ".handwriting-replace-dialog");
        sheetLive = await drawSheet();
      }
      check("virtual sheet redraws the moving stroke before pointer release", sheetLive);
      await eventually(async()=> { const { ink } = await value("answer:draftGet",address); return ink.length===1 && ink[0].fragment.sourceId === "answer-sheet"; }, "virtual sheet draft autosaved");
      const sheetDraft = (await value("answer:draftGet",address)).ink;
      await select(1);
      await select(0);
      if (!await evaluate("!!document.querySelector('.answer-sheet-canvas')")) await button("Answer sheet", "body");
      await poll(`(() => { const c=document.querySelector('.answer-sheet-canvas'); return c && c.getContext('2d').getImageData(0,0,c.width,c.height).data.some((v,i)=>i%4===3&&v>0); })()`, "virtual sheet ink rendered after revisit");
      assert.deepEqual((await value("answer:draftGet",address)).ink,sheetDraft);

      await button("Save without grading", ".handwriting-actions");
      await eventually(async () => (await value("answer:get",address)).answer?.revision === 3, "virtual sheet saved", 15000);
      const sheetSaved = (await value("answer:get",address)).answer;
      const sheetPng = Buffer.from(sheetSaved.handwritingImage.pngBase64,"base64");
      const sheetColors = await colorCounts("data:image/png;base64,"+sheetSaved.handwritingImage.pngBase64);
      check("virtual sheet saves visible ink as bounded PNG without model calls", requests.length===3 && sheetColors.red>0 && Math.max(sheetPng.readUInt32BE(16),sheetPng.readUInt32BE(20))<=2048 && sheetPng.length<=4*1024*1024);
      check("sheet export does not contain original PDF black source marks", sheetColors.black===0);
      assert.deepEqual((await value("answer:get",other)).answer, otherSaved);
      await button("Grade", ".handwriting-review");
      await eventually(async () => (await value("grading:state",address)).rows.some(r=>r.unitId===address.unitId&&r.revision===3&&r.state==="committed"), "virtual sheet grading", 20000);
      check("virtual sheet uses ordinary visual grading and exact saved image", requests.length===4 && requests[3].answer===sheetSaved.handwritingImage.pngBase64);
      assert.deepEqual(errors, []);
    } finally { page.close(); }
  });
} finally {
  await new Promise(resolve => { server.closeAllConnections(); server.close(resolve); });
}
