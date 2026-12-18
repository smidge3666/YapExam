// Phase 5d and Gates 6a/6b built Electron acceptance. Run after npm run build, on an isolated Linux display.
// Only the temporary main entry permits network access to this counted loopback fixture.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { seedVoicePaper } from "./smoke.mjs";
import { connectTestPage, eventually, freePort, openSessionByName, withTestElectron } from "./test-electron.mjs";

// --gate-8a reuses the same built app, paper setup, UI helpers and offline transport.
const recovery = process.argv.includes("--gate-8a") ? await import("./phase8-recovery.mjs") : null;
const exportGate = process.argv.includes("--gate-8b");
const viewerGate = process.argv.includes("--gate-8c");
const clearGradeGate = process.argv.includes("--clear-grade");
const popupRedrawGate = process.argv.includes("--popup-redraw");
const nonce = randomUUID().replaceAll("-", "");
const marks = {
  answer: "private-answer-" + nonce, prompt: "private-prompt-" + nonce,
  path: "/private/offline-" + nonce + "/paper.pdf", secret: "sk-offline-" + nonce,
};
const criterion = (id, text, tag = "b") => ({ id, text: `<${tag}>${text}</${tag}>`, marks: 1, options: [{ text, anchors: [text] }] });
const units = [
  { id: "1(a)", question: "Name the energy source and pigment.", cap: 2,
    criteria: [criterion("P1", "light energy"), criterion("P2", "chlorophyll", "u")],
    text: "light energy and green pigment. " + marks.answer, spans: ["light energy", null], award: 1, final: 1 },
  { id: "1(b)", question: "Name the gas released.", cap: 1,
    criteria: [criterion("P1", "oxygen")],
    text: "oxygen " + "This explanatory wording is not limited in Section B. ".repeat(35) + marks.answer,
    spans: ["oxygen"], award: 1, final: 1 },
  { id: "1(c)", question: "Give any valid points, maximum one mark.", cap: 1,
    criteria: [criterion("P1", "water"), criterion("P2", "carbon dioxide", "u")],
    text: "water and carbon dioxide. " + marks.answer, spans: ["water", "carbon dioxide"], award: 1, final: 1 },
];
const papers = [
  { subjectId: "5".repeat(32), sessionId: "a".repeat(32), runId: "offline-grade-a", name: "Offline grading A", units },
  { subjectId: "5".repeat(32), sessionId: "b".repeat(32), runId: "offline-grade-b", name: "Offline grading B", continuation: "1(b)", units: units.slice(0, 2) },
  { subjectId: "5".repeat(32), sessionId: "c".repeat(32), runId: "offline-grade-c", name: "Offline grading C", units: units.slice(0, 1) },
];
const address = ({ subjectId, sessionId, runId }) => ({ subjectId, sessionId, runId });
const results = [];
const check = (name, condition) => {
  assert.ok(condition, name);
  results.push(name);
  console.log("PASS  " + name);
};

