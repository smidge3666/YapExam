// End-to-end MCQ acceptance against a synthetic loopback provider.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { withTestElectron, freePort, connectTestPage, eventually } from "./test-electron.mjs";
import { fixturePdfBytes, invoke, loopbackMainEntry, pageHelpers, seedPdfSubject, waitForRenderer } from "./smoke/harness.mjs";

const testAnki = process.argv.includes("--anki");
const address = {subjectId:"a".repeat(32),sessionId:"b".repeat(32)};
const diagramAddress = {...address,sessionId:"c".repeat(32)};
const diagramName = "Diagram options";
let schemePage = 0;
const batch = await readFile("resources/agents/vision-batch.md", "utf8");
const name = "MCQ fixture";
const schemaId = process.argv.includes("--with-schema") ? "general" : null;
const calls = [], errors = [];
let paperType = "auto";
let mixed = false, holdWrittenGrade = false, heldWrittenGrade;
const firstOptions = () => paperType === "objective" ? "A" : mixed ? "AB" : schemaId ? "ABCDE" : "ABCD";
const vision = (await readFile("resources/agents/vision.md", "utf8")).split("\n<!-- yapexam:vision-contract-v4 -->\n")[1];
const mcq = await readFile("resources/agents/vision-mcq.md", "utf8");

