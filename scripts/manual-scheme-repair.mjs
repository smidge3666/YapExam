// Built Electron acceptance for manual scheme repair; run on an isolated display.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { inflateSync } from "node:zlib";
import { seedVoicePaper } from "./smoke.mjs";
import { connectTestPage, eventually, freePort, openSessionByName, sessionDescriptors, withTestElectron } from "./test-electron.mjs";

const run = { subjectId: "5".repeat(32), sessionId: "a".repeat(32), runId: "offline-scheme" };
const name = "Offline scheme repair";
const ids = ["3(a)", "3(b)", "3(c)"];
const questions = ["Name the gas released.", "Name the pigment.", "Name two requirements."];
const answers = ["oxygen", "chlorophyll", "water and light"];
const criterion = (text, id = "P1") => ({ id, text: "<b>" + text + "</b>", marks: 1, options: [{ text, anchors: [text] }] });
const content = (criteria, max = criteria.length) => ({ schemeText: criteria.map(c => (c.scope ? c.scope + " " : "") + c.text.replace(/<b>(.*?)<\/b>/g, "**$1**") + " [1]").join("\n\n"), schemeMaxMarks: max });
const automatic = [content([criterion("oxygen")]), content([criterion("carbon dioxide")])];
const repaired = content([criterion("chlorophyll")]);
const editedRepair = repaired;
const across = content([{ ...criterion("water"), scope: "(i)" }, { ...criterion("light", "P2"), scope: "(ii)" }]);
const fallbackRepair = { ...across, schemeMaxMarks: null };
const scope = { parentMaxMarks: null, children: [{ label: "(i)", maxMarks: 1 }, { label: "(ii)", maxMarks: 1 }],
  requirement: "required", instruction: "Answer all the questions." };
const base = unitId => ({ unitId, isContinuation: false, questionText: null, box: null, questionMarks: null,
  schemeMaxMarks: null, figureRefs: [], requiresVisualGrading: false });
const visionPage = (slot, units) => slot === "scheme" ? ({pageKind: units.length ? "scheme" : "cover_or_blank", sectionHeading:"Section B", openUnitAtPageEnd:null, confidence:.9, parentTotals:[], units:units.map(({unitId,isContinuation,schemeMaxMarks,schemeText,requiresVisualGrading},i)=>({unitId,isContinuation,schemeMaxMarks,schemeText,requiresVisualGrading,box:unitId===ids[2]?[.06,.04,.86,.1]:[.06,.15+i*.154,.86,.12]}))}) : ({ pageKind: units.length ? slot : "cover_or_blank", sectionHeading: "Section B",
  openUnitAtPageEnd: null, confidence: .9, figures: [], units: units.map(({unitId,isContinuation,questionText,questionMarks,box,figureRefs,questionScope,requiresVisualGrading})=>({unitId,isContinuation,questionText,questionMarks,box,figureRefs,requiresVisualGrading,...(questionScope?{questionScope}:{})})), ...(slot === "question" ? { sectionInstruction: scope.instruction } : {}) });
const questionUnits = () => ids.map((id, i) => ({ ...base(id), questionText: questions[i], questionMarks: i === 2 ? 2 : 1,
  box: [.06, .15 + i * .152, .86, .12], ...(i === 2 ? { questionScope: scope } : {}) }));
const address = unitId => ({ ...run, unitId });
const source = { subjectId: run.subjectId, sessionId: run.sessionId };
const checks = [];
const departureOnly = process.argv.includes("--departure");
const questionOnly = process.argv.includes("--question");
function check(label, result = true) {
  assert.ok(result, label);
  checks.push(label);
  console.log("PASS  " + label);
}

// The first pixel of the first PNG row has no predictor neighbours, so its
// channels are unchanged by any PNG filter. PDF fixture fills identify pages.
function pageColor(url) {
  const png = Buffer.from(url.split(",")[1], "base64");
  assert.equal(png.subarray(1, 4).toString(), "PNG");
  assert.equal(png[24], 8, "8-bit PNG");
  assert.ok([2, 6].includes(png[25]), "RGB or RGBA PNG");
  const chunks = [];
  for (let offset = 8; offset < png.length;) {
    const length = png.readUInt32BE(offset);
    if (png.subarray(offset + 4, offset + 8).toString() === "IDAT") chunks.push(png.subarray(offset + 8, offset + 8 + length));
    offset += length + 12;
  }
  const [r, , b] = inflateSync(Buffer.concat(chunks)).subarray(1, 4);
  return r > b + 20 ? "red" : b > r + 20 ? "blue" : "unknown";
}

// Deliberately use differently coloured pages. The captured PNGs can then be
// distinguished from each other by decoding their pixel rows, independent of
// rendered size, crop or compression.
function pdf(pages) {
  const quote = text => text.replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)");
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count " + pages.length + " /Kids [" + pages.map((_, i) => (4 + i * 2) + " 0 R").join(" ") + "] >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  for (const [i, p] of pages.entries()) {
    const stream = p.color + " rg 0 0 595 842 re f 0 0 0 rg BT /F1 16 Tf " +
      p.lines.map(([y, line]) => "1 0 0 1 45 " + y + " Tm (" + quote(line) + ") Tj").join(" ") + " ET";
    objects.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents " + (5 + i * 2) + " 0 R >>",
      "<< /Length " + Buffer.byteLength(stream) + " >>\nstream\n" + stream + "\nendstream");
  }
  let result = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => {
    const offset = Buffer.byteLength(result);
    result += (i + 1) + " 0 obj\n" + object + "\nendobj\n";
    return offset;
  });
  return Buffer.from(result + "xref\n0 " + (objects.length + 1) + "\n0000000000 65535 f \n" +
    offsets.map(o => String(o).padStart(10, "0") + " 00000 n \n").join("") +
    "trailer\n<< /Size " + (objects.length + 1) + " /Root 1 0 R >>\nstartxref\n" + Buffer.byteLength(result) + "\n%%EOF\n");
}

async function seed(profile, paperRun = run, paperName = name) {
  const question = pdf([{ color: "1 1 1", lines: ids.map((id, i) => [690 - i * 128, id + " " + questions[i]]) }]);
  const scheme = pdf([
    { color: "1 .8 .8", lines: [[690, "3(a) oxygen"], [560, "3(b) chlorophyll"], [60, "3(c) water"]] },
    { color: ".8 .8 1", lines: [[780, "3(c) light"], [750, "Total 2 marks"]] },
  ]);
  const page = (slot, units) => ({ ...visionPage(slot, units), sectionTag: "B" });
  const dir = await seedVoicePaper(profile, { ...paperRun, unitId: ids[0] }, question, paperName, true, { schemeBytes: scheme, fixturePages: {
    "q:01": page("question", questionUnits()),
    "s:01": page("scheme", ids.slice(0, 2).map((id, i) => ({ ...base(id), ...automatic[i] }))),
    "s:02": page("scheme", []),
  } });
  await writeFile(join(profile, "subjects", run.subjectId, "subject.json"), JSON.stringify({
    version: 1, id: run.subjectId, name: "Offline repair", createdAt: new Date().toISOString(), sessionCount: 1,
    settings: { schemaId: "spm-science-en", roleOverrides: {}, customModels: [] },
  }));
  return dir;
}

