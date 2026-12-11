// Built Electron integration: independent paper visits, loopback-only provider.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { withTestElectron, freePort, connectTestPage, eventually } from "./test-electron.mjs";
import { loopbackMainEntry, pageHelpers } from "./smoke/harness.mjs";

const subjectId = "a".repeat(32);
const a = { subjectId, sessionId: "b".repeat(32) };
const b = { subjectId, sessionId: "c".repeat(32) };
const names = ["Background A", "Background B"];
function fixturePdf() {
  const content = "0 0 0 rg 80 650 100 8 re f";
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << >> /Contents 4 0 R >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => { const offset = pdf.length; pdf += `${i+1} 0 obj\n${object}\nendobj\n`; return offset; });
  const xref = pdf.length;
  pdf += "xref\n0 5\n0000000000 65535 f \n";
  for (const offset of offsets) pdf += String(offset).padStart(10, "0") + " 00000 n \n";
  return Buffer.from(pdf + `trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}

let holdVision = false;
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
      calls.push(meta.slot);
      result = { version: 4, fragments: [{ printedLabel: "1", markdown: meta.slot === "question" ? "1 State one." : "One [1]",
        box: [.1,.1,.8,.2], kind: "text", marks: { text: "[1]", amounts: [1] }, requiresVisualGrading: false, figureRefs: [] }], figures: [] };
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
    } else respond();
  } catch (error) { errors.push(String(error)); if (!res.headersSent) res.writeHead(500); res.end(); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
try {
  await withTestElectron("yapexam-background-analysis-", async (profile, launch) => {
    const pdf = fixturePdf(), fingerprint = { bytes: pdf.length, sha256: createHash("sha256").update(pdf).digest("hex") };
    for (const [i, address] of [a,b].entries()) {
      const dir = join(profile, "subjects", subjectId, "sessions", address.sessionId);
      await mkdir(dir, {recursive:true});
      await Promise.all(["question", "scheme"].map(slot => writeFile(join(dir, slot + ".pdf"), pdf)));
      await writeFile(join(dir, "session.json"), JSON.stringify({version:1, id:address.sessionId, subjectId, name:names[i], createdAt:new Date().toISOString(),
        questionPdf:{fileName:"question.pdf",...fingerprint}, schemePdf:{fileName:"scheme.pdf",...fingerprint}, pairing:"unknown",pairingNote:null,pageRanges:{question:"1",scheme:"1"}}));
    }
    await writeFile(join(profile,"subjects",subjectId,"subject.json"), JSON.stringify({version:1,id:subjectId,name:"Background subject",createdAt:new Date().toISOString(),sessionCount:2,
      settings:{schemaId:"spm-science-en",roleOverrides:{},customModels:[]}}));
    const port = await freePort(), entry = await loopbackMainEntry(profile);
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
      await page.send("Page.reload");
      await openPaper(names[1]); await start();
      const readyB = await eventually(async()=>{const s=await state(b);return s.structure?.state==="ready"?s:null;},"B ready",30000);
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
      await poll("[...document.querySelectorAll('.analysis-actions button')].some(b=>b.textContent.trim()==='Stop'&&!b.disabled)","Stop restored on re-entry");
      await poll("document.querySelector('.analysis-progress')?.textContent.includes('0 of 2')","progress restored");
      await poll("[...document.querySelectorAll('.field-note')].some(n=>n.textContent.includes('Question')&&n.textContent.includes('1'))","active page restored");
      await openPaper(names[1]); release();
      await poll(`${row(names[0])}?.classList.contains('grey')`,"A completion refreshes unselected row");
      assert.equal((await state(a)).structure.state,"ready");
      console.log("PASS re-entry restores Stop and counters; detached completion updates only the settled row");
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
