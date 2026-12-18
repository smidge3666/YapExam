// Exercise real notification markup with a deliberately long printed label.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { withTestElectron, freePort, connectTestPage } from "./test-electron.mjs";
import { loopbackMainEntry, pageHelpers } from "./smoke/harness.mjs";

await withTestElectron("yapexam-grade-notice-layout-", async (profile, launch) => {
  const entry = await loopbackMainEntry(profile);
  const main = await readFile(entry, "utf8");
  await writeFile(entry, `import { ipcMain } from "electron";
    const register=ipcMain.handle.bind(ipcMain);
    ipcMain.handle=(channel,handler)=>register(channel,(event,...args)=>{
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
  const { evaluate: ev, send, poll } = pageHelpers(page);
  const css = await readFile("src/app/renderer/ui/mobile.css","utf8");
  await send("Page.enable");
  try {
    for(const [width,height,mobile] of [[940,600,false],[1024,540,false],[1440,900,false],[1920,1080,false],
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
      console.log("PASS visible wrapped notice and dismiss control " + width + "×" + height);
    }
  } finally { page.close(); }
});