async function withProvider(test) {
  const loop = { reads: [], pages: [], grades: [], errors: [], other: [], discovery: 0, next: null, fail: false, rerun: false, holdRead: false, heldRead: null };
  const server = createServer(async (req, res) => {
    try {
      if (req.url === "/v1/models" && req.method === "GET") {
        loop.discovery++;
        return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [
          { id: "offline-vision", context_length: 128000, input_modalities: ["text", "image"] }, { id: "offline-grader", context_length: 128000, input_modalities: ["text"] },
        ] }));
      }
      if (req.url !== "/v1/chat/completions") { loop.other.push(req.url); return res.writeHead(404).end(); }
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const request = JSON.parse(raw);
      const user = request.messages.find(m => m.role === "user").content;
      let reply, manual = false;
      assert.equal(req.headers.authorization, "Bearer offline-scheme-fixture");
      if (request.model === "offline-vision") {
        const images = user.filter(part => part.type === "image_url").map(part => part.image_url.url);
        const text = user.filter(part => part.type === "text").map(part => part.text).join("\n");
        assert.ok(images.length > 0);
        assert.ok(images.every(url => url.startsWith("data:image/png;base64,") || loop.rerun && url.startsWith("data:image/webp;base64,")));
        if (!loop.rerun) assert.ok(text.includes("\n<exam_schema_context>"));
        const metadata = JSON.parse(text.split("\n<exam_schema_context>")[0]);
        if (metadata.mode === "manual_question_repair") {
          manual = true;
          loop.reads.push({images,text,metadata});
          assert.equal(metadata.slot,"question");
          const labels = user.filter(p=>p.type==="text").map(p=>{try{return JSON.parse(p.text)}catch{return null}}).filter(p=>p?.role);
          assert.deepEqual(labels,[...metadata.questionPageNumbers.map(pageNumber=>({role:"question",pageNumber})),...metadata.stimulusPageNumbers.map(pageNumber=>({role:"stimulus",pageNumber}))]);
          assert.equal(images.length,labels.length);
          assert.ok(loop.next,"unexpected manual question read");
          reply=loop.next; loop.next=null;
        } else if (metadata.mode !== "manual_scheme_repair") {
          assert.ok(loop.rerun, "normal analysis requires a confirmed rerun");
          assert.equal(images.length, 1);
          assert.ok(["question", "scheme"].includes(metadata.slot));
          loop.pages.push([metadata.slot, metadata.pageNumber]);
          const page = metadata.slot === "question" ? visionPage("question", questionUnits())
            : metadata.pageNumber === 1 ? visionPage("scheme", ids.slice(0, 2).map((id, i) => ({ ...base(id), ...automatic[i] })))
            : visionPage("scheme", [{ ...base(ids[2]), ...fallbackRepair }]);
          reply = { version: 4, figures: [], fragments: page.units.map(part => ({
            printedLabel: part.unitId, markdown: part.questionText ?? part.schemeText, box: part.box,
            kind: "text", marks: null, requiresVisualGrading: false, figureRefs: [],
          })) };
        } else {
        manual = true;
        loop.reads.push({ images, text });
        assert.equal(metadata.slot, "scheme");
        assert.equal(metadata.questionText, questions[ids.indexOf(metadata.unitId)]);
        assert.deepEqual(metadata.pageNumbers, images.map((_, i) => i + 1));
        assert.deepEqual(images.map(pageColor), images.length === 2 ? ["red", "blue"] : ["red"]);
        if (loop.fail) {
          loop.fail = false;
          return res.writeHead(503, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "Fixture read failure" } }));
        }
        assert.ok(loop.next, "no unexpected Vision call");
        assert.equal(metadata.unitId, loop.next.unitId, "Vision target matches selected question");
        reply = loop.next;
        loop.next = null;
        }
      } else if (loop.rerun) {
        const { input } = JSON.parse(user);
        reply = { version: 5, inputDigest: input.inputDigest, units: ids.map((label, i) => ({
          label, question: ["Q1." + (i+1)], scheme: [i === 2 ? "S2.1" : "S1." + (i+1)], marks: i === 2 ? 2 : 1,
        })) };
      } else {
        assert.equal(request.model, "offline-grader");
        assert.ok(user.includes("\n<exam_schema_context>"));
        const input = JSON.parse(user.split("\n<exam_schema_context>")[0]);
        const i = questions.indexOf(input.questionText);
        assert.ok(i >= 0);
        assert.equal(input.studentAnswer, answers[i]);
        loop.grades.push({ unitId: ids[i], schemeText: input.schemeText });
        const words = ["oxygen", "carbon dioxide", "chlorophyll", "water", "light"].filter(word => input.schemeText.includes(word));
        const items = words.map((word,j)=>({id:"P"+(j+1),scope:i===2?["(i)","(ii)"][j]:null,availableMarks:1,awardedMarks:input.studentAnswer.includes(word)?1:0,reason:input.studentAnswer.includes(word)?"Correct: "+word:"Missing: "+word}));
        reply = {status:"graded",items,totalAward:items.reduce((n,c)=>n+c.awardedMarks,0),confidence:.8};
      }
      const prefix = { id: "repair-offline", object: "chat.completion.chunk", created: 1, model: request.model };
      const respond = () => {
        if (res.destroyed || res.writableEnded) return false;
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write("data: " + JSON.stringify({ ...prefix, choices: [{ index: 0, delta: { role: "assistant", content: JSON.stringify(reply) }, finish_reason: null }] }) + "\n\n");
        res.write("data: " + JSON.stringify({ ...prefix, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 80, completion_tokens: 20 } }) + "\n\n");
        res.end("data: [DONE]\n\n");
        return true;
      };
      if (manual && loop.holdRead) {
        const held = { respond, disconnected: false };
        assert.equal(loop.heldRead, null, "only one manual Read can be admitted");
        loop.heldRead = held;
        res.on("close", () => { held.disconnected = !res.writableEnded; });
        return;
      }
      respond();
    } catch (error) {
      loop.errors.push(error.message);
      if (!res.headersSent) res.writeHead(500).end();
      else res.destroy();
    }
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  loop.port = server.address().port;
  try { await test(loop); }
  finally { await new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }); }
}

