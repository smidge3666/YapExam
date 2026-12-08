// Real corpus viewer and optional live ChatGPT Plan acceptance.
// Never copy credentials, change global routes, or fall back to a paid API.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile, readdir, copyFile, rename, stat } from "node:fs/promises";
import { resolve, join, dirname } from "node:path";
import { homedir } from "node:os";
import { randomBytes, createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { withTestElectron, connectTestPage, eventually, freePort, openSessionByName } from "./test-electron.mjs";
import { compareSource, independentAnswers, answerVariants } from "./paper-corpus-source-map.mjs";

// Round 3 uses its own resumable, exact-route runner. Do not let the historical
// sampled campaign admit live calls or retry uncertain grades.
if (process.argv.includes("--round3") || process.argv.includes("--round3-plan")) {
  const { runRound3 } = await import("./paper-corpus-round3.mjs");
  await runRound3(process.argv.slice(2));
  process.exit(process.exitCode ?? 0);
}
if (process.argv.includes("--live") || process.argv.includes("--probe")) {
  throw Error("Historical live/probe admission retired. Use the round3 runner with its explicit configuration and budget guard.");
}

const args = new Set(process.argv.slice(2));
const live = args.has("--live");
const probe = args.has("--probe");
const quick = args.has("--sample");
const smoke = args.has("--smoke");
const startedMs = Date.now();
const hardDeadline = startedMs + (smoke ? 10 : 240) * 60_000;
const selectedPapers = [...args].filter(x=>x.startsWith("--paper=")).map(x=>x.slice(8));
const resumePath = [...args].find(x=>x.startsWith("--resume-report="))?.slice(16);
const retrySafeGrades = args.has("--retry-safe-grades");
const analysisOnly = args.has("--analysis-only");
const gradeUnit = [...args].find(x=>x.startsWith("--grade-unit="))?.slice(13);
if(gradeUnit)assert.ok(live && resumePath && selectedPapers.length===1 && !analysisOnly && /^[1-9]\d*(?:\([a-z]\)(?:@[1-9]\d*\.[1-9]\d*)?)?$/.test(gradeUnit),"Explicit test-only grade-unit retry requires a resume report, one paper, and a valid unit ID");
const callBudget = smoke ? 12 : 900;
const output = resolve("tmp/overnight-e2e");
await mkdir(output, {recursive:true, mode:0o700});
const stamp = new Date().toISOString().replace(/[:.]/g,"-");
const reportPath = join(output, stamp + (live?"-live":probe?"-probe":"-viewer") + ".json");
const sourceDir = resolve("paper-pdfs");
const pairs = [
  ["Putrajaya Chemistry", "KIMIA KERTAS 2 4541 JPWPP 2026 put.pdf", "PERATURAN PERMARKAHAN K2 2026 put.pdf"],
  ["MRSM Chemistry", "SPMRSM_2026_Kimia_K2_Soalan.pdf", "SKEMA TRIAL KIMIA K1&K2 MRSM 2026 ES.pdf"],
  ["Pahang Chemistry", "SOALAN TRIAL KIMIA K2 PAHANG 2026 ES.pdf", "SKEMA TRIAL KIMIA K1&K2 PAHANG 2026 ES.pdf"],
  ["Selangor Set 2 Chemistry", "SOALAN TRIAL KIMIA K2 SELANGOR SET 2 2026 ES.pdf", "SKEMA TRIAL KIMIA K1+K2 SELANGOR SET 2 2026 ES.pdf"],
  ["Johor Physics", "k2 joh.pdf", "joh SKEMA P2.pdf"],
];
const id = () => randomBytes(16).toString("hex");
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const inventory = [];
for (const name of (await readdir(sourceDir)).filter(n=>/\.pdf$/i.test(n)).sort()) {
  const bytes=await readFile(join(sourceDir,name));
  const info=execFileSync("pdfinfo",[join(sourceDir,name)],{encoding:"utf8"});
  const count=Number(info.match(/^Pages:\s+(\d+)/m)?.[1]);
  assert.ok(count>0, "Missing page count: "+name);
  inventory.push({name,bytes:bytes.length,sha256:sha(bytes),pages:count});
}
const byName=new Map(inventory.map(f=>[f.name,f]));
const pairedNames=new Set(pairs.flatMap(p=>p.slice(1)));
for (const name of pairedNames) assert.ok(byName.has(name),"Missing known source: "+name);
const report={startedAt:new Date().toISOString(),mode:live?"live":probe?"probe":"viewer",sample:quick,inventory,pairs:pairs.map(([name,q,s])=>({name,q,s})),unmatched:inventory.filter(f=>!pairedNames.has(f.name)).map(f=>({name:f.name,duplicateOf:inventory.find(g=>g.name!==f.name&&g.sha256===f.sha256)?.name??null})),results:[],blocker:null,finished:false};
async function save(){
  const temp=reportPath+".tmp";
  await writeFile(temp,JSON.stringify(report,null,2),{mode:0o600});
  await rename(temp,reportPath);
}
const emit=async event=>{report.results.push(event); await save(); console.log(JSON.stringify(event));};
await save();
let interrupted=false;
process.on("SIGINT",()=>{interrupted=true;});
process.on("SIGTERM",()=>{interrupted=true;});
const safeCode = x => typeof x==="string" && /^[a-zA-Z0-9_:.-]{1,100}$/.test(x) ? x : "unknown";
const systemic = /unauthor|permission|forbidden|quota|allowance|rate.limit|entitlement|unsupported|missing.provider|missing.model|network|server.error|E_GRADE_ROUTE|E_GRADE_TIMEOUT/i;
const active = s=>["running","stopping"].includes(s.status);
const boot = async (page) => {
  await eventually(()=>page.evaluate("Boolean(window.harness && document.querySelector('button[title=Settings]'))"),"renderer ready",30000);
};
const call = (page,channel,input) => page.evaluate("window.harness["+JSON.stringify(channel)+"]("+JSON.stringify(input)+")");
const invoke = async (page,channel,input) => {
  const res=await call(page,channel,input);
  if(!res?.ok) throw Error(channel+":"+safeCode(res?.error?.code));
  return res.value;
};
async function seed(profile,name,q,s,roleOverrides={}){
  const subjectId=id(), sessionId=id(), subjectDir=join(profile,"subjects",subjectId), folder=join(subjectDir,"sessions",sessionId);
  await mkdir(folder,{recursive:true,mode:0o700});
  const copy=async(n,slot)=>{
    if(!n)return null;
    const f=byName.get(n), fileName=slot+".pdf";
    await copyFile(join(sourceDir,n),join(folder,fileName));
    return {fileName,bytes:f.bytes,sha256:f.sha256};
  };
  const questionPdf=await copy(q,"question"),schemePdf=await copy(s,"scheme"), createdAt=new Date().toISOString();
  const json=(p,v)=>writeFile(p,JSON.stringify(v),{mode:0o600});
  await json(join(folder,"session.json"),{version:1,id:sessionId,subjectId,name,createdAt,questionPdf,schemePdf,pairing:"unknown",pairingNote:null,pageRanges:{question:q?"1-"+byName.get(q).pages:null,scheme:s?"1-"+byName.get(s).pages:null}});
  await json(join(subjectDir,"subject.json"),{version:1,id:subjectId,name,createdAt,settings:{schemaId:"spm-science-en",customModels:[],roleOverrides},sessionCount:1});
  return {subjectId,sessionId,name,q,s,folder};
}
async function open(page,paper){
  await page.evaluate("document.querySelector('button[title=\"Show sidebar\"]')?.click()");
  assert.ok((await page.evaluate(openSessionByName(paper.name)))?.clicked,"Open session");
  await eventually(()=>page.evaluate("document.querySelector('.question-paper-page .page-bar h1')?.textContent === "+JSON.stringify(paper.name)),"paper open",20000);
}
async function close(page){
  await eventually(()=>page.evaluate("(()=>{const b=[...document.querySelectorAll('.page-bar button')].find(b=>b.textContent.trim()==='Close'&&!b.disabled);if(!b)return false;b.click();return true})()"),"close session",20000);
  await eventually(()=>page.evaluate("!document.querySelector('.question-paper-page')"),"paper closed",30000);
}
async function visit(page,pane,name){
  const f=byName.get(name), count=f.pages;
  await eventually(async()=>await page.evaluate(`document.querySelectorAll('${pane} .pdf-page').length`)===count,"page count",30000);
  const numbers=quick?[...new Set([1,Math.ceil(count/2),count])]:Array.from({length:count},(_,i)=>i+1);
  const failures=[], times=[];
  for(const n of numbers){
    if(interrupted)throw Error("interrupted");
    const selector=`${pane} .pdf-page[data-page="${n}"]`;
    const start=performance.now();
    try{
      await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'start'})`);
      await eventually(()=>page.evaluate(`Boolean(document.querySelector(${JSON.stringify(selector+" canvas")})?.width>1)`),"canvas "+n,15000);
      times.push(Math.round(performance.now()-start));
    }catch{failures.push(n);}
  }
  return {file:name,total:count,visited:numbers.length,painted:times.length,failedPages:failures,maxPaintMs:times.length?Math.max(...times):null};
}
async function viewer(){
  await withTestElectron("yapexam-corpus-",async(profile,launch)=>{
    const papers=[];
    for(const [name,q,s] of pairs)papers.push(await seed(profile,name,q,s));
    for(const f of inventory.filter(f=>!pairedNames.has(f.name)))papers.push(await seed(profile,"Unmatched: "+f.name,f.name,null));
    const entry=join(dirname(profile),"offline-main.mjs");
    await writeFile(entry,[
      "import {app,session,shell} from 'electron';",
      "app.commandLine.appendSwitch('disable-background-networking');",
      "app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND');",
      "globalThis.fetch=async()=>{throw Error('Offline corpus: network denied')};",
      "globalThis.WebSocket=new Proxy(WebSocket,{construct(){throw Error('Offline corpus: network denied')}});",
      "shell.openExternal=async()=>{throw Error('Offline corpus: browser denied')};",
      "void app.whenReady().then(()=>session.defaultSession.webRequest.onBeforeRequest(({url},cb)=>cb({cancel:/^(https?|wss?):/.test(url)})));",
      "await import("+JSON.stringify(new URL("../out/main/index.mjs",import.meta.url).href)+");",
    ].join("\n"));
    const port=await freePort(),child=launch(port,"ignore",entry);
    const page=await connectTestPage(port,child);
    try{
      await boot(page);
      for(const p of papers){
        try{
          await open(page,p);
          const q=await visit(page,".question-pane",p.q);
          let s=null;
          if(p.s){
            const geometry=()=>page.evaluate("(()=>{const p=document.querySelector('.question-pane'),r=p.querySelector('.pdf-scroll');return [p.clientWidth,r.scrollTop,r.scrollLeft]})()");
            const before=await geometry();
            await page.evaluate("document.querySelector('.pdf-pane-actions button').click()");
            s=await visit(page,".scheme-pane",p.s);
            assert.deepEqual(await geometry(),before,"Scheme changed question geometry");
          }
          await emit({paper:p.name,stage:"viewer",q,s,pass:q.failedPages.length===0&&(!s||s.failedPages.length===0)});
        }catch(e){await emit({paper:p.name,stage:"viewer",pass:false,code:String(e.message).slice(0,140)});}
        finally{await close(page);}
      }
    }finally{page.close();}
  });
}
// Source-audited Paper 2 ranges. Question/answer-only extras are viewer-tested
// separately. Independent positive fixtures are intentionally sparse: these
// do not pretend to validate every rubric against the source.
const ranges={
  "Putrajaya Chemistry":["2-26","1-19"],
  "MRSM Chemistry":["2-29,34-36","4-28"],
  "Pahang Chemistry":["1-24","2-15"],
  "Selangor Set 2 Chemistry":["2-23","4-18"],
  "Johor Physics":["4-23","2-17"],
};
const positives={
  "Putrajaya Chemistry":{"1(a)":{text:"Saponification",expected:1},"2(c)":{text:"Tin",expected:1},"4(a)":{text:"Transition element",expected:1},"7(a)":{text:"Insoluble salt",expected:1},"8(a)":{text:"Strong alkali",expected:1}},
  "Pahang Chemistry":{"1(a)":{text:"Molecule",expected:1}},
  "Selangor Set 2 Chemistry":{"4(a)":{text:"The chemical formula showing the simplest whole-number ratio of atoms of each element in a compound.",expected:1}},
  "Johor Physics":{"2(a)":{text:"An unstable atomic nucleus changes into a more stable nucleus by emitting radiation.",expected:1}},
};
// Derived answers exercise rubric handling, not independent extraction accuracy.
function fixtureFor(p,u,index){
  const independent=independentAnswers[p.label]?.[u.unitId]??positives[p.label]?.[u.unitId];
  if(independent)return {...independent,basis:"independent-source"};
  if(smoke||index%3===0||!u.rubric?.schemeText)return {text:"I do not know.",expected:0,basis:"synthetic-negative"};
  const text=u.rubric.schemeText.split(/\n\s*\n/).slice(0,index%3===1?1:12).join("; ");
  return text&&text.length<=3500?{text,expected:null,basis:"rubric-derived"}:{text:"I do not know.",expected:0,basis:"synthetic-negative"};
}
// Long running calls are polled via the actual preload, because CDP's individual
// command deadline is 20s. No additional IPC or product authentication seam.
async function longCall(page,channel,input,check,ms=180000){
  const key=id(),expr=JSON.stringify(key);
  await page.evaluate(`(()=>{window.__corpusJobs??={};window.__corpusJobs[${expr}]={done:false};Promise.resolve(window.harness[${JSON.stringify(channel)}](${JSON.stringify(input)})).then(value=>{window.__corpusJobs[${expr}]={done:true,value}},()=>{window.__corpusJobs[${expr}]={done:true,value:null}});return true})()`);
  const until=Date.now()+ms;
  while(Date.now()<until){
    await check?.();
    const item=await page.evaluate(`window.__corpusJobs[${expr}]`);
    if(item?.done){
      await page.evaluate(`delete window.__corpusJobs[${expr}]`);
      if(!item.value?.ok)throw Error(channel+":"+safeCode(item.value?.error?.code));
      return item.value.value;
    }
    await sleep(700);
  }
  throw Error("IPC deadline: "+channel);
}
function safeMessage(error){
  return String(error?.message??error).replace(/[^a-zA-Z0-9_ .:,()-]/g,"?").slice(0,160);
}
async function withExistingApp(profile,fn){
  const port=await freePort();
  const child=spawn("node_modules/electron/dist/electron",["out/main/index.mjs","--user-data-dir="+profile,"--remote-debugging-port="+port,"--remote-debugging-address=127.0.0.1","--disable-background-networking"],{stdio:"ignore",env:{...process.env,NODE_ENV:"production"}});
  const ended=new Promise(r=>child.once("close",r));
  child.on("error",()=>{});
  let page;
  try{
    page=await connectTestPage(port,child);
    await boot(page);
    return await fn(page);
  }finally{
    if(page){await call(page,"window:close").catch(()=>{});page.close();}
    await Promise.race([ended,sleep(60000,undefined,{ref:false})]);
    if(child.exitCode===null&&child.signalCode===null)throw Error("Electron did not close; refusing subsequent launches");
  }
}
async function preflight(page,settings){
  const status=await invoke(page,"provider:chatgpt-status");
  const provider=(await invoke(page,"provider:list")).find(p=>p.id===status.providerId&&p.kind==="chatgpt-plan");
  const roles=Object.fromEntries(["vision","grader","formatter"].map(role=>{
    const route=settings.roleRouting?.[role];
    const model=provider?.models?.find(m=>m.id===route?.model?.modelId);
    return [role,{selectedChatGPT:!!status.providerId&&route?.model?.providerId===status.providerId,modelAvailable:!!model,model:model?.id??null,inputModalities:model?.inputModalities??[],unsupportedOptions:route?.temperature!=null||route?.maxOutputTokens!=null}];
  }));
  const pass=status.state==="connected"&&roles.vision.model==="gpt-6.1-terra"&&Object.values(roles).every(r=>r.selectedChatGPT&&r.modelAvailable&&!r.unsupportedOptions);
  await emit({stage:"auth-preflight",state:status.state,renewalRequired:status.renewalRequired??null,roles,pass});
  if(!pass)throw Error("ChatGPT roles unavailable; no fallback");
  return status;
}
async function mainLog(profile,offset){
  const path=join(profile,"logs","main.log");
  const raw=await readFile(path,"utf8").catch(e=>e.code==="ENOENT"?"":Promise.reject(e));
  // Character offset rather than byte offset, as the logger can contain Unicode.
  return raw.slice(raw.length>=offset?offset:0).split("\n").filter(Boolean).flatMap(line=>{try{return [JSON.parse(line)]}catch{return []}});
}
async function existingProfile(){
  const profile=join(process.env.XDG_CONFIG_HOME||join(homedir(),".config"),"yapexam-v3");
  assert.equal(await readFile(join(profile,"workspace-version"),"utf8"),"3\n","Use a fresh initialized v3 profile; legacy profiles are not supported.");
  const settings=JSON.parse(await readFile(join(profile,"settings.json"),"utf8"));
  const roles=settings.roleRouting;
  if(!roles?.vision?.model)throw Error("No configured Vision model");
  if(probe){await withExistingApp(profile,page=>preflight(page,settings));return;}
  if(!process.env.DISPLAY||process.env.DISPLAY===":0")throw Error("Live test requires dedicated isolated display");
  await withExistingApp(profile,async page=>{
    const status=await preflight(page,settings);
    if(status.renewalRequired){
      await longCall(page,"provider:chatgpt-refresh",undefined,undefined,90000);
      await emit({stage:"auth-refresh",pass:true});
      await preflight(page,settings);
    }
  });
  if(interrupted)throw Error("interrupted");
  const plans=selectedPapers.length?pairs.filter(p=>selectedPapers.includes(p[0])):smoke?pairs.slice(0,1):pairs;
  assert.ok(selectedPapers.every(name=>pairs.some(p=>p[0]===name)),"Unknown paper name");
  assert.ok(plans.length,"Unknown --paper");
  const priorReport=resumePath?JSON.parse(await readFile(resumePath,"utf8")):null;
  if(priorReport){
    assert.equal(priorReport.mode,"live");
    assert.ok(priorReport.finished,"Refuse to reuse an unfinished campaign");
    if(priorReport.blocker&&/permission|allowance|quota|rate.limit|entitlement|unauthor|forbidden/i.test(priorReport.blocker))throw Error("Previous run stopped at provider guard; no automatic resume");
    report.resumedFrom=resolve(resumePath);
  }
  const papers=[];
  // Use new test-only folders with the official file manifest structure. Do not
  // copy/decrypt grants or touch existing subjects, preferences or role routes.
  for(const [name,q,s] of plans){
    const prior=priorReport?.testSubjects?.find(x=>x.name?.endsWith(" "+name));
    const qr=smoke?"2":ranges[name][0],sr=smoke?"1":ranges[name][1];
    let paper;
    if(priorReport&&!prior)throw Error("Paper not in resume report; refusing to seed another session");
    if(prior){
      assert.ok(/^E2E \d{4}-/.test(prior.name)&&/^[a-f0-9]{32}$/.test(prior.subjectId)&&/^[a-f0-9]{32}$/.test(prior.sessionId),"Not a corpus test subject");
      const folder=join(profile,"subjects",prior.subjectId,"sessions",prior.sessionId);
      const stored=JSON.parse(await readFile(join(folder,"session.json"),"utf8"));
      assert.ok(stored.id===prior.sessionId&&stored.subjectId===prior.subjectId&&stored.name===prior.name,"Test session identity changed");
      assert.equal(stored.pageRanges.question,qr);assert.equal(stored.pageRanges.scheme,sr);
      for(const [slot,file] of [["question",q],["scheme",s]]){
        assert.equal(stored[slot+"Pdf"].sha256,byName.get(file).sha256);
        assert.equal(sha(await readFile(join(folder,slot+".pdf"))),byName.get(file).sha256);
      }
      paper={...prior,q,s,folder,resumed:true};
    }else paper=await seed(profile,"E2E "+stamp+" "+name,q,s);
    paper.label=name;
    paper.qr=qr;paper.sr=sr;
    papers.push(paper);
    report.testSubjects??=[];
    report.testSubjects.push({name:paper.name,subjectId:paper.subjectId,sessionId:paper.sessionId});
    await save();
  }
  const offset=(await readFile(join(profile,"logs","main.log"),"utf8").catch(()=> "")).length;
  const testSessions=new Set(papers.map(p=>p.sessionId));
  const guard=async()=>{
    if(interrupted||Date.now()>hardDeadline)throw Error(interrupted?"interrupted":"campaign deadline");
    const rows=await mainLog(profile,offset);
    const sessionRows=rows.filter(r=>testSessions.has(r.context?.sessionId));
    const fault=rows.find(r=>r.scope==="provider.chatgpt"&&["permission","allowance","entitlement","rate_limited","unsupported","model","route","network","server"].includes(r.context?.kind));
    if(fault)throw Error("ChatGPT provider guard: "+safeCode(fault.context.kind));
    const errors=sessionRows.filter(r=>["analysis.task.commit","analysis.task.retry"].includes(r.scope)&&r.context?.code);
    const fatal=errors.find(r=>systemic.test(r.context.code));
    if(fatal)throw Error("Analysis provider guard: "+safeCode(fatal.context.code));
    if(errors.filter(r=>r.context.code==="timeout").length>=3)throw Error("Three analysis timeouts");
    if(sessionRows.filter(r=>r.scope==="grading.settle"&&r.context?.status==="uncertain").length>=3)throw Error("Three uncertain grading responses; preserve dispatched receipts for explicit review");
    const calls=sessionRows.filter(r=>["analysis.task.start","grading.dispatch","voice.format.start"].includes(r.scope)).length;
    if(calls>=callBudget)throw Error("Campaign call budget reached");
    return {calls};
  };
  const halt=async(page,p,runId)=>{
    const addr={subjectId:p.subjectId,sessionId:p.sessionId};
    if(runId)await call(page,"grading:stop",{...addr,runId}).catch(()=>{});
    await call(page,"analysis:stop",addr).catch(()=>{});
  };
  await withExistingApp(profile,async page=>{
    await preflight(page,settings);
    for(const p of papers){
      let runId=null,opened=false;
      const addr={subjectId:p.subjectId,sessionId:p.sessionId};
      try{
        await guard();
        await open(page,p);opened=true;
        const req={...addr,questionPageRange:p.qr,schemePageRange:p.sr};
        await eventually(()=>page.evaluate("document.querySelectorAll('.question-pane .pdf-page').length>0"),"question loaded",30000);
        // The actual session selection must equal the analysis request.
        if(!p.resumed)await invoke(page,"session:setPageRanges",{...addr,question:p.qr,scheme:p.sr});
        const previous=p.resumed?await invoke(page,"analysis:state",addr):null;
        const terminal=previous&&["complete","complete_with_failures"].includes(previous.status);
        const estimate=await invoke(page,"analysis:estimate",req);
        assert.ok(estimate&&Number.isFinite(estimate.modelCalls)&&estimate.modelCalls>=0&&(terminal||p.resumed||estimate.modelCalls>0),"Missing analysis estimate");
        if(previous?.stale)throw Error("Resume session is stale");
        if(previous?.runId&&priorReport?.results?.find(r=>r.paper===p.label&&r.stage==="analysis-admit")?.runId!==previous.runId)throw Error("Resume run identity changed");
        const admission=terminal?previous:await longCall(page,"analysis:start",{...req,questionPageCount:byName.get(p.q).pages,schemePageCount:byName.get(p.s).pages,fresh:false},guard,120000);
        runId=admission.runId;
        await emit({paper:p.label,stage:"analysis-admit",runId,questionRange:p.qr,schemeRange:p.sr,selected:admission.pagesTotal,resumed:!!p.resumed,estimatedNewCalls:terminal?0:estimate.modelCalls,pass:admission.pagesTotal===[p.qr,p.sr].flatMap(r=>r.split(",")).reduce((n,r)=>{const [a,b=a]=r.split("-").map(Number);return n+b-a+1},0)});
        const settle=async()=>{
          const until=Math.min(hardDeadline,Date.now()+Math.max(180000,admission.pagesTotal*120000));
          let lastPrint=0;
          while(Date.now()<until){
            const budget=await guard();
            const state=await longCall(page,"analysis:state",addr,guard,60000);
            if(!active(state))return state;
            if(Date.now()-lastPrint>20000){lastPrint=Date.now();report.progress={paper:p.label,stage:"progress",done:state.pagesDone,total:state.pagesTotal,failed:state.pagesFailed,calls:budget.calls};await save();console.log(JSON.stringify(report.progress));}
            await sleep(1000);
          }
          throw Error("Analysis watchdog expired");
        };
        let state=await settle();
        const firstFailures=state.failedPages.map(r=>({pageKey:r.pageKey,error:safeCode(r.error)}));
        // One explicit repair pass, only for known output/validation failures.
        const retriable=new Set(["malformed_output","empty_model_result","null_mark_value","page_failed"]);
        const retries=[];
        for(const f of firstFailures.filter(f=>retriable.has(f.error)).slice(0,12)){
          await guard();
          await longCall(page,"analysis:retryPage",{...addr,pageKey:f.pageKey},guard,420000);
          state=await settle();
          retries.push({pageKey:f.pageKey,remaining:state.failedPages.some(x=>x.pageKey===f.pageKey)});
        }
        const units=(await invoke(page,"analysis:units",addr)).filter(u=>u.fragments?.length>0);
        const pageEvidence=[];
        for(const ps of state.pageStates??[]){
          if(ps.status!=="committed")continue;
          const pg=await invoke(page,"analysis:page",{...addr,pageKey:ps.pageKey});
          if(pg)pageEvidence.push({pageKey:ps.pageKey,figures:pg.figures?.length??0,units:(pg.units??[]).map(u=>({id:u.unitId,continuation:u.isContinuation,stimulus:u.stimulusOnly??false,figureRefs:u.figureRefs?.length??0,marks:u.questionMarks??u.schemeMaxMarks??null}))});
        }
        await emit({paper:p.label,stage:"analysis",pageEvidence,status:state.status,done:state.pagesDone,total:state.pagesTotal,failed:state.failedPages.map(f=>({pageKey:f.pageKey,error:safeCode(f.error)})),firstFailures,retries,modelCalls:state.modelCalls,units:units.map(u=>({id:u.unitId,questionMarks:u.marks?.questionMaximum??null,schemeMaxMarks:u.marks?.schemeMaximum??null,maximum:u.marks?.maximum??null,schemeTextPresent:!!u.rubric?.schemeText,flags:u.driftFlags,fragments:u.fragments.map(f=>f.pageKey),schemePages:u.schemePages??[],stimulusSources:(u.stimulusSources??[]).map(f=>f.pageKey)})),pass:state.status==="complete"&&state.pagesFailed===0&&units.length>0});
        const sourceAudit=!smoke?compareSource(p.label,units):null;
        if(sourceAudit)await emit({paper:p.label,stage:"source-audit",...sourceAudit});
        if(analysisOnly)continue;
        if(!units.length||!["complete","complete_with_failures"].includes(state.status))continue;
        const run={...addr,runId};
        let formatted=0;
        const expected=new Map();
        const answerFailures=[];
        for(const [unitIndex,u] of units.entries()){
          if(gradeUnit && u.unitId!==gradeUnit)continue;
          if(smoke&&!["1(a)","1(b)"].includes(u.unitId))continue;
          await guard();
          const target={...run,unitId:u.unitId};
          const fixture=fixtureFor(p,u,unitIndex);
          let finalText=fixture.text,formatId=null;
          try{
            const prior=(await invoke(page,"answer:get",target)).answer;
            if(p.resumed&&prior){
              const savedFixture=priorReport?.results?.find(r=>r.paper===p.label&&r.stage==="answers")?.fixtures?.find(f=>f.unitId===u.unitId);
              expected.set(u.unitId,savedFixture?{expected:savedFixture.expected,basis:savedFixture.basis}:{expected:prior.finalText===fixture.text?fixture.expected:null,basis:"retained-answer"});
              await emit({paper:p.label,stage:"answer-retained",unitId:u.unitId,pass:true});continue;
            }
            let review=await invoke(page,"answer:review",{...target,draftId:null,text:finalText});
            if(!smoke||formatted===0){
              try{
                const normalized=await longCall(page,"answer:normalize",{...target,draftId:review.draftId,text:finalText,requestId:id(),reviewId:review.reviewId},guard,120000);
                finalText=normalized.normalizedText;formatId=normalized.formatId;
                review=await invoke(page,"answer:review",{...target,draftId:review.draftId,text:finalText});
                await emit({paper:p.label,stage:"formatter",unitId:u.unitId,pass:!!finalText&&!!formatId});
                formatted++;
              }catch(e){
                await guard();
                await emit({paper:p.label,stage:"formatter",unitId:u.unitId,code:safeMessage(e),pass:false});
                formatted++;
                review=await invoke(page,"answer:review",{...target,draftId:null,text:fixture.text});
                finalText=fixture.text;formatId=null;
              }
            }
            const receipt=await invoke(page,"answer:send",{...target,draftId:review.draftId,submissionId:id(),expectedRevision:prior?.revision??0,reviewId:review.reviewId,finalText,formatId,proceedWrong:true});
            const saved=(await invoke(page,"answer:get",target)).answer;
            assert.ok(saved?.revision===receipt.revision&&saved.finalText===finalText,"Answer persistence");
            expected.set(u.unitId,{expected:fixture.expected,basis:fixture.basis});
          }catch(e){await guard();answerFailures.push({unitId:u.unitId,code:safeMessage(e)});}
        }
        await emit({paper:p.label,stage:"answers",saved:expected.size,fixtures:[...expected].map(([unitId,fixture])=>({unitId,...fixture})),failed:answerFailures,pass:expected.size>0&&!answerFailures.length});
        if(!expected.size){if(gradeUnit)throw Error("Requested grade-unit absent");continue;}
        let grades;
        try{
          if(gradeUnit){
            const prior=await invoke(page,"grading:state",run);
            const row=prior.rows.find(r=>r.unitId===gradeUnit);
            const priorRow=priorReport.results.find(r=>r.stage==="grading"&&r.paper===p.label)?.rows.find(r=>r.unitId===gradeUnit);
            const repairedAdmission=row?.state==="ungraded"&&!row.code&&priorRow?.state==="ungraded"&&["E_GRADE_RUBRIC","E_GRADE_GROUP","E_GRADE_SCOPE","E_GRADE_COVERAGE"].includes(priorRow.code);
            if(!repairedAdmission&&!(row?.state==="uncertain"&&row.code==="E_GRADE_RESPONSE"))throw Error("Explicit unit requires a retained uncertain response or repaired predispatch refusal");
            grades=await longCall(page,"grading:retry",{...run,unitId:gradeUnit},guard,180000);
          }else grades=await longCall(page,"grading:start",run,guard,Math.min(1800000,Math.max(180000,expected.size*90000)));
          if(p.resumed&&retrySafeGrades&&!gradeUnit){
            const preDispatch=new Set(["E_GRADE_IMAGE","E_GRADE_RUBRIC","E_GRADE_SCOPE","E_GRADE_GROUP","E_GRADE_COVERAGE","E_GRADE_IDENTITY","E_GRADE_FAMILY","E_GRADE_UNCONFIRMED","E_GRADE_CHOICE"]);
            for(const row of grades.rows.filter(r=>r.state==="failed"&&preDispatch.has(r.code))){
              await guard();
              // No ambiguous dispatch, timeout, quota or permission retry.
              grades=await longCall(page,"grading:retry",{...run,unitId:row.unitId},guard,180000);
              await emit({paper:p.label,stage:"safe-grade-retry",unitId:row.unitId,priorCode:row.code,pass:grades.rows.some(r=>r.unitId===row.unitId&&r.state==="committed")});
            }
          }
        }catch(e){await halt(page,p,runId);throw e;}
        const rows=grades.rows.filter(row=>!gradeUnit||row.unitId===gradeUnit).map(row=>({unitId:row.unitId,state:row.state,code:row.code??null,awarded:row.grade?.finalMarks??null,max:row.grade?.effectiveMaximum??row.grade?.schemeMaxMarks??null,expected:expected.get(row.unitId)?.expected??null,basis:expected.get(row.unitId)?.basis??null,pass:row.state==="committed"&&Number.isFinite(row.grade?.finalMarks)&&row.grade.finalMarks>=0&&(row.grade.effectiveMaximum==null&&row.grade.schemeMaxMarks==null||row.grade.finalMarks<=(row.grade.effectiveMaximum??row.grade.schemeMaxMarks))&&(expected.get(row.unitId)?.expected==null||row.grade.finalMarks===expected.get(row.unitId).expected)}));
        let committed=rows.filter(r=>r.state==="committed").length;
        const gradeEvents=(await mainLog(profile,offset)).filter(r=>r.context?.sessionId===p.sessionId);
        await emit({paper:p.label,stage:"grading",dispatches:gradeEvents.filter(r=>r.scope==="grading.dispatch").length,diagramAdmissions:gradeEvents.filter(r=>r.scope==="grading.admit"&&r.context?.imageCount>0).length,saved:expected.size,committed,rows,pass:rows.length===expected.size&&rows.every(r=>r.pass)});
        if(gradeUnit)continue;
        if(!smoke){
          const variant=answerVariants[p.label];
          const unit=units.find(u=>u.unitId===variant?.unitId);
          const baseline=rows.find(r=>r.unitId===variant?.unitId);
          if(variant&&unit&&baseline?.state==="committed"&&baseline.max===variant.maximum){
            const baselineAnswer=(await invoke(page,"answer:get",{...run,unitId:unit.unitId})).answer;
            // A prior variant or manual revision must not be submitted again on resume.
            if(baselineAnswer?.revision!==1){await emit({paper:p.label,stage:"variants-not-replayed",unitId:unit.unitId,revision:baselineAnswer?.revision,pass:false});}
            else {
            const target={...run,unitId:unit.unitId};
            for(const fixture of variant.cases.slice(1)){
              await guard();
              const prior=(await invoke(page,"answer:get",target)).answer;
              const review=await invoke(page,"answer:review",{...target,draftId:null,text:fixture.text});
              const receipt=await invoke(page,"answer:send",{...target,draftId:review.draftId,submissionId:id(),expectedRevision:prior.revision,reviewId:review.reviewId,finalText:fixture.text,formatId:null,proceedWrong:true});
              const saved=(await invoke(page,"answer:get",target)).answer;
              assert.equal(saved.revision,receipt.revision);
              grades=await longCall(page,"grading:retry",target,guard,180000);
              const row=grades.rows.find(r=>r.unitId===unit.unitId);
              await emit({paper:p.label,stage:"grade-variant",unitId:unit.unitId,expected:fixture.expected,awarded:row?.grade?.finalMarks??null,state:row?.state??null,pass:row?.state==="committed"&&row.grade?.finalMarks===fixture.expected});
            }
            committed=grades.rows.filter(r=>r.state==="committed").length;
            }
          }else await emit({paper:p.label,stage:"grade-variant",unitId:variant?.unitId??null,code:"independent_fixture_not_admitted",pass:false});
        }
        await guard();
        // Reopen to verify committed answers and grades, not just in-memory state.
        await close(page);opened=false;await open(page,p);opened=true;
        const reopened=await eventually(async()=>{const r=await call(page,"grading:state",run);return r?.ok?r.value:null;},"reopened grading ready",30000);
        const answers=await invoke(page,"answer:listAnswered",run);
        const persisted=reopened.rows.filter(r=>r.state==="committed").length;
        await emit({paper:p.label,stage:"reopen",answers:answers.length,grades:persisted,pass:answers.length===expected.size&&persisted===committed});
      }catch(e){
        await halt(page,p,runId);
        await emit({paper:p.label,stage:"blocker",code:safeMessage(e),pass:false});
        // Never continue after a provider, uncertain dispatch, or runner failure.
        throw e;
      }finally{
        if(opened)await close(page).catch(()=>{});
      }
    }
  });
}

try{
  if(live||probe)await existingProfile();else await viewer();
}catch(e){report.blocker=String(e.message).slice(0,180);process.exitCode=1;}
finally{report.finished=true;report.finishedAt=new Date().toISOString();await save();console.log("Report:",reportPath);}
if(report.results.some(r=>!r.pass))process.exitCode=1;
