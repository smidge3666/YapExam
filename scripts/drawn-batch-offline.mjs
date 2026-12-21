// Built Electron with the real assembler, PDF.js, handwriting IPC and grading service.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { withTestElectron, freePort, connectTestPage, eventually } from "./test-electron.mjs";
import { fixturePdfBytes, invoke, loopbackMainEntry, pageHelpers, seedPdfSubject, waitForRenderer } from "./smoke/harness.mjs";

const address = { subjectId: "a".repeat(32), sessionId: "b".repeat(32) };
const name = "Drawn batch fixture";
const obs = (printedLabel, markdown, y, kind = "text") => ({
  printedLabel, markdown, box: [.2, y, .6, .08], kind, requiresVisualGrading: false, figureRefs: [],
  marks: printedLabel ? { text: "[1]", amounts: [1] } : null,
});
const questions = [
  [obs("1", "1 Calculate x.", .1), obs("2", "2 Calculate y.", .27),
    obs(null, "Diagram A", .44), obs("3", "3 Explain the diagram.", .57),
    obs("4", "4 Label the diagram.", .71), obs(null, "Answer for 3", .84, "answer_space")],
  [obs(null, "Diagram B", .1), obs("5", "5 Mark point P.", .24), obs("6", "6 Mark point Q.", .38),
    obs("7", "7 Choose a letter.", .52), obs(null, "A Red B Blue", .63), obs("8", "8 Calculate z.", .75)],
];
const scheme = Array.from({length: 8}, (_, i) => obs(String(i+1), (i+1) + (i === 6 ? " A" : " Correct [1]"), .04+i*.115));
const units = ["Q1.1","Q1.2","Q1.4","Q1.5","Q2.2","Q2.3","Q2.4","Q2.6"].map((id,i) => ({
  label: String(i+1), question: [id], scheme: ["S1."+(i+1)], marks: 1,
}));
Object.assign(units[2], { stimulus: ["Q1.3"], answerSpace: ["Q1.6"] });
units[3].stimulus = ["Q1.3"];
units[4].stimulus = units[5].stimulus = ["Q2.1"];
units[6].question.push("Q2.5");
units[6].choice = { options: ["A","B"].map(id => ({ id, sources: ["Q2.5"] })), key: { id: "A", source: "S1.7" } };

function pdf(pages) {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_,i) => (3+2*i)+" 0 R").join(" ")}] >>`];
  for (const fragments of pages) {
    const content = fragments.map(({ markdown, box: [,y] }) =>
      `BT /F 12 Tf 125 ${Math.round(800*(1-y)-16)} Td (${markdown}) Tj ET`).join("\n");
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> /Contents ${objects.length+2} 0 R >>`,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  }
  return fixturePdfBytes(objects);
}

const colors = { direct: "#cc2222", sheet: "#22aa22", margin: "#2222cc", first: "#aa22aa", tie: "#22aaaa", ignored: "#ee8800" };
const expected = { 1: ["direct","sheet"], 2: ["margin"], 4: ["first"], 5: ["tie"], 6: ["tie"] };
async function checkPng(png, wanted) {
  assert.equal(png.subarray(0,8).toString("hex"), "89504e470d0a1a0a");
  assert.ok(png.length <= 4*1024*1024);
  const image = await loadImage(png);
  assert.ok(Math.max(image.width, image.height) <= 2048);
  const ctx = createCanvas(image.width, image.height).getContext("2d");
  ctx.drawImage(image,0,0);
  const pixels = ctx.getImageData(0,0,image.width,image.height).data;
  const counts = new Map();
  for (let i=0; i<pixels.length; i+=4) {
    if (pixels[i] === pixels[i+1] && pixels[i] === pixels[i+2]) continue;
    const rgb = pixels[i]*65536 + pixels[i+1]*256 + pixels[i+2];
    counts.set(rgb, (counts.get(rgb) ?? 0)+1);
  }
  for (const [key, hex] of Object.entries(colors)) {
    const count = counts.get(parseInt(hex.slice(1),16)) ?? 0;
    assert.ok(wanted.includes(key) ? count > 10 : count === 0, JSON.stringify({ key, count, wanted }));
  }
}

