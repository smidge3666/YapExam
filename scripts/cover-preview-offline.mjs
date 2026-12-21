// Built Electron acceptance for pre-analysis cover ink and sidebar previews.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile, access } from "node:fs/promises";
import { join } from "node:path";
import { withTestElectron, connectTestPage, eventually, freePort } from "./test-electron.mjs";
import { loopbackMainEntry, pageHelpers } from "./smoke/harness.mjs";

await withTestElectron("yapexam-cover-", async (userData, launch) => {
  const subjectId = "a".repeat(32), sessionId = "b".repeat(32);
  const dir = join(userData, "subjects", subjectId, "sessions", sessionId);
  const pdf = await readFile("fixtures/40-text.pdf");
  const sha256 = createHash("sha256").update(pdf).digest("hex");
  const name = "Cover preview offline";
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "question.pdf"), pdf);
  await writeFile(join(dir, "session.json"), JSON.stringify({
    version: 1, id: sessionId, subjectId, name, createdAt: new Date().toISOString(),
    questionPdf: { fileName: "question.pdf", sha256, bytes: pdf.length }, schemePdf: null,
    pairing: "unknown", pairingNote: null, pageRanges: { question: null, scheme: null },
  }));
  await writeFile(join(userData, "subjects", subjectId, "subject.json"), JSON.stringify({
    version: 1, id: subjectId, name, createdAt: new Date().toISOString(), sessionCount: 1,
    settings: { schemaId: "general", roleOverrides: {}, customModels: [] },
  }));
  const port = await freePort();
  const electron = launch(port, "ignore", await loopbackMainEntry(userData), ["--password-store=basic"]);
  const page = await connectTestPage(port, electron);
  const { evaluate, send, openPaper } = pageHelpers(page);
  const poll = (expr, label) => eventually(() => evaluate("Boolean(" + expr + ")"), label, 20000);
  const imageReady = 'document.querySelector(".session-cover-image")?.naturalWidth > 0';
  try {
    await poll(imageReady, "sidebar renders Page 1 before opening paper");
    const thumb = await readFile(join(dir, "cover-thumb.png"));
    assert.ok(Math.max(thumb.readUInt32BE(16), thumb.readUInt32BE(20)) <= 360);
    assert.equal(await access(join(dir, "analysis-v5.sqlite")).then(() => true, () => false), false);
    console.log("PASS sidebar cached clean Page 1 without opening analysis database");
    await openPaper(name);
    await poll('document.querySelector(".question-pane .write-mode")?.disabled === false && document.querySelector(".question-pane .pdf-page[data-page=\\\"1\\\"] canvas")', "loaded question PDF");
    assert.equal(await evaluate('document.querySelectorAll(".pdf-overlay-box").length'), 0);
    await evaluate('document.querySelector(".sidebar-toggle").click()');
    await poll(imageReady, "sidebar visible");
    const preview = () => readFile(join(dir, "cover-thumb.png"));
    const inverted = 'document.querySelector(".pdf-display-filter-invert input").click()';
    await evaluate(inverted);
    await eventually(async () => {
      const image = await preview();
      return !image.equals(thumb) && JSON.parse(await readFile(join(dir, "cover-thumb.json"), "utf8")).composed;
    }, "filtered thumbnail");
    const darkCorner = `(() => {
      const img = document.querySelector(".session-cover-image");
      if (!img?.naturalWidth) return false;
      const ctx = document.createElement("canvas").getContext("2d");
      ctx.drawImage(img, 0, 0);
      return ctx.getImageData(2, 2, 1, 1).data[0] < 20;
    })()`;
    await poll(darkCorner, "inverted preview pixels");
    const filtered = await preview();
    await evaluate('document.querySelector(".question-pane .write-mode").click()');
    await poll('document.querySelector(".pdf-writing-toolbar")', "cover toolbar");
    const drawOnPage = async (pageNumber, fraction) => {
      const point = await evaluate(`(() => {
        const page=document.querySelector('.question-pane .pdf-page[data-page="${pageNumber}"]');
        const r=page.getBoundingClientRect();
        return {x:r.left+r.width*${fraction},y:r.top+r.height*.18};
      })()`);
      await send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", buttons: 1, clickCount: 1, ...point });
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", button: "left", buttons: 1, x: point.x+35, y: point.y+25 });
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", buttons: 0, clickCount: 1, x: point.x+35, y: point.y+25 });
    };
    await drawOnPage(1, .35);
    await poll('document.querySelector(".question-pane .pdf-handwriting-ink path")', "live cover ink");
    await eventually(async () => {
      try { return JSON.parse(await readFile(join(dir, "cover-ink.json"), "utf8")).strokes.length === 1; } catch { return false; }
    }, "cover autosave");
    assert.deepEqual(await readFile(join(dir, "question.pdf")), pdf);
    await eventually(async () => !(await preview()).equals(filtered), "ink baked into thumbnail");
    await poll(imageReady + ' && !document.querySelector(".session-cover-ink")', "composed sidebar preview without duplicate ink");
    const drawn = await preview();
    await evaluate(`document.querySelector('.question-pane .pdf-page[data-page="2"]').scrollIntoView()`);
    await poll('document.querySelector(".question-pane .pdf-page-indicator").textContent.startsWith("2/")', "second page");
    await eventually(async () => !(await preview()).equals(drawn), "second page replaces cover");
    await poll(darkCorner, "second page still inverted");
    const beforeSecondStroke = await preview();
    await drawOnPage(2, .55);
    await poll(`document.querySelector('.question-pane .pdf-page[data-page="2"] .pdf-handwriting-ink path')`, "live Page 2 ink");
    await eventually(async () => !(await preview()).equals(beforeSecondStroke), "Page 2 ink baked into its preview");
    await evaluate('document.querySelector(".question-pane .pdf-scroll").scrollTop = 0');
    await eventually(async () => (await preview()).equals(drawn), "Page 1 preview excludes Page 2 ink");
    await evaluate(`document.querySelector('.pdf-writing-toolbar [aria-keyshortcuts="Control+Z"]').click()`);
    await eventually(async () => JSON.parse(await readFile(join(dir, "cover-ink.json"), "utf8")).strokes.length === 1, "undo Page 2 stroke");
    await evaluate(inverted);
    console.log("PASS filtered previews with independent Page 1 and Page 2 ink, autosave and unchanged clean PDF");
    for (const [width,height] of [[800,600],[1024,540],[1440,900],[1920,1080]]) {
      await send("Emulation.setDeviceMetricsOverride", {width,height,deviceScaleFactor:1,mobile:false});
      await evaluate("new Promise(r=>setTimeout(r,300))");
      const point = await evaluate(`(() => {
        const scroll=document.querySelector('.question-pane .pdf-scroll');
        scroll.scrollTop=0;
        const page=scroll.querySelector('.pdf-page-inner');
        const r=page.getBoundingClientRect();
        return {x:Math.round(r.x+r.width*.2),y:Math.round(r.top+70),action:getComputedStyle(page).touchAction};
      })()`);
      assert.equal(point.action,"auto");
      await send("Input.dispatchMouseEvent",{type:"mouseWheel",x:point.x,y:point.y,deltaX:0,deltaY:100});
      await poll("document.querySelector('.question-pane .pdf-scroll').scrollTop>0","desktop wheel scroll at "+width);
    }
    const css = (await Promise.all(["mobile.css", "mobile-pdf-controls.css", "mobile-session-panels.css"].map(file => readFile("src/app/renderer/ui/" + file, "utf8")))).join("\n");
    await send("Emulation.setDeviceMetricsOverride", { width: 320, height: 568, deviceScaleFactor: 1, mobile: true });
    await send("Emulation.setTouchEmulationEnabled", { enabled: true });
    await send("Page.enable");
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `
      document.addEventListener("readystatechange", () => {
        if (document.readyState !== "interactive") return;
        document.documentElement.dataset.mobile = "true";
        const style = document.createElement("style"); style.textContent = ${JSON.stringify(css)}; document.head.append(style);
      });` });
    await send("Page.reload");
    await openPaper(name);
    const coverPage = `.question-pane .pdf-page[data-page="1"]`;
    await poll(`document.querySelector(${JSON.stringify(coverPage + " canvas")})`, "mobile cover is rendered");
    await evaluate('document.querySelector(".paper-panel-close")?.click()');
    await evaluate('document.querySelector(".question-pane .write-mode").click()');
    const finger = 'button[aria-label="Finger draw"]';
    const setFinger = enabled => poll(`document.querySelector(${JSON.stringify(finger)})?.getAttribute("aria-pressed") === "${enabled}"`, "finger setting " + enabled);
    await setFinger(false);
    const startPoint = () => evaluate(`(() => {
      const r = document.querySelector(${JSON.stringify(coverPage)}).getBoundingClientRect();
      return { x: Math.round(r.left + r.width * .4), y: Math.round(r.top + r.height * .25), id: 1 };
    })()`);
    const touch = (type, touchPoints) => send("Input.dispatchTouchEvent", { type, touchPoints });
    const stroke = async () => {
      const p = await startPoint();
      await touch("touchStart", [p]);
      await touch("touchMove", [{ ...p, x: p.x + 18, y: p.y + 35 }]);
      await touch("touchEnd", []);
    };
    const inkCount = async () => JSON.parse(await readFile(join(dir, "cover-ink.json"), "utf8")).strokes.length;
    await stroke();
    assert.equal(await inkCount(), 1, "ordinary touch with Finger draw off does not add ink");
    await evaluate(`document.querySelector(${JSON.stringify(finger)}).click(); document.querySelector(".question-pane .pdf-scroll").scrollTop = 0`);
    await setFinger(true);
    await stroke();
    await eventually(async () => (await inkCount()) === 2, "opt-in finger stroke persists on cover");
    const p = await startPoint(), q = { ...p, id: 2, x: p.x + 30 };
    const width = () => evaluate(`document.querySelector(${JSON.stringify(coverPage)}).clientWidth`);
    const beforePinch = await width();
    await touch("touchStart", [p]);
    await touch("touchMove", [{ ...p, x: p.x - 8 }]);
    await touch("touchStart", [p, q]);
    await touch("touchMove", [{ ...p, x: p.x - 24 }, { ...q, x: q.x + 42 }]);
    await touch("touchEnd", []);
    await eventually(async () => (await width()) > beforePinch, "cover pinch still zooms");
    await send("Page.reload");
    await openPaper(name);
    await poll('document.querySelectorAll(".question-pane .pdf-handwriting-ink path").length === 2', "two saved strokes after reopen, not the unfinished pinch stroke");
    assert.equal(await inkCount(), 2);
    console.log("PASS mobile cover finger opt-in, pinch rollback and persisted strokes at 320px");
    for (const [width,height] of [[320,568],[360,640],[640,360],[844,390],[960,600],[1024,768]]) {
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true });
      await send("Page.reload"); await openPaper(name);
      await poll(`document.querySelector(${JSON.stringify(coverPage + " canvas")})`, "cover canvas");
      await evaluate('document.querySelector(".paper-panel-close")?.click()');
      await evaluate('document.querySelector(".question-pane .write-mode").click()');
      await setFinger(true);
      await evaluate("new Promise(r=>setTimeout(r,400))");
      await evaluate("document.querySelector('.question-pane .pdf-scroll').scrollTop=0");
      const geometry = await evaluate(`(() => {
        const toolbar = document.querySelector('.mobile-writing-toolbar');
        const finger = toolbar.querySelector('button[aria-label="Finger draw"]');
        const r=finger.getBoundingClientRect(), t=toolbar.getBoundingClientRect();
        const page = document.querySelector('.question-pane .pdf-page[data-page="1"]').getBoundingClientRect();
        return { hit: finger.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),
          width:r.width,height:r.height,inside:t.left>=-1 && t.right<=innerWidth+1 && t.bottom<=innerHeight,
          clearance: page.top-t.bottom,
          available: Math.min(page.bottom,document.querySelector('.question-pane .write-mode').getBoundingClientRect().top) - Math.max(page.top,t.bottom),
          x:Math.round(page.left+page.width*.3), y:Math.round(Math.max(page.top,t.bottom)+10),
          margin:Math.round(page.left-6),
          overflow:toolbar.scrollWidth > toolbar.clientWidth+1 };
      })()`);
      assert.ok(geometry.hit && geometry.inside && !geometry.overflow && geometry.width>=44 && geometry.height>=44 && geometry.available>44 && geometry.clearance>=-1,
        JSON.stringify({width,height,geometry}));
      const drawAt = async (x,y) => {
        const before = await inkCount();
        await touch("touchStart", [{x,y,id:1}]);
        await touch("touchMove", [{x:x+16,y:y+24,id:1}]);
        await touch("touchEnd", []);
        await eventually(async () => await inkCount()===before+1, "cover stroke at "+width);
      };
      await drawAt(geometry.x,geometry.y);
      if (width >= 960) {
        const toggle = ".page-bar .paper-controls-toggle";
        const before = await evaluate(`document.querySelector('${toggle}').getAttribute('aria-expanded')`);
        await evaluate(`document.querySelector('${toggle}').click()`);
        await poll(`document.querySelector('${toggle}').getAttribute('aria-expanded') !== '${before}'`, "tablet paper panel toggled");
        await evaluate("new Promise(r=>setTimeout(r,400))");
        await drawAt(geometry.x,geometry.y);
      }
      const scrollAt = async (x,y) => {
        const scroll = "document.querySelector('.question-pane .pdf-scroll')";
        const before = await evaluate(scroll+".scrollTop");
        await touch("touchStart", [{x,y,id:1}]);
        for (let dy=10;dy<=60;dy+=10) await touch("touchMove", [{x,y:y-dy,id:1}]);
        await touch("touchEnd", []);
        await poll(scroll+".scrollTop>"+before, "one-finger scroll at "+width);
      };
      if (width<=360) {
        await scrollAt(geometry.margin, geometry.y+80);
        const second = await evaluate(`(() => {
          const page = document.querySelector('.question-pane .pdf-page[data-page="2"]');
          page.scrollIntoView({ block: "center", behavior: "instant" });
          const rect = page.getBoundingClientRect();
          return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
        })()`);
        // Finger draw now owns touches on every page, while the margin still scrolls.
        await drawAt(second.x, second.y);
        assert.equal(JSON.parse(await readFile(join(dir, "cover-ink.json"), "utf8")).strokes.at(-1).fragment.pageNumber, 2);
        await evaluate(`document.querySelector(${JSON.stringify(finger)}).click()`);
        await setFinger(false);
        await scrollAt(second.x, second.y);
        await evaluate(`document.querySelector(${JSON.stringify(finger)}).click()`);
        await setFinger(true);
      }
      const fill = await evaluate(`(() => {
        const viewer=document.querySelector('.question-pane .pdf-viewer');
        const select=viewer.querySelector('select');
        select.value='1'; select.dispatchEvent(new Event('change',{bubbles:true}));
        viewer.querySelector('.pdf-scroll').scrollTop=0;
        const page=viewer.querySelector('.pdf-page').getBoundingClientRect();
        const toolbar=viewer.querySelector('.mobile-writing-toolbar') ?? document.querySelector('.mobile-writing-toolbar');
        const x=Math.round(page.left+page.width*.25), y=Math.round(Math.max(page.top,toolbar.getBoundingClientRect().bottom)+50);
        // A canvas can be replaced between touchstart and touchmove during a Fill repaint.
        const host=viewer.querySelector('.pdf-page-inner');
        return {x,y,width:page.width,stableTargets:host && [x,x+40].every(px=>document.elementFromPoint(px,y)===host)};
      })()`);
      assert.ok(fill.stableTargets, JSON.stringify({width,height,fill}));
      const first={x:fill.x,y:fill.y,id:1},second={...first,x:first.x+40,id:2};
      await touch("touchStart",[first,second]);
      await touch("touchMove",[{...first,x:first.x-20,y:first.y-10},{...second,x:second.x+20,y:second.y-10}]);
      await touch("touchEnd",[]);
      await poll(`document.querySelector('.question-pane .pdf-page').clientWidth>${fill.width+2}`, "pinch at Fill "+width);
      console.log("PASS cover controls visible " + width + "×" + height, JSON.stringify(geometry));
    }
    // Compare against the same filtered, inked page with drawing available.
    await evaluate('localStorage.setItem("yapexam-pdf-display-filter", JSON.stringify({invert:true}))');
    const reopen = async () => {
      await send("Page.reload");
      await openPaper(name);
      await evaluate('document.querySelector(".paper-panel-close")?.click()');
      await poll('document.querySelector(".question-pane [data-pdf-inverted] .pdf-handwriting-ink path")', "inverted mobile ink");
    };
    const pageTwo = async () => {
      await evaluate(`document.querySelector('.question-pane .pdf-page[data-page="2"]').scrollIntoView()`);
      await poll('document.querySelector(".question-pane .pdf-page-indicator").textContent.startsWith("2/")', "mobile page two");
    };
    const original = await preview();
    await reopen();
    await eventually(async () => !(await preview()).equals(original), "mobile inverted Page 1");
    const inked = await preview();
    await pageTwo();
    await eventually(async () => !(await preview()).equals(inked), "mobile inverted Page 2");
    const second = await preview();
    const manifest = join(dir, "session.json");
    await writeFile(manifest, JSON.stringify({...JSON.parse(await readFile(manifest, "utf8")), paperType:"objective"}));
    await reopen();
    assert.equal(await evaluate('!!document.querySelector(".pdf-draw-toggle")'), false);
    await eventually(async () => (await preview()).equals(inked), "Objective Page 1 restores filter and ink");
    await pageTwo();
    await eventually(async () => (await preview()).equals(second), "Objective Page 2 excludes Page 1 ink");
    console.log("PASS Objective navigation persists filtered page previews with existing ink");
  } finally { page.close(); }
});
