// Exercise real notification markup with a deliberately long printed label.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { withTestElectron, freePort, connectTestPage } from "./test-electron.mjs";
import { join } from "node:path";
import { loopbackMainEntry, pageHelpers, seedVoicePaper, voiceFixturePdf } from "./smoke/harness.mjs";

await withTestElectron("yapexam-grade-notice-layout-", async (profile, launch) => {
  const address = {subjectId:"a".repeat(32),sessionId:"b".repeat(32),runId:"offline-review",unitId:"1(a)"};
  await seedVoicePaper(profile,address,voiceFixturePdf(),"Review paper");
  await writeFile(join(profile,"subjects",address.subjectId,"subject.json"),JSON.stringify({
    version:1,id:address.subjectId,name:"Review subject",createdAt:new Date().toISOString(),sessionCount:1,
    settings:{schemaId:"spm-science-en",roleOverrides:{},customModels:[]},
  }));
  const entry = await loopbackMainEntry(profile);
  const main = await readFile(entry, "utf8");
  await writeFile(entry, `import { ipcMain } from "electron";
    const register=ipcMain.handle.bind(ipcMain);
    ipcMain.handle=(channel,handler)=>register(channel,(event,...args)=>{
      if(channel==="grading:state") return {ok:true,value:{running:false,rows:[
        {unitId:"1(a)",revision:1,state:"ungraded",code:"E_GRADE_REVIEW",grade:null}
      ]}};
      if(channel==="window:minimize") {
        event.sender.send("notify:push",{id:String(Date.now()),createdAt:new Date().toISOString(),
          severity:"warning", title:"Grading incomplete: "+ "PrintedQuestion".repeat(20),
          message:"Your answer is saved. No unique, verified answer key for this question. Open “View / fix answer scheme” to check the key.",action:null,count:1});
        return {ok:true};
      }
      return handler(event,...args);
    });${main}`);
  const port = await freePort();
  const page = await connectTestPage(port, launch(port, "ignore", entry, ["--password-store=basic"]));
  const { evaluate: ev, send, poll, openPaper } = pageHelpers(page);
  const css = (await Promise.all(["mobile.css","mobile-pdf-controls.css","mobile-session-panels.css"].map(f=>readFile("src/app/renderer/ui/"+f,"utf8")))).join("\n");
  await send("Page.enable");
  try {
    for(const [width,height,mobile] of [[800,600,false],[940,600,false],[1024,540,false],[1440,900,false],[1920,1080,false],
      [320,568,true],[360,640,true],[640,360,true],[844,390,true],[960,600,true],[1024,768,true]]) {
      if (mobile && width === 320) await send("Page.addScriptToEvaluateOnNewDocument",{source:`
        document.addEventListener("readystatechange",()=>{if(document.readyState!=="interactive")return;
          document.documentElement.dataset.mobile="true";
          const style=document.createElement("style");style.textContent=${JSON.stringify(css)};document.head.append(style);});`
      });
      await send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile});
      await send("Page.reload");
      await poll("!!document.querySelector('.toasts') && !!window.harness", "toast subscriber");
      await ev("window.harness['window:minimize'](undefined)");
      await poll("!!document.querySelector('.toast.warning')","warning shown");
      const hit = await ev(`(()=>{
        const toast=document.querySelector('.toast.warning'), text=toast.querySelector('.toast-text strong');
        const button=toast.querySelector('button'), b=button.getBoundingClientRect(), t=toast.getBoundingClientRect();
        return { x:b.x+b.width/2,y:b.y+b.height/2, width:b.width,height:b.height,
          fits:t.left>=0 && t.right<=innerWidth && t.bottom<=innerHeight && text.scrollWidth<=text.clientWidth+1,
          reached:button.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)) };
      })()`);
      assert.ok(hit.fits && hit.reached && (!mobile || hit.width >= 44 && hit.height >= 44),JSON.stringify({width,height,hit}));
      await ev("document.querySelector('.toast.warning button').click()");
      await poll("!document.querySelector('.toast.warning')","warning dismisses");
      await openPaper("Review paper");
      await poll("!!document.querySelector('.pdf-overlay-box')","analyzed question");
      await ev("document.querySelector('#session-tab-grading').click()");
      const checkCopy = async selector => {
        await poll(`document.querySelector('${selector}')?.textContent.includes('A reliable score could not be determined')`,selector);
        await ev("new Promise(r=>setTimeout(r,400))");
        const copy = await ev(`(() => {
          const e=document.querySelector('${selector}');
          e.scrollIntoView({block:"center"});
          const r=e.getBoundingClientRect();
          return {rect:r.toJSON(),fits:e.scrollWidth<=e.clientWidth+1 && r.top>=0 && r.bottom<=innerHeight &&
            r.left>=0 && r.right<=innerWidth+1 && [r.top+3,r.bottom-3].every(y=>e.contains(document.elementFromPoint(r.left+r.width/2,y)))};
        })()`);
        assert.ok(copy.fits,JSON.stringify({width,height,selector,copy}));
      };
      await checkCopy('.grading-failure span:last-of-type');
      await ev("document.querySelector('.paper-panel-close, .paper-controls-toggle[aria-expanded=true]')?.click()");
      await ev("document.querySelector('.pdf-overlay-box').click()");
      await checkCopy('.answer-panel .answer-allocation[role=status]');
      console.log("PASS wrapped notice, dismiss control, grading and composer review " + width + "×" + height);
    }
  } finally { page.close(); }
});