const errors = [], grades = new Map(), calls = [];
const server = createServer(async (req,res) => {
  try {
    assert.equal(req.socket.remoteAddress,"127.0.0.1");
    if (req.url === "/v1/models") return res.writeHead(200,{"content-type":"application/json"}).end(JSON.stringify({
      data:[{id:"fixture",input_modalities:["text","image"],context_length:128000,max_output_tokens:16384}],
    }));
    assert.equal(req.url,"/v1/chat/completions");
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const user = JSON.parse(raw).messages.find(m => m.role === "user");
    const parts = Array.isArray(user.content) ? user.content : [{type:"text",text:user.content}];
    const meta = JSON.parse(parts.find(p => p.type === "text").text.split("\nClean source evidence in attachment order: ")[0]);
    let result;
    if (meta.input) {
      calls.push("structure");
      assert.equal(meta.repair, null);
      result = {version:5,inputDigest:meta.input.inputDigest,units};
    } else if (meta.version === 4 && meta.slot) {
      calls.push(meta.slot+meta.pageNumber);
      result = {version:4,fragments:meta.slot === "scheme" ? scheme : questions[meta.pageNumber-1],figures:[]};
    } else {
      calls.push("grade");
      assert.equal(meta.answerKind, "image");
      const id = meta.printedUnitId;
      assert.ok(expected[id] && !grades.has(id), id);
      const images = parts.filter(p => p.type === "image_url").map(p => p.image_url.url.split(",")[1]);
      assert.equal(images.length, 3);
      await checkPng(Buffer.from(images[0],"base64"), expected[id]);
      for (const clean of images.slice(1)) await checkPng(Buffer.from(clean,"base64"), []);
      grades.set(id, images[0]);
      result = {status:"graded",items:[{id:"P1",scope:null,availableMarks:1,awardedMarks:1,reason:"Synthetic grade"}],totalAward:1,confidence:.9};
    }
    const base = {id:"fixture",object:"chat.completion.chunk",created:1,model:"fixture"};
    res.writeHead(200,{"content-type":"text/event-stream"});
    res.write("data: "+JSON.stringify({...base,choices:[{index:0,delta:{role:"assistant",content:JSON.stringify(result)},finish_reason:null}]})+"\n\n");
    res.write("data: "+JSON.stringify({...base,choices:[{index:0,delta:{},finish_reason:"stop"}],usage:{prompt_tokens:20,completion_tokens:20}})+"\n\n");
    res.end("data: [DONE]\n\n");
  } catch (error) {
    errors.push(error);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});
await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
try {
  await withTestElectron("yapexam-drawn-batch-", async (profile,launch) => {
    const question = pdf(questions);
    const sha256 = createHash("sha256").update(question).digest("hex");
    await seedPdfSubject(profile,address.subjectId,name,[{
      id:address.sessionId,name,question,scheme:pdf([scheme]),pageRanges:{question:"1-2",scheme:"1"},
    }],"general");
    const entry = await loopbackMainEntry(profile);
    const log = join(profile,"batch.jsonl"), gate = join(profile,"gate");
    await writeFile(log,"");
    await writeFile(gate,"open");
    const events = async () => (await readFile(log,"utf8")).split("\n").filter(Boolean).map(line => JSON.parse(line));
    // Gate the response only after the real save has committed. Never stub a handwriting save.
    await writeFile(entry, `
      import { ipcMain } from "electron";
      import { appendFileSync, readFileSync } from "node:fs";
      const handle = ipcMain.handle.bind(ipcMain);
      const mode = () => readFileSync(${JSON.stringify(gate)},"utf8");
      const record = data => appendFileSync(${JSON.stringify(log)}, JSON.stringify(data)+"\\n");
      ipcMain.handle = (channel, fn) => handle(channel, async (event, request) => {
        if (channel === "session:saveCoverInk" && mode() === "fail-cover") {
          const { points, fragment } = request.strokes.at(-1);
          const length = points.slice(1).reduce((sum,p,i) => sum + Math.hypot(
            (p.x-points[i].x)*fragment.width,(p.y-points[i].y)*fragment.height),0);
          record({channel,length});
          return {ok:false,error:{code:"E_IO",message:"Fixture cover write failed"}};
        }
        if (channel === "grading:start") record({channel});
        const result = await fn(event,request);
        if (channel === "handwriting:save") {
          const {unitId,expectedRevision,submittedDraftRevision} = request;
          record({channel,unitId,expectedRevision,submittedDraftRevision,ok:result.ok});
          while (mode() === "hold" || mode() === "hold:" + unitId) await new Promise(resolve => setTimeout(resolve,25));
        }
        return result;
      });
      ${await readFile(entry,"utf8")}
    `);
    const port = await freePort();
    const page = await connectTestPage(port,launch(port,"ignore",entry,["--password-store=basic"]));
    const {evaluate,send,openPaper} = pageHelpers(page);
    const value = (channel,input) => invoke(evaluate,channel,input);
    const poll = (expr,label) => waitForRenderer(evaluate,expr,label);
    const click = selector => eventually(() => evaluate(`(() => {
      const b = document.querySelector(${JSON.stringify(selector)});
      if (!b || b.disabled || !b.getClientRects().length) return false;
      b.click(); return true;
    })()`),selector);
    const button = (root,label) => eventually(() => evaluate(`(() => {
      const b = [...document.querySelectorAll("${root} button")].find(b => !b.disabled && b.getClientRects().length &&
        (b.textContent.trim() === "${label}" || b.getAttribute("aria-label") === "${label}"));
      if (!b) return false; b.click(); return true;
    })()`),label);
    const panel = async () => {
      if (await evaluate("document.querySelector('.paper-controls-toggle')?.getAttribute('aria-expanded')==='false'")) await click(".paper-controls-toggle");
      await click("#session-tab-grading");
      await poll("document.querySelector('.grading-question-grid')?.children.length===8","grading tiles");
    };
    try {
      await poll("window.harness && document.querySelector('.sidebar-footer')","shell");
      const provider = await value("provider:save",{id:null,label:name,baseUrl:`http://127.0.0.1:${server.address().port}/v1`,apiKey:"sk-offline-drawn",thinkingLevelMap:{off:"off"}});
      const route = {model:{providerId:provider.id,modelId:"fixture"},thinking:{kind:"preset",level:"off"},temperature:null,maxOutputTokens:8192};
      await value("settings:updateRoleRouting",{routing:{vision:route,formatter:route,grader:route}});
      await evaluate("localStorage.setItem('yapexam-scheme-pane-width','280')");
      await send("Page.reload");
      await openPaper(name);
      if (await evaluate("document.querySelector('.paper-controls-toggle')?.getAttribute('aria-expanded')==='false'")) await click(".paper-controls-toggle");
      await button(".analysis-actions","Start analysis");
      await button(".modal","Start analysis");
      const state = await eventually(async () => {
        const state = await value("analysis:state",address);
        if (errors.length) throw errors[0];
        return state.structure?.state === "ready" && state;
      },"paper structure",30000);
      const run = {...address,runId:state.runId};
      const assembled = await value("analysis:units",address);
      const addr = id => ({...run,unitId:assembled.find(u => u.printedUnitId === String(id)).unitId});
      assert.equal(assembled.length,8);
      assert.equal(assembled[2].answerSpaces.length,1);
      for (const i of [3,4,5]) assert.equal(assembled[i].answerSpaces,undefined);
      assert.equal(assembled[6].choice.key.id,"A");
      await panel();
      console.log("PASS real PDF analysis, eight units, omitted and populated answer spaces, MCQ");
      const select = id => click(`.pdf-overlay-box[data-unit-id="${addr(id).unitId}"]`);
      const grade = () => click(".grading-controls .answer-actions .primary-button");
      const rows = async () => (await value("grading:state",run)).rows;
      const answer = async id => (await value("answer:get",addr(id))).answer;
      const saves = async () => (await events()).filter(e => e.channel === "handwriting:save");
      const starts = async () => (await events()).filter(e => e.channel === "grading:start").length;
      const drawn = async ids => {
        await poll(`[...document.querySelectorAll('.grading-question-grid [data-grade=drawn]')].map(b=>b.textContent).join(',')==='${ids.join(",")}'`,"Drawn "+ids);
        if (ids.length) await poll(`document.querySelector('.grading-controls').textContent.includes('${ids.length} drawn')`,"count "+ids.length);
      };
      const color = async key => {
        await evaluate(`(() => {
          const input=document.querySelector('input[aria-label="Pen color"]');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"${colors[key]}");
          for (const type of ["input","change"]) input.dispatchEvent(new Event(type,{bubbles:true}));
        })()`);
        await poll(`JSON.parse(localStorage.getItem('yapexam-pen-preferences')).color==='${colors[key]}'`,"color "+key);
      };
      const stroke = async (pageNumber,x,y,dx=.06) => {
        const selector = pageNumber ? `.question-pane .pdf-page[data-page="${pageNumber}"]` : ".answer-sheet-canvas";
        const pt = await evaluate(`(async () => {
          const el = document.querySelector('${selector}');
          const scroll = el.closest('.pdf-scroll, .answer-sheet-scroll');
          const bounds = scroll.getBoundingClientRect();
          if (${dx} === 0) scroll.scrollTop = scroll.scrollHeight;
          else scroll.scrollTop += el.getBoundingClientRect().top + el.offsetHeight*${y} - bounds.top - bounds.height*.45;
          await new Promise(resolve=>setTimeout(resolve,200));
          const r=el.getBoundingClientRect(), x=r.left+r.width*${x}, y=r.top+r.height*${y};
          return {x,y,end:x+r.width*${dx},hit:document.elementFromPoint(x,y)?.closest('${selector}')===el};
        })()`);
        assert.ok(pt.hit,JSON.stringify({selector,pt}));
        const pointer = (type,x,buttons) => send("Input.dispatchMouseEvent",{type,x,y:pt.y,button:"left",buttons,clickCount:1,pointerType:"pen",force:buttons*.8});
        const position = () => evaluate(`(() => {
          const el=document.querySelector('${selector}'), r=el.getBoundingClientRect(), scroll=el.closest('.pdf-scroll');
          return {left:r.left,top:r.top,width:r.width,height:r.height,scroll:scroll.scrollTop};
        })()`);
        const before = !dx && await position();
        await pointer("mousePressed",pt.x,1);
        if (!dx) {
          await poll("document.querySelector('.answer-editor textarea') && document.querySelector('.grading-question-grid [aria-current=true]')?.textContent==='8'","pen-down selected written question");
          await evaluate("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
          assert.deepEqual(await position(),before,"switching from MCQ to written moved the page under the pen");
          await pointer("mouseMoved",pt.x,1);
        }
        if (dx) await pointer("mouseMoved",pt.end,1);
        await pointer("mouseReleased",pt.end,0);
        if (!dx) assert.deepEqual(await position(),before,"page moved on pen release");
      };
      await select(7);
      await button("body","Draw mode");
      await color("ignored");
      await stroke(2,.4,.55);
      await poll("document.querySelector('.pdf-handwriting-ink path')","unanswered MCQ ink");
      await drawn([]);
      assert.equal(await answer(7),null);
      await click(".choice-buttons button");
      await eventually(async () => (await answer(7))?.finalText === "A","saved choice");
      await poll("document.querySelector('.choice-buttons button[aria-pressed=true]')","MCQ composer before tap");
      // At the final scroll limit, dropping composer padding even briefly moves the PDF.
      await poll("document.querySelector('.grading-question-grid [aria-current=true]')?.textContent==='7'","MCQ selected");
      const ink = async () => (await value("session:getCoverPreview",{...address,sha256})).ink?.strokes ?? [];
      await eventually(async () => (await ink()).length===1,"MCQ stroke persisted before enabling the failure gate");
      await writeFile(gate,"fail-cover");
      await stroke(2,.4,.78,0);
      await eventually(async () => (await events()).some(e=>e.channel==="session:saveCoverInk"),"rejected tap autosave");
      await poll("document.querySelector('.banner.error')","cover write error");
      assert.equal((await events()).at(-1).length,0,"stationary tap must have zero PDF path length");
      assert.equal(await answer(8),null);
      await drawn([]);
      const before = (await events()).length;
      await grade();
      await eventually(async () => (await rows()).some(r => r.unitId === addr(7).unitId && r.state === "committed"),"saved-only grade despite cover error");
      assert.deepEqual((await events()).slice(before),[{channel:"grading:start"}]);
      assert.equal((await saves()).length,0);
      await writeFile(gate,"open");
      await click(".banner.error button");
      await poll("!document.querySelector('.banner.error')","cover retry");
      const persisted = await ink();
      assert.equal(persisted.length,2);
      assert.equal(persisted[1].fragment.pageNumber,2);
      assert.equal(persisted[1].points.length,1);
      console.log("PASS MCQ to written at the final scroll limit, stable PDF and a single persisted point");
      console.log("PASS ignored tap, no cover flush on saved-only Grade despite failed autosave, MCQ graded locally");
      await color("direct");
      await stroke(1,.4,.14);
      await drawn([1]);
      await button(".pdf-writing-toolbar","Eraser");
      await stroke(1,.4,.14);
      await drawn([]);
      await button(".pdf-writing-toolbar","Pen");
      await stroke(1,.4,.14);
      await drawn([1]);
      await color("margin");
      await stroke(1,.15,.31,.025);
      await drawn([1,2]);
      await color("first");
      await stroke(1,.4,.48);
      await drawn([1,2,4]);
      await poll("document.querySelector('.grading-question-grid [aria-current=true]')?.textContent==='4'","selected diagram owner");
      await color("tie");
      await stroke(2,.4,.14);
      await drawn([1,2,4,5,6]);
      assert.equal(calls.length,4);
      console.log("PASS multiple pages, MCQ exclusion, erase and redraw, nearby margin, figure preference and tie, no automatic requests");
      await select(1);
      await color("sheet");
      await button("body","Answer sheet");
      await poll("document.querySelector('.answer-sheet-canvas')","sheet");
      await stroke(0,.3,.12);
      const draft = await eventually(async () => {
        const draft = await value("answer:draftGet",addr(1));
        return draft.ink.length === 1 && draft;
      },"sheet draft");
      assert.equal(draft.ink[0].fragment.pageNumber,0);
      await button("body","Close answer sheet");
      await panel();
      await writeFile(gate,"hold");
      await grade();
      await eventually(async () => (await saves()).length === 1,"first save");
      const layout = async (mobile,total) => {
        for (const language of ["ms","en"]) {
          await evaluate(`localStorage.setItem("yapexam-language","${language}")`);
          await click("#session-tab-analysis");
          await click("#session-tab-grading");
          const text = (language === "ms" ? "Menyediakan jawapan lukisan" : "Preparing drawn answers") + ` (0/${total})…`;
          await poll(`document.querySelector('.preparing-ink')?.textContent==="${text}"`,text);
          const measured = await evaluate(`(() => {
            const panel=document.querySelector('#paper-controls'), rect=panel.getBoundingClientRect();
            const status=panel.querySelector('.preparing-ink'), actions=status.parentElement;
            const tiles=[...panel.querySelectorAll('.grading-question-grid [data-grade=drawn]')];
            // Also measure the longer two-digit sample with the same grid and live theme.
            const sample=status.cloneNode(false);
            sample.textContent=status.textContent.replace("(0/${total})","(12/15)");
            status.after(sample);
            const all=[status,sample,actions,panel.querySelector('.grading-controls'),panel.querySelector('.grading-question-grid'),...tiles];
            const metrics = { viewport:innerWidth, width:rect.width, tiles:tiles.length, drawer:!!panel.querySelector('.paper-panel-header'),
              full:status.clientWidth===actions.clientWidth,
              fits:all.every(el=>{
                const r=el.getBoundingClientRect();
                return r.width>0 && r.left>=Math.max(0,rect.left)-1 && r.right<=Math.min(innerWidth,rect.right)+1 && el.scrollWidth<=el.clientWidth+1;
              }) };
            sample.remove();
            return metrics;
          })()`);
          assert.equal(measured.drawer,mobile);
          assert.equal(measured.tiles,total);
          assert.ok(mobile ? measured.viewport===360 : measured.width===280,JSON.stringify(measured));
          assert.ok(measured.fits && measured.full,JSON.stringify(measured));
          console.log("PASS",language,text,"plus 12/15 and Drawn tiles fit",mobile?"360px viewport drawer":"280px desktop panel");
        }
      };
      await layout(false,5);
      assert.equal((await saves())[0].submittedDraftRevision,draft.revision);
      assert.equal((await value("answer:draftGet",addr(1))).ink.length,0);
      await button(".grading-controls .answer-actions","Stop");
      await writeFile(gate,"open");
      await poll("!document.querySelector('.preparing-ink') && document.querySelector('.grading-controls .primary-button:enabled')","Stop recovery");
      await drawn([2,4,5,6]);
      const first = await answer(1);
      assert.equal(first.revision,1);
      assert.equal((await saves()).length,1);
      assert.equal(await starts(),1,"no second grading:start after Stop");
      assert.equal(grades.size,0);
      assert.equal(calls.length,4);
      assert.equal(await evaluate("document.querySelectorAll('.grading-controls [role=alert], .banner.error').length"),0);
      await poll(`document.querySelector('.handwriting-review img')?.src==="data:image/png;base64,${first.handwritingImage.pngBase64}"`,"selected preview refreshed");
      await checkPng(Buffer.from(first.handwritingImage.pngBase64,"base64"),["sheet","direct"]);
      console.log("PASS Stop kept first save, merged and cleared sheet, refreshed preview, no grading start, requests or errors");

      const paths = () => evaluate("document.querySelectorAll('.pdf-handwriting-ink path').length");
      const prior = await paths();
      await stroke(1,.55,.14);
      await eventually(async () => await paths() === prior+1,"paper stays editable");
      await drawn([2,4,5,6]);
      assert.deepEqual(await answer(1),first);
      console.log("PASS paper still editable, new strokes do not replace a saved answer");
      await button(".page-bar-actions","Close");
      await poll("!document.querySelector('.question-paper')","paper closed");
      const css = (await Promise.all(["mobile.css","mobile-pdf-controls.css","mobile-session-panels.css"].map(file =>
        readFile("src/app/renderer/ui/"+file,"utf8")))).join("\n");
      await send("Emulation.setDeviceMetricsOverride",{width:360,height:800,deviceScaleFactor:1,mobile:true});
      await send("Page.enable");
      await send("Page.addScriptToEvaluateOnNewDocument",{source:`
        document.addEventListener("readystatechange",()=>{
          if(document.readyState!=="interactive")return;
          document.documentElement.dataset.mobile="true";
          const style=document.createElement("style"); style.textContent=${JSON.stringify(css)}; document.head.append(style);
        });`});
      await send("Page.reload");
      await poll("document.documentElement?.dataset.mobile==='true' && document.querySelector('.sidebar-footer')","mobile shell");
      await openPaper(name);
      await poll("document.querySelector('.paper-controls-toggle')","drawer toggle");
      await panel();
      await drawn([2,4,5,6]);
      await writeFile(gate,"hold");
      await grade();
      await eventually(async () => (await saves()).length === 2,"second save");
      await layout(true,4);
      assert.equal((await saves()).length,2,"no following save while the previous receipt is held");
      assert.equal(await starts(),1);
      // Stop after Q4 commits so the next batch must detect the unchanged figure from scratch.
      await writeFile(gate,"hold:"+addr(4).unitId);
      await eventually(async () => (await saves()).length === 3,"figure saved");
      assert.equal((await answer(4)).revision,1);
      await button(".grading-controls .answer-actions","Stop");
      await writeFile(gate,"open");
      const checkSibling = async status => {
        await poll(`document.querySelector('.grading-question-grid button:nth-child(4)')?.dataset.grade==='${status}'`,"Q4 "+status);
        assert.equal(await evaluate("document.querySelector('.grading-question-grid button:nth-child(3)').dataset.grade"),"unanswered");
        assert.equal(await answer(3),null);
      };
      await drawn([5,6]);
      await checkSibling("answered");
      assert.equal(await starts(),1);
      await send("Page.reload");
      await poll("document.querySelector('.sidebar-footer')","reloaded shell");
      await openPaper(name);
      await panel();
      await drawn([5,6]);
      await checkSibling("answered");
      await button(".grading-controls .answer-actions","Continue grading");
      await eventually(async () => {
        if (errors.length) throw errors[0];
        return (await rows()).filter(r=>r.state==="committed").length===6;
      },"all committed grades",30000);
      assert.deepEqual(errors,[]);
      assert.equal(await starts(),2);
      assert.deepEqual((await events()).filter(e=>e.channel!=="session:saveCoverInk").map(e=>e.channel),
        ["grading:start",...Array(5).fill("handwriting:save"),"grading:start"]);
      const records = await saves();
      assert.deepEqual(records.map(s=>s.unitId),[1,2,4,5,6].map(id=>addr(id).unitId));
      assert.ok(records.every(s=>s.ok && s.expectedRevision===0));
      assert.equal(calls.filter(c=>c==="grade").length,5);
      for (const id of Object.keys(expected)) {
        const saved = await answer(id);
        assert.equal(saved.revision,1);
        assert.equal(saved.handwritingImage.pngBase64,grades.get(id));
        assert.equal((await rows()).find(r=>r.unitId===addr(id).unitId).grade.finalMarks,1);
      }
      await checkSibling("full");
      await drawn([]);
      await poll("document.querySelector('.grading-controls .answer-actions .primary-button:disabled')?.textContent==='Continue grading'","no remaining work");
      console.log("PASS Q3 stayed unanswered after Q4 save refresh, reopen and Continue grading without new ink");
      assert.equal(await answer(8),null);
      assert.equal((await answer(7)).finalText,"A");
      console.log("PASS five sequential revision-zero saves before grading, five bounded isolated PNGs, clean references, exact saved images, six committed grades");
    } catch (error) {
      console.error({calls,errors,events:await events(),ui:await evaluate("document.body.innerText.slice(-1300)")});
      throw error;
    } finally { page.close(); }
  });
} finally {
  await new Promise(resolve => { server.closeAllConnections(); server.close(resolve); });
}
