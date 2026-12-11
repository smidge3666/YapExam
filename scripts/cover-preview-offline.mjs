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
  } finally { page.close(); }
});
