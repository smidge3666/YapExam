// Verify the real PDF import IPC, token binding, copies and persistence for
// the same corpus as the live test. Only the native file picker is a fixture.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { connectTestPage, eventually, freePort, withTestElectron } from "./test-electron.mjs";
const input=process.argv[2];
assert.ok(input,"Pass a corpus report JSON path");
const manifest=JSON.parse(await readFile(input,"utf8"));
const expected=new Map(manifest.inventory.map(f=>[f.name,f]));
const source=name=>{
  assert.equal(basename(name),name);
  assert.ok(expected.has(name));
  return resolve("paper-pdfs",name);
};
const sha=b=>createHash("sha256").update(b).digest("hex");
const queue=manifest.pairs.flatMap(p=>[{slot:"question",path:source(p.q)},{slot:"scheme",path:source(p.s)}]);
const seenUnmatched=new Set();
const unmatched=manifest.unmatched.filter(p=>{const hash=expected.get(p.name)?.sha256;assert.ok(hash);if(seenUnmatched.has(hash))return false;seenUnmatched.add(hash);return true});
for(const f of unmatched)queue.push({slot:/^(SKEMA|TRIAL SPM26)/i.test(f.name)?"scheme":"question",path:source(f.name)});
await withTestElectron("yapexam-corpus-import-",async(profile,launch,stop)=>{
  const root=dirname(profile),entry=join(root,"offline-import.mjs"),witness=join(root,"network-denied");
  await writeFile(witness,"");
  await writeFile(entry,[
    "import {app,dialog,session,shell} from 'electron';",
    "import {appendFileSync} from 'node:fs';",
    "const deny=kind=>{appendFileSync("+JSON.stringify(witness)+",kind+'\\n');throw Error('Offline test: network denied')};",
    "app.commandLine.appendSwitch('disable-background-networking');",
    "app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND');",
    "globalThis.fetch=async()=>deny('fetch');",
    "globalThis.WebSocket=new Proxy(WebSocket,{construct(){return deny('websocket')}});",
    "shell.openExternal=async()=>deny('browser');",
    "void app.whenReady().then(()=>session.defaultSession.webRequest.onBeforeRequest(({url},cb)=>{const cancel=/^(https?|wss?):/.test(url);if(cancel)appendFileSync("+JSON.stringify(witness)+",'chromium\\n');cb({cancel})}));",
    "const queue="+JSON.stringify(queue)+";",
    "dialog.showOpenDialog=async(_window,o)=>{const next=queue.shift();if(!next||o.title!==(next.slot==='question'?'Choose question paper PDF':'Choose answer scheme PDF'))throw Error('Unexpected file dialog');return {canceled:false,filePaths:[next.path]}};",
    "await import("+JSON.stringify(new URL("../out/main/index.mjs",import.meta.url).href)+");"
  ].join("\n"));
  let child,page;
  const start=async()=>{
    const port=await freePort();child=launch(port,"ignore",entry);page=await connectTestPage(port,child);
    await eventually(()=>page.evaluate("Boolean(window.harness&&document.querySelector('button[title=Settings]'))"),"app ready",20000);
  };
  const call=(name,input)=>page.evaluate("window.harness["+JSON.stringify(name)+"]("+JSON.stringify(input)+")");
  const invoke=async(name,input)=>{const r=await call(name,input);assert.ok(r?.ok,name+":"+r?.error?.code);return r.value};
  const close=async()=>{
    await call("window:close").catch(()=>{});page.close();
    await eventually(()=>child.exitCode!==null||child.signalCode!==null,"clean quit",20000);assert.equal(child.exitCode,0);await stop(child);
  };
  try{
    await start();
    const subject=await invoke("subject:create",{name:"Corpus import",settings:{medium:"DLP",schemaId:"spm-science",customModels:[],roleOverrides:{}}});
    const imported=[];
    for(const p of manifest.pairs){
      const q=await invoke("session:pickPdf",{slot:"question"}),s=await invoke("session:pickPdf",{slot:"scheme"});
      assert.equal(q.fileName,p.q);assert.equal(s.fileName,p.s);
      const pdfs=[{slot:"question",selectionId:q.selectionId},{slot:"scheme",selectionId:s.selectionId}];
      const created=await invoke("session:create",{subjectId:subject.id,name:p.name,pdfs});
      const dir=join(profile,"subjects",subject.id,"sessions",created.id);
      for(const [slot,name] of [["question",p.q],["scheme",p.s]]){
        const bytes=await readFile(join(dir,slot+".pdf"));
        assert.equal(sha(bytes),expected.get(name).sha256);
        assert.equal(sha(await readFile(source(name))),expected.get(name).sha256);
        assert.equal(created[slot+"Pdf"].sha256,expected.get(name).sha256);
      }
      const reused=await call("session:create",{subjectId:subject.id,name:"replay",pdfs});assert.equal(reused.ok,false);
      imported.push(created);
      console.log("PASS "+p.name+": actual picker-token import, source and destination SHA-256, token replay refused");
    }
    for(const f of unmatched){
      const slot=/^(SKEMA|TRIAL SPM26)/i.test(f.name)?"scheme":"question";
      const selected=await invoke("session:pickPdf",{slot});
      const rejected=await call("session:create",{subjectId:subject.id,name:"Unpaired "+f.name,pdfs:[{slot,selectionId:selected.selectionId}]});
      assert.equal(rejected.ok,false);
      console.log("PASS unpaired "+f.name+": missing counterpart safely refused");
    }
    await close();await start();
    const persisted=await invoke("session:list",{subjectId:subject.id});
    assert.equal(persisted.length,imported.length);
    for(const expected of imported)assert.ok(persisted.some(s=>s.id===expected.id&&s.questionPdf.sha256===expected.questionPdf.sha256&&s.schemePdf.sha256===expected.schemePdf.sha256));
    assert.equal(await readFile(witness,"utf8"),"");
    console.log("PASS all "+imported.length+" pairs persist across restart; no external requests");
    await close();page=null;
  }finally{page?.close();}
});
