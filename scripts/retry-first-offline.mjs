// Built Electron retry-first acceptance. Run in an isolated desktop/network namespace.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { withTestElectron, freePort, connectTestPage, eventually, openSessionByName } from "./test-electron.mjs";

const subjectId="a".repeat(32), sessionId="b".repeat(32);
const address={subjectId,sessionId};
const failed=["q:02","q:04","q:06"];
const selected=["q:02","q:03","q:04","q:05","q:06","s:02","s:03"];
const successful=selected.filter(k=>!failed.includes(k));
const hash=b=>createHash("sha256").update(b).digest("hex");
const key=(slot,n)=>(slot==="question"?"q":"s")+":"+String(n).padStart(2,"0");
const calls=[], errors=[];
let mode="initial", held=null;
const server=createServer(async(req,res)=>{
  try {
    assert.equal(req.socket.remoteAddress,"127.0.0.1");
    if(req.url.endsWith("/models")){
      res.writeHead(200,{"content-type":"application/json"}).end(JSON.stringify({data:[{id:"fake-vision",context_length:128000,max_output_tokens:16384,input_modalities:["text","image"]}]}));return;
    }
    const chunks=[];
    for await(const c of req) chunks.push(c);
    const body=JSON.parse(Buffer.concat(chunks).toString());
    const user=body.messages.find(m=>m.role==="user");
    const parts=Array.isArray(user.content)?user.content:[{type:"text",text:user.content}];
    const texts=parts.filter(p=>p.type==="text"&&!p.text.trimStart().startsWith("<exam_schema_context>"));
    const meta=JSON.parse(texts[0].text.split(/\n(?:Clean source evidence in attachment order: |<exam_schema_context>)/)[0]);
    if (meta.input) {
      const questions = meta.input.pages.filter(p => p.slot === "question").flatMap(p => p.fragments);
      const schemes = meta.input.pages.filter(p => p.slot === "scheme").flatMap(p => p.fragments);
      const result = {version:5,inputDigest:meta.input.inputDigest,units:questions.map(q=>({label:q.printedLabel,question:[q.id],scheme:schemes.filter(s=>s.printedLabel===q.printedLabel).map(s=>s.id),marks:1}))};
      res.writeHead(200,{"content-type":"text/event-stream"});
      const base={id:"c",object:"chat.completion.chunk",created:1,model:"fake-vision"};
      res.write(`data: ${JSON.stringify({...base,choices:[{index:0,delta:{role:"assistant",content:JSON.stringify(result)},finish_reason:null}]})}\n\n`);
      res.write(`data: ${JSON.stringify({...base,choices:[{index:0,delta:{},finish_reason:"stop"}]})}\n\n`);
      res.end("data: [DONE]\n\n");
      return;
    }
    assert.equal(meta.version,4);
    const target=key(meta.slot,meta.pageNumber);
    const imageFormats=[];
    const images=parts.filter(p=>p.type==="image_url").map(p=>{
      const uri=typeof p.image_url==="string"?p.image_url:p.image_url.url;
      const match=/^data:(image\/(?:png|webp));base64,(.+)$/.exec(uri);
      assert.ok(match,"image data URI");
      imageFormats.push(match[1]);
      return hash(Buffer.from(match[2],"base64"));
    });
    const labels=texts.slice(1).map(p=>JSON.parse(p.text));
    calls.push({mode,target,meta,labels,images,imageFormats});
    if(mode==="fresh"&&target==="q:02"&&calls.filter(c=>c.mode==="fresh"&&c.target===target).length===1){
      res.writeHead(429,{"content-type":"application/json","retry-after":"1"}).end(JSON.stringify({error:{message:"synthetic transient limit"}}));return;
    }
    if(mode==="initial"&&failed.includes(target)){
      res.writeHead(401,{"content-type":"application/json"}).end(JSON.stringify({error:{message:"synthetic terminal failure"}}));return;
    }
    const question=meta.slot==="question", unitId=String(meta.pageNumber);
    const reply=JSON.stringify({version:4,fragments:[{printedLabel:unitId,markdown:question?"State one.":"One [1]",box:[.1,.1,.5,.1],kind:"text",marks:{text:"[1]",amounts:[1]},requiresVisualGrading:false,figureRefs:[]}],figures:[]});
    const respond=()=>{
      if(res.destroyed)return;
      const base={id:"c",object:"chat.completion.chunk",created:1,model:"fake-vision"};
      res.writeHead(200,{"content-type":"text/event-stream"});
      res.write(`data: ${JSON.stringify({...base,choices:[{index:0,delta:{role:"assistant",content:reply},finish_reason:null}]})}\n\n`);
      res.write(`data: ${JSON.stringify({...base,choices:[{index:0,delta:{},finish_reason:"stop"}],usage:{prompt_tokens:900,completion_tokens:60,total_tokens:960}})}\n\n`);
      res.end("data: [DONE]\n\n");
    };
    if(mode==="hold"){
      assert.equal(held,null,"only one failed question target active");
      held=respond;
    }else respond();
  }catch(e){errors.push(String(e));if(!res.headersSent)res.writeHead(500);res.end("synthetic fixture error");}
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
try {
  await withTestElectron("spm-retry-first-",async(userData,launch)=>{
    const dir=join(userData,"subjects",subjectId,"sessions",sessionId);
    await mkdir(dir,{recursive:true});
    const pdf=await readFile("fixtures/40-text.pdf");
    await Promise.all(["question","scheme"].map(slot=>writeFile(join(dir,slot+".pdf"),pdf)));
    const fingerprint={bytes:pdf.length,sha256:hash(pdf)};
    await writeFile(join(dir,"session.json"),JSON.stringify({version:1,id:sessionId,subjectId,name:"Retry first fixture",createdAt:new Date().toISOString(),
      questionPdf:{...fingerprint,fileName:"question.pdf"},schemePdf:{...fingerprint,fileName:"scheme.pdf"},
      pairing:"unknown",pairingNote:null,pageRanges:{question:"2-6",scheme:"2-3"}}));
    await writeFile(join(userData,"subjects",subjectId,"subject.json"),JSON.stringify({version:1,id:subjectId,name:"Retry test",createdAt:new Date().toISOString(),sessionCount:1,
      settings:{schemaId:"spm-science-en",roleOverrides:{},customModels:[]}}));
    const entry=join(dirname(userData),"retry-offline.mjs");
    await writeFile(entry,`const nativeFetch=globalThis.fetch;globalThis.fetch=(input,init)=>{if(new URL(typeof input==="string"||input instanceof URL?input:input.url).hostname!=="127.0.0.1")throw Error("Offline retry test allows loopback only");return nativeFetch(input,init);};await import(${JSON.stringify(pathToFileURL(resolve("out/main/index.mjs")).href)});`);
    const port=await freePort(), page=await connectTestPage(port,launch(port,"ignore",entry,["--password-store=basic"]));
    try {
      const evaluate=page.evaluate;
      const value=async(channel,input)=>{
        const result=await evaluate(`window.harness[${JSON.stringify(channel)}](${JSON.stringify(input)??"undefined"})`);
        assert.equal(result?.ok,true,`${channel}: ${JSON.stringify(result?.error)}`);return result.value;
      };
      const poll=(expr,label)=>eventually(()=>evaluate(expr),label,15000);
      const state=()=>value("analysis:state",address);
      const readPage=pageKey=>value("analysis:page",{...address,pageKey});
      const snapshot=async keys=>Object.fromEntries(await Promise.all(keys.map(async k=>[k,await readPage(k)])));
      const click=(selector,label)=>poll(`(()=>{const b=[...document.querySelectorAll(${JSON.stringify(selector)})].find(x=>!x.disabled&&x.textContent.trim()===${JSON.stringify(label)});if(!b)return false;b.click();return true})()`,label);
      const action=".analysis-actions button";
      const modal=".modal[role=dialog] button";
      const complete=async status=>eventually(async()=>{const s=await state();return s.status===status?s:null;},status,20000);
      const saved=await value("provider:save",{id:null,label:"Retry loopback",baseUrl:"http://127.0.0.1:"+server.address().port+"/v1",apiKey:"synthetic-retry-only",thinkingLevelMap:{},modelConfigs:[],manualModelIds:[]});
      const route={model:{providerId:saved.id,modelId:"fake-vision"},thinking:{kind:"preset",level:"off"},temperature:null,maxOutputTokens:8192};
      await value("settings:updateRoleRouting",{routing:{vision:route,formatter:route,grader:route}});
      // Pin one worker for the explicit Stop-at-first-retry fixture, and use
      // PNG for both initial/retry scans so target image hashes can be compared.
      await value("settings:updateAnalysisPreferences",{visionConcurrency:1,analysisImageFormat:"png"});
      await page.send("Page.reload");
      assert.equal((await evaluate(openSessionByName("Retry first fixture"))).clicked,true);
      await click(action,"Start analysis");
      await click(modal,"Start analysis");
      const initial=await complete("complete_with_failures").catch(async error=>{console.error("Retry initial diagnostic",JSON.stringify({state:await state(),calls:calls.map(c=>({target:c.target,meta:c.meta})),errors}));throw error;});
      assert.deepEqual(initial.failedPages.map(p=>p.pageKey).sort(),failed);
      assert.equal(initial.pagesDone,selected.length);
      assert.deepEqual(calls.map(c=>c.target).sort(),[...selected].sort());
      const runId=initial.runId, before=await snapshot(successful);
      assert.ok(Object.values(before).every(p=>p?.status==="committed"));
      console.log("PASS partial run created through real loopback Vision: 3 failed, 4 committed");
      await poll("document.querySelector('.analysis-retry-failed.primary-button:not(:disabled)')?.textContent==='Retry 3 failed pages'","primary retry action");
      assert.equal(await evaluate(`[...document.querySelectorAll('.analysis-actions button.secondary-button')].some(b=>b.textContent==='Analyze all again')`),true);
      await click(action,"Analyze all again");
      await poll("document.querySelector('.modal[role=dialog] .confirm-summary') && document.querySelector('.modal[role=dialog]').textContent.includes('new analysis')","fresh-run confirmation");
      await click(modal,"Not now");
      await poll("!document.querySelector('.modal[role=dialog]')","cancel confirmation");
      assert.equal(calls.length,selected.length);
      assert.equal((await state()).runId,runId);
      console.log("PASS Retry 3 failed pages primary; Analyze all again separate, confirmed/cancelable; no canceled dispatch");
      mode="hold";
      await click(action,"Retry 3 failed pages");
      await eventually(()=>held!==null,"first failed retry at provider",20000);
      await click(".analysis-stop","Stop");
      await poll("document.querySelector('.analysis-stop')?.disabled && document.querySelector('.analysis-stop')?.textContent.includes('Stopping')","stop latch");
      const respond=held;held=null;respond();
      const stopped=await complete("stopped");
      assert.equal(stopped.runId,runId);
      assert.equal(calls.filter(c=>c.mode==="hold").length,1,"no further retry admitted after Stop");
      assert.deepEqual(await snapshot(successful),before);
      console.log("PASS Stop prevents further batch admissions and preserves prior committed evidence");
      mode="retry";
      const remaining=stopped.failedPages.length;
      assert.ok(remaining===2||remaining===3);
      await click(action,`Retry ${remaining} failed pages`);
      const completed=await complete("complete");
      assert.equal(completed.runId,runId);
      assert.equal(completed.pagesDone,selected.length);
      assert.equal(completed.pagesFailed,0);
      assert.deepEqual(await snapshot(successful),before);
      const repaired=calls.filter(c=>c.mode==="hold"||c.mode==="retry");
      assert.deepEqual([...new Set(repaired.map(c=>c.target))].sort(),failed);
      for(const c of repaired){
        assert.equal(c.meta.version,4);
        assert.equal(c.meta.slot,"question");
        assert.equal(c.images.length,1);
        assert.deepEqual(c.labels,[]);
        assert.equal(c.images[0],calls.find(old=>old.mode==="initial"&&old.target===c.target).images[0],"retry uses exactly the original target page");
      }
      assert.ok(Object.values(await snapshot(failed)).every(p=>p?.status==="committed"&&p.runId===runId));
      assert.deepEqual(errors,[]);
      console.log("PASS Retry only failed targets with exactly one target image per request; same run and unchanged committed page records");
      await value("settings:updateAnalysisPreferences",{analysisImageFormat:"webp"});
      mode="fresh";
      await click(action,"Analyze all again");
      await poll("Boolean(document.querySelector('.modal[role=dialog] .confirm-summary'))","full rerun confirmation");
      assert.equal(calls.filter(c=>c.mode==="fresh").length,0);
      await click(modal,"Start analysis");
      const fresh=await eventually(async()=>{const s=await state();return s.status==="complete"&&s.runId!==runId?s:null;},"fresh run settled",25000);
      assert.notEqual(fresh.runId,runId);
      const freshCalls=calls.filter(c=>c.mode==="fresh");
      assert.deepEqual(freshCalls.map(c=>c.target).sort(),[...selected,"q:02"].sort());
      const transient=freshCalls.filter(c=>c.target==="q:02");
      assert.deepEqual(transient.map(c=>c.imageFormats),[["image/webp"],["image/webp"]]);
      assert.deepEqual(transient[0].images,transient[1].images,"rate-limit retry keeps the exact WebP bytes");
      console.log("PASS real loopback 429 retries exactly once with the same WebP bytes");
      console.log("PASS confirmed Analyze all again creates a fresh run and dispatches all selected pages");
    }finally{page.close();}
  });
}finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
