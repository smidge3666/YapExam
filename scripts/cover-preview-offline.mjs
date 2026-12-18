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
    settings: { schemaId: "spm-science-en", roleOverrides: {}, customModels: [] },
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
    await evaluate('document.querySelector(".question-pane .write-mode").click()');
    await poll('document.querySelector(".pdf-writing-toolbar")?.textContent.includes("Cover page")', "cover toolbar");
    const point = await evaluate(`(() => {
      const page=document.querySelector('.question-pane .pdf-page[data-page="1"]');
      const r=page.getBoundingClientRect();
      return {x:r.left+r.width*.35,y:r.top+r.height*.18};
    })()`);
    await send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", buttons: 1, clickCount: 1, ...point });
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", button: "left", buttons: 1, x: point.x+35, y: point.y+25 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", buttons: 0, clickCount: 1, x: point.x+35, y: point.y+25 });
    await poll('document.querySelector(".question-pane .pdf-handwriting-ink path") && document.querySelector(".session-cover-ink path")', "live cover and sidebar ink");
    await eventually(async () => {
      try { return JSON.parse(await readFile(join(dir, "cover-ink.json"), "utf8")).strokes.length === 1; } catch { return false; }
    }, "cover autosave");
    assert.deepEqual(await readFile(join(dir, "question.pdf")), pdf);
    assert.deepEqual(await readFile(join(dir, "cover-thumb.png")), thumb);
    console.log("PASS pre-analysis drawing, live SVG preview, autosave and unchanged clean PDF/thumbnail");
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
      const geometry = await evaluate(`(() => {
        const toolbar = document.querySelector('.mobile-writing-toolbar');
        const finger = toolbar.querySelector('button[aria-label="Finger draw"]');
        const r=finger.getBoundingClientRect(), t=toolbar.getBoundingClientRect();
        const page = document.querySelector('.question-pane .pdf-page[data-page="1"]').getBoundingClientRect();
        return { hit: finger.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),
          width:r.width,height:r.height,label:toolbar.textContent.includes("Cover page"),inside:t.left>=-1 && t.right<=innerWidth+1 && t.bottom<=innerHeight,
          available: Math.min(page.bottom,innerHeight) - Math.max(page.top,t.bottom),
          overflow:toolbar.scrollWidth > toolbar.clientWidth+1 };
      })()`);
      assert.ok(geometry.hit && geometry.label && geometry.inside && !geometry.overflow && geometry.width>=44 && geometry.height>=44 && geometry.available>32,
        JSON.stringify({width,height,geometry}));
      console.log("PASS cover controls visible " + width + "×" + height, JSON.stringify(geometry));
    }
  } finally { page.close(); }
});
