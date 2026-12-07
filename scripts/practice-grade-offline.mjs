// Built-app grading smoke. Run in a loopback-only Linux network namespace on
// an isolated X display, after building the app. All data and keys are synthetic.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { networkInterfaces } from "node:os";
import { seedVoicePaper } from "./smoke.mjs";
import { connectTestPage, eventually, freePort, openSessionByName, withTestElectron } from "./test-electron.mjs";

assert.ok(Object.values(networkInterfaces()).flat().every(a => a.internal), "Run in a loopback-only network namespace.");
const address = {subjectId:"7".repeat(32),sessionId:"8".repeat(32),runId:"practice-grade-fixture",unitId:"1(a)"};
const {subjectId,unitId,...runRest}=address;
const run = {subjectId,...runRest};
const name="Practice grading fixture", question="Name the green pigment.", correct="chlorophyll", wrong="oxygen", key="synthetic-practice-grade-only";
const model="offline-grader", requests=[], errors=[];
const server=createServer(async(req,res)=>{
  try {
    if(req.url==="/v1/models") return res.writeHead(200,{"content-type":"application/json"}).end(JSON.stringify({data:[{id:model,context_length:128000}]}));
    assert.equal(req.url,"/v1/chat/completions");
    assert.equal(req.headers.authorization,"Bearer "+key);
    let raw=""; for await(const chunk of req) raw+=chunk;
    const request=JSON.parse(raw), input=JSON.parse(request.messages.find(m=>m.role==="user").content);
    assert.equal(request.model,model); assert.equal(input.question,question);
    assert.ok([wrong,correct].includes(input.finalText));
    const hit=input.finalText===correct;
    requests.push(input.finalText);
    const reply={criteria:input.criteria.map(c=>({id:c.id,points:hit?1:0,evidence:hit?correct:null,
      keywords:c.options.flatMap(o=>o.anchors).map(a=>({id:a.id,span:hit?correct:null}))})),
      sectionPolicy:input.sectionPolicy,lengthDeduction:0,awardedMarks:hit?1:0,confidence:0.8};
    const prefix={id:"offline-practice-grade",object:"chat.completion.chunk",created:1,model};
    res.writeHead(200,{"content-type":"text/event-stream"});
    res.write("data: "+JSON.stringify({...prefix,choices:[{index:0,delta:{role:"assistant",content:JSON.stringify(reply)},finish_reason:null}]})+"\n\n");
    res.write("data: "+JSON.stringify({...prefix,choices:[{index:0,delta:{},finish_reason:"stop"}],usage:{prompt_tokens:80,completion_tokens:20}})+"\n\n");
    res.end("data: [DONE]\n\n");
  } catch(error) { errors.push(error.message); if(!res.headersSent) res.writeHead(500).end(); else res.destroy(); }
});
await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
const origin=`http://127.0.0.1:${server.address().port}`;
function pdf(text){
  const stream=`BT /F1 14 Tf 50 750 Td (Section B) Tj 0 -40 Td (${text}) Tj ET`;
  const objects=["<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Count 1 /Kids [4 0 R] >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>","<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`];
  let data="%PDF-1.4\n";
  const offsets=objects.map((object,i)=>{const n=Buffer.byteLength(data);data+=`${i+1} 0 obj\n${object}\nendobj\n`;return n;});
  const xref=Buffer.byteLength(data);
  return Buffer.from(data+`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.map(n=>String(n).padStart(10,"0")+" 00000 n \n").join("")+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}
const base={unitId,isContinuation:false,questionText:null,box:null,questionMarks:null,schemeMaxMarks:null,trailingParentTotal:null,scoringRule:"unknown",selectionInstruction:null,criteria:[],figureRefs:[]};
const pageFixture=(slot,unit)=>({pageKind:slot,producer:"vision",sectionTag:"B",sectionHeading:"Section B",openUnitAtPageEnd:null,figures:[],units:[unit]});
try {
  await withTestElectron("yapexam-practice-grade-offline-",async(profile,launch)=>{
    await seedVoicePaper(profile,address,pdf("1a Name the green pigment."),name,true,{schemeBytes:pdf("1a chlorophyll - 1 mark"),fixturePages:{
      "q:01":pageFixture("question",{...base,questionText:question,questionMarks:1,box:[.06,.09,.88,.25]}),
      "s:01":pageFixture("scheme",{...base,schemeMaxMarks:1,scoringRule:"sum_all",criteria:[{id:"P1",text:"<b>chlorophyll</b>",marks:1}]}),
    }});
    await writeFile(join(profile,"subjects",subjectId,"subject.json"),JSON.stringify({version:1,id:subjectId,name:"Practice Biology",createdAt:new Date().toISOString(),sessionCount:1,settings:{medium:"DLP",schemaId:"spm-science",roleOverrides:{},customModels:[]}}));
    const entry=join(dirname(profile),"practice-grade-main.mjs");
    await writeFile(entry,`import {app,session} from 'electron';\napp.commandLine.appendSwitch('disable-background-networking');\napp.commandLine.appendSwitch('no-proxy-server');\napp.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND, EXCLUDE 127.0.0.1');\nconst nativeFetch=fetch;globalThis.fetch=(input,init)=>{if(new URL(typeof input==='string'||input instanceof URL?input:input.url).origin!==${JSON.stringify(origin)})throw Error('Blocked non-fixture network');return nativeFetch(input,{...init,redirect:'error'});};\nvoid app.whenReady().then(()=>session.defaultSession.webRequest.onBeforeRequest(({url},cb)=>cb({cancel:/^(https?|wss?):/.test(url)})));\nawait import(${JSON.stringify(new URL("../out/main/index.mjs",import.meta.url).href)});`);
    const port=await freePort(), electron=launch(port,"ignore",entry,["--password-store=basic","--disable-gpu"]);
    const page=await connectTestPage(port,electron);
    const call=async(channel,args)=>{
      const result=await page.evaluate(`window.harness[${JSON.stringify(channel)}](${JSON.stringify(args)??"undefined"})`);
      assert.equal(result.ok,true,`${channel}: ${JSON.stringify(result.error??null)}; mock errors ${JSON.stringify(errors)}`);return result.value;
    };
    try {
      await eventually(()=>page.evaluate("Boolean(window.harness && document.querySelector('.nav-item'))"),"application boot",20000);
      const provider=await call("provider:save",{id:null,label:"Synthetic loopback",baseUrl:origin+"/v1",apiKey:key,thinkingLevelMap:{},modelConfigs:[],manualModelIds:[]});
      await call("settings:updateRoleRouting",{routing:{grader:{model:{providerId:provider.id,modelId:model},thinking:{kind:"preset",level:"off"},temperature:null,maxOutputTokens:null}}});
      assert.ok((await page.evaluate(openSessionByName(name))).clicked);
      await eventually(()=>page.evaluate("Boolean(document.querySelector('.pdf-overlay-box'))"),"committed overlay",15000);
      await page.evaluate("document.querySelector('.pdf-overlay-box').click()");
      await eventually(()=>page.evaluate("Boolean(document.querySelector('.answer-editor textarea')&&!document.querySelector('.answer-editor textarea').readOnly)"),"answer editor",15000);
      const reviewed=await call("answer:review",{...address,draftId:null,text:wrong});
      await call("answer:send",{...address,draftId:reviewed.draftId,submissionId:randomUUID(),expectedRevision:0,reviewId:reviewed.reviewId,finalText:wrong,formatId:null,proceedWrong:false});
      await call("grading:start",run);
      const priorAnswer=await call("answer:get",address), priorGrade=await call("grading:state",run);
      assert.equal(priorAnswer.answer.finalText,wrong); assert.equal(priorGrade.rows[0]?.grade?.finalMarks,0); assert.deepEqual(requests,[wrong]);
      console.log("PASS original exam answer and zero grade committed");
      const saved=await call("practice:save",address);
      assert.equal(saved.kind,"saved"); const card=saved.card;
      assert.equal(card.gradingBlock,null); assert.deepEqual(card.originalGrade,{score:0,max:1}); assert.equal(card.attemptCount,0);
      assert.deepEqual(requests,[wrong]);
      console.log("PASS capture seeds original grade without dispatch");
      const attempt={id:card.id,revision:card.assessmentRevision,attemptId:randomUUID(),answer:correct};
      const graded=await call("practice:grade",attempt);
      assert.equal(graded.latest.grade.finalMarks,1); assert.equal(graded.latest.answer,correct);assert.equal(graded.attemptCount,1);assert.equal(graded.status,"correct");
      assert.deepEqual(requests,[wrong,correct]);
      console.log("PASS practice grading dispatches once and commits separate correct result");
      const duplicate=await call("practice:grade",attempt);
      assert.equal(duplicate.attemptCount,1);assert.deepEqual(duplicate.latest,graded.latest);assert.deepEqual(requests,[wrong,correct]);
      console.log("PASS duplicate attempt is idempotent with zero extra provider calls");
      assert.deepEqual(await call("answer:get",address),priorAnswer);assert.deepEqual(await call("grading:state",run),priorGrade);
      assert.deepEqual(errors,[]);
      console.log("PASS original exam answer and grade remain identical; no unexpected provider calls");
    } finally {page.close();}
  });
} finally {await new Promise(resolve=>{server.closeAllConnections();server.close(resolve);});}
