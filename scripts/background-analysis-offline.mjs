// Built Electron integration: independent paper visits, loopback-only provider.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { withTestElectron, freePort, connectTestPage, eventually } from "./test-electron.mjs";
import { loopbackMainEntry, pageHelpers } from "./smoke/harness.mjs";

const subjectId = "a".repeat(32);
const a = { subjectId, sessionId: "b".repeat(32) };
const b = { subjectId, sessionId: "c".repeat(32) };
const card = { subjectId, sessionId: "d".repeat(32) };
const names = ["Background A", "Background B", "Background card"];
const pairs = process.argv.includes("--vision-pairs");
function fixturePdf() {
  const content = "0 0 0 rg 80 650 100 8 re f";
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << >> /Contents 4 0 R >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`];
  if (pairs) {
    objects[1] = "<< /Type /Pages /Count 3 /Kids [3 0 R 5 0 R 6 0 R] >>";
    objects.push(objects[2], objects[2]);
  }
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => { const offset = pdf.length; pdf += `${i+1} 0 obj\n${object}\nendobj\n`; return offset; });
  const xref = pdf.length;
  pdf += "xref\n0 " + (objects.length + 1) + "\n0000000000 65535 f \n";
  for (const offset of offsets) pdf += String(offset).padStart(10, "0") + " 00000 n \n";
  return Buffer.from(pdf + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}

let holdVision = false, holdStructure = false, heldStructure;
const held = [], errors = [], calls = [];
let cancelledVision = 0;
const server = createServer(async (req, res) => {
  try {
    assert.equal(req.socket.remoteAddress, "127.0.0.1");
    if (req.url === "/v1/models") return res.writeHead(200, {"content-type":"application/json"}).end(JSON.stringify({
      data: [{ id: "fixture", input_modalities: ["text", "image"], context_length: 128000, max_output_tokens: 16384 }]
    }));
    assert.equal(req.url, "/v1/chat/completions");
    let raw = ""; for await (const chunk of req) raw += chunk;
    const user = JSON.parse(raw).messages.find(m => m.role === "user");
    const parts = Array.isArray(user.content) ? user.content : [{ type: "text", text: user.content }];
    const meta = JSON.parse(parts.find(p => p.type === "text").text.split(/\n(?:Clean source evidence in attachment order: |<exam_schema_context>)/)[0]);
    let result;
    if (meta.input) {
      calls.push("structure");
      result = { version: 5, inputDigest: meta.input.inputDigest, units: [{ label: "1", question: ["Q1.1"], scheme: ["S1.1"], marks: 1 }] };
    } else if (meta.version === 4 && meta.slot) {
      calls.push(pairs ? meta.slot + (meta.mode === "page_batch" ? ":pair" : ":single") : meta.slot);
      result = { version: 4, fragments: [{ printedLabel: "1", markdown: meta.slot === "question" ? "1 State one." : "One [1]",
        box: [.1,.1,.8,.2], kind: "text", marks: { text: "[1]", amounts: [1] }, requiresVisualGrading: false, figureRefs: [] }], figures: [] };
      if (pairs) {
        const images = parts.filter(part => part.type === "image_url");
        if (meta.mode === "page_batch") {
          assert.deepEqual(meta.pageNumbers, [1, 2]);
          assert.deepEqual(parts.map(p => p.type), ["text", "text", "image_url", "text", "image_url"]);
          assert.deepEqual([parts[1], parts[3]].map(p => JSON.parse(p.text)), [1, 2].map(pageNumber => ({ slot: meta.slot, pageNumber })));
          const { fragments, figures } = result;
          result = { version: 4, pages: meta.pageNumbers.map(pageNumber => ({ pageNumber, fragments, figures })) };
        } else assert.equal(meta.pageNumber, 3);
        assert.equal(images.length, meta.mode === "page_batch" ? 2 : 1);
        for (const image of images) assert.match(image.image_url.url, /^data:image\/(webp|png);base64,.+/);
      }
    } else {
      calls.push("grade");
      assert.equal(meta.studentAnswer, "One");
      result = { status: "graded", items: [{ id: "one", scope: null, availableMarks: 1, awardedMarks: 1, reason: "Synthetic match" }], totalAward: 1, confidence: .9 };
    }
    const respond = () => {
      if (res.destroyed || res.writableEnded) return;
      const base = { id: "fixture", object: "chat.completion.chunk", created: 1, model: "fixture" };
      res.writeHead(200, {"content-type":"text/event-stream"});
      res.write("data: " + JSON.stringify({...base, choices:[{index:0, delta:{role:"assistant",content:JSON.stringify(result)},finish_reason:null}]}) + "\n\n");
      res.write("data: " + JSON.stringify({...base, choices:[{index:0, delta:{}, finish_reason:"stop"}],usage:{prompt_tokens:20,completion_tokens:20}}) + "\n\n");
      res.end("data: [DONE]\n\n");
    };
    if (holdVision && meta.version === 4 && meta.slot) {
      held.push(respond);
      res.on("close", () => { if (!res.writableEnded) cancelledVision++; });
    } else if (holdStructure && meta.input) {
      assert.equal(heldStructure, undefined);
      heldStructure = respond;
    } else respond();
  } catch (error) { errors.push(String(error)); if (!res.headersSent) res.writeHead(500); res.end(); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
try {
  await withTestElectron("yapexam-background-analysis-", async (profile, launch) => {
    const pdf = fixturePdf(), fingerprint = { bytes: pdf.length, sha256: createHash("sha256").update(pdf).digest("hex") };
    for (const [i, address] of [a,b,card].entries()) {
      const dir = join(profile, "subjects", subjectId, "sessions", address.sessionId);
      await mkdir(dir, {recursive:true});
      await Promise.all(["question", "scheme"].map(slot => writeFile(join(dir, slot + ".pdf"), pdf)));
      await writeFile(join(dir, "session.json"), JSON.stringify({version:1, id:address.sessionId, subjectId, name:names[i], createdAt:new Date().toISOString(),
        questionPdf:{fileName:"question.pdf",...fingerprint}, schemePdf:{fileName:"scheme.pdf",...fingerprint}, pairing:"unknown",pairingNote:null,pageRanges:pairs ? {question:null,scheme:null} : {question:"1",scheme:"1"}}));
    }
    await writeFile(join(profile,"subjects",subjectId,"subject.json"), JSON.stringify({version:1,id:subjectId,name:"Background subject",createdAt:new Date().toISOString(),sessionCount:3,
      settings:{schemaId:"spm-science-en",roleOverrides:{},customModels:[]}}));
    const port = await freePort(), entry = await loopbackMainEntry(profile);
    // Gate one synthetic failure at the actual IPC boundary, before the Harness
    // close. The subsequent retry uses the unmodified router and real loopback run.
    const trace = join(profile, "card-delete-trace"), failGate = join(profile, "release-card-close");
    await writeFile(trace, "");
    const wrapper = await readFile(entry, "utf8");
    await writeFile(entry, `
      import { ipcMain } from "electron";
      import { appendFileSync, existsSync } from "node:fs";
      const trace = message => appendFileSync(${JSON.stringify(trace)}, message + String.fromCharCode(10));
      const handle = ipcMain.handle.bind(ipcMain);
      let failOnce = true;
      ipcMain.handle = (channel, fn) => handle(channel, async (event, request) => {
        if (request?.sessionId === ${JSON.stringify(card.sessionId)}) {
          if (channel === "session:delete") trace("delete");
          if (channel === "analysis:closeHarness" && !request.checkOnly && !request.keepActiveAnalysis && failOnce) {
            failOnce = false;
            trace("close held");
            const deadline = Date.now() + 15000;
            while (!existsSync(${JSON.stringify(failGate)}) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
            return {ok:false,error:{code:"E_INTERNAL",message:"Synthetic Harness teardown failure",detail:null,retryable:true}};
          }
        }
        return fn(event, request);
      });
      ${wrapper}
    `);
    const page = await connectTestPage(port, launch(port,"ignore",entry,["--password-store=basic"]));
    try {
      const {evaluate, openPaper} = pageHelpers(page);
      const value = async (channel, input) => {
        const result = await evaluate(`window.harness[${JSON.stringify(channel)}](${JSON.stringify(input)??"undefined"})`);
        assert.ok(result?.ok, channel+": "+JSON.stringify(result?.error)); return result.value;
      };
      const poll = (expr,label) => eventually(() => evaluate(`Boolean(${expr})`),label,15000);
      const click = (label,root="body") => eventually(() => evaluate(`(()=>{const b=[...document.querySelectorAll(${JSON.stringify(root+" button")})].find(b=>!b.disabled&&(b.textContent.trim()===${JSON.stringify(label)}||b.getAttribute('aria-label')===${JSON.stringify(label)}));if(!b)return false;b.click();return true})()`),label,15000);
      const state = address => value("analysis:state",{...address,background:true});
      const row = name => `[...document.querySelectorAll('.session-row')].find(r=>r.querySelector('.session-entry-name')?.textContent===${JSON.stringify(name)})?.querySelector('.session-status-action')`;
      const start = async (label="Start analysis") => { await click(label,".analysis-actions"); await click("Start analysis",".modal[role=dialog]"); };
      const release = () => { holdVision = false; for (const respond of held.splice(0)) respond(); };
      await poll("window.harness && document.querySelector('.sidebar-footer')","shell ready");
      const provider = await value("provider:save",{id:null,label:"Background fixture",baseUrl:`http://127.0.0.1:${server.address().port}/v1`,apiKey:"sk-offline-background",thinkingLevelMap:{off:"off"}});
      const route = {model:{providerId:provider.id,modelId:"fixture"},thinking:{kind:"preset",level:"off"},temperature:null,maxOutputTokens:8192};
      await value("settings:updateRoleRouting",{routing:{vision:route,formatter:route,grader:route}});
      if (pairs) await value("settings:updateAnalysisPreferences", { visionPagesPerCall: 2 });
      await page.send("Page.reload");
      await openPaper(names[1]); holdStructure = true;
      await click("Start analysis",".analysis-actions");
      await poll("document.querySelector('.confirm-summary')?.textContent.includes('Estimated page scan time')", "scan-only estimate");
      await click("Start analysis",".modal[role=dialog]");
      await eventually(()=>heldStructure !== undefined,"Formatter request after all scans",30000);
      const waiting = await state(b);
      assert.equal(waiting.pagesDone, waiting.pagesTotal);
      assert.equal(waiting.structure.state, "structuring");
      await poll("document.querySelector('.analysis-status-head strong')?.textContent==='Structuring paper'", "finalization shown, not Ready");
      assert.deepEqual(await value("analysis:units",b), []);
      holdStructure = false; heldStructure(); heldStructure = undefined;
      const readyB = await eventually(async()=>{const s=await state(b);return s.structure?.state==="ready"?s:null;},"B ready",30000);
      if (pairs) {
        assert.deepEqual(errors, []);
        assert.deepEqual(calls.sort(), ["question:pair", "question:single", "scheme:pair", "scheme:single", "structure"]);
        assert.equal(readyB.pagesDone, 6);
        assert.equal(readyB.pagesFailed, 0);
        assert.equal(readyB.modelCalls, 4);
        const changed = async () => (await value("analysis:state", b)).promptChanged;
        assert.equal(await changed(), false);
        const override = join(profile, "agents", "vision-batch.md");
        await mkdir(join(profile, "agents"), { recursive: true });
        const original = await readFile("resources/agents/vision-batch.md", "utf8");
        await writeFile(override, original + "\nEdited instructions");
        assert.equal(await changed(), true);
        await writeFile(override, original);
        assert.equal(await changed(), false);
        assert.equal(calls.length, 5);
        const units = await value("analysis:units", b);
        assert.equal(units.length, 1);
        assert.equal(units[0].marks.maximum, 1);
        assert.equal(units[0].rubric.schemeText, "One [1]");
        console.log("PASS two ordered image pairs, two singles, four Vision calls, six pages, batch prompt staleness, one verified unit");
        return;
      }
      let timingScopes = [];
      const timingRows = await eventually(async () => {
        const data = await readFile(join(profile, "subjects", subjectId, "sessions", b.sessionId, "agent-log.jsonl"), "utf8");
        const rows = data.trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
        timingScopes = rows.map(({ scope, context }) => [scope,Object.keys(context)]);
        const find = (scope, field) => rows.find(row => row.scope === scope && Number.isFinite(row.context[field]) && row.context[field] >= 0);
        return find("analysis.task.start", "firstDispatchMs") && find("analysis.task.commit", "rasterMs") &&
          find("analysis.structure.dispatch", "scanToFormatterMs") && find("analysis.structure.response", "ms") &&
          find("analysis.structure.settle", "verifyMs") && find("analysis.structure.settle", "commitMs") ? rows : null;
      }, "safe stage timings written to session log", 10000).catch(error => { console.error(timingScopes); throw error; });
      assert.ok(!JSON.stringify(timingRows).includes("State one"));
      console.log("PASS scan-only estimate, held Formatter keeps readiness locked, verified stage timings logged");
      const [unit] = await value("analysis:units",b);
      assert.ok(unit);
      await openPaper(names[0]); holdVision = true; await start();
      await eventually(()=>held.length===2,"A both page calls held",30000);
      await openPaper(names[1]);
      await poll(`${row(names[0])}?.classList.contains('busy')`,"A busy while B selected");
      assert.equal(await evaluate("!!document.querySelector('.analysis-departure-dialog')"),false);
      const run = {...b,runId:readyB.runId}, addr={...run,unitId:unit.unitId};
      const reviewed = await value("answer:review",{...addr,draftId:null,text:"One"});
      await value("answer:send",{...addr,draftId:reviewed.draftId,submissionId:randomUUID(),expectedRevision:0,reviewId:reviewed.reviewId,finalText:"One",formatId:null,proceedWrong:false});
      await value("grading:start",run);
      await eventually(async()=> (await value("grading:state",run)).rows.some(r=>r.unitId===unit.unitId&&r.grade?.finalMarks===1),"B grade while A held",15000).catch(async error => { console.error({grade:await value("grading:state",run),calls,errors,answer:await value("answer:get",addr)}); throw error; });
      assert.equal((await state(a)).status,"running"); assert.equal(held.length,2);
      console.log("PASS A continues during B answering and grading; unselected A is busy");
      await openPaper(names[0]);
      await poll("!!document.querySelector('.analysis-stop:not(:disabled)')","Stop restored on re-entry");
      await poll("document.querySelectorAll('.page-map-cell[data-status=active]').length === 2","progress restored");
      await poll("!!document.querySelector('.page-map-slot[aria-label=\"Question paper\"] .page-map-cell[data-page=\"1\"][data-status=active]')","active page restored");
      await openPaper(names[1]); release();
      await poll(`${row(names[0])}?.classList.contains('grey')`,"A completion refreshes unselected row");
      assert.equal((await state(a)).structure.state,"ready");
      console.log("PASS re-entry restores Stop and active page map; detached completion updates only the settled row");
      await openPaper(names[2]); holdVision = true; await start();
      await eventually(()=>held.length===2,"card's two page calls held",30000);
      await click("Background subject");
      await poll("document.querySelector('.subject-hero h1')?.textContent==='Background subject' && document.querySelectorAll('.subject-session-card').length===3", "subject card screen");
      const openCardDelete = async () => {
        await click("Session actions for Background card",".subject-session-grid");
        await click("Delete Background card",".subject-session-grid");
        await poll("document.querySelector('dialog.card-delete-dialog[open]')?.textContent.includes('Analysis is still running') && document.activeElement?.textContent.trim()==='Cancel'", "active card warning and Cancel focus");
      };
      const cardFocusRestored = () => poll("!document.querySelector('dialog.card-delete-dialog[open]') && document.activeElement?.getAttribute('aria-label')==='Session actions for Background card'", "card overflow focus restored");
      const key = async (key, modifiers = 0) => {
        const code = key === "Tab" ? 9 : 27;
        await page.send("Input.dispatchKeyEvent",{type:"keyDown",key,code:key,windowsVirtualKeyCode:code,modifiers});
        await page.send("Input.dispatchKeyEvent",{type:"keyUp",key,code:key,windowsVirtualKeyCode:code,modifiers});
      };
      await openCardDelete();
      await click("Cancel","dialog.card-delete-dialog");
      await cardFocusRestored();
      assert.equal((await state(card)).status,"running");
      assert.equal(held.length,2);
      assert.equal(await readFile(trace,"utf8"),"");
      await openCardDelete();
      await click("Stop and delete","dialog.card-delete-dialog");
      await eventually(async()=> (await readFile(trace,"utf8")).includes("close held"),"held close request");
      await poll("document.querySelector('dialog.card-delete-dialog[open]')?.dataset.mobileBackBlocked==='true' && [...document.querySelectorAll('dialog.card-delete-dialog button')].every(b=>b.disabled) && document.activeElement?.id==='card-delete-title'", "busy confirmation locks both actions and focuses heading");
      await key("Tab"); await key("Tab",8); await key("Escape");
      await poll("document.querySelector('dialog.card-delete-dialog[open]') && document.activeElement?.id==='card-delete-title'", "busy Tab and Escape cannot leave dialog");
      await page.send("Input.dispatchMouseEvent",{type:"mousePressed",x:5,y:5,button:"left",buttons:1,clickCount:1});
      await page.send("Input.dispatchMouseEvent",{type:"mouseReleased",x:5,y:5,button:"left",buttons:0,clickCount:1});
      assert.equal(await evaluate("!!document.querySelector('dialog.card-delete-dialog[open]')"),true);
      await writeFile(failGate,"release");
      await poll("document.querySelector('dialog.card-delete-dialog [role=alert]')?.textContent==='Synthetic Harness teardown failure' && document.activeElement?.textContent.trim()==='Cancel' && [...document.querySelectorAll('dialog.card-delete-dialog button')].every(b=>!b.disabled)", "teardown failure visible and dialog usable again");
      assert.equal(await readFile(trace,"utf8"),"close held\n");
      const cardDir = join(profile,"subjects",subjectId,"sessions",card.sessionId);
      assert.deepEqual(await readFile(join(cardDir,"question.pdf")),pdf);
      assert.deepEqual(await readFile(join(cardDir,"scheme.pdf")),pdf);
      assert.equal((await state(card)).status,"running");
      await key("Escape");
      await cardFocusRestored();
      await openPaper(names[2]);
      await poll("!!document.querySelector('.analysis-stop:not(:disabled)')", "failed deletion leaves paper reopenable");
      await click("Background subject");
      await poll("document.querySelectorAll('.subject-session-card').length===3","return to cards");
      await openCardDelete();
      const cardCancelledBefore = cancelledVision;
      await click("Stop and delete","dialog.card-delete-dialog");
      await eventually(()=>cancelledVision===cardCancelledBefore+2,"card run cancelled without provider replies",15000);
      await poll("document.querySelectorAll('.subject-session-card').length===2 && !document.querySelector('dialog.card-delete-dialog[open]') && document.activeElement===document.querySelector('.subject-sessions-head button')","deleted card and Add focus");
      assert.equal(await stat(cardDir).then(()=>true,error=>{if(error.code==="ENOENT")return false;throw error;}),false);
      assert.equal(await readFile(trace,"utf8"),"close held\ndelete\n");
      assert.deepEqual((await value("session:list",{subjectId})).map(s=>s.id).sort(),[a.sessionId,b.sessionId].sort());
      assert.equal((await state(a)).structure.state,"ready");
      await openPaper(names[1]);
      await eventually(async()=>{const result=await evaluate(`window.harness["grading:state"](${JSON.stringify(run)})`);return result.ok&&result.value.rows.some(r=>r.unitId===unit.unitId&&r.grade?.finalMarks===1);},"B retained grade after reopening",15000);
      release();
      console.log("PASS active card Cancel preserves run; busy focus/escape/backdrop locked; failed teardown preserves PDFs and retry/reopen; confirmed retry cancels only target and restores Add focus");

      await openPaper(names[0]); holdVision = true; await start("Analyze all again");
      await eventually(()=>held.length===2,"fresh A held",30000);
      await openPaper(names[1]); await start("Analyze all again");
      await eventually(()=>held.length===4,"both children held",30000);
      await click("Settings for Background subject");
      await evaluate(`(() => {
        window.closingFlashed = false;
        window.closingObserver = new MutationObserver(() => {
          if ([...document.querySelectorAll('.modal[role=status]')].some(m=>m.textContent.includes('Closing session'))) window.closingFlashed=true;
        });
        window.closingObserver.observe(document.body,{childList:true,subtree:true});
      })()`);
      await click("Delete subject");
      await poll("document.querySelector('[role=alertdialog]')?.textContent.includes('active analysis')","subject deletion warning");
      assert.equal(await evaluate("window.closingObserver.disconnect();window.closingFlashed"),false,"read-only probe never shows Closing session");
      await poll("document.activeElement?.textContent.trim()==='Cancel' && document.activeElement.closest('[role=alertdialog]')","Cancel focused");
      await page.send("Input.dispatchKeyEvent",{type:"keyDown",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
      await page.send("Input.dispatchKeyEvent",{type:"keyUp",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
      await poll("!document.querySelector('[role=alertdialog]')","Escape dismisses warning");
      assert.equal((await state(a)).status,"running");
      assert.equal((await state(b)).status,"running");
      const cancelledBefore = cancelledVision;
      await click("Delete subject");
      await click("Stop and delete","[role=alertdialog]");
      await eventually(()=>cancelledVision===cancelledBefore+4,"both children cancelled without provider replies",15000);
      await eventually(async()=> !(await value("subject:list",undefined)).some(s=>s.id===subjectId),"subject deleted after drain",20000);
      release();
      assert.equal(calls.filter(c=>c==="grade").length,1); assert.deepEqual(errors,[]);
      console.log("PASS subject deletion probe has no closing flash, Cancel has focus, Escape preserves both runs, confirmation drains both active children");
    } finally { page.close(); }
  });
} finally { server.closeAllConnections(); await new Promise(resolve=>server.close(resolve)); }
