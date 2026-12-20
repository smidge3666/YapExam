// Synthetic two-page paper, real PDF.js geometry and input in a disposable renderer.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { withTestElectron } from "./test-electron.mjs";
import { invoke, loopbackMainEntry, pageHelpers, seedVoicePaper, sleep, voiceFixturePdf, withPage } from "./smoke/harness.mjs";

const mobile = process.argv.includes("--mobile");
await withTestElectron("yapexam-focus-", async (profile, launch) => {
  await withPage(launch, async (page, errors) => {
    const { evaluate, send, poll, openPaper, dispatchKey, clickPoint } = pageHelpers(page);
    const subject = await invoke(evaluate, "subject:create", { name:"Focus", settings:{schemaId:"general", roleOverrides:{}, customModels:[]} });
    const address = { subjectId:subject.id, sessionId:"4".repeat(32), runId:"focus-test", unitId:"1" };
    const units = [[.04,.12,.29,.09],[.04,.28,.28,.09],[.36,.4,.28,.09],[.67,.6,.29,.3],[.05,.88,.9,.1]]
      .map((box,i) => ({ unitId:String(i+1), box, questionText:"Synthetic prompt", questionMarks:1, schemeMaxMarks:null,
        isContinuation:false, figureRefs:[], requiresVisualGrading:false }));
    const pdf = Buffer.from(voiceFixturePdf().toString().replace("480 200","720 900").replace("480 200","480 900"));
    await seedVoicePaper(profile, address, pdf, "Columns", false, { fixturePages:{
      "q:01":{ pageKind:"question", units:units.slice(0,4) }, "q:02":{ pageKind:"question", units:units.slice(4) },
    } });
    const resize = width => send("Emulation.setDeviceMetricsOverride", {width,height:800,deviceScaleFactor:1,mobile});
    await resize(mobile ? 360 : 1440);
    if (mobile) {
      const css = (await Promise.all(["mobile.css", "mobile-pdf-controls.css", "mobile-session-panels.css"].map(name => readFile("src/app/renderer/ui/" + name, "utf8")))).join("\n");
      await send("Emulation.setTouchEmulationEnabled", { enabled: true });
      // Install mobile mode before React mounts the drawer gesture listener.
      await send("Page.enable");
      await send("Page.addScriptToEvaluateOnNewDocument", { source: `
        document.addEventListener("readystatechange", () => {
          if (document.readyState !== "interactive") return;
          document.documentElement.dataset.mobile = "true";
          const style = document.createElement("style");
          style.textContent = ${JSON.stringify(css)};
          document.head.append(style);
        });` });
      await send("Page.reload");
      await poll("document.documentElement?.dataset.mobile === 'true'", "mobile renderer");
    }
    if (!mobile) await send("Page.reload");
    await openPaper("Columns");
    if (mobile) await evaluate("document.querySelector('.paper-panel-close')?.click()");
    await poll("!!document.querySelector('.pdf-overlay-box')", "loaded");
    await sleep(450);
    await evaluate(`window.view = () => {
      const s = document.querySelector(".question-pane .pdf-scroll"), v = s.getBoundingClientRect();
      const b = s.querySelector(".pdf-overlay-box[aria-pressed=true]"), r = b?.getBoundingClientRect();
      const stack = s.querySelector(".pdf-page-stack");
      return { id:b?.dataset.unitId, mode:document.querySelector(".question-pane .pdf-toolbar select").value,
        x:s.scrollLeft, y:s.scrollTop, width:s.clientWidth, scale:b?.closest(".pdf-page").offsetWidth /
          (s.clientWidth - 2*parseFloat(getComputedStyle(stack).paddingLeft)),
        visible:r && r.left>=v.left-1 && r.right<=v.right+1 && r.top>=v.top-1 &&
          r.top<(document.querySelector(".pdf-composer-island")?.getBoundingClientRect().top ?? v.bottom) };
    }; true`);
    const zoom = value => evaluate(`(() => { const el=document.querySelector(".question-pane .pdf-toolbar select");
      el.value="${value}"; el.dispatchEvent(new Event("change",{bubbles:true})); })()`);
    const key = async letter => {
      await evaluate("document.activeElement.blur()");
      for (const type of ["keyDown","keyUp"]) await dispatchKey(type,letter,"Key"+letter.toUpperCase(),letter.toUpperCase().charCodeAt(0));
    };
    const check = async (id, scale) => {
      await sleep(400);
      const v = await evaluate("view()");
      console.log(id,v);
      assert.equal(v.id,String(id));
      assert.ok(v.visible && Math.abs(v.scale-scale)<.02);
      return v;
    };
    await zoom("focus");
    const point = await evaluate(`(() => { const r=document.querySelector(".pdf-overlay-box").getBoundingClientRect();
      return {x:r.left+r.width/2,y:r.top+r.height/2}; })()`);
    await clickPoint(point);
    const a = await check(1,2);
    await key("s");
    const b = await check(2,2);
    assert.equal(a.scale,b.scale);
    await key("s");
    const c = await check(3,2);
    await key("s");
    const d = await check(4,2);
    assert.ok(b.x<c.x && c.x<d.x && b.y<c.y && c.y<d.y);
    await resize(mobile ? 412 : 1200);
    assert.notEqual((await check(4,2)).width,d.width);
    await key("s");
    await check(5,1);
    if (mobile) {
      const touch = (type, dx) => send("Input.dispatchTouchEvent",{type,touchPoints:dx ? [-1,1].map((sign,id)=>({x:200+sign*dx,y:300,id})) : []});
      await touch("touchStart",50);
      await touch("touchMove",70);
      await touch("touchEnd");
    } else {
      await send("Input.dispatchMouseEvent",{type:"mouseWheel",x:500,y:300,deltaY:120,deltaX:0,modifiers:2});
    }
    await poll("view().mode !== 'focus'", "gesture overrides focus");
    await zoom("1");
    await key("s");
    assert.equal(await evaluate("view().mode"),"1");
    if (!mobile) {
      await zoom("2");
      await key("w");
      await key("w");
      await check(3,2);
      await zoom("1");
      await key("w");
      await check(2,1);
    }
    assert.deepEqual(errors,[]);
    console.log("PASS Focus", mobile ? "mobile" : "desktop");
  }, { entry:await loopbackMainEntry(profile) });
});
