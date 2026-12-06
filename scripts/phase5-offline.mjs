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
const nonce = randomUUID().replaceAll("-", "");
const marks = {
  answer: "private-answer-" + nonce, prompt: "private-prompt-" + nonce,
  path: "/private/offline-" + nonce + "/paper.pdf", secret: "sk-offline-" + nonce,
};
const units = [
  { id: "1(a)", question: "Name the energy source and pigment.", cap: 2,
    criteria: [{ id: "P1", text: "<b>light energy</b>", marks: 1 }, { id: "P2", text: "<u>chlorophyll</u>", marks: 1 }],
    text: "light energy and green pigment. " + marks.answer, spans: ["light energy", null], award: 1, final: 1 },
  { id: "1(b)", question: "Name the gas released.", cap: 1,
    criteria: [{ id: "P1", text: "<b>oxygen</b>", marks: 1 }],
    text: "oxygen " + "This explanatory wording is not limited in Section B. ".repeat(35) + marks.answer,
    spans: ["oxygen"], award: 1, final: 1 },
  { id: "1(c)", question: "Give any valid points, maximum one mark.", cap: 1,
    criteria: [{ id: "P1", text: "<b>water</b>", marks: 1 }, { id: "P2", text: "<u>carbon dioxide</u>", marks: 1 }],
    text: "water and carbon dioxide. " + marks.answer, spans: ["water", "carbon dioxide"], award: 2, final: 1 },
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
    schemeMaxMarks: null, trailingParentTotal: null, scoringRule: "unknown", selectionInstruction: null, criteria: [], figureRefs: [] });
  const page = (slot, rows) => ({ pageKind: slot, sectionHeading: "Section B", sectionTag: "B", figures: [], units: rows });
  paper.dir = await seedVoicePaper(userData, { ...address(paper), unitId: paper.units[0].id }, question, paper.name, true, {
    schemeBytes: scheme, fixturePages: {
      "q:01": page("question", paper.units.map((u, i) => ({ ...base(u), questionText: u.question,
        questionMarks: u.cap, box: [0.06, 0.19 + i * 0.153, 0.86, 0.12] }))),
      ...(paper.continuation ? { "q:02": page("question", [{ ...base({ id: paper.continuation }), isContinuation: true, box: [0.06, 0.08, 0.86, 0.12] }]) } : {}),
      "s:01": page("scheme", paper.units.map(u => ({ ...base(u), schemeMaxMarks: u.cap, scoringRule: "sum_all", criteria: u.criteria }))),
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
      const input = JSON.parse(request.messages.find(m => m.role === "user").content);
      const unit = units.find(u => u.question === input.question);
      loop.requests.push({ unitId: unit?.id, text: input.finalText });
      assert.equal(request.model, "offline-grader");
      assert.equal(req.headers.authorization, "Bearer " + marks.secret);
      assert.ok(JSON.stringify(request.messages).includes(marks.prompt), "fresh prompt marker was dispatched");
      assert.ok(unit && input.finalText === unit.text, "grading uses the exact committed fixture answer");
      assert.deepEqual(input.sectionPolicy, { sectionTag: "B", lengthLimit: "none" });
      assert.equal(input.lengthDeduction, 0);
      const reply = {
        criteria: unit.criteria.map((c, i) => ({ id: c.id, points: unit.spans[i] ? 1 : 0,
          evidence: unit.spans[i], keywords: [{ id: "1", span: unit.spans[i] }] })),
        sectionPolicy: { sectionTag: "B", lengthLimit: "none" }, lengthDeduction: 0,
        awardedMarks: unit.award, confidence: 0.8,
      };
      // Anchor identifiers are assigned per criterion, not inferred from student text.
      for (const [i, criterion] of input.criteria.entries()) {
        const anchors = criterion.options.flatMap(o => o.anchors);
        assert.equal(anchors.length, 1);
        reply.criteria[i].keywords[0].id = anchors[0].id;
      }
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
    settings: { medium: "DLP", schemaId: "spm-science", roleOverrides: {}, customModels: [] },
  }));
  await mkdir(join(userData, "agents"), { recursive: true });
  await writeFile(join(userData, "agents", "grader.md"), (await readFile("resources/agents/grader.md", "utf8")) + "\n" + marks.prompt + "\n");
  const entry = join(dirname(userData), "phase5-main.mjs");
  const witness = join(dirname(userData), "grade-commit-witness");
  const destination = join(dirname(userData), "export.json"), speechKey = "offline-speech-" + nonce;
  await writeFile(entry, [
    "import { app, dialog, session } from 'electron';",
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
      execFileSync("xdotool", ["key", key]);
    } else if (pointer) {
      const point = await eventually(() => evaluate(`(() => {
        const b = document.querySelector(${q}); const box = b.parentElement.querySelector('.pdf-overlay-box');
        const r = b.getBoundingClientRect(); const br = box.getBoundingClientRect();
        const x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2;
        if (Math.abs(r.right - br.right) > 1 || Math.abs(r.top - br.top) > 1 || !b.contains(document.elementFromPoint(x,y))) return null;
        return {x,y};
      })()`), "top-right saved-answer button receives pointer");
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
      execFileSync("xdotool", ["key", "Return"]);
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
      execFileSync("xdotool", ["key", key]);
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
      assert.deepEqual(grade.sectionPolicy, { sectionTag: "B", lengthLimit: "none" });
      assert.equal(grade.lengthDeduction, null);
      assert.deepEqual(grade.criteria.map(c => c.points), u.spans.map(span => span ? 1 : 0));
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
    const expected = unit.criteria.map(c => c.text.replace(/<[^>]+>/g, ""));
    const fallback = language === "ms" ? "Tiada jawapan model disediakan." : "No model answer provided.";
    const snapshot = `(() => {
      const root = document.querySelector('[data-testid=grade-review]');
      if (!root) return null;
      const terms = id => [...root.querySelectorAll('[data-testid='+id+'] li')].map(e => e.textContent.trim());
      return { score: root.querySelector('[data-testid=grade-score]')?.textContent.trim(),
        hitHeading: root.querySelector('[data-testid=grade-keywords-hit] strong')?.textContent.trim(),
        missedHeading: root.querySelector('[data-testid=grade-keywords-missed] strong')?.textContent.trim(),
        hit: terms('grade-keywords-hit'), missed: terms('grade-keywords-missed'),
        model: root.querySelector('[data-testid=grade-model-answer]')?.textContent.trim() };
    })()`;
    const verify = async () => {
      await poll(`document.querySelector('.answer-panel')?.getAttribute('aria-label').includes(${JSON.stringify(unit.id)})`, "review selected unit");
      const result = await eventually(async () => {
        const s = await evaluate(snapshot);
        return s?.score === `${unit.final}/${unit.cap}` && s.model?.includes(fallback) && s;
      }, "saved review score and model answer");
      assert.deepEqual(result.hit, expected.filter((_, i) => unit.spans[i]));
      assert.deepEqual(result.missed, expected.filter((_, i) => !unit.spans[i]));
      assert.equal(result.hitHeading, language === "ms" ? "Kata kunci tepat" : "Keywords hit");
      assert.equal(result.missedHeading, language === "ms" ? "Kata kunci terlepas" : "Keywords missed");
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
    for (const key of ["Return", "space"]) {
      await select(paper, (index + 1) % paper.units.length);
      await page.send("Page.bringToFront");
      await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
      await poll(`document.hasFocus() && document.activeElement === document.querySelector(${JSON.stringify(selector)})`, "native focus on question box");
      execFileSync("xdotool", ["key", key]);
      await poll(`document.querySelector(${JSON.stringify(selector)})?.getAttribute('aria-pressed') === 'true'`, "keyboard selects question");
      await closeFeedback();
      await openFeedback(selector, key);
      assert.deepEqual(await verify(), clicked);
      execFileSync("xdotool", ["key", "Escape"]);
      await closeFeedback();
      await poll(`document.activeElement === document.querySelector(${JSON.stringify(feedbackButton(selector))})`, "Escape restores disclosure focus");
      check(`${language}: native ${key} selects question and opens same saved feedback; Escape closes`, true);
    }
    for (const key of ["Return", "space"]) {
      await saved(unit.text, { selector, key, keepOpen: true });
      execFileSync("xdotool", ["key", "Escape"]);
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
    check(`${language}: saved-answer click, Return, Space, Escape, outside pointer and selection preserve exact committed text independently of grades`, true);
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
      await poll("document.querySelector('[data-testid=overlay-palette]') && document.querySelector('[role=tab][aria-selected=true]')?.textContent === 'Appearance'", "Settings Appearance palette");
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
