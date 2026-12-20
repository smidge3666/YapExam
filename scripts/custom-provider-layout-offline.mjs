// No credentials or providers: inject a rejected save in a disposable Electron profile.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { withTestElectron, freePort, connectTestPage } from "./test-electron.mjs";
import { loopbackMainEntry, pageHelpers } from "./smoke/harness.mjs";

await withTestElectron("yapexam-provider-layout-", async (profile, launch) => {
  const entry = await loopbackMainEntry(profile);
  const main = await readFile(entry, "utf8");
  await writeFile(entry, `import { ipcMain } from "electron";
    const register = ipcMain.handle.bind(ipcMain);
    ipcMain.handle = (channel, handler) => register(channel, channel === "provider:save"
      ? (...args) => { if (args[1]?.apiKey) throw Error("Unexpected fixture key");
          return {ok:false,error:{code:"E_INTERNAL",message:"Synthetic save failure",detail:null,retryable:true}}; }
      : handler);
    ${main}`);
  const port = await freePort();
  const page = await connectTestPage(port, launch(port, "ignore", entry, ["--password-store=basic"]));
  const { evaluate: ev, send, poll } = pageHelpers(page);
  const form = ".provider-form[open]";
  const click = async sel => { await poll(`!!document.querySelector(${JSON.stringify(sel)})`,sel); await ev(`document.querySelector(${JSON.stringify(sel)}).click()`); };
  const fill = async (sel,value) => {
    await ev(`document.querySelector(${JSON.stringify(sel)}).focus()`);
    await send("Input.insertText",{text:value});
  };
  const css = (await Promise.all(["mobile.css","mobile-pdf-controls.css","mobile-session-panels.css"].map(f => readFile("src/app/renderer/ui/"+f,"utf8")))).join("\n");
  await send("Page.enable");
  try {
    for (const [width,height,mobile] of [[800,600,false],[940,600,false],[1024,540,false],[1440,900,false],[1920,1080,false],
      [320,568,true],[360,640,true],[640,360,true],[844,390,true],[960,600,true],[1024,768,true]]) {
      if (mobile && width === 320) await send("Page.addScriptToEvaluateOnNewDocument",{source:`
        document.addEventListener("readystatechange",()=>{ if(document.readyState!=="interactive")return;
          document.documentElement.dataset.mobile="true"; const e=document.createElement("style");
          e.textContent=${JSON.stringify(css)}; document.head.append(e); });
      `});
      await send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile});
      await send("Page.reload");
      await click('button[title="Settings"]');
      await poll("[...document.querySelectorAll('.settings-nav button')].some(b=>b.textContent.startsWith('Providers'))","Providers tab");
      await ev("[...document.querySelectorAll('.settings-nav button')].find(b=>b.textContent.startsWith('Providers')).click()");
      if (mobile) {
        await poll("!!document.querySelector('.deepgram-form input[type=password]')", "speech credentials");
        const stacked = await ev(`(() => {
          const form = document.querySelector('.deepgram-form');
          const input = form.querySelector('input');
          const button = form.querySelector('button');
          return input.offsetHeight >= (innerWidth < 960 ? 44 : 34) && button.offsetHeight >= 44 && input.getBoundingClientRect().bottom <= button.getBoundingClientRect().top &&
            input.offsetWidth >= form.clientWidth - 2 && button.offsetWidth >= form.clientWidth - 2;
        })()`);
        assert.ok(stacked, "full-width speech controls at " + width);
      }
      await click(".provider-add-menu > button"); await click(".provider-add-options button:last-child");
      await poll(`!!document.querySelector('${form}')`,"custom-provider dialog");
      const features = await ev(`(() => {
        const d=document.querySelector('${form}'),key=d.querySelector('input[type=password]'), show=e=>{
          e.scrollIntoView({block:"nearest"}); const r=e.getBoundingClientRect();
          return r.width>0 && r.top>=0 && r.bottom<=innerHeight && r.right<=innerWidth+1 &&
            e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        };
        return {key:show(key),keyHeight:key.getBoundingClientRect().height,footer:show(d.querySelector('.modal-actions .primary-button'))};
      })()`);
      assert.ok(features.key && features.footer && (!mobile || features.keyHeight >= 44), JSON.stringify({width,height,features}));
      await fill(form+' input[placeholder="e.g. OpenRouter"]',"Offline fixture");
      await fill(form+' input[placeholder="https://api.example.com/v1"]',"https://example.invalid/v1");
      for (let i=1;i<=5;i++) {
        await fill(form+' input[placeholder="model-id"]',"fixture-model-"+i);
        await ev(`[...document.querySelectorAll('${form} button')].find(b=>b.textContent==='Add').click()`);
      }
      if (mobile && width === 640) await ev('document.documentElement.style.setProperty("--mobile-keyboard-inset","100px")');
      await click(form+" .modal-actions .primary-button");
      await poll(`document.querySelector('${form} .status-line')?.textContent==='Synthetic save failure'`,"inline rejected-save copy");
      await ev(`Promise.all(document.querySelector('${form}').getAnimations().map(a => a.finished)).then(() => true)`);
      if (mobile) {
        const scroll = await ev(`(() => {
          const dialog = document.querySelector('${form}');
          const body = dialog.querySelector('.panel-body');
          const list = body.querySelector('.provider-model-list');
          const header = dialog.querySelector('.modal-header');
          const footer = dialog.querySelector('.modal-actions');
          const top = el => el.getBoundingClientRect().top;
          const fixed = [top(header), top(footer)];
          body.scrollTop = 0;
          list.scrollTop = list.scrollHeight;
          body.scrollTop = body.scrollHeight;
          return {
            bounded: list.clientHeight <= Math.min(innerHeight * .32, 260) + 1 && list.scrollTop > 0,
            contained: getComputedStyle(list).overscrollBehaviorY === "contain",
            independent: body.scrollTop > 0 && top(header) === fixed[0] && top(footer) === fixed[1]
          };
        })()`);
        assert.deepEqual(scroll, { bounded: true, contained: true, independent: true }, "scroll boundaries at " + width);
      }
      const after = await ev(`(() => {
        const d=document.querySelector('${form}'),status=d.querySelector('.status-line'),body=d.querySelector('.panel-body');
        const footer=d.querySelector('.modal-actions .primary-button');
        status.scrollIntoView({block:"nearest"});
        const s=status.getBoundingClientRect(),r=footer.getBoundingClientRect();
        const visibleBottom=innerHeight-parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--mobile-keyboard-inset")||"0");
        const targets=[...d.querySelectorAll('input:not([type=checkbox]),button')].filter(el=>el.getClientRects().length).map(el=>{
          const {width,height}=el.getBoundingClientRect();
          return [el.tagName,el.className,width,height];
        }).filter(([, ,w,h])=>w<44||h<44);
        return {targets,bounded:r.bottom<=visibleBottom+1,status:s.top>=0 && s.bottom<=innerHeight && status.contains(document.elementFromPoint(s.x+s.width/2,s.y+s.height/2)),
          footer:footer.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),
          target:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.outerHTML.slice(0,220), rect:r.toJSON(), dialog:d.getBoundingClientRect().toJSON(), models:d.querySelectorAll('.provider-model-list .line-row').length,
          overflow:body.scrollWidth>body.clientWidth+1, footHeight:r.height};
      })()`);
      assert.ok(after.status && after.footer && after.models===5 && !after.overflow && (!mobile || (after.bounded && after.targets.length===0)), JSON.stringify({width,height,after}));
      console.log("PASS Custom Provider scroll, input, error and footer " + width + "×" + height);
    }
  } finally { page.close(); }
});
