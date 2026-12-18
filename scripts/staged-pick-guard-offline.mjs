// Open a real focused paper and prove a draft-confirmation dismissal abandons
// the opaque pick before session:setPdf can get anywhere near the working PDF.
import assert from "node:assert/strict";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { loopbackMainEntry, pageHelpers, seedVoicePaper, voiceFixturePdf } from "./smoke/harness.mjs";
import { connectTestPage, eventually, freePort, withTestElectron } from "./test-electron.mjs";

await withTestElectron("yapexam-pick-guard-", async (profile, launch) => {
  const address = { subjectId: "6".repeat(32), sessionId: "7".repeat(32), runId: "offline-pick-guard", unitId: "1(a)" };
  await seedVoicePaper(profile, address, voiceFixturePdf(), "Guard paper");
  await writeFile(join(profile, "subjects", address.subjectId, "subject.json"), JSON.stringify({
    version:1, id:address.subjectId, name:"Guard subject",createdAt:new Date().toISOString(),sessionCount:1,
    settings:{schemaId:"spm-science-en",roleOverrides:{},customModels:[]},
  }));
  const trace = join(profile,"pick-trace"), gate=join(profile,"hold-pick"), entry = await loopbackMainEntry(profile);
  await writeFile(trace,"");
  const main=await readFile(entry,"utf8");
  await writeFile(entry,`import {dialog,ipcMain} from "electron";import {appendFileSync,existsSync} from "node:fs";
    dialog.showOpenDialog=async()=>{ while(existsSync(${JSON.stringify(gate)}))await new Promise(r=>setTimeout(r,20)); return {canceled:false,filePaths:[${JSON.stringify(resolve("fixtures/40-text.pdf"))}]}; };
    const register=ipcMain.handle.bind(ipcMain);
    ipcMain.handle=(channel,fn)=>register(channel,async(event,request)=>{
      const result=await fn(event,request);
      const token=channel==="session:pickPdf" ? result?.value?.selectionId : request?.selectionId;
      if(token) appendFileSync(${JSON.stringify(trace)},JSON.stringify({channel,token})+"\\n");
      return result;
    });${main}`);
  const port=await freePort(),page=await connectTestPage(port,launch(port,"ignore",entry,["--password-store=basic"]));
  const {evaluate:ev,send,poll,openPaper}=pageHelpers(page);
  const modal=".draft-invalidate-dialog";
  try {
    const dump=async()=> (await readFile(trace,"utf8")).trim().split("\n").filter(Boolean).map(JSON.parse);
    const importDialog = "dialog.paper-operation-modal[open]";
    await poll("!!document.querySelector('.home-new-session-tile')","Home import tile");
    await ev("document.querySelector('.home-new-session-tile').click()");
    await poll(`!!document.querySelector('${importDialog} .pdf-slot')`,"paired import dialog");
    const pick = () => ev(`document.querySelector('${importDialog} .pdf-slot').click()`);
    await pick(); await eventually(async()=> (await dump()).length===1,"initial pick");
    await pick(); await eventually(async()=> (await dump()).length===3,"superseded pick released");
    await ev(`document.querySelector('${importDialog} .modal-actions .secondary-button').click()`);
    await eventually(async()=> (await dump()).length===4,"cancel releases selected pick");
    assert.deepEqual((await dump()).filter(e=>e.channel==="session:pickPdf").map(e=>e.token),
      (await dump()).filter(e=>e.channel==="session:discardPdfPick").map(e=>e.token));
    await ev("document.querySelector('.home-new-session-tile').click()");
    await poll(`!!document.querySelector('${importDialog} .pdf-slot')`,"reopened import dialog");
    await writeFile(gate,"hold");
    await pick();
    await ev(`document.querySelector('${importDialog} .modal-actions .secondary-button').click()`);
    await poll(`!document.querySelector('${importDialog}')`,"origin dialog unmounted while picker is open");
    await rm(gate);
    await eventually(async()=> (await dump()).length===6,"late pick released after unmount");
    const late=(await dump()).slice(-2);
    assert.equal(late[0].token,late[1].token);
    await writeFile(trace,"");
    console.log("PASS actual import supersede, Cancel and unmount with a held picker abandon only the unused tokens");
    await openPaper("Guard paper");
    await poll("!!document.querySelector('.pdf-overlay-box')","existing question");
    await ev("document.querySelector('.pdf-overlay-box').click()");
    await poll("!!document.querySelector('.answer-editor textarea:not([readonly])')","editable answer");
    await ev("document.querySelector('.answer-editor textarea').focus()");
    await send("Input.insertText",{text:"Synthetic unsaved answer"});

    for(const [index, cancel] of ["button","Escape"].entries()) {
      await ev("document.querySelector('.analysis-slot:first-child .secondary-button').click()");
      await poll(`!!document.querySelector('${modal}')`,"draft invalidation must ask before replacing");
      if (index === 0) {
        const css=await readFile("src/app/renderer/ui/mobile.css","utf8");
        for (const [width,height,mobile] of [[940,600,false],[1024,540,false],[1440,900,false],[1920,1080,false],
          [320,568,true],[360,640,true],[640,360,true],[844,390,true],[960,600,true],[1024,768,true]]) {
          await send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile});
          if (mobile && width===320) await ev(`(()=>{document.documentElement.dataset.mobile="true";const s=document.createElement("style");
            s.id="qa-viewport";s.textContent=${JSON.stringify(css)};document.head.append(s);return true;})()`);
          const actions=await ev(`[...document.querySelectorAll('${modal} .modal-actions button')].map(b=>{
            const r=b.getBoundingClientRect();return {visible:r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight&&
              b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),w:r.width,h:r.height};
          })`);
          assert.equal(actions.length,2);
          assert.ok(actions.every(a=>a.visible&&(!mobile||a.w>=44&&a.h>=44)),JSON.stringify({width,height,actions}));
          console.log("PASS draft replacement confirmation at "+width+"×"+height);
        }
        await ev('delete document.documentElement.dataset.mobile;document.querySelector("#qa-viewport").remove();true');
        await send("Emulation.clearDeviceMetricsOverride");
      }
      if(cancel==="button") await ev(`document.querySelector('${modal} [data-mobile-back]').click()`);
      else {
        await send("Input.dispatchKeyEvent",{type:"keyDown",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
        await send("Input.dispatchKeyEvent",{type:"keyUp",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
      }
      await poll(`!document.querySelector('${modal}')`,"draft confirmation dismissed");
      await eventually(async()=> (await dump()).filter(x=>x.channel==="session:discardPdfPick").length===index+1,"abandoned pick discarded");
      const events=await dump(), picks=events.filter(x=>x.channel==="session:pickPdf"), discards=events.filter(x=>x.channel==="session:discardPdfPick");
      assert.deepEqual(picks.map(x=>x.token),discards.map(x=>x.token));
      assert.ok(!events.some(x=>x.channel==="session:setPdf"));
    }
    console.log("PASS actual draft confirmation Cancel and Escape release their picks without replacing the working PDF");
  } finally { page.close(); }
});
