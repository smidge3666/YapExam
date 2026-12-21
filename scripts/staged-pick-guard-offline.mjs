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
    settings:{schemaId:"general",roleOverrides:{},customModels:[]},
  }));
  const trace = join(profile,"pick-trace"), gate=join(profile,"hold-pick"), entry = await loopbackMainEntry(profile);
  await writeFile(trace,"");
  const main=await readFile(entry,"utf8");
  await writeFile(entry,`import {dialog,ipcMain} from "electron";import {appendFileSync,existsSync} from "node:fs";
    dialog.showOpenDialog=async()=>{ while(existsSync(${JSON.stringify(gate)}))await new Promise(r=>setTimeout(r,20)); return {canceled:false,filePaths:[${JSON.stringify(resolve("fixtures/40-text.pdf"))}]}; };
    const register=ipcMain.handle.bind(ipcMain);
    ipcMain.handle=(channel,fn)=>register(channel,async(event,request)=>{
      if(channel==="session:saveCoverInk" && existsSync(${JSON.stringify(trace+"-fail")})) return {ok:false,error:{code:"E_INTERNAL",message:"Offline save failed"}};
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
    const checkActions = async (modal, count) => {
      const css=await readFile("src/app/renderer/ui/mobile.css","utf8");
      for (const [width,height,mobile] of [[800,600,false],[940,600,false],[1024,540,false],[1440,900,false],[1920,1080,false],
        [320,568,true],[360,640,true],[640,360,true],[844,390,true],[960,600,true],[1024,768,true]]) {
        await send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile});
        if (mobile && width===320) await ev(`(()=>{document.documentElement.dataset.mobile="true";const s=document.createElement("style");
          s.id="qa-viewport";s.textContent=${JSON.stringify(css)};document.head.append(s);return true;})()`);
        const actions=await ev(`[...document.querySelectorAll('${modal} .modal-actions button, ${modal} .section-head .link-button')].map(b=>{
          b.scrollIntoView({block:"nearest"});
          const r=b.getBoundingClientRect();return {visible:r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight&&
            b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),w:r.width,h:r.height};
        })`);
        assert.equal(actions.length,count);
        assert.ok(actions.every(a=>a.visible&&(!mobile||a.w>=44&&a.h>=44)),JSON.stringify({width,height,actions}));
        console.log("PASS "+modal+" at "+width+"×"+height);
      }
      await ev('delete document.documentElement.dataset.mobile;document.querySelector("#qa-viewport").remove();true');
      await send("Emulation.clearDeviceMetricsOverride");
    };
    const importDialog = "dialog.paper-operation-modal[open]";
    await poll("!!document.querySelector('.home-new-session-tile')","Home import tile");
    await ev("document.querySelector('.home-new-session-tile').click()");
    await poll(`!!document.querySelector('${importDialog} .pdf-slot')`,"paired import dialog");
    await checkActions(importDialog,3);
    const pick = () => ev(`document.querySelector('${importDialog} .pdf-slot').click()`);
    await pick(); await eventually(async()=> (await dump()).length===1,"initial pick");
    await poll(`document.querySelector('${importDialog} input').value==="40-text"`, "default session name");
    await ev(`(() => {
      const form = document.querySelector('${importDialog} form');
      form.querySelector('input').select();
      const type = form.querySelector('label select');
      type.value = "objective";
      type.dispatchEvent(new Event("change", {bubbles:true}));
    })()`);
    await send("Input.insertText",{text:"Custom session"});
    const addSubject = () => ev(`document.querySelector('${importDialog} .link-button').click()`);
    const subjectDialog = "dialog.small-modal[open]";
    await addSubject();
    await poll(`document.activeElement.matches('${subjectDialog} input')`, "new subject focused");
    await ev(`document.querySelector('${subjectDialog} .secondary-button').click()`);
    assert.equal(await ev(`document.querySelector('${importDialog} select').value`),address.subjectId);
    await addSubject();
    await poll(`document.activeElement.matches('${subjectDialog} input')`, "new subject reopened");
    await send("Input.insertText",{text:"New import subject"});
    await ev(`document.querySelector('${subjectDialog} .primary-button').click()`);
    await poll(`!document.querySelector('${subjectDialog}') && document.querySelector('${importDialog} select').selectedOptions[0]?.textContent==="New import subject"`, "new subject selected in import");
    assert.ok(await ev(`document.querySelector('${importDialog} input').value==="Custom session" &&
      document.querySelector('${importDialog} label select').value==="objective" &&
      document.querySelector('${importDialog} .pdf-slot.chosen').textContent.includes("40-text.pdf")`));
    assert.equal((await dump()).length,1);
    console.log("PASS subject creation retains the custom name, paper type and pending PDF, Cancel keeps the original subject");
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
    const replace = ".analysis-slot:first-child .secondary-button";
    const escape = async () => {
      for (const type of ["keyDown","keyUp"]) await send("Input.dispatchKeyEvent",{type,key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
    };
    const cancelGuard = async (selector, key) => {
      await ev(`document.querySelector('${replace}').click()`);
      await poll(`!!document.querySelector('${selector}')`, selector);
      if (!key) await checkActions(selector,selector.includes("departure") ? 3 : 2);
      if (key) await escape();
      else await ev(`document.querySelector('${selector} [data-mobile-back]').click()`);
      await poll(`!document.querySelector('${selector}')`, "guard dismissed");
      await eventually(async()=> (await dump()).length===2,"guard released pick");
      const [pick,discard]=await dump();
      assert.equal(pick.channel,"session:pickPdf");
      assert.deepEqual(discard,{channel:"session:discardPdfPick",token:pick.token});
      await writeFile(trace,"");
    };
    await writeFile(trace+"-fail","hold");
    await ev("document.querySelector('.question-pane .write-mode').click()");
    await poll("!!document.querySelector('.pdf-writing-toolbar')","cover toolbar");
    const point = await ev(`(() => {
      const r=document.querySelector('.question-pane .pdf-page').getBoundingClientRect();
      return {x:r.left+r.width*.25,y:r.top+r.height*.48};
    })()`);
    for(const type of ["mousePressed","mouseReleased"]) await send("Input.dispatchMouseEvent",{type,...point,button:"left",buttons:type==="mousePressed"?1:0,clickCount:1});
    await poll("!!document.querySelector('.banner.error button')","failed cover autosave");
    for (const key of [false,true]) await cancelGuard(".draft-departure-dialog",key);
    await rm(trace+"-fail");
    await ev("document.querySelector('.banner.error button').click()");
    await poll("!document.querySelector('.banner.error button')","saved cover");
    await ev("document.querySelector('.question-pane .write-mode').click()");
    for (const key of [false,true]) await cancelGuard(importDialog,key);
    console.log("PASS failed flush and cover confirmation Back controls and Escape discard picks");
    await ev("document.querySelector('.pdf-overlay-box').click()");
    await poll("!!document.querySelector('.answer-editor textarea:not([readonly])')","editable answer");
    await ev("document.querySelector('.answer-editor textarea').focus()");
    await send("Input.insertText",{text:"Synthetic unsaved answer"});

    for (const key of [false,true]) await cancelGuard(modal,key);
    console.log("PASS draft confirmation Cancel and Escape release picks without replacing the working PDF");
    await writeFile(gate,"hold");
    await ev(`document.querySelector('${replace}').click()`);
    await ev("document.querySelector('.page-bar-actions > .secondary-button').click()");
    await poll("!document.querySelector('.question-paper-page')","paper closed with pending picker");
    await rm(gate);
    await eventually(async()=> (await dump()).length===2,"late slot picker discarded");
    const [picked,discarded]=await dump();
    assert.deepEqual(discarded,{channel:"session:discardPdfPick",token:picked.token});
    console.log("PASS pending replacement released after leaving paper");
  } finally { page.close(); }
});