// Small valid PDF with the same printed questions/rubric as committed page evidence.
function fixturePdf(...pages) {
  const literal = text => text.replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)");
  const content = lines => "BT /F1 14 Tf 45 750 Td (" + literal(lines[0]) + ") Tj " +
    lines.slice(1).map((line, i) => (i % 2 === 0 ? "0 -105 Td " : "0 -24 Td ") + "(" + literal(line) + ") Tj").join(" ") + " ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => (4 + i * 2) + " 0 R").join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...pages.flatMap((lines, i) => {
      const stream = content(lines);
      return [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
        "<< /Length " + Buffer.byteLength(stream) + " >>\nstream\n" + stream + "\nendstream"];
    }),
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => {
    const offset = Buffer.byteLength(pdf);
    pdf += (i + 1) + " 0 obj\n" + object + "\nendobj\n";
    return offset;
  });
  return Buffer.from(pdf + `xref\n0 ${objects.length + 1}\n` + "0000000000 65535 f \n" +
    offsets.map(offset => String(offset).padStart(10, "0") + " 00000 n \n").join("") +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n` + Buffer.byteLength(pdf) + "\n%%EOF\n");
}

async function seed(userData, paper) {
  const longPaper = viewerGate && paper === papers[2];
  const question = longPaper ? await readFile("fixtures/40-scan.pdf") : fixturePdf(["Section B", ...paper.units.flatMap(u => [u.id + " " + u.question, "Marks: " + u.cap])],
    ...(paper.continuation ? [[paper.continuation + " (continued)"]] : []));
  const scheme = longPaper ? await readFile("fixtures/40-text.pdf") : fixturePdf(["Section B", ...paper.units.flatMap(u => [u.id + " " + u.criteria.map(c => c.text.replace(/<[^>]+>/g, "")).join("; "), "Maximum: " + u.cap])]);
  const base = u => ({ unitId: u.id, isContinuation: false, questionText: null, box: null, questionMarks: null,
    schemeMaxMarks: null, figureRefs: [], requiresVisualGrading: false });
  const page = (slot, rows) => ({ pageKind: slot, sectionHeading: "Section B", sectionTag: "B", figures: [], units: rows });
  paper.dir = await seedVoicePaper(userData, { ...address(paper), unitId: paper.units[0].id }, question, paper.name, true, {
    schemeBytes: scheme, fixturePages: {
      "q:01": page("question", paper.units.map((u, i) => ({ ...base(u), questionText: u.question,
        questionMarks: u.cap, box: [0.06, 0.19 + i * 0.153, 0.86, 0.12] }))),
      ...(paper.continuation ? { "q:02": page("question", [{ ...base({ id: paper.continuation }), isContinuation: true, box: [0.06, 0.08, 0.86, 0.12] }]) } : {}),
      "s:01": page("scheme", paper.units.map((u, i) => ({ ...base(u), box: [0.06,0.12+i*0.153,0.86,0.14], schemeMaxMarks: u.cap, schemeText: (u.cap < u.criteria.length ? "Any 1 [Max 1]\n\n" : "") + u.criteria.map(c => c.id + ": " + c.text.replace(/<b>(.*?)<\/b>/g, "**$1**") + " [1]").join("\n\n") }))),
    },
  });
}

async function withProvider(run) {
  const loop = { requests: [], held: null, errors: [], holdNext: false, failNext: false, other: 0 };
  const server = createServer(async (req, res) => {
    try {
      if (req.url === "/v1/models") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "offline-grader", context_length: 128000 }] }));
      if (req.url !== "/v1/chat/completions") { loop.other++; return res.writeHead(404).end(); }
      let body = "";
      for await (const chunk of req) body += chunk;
      const request = JSON.parse(body);
      const user = request.messages.find(m => m.role === "user").content;
      assert.ok(user.includes("\n<exam_schema_context>"));
      const input = JSON.parse(user.split("\n<exam_schema_context>")[0]);
      const unit = units.find(u => u.question === input.questionText);
      loop.requests.push({ unitId: unit?.id, text: input.studentAnswer });
      assert.equal(request.model, "offline-grader");
      assert.equal(req.headers.authorization, "Bearer " + marks.secret);
      assert.ok(JSON.stringify(request.messages).includes(marks.prompt), "fresh prompt marker was dispatched");
      assert.ok(unit && input.studentAnswer === unit.text, "grading uses the exact committed fixture answer");
      assert.equal(input.sectionPolicy, undefined);
      assert.equal(input.effectiveMaxMarks, unit.cap);
      const reply = { status: "graded", items: unit.criteria.map((c, i) => ({ id: c.id, scope: null, availableMarks: 1,
        awardedMarks: unit.spans[i] && i < unit.cap ? 1 : 0, reason: unit.spans[i] ? (i < unit.cap ? "Correct: " + unit.spans[i] : "Correct; cap reached") : "Missing: " + c.text.replace(/<[^>]+>/g, "") })), totalAward: unit.final, confidence: 0.8 };
      const finish = () => {
        if (res.destroyed) return;
        const prefix = { id: "offline-grade", object: "chat.completion.chunk", created: 1, model: request.model };
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write("data: " + JSON.stringify({ ...prefix, choices: [{ index: 0, delta: { role: "assistant", content: JSON.stringify(reply) }, finish_reason: null }] }) + "\n\n");
        res.write("data: " + JSON.stringify({ ...prefix, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 80, completion_tokens: 20 } }) + "\n\n");
        res.end("data: [DONE]\n\n");
      };
      if (loop.failNext) {
        loop.failNext = false;
        return res.writeHead(503, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: Object.values(marks).join(" ") } }));
      }
      if (loop.holdNext || loop.holdUnit === unit.id) {
        loop.holdNext = false;
        loop.holdUnit = null;
        const held = { finish, closed: false };
        loop.held = held;
        res.once("close", () => held.closed = true);
        return;
      }
      finish();
    } catch (error) {
      loop.errors.push(error.message);
      if (!res.headersSent && !res.destroyed) res.writeHead(500).end();
      else res.destroy();
    }
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  loop.port = server.address().port;
  try { await run(loop); }
  finally { await new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }); }
}

async function main(userData, launch, stop, loop) {
  for (const paper of papers) await seed(userData, paper);
  const [A, B, C] = papers;
  await writeFile(join(userData, "subjects", A.subjectId, "subject.json"), JSON.stringify({
    version: 1, id: A.subjectId, name: "Offline grading", createdAt: new Date().toISOString(), sessionCount: 3,
    settings: { schemaId: "spm-science-en", roleOverrides: {}, customModels: [] },
  }));
  await mkdir(join(userData, "agents"), { recursive: true });
  await writeFile(join(userData, "agents", "grader.md"), (await readFile("resources/agents/grader.md", "utf8")) + "\n" + marks.prompt + "\n");
  const entry = join(dirname(userData), "phase5-main.mjs");
  const witness = join(dirname(userData), "grade-commit-witness");
  const destination = join(dirname(userData), "export.json"), speechKey = "offline-speech-" + nonce;
  await writeFile(entry, [
    "import { app, dialog, session, ipcMain } from 'electron';",
    ...(popupRedrawGate ? [
      // Hold only the selected-answer read reply after a committed setup grade. This creates
      // a deterministic late saved-answer overlay update without changing production code.
      "let graded = false; const register = ipcMain.handle.bind(ipcMain); ipcMain.handle = (channel, fn) => register(channel, async (event, request) => { const result = await fn(event, request); if (channel === 'grading:start' && result?.ok) graded = true; if (graded && channel === 'answer:get' && result?.ok && result.value?.answer) await new Promise(resolve => setTimeout(resolve, 3000)); return result; });",
    ] : []),
    ...(exportGate ? [`const picks = ['', ${JSON.stringify(destination + '.blocked.json')}, ${JSON.stringify(destination)}];
      dialog.showSaveDialog = async () => { const filePath = picks.shift(); if (filePath === undefined) throw Error('Unexpected extra dialog'); return { canceled:!filePath, filePath }; };`] : []),
    "app.commandLine.appendSwitch('disable-background-networking');",
    "app.commandLine.appendSwitch('no-proxy-server');",
    "app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1');",
    "const nativeFetch = fetch;",
    "globalThis.fetch = (input, init) => {",
    " const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);",
    ...(exportGate ? [` if (url.href === 'https://api.deepgram.com/v1/auth/token') return Promise.resolve(new Response(null, {status: new Headers(init?.headers).get('Authorization') === ${JSON.stringify('Token ' + speechKey)} ? 200 : 401}));`] : []),
    " if (url.origin !== 'http://127.0.0.1:" + loop.port + "') throw Error('Blocked non-fixture network route');",
    " return nativeFetch(input, { ...init, redirect: 'error' });",
    "};",
    "globalThis.WebSocket = new Proxy(WebSocket, { construct() { throw Error('Blocked STT route'); } });",
    "void app.whenReady().then(() => session.defaultSession.webRequest.onBeforeRequest(({ url }, callback) => callback({ cancel: /^(https?|wss?):/.test(url) })));",
    ...(recovery ? [`(await import(${JSON.stringify(new URL("./phase8-recovery.mjs", import.meta.url).href)})).installCommitProbe(${JSON.stringify(B.dir)}, ${JSON.stringify(witness)});`] : []),
    "await import(" + JSON.stringify(new URL("../out/main/index.mjs", import.meta.url).href) + ");",
  ].join("\n"));
  let electron, page, debugPort;
  const runtimeErrors = [];
  const headless = process.env.YAPEXAM_TEST_HEADLESS === "1";
  // CDP tests renderer keyboard behavior, not native OS-level input delivery.
  if (headless) console.log("HEADLESS: CDP keyboard input; native OS input is NOT certified");
  const pressKey = async key => {
    if (!headless) { execFileSync("xdotool", ["key", key]); return; }
    const keys = { Return: ["Enter", "Enter", 13], space: [" ", "Space", 32], Escape: ["Escape", "Escape", 27] };
    const [value, code, vk] = keys[key];
    await page.send("Input.dispatchKeyEvent", {type:"keyDown", key:value, code, windowsVirtualKeyCode:vk, ...(key === "Return" ? {text:"\r"} : key === "space" ? {text:" "} : {})});
    await page.send("Input.dispatchKeyEvent", {type:"keyUp", key:value, code, windowsVirtualKeyCode:vk});
  };
  const evaluate = expression => page.evaluate(expression);
  const poll = (expression, label) => eventually(() => evaluate("Boolean(" + expression + ")"), label, 15000);
  const value = async (name, args) => {
    const result = await evaluate("window.harness[" + JSON.stringify(name) + "](" + JSON.stringify(args) + ")");
    assert.ok(result?.ok, name + ": " + (result?.error?.code ?? "missing result"));
    return result.value;
  };
  const state = paper => value("grading:state", address(paper));
  const boot = async () => {
    const port = debugPort = await freePort();
    electron = launch(port, ["ignore", "ignore", "pipe"], entry, ["--password-store=basic", ...(viewerGate ? ["--disable-gpu", "--disable-software-rasterizer", "--use-gl=disabled", "--disable-gpu-compositing"] : [])]);
    let startup = "";
    electron.stderr.on("data", chunk => startup = (startup + chunk).slice(-2000));
    try { page = await connectTestPage(port, electron); }
    catch (error) { throw Error(error.message + "\n" + startup); }
    page.listeners.add(msg => {
      if (msg.method === "Runtime.exceptionThrown") runtimeErrors.push(msg.params.exceptionDetails.text);
    });
    await page.send("Runtime.enable");
    await page.send("Page.bringToFront");
    await poll("window.harness && document.querySelector('button[title=Settings]')", "renderer shell ready");
  };
  const button = (label, container = ".answer-panel") => eventually(() => evaluate(
    "(() => { const b = [...document.querySelectorAll(" + JSON.stringify(container + " button") + ")].find(e => e.textContent.trim() === " +
    JSON.stringify(label) + " || e.getAttribute('aria-label') === " + JSON.stringify(label) + "); if (!b || b.disabled) return false; b.click(); return true; })()"), "click " + label);
  const open = async paper => {
    await evaluate("document.querySelector('button[title=\"Show sidebar\"]')?.click()");
    assert.ok((await evaluate(openSessionByName(paper.name))).clicked);
    await poll("document.querySelector('.question-paper-page .page-bar h1')?.textContent === " + JSON.stringify(paper.name), "open " + paper.name);
    await poll("document.querySelectorAll('.pdf-overlay-box').length === " + (paper.units.length + Number(!!paper.continuation)), "all fixture overlays");
    await poll("document.querySelector('#session-tab-grading')?.getAttribute('aria-selected') === 'true' && !document.querySelector('#session-panel-grading').hidden", "Grading is the default sidebar tab");
    await evaluate("document.querySelector('#session-tab-analysis').click()");
    await poll("!document.querySelector('#session-panel-analysis').hidden && document.querySelector('#session-panel-grading').hidden", "Analysis tab remains accessible");
    await evaluate("document.querySelector('#session-tab-grading').click()");
  };
  const select = async (paper, index) => {
    await evaluate("document.querySelectorAll('.pdf-overlay-box')[" + index + "].click()");
    await poll("document.querySelector('.answer-panel')?.getAttribute('aria-label').includes(" + JSON.stringify(paper.units[index].id) + ") && document.querySelector('.answer-editor textarea') && !document.querySelector('.answer-editor textarea').readOnly", "selected answer");
  };
  const savedControl = (selector = '.pdf-overlay-box[aria-pressed="true"]') => `${selector} ~ .pdf-overlay-saved-control:not([hidden])`;
  const saved = async (text, { selector, key, pointer = false, keepOpen = false } = {}) => {
    const q = JSON.stringify(savedControl(selector));
    await poll(`document.querySelector(${q})`, "selected saved-answer disclosure");
    await evaluate(`document.querySelector(${q}).scrollIntoView({block:'center',inline:'nearest'})`);
    if (key) {
      await page.send("Page.bringToFront");
      await evaluate(`document.querySelector(${q}).focus()`);
      await poll(`document.hasFocus() && document.activeElement === document.querySelector(${q})`, "native focus on saved-answer disclosure");
      await pressKey(key);
    } else if (pointer) {
      const point = await eventually(() => evaluate(`(() => {
        const b = document.querySelector(${q}); const box = b.parentElement.querySelector('.pdf-overlay-box');
        const r = b.getBoundingClientRect(); const br = box.getBoundingClientRect();
        const x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2;
        if (Math.abs(r.right - br.right) > 1 || Math.abs(r.top - br.top) > 1 || !b.contains(document.elementFromPoint(x,y))) return null;
        return {x,y};
      })()`), "top-right saved-answer button receives pointer").catch(async error => {
        const geometry = await evaluate(`(() => { const b=document.querySelector(${q}); if(!b)return {missing:true}; const box=b.parentElement.querySelector('.pdf-overlay-box'); const r=b.getBoundingClientRect(); const br=box.getBoundingClientRect(); const x=(r.left+r.right)/2,y=(r.top+r.bottom)/2; const hit=document.elementFromPoint(x,y); return {button:r.toJSON(),box:br.toJSON(),x,y,viewport:[innerWidth,innerHeight],screen:[screen.width,screen.height],hit:hit?.outerHTML.slice(0,300),hitInside:b.contains(hit),delta:[r.right-br.right,r.top-br.top]}; })()`);
        throw Error(error.message + " geometry=" + JSON.stringify(geometry));
      });
      await page.send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, ...point });
      await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, ...point });
    } else await poll(`(() => { const b = document.querySelector(${q}); if (!b) return false;
      if (b.getAttribute('aria-expanded') !== 'true') { b.scrollIntoView({block:'center',inline:'nearest'}); b.click(); }
      return b.getAttribute('aria-expanded') === 'true' && document.querySelector('[data-testid=saved-answer-text]')?.textContent === ${JSON.stringify(text)};
    })()`, "saved answer disclosure after commit");
    await poll(`document.querySelector(${q})?.getAttribute('aria-expanded') === 'true' && document.querySelector('[data-testid=saved-answer-text]')?.textContent === ${JSON.stringify(text)} && !document.querySelector('.answer-panel .answer-saved') && !document.querySelector('.pdf-grade-feedback')`, "exact committed saved answer, separate from composer and grade");
    if (!keepOpen) {
      await evaluate(`document.querySelector(${q}).click()`);
      await poll("!document.querySelector('.pdf-saved-answer')", "saved-answer toggles closed");
    }
  };
  const answerAll = async paper => {
    const before = loop.requests.length;
    for (const [i, unit] of paper.units.entries()) {
      await select(paper, i);
      await evaluate("(() => { const el = document.querySelector('.answer-editor textarea'); el.focus(); el.select(); })()");
      await page.send("Input.insertText", { text: unit.text });
      await poll("document.querySelector('.answer-editor textarea').value === " + JSON.stringify(unit.text), "typed fixture answer");
      await button("Send");
      await saved(unit.text);
    }
    check(paper.name + ": all answers saved, Send produced zero grader calls", loop.requests.length === before);
  };
  const logSelector = ".agent-log-panel";
  const openLog = async () => {
    if (!await evaluate("Boolean(document.querySelector(" + JSON.stringify(logSelector) + ")?.open)")) {
      await page.send("Page.bringToFront");
      await poll("document.querySelector('.agent-log-toggle')", "agent log disclosure exists");
      await evaluate("document.querySelector('.agent-log-toggle').focus()");
      await poll("document.hasFocus() && document.activeElement === document.querySelector('.agent-log-toggle')", "native focus on summary");
      await pressKey("Return");
      await poll("document.querySelector('.agent-log-panel')?.open", "keyboard-open agent log");
    }
  };
  const progress = (marked, total) => poll("document.querySelector('[data-testid=grading-progress]')?.textContent.includes(" +
    JSON.stringify(marked + " of " + total + " marked") + ")", "grading progress " + marked + "/" + total);
  const waitState = (paper, predicate, label) => eventually(async () => {
    const s = await state(paper); return predicate(s) ? s : null;
  }, label, 15000);
  const feedbackButton = (selector = '.pdf-overlay-box[aria-pressed="true"][data-mark]') => `${selector} + .pdf-overlay-score-control`;
  const openFeedback = async (selector = undefined, key = undefined) => {
    const control = feedbackButton(selector);
    const q = JSON.stringify(control);
    await poll(`document.querySelector(${q}) && !document.querySelector(${q}).hidden`, "selected score disclosure");
    await evaluate(`document.querySelector(${q}).scrollIntoView({block:'center',inline:'nearest'})`);
    if (key) {
      await page.send("Page.bringToFront");
      await evaluate(`document.querySelector(${q}).focus()`);
      await poll(`document.hasFocus() && document.activeElement === document.querySelector(${q})`, "native focus on score disclosure");
      await pressKey(key);
    } else await evaluate(`(() => { const b = document.querySelector(${q}); if (b.getAttribute('aria-expanded') !== 'true') b.click(); })()`);
    await poll(`document.querySelector(${q})?.getAttribute('aria-expanded') === 'true' && document.querySelector('[data-testid=grade-review]')`, "score disclosure opens review");
  };
  const closeFeedback = () => poll("!document.querySelector('.pdf-grade-feedback') && !document.querySelector('[data-testid=grade-review]')", "feedback popup dismissed");
  const score = (final, cap) => poll("document.querySelector('[data-testid=grade-score]')?.textContent.includes(" +
    JSON.stringify(final + "/" + cap) + ")", "visible score " + final + "/" + cap);
  const committed = s => s.rows.filter(r => r.state === "committed").length;
  const verifyScores = async paper => {
    const s = await waitState(paper, s => !s.running && committed(s) === paper.units.length, "all grades committed");
    for (const [i, u] of paper.units.entries()) {
      const grade = s.rows.find(r => r.unitId === u.id)?.grade;
      assert.ok(grade, "missing grade " + u.id);
      assert.deepEqual([grade.awardedMarks, grade.finalMarks, grade.schemeMaxMarks], [u.award, u.final, u.cap]);
      assert.equal(grade.sectionPolicy, undefined);
      assert.deepEqual(grade.items.map(c => c.awardedMarks), u.spans.map((span,i) => span && i < u.cap ? 1 : 0));
      assert.deepEqual(grade.confidence, { source: "grader_estimate", value: 0.8 });
      await select(paper, i);
      await openFeedback();
      await score(u.final, u.cap);
    }
    await progress(paper.units.length, paper.units.length);
  };
  const logRows = (paper) => value("agentLog:read", { subjectId: paper.subjectId, sessionId: paper.sessionId, limit: 100 });
  const noMarkers = contents => Object.values(marks).every(marker => !contents.includes(marker)) && !contents.includes(userData);
  const noExtra = async (count, label) => {
    await sleep(1100);
    check(label, loop.requests.length === count);
  };
  const review = async (paper, index, language) => {
    const unit = paper.units[index];
    const selector = `.pdf-overlay-box[data-unit-id="${unit.id}"]`;
    const snapshot = `(() => { const root = document.querySelector('[data-testid=grade-review]'); if (!root) return null; return {score:root.querySelector('[data-testid=grade-score]')?.textContent.trim(), items:[...root.querySelectorAll('.grade-items li')].map(e=>e.textContent.trim())}; })()`;
    const verify = async () => {
      await poll(`document.querySelector('.answer-panel')?.getAttribute('aria-label').includes(${JSON.stringify(unit.id)})`, "review selected unit");
      const result = await eventually(async () => { const s = await evaluate(snapshot); return s?.score === `${unit.final}/${unit.cap}` && s.items.length === unit.criteria.length && s; }, "saved review score and mark items");
      for (const [i,item] of result.items.entries()) assert.ok(item.includes(unit.criteria[i].id) && item.includes((unit.spans[i] && i < unit.cap ? 1 : 0) + "/1"));
      return result;
    };
    const before = loop.requests.length;
    await select(paper, index);
    // Selecting a question opens its editor but does not automatically disclose feedback.
    if (await evaluate("Boolean(document.querySelector('.pdf-grade-feedback'))")) {
      await evaluate("document.querySelector('.pdf-overlay-score-control[aria-expanded=true]').click()");
    }
    await closeFeedback();
    await saved(unit.text, { selector, pointer: true, keepOpen: true });
    await openFeedback(selector);
    const clicked = await verify();
    await poll("!document.querySelector('.pdf-saved-answer')", "score disclosure replaces saved-answer popup");
    await evaluate("document.querySelector('.pdf-overlay-score-control[aria-expanded=true]').click()");
    await closeFeedback();
    await openFeedback(selector);
    await evaluate("document.querySelector('.answer-panel').dispatchEvent(new PointerEvent('pointerdown', {bubbles:true}))");
    await closeFeedback();
    check(`${language}: score toggles and outside pointer closes feedback`, true);
    // Without an active composer the ordinary accessible Space action still selects
    // a question. Once selected, the default mic binding owns Space; use Enter
    // for keyboard question navigation and opening grade/saved disclosures.
    await evaluate("document.querySelector('.answer-close').click()");
    await poll("!document.querySelector('.answer-panel')", "composer closed for native Space");
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await pressKey("space");
    await poll(`document.querySelector(${JSON.stringify(selector)})?.getAttribute('aria-pressed') === 'true'`, "Space selects without active mic");
    for (const key of ["Return"]) {
      await select(paper, (index + 1) % paper.units.length);
      await page.send("Page.bringToFront");
      await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
      await poll(`document.hasFocus() && document.activeElement === document.querySelector(${JSON.stringify(selector)})`, "native focus on question box");
      await pressKey(key);
      await poll(`document.querySelector(${JSON.stringify(selector)})?.getAttribute('aria-pressed') === 'true'`, "keyboard selects question");
      await closeFeedback();
      await openFeedback(selector, key);
      assert.deepEqual(await verify(), clicked);
      await pressKey("Escape");
      await closeFeedback();
      await poll(`document.activeElement === document.querySelector(${JSON.stringify(feedbackButton(selector))})`, "Escape restores disclosure focus");
      check(`${language}: ${headless ? "CDP" : "native"} ${key} selects question and opens same saved feedback; Escape closes`, true);
    }
    for (const key of ["Return"]) {
      await saved(unit.text, { selector, key, keepOpen: true });
      await pressKey("Escape");
      await poll(`!document.querySelector('.pdf-saved-answer') && document.activeElement === document.querySelector(${JSON.stringify(savedControl(selector))})`, "Escape restores saved-answer disclosure focus");
    }
    await saved(unit.text, { selector, keepOpen: true });
    await evaluate("document.querySelector('.answer-panel').dispatchEvent(new PointerEvent('pointerdown', {bubbles:true}))");
    await poll("!document.querySelector('.pdf-saved-answer')", "outside pointer dismisses saved answer");
    await saved(unit.text, { selector, keepOpen: true });
    await select(paper, (index + 1) % paper.units.length);
    await poll(`!document.querySelector('.pdf-saved-answer') && !document.querySelector(${JSON.stringify(savedControl(selector))})`, "selection removes previous saved-answer disclosure");
    await select(paper, index);
    await saved(unit.text, { selector });
    check(`${language}: saved-answer click, Return, Escape, outside pointer and selection preserve exact committed text independently of grades; Space selects without an active composer`, true);
    await noExtra(before, `${language}: review click and keyboard actions make zero additional calls`);
  };
  const paletteAcceptance = async () => {
    const before = loop.requests.length;
    const defaults = {
      full: { border: "#166534", fill: "#dcfce7", borderOpacity: 100, fillOpacity: 15 },
      partial: { border: "#854d0e", fill: "#fef08a", borderOpacity: 100, fillOpacity: 15 },
      zero: { border: "#991b1b", fill: "#fee2e2", borderOpacity: 100, fillOpacity: 15 },
      unknownMax: { border: "#525252", fill: "#dddddd", borderOpacity: 100, fillOpacity: 15 },
      ungraded: { border: "#7f7f7f", fill: "#ffffff", borderOpacity: 100, fillOpacity: 3 },
    };
    const shared = Object.fromEntries(Object.entries(defaults).map(([kind, style]) => [kind, { ...style, borderOpacity: 65, fillOpacity: 37 }]));
    const custom = { ...shared,
      full: { ...shared.full, border: "#123456", fill: "#abcdef" },
      partial: { ...shared.partial, border: "#654321", fill: "#fedcba" },
    };
    const fields = { border: "border-hex", fill: "fill-hex" };
    const storage = () => evaluate("JSON.parse(localStorage.getItem('yapexam-overlay-palette'))");
    const settings = async () => {
      await evaluate("document.querySelector('button[title=Settings]').click()");
      await poll("[...document.querySelectorAll('[role=tab]')].some(b=>b.textContent.trim()==='Appearance')", "Settings tabs");
      await evaluate("[...document.querySelectorAll('.settings-nav [role=tab]')].find(b=>b.textContent.trim()==='Appearance').click()");
      await poll("document.querySelector('[data-testid=overlay-palette]') && document.querySelector('.settings-nav [role=tab][aria-selected=true]')?.textContent === 'Appearance'", "Settings Appearance palette");
    };
    const reopen = async () => {
      await evaluate("document.querySelector('button[title=\"Close settings\"]').click()");
      await open(A);
      await select(A, 0);
    };
    const state = async kind => {
      await evaluate(`document.querySelector('[data-testid=overlay-state-${kind}]').click()`);
      await poll(`document.querySelector('[data-testid=overlay-style-${kind}]') && document.querySelectorAll('.overlay-style-preview').length === 1`, `single ${kind} preview`);
    };
    const controls = async expected => {
      for (const [kind, style] of Object.entries(expected)) {
        await state(kind);
        for (const [key, suffix] of Object.entries(fields)) {
          const selector = `[data-testid=overlay-${kind}-${suffix}]`;
          await poll(`document.querySelector(${JSON.stringify(selector)})?.value === ${JSON.stringify(String(style[key]))}`, `palette ${kind} ${key}`);
        }
        for (const [key, suffix] of Object.entries({ borderOpacity: "border-opacity", fillOpacity: "fill-opacity" }))
          await poll(`document.querySelector('[data-testid=overlay-${suffix}]')?.value === ${JSON.stringify(String(style[key]))}`, `shared ${kind} ${key}`);
      }
      assert.deepEqual(await storage(), expected);
    };
    const edit = async (kind, style) => {
      await state(kind);
      for (const [key, suffix] of Object.entries(fields)) {
        const selector = `[data-testid=overlay-${kind}-${suffix}]`;
        await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(String(style[key]))}); el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true})); })()`);
        await poll(`JSON.parse(localStorage.getItem('yapexam-overlay-palette'))[${JSON.stringify(kind)}][${JSON.stringify(key)}] === ${JSON.stringify(style[key])}`, `persist ${kind} ${key} from control`);
      }
    };
    const opacity = async (suffix, value) => {
      const selector = `[data-testid=overlay-${suffix}]`;
      await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(String(value))}); el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true})); })()`);
    };
    const visual = async (selector, style) => {
      // Normalize computed colors through canvas pixels so rgb(), rgba(), and color(srgb ...) compare alike.
      const result = await evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)}); const s = getComputedStyle(el);
        const ctx = document.createElement('canvas').getContext('2d');
        const pixel = color => { ctx.clearRect(0,0,1,1); ctx.fillStyle=color; ctx.fillRect(0,0,1,1); return [...ctx.getImageData(0,0,1,1).data]; };
        const mix = (hex, opacity) => 'color-mix(in srgb,'+hex+' '+opacity+'%,transparent)';
        const expected = ${JSON.stringify(style)};
        return { border:pixel(s.borderTopColor), fill:pixel(s.backgroundColor), expectedBorder:pixel(mix(expected.border,expected.borderOpacity)), expectedFill:pixel(mix(expected.fill,expected.fillOpacity)), badge:el.querySelector('.pdf-overlay-mark')?.textContent, selected:el.getAttribute('aria-pressed'), borderStyle:s.borderTopStyle };
      })()`);
      assert.deepEqual(result.border, result.expectedBorder, selector + " border");
      assert.deepEqual(result.fill, result.expectedFill, selector + " fill");
      return { badge: result.badge, selected: result.selected, borderStyle: result.borderStyle };
    };
    const actual = async expected => {
      await poll("document.querySelector('.pdf-overlay-box[data-mark=full]') && document.querySelector('.pdf-overlay-box[data-mark=partial]')", "committed full and partial overlays");
      return Promise.all([visual('.question-paper-page .pdf-overlay-box[data-mark=full]', expected.full), visual('.question-paper-page .pdf-overlay-box[data-mark=partial]', expected.partial)]);
    };
    await select(A, 0);
    const original = await actual(defaults);
    await settings();
    await controls(defaults);
    await state("zero");
    await visual('[data-testid=overlay-style-zero] .pdf-overlay-box', defaults.zero);
    check("Appearance defaults match computed full, partial and zero colors and opacity", true);
    await edit("full", custom.full);
    await edit("partial", custom.partial);
    assert.deepEqual(await storage(), { ...defaults, full: { ...defaults.full, border: custom.full.border, fill: custom.full.fill }, partial: { ...defaults.partial, border: custom.partial.border, fill: custom.partial.fill } });
    await opacity("border-opacity", 65);
    await opacity("fill-opacity", 37);
    await controls(custom);
    await state("zero");
    await visual('[data-testid=overlay-style-zero] .pdf-overlay-box', custom.zero);
    await reopen();
    assert.deepEqual(await actual(custom), original);
    check("Appearance edits change actual full/partial border and fill colors and opacity without changing badge text or selection", true);
    // Graceful close flushes Chromium local storage before starting a new renderer/profile visit.
    const exited = new Promise(resolve => electron.once("close", (code, signal) => resolve({ code, signal })));
    await evaluate("void window.harness['window:close']()").catch(error => { if (!/CDP disconnected/.test(error.message)) throw error; });
    assert.deepEqual(await Promise.race([exited, sleep(10000, "timeout", { ref: false })]), { code: 0, signal: null });
    await stop(electron); page.close();
    await boot(); await open(A); await select(A, 0);
    assert.deepEqual(await actual(custom), original);
    await settings(); await controls(custom);
    check("custom palette persists through Electron restart and paper reopen", true);
    await state("full");
    await evaluate("document.querySelector('[data-testid=overlay-full-reset]').click()");
    const partialOnly = { ...custom, full: shared.full };
    await controls(partialOnly); await reopen();
    assert.deepEqual(await actual(partialOnly), original);
    check("individual reset restores only full state and leaves partial customization", true);
    await settings(); await evaluate("document.querySelector('[data-testid=overlay-reset-all]').click()");
    await controls(defaults); await reopen();
    assert.deepEqual(await actual(defaults), original);
    check("global reset restores every default and actual overlay styles", true);
    await noExtra(before, "palette edits, restart and resets make zero additional provider calls");
  };
  try {
    await boot();
    const provider = await value("provider:save", { id: null, label: "Offline grading loopback", baseUrl: "http://127.0.0.1:" + loop.port + "/v1",
      apiKey: marks.secret, thinkingLevelMap: { off: "off", low: "low", medium: "medium", high: "high" } });
    await value("settings:updateRoleRouting", { routing: { grader: { model: { providerId: provider.id, modelId: "offline-grader" },
      thinking: { kind: "preset", level: "off" }, temperature: null, maxOutputTokens: 2048 } } });
    if (popupRedrawGate) {
      await open(C); await answerAll(C); await button("Grade saved answers", "#session-panel-grading"); await verifyScores(C);
      const before = await state(C);
      await button("Close", ".page-bar"); await poll("!document.querySelector('.question-paper-page')", "paper closed");
      await open(C); await select(C, 0);
      await poll("!document.querySelector('.pdf-overlay-saved-control:not([hidden])')", "saved-answer metadata still pending");
      await openFeedback(); await score(1,2);
      await evaluate(`window.popupWitness = {host:document.querySelector('.pdf-grade-feedback'),anchor:document.querySelector(${JSON.stringify(feedbackButton())})}`);
      await poll("document.querySelector('.pdf-overlay-saved-control:not([hidden])')", "late saved-answer metadata arrived");
      await poll(`document.querySelector(${JSON.stringify(feedbackButton())}) !== window.popupWitness.anchor && document.querySelector('.pdf-grade-feedback') === window.popupWitness.host && document.querySelector(${JSON.stringify(feedbackButton())})?.getAttribute('aria-expanded') === 'true'`, "replacement anchor retains open region");
      await sleep(800); await score(1,2);
      assert.equal(await evaluate("document.querySelector('.pdf-grade-feedback') === window.popupWitness.host"), true);
      assert.deepEqual(await state(C), before);
      check("actual late saved-answer overlay redraw preserves popup host, replacement anchor and durable grade for 800ms", loop.requests.length === 1);
      await evaluate(`document.querySelector(${JSON.stringify(feedbackButton())}).focus()`);
      await page.send("Input.dispatchKeyEvent", {type:"keyDown",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
      await page.send("Input.dispatchKeyEvent", {type:"keyUp",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
      await closeFeedback();
      check("replacement score control still closes via Escape with no other requests", !loop.other && !loop.errors.length && !runtimeErrors.length && loop.requests.length === 1);
      for (const [width, height] of [[800,600], [1024,540], [1440,900], [1920,1080]]) {
        await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
        await sleep(300);
        for (const zoom of [0.5, 2]) {
          await evaluate(`document.querySelector(${JSON.stringify(feedbackButton())}).scrollIntoView({block:"center",inline:"center"})`);
          await openFeedback();
          const result = await evaluate(`(async () => {
            const viewer = document.querySelector(".question-pane .pdf-viewer");
            const badge = () => viewer.querySelector(".pdf-overlay-score-control:not([hidden])");
            const anchor = badge().getBoundingClientRect();
            const point = {clientX:anchor.x+5, clientY:anchor.y+5};
            for (let i=0; i<15; i++) badge().dispatchEvent(new WheelEvent("wheel", {
              bubbles:true, cancelable:true, ctrlKey:true, deltaY:${zoom === 2 ? -100 : 100}, ...point
            }));
            await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
            const box = viewer.querySelector('.pdf-overlay-box[aria-pressed=true]').getBoundingClientRect();
            const score = badge().getBoundingClientRect(), popup = document.querySelector('.pdf-feedback')?.getBoundingClientRect();
            const pane = viewer.querySelector('.pdf-scroll').getBoundingClientRect();
            return { zoom: Number(viewer.querySelector('select').value),
              aligned: Math.abs(box.left-score.left)<2 && Math.abs(box.top-score.top)<2,
              clamped: popup ? popup.left>=pane.left && popup.right<=Math.min(innerWidth,pane.right)+1 &&
                popup.top>=pane.top && popup.bottom<=pane.bottom+1 : badge().getAttribute("aria-expanded")==="false",
              box:box.toJSON(), score:score.toJSON(), popup:popup?.toJSON() };
          })()`);
          assert.ok(result.zoom === zoom && result.aligned && result.clamped, JSON.stringify({width,height,result}));
          await evaluate("document.querySelector('.pdf-overlay-score-control[aria-expanded=true]')?.click()");
        }
        console.log("PASS question badge and feedback at both wheel limits", width, height);
      }
      return;
    }
    if (clearGradeGate) {
      await open(A); await answerAll(A); await button("Grade saved answers", "#session-panel-grading"); await verifyScores(A);
      await select(A, 0); await progress(3, 3);
      const addr = { ...address(A), unitId: A.units[0].id };
      const answer = await value("answer:get", addr), original = await state(A), before = loop.requests.length;
      const originalRow = original.rows.find(r => r.unitId === addr.unitId);
      await button("Clear grade", "#session-panel-grading");
      await poll("document.querySelector('[role=alertdialog][aria-label=\"Clear grade?\"]')", "clear confirmation");
      await button("Cancel", "[role=alertdialog]");
      assert.deepEqual(await state(A), original);
      check("cancel preserves all grades and answer", loop.requests.length === before);
      await button("Clear grade", "#session-panel-grading");
      await button("Clear grade", "[role=alertdialog]");
      const cleared = await waitState(A, s => !s.running && s.rows.some(r => r.unitId === addr.unitId && r.state === "ungraded" && !r.grade), "grade cleared");
      await progress(2, 3);
      assert.deepEqual(await value("answer:get", addr), answer);
      assert.deepEqual(cleared.rows.filter(r => r.unitId !== addr.unitId), original.rows.filter(r => r.unitId !== addr.unitId));
      await poll("!document.querySelector('.pdf-overlay-box[data-unit-id=\"1(a)\"][data-mark]') && !document.querySelector('.pdf-overlay-score-control:not([hidden])')", "cleared score removed");
      await saved(A.units[0].text);
      await noExtra(before, "clear removes only selected score and preserves saved answer without dispatch");
      const exited = new Promise(resolve => electron.once("close", (code, signal) => resolve({code, signal})));
      await evaluate("void window.harness['window:close']()").catch(error => { if (!/CDP disconnected/.test(error.message)) throw error; });
      assert.deepEqual(await Promise.race([exited, sleep(10000, "timeout", {ref:false})]), {code:0,signal:null});
      await stop(electron); page.close();
      await boot(); await open(A); await select(A, 0); await progress(2, 3);
      assert.deepEqual(await state(A), cleared); assert.deepEqual(await value("answer:get", addr), answer);
      await noExtra(before, "restart preserves tombstone and makes no automatic grade call");
      await button("Continue grading", "#session-panel-grading"); await verifyScores(A);
      assert.equal(loop.requests.length, before + 1);
      assert.deepEqual(await value("answer:get", addr), answer);
      const stale = await evaluate("window.harness['grading:clear'](" + JSON.stringify({...addr, expectedAnswerRevision: originalRow.revision, expectedGradingInputDigest: originalRow.grade.gradingInputDigest, expectedCommittedAt: originalRow.grade.committedAt}) + ")");
      assert.equal(stale.error?.code, "E_GRADE_STALE");
      check("explicit Continue grades only cleared row; stale clear cannot delete new grade", !loop.other && !loop.errors.length && !runtimeErrors.length);
      return;
    }
    if (viewerGate) {
      await open(C); await answerAll(C); await button("Grade saved answers", "#session-panel-grading");
      await verifyScores(C);
      const close = async () => { await button("Close", ".page-bar"); await poll("!document.querySelector('.question-paper-page')", "paper closed"); };
      await close();
      const { profileLongPaper } = await import("./phase8-recovery.mjs");
      const browser = await connectTestPage(debugPort,electron,"browser");
      try { await profileLongPaper({ browser, pid:electron.pid, dir:C.dir, page, poll, close, open:() => open(C),
        inspect:async () => {
          await select(C,0);
          // Changing the split width redraws the anchors and intentionally dismisses their popups.
          // Click once on a stable, still-mounted score control after the two viewers settle.
          const selector = JSON.stringify(feedbackButton());
          await eventually(() => evaluate(`(async () => {
            const b=document.querySelector(${selector}); if(!b || b.hidden) return false;
            const before=b.getBoundingClientRect().toJSON(); await new Promise(r=>setTimeout(r,350));
            if(document.querySelector(${selector})!==b || b.hidden || JSON.stringify(before)!==JSON.stringify(b.getBoundingClientRect().toJSON())) return false;
            if(b.getAttribute('aria-expanded')!=='true') b.click(); return true;
          })()`), "settled score disclosure");
          await score(1,2);
        } }); }
      finally { browser.close(); }
      check("10 dual-viewer cycles, saved score and teardown verified; one setup grade, zero repeat calls",
        loop.requests.length === 1 && !loop.other && !loop.errors.length && !runtimeErrors.length);
      return;
    }
    if (exportGate) {
      const keyFree = data => [speechKey, marks.secret].every(key => !data.includes(key));
      const savedKey = await value("deepgram:setCredential", {credential:speechKey});
      assert.ok(savedKey.configured && keyFree(JSON.stringify([provider, savedKey])));
      await stop(electron); page.close(); await boot();
      const setup = await value("app:bootstrap"), speech = await value("deepgram:status");
      assert.ok(keyFree(JSON.stringify([setup,speech])) && speech.configured && speech.weakStorage);
      assert.equal(setup.safeStorage.backend, "basic_text");
      assert.ok((await value("deepgram:test")).authenticated); // in-process auth fixture checks the exact recovered key
      await evaluate("document.querySelector('button[title=Settings]').click()");
      await poll("document.querySelector('[role=tab] .tab-count')", "provider settings tab");
      await evaluate("document.querySelector('[role=tab] .tab-count').closest('button').click()");
      await poll("document.body.innerText.includes('this is not secure encryption')", "weak key storage warning");
      await evaluate("document.querySelector('button[title=\"Close settings\"]').click()");
      check("write-only settings survive restart; actual Linux basic_text warning visible", true);
      await open(A); // create a distinct safe row on another paper before selecting C
      await button("Close", ".page-bar");
      await poll("!document.querySelector('.question-paper-page')", "closed other paper");
      await appendFile(join(A.dir,"agent-log.jsonl"), JSON.stringify({sid:A.sessionId,sub:A.subjectId,ts:new Date().toISOString(),scope:"analysis.task.start",context:{pageKey:"q:999"}}) + "\n");
      await open(C); await answerAll(C); await openLog();
      for (const label of ["Grade saved answers", "Retry"]) {
        loop.failNext = true;
        await button(label, label === "Retry" ? '[data-testid=grade-failure]' : '#session-panel-grading');
        const count = label === "Retry" ? 2 : 1;
        await eventually(async () => (await logRows(C)).rows.filter(r => r.scope === "grading.failure").length === count, "logged grading failure " + count);
      }
      await poll("[...document.querySelectorAll('.toast')].filter(t => /Grading incomplete/.test(t.innerText)).length === 1 && [...document.querySelectorAll('.toast')].some(t => /Grading incomplete.*×2/.test(t.innerText))", "one counted warning");
      check("two real grading failures produce one counted toast and two safe rows", true);
      await writeFile(destination,"previous file");
      const canceled = await value("agentLog:export", {subjectId:C.subjectId,sessionId:C.sessionId});
      assert.equal(canceled,"canceled"); assert.equal(await readFile(destination,"utf8"),"previous file");
      await mkdir(destination + '.blocked.json'); // force rename failure without changing filesystem permissions
      await button("Export", ".agent-log-panel");
      await poll("document.querySelector('.agent-log-panel')?.innerText.includes('Could not export log.') && [...document.querySelectorAll('.toast')].some(t => t.innerText.includes('Could not export the current paper'))", "safe export failure notice");
      assert.ok((await readFile(join(userData,'logs','main.log'),'utf8')).includes('Agent log export failed'));
      check("cancel leaves existing file intact; failed save produces a safe notice and log record", true);
      await button("Export", ".agent-log-panel");
      await poll("document.querySelector('.agent-log-panel')?.innerText.includes('Log exported.')", "export completed");
      const raw = await readFile(destination,"utf8"), exported = JSON.parse(raw);
      assert.deepEqual(exported,(await logRows(C)).rows);
      assert.ok(noMarkers(raw) && keyFree(raw) && !raw.includes('q:999'));
      for (const path of [join(userData,"providers.json"),join(userData,"settings.json"),join(userData,"logs","main.log"),
        join(userData,"keys",provider.id+".bin"),join(userData,"keys","deepgram-stt.bin"),join(C.dir,"agent-log.jsonl"),join(C.dir,"session.json")])
        assert.ok(keyFree((await readFile(path)).toString("latin1")), "no plaintext fixture key on disk");
      check("Export button writes only the selected paper's safe rows, no private markers or plaintext keys", true);
      check("two authenticated local grader requests after restart; no other routes or runtime errors", loop.requests.length === 2 && !loop.other && !loop.errors.length && !runtimeErrors.length);
      return;
    }
    if (recovery) {
      await recovery.checkRecovery({ A, B, loop, witness, open, select, button, saved, answerAll, openLog, waitState,
        progress, verifyScores, openFeedback, score, poll, check, noExtra, boot, kill: async () => {
          assert.equal((await stop(electron)).signal, "SIGKILL"); page.close();
        } });
      check("no other provider routes, fixture mismatches, or renderer exceptions", !loop.other && !loop.errors.length && !runtimeErrors.length);
      return;
    }
    await open(A);
    await openLog();
    await answerAll(A);
    await progress(0, 3);
    loop.holdNext = true;
    await button("Grade saved answers", "#session-panel-grading");
    await eventually(() => loop.held && loop.requests.length === 1, "first grader dispatch");
    await button("Stop", "#session-panel-grading");
    loop.held.finish();
    await waitState(A, s => !s.running && committed(s) === 1, "first grade committed after Stop");
    await progress(1, 3);
    await noExtra(1, "Stop settles the admitted unit and prevents further calls");
    await button("Continue grading", "#session-panel-grading");
    await verifyScores(A);
    await review(A, 0, "en");
    check("hand-scored paper: every UI score equals committed evidence (missing anchor, unlimited long answer, printed cap)", loop.requests.length === 3);
    await poll("document.querySelector('.agent-log-row[data-worker=grader][data-status=committed]')", "agent log refreshes while open");
    check("keyboard disclosure and refresh while open display Grader commits", true);
    await paletteAcceptance();
    await open(B);
    await answerAll(B);
    const beforeB = loop.requests.length;
    // Hold the second request only, after the first commits.
    const first = loop.requests.length + 1;
    loop.holdNext = true;
    await button("Grade saved answers", "#session-panel-grading");
    const heldFirst = await eventually(() => loop.requests.length === first && loop.held && !loop.held.closed && loop.held, "B first held request");
    loop.holdNext = true;
    heldFirst.finish();
    const heldSecond = await eventually(() => loop.requests.length === first + 1 && loop.held !== heldFirst && loop.held, "B second dispatch");
    await waitState(B, s => committed(s) === 1 && s.running, "first grade committed before second interrupted");
    await progress(1, 2);
    const exit = await stop(electron);
    page.close();
    check("actual Electron process killed during second outbound attempt", exit.signal === "SIGKILL");
    await eventually(() => heldSecond.closed, "interrupted HTTP connection closed");
    await boot();
    await open(B);
    await select(B, 0);
    await openFeedback();
    await score(1, 2);
    await progress(1, 2);
    await openLog();
    const recovered = await state(B);
    check("reopen preserves first grade and projects second as uncertain", !recovered.running &&
      recovered.rows[0]?.grade?.finalMarks === 1 && recovered.rows[1]?.state === "uncertain" && recovered.rows[1]?.grade === null);
    await noExtra(beforeB + 2, "reopening paper, reading grading state and opening log issue zero calls");
    await button("Continue grading", "#session-panel-grading");
    await waitState(B, s => !s.running, "Continue settled");
    await noExtra(beforeB + 2, "Continue skips committed and uncertain identities");
    await select(B, 1);
    await button("Retry", '[data-testid=grade-failure][data-unit-id="1(b)"]');
    await verifyScores(B);
    check("explicit Retry makes exactly one request for the interrupted second subpart",
      loop.requests.length === beforeB + 3 && loop.requests.slice(beforeB).map(r => r.unitId).join(",") === "1(a),1(b),1(b)");
    // B's last unit continues onto physical page 2. Check the actual button names
    // and visible badges on both pages (not just a grading-state IPC response).
    const fragments = `[...document.querySelectorAll('.pdf-overlay-box[data-unit-id="${B.continuation}"]')]`;
    const sameMark = marked => poll(`(() => {
      const boxes = ${fragments};
      return boxes.map(b => b.dataset.page).join(',') === '1,2' && boxes.every(b => ${marked
        ? `b.dataset.mark === "full" && b.querySelector(".pdf-overlay-mark")?.innerText === "1/1 · Full marks" &&
          b.getAttribute("aria-label").includes("1/1 · Full marks")`
        : `!b.dataset.mark && !b.querySelector(".pdf-overlay-mark") && !b.getAttribute("aria-label").includes("Full marks")`});
    })()`, marked ? "both pages marked" : "both pages neutral");
    const beforeRevision = loop.requests.length;
    await sameMark(true);
    await evaluate(fragments + "[1].click()");
    await saved(B.units[1].text);
    await openFeedback(`.pdf-overlay-box[data-unit-id="${B.continuation}"][data-page="2"]`);
    await poll("document.querySelector('[data-testid=grade-review] [data-testid=grade-score]')?.textContent.trim() === '1/1'", "saved continuation feedback");
    await evaluate("document.querySelector('.answer-editor textarea').select()");
    const revision = "Revised offline answer <b>literal markup</b>";
    await page.send("Input.insertText", { text: revision });
    await poll("document.querySelector('.answer-editor textarea').value === " + JSON.stringify(revision), "edited unsent draft");
    await sameMark(true);
    await saved(B.units[1].text, { selector: `.pdf-overlay-box[data-unit-id="${B.continuation}"][data-page="2"]` });
    await openFeedback(`.pdf-overlay-box[data-unit-id="${B.continuation}"][data-page="2"]`);
    await poll("document.querySelector('[data-testid=grade-review] [data-testid=grade-score]')?.textContent.trim() === '1/1'", "draft preserves saved feedback");
    check("typing an unsent draft leaves the saved score and label on both pages", true);
    await button("Send");
    await saved(revision, { keepOpen: true });
    await poll("!document.querySelector('[data-testid=saved-answer-text] b')", "saved text is rendered literally without markup interpretation");
    await evaluate("document.querySelector('.pdf-overlay-saved-control[aria-expanded=true]').click()");
    await progress(1, 2);
    await sameMark(false);
    await poll("!document.querySelector('[data-testid=grade-review]')", "revised Send hides old feedback");
    check("successful revised Send clears both fragments", true);
    await button("Close", ".page-bar");
    await poll("!document.querySelector('.question-paper-page')", "closed revised paper");
    await open(B);
    await progress(1, 2);
    await sameMark(false);
    await poll(`document.querySelector('.pdf-overlay-box[data-unit-id="1(a)"] .pdf-overlay-mark')?.innerText === "1/2 · Partial marks"`, "sibling still marked");
    await select(B, 1);
    await saved(revision);
    await poll("!document.querySelector('[data-testid=grade-review]')", "reopen hides old feedback");
    await noExtra(beforeRevision, "reopen preserves the revised ungraded answer and sibling grade with zero extra calls");
    await open(C);
    await answerAll(C);
    await openLog();
    await evaluate("document.querySelectorAll('.toast button[aria-label=\"Dismiss notification\"]').forEach(b => b.click())");
    await poll("!document.querySelector('.toast')", "previous notices dismissed before forced failure");
    // Dismissed equivalent notices remain deduplicated for five seconds. Force a
    // fresh independent failure after that window so the user-facing toast is observable.
    await sleep(5100);
    const beforeC = loop.requests.length;
    loop.failNext = true;
    await button("Grade saved answers", "#session-panel-grading");
    const failure = await waitState(C, s => !s.running && s.rows.some(r => r.code === "E_GRADE_RESPONSE"), "provider failure settles");
    check("forced HTTP 503 leaves answer ungraded and retryable", loop.requests.length === beforeC + 1 && failure.rows[0].grade === null &&
      ["failed", "uncertain"].includes(failure.rows[0].state));
    await poll("[...document.querySelectorAll('.toast.warning, .toast.error')].some(el => /Grading incomplete/i.test(el.textContent) && /charged|retry/i.test(el.textContent))", "safe failure notification");
    try {
      await poll("document.querySelector('.agent-log-row[data-worker=grader][data-status=uncertain], .agent-log-row[data-worker=grader][data-status=failed]')", "matching safe failure log row");
    } catch (error) {
      const result = await evaluate("window.harness['agentLog:read'](" + JSON.stringify({ subjectId: C.subjectId, sessionId: C.sessionId, limit: 100 }) + ")");
      const diskRows = (await readFile(join(C.dir, "agent-log.jsonl"), "utf8")).split("\n").filter(Boolean).map(line => {
        try { const row = JSON.parse(line); return [row.worker, row.status, row.scope, row.context?.code]; }
        catch { return ["invalid"]; }
      });
      const display = await evaluate("({open: document.querySelector('.agent-log-panel')?.open, error: !!document.querySelector('.agent-log-error'), rows: [...document.querySelectorAll('.agent-log-row')].map(row => [row.dataset.worker, row.dataset.status]), page: document.querySelector('.agent-log-page')?.textContent})");
      console.error("Failure log diagnostics (typed metadata only):", JSON.stringify({ diskRows, ipc: result.ok ? result.value.rows.map(row => [row.worker, row.status, row.scope, row.context.code]) : result.error.code, display }));
      throw error;
    }
    const rows = await logRows(C);
    const disk = await readFile(join(C.dir, "agent-log.jsonl"), "utf8");
    const panel = await evaluate("document.querySelector('.agent-log-panel').outerHTML");
    const notices = await evaluate("document.querySelector('.toasts').innerText");
    check("failure log contains fixed code; disk, IPC, panel and notices contain no answer/prompt/path/secret markers",
      rows.rows.some(row => row.worker === "grader" && row.context.code === "E_GRADE_RESPONSE") &&
      disk.includes("E_GRADE_RESPONSE") && [disk, JSON.stringify(rows), panel, notices].every(noMarkers));
    await open(A);
    await openLog();
    await poll("document.querySelector('.agent-log-row[data-worker=grader][data-status=committed]') && !document.querySelector('.agent-log-row[data-status=uncertain], .agent-log-row[data-status=failed]')", "switched log contains only A rows");
    check("switching papers removes the prior failed/uncertain rows", (await logRows(A)).rows.every(r => r.status !== "uncertain" && r.status !== "failed"));
    await noExtra(7, "all three acceptance cases use exactly seven counted Grader calls and no extra calls on switch");
    check("no other provider routes, fixture mismatches, or renderer exceptions", loop.other === 0 && loop.errors.length === 0 && runtimeErrors.length === 0);
    for (const paper of papers) {
      const content = await readFile(join(paper.dir, "agent-log.jsonl"), "utf8");
      check(paper.name + ": entire agent-log.jsonl contains no marker leaks", noMarkers(content));
    }
    // Add harmless historical fixture rows after main releases A, to exercise pagination
    // without creating artificial provider calls or mutating an open writer's file.
    await button("Close", ".page-bar");
    await poll("!document.querySelector('.question-paper-page')", "closed A before seeding historical rows");
    await appendFile(join(A.dir, "agent-log.jsonl"), Array.from({ length: 55 }, (_, i) => JSON.stringify({
      sid: A.sessionId, sub: A.subjectId, ts: new Date(Date.now() + i).toISOString(), scope: "analysis.task.commit",
      worker: "vision", status: "committed", context: { pageKey: "q:01", attempt: 100 + i },
    }) + "\n").join(""));
    await evaluate("localStorage.setItem('yapexam-language','ms')");
    await open(A);
    await poll("document.querySelector('.agent-log-toggle')?.textContent === 'Log ejen'", "Malay log disclosure");
    await openLog();
    await poll("document.querySelector('.agent-log-page')?.textContent === 'Halaman 1' && document.querySelectorAll('.agent-log-row').length === 50 && !document.querySelector('.agent-log-next').disabled", "Malay first page contains exactly 50 log rows");
    await evaluate("document.querySelector('.agent-log-next').click()");
    await poll("document.querySelector('.agent-log-page')?.textContent === 'Halaman 2' && document.querySelector('.agent-log-row[data-worker=vision]') && document.querySelector('.agent-log-rows')?.textContent.includes('Percubaan') && !document.querySelector('.agent-log-prev').disabled", "Malay second page");
    await evaluate("document.querySelector('.agent-log-prev').click()");
    await poll("document.querySelector('.agent-log-page')?.textContent === 'Halaman 1' && document.querySelector('.agent-log-row[data-worker=grader][data-status=committed]')", "return to first page");
    await select(A, 0);
    await review(A, 0, "ms");
    await openFeedback();
    await poll("document.querySelector('[data-testid=grading-progress]')?.textContent.includes('3 daripada 3 ditanda') && document.querySelector('.answer-grade')?.textContent.includes('Markah')", "Malay grading progress and score");
    await poll(`document.querySelector('.pdf-overlay-box[data-unit-id="1(a)"][aria-pressed="true"] .pdf-overlay-mark')?.innerText === "1/2 · Markah separa"`, "selected fragment shows Malay partial mark");
    check("Malay grading and agent log labels, bounded next/previous pages and no additional model calls", loop.requests.length === 7);
    const exited = new Promise(resolve => electron.once("close", (code, signal) => resolve({ code, signal })));
    await evaluate("void window.harness['window:close']()").catch(error => { if (!/CDP disconnected/.test(error.message)) throw error; });
    assert.deepEqual(await Promise.race([exited, sleep(10000, "timeout", { ref: false })]), { code: 0, signal: null });
    await stop(electron);
    page.close();
  } finally { page?.close(); }
}

try {
  await withTestElectron("spm-phase5-offline-", (profile, launch, stop) => withProvider(loop => main(profile, launch, stop, loop)));
  check("isolated profile and Chromium temp root removed", true);
} catch (error) {
  let detail = error.stack ?? String(error);
  for (const [key, marker] of Object.entries(marks)) detail = detail.replaceAll(marker, "[" + key + "]");
  console.error("FAIL  " + detail);
  process.exitCode = 1;
}
console.log(results.length + " acceptance assertions passed");