const obs = (printedLabel,markdown,box,marks,kind="text") => ({printedLabel,markdown,box,kind,marks:marks===null?null:{text:`[${marks}]`,amounts:[marks]},requiresVisualGrading:false,figureRefs:[]});
const pages = {
  "question:1":[obs("1","1 Which colour has a shorter wavelength than green?",[.075,.13,.85,.08],1), obs("A","A red B blue C orange D yellow" + (schemaId ? " E amber" : ""),[.12,.21,.75,.24],null)],
  "question:2":[obs("2","2 Which direction is opposite to north?",[.075,.13,.85,.08],2), obs("A","A north B east C south",[.12,.72,.75,.23],null)],
  "scheme:1":[obs(null,"| 1 | B | 2 | C |",[.1,.1,.8,.1],null)]
};
// Match the physical page inventory to the selected scope so pairing can be ready.
function fixturePdf(count, variant){
  const questions=[
    ["Which colour has a shorter wavelength than green?", "Red", "Blue", "Orange", "Yellow", ...(schemaId ? ["Amber"] : [])],
    ["Which direction is opposite to north?", "North", "East", "South"]
  ];
  const text=(x,y,size,words)=>`BT /F ${size} Tf ${x} ${y} Td (${words}) Tj ET`;
  const objects=["<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${count} /Kids [${Array.from({length:count},(_,i)=>3+2*i+" 0 R").join(" ")}] >>`];
  for(let i=0;i<count;i++){
    const [stem,...options]=questions[i];
    const content=variant==="scheme" ? text(50,700,20,i ? "1. B    2. C" : "Marking scheme") :
      variant==="grid" && i===1 ? [
        text(60,661,18,"2    Which arrow points south?"),
        ...["A","B","C","D"].map((label,j)=>{
          const x=110+200*(j%2), y=j<2?510:425;
          const rotation=["1 0 0 1","0 -1 1 0","-1 0 0 -1","0 1 -1 0"][j];
          return text(x,y,18,label)+"\nq "+rotation+" "+(x+60)+" "+y+" cm 0 -20 m 0 20 l -7 10 l 0 20 m 7 10 l S Q";
        }),
      ].join("\n") : count===1 ? text(50,700,20,"1   |   B   |   2   |   C") :
      [text(50,745,16,"PHYSICS     /     Multiple choice"),text(510,745,16,(i+1)+" / 2"),
        "0.4 G 50 729 m 550 729 l S",text(60,661,18,(i+1)+"    "+stem),
        ...options.map((o,j)=>text(92,(i===1?205:608)-j*46,19,"ABCDE"[j]+"       "+o)),
        text(50,46,13,"Practice paper     /     Select one answer for each question.")].join("\n");
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> /Contents ${4+2*i} 0 R >>`,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  }
  return fixturePdfBytes(objects);
}
const server = createServer(async (req,res) => {
  try {
    assert.equal(req.socket.remoteAddress,"127.0.0.1");
    if (req.url === "/v1/models") return res.writeHead(200,{"content-type":"application/json"}).end(JSON.stringify({data:[{id:"fixture",input_modalities:["text","image"],context_length:128000,max_output_tokens:16384}]}));
    assert.equal(req.url,"/v1/chat/completions");
    let raw=""; for await(const c of req)raw+=c;
    const request=JSON.parse(raw), user=request.messages.find(m=>m.role==="user");
    const parts=Array.isArray(user.content)?user.content:[{type:"text",text:user.content}];
    const content=parts.find(p=>p.type==="text").text;
    const meta=JSON.parse(content.split("\nClean source evidence in attachment order: ")[0]);
    const images=parts.filter(p=>p.type==="image_url");
    let result;
    if(schemePage){
      const system=request.messages.find(m=>m.role==="system" || m.role==="developer");
      if(meta.input){
        calls.push("structure");
        assert.equal(images.length,0);
        assert.equal(meta.repair,null);
        assert.equal(meta.input.paperType,"objective");
        result={version:5,inputDigest:meta.input.inputDigest,units:["B","C"].map((id,i)=>{
          const question=["Q"+(i+1)+".1","Q"+(i+1)+".2"];
          return {label:String(i+1),question,scheme:schemePage===1?[]:["S2.1"],marks:1,
            choice:{options:[..."ABCD"].map(letter=>({id:letter,sources:[question[1]]})),
              ...(schemePage===2?{key:{id,source:"S2.1"}}:{})}};
        })};
      }else if(meta.slot==="question"){
        calls.push("pair");
        assert.equal(meta.mode,"page_batch");
        assert.deepEqual(meta.pageNumbers,[1,2]);
        assert.equal(images.length,2);
        assert.equal(system?.content,vision+"\n"+batch);
        const box=[.12,.3,.75,.23];
        result={version:4,pages:[
          {pageNumber:1,fragments:pages["question:1"],figures:[]},
          {pageNumber:2,figures:[{id:"grid",caption:null,box}],fragments:[
            obs("2","2 Which arrow points south?",[.075,.13,.85,.08],1),
            {...obs(null,'A  B\n\nC  D\n\n<figure id="grid"/>',box,null,"figure"),figureRefs:["grid"]},
          ]},
        ]};
      }else{
        calls.push("scheme:"+meta.pageNumber);
        assert.equal(meta.slot,"scheme");
        assert.equal(meta.pageNumber,schemePage);
        assert.equal(images.length,1);
        assert.equal(system?.content,vision+"\n"+mcq);
        result={version:4,figures:[],fragments:[schemePage===1
          ? obs(null,"Marking scheme",[.1,.1,.8,.1],null,"heading")
          : obs(null,"1. B\n2. C",[.1,.1,.8,.1],null,"table")]};
      }
    }else if(meta.input){
      calls.push("structure"); assert.equal(images.length,0); assert.equal(meta.repair,null);
      assert.equal(meta.input.paperType,paperType);
      result={version:5,inputDigest:meta.input.inputDigest,units:[paperType === "objective" ? "A" : "B","C"].map((id,i)=>{
        const question=["Q"+(i+1)+".1","Q"+(i+1)+".2"];
        return {label:String(i+1),question,scheme:["S1.1"],marks:paperType==="objective" && !i ? null : i+1,
          choice:{options:[...(i ? "ABC" : firstOptions())].map(letter=>({id:letter,sources:[question[1]]})),key:{source:"S1.1",id}}};
      })};
      if (paperType === "objective" || mixed) delete result.units[1].choice;
    }else if(meta.version===4 && meta.slot){
      const page=meta.slot+":"+meta.pageNumber; calls.push(page); assert.equal(images.length,1);
      const objectiveScheme = paperType === "objective" && meta.slot === "scheme";
      const system = request.messages.find(m=>m.role==="system" || m.role==="developer");
      assert.equal(system?.content, objectiveScheme ? vision+"\n"+mcq : vision);
      assert.ok(pages[page],page);
      const fragments = objectiveScheme ? [{...pages[page][0],kind:"table",markdown:"1. A\n2. C"}] : pages[page];
      if(page === "question:1" && firstOptions().length < 4) {
        const options = firstOptions() === "A" ? "A blue" : "A red B blue";
        result={version:4,fragments:[{...fragments[0],marks:paperType==="objective"?null:fragments[0].marks,markdown:"1 Choose blue."},{...fragments[1],markdown:options}],figures:[]};
      } else result={version:4,fragments,figures:[]};
    }else if (mixed && schemaId && meta.studentAnswer === "South.") {
      calls.push("mixed-grade");
      result={status:"graded",items:[{id:"direction",scope:null,availableMarks:2,awardedMarks:2,reason:"Correct"}],totalAward:2,confidence:.9};
    }else{
      calls.push("unexpected");
      throw Error("MCQs should never reach the grader");
    }
    const respond=()=>{
      if(res.destroyed)return;
      const base={id:"fixture",object:"chat.completion.chunk",created:1,model:"fixture"};
      res.writeHead(200,{"content-type":"text/event-stream"});
      res.write("data: "+JSON.stringify({...base,choices:[{index:0,delta:{role:"assistant",content:JSON.stringify(result)},finish_reason:null}]})+"\n\n");
      res.write("data: "+JSON.stringify({...base,choices:[{index:0,delta:{},finish_reason:"stop"}],usage:{prompt_tokens:20,completion_tokens:20}})+"\n\n");
      res.end("data: [DONE]\n\n");
    };
    if(holdWrittenGrade && result.status==="graded"){
      assert.equal(heldWrittenGrade,undefined);
      heldWrittenGrade=respond;
    }else respond();
  }catch(e){errors.push(String(e));if(!res.headersSent)res.writeHead(500);res.end();}
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
try {
  await withTestElectron("yapexam-mcq-",async(profile,launch)=>{
    if (schemaId) {
      const dir = join(profile, "schemas");
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, schemaId + ".md"), "---\nlanguage: en\nvisionGrading: true\ndefaultMcqMarks: 1\n---\nFixture");
    }
    await seedPdfSubject(profile, address.subjectId, "Maths fixture", [{
      id: address.sessionId, name, question: fixturePdf(2), scheme: fixturePdf(1),
      pageRanges: { question: "1-2", scheme: "1" },
    },{
      id:diagramAddress.sessionId, name:diagramName, question:fixturePdf(2,"grid"), scheme:fixturePdf(2,"scheme"),
      pageRanges:{question:"1-2",scheme:"1"},
    }], schemaId);
    const port=await freePort(), entry=await loopbackMainEntry(profile);
    // Hold the first capture bitmap until the test confirms the other paper is open.
    // The regular MCQ test delays only the response after a persisted choice.
    await writeFile(entry, `
      import { ipcMain } from "electron";
      const register = ipcMain.handle.bind(ipcMain);
      let release, held = false, queuedAt, savedAt;
      const gate = new Promise(resolve => release = resolve);
      const capture = async (channel, handler, event, request) => {
        if (channel === "analysis:submitBitmap" && request.purpose === "grading" && !held) {
          held = true;
          await gate;
        }
        if (channel === "plugins:ankiStatus" && request === "release-test-bitmap") { release(); request = undefined; }
        const result = await handler(event, request);
        if (channel === "plugins:ankiSubmit" && result.ok) queuedAt = Date.now();
        if (channel === "plugins:ankiAck" && result.value) savedAt = Date.now();
        if (channel === "plugins:ankiStatus" && result.ok) Object.assign(result.value,{ held, queuedAt, savedAt });
        return result;
      };
      ipcMain.handle = (channel, handler) => register(channel, ${testAnki} ? (event, request) => capture(channel, handler, event, request) : channel !== "answer:choice" ? handler : async (event, request) => {
        const result = await handler(event, request);
        if (request.choice === "B") await new Promise(resolve => setTimeout(resolve, 150));
        return result;
      });
    ` + await readFile(entry, "utf8"));
    const page=await connectTestPage(port,launch(port,"ignore",entry,["--password-store=basic"]));
    try {
      const {evaluate,send,openPaper,dispatchKey}=pageHelpers(page);
      const value = (channel, input) => invoke(evaluate, channel, input);
      const poll = (expression, label) => waitForRenderer(evaluate, expression, label);
      const click=(label,root="body")=>eventually(()=>evaluate(`(()=>{const b=[...document.querySelectorAll(${JSON.stringify(root+" button")})].find(b=>!b.disabled&&b.getClientRects().length&&(b.textContent.trim()===${JSON.stringify(label)}||b.getAttribute('aria-label')===${JSON.stringify(label)}));if(!b)return false;b.click();return true})()`),label,15000);
      await poll("window.harness && document.querySelector('.sidebar-footer')","shell ready");
      const provider=await value("provider:save",{id:null,label:"Maths fixture",baseUrl:`http://127.0.0.1:${server.address().port}/v1`,apiKey:"sk-offline-maths",thinkingLevelMap:{off:"off"}});
      const route={model:{providerId:provider.id,modelId:"fixture"},thinking:{kind:"preset",level:"off"},temperature:null,maxOutputTokens:8192};
      await value("settings:updateRoleRouting",{routing:{vision:route,formatter:route}});
      if (testAnki) await value("plugins:setConfig", { enabled: { "core-anki": true } });
      await page.send("Page.reload");
      await openPaper(name);
      if(await evaluate("document.querySelector('.paper-controls-toggle')?.getAttribute('aria-expanded')==='false'")) await click("Show paper controls");
      await click("Start analysis",".analysis-actions").catch(async e=>{console.error(await evaluate("document.querySelector('#paper-controls')?.innerText"));throw e;});
      assert.equal(await evaluate("document.querySelector('.modal[role=dialog] select')?.value"),"auto");
      await click("Start analysis",".modal[role=dialog]");
      const settled=await eventually(async()=>{const state=await value("analysis:state",address);return state.structure?.state==="ready"?state:null;},"selected paper structured",30000).catch(async e=>{console.error({state:await value("analysis:state",address),calls,errors});throw e;});
      assert.deepEqual(settled.structure.reviewRegions,[]);
      const units=await value("analysis:units",address);
      assert.equal(units.length,2); const shared=units.find(u=>u.printedUnitId==="1"),other=units.find(u=>u.printedUnitId==="2");
      assert.deepEqual(units.map(u=>u.choice?.key?.id),["B","C"]);
      const run={...address,runId:settled.runId};
      const addr=u=>({...run,unitId:u.unitId});
      const answer=async u=>(await value("answer:get",addr(u))).answer;
      const select=async u=>{
        const selector=JSON.stringify('.pdf-overlay-box[data-unit-id="'+u.unitId+'"]');
        await poll("document.querySelector("+selector+")","question");
        await evaluate("document.querySelector("+selector+").click()");
        await poll("document.querySelector('.choice-buttons button:enabled')","choices");
      };
      if (testAnki) {
        for (const u of units) await value("answer:choice", { ...addr(u), structureRevision:u.structureRevision,
          submissionId:randomUUID(), choice:"A", expectedRevision:0 });
        await value("grading:start", run);
        await eventually(async () => (await value("grading:state", run)).rows.filter(r=>r.grade?.finalMarks===0).length===2,"two wrong answers");
        await send("Page.reload");
        await openPaper(name);
        await evaluate("document.querySelector('#session-tab-grading').click()");
        await poll("document.querySelector('.anki-grade-actions button:enabled')?.textContent.includes('(2)')","bulk action");
        const before = calls.length;
        const status = () => value("plugins:ankiStatus");
        const start = await evaluate(`(() => {
          const start = Date.now();
          document.querySelector('.anki-grade-actions button').click();
          document.querySelectorAll('.session-entry-name').forEach(el => {
            if (el.textContent === '${diagramName}') el.closest('button').click();
          });
          return start;
        })()`);
        await eventually(async () => (await status()).pending === 2, "queued");
        const queued = (await status()).queuedAt - start;
        await poll(`document.querySelector(".page-bar h1")?.textContent === "${diagramName}"`, "switched paper");
        await eventually(async () => (await status()).held, "blocked raster");
        assert.equal((await status()).pending, 2);
        await value("plugins:ankiStatus", "release-test-bitmap");
        await eventually(async () => !(await status()).pending, "batch completion");
        const completed = (await status()).savedAt - start;
        assert.equal((await status()).failed, 0);
        await evaluate("[...document.querySelectorAll('.nav-item')].find(el=>el.textContent.toLowerCase().includes('anki')).click()");
        await poll("document.body.innerText.includes('2 questions queued')","two Anki copies");
        const copies = await evaluate(`new Promise((resolve, reject) => {
          const open = indexedDB.open("yapexam-core-anki");
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            const read = db.transaction("questions").objectStore("questions").getAll();
            read.onsuccess = () => resolve(read.result.map(row => ({
              scheme: row.scheme, answer: row.answer, question: row.question,
              crops: row.images.every(i => i.side === "front" && i.blob.size > 0) && row.images.length > 0,
            })));
            read.onerror = () => reject(read.error);
            db.close();
          };
        })`);
        assert.deepEqual(copies.map(c => c.scheme).sort(), ["B","C"]);
        assert.ok(copies.every(c => c.answer === "A" && c.crops && c.question.includes(c.scheme === "B" ? "wavelength" : "north")));
        await openPaper(name);
        await select(shared);
        await click("Question 1 actions");
        const single = Date.now();
        await click("Flag for Anki");
        await poll("document.body.innerText.includes('1 already flagged')", "duplicate");
        assert.equal(calls.length, before);
        console.log("PASS offline Anki", {queued, completed, singleQueued: (await status()).queuedAt-single, singleCompleted: (await status()).savedAt-single, providerCalls: calls.length-before});
        return;
      }
      const navKey=async letter=>{for(const type of ["keyDown","keyUp"]) await dispatchKey(type,letter,"Key"+letter.toUpperCase(),letter.toUpperCase().charCodeAt(0));};
      const optionsVisible = async (u, mobile = false) => {
        const selector=JSON.stringify('.pdf-overlay-box[data-unit-id="'+u.unitId+'"]');
        await poll(`(()=>{
          const pane=document.querySelector('.question-pane'), boxes=pane.querySelectorAll(${selector});
          if(boxes.length!==2 || boxes[1].getAttribute("aria-pressed")!=="true" || !pane.querySelector(".choice-buttons button:enabled"))return false;
          const r=boxes[1].getBoundingClientRect(), v=pane.querySelector('.pdf-scroll').getBoundingClientRect();
          const controls=[...pane.querySelectorAll('.pdf-composer-island, .pdf-bottom-bar')].filter(el=>el.getClientRects().length);
          if(!controls.length)return false;
          let limit=Math.min(v.bottom,...controls.map(el=>el.getBoundingClientRect().top));
          if(${mobile}) limit=Math.min(limit,...Array.from(pane.querySelectorAll(".choice-buttons button"), b=>b.getBoundingClientRect().top));
          // Leave a visible gap even after rounding the 12px control inset.
          return r.top>=v.top-2 && r.bottom<=limit-8;
        })()`,"printed options above visible controls");
      };
      await click("Draw mode");
      await poll("document.querySelector('.pdf-writing-toolbar')", "drawing toolbar");
      const checkSheetDisabled = async () => assert.equal(await evaluate("[...document.querySelectorAll('.pdf-writing-toolbar button')].find(b=>b.textContent==='Answer sheet')?.disabled"), true);
      await checkSheetDisabled();
      // Scroll and draw before using W/S or clicking a question.
      for (const [unit, index] of [[other, 1], [shared, 0]]) {
        const selector = JSON.stringify('.pdf-overlay-box[data-unit-id="' + unit.unitId + '"]');
        await poll(`document.querySelectorAll(${selector})[${index}]`, "MCQ region");
        const point = await evaluate(`(() => {
          const box = document.querySelectorAll(${selector})[${index}];
          box.scrollIntoView({block:"center", behavior:"instant"});
          const r = box.getBoundingClientRect();
          return { x:r.left+r.width*.35, y:r.top+r.height*.3 };
        })()`);
        for (const type of ["mousePressed","mouseReleased"]) await send("Input.dispatchMouseEvent", {
          type, button:"left", buttons:type==="mousePressed"?1:0, clickCount:1, ...point
        });
        await poll(`document.querySelector(${selector})?.getAttribute("aria-pressed")==="true" && document.querySelector('.choice-buttons button:enabled')`, "draw selects MCQ");
        await checkSheetDisabled();
        assert.equal(await answer(unit), null);
      }
      await poll("document.querySelector('.pdf-handwriting-ink path')", "MCQ drawing");
      assert.equal(await evaluate("!!document.querySelector('.handwriting-actions')"),false);
      assert.equal(await answer(shared),null);
      await navKey("s"); await optionsVisible(other);
      await navKey("w"); await optionsVisible(shared);
      const setZoom = value => evaluate(`(() => {
        const zoom = document.querySelector(".question-pane .pdf-toolbar select");
        zoom.value = "${value}";
        zoom.dispatchEvent(new Event("change",{bubbles:true}));
        return zoom.value;
      })()`);
      assert.equal(await setZoom("focus"), "focus");
      await navKey("s"); await optionsVisible(other);
      await navKey("w"); await optionsVisible(shared);
      await navKey("s"); await navKey("w"); await optionsVisible(shared);
      await setZoom("0.75");
      await poll("document.querySelector('.pdf-overlay-box[data-unit-id=\""+shared.unitId+"\"]')?.getAttribute('aria-pressed')==='true' || document.querySelector('.choice-row')?.innerText.includes('1M')","latest rapid navigation target");
      console.log("PASS desktop option-focused W/S including final-page and rapid navigation");
      assert.equal(await evaluate("document.querySelector('.question-pane .pdf-toolbar option[value=\"1\"]')?.textContent"),"Fill");
      for(const type of ["keyDown","keyUp"])await dispatchKey(type,"2","Digit2",50);
      await eventually(async()=> (await answer(shared))?.finalText==="B","keyboard B");
      await click("Draw mode");
      console.log("PASS visual-only MCQ drawing with keyboard letter selection");
      await click("Clear",".choice-row");
      await eventually(async()=> (await answer(shared))?.answered===false,"clear");
      const stale={...addr(shared),structureRevision:shared.structureRevision,submissionId:randomUUID(),choice:"C",expectedRevision:1};
      assert.equal(await evaluate("window.harness['answer:choice']("+JSON.stringify(stale)+").then(r=>r.ok)"),false);
      console.log("PASS Fill, desktop number key, durable clear and stale write rejection");
      // A second writer advances the answer without updating the open composer.
      await value("answer:choice",{...stale,submissionId:randomUUID(),expectedRevision:2});
      for(const type of ["keyDown","keyUp"])await dispatchKey(type,"1","Digit1",49);
      await poll("document.querySelector('.choice-composer [role=alert]')","choice conflict");
      assert.equal(await evaluate("document.querySelectorAll('.banner.error button').length"),0);
      await click("Discard selection and reload",".choice-composer");
      await poll("document.querySelector('.choice-buttons button:nth-child(3):enabled[aria-pressed=true]')","reload latest C");
      assert.equal((await answer(shared)).revision,3);
      for(const type of ["keyDown","keyUp"])await dispatchKey(type,"4","Digit4",52);
      await eventually(async()=> (await answer(shared))?.finalText==="D","save after conflict");
      for(const type of ["keyDown","keyUp"]) await dispatchKey(type,"5","Digit5",53);
      if (schemaId) await eventually(async()=> (await answer(shared))?.finalText==="E","desktop 5 saves E");
      else assert.equal((await answer(shared)).finalText,"D");
      await select(other);
      assert.deepEqual(await evaluate("[...document.querySelectorAll('.choice-buttons button')].map(b=>b.getAttribute('aria-keyshortcuts'))"),["1","2","3"]);
      for(const type of ["keyDown","keyUp"])await dispatchKey(type,"4","Digit4",52);
      for(const type of ["keyDown","keyUp"]) await dispatchKey(type,"5","Digit5",53);
      const absent={...addr(other),structureRevision:other.structureRevision,submissionId:randomUUID(),choice:"D",expectedRevision:0};
      assert.equal(await evaluate("window.harness['answer:choice']("+JSON.stringify(absent)+").then(r=>r.ok)"),false);
      assert.ok(!(await answer(other))?.answered);
      await click("Question 2 actions");
      await click("View / fix answer scheme");
      await click("Set answer key");
      await poll("document.querySelectorAll('.scheme-key-options button').length===3","restricted manual keys");
      await click("A",".scheme-key-options");
      await click("Use for 2");
      await poll("document.querySelector('.scheme-repair')?.innerText.includes('Restore automatic match')","saved direct key");
      const staleKey = { ...addr(other), entry:"choice", structureRevision:other.structureRevision, content:{schemeText:"B",schemeMaxMarks:null} };
      assert.equal(await evaluate("window.harness['schemeRepair:apply']("+JSON.stringify(staleKey)+").then(r=>r.ok)"),false);
      await click("Restore automatic match");
      await poll("!document.querySelector('.scheme-repair')?.innerText.includes('Restore automatic match')","restored key");
      await click("Cancel",".scheme-repair");
      await poll("!document.querySelector('.scheme-repair')","scheme closed");
      console.log("PASS desktop hides D, ignores 4 and rejects an unavailable choice at save");
      console.log("PASS conflicting choice reload preserves the newer revision and accepts another selection");
      const toggle = async enabled => {
        await poll("document.querySelector('.instant-mcq input:enabled')","instant switch available");
        await evaluate("document.querySelector('.instant-mcq input').click()");
        await poll("document.querySelector('.instant-mcq input').checked===" + enabled,"instant switch changed");
      };
      await evaluate("document.querySelector('#session-tab-grading').click()");
      await poll("!document.querySelector('.analysis-page-map')","no page map under Grading");
      assert.equal(await evaluate("document.querySelector('.instant-mcq input').checked"),false);
      await toggle(true);
      assert.equal((await value("grading:state",run)).rows[0].grade,null);
      await select(shared);
      const key=async n=>{for(const type of ["keyDown","keyUp"])await dispatchKey(type,String(n),"Digit"+n,48+n);};
      await key(1);
      await poll("document.querySelector('.choice-composer[data-result=incorrect] .choice-feedback')?.textContent.includes('0/1')","instant incorrect");
      await poll(`(() => {
        const boxes = [...document.querySelectorAll('.pdf-overlay-box[aria-pressed=true]')];
        const button = document.querySelector('.pdf-choice-verdict:not([hidden])');
        return boxes.filter(b => b.dataset.mark).length === 1 && button?.textContent === 'Incorrect' &&
          boxes.every(b => !b.querySelector('.pdf-overlay-mark')?.getClientRects().length) &&
          Math.abs(button.getBoundingClientRect().bottom - button.previousElementSibling.getBoundingClientRect().bottom) < 4 &&
          document.querySelector('.mcq-score')?.textContent.includes('0/2');
      })()`, "one bottom verdict and MCQ score");
      await evaluate("document.querySelector('.pdf-choice-verdict:not([hidden])').click()");
      await poll("document.querySelector('[data-testid=grade-review]')","bottom verdict opens feedback");
      await evaluate("document.querySelector('.pdf-choice-verdict[aria-expanded=true]').click()");
      assert.equal(await evaluate("getComputedStyle(document.querySelector('.choice-buttons [aria-pressed=true]')).backgroundColor"),"rgb(179, 50, 56)");
      await key(2);
      await poll("document.querySelector('.choice-composer[data-result=correct] .choice-feedback')?.textContent.includes('1/1')","instant correct");
      await poll("document.querySelector('.mcq-score')?.textContent.includes('1/2')","updated MCQ score");
      assert.equal(await evaluate("getComputedStyle(document.querySelector('.choice-buttons [aria-pressed=true]')).backgroundColor"),"rgb(22, 115, 68)");
      await click("Clear",".choice-row");
      await poll("!document.querySelector('.choice-feedback')","clear hides instant feedback");
      await toggle(false);
      await key(4);
      await eventually(async()=> (await answer(shared))?.finalText==="D","manual mode D");
      assert.equal((await value("grading:state",run)).rows[0].grade,null);
      assert.equal(calls.length,4);
      console.log("PASS instant grading opt-in, red and green, clear, disable and no Grader configured");
      const css=(await Promise.all(["mobile.css","mobile-pdf-controls.css","mobile-session-panels.css"].map(n=>readFile("src/app/renderer/ui/"+n,"utf8")))).join("\n");
      await send("Emulation.setDeviceMetricsOverride",{width:360,height:800,deviceScaleFactor:1,mobile:true});
      await send("Emulation.setTouchEmulationEnabled",{enabled:true});
      await send("Page.enable");
      const mobileScript=await send("Page.addScriptToEvaluateOnNewDocument",{source:`
        document.addEventListener("readystatechange",()=>{
          if(document.readyState!=="interactive")return;
          document.documentElement.dataset.mobile="true";
          const style=document.createElement("style"); style.textContent=${JSON.stringify(css)};document.head.append(style);
        });`});
      await send("Page.reload");
      await openPaper(name);
      await toggle(true);
      await evaluate("document.querySelector('.paper-panel-close')?.click()");
      await evaluate("(()=>{const z=document.querySelector('.question-pane .pdf-toolbar select'); z.value='1'; z.dispatchEvent(new Event('change',{bubbles:true}));})()");
      await select(shared);
      const letters=()=>evaluate("[...document.querySelectorAll('.choice-buttons button:enabled')].filter(b=>b.getClientRects().length).map(b=>b.dataset.choice).join('')");
      const swipe=async(dy,cancel=false)=>{
        await send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:135,y:310}]});
        await send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:135,y:310+dy}]});
        await send("Input.dispatchTouchEvent",{type:cancel?"touchCancel":"touchEnd",touchPoints:[]});
      };
      const tapLetter=async letter=>{
        const point=await evaluate(`(()=>{const r=document.querySelector('.choice-buttons button[data-choice=${letter}]').getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
        await send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[point]});
        await send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
      };
      assert.equal(await letters(),firstOptions());
      assert.equal(await evaluate("!!document.querySelector('.floating-audio-orb,.pdf-draw-toggle')"),false);
      if (schemaId) {
        await tapLetter("E");
        await poll("document.querySelector('.choice-composer[data-result=incorrect] button[data-choice=E][aria-pressed=true]')","graded E");
        assert.equal((await answer(shared)).finalText,"E");
      }
      await tapLetter("C");
      await eventually(async()=> (await answer(shared))?.finalText==="C","mobile C");
      await tapLetter("C");
      await eventually(async()=> !(await answer(shared))?.finalText,"tap again clears");
      await tapLetter("B");
      const option = await evaluate(`(() => {
        const box = document.querySelectorAll('.pdf-overlay-box[aria-pressed=true]')[1];
        box.scrollIntoView({block:"center",behavior:"instant"});
        const r = box.getBoundingClientRect();
        const x = r.left+r.width*.35, y = r.top+r.height*.3;
        document.addEventListener("touchstart", e => {
          window.optionTarget = e.target;
          window.startedOnOptionWhileSaving = e.target.closest(".pdf-overlay-box") ===
            document.querySelectorAll('.pdf-overlay-box[aria-pressed=true]')[1] &&
            document.querySelector('.choice-row [role=status]').innerText.includes('Saving');
        }, {once:true,capture:true});
        return {x,y};
      })()`);
      await send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[option]});
      assert.ok(await evaluate("window.startedOnOptionWhileSaving"));
      await send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{...option,y:option.y-30}]});
      await poll("!window.optionTarget.isConnected && document.querySelector('.choice-composer[data-result=correct]')","grade replaces touched option");
      await send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{...option,y:option.y-85}]});
      await send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
      await eventually(async()=>await letters()==="ABC","swipe survives delayed grade");
      await swipe(80);
      await poll("document.querySelector('.choice-composer[data-result=correct] button[data-choice=B][aria-pressed=true]')","correct B");
      const checkLayout = async (width,height,feedback) => {
        await send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:true});
        await poll(`(() => {
          const panel=document.querySelector('.choice-details'), status=panel?.querySelector('[role=status]');
          const note=panel?.querySelector("${feedback}");
          if(!status?.innerText.includes("Saved") && !status?.innerText.includes("Unanswered")) return false;
          if(!note?.innerText || !note.getClientRects().length || panel.scrollHeight>panel.clientHeight+1) return false;
          return [...document.querySelectorAll('.choice-buttons button')].every(b=>{
            const r=b.getBoundingClientRect();
            return r.bottom<=panel.getBoundingClientRect().top && document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===b;
          });
        })()`,"visible feedback and hittable choices at "+width+"x"+height);
      };
      await checkLayout(320,568,".choice-feedback");
      await checkLayout(320,420,".choice-feedback");
      await checkLayout(360,800,".choice-feedback");
      console.log("PASS delayed option swipe, save status and unobstructed grade feedback");
      if(process.env.YAPEXAM_MCQ_PREVIEW){
        await poll("document.querySelector('.choice-buttons button[data-choice=B][aria-pressed=true]')","selected B");
        await new Promise(resolve=>setTimeout(resolve,350));
        const screenshot=await send("Page.captureScreenshot",{format:"png"});
        await writeFile(process.env.YAPEXAM_MCQ_PREVIEW,Buffer.from(screenshot.data,"base64"));
      }
      const layoutSettings=async()=>{
        await evaluate("document.querySelector('button[title=Settings]').click()");
        await poll("document.querySelector('.choice-layout-settings')","MCQ layout settings");
      };
      const closeSettings=async()=>{
        await evaluate("document.querySelector('.settings-close-button').click()");
        await poll("!document.querySelector('.settings-window')","return to paper");
      };
      const positions=()=>evaluate("[...document.querySelectorAll('.question-pane .choice-buttons button')].map(b=>{const r=b.getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+r.height/2)]})");
      const initial=await positions();
      await layoutSettings();
      await evaluate(`(()=>{
        document.querySelector('.choice-layout-inputs input[type=checkbox]').click();
        for(const [key,value] of Object.entries({x:35,y:35,curve:40})){
          const slider=document.querySelector('[data-layout='+key+']');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(slider,value);
          slider.dispatchEvent(new Event('input',{bubbles:true}));
        }
      })()`);
      await poll("document.querySelector('.choice-layout-preview [data-arc-left]')","left preview");
      if(process.env.YAPEXAM_LAYOUT_PREVIEW){
        await new Promise(resolve=>setTimeout(resolve,350));
        await writeFile(process.env.YAPEXAM_LAYOUT_PREVIEW,Buffer.from((await send("Page.captureScreenshot",{format:"png"})).data,"base64"));
      }
      await closeSettings();
      const shifted=await positions();
      assert.ok(shifted[0][0]<80 && shifted[1][0]>shifted[0][0]+25 && shifted[0][1]<initial[0][1]-40);
      assert.ok(await evaluate("document.querySelector('.pdf-swipe-toggle').getBoundingClientRect().x<50"));
      await layoutSettings();
      await evaluate("document.querySelector('#mcq-invert-swipe').click()");
      await closeSettings();
      await swipe(80);
      await eventually(async()=>await letters()==="ABC","inverted swipe down for second question");
      await swipe(-80);
      await eventually(async()=>await letters()===firstOptions(),"inverted swipe up for first question");
      await layoutSettings();
      await evaluate("document.querySelector('.choice-layout-settings button').click()");
      await closeSettings();
      assert.deepEqual(await positions(),initial);
      console.log("PASS X, Y, curve, left-handed controls, inverted swipes and reset");
      await swipe(-80,true);
      assert.equal(await letters(),firstOptions());
      await swipe(-80);
      await eventually(async()=>await letters()==="ABC","swipe up for second question");
      await optionsVisible(other,true);
      await tapLetter("B");
      await eventually(async()=> (await answer(other))?.finalText==="B","second answer");
      await swipe(80);
      await eventually(async()=>await letters()===firstOptions(),"swipe down for first question");
      await poll("document.querySelector('.choice-buttons button[data-choice=B][aria-pressed=true]')","restored B");
      await evaluate("document.querySelector('.pdf-swipe-toggle').click()");
      await eventually(async()=>await letters()==="","hide letters until selection");
      await swipe(-90);
      await poll("document.querySelector('.question-pane .pdf-scroll').scrollTop>0","free scroll");
      await select(shared);
      await eventually(async()=>await letters()===firstOptions(),"manual selection");
      await evaluate("document.querySelector('.pdf-swipe-toggle').click()");
      await send("Emulation.setDeviceMetricsOverride",{width:360,height:450,deviceScaleFactor:1,mobile:true});
      await poll("getComputedStyle(document.querySelector('.choice-buttons')).flexDirection==='row'","short viewport");
      await send("Emulation.setDeviceMetricsOverride",{width:360,height:800,deviceScaleFactor:1,mobile:true});
      console.log("PASS thumb arc, clear, PDF swipes, cancellation and free scroll");
      assert.deepEqual((await value("grading:state",run)).rows.map(r=>r.grade?.finalMarks),[1,0]);
      await value("grading:start",run);
      const rows=await eventually(async()=>{
        const state=await value("grading:state",run);
        return state.rows.filter(r=>r.state==="committed").length===2 ? state.rows:null;
      },"local comparison",8000).catch(async e=>{console.error(await value("grading:state",run));throw e;});
      assert.deepEqual(rows.map(r=>r.grade.finalMarks),[1,0]);
      assert.deepEqual(rows[1].grade.choiceResult,{selected:"B",correct:"C"});
      assert.deepEqual(calls.sort(),["question:1","question:2","scheme:1","structure"]);
      assert.deepEqual(errors,[]);
      console.log("PASS compact shared key, correct and incorrect local scoring with no grader request");
      const grade=rows[0].grade;
      await value("grading:clear",{...addr(shared),expectedAnswerRevision:rows[0].revision,
        expectedGradingInputDigest:grade.gradingInputDigest,expectedCommittedAt:grade.committedAt});
      assert.equal((await answer(shared)).finalText,"B");
      assert.equal((await value("grading:state",run)).rows[0].grade,null);
      await value("grading:start",run);
      await eventually(async()=> (await value("grading:state",run)).rows[0].grade?.committedAt>grade.committedAt,"regrade");
      await send("Page.reload");
      await openPaper(name);
      assert.deepEqual((await value("grading:state",run)).rows.map(r=>r.grade.finalMarks),[1,0]);
      assert.equal(calls.length,4);
      console.log("PASS clear grade preserves answer, regrade and reopen without extra model calls");
      for (paperType of ["subjective","objective","auto"]) {
        mixed=paperType==="auto";
        const fresh=await value("analysis:start",{...address,questionPageRange:"1-2",schemePageRange:"1",
          questionPageCount:2,schemePageCount:1,fresh:true,paperType});
        const state=await eventually(async()=>{
          const s=await value("analysis:state",address);
          return s.runId===fresh.runId && ["ready","review"].includes(s.structure?.state)?s:null;
        },"fresh "+paperType,30000);
        assert.equal(state.structure.paperType,paperType);
        assert.equal(state.promptChanged,false);
        const overrides=join(profile,"agents");
        await mkdir(overrides,{recursive:true});
        await writeFile(join(overrides,"vision-mcq.md"),mcq+"\nEdited instructions");
        const changed=await value("analysis:state",address);
        assert.equal(changed.promptChanged,paperType==="objective");
        assert.equal(changed.stale,false);
        await writeFile(join(overrides,"vision-mcq.md"),mcq);
        assert.equal((await value("analysis:state",address)).promptChanged,false);
        const current=await value("analysis:units",address);
        assert.equal(current.length,2);
        if (mixed || paperType === "objective") {
          await send("Page.reload");
          await openPaper(name);
          await evaluate("document.querySelector('.paper-panel-close')?.click()");
          await select(current[0]);
          assert.equal(await letters(),firstOptions());
          if (mixed) await swipe(-80);
        }
        if (mixed) {
          assert.deepEqual(current.map(u=>!!u.choice),[true,false]);
          await poll("document.querySelector('.answer-editor textarea') && document.querySelector('.pdf-draw-toggle')","mixed boundary");
          assert.equal(await evaluate("document.querySelector('.question-pane').hasAttribute('data-choice-mode')"),false);
          assert.equal(await evaluate("document.querySelectorAll('.audio-orb-button').length"),0);
          await evaluate("document.querySelector('.pdf-draw-toggle').click()");
          await poll("document.querySelector('.mobile-writing-toolbar')","mixed drawing enabled");
          const selector=JSON.stringify('.pdf-overlay-box[data-unit-id="'+current[0].unitId+'"]');
          const origin=await evaluate(`(() => {
            const box=document.querySelectorAll(${selector})[1];
            box.scrollIntoView({block:"center",behavior:"instant"});
            const r=box.getBoundingClientRect(), page=box.closest(".pdf-page").getBoundingClientRect();
            return {x:r.left+r.width*.3,y:r.top+r.height*.4,width:page.width,height:page.height};
          })()`);
          const ink=async()=>JSON.parse(await readFile(join(profile,"subjects",address.subjectId,"sessions",address.sessionId,"cover-ink.json"),"utf8")).strokes;
          const before=(await ink()).length;
          const pen=(type,dx,dy)=>send("Input.dispatchMouseEvent",{type,pointerType:"pen",button:"left",
            buttons:type==="mouseReleased"?0:1,clickCount:1,x:origin.x+dx,y:origin.y+dy});
          await pen("mousePressed",0,0);
          await poll(`document.querySelector(${selector}).getAttribute("aria-pressed")==="true" && document.querySelector('.pdf-draw-toggle[aria-pressed=true]')`,"pen selects MCQ without exiting Draw Mode");
          await pen("mouseMoved",24,35);
          await pen("mouseMoved",50,15);
          await pen("mouseReleased",72,5);
          const stroke=await eventually(async()=>{const strokes=await ink();return strokes.length===before+1 && strokes.at(-1);},"saved mixed paper stroke");
          const points=stroke.points;
          assert.ok(points.some(p=>(p.y-points[0].y)*origin.height>32) && Math.abs((points.at(-1).x-points[0].x)*origin.width-72)<2,JSON.stringify(points));
          assert.equal((await value("answer:get",{...address,runId:state.runId,unitId:current[0].unitId})).answer,null);
          await evaluate("document.querySelector('.pdf-draw-toggle').click()");
          await eventually(async()=>await letters()==="AB","arc returns after drawing");
          console.log("PASS mixed pen selection saves full movement without answering");
          if (schemaId) {
            const mixedRun={...address,runId:state.runId};
            const [choice, written]=current;
            const writtenAddress={...mixedRun,unitId:written.unitId};
            const choiceAddress={...mixedRun,unitId:choice.unitId};
            const review=await value("answer:review",{...writtenAddress,draftId:null,text:"South."});
            await value("answer:send",{...writtenAddress,draftId:review.draftId,reviewId:review.reviewId,
              submissionId:randomUUID(),expectedRevision:0,finalText:"South.",formatId:null,proceedWrong:false});
            await send("Page.reload");
            await openPaper(name);
            await evaluate("document.querySelector('#session-tab-grading').click()");
            await toggle(true);
            holdWrittenGrade = true;
            await click("Grade saved answers",".grading-controls");
            await eventually(()=>heldWrittenGrade!==undefined,"held written grader",12000);
            await poll("document.querySelector('.instant-mcq input:disabled')","instant toggle locked during grading");
            await evaluate("document.querySelector('.paper-panel-close')?.click()");
            await select(choice);
            const chooseLetter = tapLetter;
            await chooseLetter("A");
            await eventually(async()=> (await value("answer:get",choiceAddress)).answer?.finalText==="A","MCQ saved while written grade is held");
            const during=await value("grading:state",mixedRun);
            assert.equal(during.running,true);
            assert.equal(during.rows.find(row=>row.unitId===choice.unitId).grade,null);
            assert.equal(calls.filter(c=>c==="mixed-grade").length,1);
            holdWrittenGrade=false; heldWrittenGrade(); heldWrittenGrade=undefined;
            const settled=await eventually(async()=>{const s=await value("grading:state",mixedRun);return s.running?null:s;},"written batch settled");
            assert.equal(settled.rows.find(row=>row.unitId===written.unitId).grade?.finalMarks,2);
            assert.equal(settled.rows.find(row=>row.unitId===choice.unitId).grade,null);
            await poll("document.querySelector('.instant-mcq input:enabled') || !document.querySelector('.grading-controls')", "instant grading is no longer blocked");
            await chooseLetter("B");
            const scored=await eventually(async()=> (await value("grading:state",mixedRun)).rows
              .find(row=>row.unitId===choice.unitId)?.grade,"instant comparison resumes");
            assert.equal(scored.choiceResult.selected,"B");
            assert.equal(calls.filter(c=>c==="mixed-grade").length,1);
            console.log("PASS mobile choice saves locally during written grading and instant comparison resumes after the batch");
          }
        } else assert.ok(current.every(u=>!!u.choice===(paperType==="objective")));
        if(paperType==="objective"){
          assert.equal(current[0].choice.key.id,"A");
          const target={...address,runId:state.runId,unitId:current[1].unitId};
          assert.deepEqual(current[1].choice,{options:[]});
          await select(current[1]);
          await checkLayout(320,420,".choice-review");
          await checkLayout(360,800,".choice-review");
          await select(current[0]);
          const save={...target,structureRevision:current[1].structureRevision,submissionId:randomUUID(),choice:"C",expectedRevision:0};
          await value("answer:choice",save);
          assert.equal((await value("answer:choice",save)).revision,1);
          const row=(await value("grading:state",target)).rows[0];
          assert.equal(row.grade,null);
          assert.match(row.reviewReason,/verified answer key/);
          const first=current[0], objectiveRun={...address,runId:state.runId};
          assert.equal(first.marks.source,schemaId ? "schema" : "unknown");
          assert.equal(first.marks.schemeMaximum,null);
          if(schemaId) await poll("document.querySelector('.choice-composer')?.textContent.includes('Schema default')","allocation label");
          else await poll("Boolean(document.querySelector('.choice-composer')) && !document.querySelector('.choice-composer').textContent.includes('Correctness only')","no correctness-only label");
          await value("answer:choice",{...objectiveRun,unitId:first.unitId,structureRevision:first.structureRevision,
            submissionId:randomUUID(),choice:"A",expectedRevision:0});
          await value("grading:start",objectiveRun);
          const score=await eventually(async()=>{
            const grading=await value("grading:state",objectiveRun);
            return !grading.running && grading.rows.find(r=>r.unitId===first.unitId)?.grade;
          },"local comparison");
          assert.equal(score.maximumSource,first.marks.source);
          assert.equal(score.schemeMaxMarks,null);
          assert.equal(score.finalMarks,schemaId ? 1 : null);
          assert.equal(score.effectiveMaximum,schemaId ? 1 : null);
          assert.deepEqual(score.choiceResult,{selected:"A",correct:"A"});
          console.log("PASS Objective local correctness with a missing allocation and an independent unresolved key");
        }
      }
      assert.equal(calls.length,schemaId ? 17 : 16); assert.deepEqual(errors,[]);
      console.log("PASS one and two choices in the arc, forced paper types, duplicate save, review for ungrounded key and MCQ to written transition on release");

      await send("Page.removeScriptToEvaluateOnNewDocument",{identifier:mobileScript.identifier});
      await send("Emulation.setTouchEmulationEnabled",{enabled:false});
      await send("Emulation.clearDeviceMetricsOverride");
      await value("settings:updateAnalysisPreferences",{visionPagesPerCall:2});
      await send("Page.reload");
      await openPaper(diagramName);
      const beforeDiagram=calls.length;
      for(schemePage of [1,2]){
        const scheme=String(schemePage);
        if(schemePage===2) await value("session:setPageRanges",{...diagramAddress,question:"1-2",scheme});
        const fresh=await value("analysis:start",{...diagramAddress,questionPageRange:"1-2",schemePageRange:scheme,
          questionPageCount:2,schemePageCount:2,fresh:true,paperType:"objective"});
        const state=await eventually(async()=>{
          const s=await value("analysis:state",diagramAddress);
          return s.runId===fresh.runId && ["ready","review"].includes(s.structure?.state) && s.status==="complete" ? s:null;
        },"Objective scheme page "+scheme,30000);
        assert.deepEqual(state.structure.reviewRegions,[]);
        assert.equal(state.structure.unitCount,2);
        assert.equal(state.structure.state,schemePage===1?"review":"ready");
        const summary=await eventually(async()=>{
          const paper=(await value("session:list",{subjectId:address.subjectId})).find(s=>s.id===diagramAddress.sessionId);
          return paper?.pairing===(schemePage===1?"suspicious":"paired") ? paper:null;
        },"persisted pairing");
        assert.equal(summary.pairingNote,schemePage===1?"question_only":null);
        await send("Page.reload");
        await openPaper(diagramName);
        if(await evaluate("document.querySelector('.paper-controls-toggle')?.getAttribute('aria-expanded')==='false'")) await click("Show paper controls");
        await evaluate("document.querySelector('#session-tab-analysis').click()");
        const current=await value("analysis:units",diagramAddress);
        if(schemePage===1){
          assert.deepEqual(current.map(u=>u.schemeRegions),[[],[]]);
          await poll("document.querySelector('.analysis-panel')?.innerText.includes('Check the marking-scheme page range')","cover guidance");
          const panel=await evaluate("document.querySelector('.analysis-panel').innerText");
          assert.match(panel,/No marking-scheme entries matched/);
          assert.doesNotMatch(panel,/Review the marked source regions|group_unresolved/);
          console.log("PASS Objective cover-only scheme points to the page range");
          continue;
        }
        await poll("document.querySelector('.analysis-status-head strong')?.textContent==='Ready'","Objective Ready");
        assert.deepEqual(current.map(u=>u.choice?.key?.id),["B","C"]);
        const diagram=current[1];
        assert.deepEqual(diagram.choice.options.map(o=>o.sources),Array(4).fill([diagram.fragments[1].fragmentId]));
        await evaluate("document.querySelector('#session-tab-grading').click()");
        await poll("document.querySelector('.instant-mcq input:enabled')","instant switch");
        if(!await evaluate("document.querySelector('.instant-mcq input').checked")) await toggle(true);
        await poll(`(()=>{
          const sc=document.querySelector('.question-pane .pdf-scroll');
          const st=document.querySelector('.question-pane .pdf-page-stack');
          const zoom=Number(document.querySelector('.question-pane .pdf-toolbar select')?.value);
          const pages=document.querySelectorAll('.question-pane .pdf-page');
          if(!sc || !st || !zoom || pages.length!==2 || document.querySelector('.app-shell')?.getAnimations().length) return false;
          const cs=getComputedStyle(st);
          const expected=(sc.clientWidth-parseFloat(cs.paddingLeft)-parseFloat(cs.paddingRight))*zoom;
          return expected>0 && Math.abs(pages[0].getBoundingClientRect().width-expected)<=2;
        })()`,"post-controls PDF layout settled");
        await select(current[0]);
        await navKey("s");
        await optionsVisible(diagram);
        const target={...diagramAddress,runId:state.runId};
        for(const [letter,verdict] of [["A","incorrect"],["C","correct"]]){
          const index="ABCD".indexOf(letter)+1;
          await poll("document.querySelectorAll('.choice-buttons button:enabled').length===4","clickable diagram options");
          await evaluate("document.querySelector('.choice-buttons button:nth-child("+index+")').click()");
          await poll("document.querySelector('.choice-composer[data-result="+verdict+"] .choice-feedback')","diagram "+verdict);
          const row=(await value("grading:state",target)).rows.find(r=>r.unitId===diagram.unitId);
          assert.deepEqual(row.grade.choiceResult,{selected:letter,correct:"C"});
          assert.equal(row.grade.route.providerId,null);
          assert.equal(row.grade.finalMarks,letter==="C"?1:0);
          const expectedMark = letter === "C" ? "full" : "zero";
          await poll(`document.querySelectorAll('.pdf-overlay-box[data-unit-id="${diagram.unitId}"][aria-pressed=true]')[1]?.dataset.mark === '${expectedMark}'`,
            "highlighted diagram verdict " + expectedMark);
        }
        console.log("PASS paired Objective batch, clickable diagram grid and instant local verdicts");
      }
      assert.deepEqual(calls.slice(beforeDiagram).sort(),["pair","pair","scheme:1","scheme:2","structure","structure"]);
      assert.deepEqual(errors,[]);
    }catch(e){console.error({errors,calls,ui:await pageHelpers(page).evaluate("document.body.innerText.slice(-700)")});throw e;}
    finally{page.close();}
  });
}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
