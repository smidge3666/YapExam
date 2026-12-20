// End-to-end detached answer-space acceptance against a synthetic loopback provider.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { withTestElectron, freePort, connectTestPage, eventually } from "./test-electron.mjs";
import { loopbackMainEntry, pageHelpers } from "./smoke/harness.mjs";

const address = {subjectId:"a".repeat(32),sessionId:"b".repeat(32)};
const name = "Detached answer space fixture";
const calls = [], errors = [];
const answerBox = [.1,.1,.8,.6];
const obs = (printedLabel,markdown,box,marks,kind="text") => ({printedLabel,markdown,box,kind,marks:marks===null?null:{text:`[${marks}]`,amounts:[marks]},requiresVisualGrading:false,figureRefs:[]});
const pages = {
  "question:1":[obs("1(a)","1(a) Find x.",[.1,.1,.8,.1],2),obs("1(b)","1(b) Find y.",[.1,.25,.8,.1],3)],
  "question:2":[obs(null,"Answer:",answerBox,null,"answer_space"),obs("2","2 Find z.",[.1,.75,.8,.1],1)],
  "scheme:1":[obs("1(a)","x = 2 [2]",[.1,.1,.8,.1],2),obs("1(b)","y = 3 [3]",[.1,.25,.8,.1],3),obs("2","z = 4 [1]",[.1,.4,.8,.1],1)]
};
// Match the physical page inventory to the selected scope so pairing can be ready.
function fixturePdf(count){
  const content="0 0 0 rg 80 650 100 8 re f 80 550 100 8 re f";
  const stream=4+count;
  const objects=["<< /Type /Catalog /Pages 2 0 R >>",`<< /Type /Pages /Count ${count} /Kids [${Array.from({length:count},(_,i)=>`${3+i} 0 R`).join(" ")}] >>`,...Array.from({length:count},()=>`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << >> /Contents ${stream-1} 0 R >>`),`<< /Length ${content.length} >>\nstream\n${content}\nendstream`];
  let pdf="%PDF-1.4\n";
  const offsets=objects.map((object,i)=>{const offset=pdf.length;pdf+=`${i+1} 0 obj\n${object}\nendobj\n`;return offset;});
  const xref=pdf.length;pdf+=`xref\n0 ${offsets.length+1}\n0000000000 65535 f \n`;
  for(const offset of offsets)pdf+=String(offset).padStart(10,"0")+" 00000 n \n";
  return Buffer.from(pdf+`trailer\n<< /Size ${offsets.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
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
    if(meta.input){
      calls.push("structure"); assert.equal(images.length,0); assert.equal(meta.repair,null);
      result={version:5,inputDigest:meta.input.inputDigest,units:[
        {label:"1",question:["Q1.1","Q1.2"],answerSpace:["Q2.1"],scheme:["S1.1","S1.2"],marks:5},
        {label:"2",question:["Q2.2"],scheme:["S1.3"],marks:1}
      ]};
    }else if(meta.version===4 && meta.slot){
      const page=meta.slot+":"+meta.pageNumber; calls.push(page); assert.equal(images.length,1);
      assert.ok(pages[page],page); result={version:4,fragments:pages[page],figures:[]};
    }else{
      const practice=meta.answerKind==="text";
      calls.push(practice?"practice-grade":"grade"); assert.equal(meta.answerKind,practice?"text":"image"); assert.equal(meta.effectiveMaxMarks,5);
      assert.match(meta.questionText,/Find x\./); assert.match(meta.questionText,/Find y\./); assert.doesNotMatch(meta.questionText,/Answer:/);
      assert.equal(meta.printedUnitId,"1");
      if(practice) {
        assert.equal(Object.hasOwn(meta,"paperSchemeContext"),false);
        assert.equal(meta.studentAnswer,"x = 2; y = 3");
      } else assert.match(meta.paperSchemeContext,/z = 4/);
      assert.equal(images.length,practice?2:3,"matched question and scheme pages, plus handwritten answer for exam grade");
      for(const image of images.slice(practice?0:1)) {
        const png=Buffer.from(image.image_url.url.split(",")[1],"base64");
        assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[1200,1600],"clean reference retains full page dimensions");
      }
      assert.ok(!content.includes('"pageKey":"q:02"'),"blank answer region is not a clean attachment");
      result={status:"graded",items:[{id:"a",scope:null,availableMarks:2,awardedMarks:2,reason:"Synthetic a"},{id:"b",scope:null,availableMarks:3,awardedMarks:3,reason:"Synthetic b"}],totalAward:5,confidence:.9};
    }
    const base={id:"fixture",object:"chat.completion.chunk",created:1,model:"fixture"};
    res.writeHead(200,{"content-type":"text/event-stream"});
    res.write("data: "+JSON.stringify({...base,choices:[{index:0,delta:{role:"assistant",content:JSON.stringify(result)},finish_reason:null}]})+"\n\n");
    res.write("data: "+JSON.stringify({...base,choices:[{index:0,delta:{},finish_reason:"stop"}],usage:{prompt_tokens:20,completion_tokens:20}})+"\n\n");
    res.end("data: [DONE]\n\n");
  }catch(e){errors.push(String(e));if(!res.headersSent)res.writeHead(500);res.end();}
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
try {
  await withTestElectron("yapexam-maths-answer-spaces-",async(profile,launch)=>{
    const dir=join(profile,"subjects",address.subjectId,"sessions",address.sessionId);
    await mkdir(dir,{recursive:true});
    const question=fixturePdf(2),scheme=fixturePdf(1);
    const fingerprint=pdf=>({sha256:createHash("sha256").update(pdf).digest("hex"),bytes:pdf.length});
    await writeFile(join(dir,"question.pdf"),question);await writeFile(join(dir,"scheme.pdf"),scheme);
    await writeFile(join(dir,"session.json"),JSON.stringify({version:1,id:address.sessionId,subjectId:address.subjectId,name,createdAt:new Date().toISOString(),questionPdf:{fileName:"question.pdf",...fingerprint(question)},schemePdf:{fileName:"scheme.pdf",...fingerprint(scheme)},pairing:"unknown",pairingNote:null,pageRanges:{question:"1-2",scheme:"1"}}));
    await mkdir(join(profile,"schemas"),{recursive:true});
    await writeFile(join(profile,"schemas","maths-vision.md"),"---\nlanguage: en\nvisionGrading: true\n---\n\n# Maths fixture\n");
    await writeFile(join(profile,"subjects",address.subjectId,"subject.json"),JSON.stringify({version:1,id:address.subjectId,name:"Maths fixture",createdAt:new Date().toISOString(),sessionCount:1,settings:{schemaId:"maths-vision",roleOverrides:{},customModels:[]}}));
    const port=await freePort(), entry=await loopbackMainEntry(profile);
    const page=await connectTestPage(port,launch(port,"ignore",entry,["--password-store=basic"]));
    try {
      const {evaluate,send,openPaper}=pageHelpers(page);
      const value=async(channel,input)=>{const result=await evaluate(`window.harness[${JSON.stringify(channel)}](${JSON.stringify(input)??"undefined"})`);assert.ok(result?.ok,channel+": "+JSON.stringify(result?.error));return result.value;};
      const poll=(expr,label)=>eventually(()=>evaluate(`Boolean(${expr})`),label,15000);
      const click=(label,root="body")=>eventually(()=>evaluate(`(()=>{const b=[...document.querySelectorAll(${JSON.stringify(root+" button")})].find(b=>!b.disabled&&(b.textContent.trim()===${JSON.stringify(label)}||b.getAttribute('aria-label')===${JSON.stringify(label)}));if(!b)return false;b.click();return true})()`),label,15000);
      await poll("window.harness && document.querySelector('.sidebar-footer')","shell ready");
      const provider=await value("provider:save",{id:null,label:"Maths fixture",baseUrl:`http://127.0.0.1:${server.address().port}/v1`,apiKey:"sk-offline-maths",thinkingLevelMap:{off:"off"}});
      const route={model:{providerId:provider.id,modelId:"fixture"},thinking:{kind:"preset",level:"off"},temperature:null,maxOutputTokens:8192};
      await value("settings:updateRoleRouting",{routing:{vision:route,formatter:route,grader:route}});
      await page.send("Page.reload");
      await openPaper(name);
      if(await evaluate("document.querySelector('.paper-controls-toggle')?.getAttribute('aria-expanded')==='false'")) await click("Show paper controls");
      await click("Start analysis",".analysis-actions").catch(async e=>{console.error(await evaluate("document.querySelector('#paper-controls')?.innerText"));throw e;});
      await click("Start analysis",".modal[role=dialog]");
      const settled=await eventually(async()=>{const state=await value("analysis:state",address);return state.structure?.state==="ready"?state:null;},"selected paper structured",30000).catch(async e=>{console.error({state:await value("analysis:state",address),calls,errors});throw e;});
      assert.deepEqual(settled.structure.reviewRegions,[]);
      const units=await value("analysis:units",address);
      assert.equal(units.length,2); const shared=units.find(u=>u.printedUnitId==="1"),other=units.find(u=>u.printedUnitId==="2");
      assert.equal(shared.marks.maximum,5); assert.equal(shared.fragments.length,2); assert.equal(shared.answerSpaces.length,1);
      assert.deepEqual(shared.answerSpaces[0].box,answerBox); assert.equal(shared.answerSpaces[0].pageKey,"q:02"); assert.ok(!shared.questionText.includes("Answer:"));
      assert.deepEqual(calls.slice().sort(),["question:1","question:2","scheme:1","structure"]);
      console.log("PASS three page observations, one whole-paper structure call, grouped 5-mark unit with detached region");
      const addr={...address,runId:settled.runId,unitId:shared.unitId};
      const selector=`.pdf-overlay-box[data-unit-id="${shared.unitId}"]`;
      const detached=`${selector}[data-answer-space="true"]`;
      await poll(`document.querySelector(${JSON.stringify(selector)})`,"prompt region");
      await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
      await click("Answer space · 2");
      await poll(`document.querySelector(${JSON.stringify(detached)})`,"detached region");
      await evaluate(`document.querySelector(${JSON.stringify(detached)}).click()`);
      await poll(`document.querySelector(${JSON.stringify(detached)})?.getAttribute('aria-pressed')==='true'`,"detached region selects same unit");
      await click("Draw mode");
      const pt=await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(detached)});e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return{x:r.left+r.width*.35,y:r.top+Math.min(120,r.height*.3)}})()`);
      await send("Input.dispatchMouseEvent",{type:"mousePressed",button:"left",buttons:1,clickCount:1,...pt});
      await send("Input.dispatchMouseEvent",{type:"mouseMoved",button:"left",buttons:1,x:pt.x+50,y:pt.y+12});
      await send("Input.dispatchMouseEvent",{type:"mouseReleased",button:"left",buttons:0,clickCount:1,x:pt.x+50,y:pt.y+12});
      await eventually(async()=> (await value("session:getCoverPreview",{...address,sha256:fingerprint(question).sha256})).ink?.strokes[0]?.fragment.pageNumber===2,"detached paper ink autosaved");
      assert.deepEqual((await value("answer:draftGet",addr)).ink,[]);
      const otherSelector=`.pdf-overlay-box[data-unit-id="${other.unitId}"]`;
      await evaluate(`document.querySelector(${JSON.stringify(otherSelector)}).click()`);
      await poll(`document.querySelector(${JSON.stringify(otherSelector)})?.getAttribute('aria-pressed')==='true'`,"other question selected");
      assert.deepEqual((await value("answer:draftGet",{...addr,unitId:other.unitId})).ink,[]);
      await evaluate(`document.querySelector(${JSON.stringify(detached)}).click()`);
      await poll(`document.querySelector(${JSON.stringify(detached)})?.getAttribute('aria-pressed')==='true' && !!document.querySelector('.pdf-page[data-page="2"] .pdf-handwriting-ink path')`,"detached ink visible on revisit");
      assert.deepEqual((await value("answer:draftGet",addr)).ink,[]);
      await click("Grade",".handwriting-actions");
      await eventually(async()=> (await value("grading:state",addr)).rows.some(r=>r.unitId===addr.unitId&&r.state==="committed"&&r.grade?.finalMarks===5),"detached ink grade",12000).catch(async e=>{console.error({grade:await value("grading:state",addr),calls,errors,ui:await evaluate("document.body.innerText.slice(-4000)"),answer:!!(await value("answer:get",addr)).answer});throw e;});
      const saved=(await value("answer:get",addr)).answer;
      assert.ok(saved.handwritingImage?.pngBase64); assert.equal((await value("answer:get",{...addr,unitId:other.unitId})).answer,null);
      assert.equal(calls.filter(c=>c==="grade").length,1);
      console.log("PASS detached region is drawable and grades one grouped answer, with no blank clean attachment");
      const card=(await value("practice:save",addr)).card;
      assert.ok(card);assert.ok(card.assets.every(a=>a.pageKey!=="q:02"));
      assert.deepEqual(card.assets.filter(a=>a.evidenceKind).map(a=>[a.pageKey,a.box]),[["q:01",[0,0,1,1]],["s:01",[0,0,1,1]]]);
      assert.equal(Object.hasOwn(card,"paperSchemeContext"),false);
      const reviewed=await value("practice:grade",{id:card.id,revision:card.assessmentRevision,attemptId:randomUUID(),answer:"x = 2; y = 3"});
      assert.equal(reviewed.latest.grade.finalMarks,5);
      assert.equal(calls.filter(c=>c==="practice-grade").length,1);
      await page.send("Page.reload");await openPaper(name);
      assert.deepEqual(await value("analysis:units",address),units);
      assert.deepEqual((await value("answer:get",addr)).answer,saved);
      assert.equal(calls.length,6);assert.deepEqual(errors,[]);
      console.log("PASS Practice stores and grades matched full pages without paper context; reopen retains unit and saved ink with zero extra model calls");
    }finally{page.close();}
  });
}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
