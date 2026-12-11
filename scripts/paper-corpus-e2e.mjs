// Offline real corpus viewer and guarded Round 3 delegation.
// Never copy credentials, change global routes, or fall back to a paid API.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile, readdir, copyFile, rename } from "node:fs/promises";
import { resolve, join, dirname } from "node:path";
import { randomBytes, createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { withTestElectron, connectTestPage, eventually, freePort, openSessionByName } from "./test-electron.mjs";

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
const quick = args.has("--sample");
if ([...args].some(arg => arg.startsWith("--grade-unit="))) throw Error("Historical grade-unit retry retired; use the guarded round3 runner.");
const output = resolve("tmp/overnight-e2e");
await mkdir(output, {recursive:true, mode:0o700});
const stamp = new Date().toISOString().replace(/[:.]/g,"-");
const reportPath = join(output, stamp + "-viewer" + ".json");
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
const report={startedAt:new Date().toISOString(),mode:"viewer",sample:quick,inventory,pairs:pairs.map(([name,q,s])=>({name,q,s})),unmatched:inventory.filter(f=>!pairedNames.has(f.name)).map(f=>({name:f.name,duplicateOf:inventory.find(g=>g.name!==f.name&&g.sha256===f.sha256)?.name??null})),results:[],blocker:null,finished:false};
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
const boot = async (page) => {
  await eventually(()=>page.evaluate("Boolean(window.harness && document.querySelector('button[title=Settings]'))"),"renderer ready",30000);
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
try{
  await viewer();
}catch(e){report.blocker=String(e.message).slice(0,180);process.exitCode=1;}
finally{report.finished=true;report.finishedAt=new Date().toISOString();await save();console.log("Report:",reportPath);}
if(report.results.some(r=>!r.pass))process.exitCode=1;