async function main(profile, launch, stop, loop) {
  const scenarios = departureOnly ? ["Close", "Switch", "Delete"].flatMap(action => ["read", "open", "render"].map(cut => ({
    action, cut, name: `${action} repair ${cut}`, run: { ...run, sessionId: createHash("md5").update(`${action}/${cut}`).digest("hex"), runId: `repair-${action}-${cut}` },
  }))) : [];
  const originalFolder = await seed(profile);
  if (departureOnly) {
    for (const scenario of scenarios) scenario.folder = await seed(profile, scenario.run, scenario.name);
    const subjectPath = join(profile, "subjects", run.subjectId, "subject.json");
    const subject = JSON.parse(await readFile(subjectPath, "utf8"));
    await writeFile(subjectPath, JSON.stringify({ ...subject, sessionCount: scenarios.length + 1 }));
  }
  const entry = join(dirname(profile), "repair-main.mjs");
  await writeFile(entry, [
    "import { app, session } from 'electron';",
    "app.commandLine.appendSwitch('disable-background-networking');",
    "app.commandLine.appendSwitch('no-proxy-server');",
    "app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1');",
    "const nativeFetch = fetch;",
    "globalThis.fetch = (input, init) => {",
    " const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);",
    " if (url.origin !== 'http://127.0.0.1:" + loop.port + "') throw Error('Blocked non-fixture network route');",
    " return nativeFetch(input, { ...init, redirect: 'error' });",
    "};",
    "globalThis.WebSocket = new Proxy(WebSocket, { construct() { throw Error('Blocked STT route'); } });",
    "void app.whenReady().then(() => session.defaultSession.webRequest.onBeforeRequest(({ url }, callback) => callback({ cancel: /^(https?|wss?):/.test(url) })));",
    "await import(" + JSON.stringify(new URL("../out/main/index.mjs", import.meta.url).href) + ");",
  ].join("\n"));
  let electron, page, activePort;
  const runtimeErrors = [];
  const ev = expression => page.evaluate(expression);
  const poll = (expression, label) => eventually(() => ev("Boolean(" + expression + ")"), label, 15000);
  const value = async (channel, args) => {
    const result = await ev("window.harness[" + JSON.stringify(channel) + "](" + JSON.stringify(args) + ")");
    assert.ok(result?.ok, channel + ": " + (result?.error?.code ?? "missing result"));
    return result.value;
  };
  const unit = unitId => value("analysis:unit", { ...source, unitId });
  const state = () => value("grading:state", run);
  const answer = unitId => value("answer:get", address(unitId)).then(v => v.answer);
  const row = async id => (await state()).rows.find(r => r.unitId === id);
  const counts = () => [loop.reads.length, loop.grades.length, loop.pages.length];
  const quiet = async (before, label) => { await sleep(400); assert.deepEqual(counts(), before); check(label); };
  const button = (label, scope = "body") => eventually(() => ev("(() => {const b=[...document.querySelectorAll(" +
    JSON.stringify(scope + " button") + ")].find(b=>!b.disabled && !b.hidden && b.getClientRects().length && (b.textContent.trim()===" +
    JSON.stringify(label) + " || b.getAttribute('aria-label')===" + JSON.stringify(label) + " || b.title===" + JSON.stringify(label) +
    "));if(!b)return false;b.click();return true})()"), "click " + label);
  const boot = async () => {
    const port = await freePort();
    activePort = port;
    electron = launch(port, ["ignore", "ignore", "pipe"], entry, ["--password-store=basic"]);
    let startup = "";
    electron.stderr.on("data", data => startup = (startup + data).slice(-2000));
    try { page = await connectTestPage(port, electron); }
    catch (error) { throw Error(error.message + "\n" + startup); }
    page.listeners.add(msg => { if (msg.method === "Runtime.exceptionThrown") runtimeErrors.push(msg.params.exceptionDetails.text); });
    await page.send("Runtime.enable");
    await page.send("Page.bringToFront");
    await poll("window.harness && document.querySelector('button[title=Settings]')", "shell");
  };
  const open = async () => {
    await ev("document.querySelector('button[title=\"Show sidebar\"]')?.click()");
    assert.ok((await ev(openSessionByName(name))).clicked);
    await poll("document.querySelectorAll('.pdf-overlay-box').length === 3", "fixture question overlays");
  };
  const close = async () => {
    await button("Close", ".page-bar");
    await poll("!document.querySelector('.question-paper-page')", "closed paper");
  };
  const select = async id => {
    await ev("document.querySelector(" + JSON.stringify('.pdf-overlay-box[data-unit-id="' + id + '"]') + ").click()");
    await poll("document.querySelector('.answer-panel')?.getAttribute('aria-label').includes(" + JSON.stringify(id) + ")", "select " + id);
  };
  const type = async (selector, text) => {
    await ev("(() => {const el=document.querySelector(" + JSON.stringify(selector) + ");el.focus();el.select()})()");
    await page.send("Input.insertText", { text });
    await poll("document.querySelector(" + JSON.stringify(selector) + ").value===" + JSON.stringify(text), "typed " + selector);
  };
  const enter = async id => {
    await select(id);
    await eventually(() => ev(`(() => {
      const menu = [...document.querySelectorAll('.pdf-scheme-menu')].find(b => b.getAttribute('aria-label') === ${JSON.stringify("Question " + id + " actions")});
      if (!menu) return false;
      if (menu.getAttribute('aria-expanded') !== 'true') menu.click();
      const edit = [...document.querySelectorAll('.pdf-scheme-menu-action button')].find(b => b.getClientRects().length && b.textContent === 'View / fix answer scheme');
      if (!edit) return false;
      edit.click();
      return true;
    })()`), "open scheme for " + id);
    await poll("document.querySelectorAll('.pdf-scroll').length === 2 && document.querySelector('#paper-scheme[data-open=true]') && !document.querySelector('#paper-scheme').getAnimations().some(a=>a.playState==='running') && document.querySelector('#paper-scheme').getBoundingClientRect().right <= innerWidth+1", "scheme pane open");
  };
  const schemeScroll = "document.querySelectorAll('.pdf-scroll')[1]";
  const questionScroll = "document.querySelectorAll('.pdf-scroll')[0]";
  const drag = async multi => {
    await ev(`document.querySelectorAll('.toast button[aria-label="Dismiss notification"]').forEach(b=>b.click())`);
    if (multi) {
      await ev(`(()=>{const el=document.querySelector('#paper-scheme .pdf-toolbar select');if(!el)throw Error('Missing scheme zoom');el.value='2';el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      await poll(`${schemeScroll}?.querySelector('.pdf-page')?.offsetHeight>500`, 'zoomed scheme has genuine scroll range');
    }
    await button("Select area");
    try {
      await poll(schemeScroll + "?.querySelectorAll('.pdf-page').length === 2 && " + schemeScroll + ".classList.contains('scheme-selecting')", "scheme page geometry and selection ready");
    } catch (error) {
      console.error("Selection diagnostic:", await ev(`({panel: document.querySelector('.scheme-repair')?.innerText, scrolls: [...document.querySelectorAll('.pdf-scroll')].map(s=>({classes:s.className,pages:s.querySelectorAll('.pdf-page').length,children:s.childElementCount})), errors: [...document.querySelectorAll('[role=alert]')].map(e=>e.innerText)})`));
      throw error;
    }
    const first = await ev("(() => {const s=" + schemeScroll + ";const p=s.querySelector('.pdf-page[data-page=\"1\"]');s.scrollTop=" +
      (multi ? "p.offsetTop+p.offsetHeight-s.clientHeight+30" : "0") +
      ";return true})()");
    assert.ok(first);
    const start = await eventually(() => ev("(() => {const s=" + schemeScroll +
      ";const r=s.getBoundingClientRect();const p=s.querySelector('.pdf-page[data-page=\"1\"]').getBoundingClientRect();const x=Math.max(p.left+10,r.left+10), y=" +
      (multi ? "Math.min(p.bottom-40,r.bottom-70)" : "Math.max(p.top+30,r.top+30)") +
      ";return y>r.top && y<r.bottom ? {x,y,edge:r.bottom-6,top:s.scrollTop}:null})()"), "drag start visible");
    const q = await ev(questionScroll + ".scrollTop");
    if (multi) {
      const feasible = await ev(`(()=>{const s=${schemeScroll};const r=s.getBoundingClientRect();const p=s.querySelector('.pdf-page[data-page="2"]').getBoundingClientRect();return s.scrollHeight-s.clientHeight>s.scrollTop && p.top-(s.scrollHeight-s.clientHeight-s.scrollTop)<(r.top+r.bottom)/2-65})()`);
      assert.ok(feasible, "zoomed scheme has sufficient scroll range to reach page 2");
    }
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", buttons: 1, clickCount: 1, x: start.x, y: start.y });
    if (multi) {
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", button: "left", buttons: 1, x: start.x + 100, y: start.edge });
      await eventually(() => ev("(() => {const s=" + schemeScroll + ";const r=s.getBoundingClientRect();const p=s.querySelector('.pdf-page[data-page=\"2\"]').getBoundingClientRect();return p.top<(r.top+r.bottom)/2-65 && s.scrollTop>" + start.top + "})()"), "held edge scroll reaches page 2", 15000);
    }
    const end = await ev("(() => {const s=" + schemeScroll + ";const r=s.getBoundingClientRect();const p=s.querySelector('.pdf-page[data-page=\"" +
      (multi ? 2 : 1) + "\"]').getBoundingClientRect();return {x:Math.min(p.right-10,r.right-10),y:(r.top+r.bottom)/2}})()");
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", button: "left", buttons: 1, ...end });
    // CDP mouse movement can arrive just after a scheduled animation frame.
    await sleep(100);
    const afterMove = await ev(schemeScroll + ".scrollTop");
    await sleep(250);
    const settledScroll = await ev(schemeScroll + ".scrollTop");
    assert.ok(Math.abs(settledScroll - afterMove) <= 1, "moving away from edge stops scrolling: " + afterMove + " -> " + settledScroll + ", endpoint " + JSON.stringify(end));
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", buttons: 0, clickCount: 1, ...end });
    assert.equal(await ev(questionScroll + ".scrollTop"), q, "scheme drag leaves question still");
  };
  const read = async (id, replacement, multi = false) => {
    const before = counts();
    await drag(multi);
    await quiet(before, "release of " + id + " selection sends nothing");
    loop.next = { unitId: id, ...replacement, requiresVisualGrading: false };
    await button("Read selected area");
    await eventually(() => loop.reads.length === before[0] + 1, "one Vision dispatch");
    try {
      await poll("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()===" + JSON.stringify("Use for " + id) + " && !b.disabled)", "editable preview " + id);
    } catch (error) {
      console.error("Preview diagnostic:", JSON.stringify({ providerErrors: loop.errors, regionCount: loop.reads.at(-1)?.images.length, panel: await ev("document.querySelector('.scheme-repair')?.innerText") }));
      throw error;
    }
    assert.equal(loop.reads.at(-1).images.length, multi ? 2 : 1);
    return loop.reads.at(-1);
  };
  const apply = async id => {
    const before = counts();
    await button("Use for " + id);
    await eventually(async () => (await unit(id)).manualScheme, "applied " + id);
    await quiet(before, "Apply sends no additional provider requests");
  };
  const restore = async id => {
    const before = counts();
    await button("Restore automatic match");
    await eventually(async () => !(await unit(id)).manualScheme, "restored " + id);
    await quiet(before, "Restore sends no additional provider requests");
  };
  const grade = async (label, expected) => {
    const before = counts();
    await button(label, "#session-panel-grading");
    await eventually(async () => {
      const s = await state();
      return !s.running && expected.every(([id, score]) => s.rows.find(r => r.unitId === id)?.grade?.finalMarks === score);
    }, "expected current grades", 15000);
    return loop.grades.slice(before[1]);
  };

  // The gate uses the actual pinned PDF.js protocol, not a replacement reader. The visible
  // scheme viewer is already open before installing it. GetDocRequest identifies the new
  // preview document worker; for the render cut, intercept only detached PNG crop canvases.
  // The worker's native terminate call is recorded and must precede navigation/unlink.
  const gatePreview = cut => ev(`(() => {
    const post = Worker.prototype.postMessage, terminate = Worker.prototype.terminate;
    const toBlob = HTMLCanvasElement.prototype.toBlob;
    const gate = window.repairGate = { worker: null, captured: false, terminated: false, released: false, callback: null, workerRequests: 0, latePreview: false, departedBeforeTerminate: false };
    Worker.prototype.postMessage = function(message, ...args) {
      if (message?.action === 'GetDocRequest') {
        gate.workerRequests++;
        if (!gate.worker) {
          gate.worker = this;
          if (${JSON.stringify(cut)} === 'open') {
            gate.captured = true;
            gate.callback = () => post.call(this, message, ...args);
            return;
          }
        }
      }
      return post.call(this, message, ...args);
    };
    Worker.prototype.terminate = function(...args) {
      const result = terminate.apply(this, args);
      if (this === gate.worker) gate.terminated = true;
      return result;
    };
    HTMLCanvasElement.prototype.toBlob = function(callback, ...args) {
      if (${JSON.stringify(cut)} !== 'render' || !gate.worker || this.isConnected || gate.captured) return toBlob.call(this, callback, ...args);
      return toBlob.call(this, blob => {
        gate.captured = true;
        gate.callback = () => callback(blob);
      }, ...args);
    };
    const originalTitle = document.querySelector('.page-bar h1')?.textContent;
    gate.observer = new MutationObserver(() => {
      if (document.querySelector('.scheme-edit-preview')) gate.latePreview = true;
      if (document.querySelector('.page-bar h1')?.textContent !== originalTitle && !gate.terminated) gate.departedBeforeTerminate = true;
    });
    gate.observer.observe(document.body, { subtree: true, childList: true, attributes: true });
    gate.release = () => {
      gate.released = true;
      gate.callback?.();
      gate.callback = null;
      Worker.prototype.postMessage = post;
      HTMLCanvasElement.prototype.toBlob = toBlob;
    };
    gate.cleanup = () => {
      Worker.prototype.postMessage = post;
      Worker.prototype.terminate = terminate;
      HTMLCanvasElement.prototype.toBlob = toBlob;
      gate.observer.disconnect();
    };
  })()`);

  const repairDocs = folder => {
    const db = new DatabaseSync(join(folder, "analysis-v5.sqlite"), { readOnly: true });
    try {
      db.exec("PRAGMA busy_timeout = 1000");
      return db.prepare(`SELECT r.content FROM document_revisions r JOIN documents d ON d.id=r.document_id
        WHERE d.kind='spm.analysis.manualScheme' ORDER BY r.seq`).all().map(row => JSON.parse(String(row.content)));
    } finally { db.close(); }
  };
  const present = path => access(path).then(() => true, error => { if (error.code === "ENOENT") return false; throw error; });
  const pdfHashes = async folder => Promise.all(["question.pdf", "scheme.pdf"].map(async file => createHash("sha256").update(await readFile(join(folder, file))).digest("hex")));
  const workers = async () => (await (await fetch(`http://127.0.0.1:${activePort}/json/list`)).json()).filter(target => target.type === "worker").length;
  const openNamed = async title => {
    await ev("document.querySelector('button[title=\"Show sidebar\"]')?.click()");
    assert.ok((await ev(openSessionByName(title))).clicked);
    await poll(`document.querySelector('.page-bar h1')?.textContent === ${JSON.stringify(title)} && document.querySelectorAll('.pdf-overlay-box').length === 3`, `open ${title}`);
  };

  async function verifyDepartures() {
    assert.equal(process.platform, "linux", "descriptor proof requires Linux /proc");
    const originalHashes = await pdfHashes(originalFolder);
    const mainLog = join(profile, "logs", "main.log");
    for (const scenario of scenarios) {
      const { action, cut, name: title, run: paper, folder } = scenario;
      const paperIds = { subjectId: paper.subjectId, sessionId: paper.sessionId };
      const target = { ...paper, unitId: ids[1] };
      const readUnit = () => value("analysis:unit", { ...paperIds, unitId: ids[1] });
      const before = counts();
      await openNamed(title);
      const analysis = await value("analysis:state", paperIds);
      assert.equal(analysis.status, "complete");
      assert.equal(analysis.runId, paper.runId);
      const baseline = await readUnit();
      const oldDocs = repairDocs(folder);
      assert.equal(baseline.manualScheme, undefined);
      assert.deepEqual(await pdfHashes(folder), originalHashes);
      await enter(ids[1]);
      await poll("document.querySelectorAll('.pdf-scroll')[1]?.querySelectorAll('.pdf-page').length === 2 && document.querySelectorAll('.pdf-scroll')[1]?.querySelector('canvas')", "visible scheme settled");
      const baselineWorkers = await workers();
      if (cut !== "read") await gatePreview(cut);
      await drag(false);
      if (cut === "read") {
        // A real UI request, valid region and finalized source; leave the HTTP response open.
        loop.next = { unitId: ids[1], ...repaired, requiresVisualGrading: false };
        loop.holdRead = true;
        await button("Read selected area");
        await eventually(() => loop.heldRead && loop.reads.length === before[0] + 1, `${title} provider receipt`);
        assert.equal(loop.heldRead.disconnected, false);
      } else {
        await poll("window.repairGate.captured", `${title} preview-reader gate captured`);
        assert.equal(await ev("window.repairGate.workerRequests"), 1, "one separate preview document opened");
        assert.equal(await ev("window.repairGate.terminated"), false);
        assert.ok(await workers() > baselineWorkers, "preview reader owns an additional worker");
        assert.deepEqual(counts(), before, "preview rendering sends nothing");
      }
      const descriptorsBefore = await sessionDescriptors(electron.pid, folder);
      assert.ok(descriptorsBefore.some(entry => entry.target.endsWith("analysis-v5.sqlite")), "old SQLite handle is live before departure");
      const offset = (await readFile(mainLog, "utf8")).length;
      if (action === "Switch") {
        await ev("document.querySelector('button[title=\"Show sidebar\"]')?.click()");
        assert.ok((await ev(openSessionByName(name))).clicked);
      } else {
        if (action === "Delete") await button("Session actions", ".page-bar");
        await button(action === "Delete" ? "Delete session" : "Close", ".page-bar");
      }
      if (action === "Delete") await button("Delete session", ".analysis-departure-dialog");

      if (cut === "read") {
        await eventually(() => loop.heldRead.disconnected, `${title} aborts held manual Read without provider reply`, 8000);
        // Only after the endpoint witnesses cancellation do we try the withheld response.
        assert.equal(loop.heldRead.respond(), false, "late response has no live socket");
        loop.heldRead = null;
        loop.holdRead = false;
      } else {
        await eventually(async () => (await readFile(mainLog, "utf8")).slice(offset).includes('"scope":"analysis.harness.close"'), `${title} main close acknowledged`, 8000);
        await poll("[...document.querySelectorAll('.page-bar button')].some(b=>b.textContent.trim()==='Close' && b.disabled)", `${title} renderer departure in progress`);
        assert.equal(await ev("document.querySelector('.page-bar h1')?.textContent"), title, "cannot navigate before preview reader releases");
        assert.equal(await present(folder), true, "cannot unlink before preview reader releases");
        assert.equal(await ev("window.repairGate.terminated"), false, "actual preview worker is still held");
        await ev("window.repairGate.release()");
      }

      if (action === "Switch") await poll(`document.querySelector('.page-bar h1')?.textContent === ${JSON.stringify(name)}`, `${title} switched`);
      else await poll("!document.querySelector('.question-paper-page')", `${title} departed`);
      if (action === "Delete") assert.equal(await present(folder), false, "delete unlinked the old session");
      else assert.equal(await present(folder), true);
      if (cut !== "read") {
        const gate = await ev("(({terminated, released, departedBeforeTerminate, latePreview}) => ({terminated, released, departedBeforeTerminate, latePreview}))(window.repairGate)");
        assert.deepEqual(gate, { terminated: true, released: true, departedBeforeTerminate: false, latePreview: false });
        await ev("window.repairGate.cleanup(); delete window.repairGate");
      }
      assert.equal(await ev("!!document.querySelector('.scheme-edit-preview')"), false, "no late preview on departed screen");
      await eventually(async () => (await sessionDescriptors(electron.pid, folder)).length === 0, `${title} releases all old descriptors`);
      if (action === "Switch") await close();
      await eventually(async () => (await workers()) === 0, `${title} releases PDF workers`);
      assert.deepEqual(await pdfHashes(originalFolder), originalHashes, "untouched source copies survived");
      assert.deepEqual(counts(), [before[0] + (cut === "read" ? 1 : 0), before[1], before[2]], "no late provider or grading requests");
      if (action !== "Delete") {
        assert.deepEqual(repairDocs(folder), oldDocs, "no repair document changes after departure");
        await openNamed(title);
        assert.deepEqual(await readUnit(), baseline, "reopen retained automatic scheme");
        await enter(ids[1]);
        assert.equal(await ev("!!document.querySelector('.scheme-edit-preview')"), false, "canceled preview not restored");
        // A made-up/stale token cannot resurrect the canceled preview after the new visit.
        const stale = await ev(`window.harness['schemeRepair:apply'](${JSON.stringify({ ...target, previewId: "stale-departed-preview", content: repaired })})`);
        assert.equal(stale.ok, false);
        assert.deepEqual(repairDocs(folder), oldDocs);
        await button("Session actions", ".page-bar");
        await button("Delete session", ".page-bar");
        await button("Delete session", ".analysis-departure-dialog");
        await poll("!document.querySelector('.question-paper-page')", `${title} delete after reopen`);
        assert.equal(await present(folder), false);
        await eventually(async () => (await sessionDescriptors(electron.pid, folder)).length === 0 && await workers() === 0, `${title} repeat deletion quiescence`);
      }
      check(`${title}: no late preview/write; cancellation, worker termination and descriptors verified`);
    }
    assert.deepEqual(counts(), [3, 0, 0]);
    assert.deepEqual(loop.errors, []);
    assert.deepEqual(loop.other, []);
    assert.deepEqual(runtimeErrors, []);
  }
  try {
    await boot();
    const provider = await value("provider:save", { id: null, label: "Offline repair", baseUrl: "http://127.0.0.1:" + loop.port + "/v1",
      apiKey: "offline-scheme-fixture", thinkingLevelMap: { off: "off", low: "low", medium: "medium", high: "high" } });
    const role = modelId => ({ model: { providerId: provider.id, modelId }, thinking: { kind: "preset", level: "off" }, temperature: null, maxOutputTokens: 2048 });
    await value("settings:updateRoleRouting", { routing: { vision: role("offline-vision"), grader: role("offline-grader"), formatter: role("offline-grader") } });
    // The fixture writes settings directly over IPC. Restart so the actual UI bootstrap
    // reads them as it would after configuring roles through Settings.
    page.close();
    await stop(electron);
    electron = null;
    await boot();
    if (departureOnly) { await verifyDepartures(); return; }
    await open();
    if (questionOnly) {
      const dragQuestion = async (y0=.12,y1=.27) => {
        await poll("document.querySelector('.pdf-scroll.scheme-selecting .pdf-page')","question selection ready");
        await ev("document.querySelector('.pdf-scroll.scheme-selecting').scrollTop=0");
        const points=await ev(`(()=>{const s=document.querySelector('.pdf-scroll.scheme-selecting'),p=s.querySelector('.pdf-page'),r=p.getBoundingClientRect(),v=s.getBoundingClientRect();return {start:{x:Math.max(v.left+15,r.left+r.width*.06),y:Math.max(v.top+15,r.top+r.height*${y0})},end:{x:Math.min(v.right-15,r.left+r.width*.75),y:Math.min(v.bottom-35,r.top+r.height*${y1})}}})()`);
        assert.ok(points.end.y>points.start.y,"visible selection");
        await page.send("Input.dispatchMouseEvent",{type:"mousePressed",button:"left",buttons:1,clickCount:1,...points.start});
        await page.send("Input.dispatchMouseEvent",{type:"mouseMoved",button:"left",buttons:1,...points.end});
        await page.send("Input.dispatchMouseEvent",{type:"mouseReleased",button:"left",buttons:0,clickCount:1,...points.end});
        await poll("[...document.querySelectorAll('.question-repair button')].some(b=>b.textContent==='Read selected area'&&!b.disabled)","question crop ready");
      };
      const qreply = (id,text) => ({units:[{printedUnitId:id,questionText:text,questionMarks:1,requiresVisualGrading:false,contextComplete:true}]});
      const start=counts();
      await button("Select question"); await dragQuestion();
      await button("Select stimulus",".question-repair"); await dragQuestion(.03,.10);
      await quiet(start,"question and stimulus selections make no provider calls");
      loop.next=qreply("4(a)","Name a colour.");
      await button("Read selected area",".question-repair");
      await poll("document.querySelector('.question-repair .scheme-edit-preview')","manual question preview");
      assert.equal(loop.reads.length,1);
      assert.deepEqual(loop.reads[0].metadata.questionPageNumbers,[1]);
      assert.deepEqual(loop.reads[0].metadata.stimulusPageNumbers,[1]);
      await button("Add question",".question-repair");
      await poll("[...document.querySelectorAll('.pdf-overlay-box')].some(b=>b.innerText.includes('Manually selected'))","added manual question");
      const added=(await value("analysis:units",source)).find(u=>u.printedUnitId==="4(a)");
      assert.ok(added?.manualQuestion); assert.equal(added.manualQuestion.stimulusRegions.length,1);
      await ev("document.querySelector("+JSON.stringify('.pdf-overlay-box[data-unit-id="'+added.unitId+'"]')+").click()");
      await poll("document.querySelector('.answer-panel')?.getAttribute('aria-label').includes('4(a)')","manual answer box");
      await type(".answer-editor textarea","blue");
      await button("Send",".answer-panel");
      await eventually(async()=>!!(await answer(added.unitId)),"manual answer saved");
      await quiet([1,0,0],"apply and answer send no extra Vision or grading");
      await close(); await ev("document.querySelector('button[title=\"Show sidebar\"]')?.click()"); assert.ok((await ev(openSessionByName(name))).clicked);
      await poll("[...document.querySelectorAll('.pdf-overlay-box')].some(b=>b.innerText.includes('Manually selected'))","manual question reopened");
      assert.ok(await answer(added.unitId));
      assert.equal(await ev("document.querySelectorAll('.pdf-scheme-menu:not([hidden])').length"), 0);
      await ev("document.querySelector("+JSON.stringify('.pdf-overlay-box[data-unit-id="'+added.unitId+'"]')+").click()");
      await poll("document.querySelector('.answer-panel')?.getAttribute('aria-label').includes('4(a)')","manual question selected");
      assert.equal(await ev("document.querySelectorAll('.pdf-scheme-menu:not([hidden])').length"), 1);
      await button("Question 4(a) actions"); await button("Remove manual question");
      await poll("!document.querySelector("+JSON.stringify('.pdf-overlay-box[data-unit-id="'+added.unitId+'"]')+")","manual addition removed");
      await quiet([1,0,0],"reopen and removal make no provider calls");
      await select(ids[1]); await button("Question "+ids[1]+" actions"); await button("Fix question");
      await dragQuestion(); loop.next=qreply("4(b)","Name a pigment."); await button("Read selected area",".question-repair");
      await poll("document.querySelector('.question-repair .scheme-edit-preview')","fix preview"); await button("Apply correction",".question-repair");
      await eventually(async()=> (await unit(ids[1])).printedUnitId==="4(b)","fix preserves identity");
      await button("Question 4(b) actions"); await button("Restore automatic question");
      await eventually(async()=> !(await unit(ids[1])).manualQuestion,"restored automatic question");
      await quiet([2,0,0],"fix and restore only use explicit Read");
      await button("Select question"); await dragQuestion(); await button("Cancel",".question-repair");
      await quiet([2,0,0],"cancel makes no provider calls");
      assert.deepEqual(loop.errors,[]); assert.deepEqual(loop.other,[]); assert.deepEqual(runtimeErrors,[]);
      check("question repair desktop acceptance");
      return;
    }
    const original = await Promise.all(ids.map(unit));
    const before = counts();
    await select(ids[2]);
    await type(".answer-editor textarea", "Unsent fixture draft");
    await enter(ids[2]);
    await poll("document.body.innerText.includes('No linked page')", "unmatched scheme notice");
    await poll("document.querySelector('.answer-editor textarea')?.value === 'Unsent fixture draft'", "opening repair preserves draft");
    await quiet(before, "opening unmatched scheme sends no calls");
    await button("Write manually");
    await poll("document.querySelector('.scheme-repair textarea')?.value === ''", "empty manual editor");
    await type(".scheme-repair textarea", "**Local rubric**");
    await apply(ids[2]);
    const staleEdit = { ...address(ids[2]), entry: "text", structureRevision: original[2].structureRevision ?? original[2].legacySchemeRevision, content: repaired };
    assert.ok(staleEdit.structureRevision);
    assert.equal((await ev("window.harness['schemeRepair:apply'](" + JSON.stringify(staleEdit) + ")")).ok, false);
    await button("Write manually");
    await poll("document.querySelector('.scheme-repair textarea')?.value === '**Local rubric**'", "manual rubric prefilled");
    await restore(ids[2]);
    await quiet(before, "manual entry and restore send no calls");
    await read(ids[2], across, true);
    await poll("document.querySelector('.scheme-repair textarea')?.value.includes('(i)') && document.querySelector('.scheme-repair textarea')?.value.includes('(ii)')", "extracted part labels in Markdown");
    await poll("[...document.querySelectorAll('input')].some(e=>/Printed maximum/.test(e.getAttribute('aria-label')||'') && e.value==='2')", "last-page total displayed before apply");
    await apply(ids[2]);
    const manual = (await unit(ids[2])).manualScheme;
    assert.deepEqual(manual.regions.map(r => r.pageNumber), [1, 2]);
    assert.equal(manual.content.schemeMaxMarks, 2);
    assert.equal(manual.content.schemeText, across.schemeText);
    check("cross-page selection preserves both ordered regions and last-page printed total");
    await restore(ids[2]);
    await poll("document.body.innerText.includes('No linked page')", "unmatched notice restored");
    assert.deepEqual(await unit(ids[2]), original[2]);
    check("unmatched restore returns original evidence");

    await close();
    await open();
    for (let i = 0; i < 2; i++) {
      await select(ids[i]);
      await type(".answer-editor textarea", answers[i]);
      await button("Send", ".answer-panel");
      await eventually(async () => (await answer(ids[i]))?.finalText === answers[i], "saved " + ids[i]);
    }
    await grade("Grade saved answers", [[ids[0], 1], [ids[1], 0]]);
    const baselineGrade = await row(ids[1]), sibling = await row(ids[0]), saved = await answer(ids[1]);
    const firstCount = counts();
    await enter(ids[1]);
    await quiet(firstCount, "opening wrong automatic scheme sends no calls");
    await read(ids[1], repaired);
    await button("Cancel");
    await poll("!document.querySelector('.scheme-repair') && document.querySelectorAll('.pdf-scroll').length === 1", "cancel exits repair and closes scheme pane");
    assert.deepEqual(await unit(ids[1]), original[1]);
    assert.deepEqual(await row(ids[1]), baselineGrade);
    check("cancel preserves automatic match and current grade");
    await enter(ids[1]);
    const beforeFail = counts();
    await drag(false);
    loop.fail = true;
    await button("Read selected area");
    await eventually(() => loop.reads.length === beforeFail[0] + 1, "failed read dispatched");
    await poll("document.body.innerText.includes('Could not read the selected area.')", "failed read notice");
    assert.deepEqual(await unit(ids[1]), original[1]);
    assert.deepEqual(await row(ids[1]), baselineGrade);
    check("failed read preserves automatic match and current grade");
    await button("Cancel");
    await poll("!document.querySelector('.scheme-repair') && document.querySelectorAll('.pdf-scroll').length === 1", "cancel after failed read closes scheme pane");
    await enter(ids[1]);
    // Vision intentionally makes a small transcription error. Correct it locally.
    await read(ids[1], content([criterion("chlorophyl")]));
    await type('.scheme-repair textarea', repaired.schemeText);
    await apply(ids[1]);
    assert.deepEqual((await unit(ids[1])).manualScheme.content, editedRepair);
    assert.deepEqual(await row(ids[1]), { unitId: ids[1], revision: saved.revision, state: "ungraded", grade: null, code: null });
    assert.equal((await unit(ids[1])).rubric.completeness, "complete");
    assert.equal((await unit(ids[1])).marks.status, "resolved");
    await quiet([firstCount[0] + 3, firstCount[1], firstCount[2]], "valid edited Markdown remains ungraded until explicit regrade");
    await poll("!document.querySelector('.pdf-overlay-box[data-unit-id=\"3(b)\"]')?.dataset.mark && document.querySelector('.pdf-overlay-box[data-unit-id=\"3(a)\"]')?.dataset.mark === 'full'", "target overlay loses obsolete score and sibling remains marked");
    assert.deepEqual(await row(ids[0]), sibling);
    assert.deepEqual(await answer(ids[1]), saved);
    check("edited preview saved; target score invalidated, sibling grade and answer unchanged");
    const beforeReopen = counts();
    await close();
    await open();
    await enter(ids[1]);
    await poll("document.body.innerText.includes('Manually linked')", "saved manual link after reopen");
    assert.deepEqual((await unit(ids[1])).manualScheme.content, editedRepair);
    assert.deepEqual(await answer(ids[1]), saved);
    await quiet(beforeReopen, "reopening saved repair issues no provider calls");
    await read(ids[1], repaired);
    await apply(ids[1]);
    assert.deepEqual((await unit(ids[1])).manualScheme.content, repaired);
    const regrade = await grade("Continue grading", [[ids[0], 1], [ids[1], 1]]);
    assert.deepEqual(regrade.map(r => r.unitId), [ids[1]]);
    assert.deepEqual(await row(ids[0]), sibling);
    assert.deepEqual(await unit(ids[0]), original[0]);
    await poll("document.querySelector('.pdf-overlay-box[data-unit-id=\"3(b)\"]')?.dataset.mark === 'full'", "new score shown on repaired question");
    check("explicit regrading changes only repaired question");
    await restore(ids[1]);
    assert.deepEqual(await unit(ids[1]), original[1]);
    assert.deepEqual(await row(ids[0]), sibling);
    check("restore returns automatic match without affecting sibling");
    assert.deepEqual(counts(), [5, 3, 0], "legacy repair retains its provider call budget");
    await button("Cancel");
    await select(ids[2]);
    await poll("document.querySelector('[data-testid=answer-allocation]')?.textContent === '2 marks · (i) 1, (ii) 1'", "question-child allocation");
    await type(".answer-editor textarea", answers[2]);
    await button("Send", ".answer-panel");
    await eventually(async () => (await answer(ids[2]))?.finalText === answers[2], "saved scoped answer");
    await eventually(async () => (await row(ids[2]))?.code === "E_GRADE_RUBRIC", "unresolved scope pre-dispatch review");
    await poll("document.querySelector('.pdf-overlay-box[data-unit-id=\\\"3(c)\\\"]')?.querySelector('.pdf-overlay-mark')?.textContent === 'Needs review' && !document.querySelector('.pdf-overlay-box[data-unit-id=\\\"3(c)\\\"]')?.dataset.mark", "neutral review badge");
    await poll("document.querySelector('[data-unit-id=\\\"3(c)\\\"][data-testid=grade-failure]')?.textContent.includes('Needs review')", "Grading tab typed review");
    const blockedCalls = counts();
    await button("Continue grading", "#session-panel-grading");
    await eventually(async () => !(await state()).running, "blocked grade settles");
    await quiet(blockedCalls, "blocked grade sends no provider request");
    await enter(ids[2]);
    await read(ids[2], fallbackRepair, true);
    await apply(ids[2]);
    const fixed = await unit(ids[2]);
    assert.equal(fixed.marks.maximum, 2);
    assert.deepEqual(fixed.marks.children, scope.children);
    assert.equal(fixed.rubric.schemeText, fallbackRepair.schemeText);
    await grade("Continue grading", [[ids[0], 1], [ids[1], 0], [ids[2], 2]]);
    const scopedGrade = (await row(ids[2])).grade;
    assert.equal(scopedGrade.schemeMaxMarks, null);
    assert.equal(scopedGrade.effectiveMaximum, 2);
    assert.equal(scopedGrade.maximumSource, "children");
    await poll("document.querySelector('.pdf-overlay-box[data-unit-id=\\\"3(c)\\\"]')?.querySelector('.pdf-overlay-mark')?.textContent === '2/2 · Full marks'", "saved effective denominator on overlay");
    await button("Question 3(c): 2/2 · Full marks. Grading feedback");
    await poll("document.querySelector('[data-testid=grade-score]')?.textContent === '2/2'", "saved denominator in feedback");
    check("scoped repair unlocks grading with saved fallback denominator in both views");
    await close();
    await open();
    await select(ids[2]);
    await poll("document.querySelector('.pdf-overlay-box[data-unit-id=\\\"3(c)\\\"]')?.querySelector('.pdf-overlay-mark')?.textContent === '2/2 · Full marks'", "saved fallback denominator survives reopen");
    await button("Analysis");
    try { await button("Analyze all again"); }
    catch (error) { console.error("Analysis control:", await ev("document.querySelector('#session-panel-analysis')?.innerText")); throw error; }
    await poll("document.querySelector('[role=dialog]')?.innerText.includes('Saved answers, scheme repairs and grades remain with the old run')", "fresh run warning");
    const beforeRerun = counts();
    await button("Not now", "[role=dialog]");
    assert.equal((await value("analysis:state", source)).runId, run.runId);
    await quiet(beforeRerun, "cancel fresh analysis keeps the old run and sends nothing");
    await button("Analyze all again");
    loop.rerun = true;
    await button("Start analysis", "[role=dialog]");
    let freshRun;
    await eventually(async () => {
      const result = await value("analysis:state", source);
      if (result.runId === run.runId || result.status !== "complete") return false;
      freshRun = result.runId; return true;
    }, "fresh run completes", 30000);
    assert.deepEqual([...loop.pages].sort((a,b) => a[0].localeCompare(b[0]) || a[1]-b[1]), [["question", 1], ["scheme", 1], ["scheme", 2]]);
    assert.deepEqual((await value("grading:state", { ...run, runId: freshRun })).rows, []);
    const freshUnits = await value("analysis:units", source);
    assert.equal(freshUnits.length, 3);
    assert.ok(freshUnits.every(u => !u.manualScheme));
    check("confirmed fresh analysis uses exactly three ordinary page calls with no copied repairs or grades");
    assert.deepEqual(loop.errors, []);
    assert.deepEqual(loop.other, []);
    assert.deepEqual(runtimeErrors, []);
    assert.deepEqual(counts(), [6, 4, 3], "six explicit repair reads, four grades and three fresh page calls");
    check("exactly six repair reads, four Grader calls, three analysis page calls, and " + loop.discovery + " model discovery requests");
    check("no extra provider routes or renderer exceptions");
  } finally { page?.close(); if (electron) await stop(electron); }
}

try {
  await withTestElectron("spm-scheme-repair-", (profile, launch, stop) => withProvider(loop => main(profile, launch, stop, loop)));
  check("isolated Electron profile removed");
} catch (error) {
  console.error("FAIL  " + (error.stack ?? error));
  process.exitCode = 1;
}
console.log(checks.length + " acceptance assertions passed");
