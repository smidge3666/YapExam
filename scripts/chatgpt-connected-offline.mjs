// Built desktop acceptance with a disposable, synthetic protected-storage grant.
// No real login, profile, account token, provider, or external network is used.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile, access } from "node:fs/promises";
import { dirname, join } from "node:path";
import { withTestElectron, freePort, connectTestPage, eventually, openSessionByName } from "./test-electron.mjs";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";

const subjectId = "a".repeat(32), sessionId = "b".repeat(32), providerId = "c".repeat(32);
const address = { subjectId, sessionId }, model = "gpt-6.1-terra";
const nativeMode = process.argv.includes("--native");
const nativeModel = openrouterProvider().getModels().find(row => row.api === "openai-completions" && row.baseUrl === "https://openrouter.ai/api/v1" && row.input.includes("text") && !row.id.startsWith("openrouter/"))?.id;
const nativeKey = "synthetic-native-key-not-a-real-credential";
const sha = data => createHash("sha256").update(data).digest("hex");
const check = (label, condition) => { assert.ok(condition, label); console.log("PASS " + label); };

function fixturePdf(slot) {
  const pages = [1, 2, 3].map(n => `BT /F1 18 Tf 45 750 Td (Section B) Tj 0 -60 Td (${n}\\(a\\) ${slot === "question" ? "Name the gas released." : "oxygen"}) Tj 0 -40 Td (Marks: 1) Tj ET` + (slot === "question" && n === 3 ? " 2 w 110 540 150 60 re S" : ""));
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Count 3 /Kids [4 0 R 6 0 R 8 0 R] >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", ...pages.flatMap((stream, i) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
      `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`])];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((obj, i) => { const offset = Buffer.byteLength(pdf); pdf += `${i + 1} 0 obj\n${obj}\nendobj\n`; return offset; });
  return Buffer.from(pdf + `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.map(n => String(n).padStart(10, "0") + " 00000 n \n").join("") +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${Buffer.byteLength(pdf)}\n%%EOF\n`);
}

// Serialized into the disposable test entry before loading the built main.
async function syntheticBoundary(config) {
  const { app, safeStorage, session, shell } = await import("electron");
  const { appendFileSync, readFileSync } = await import("node:fs");
  const { createHash } = await import("node:crypto");
  const assert = (await import("node:assert/strict")).default;
  const record = value => appendFileSync(config.witness, JSON.stringify(value) + "\n");
  const denied = kind => { record({ kind: "denied", boundary: kind }); throw Error("Offline test boundary denied request"); };
  const token = "synthetic-connected-test-token";
  // A test-local storage stand-in accepts one opaque synthetic fixture only.
  // The production protected-storage checks and account record parser run normally.
  safeStorage.isAsyncEncryptionAvailable = async () => true;
  safeStorage.getSelectedStorageBackend = () => "gnome_libsecret";
  let nativeEncryptedPayload;
  safeStorage.decryptStringAsync = async blob => {
    if (config.nativeMode && blob.toString() === "synthetic-native-opaque") return { result: nativeEncryptedPayload, shouldReEncrypt: false };
    assert.equal(blob.toString(), "synthetic-opaque-grant");
    return { result: JSON.stringify({ clientId: "synthetic-client", grant: { providerId: config.providerId, subject: "synthetic-account", idToken: "synthetic-id", accessToken: token,
      refreshToken: null, scopes: ["resource.invoke", "chatgpt.tokens.use.direct"], expiresAt: Date.now() + 3_600_000, revoked: false } }), shouldReEncrypt: false };
  };
  safeStorage.encryptStringAsync = async plaintext => {
    if (!config.nativeMode || !plaintext.includes(config.nativeKey)) return denied("unexpected-storage-write");
    nativeEncryptedPayload = plaintext;
    return Buffer.from("synthetic-native-opaque");
  };
  app.commandLine.appendSwitch("disable-background-networking");
  app.commandLine.appendSwitch("no-proxy-server");
  app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1");
  shell.openExternal = async () => denied("browser");
  globalThis.WebSocket = new Proxy(WebSocket, { construct() { return denied("websocket"); } });
  void app.whenReady().then(() => session.defaultSession.webRequest.onBeforeRequest(({ url }, callback) => {
    const cancel = /^(https?|wss?):/.test(url); if (cancel) record({ kind: "denied", boundary: "chromium" }); callback({ cancel });
  }));
  const ev = (type, fields = {}) => "data: " + JSON.stringify({ type, ...fields }) + "\n\n";
  const message = (id, phase, text) => ({ type: "message", role: "assistant", status: "completed", phase, id, content: [{ type: "output_text", text }] });
  const response = text => {
    const comment = "Synthetic progress", output = [message("comment", "commentary", comment), message("answer", "final_answer", text)];
    const stream = ev("response.queued") + ev("response.output_text.delta", { output_index: 0, content_index: 0, item_id: "comment", delta: comment }) +
      ev("response.output_text.delta", { output_index: 1, content_index: 0, item_id: "answer", delta: text }) + ev("response.completed", { response: { status: "completed", output, usage: { input_tokens: 100, output_tokens: 20 } } });
    // Fragment real SSE bytes across arbitrary boundaries.
    const bytes = new TextEncoder().encode(stream);
    return new Response(new ReadableStream({ start(controller) { for (let i = 0; i < bytes.length; i += 113) controller.enqueue(bytes.slice(i, i + 113)); controller.close(); } }), { headers: { "content-type": "text/event-stream" } });
  };
  globalThis.fetch = async (url, init) => {
    try {
      if (config.nativeMode && ["https://openrouter.ai/api/v1/models/user", "https://openrouter.ai/api/v1/chat/completions"].includes(String(url))) {
        assert.equal(init.redirect, "error");
        assert.equal(new Headers(init.headers).get("authorization"), "Bearer " + config.nativeKey);
        if (String(url).endsWith("/models/user")) {
          record({ kind: "native-catalog" });
          return Response.json({ data: [{ id: config.nativeModel }, { id: "not-in-pinned-catalog" }] });
        }
        assert.equal(init.method, "POST");
        const body = JSON.parse(init.body);
        assert.equal(body.model, config.nativeModel); assert.equal(body.stream, true);
        assert.deepEqual(body.provider, { allow_fallbacks: false });
        assert.ok(!("models" in body) && !("tools" in body));
        assert.ok(JSON.stringify(body.messages).includes("targetLanguage"));
        record({ kind: "native-normalize" });
        const event = (delta, finish_reason) => evChunk({ id: "synthetic", object: "chat.completion.chunk", created: 1, model: config.nativeModel, choices: [{ index: 0, delta, finish_reason }] });
        const evChunk = value => "data: " + JSON.stringify(value) + "\n\n";
        return new Response(event({ role: "assistant", content: "oxygen" }, null) + event({}, "stop") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
      }
      assert.ok(["https://api.openai.com/v1/models", "https://api.openai.com/v1/responses"].includes(String(url)), "fixed resource URL");
      assert.equal(init.redirect, "error");
      assert.equal(new Headers(init.headers).get("authorization"), "Bearer " + token);
      if (String(url).endsWith("/models")) {
        record({ kind: "catalog" });
        return Response.json({ models: [{ slug: "account-only", display_name: "Account only", visibility: "list" }, { slug: config.model, display_name: "Synthetic plan model", visibility: "list" }] });
      }
      const body = JSON.parse(init.body);
      assert.equal(body.model, config.model); assert.equal(body.store, false); assert.equal(body.stream, true); assert.deepEqual(body.tools, []);
      assert.equal(body.reasoning.effort, "high"); assert.ok(!("temperature" in body) && !("max_output_tokens" in body));
      const parts = body.input[0].content;
      const input = JSON.parse(parts[0].text);
      const mode = readFileSync(config.mode, "utf8");
      if (input.slot) {
        const key = (input.slot === "question" ? "q" : "s") + ":0" + input.pageNumber;
        const labels = parts.filter(p => p.type === "input_text").slice(1).map(p => JSON.parse(p.text));
        const images = parts.filter(p => p.type === "input_image").map(p => {
          const [, mime, b64] = /^data:(image\/(?:png|webp|jpeg));base64,(.+)$/.exec(p.image_url) ?? [];
          assert.ok(mime); const bytes = Buffer.from(b64, "base64"); assert.ok(bytes.length > 1000, "real nonblank raster bytes");
          if (mime === "image/png") assert.equal(bytes.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
          if (mime === "image/webp") assert.equal(bytes.subarray(8, 12).toString(), "WEBP");
          if (mime === "image/jpeg") assert.equal(bytes.subarray(0, 2).toString("hex"), "ffd8");
          return { mime, bytes: bytes.length, hash: createHash("sha256").update(bytes).digest("hex") };
        });
        record({ kind: "vision", key, mode, images, labels, contextPageNumbers: input.contextPageNumbers });
        if (mode === "initial" && key === "q:02") return Response.json({ error: { code: "subscription_sharing_unsupported_capability" } }, { status: 400 });
        if (mode === "quota") return Response.json({ error: { code: "subscription_sharing_usage_limit_exceeded" } }, { status: 429 });
        if (mode === "hold") {
          await new Promise((_, reject) => init.signal.addEventListener("abort", () => { record({ kind: "cancelled" }); reject(init.signal.reason); }, { once: true }));
        }
        const q = input.slot === "question", unitId = input.pageNumber + "(a)", diagram = q && input.pageNumber === 3;
        return response(JSON.stringify({ pageKind: input.slot, confidence: 0.95, openUnitAtPageEnd: unitId, sectionHeading: "Section B", figures: diagram ? [{ id: "f1", caption: null, box: [0.18, 0.28, 0.26, 0.08], sharedAcrossUnits: false }] : [], units: [{
          unitId, isContinuation: false, questionText: q ? "Name the gas released." + (diagram ? ' <figure id="f1"/>' : "") : null, box: q ? [0.06, 0.13, 0.8, diagram ? 0.25 : 0.14] : null,
          questionMarks: q ? 1 : null, schemeMaxMarks: q ? null : 1, trailingParentTotal: null, scoringRule: q ? "unknown" : "sum_all", selectionInstruction: null,
          criteria: q ? [] : [{ id: "C1", text: "<b>oxygen</b>", marks: 1 }], figureRefs: diagram ? ["f1"] : [] }] }));
      }
      if ("targetLanguage" in input) { record({ kind: "normalize" }); return response("oxygen"); }
      if (Array.isArray(input.criteria)) {
        record({ kind: "grade", imageCount: parts.filter(p => p.type === "input_image").length });
        assert.equal(input.finalText, "oxygen");
        return response(JSON.stringify({ criteria: input.criteria.map(c => ({ id: c.id, points: 1, evidence: "oxygen", keywords: c.options.flatMap(o => o.anchors).map(a => ({ id: a.id, span: "oxygen" })) })),
          sectionPolicy: input.sectionPolicy, lengthDeduction: input.lengthDeduction, awardedMarks: 1, confidence: 0.95 }));
      }
      return denied("unknown-role");
    } catch (error) { if (!init?.signal?.aborted) record({ kind: "fixture-error", code: error.name }); throw error; }
  };
  await import(config.entry);
}

await withTestElectron("yapexam-plan-connected-", async (profile, launch) => {
  const root = dirname(profile), witness = join(root, "witness.jsonl"), mode = join(root, "mode"), entry = join(root, "connected-main.mjs");
  const dir = join(profile, "subjects", subjectId, "sessions", sessionId);
  await mkdir(dir, { recursive: true }); await writeFile(witness, ""); await writeFile(mode, "initial");
  const fingerprints = {};
  for (const slot of ["question", "scheme"]) {
    const pdf = fixturePdf(slot), fileName = slot + ".pdf"; await writeFile(join(dir, fileName), pdf);
    fingerprints[slot + "Pdf"] = { fileName, bytes: pdf.length, sha256: sha(pdf) };
  }
  await writeFile(join(dir, "session.json"), JSON.stringify({ version: 1, id: sessionId, subjectId, name: "Connected plan fixture", createdAt: new Date().toISOString(), ...fingerprints, pairing: "unknown", pairingNote: null, pageRanges: { question: "1-3", scheme: "1-3" } }));
  await writeFile(join(profile, "subjects", subjectId, "subject.json"), JSON.stringify({ version: 1, id: subjectId, name: "Plan offline", createdAt: new Date().toISOString(), sessionCount: 1, settings: { medium: "DLP", schemaId: "spm-science", roleOverrides: {}, customModels: [] } }));
  await writeFile(join(profile, "chatgpt-plan-auth.json"), JSON.stringify({ encrypted: Buffer.from("synthetic-opaque-grant").toString("base64") }), { mode: 0o600 });
  await writeFile(entry, `await (${syntheticBoundary.toString()})(${JSON.stringify({ witness, mode, providerId, model, nativeMode, nativeModel, nativeKey, entry: new URL("../out/main/index.mjs", import.meta.url).href })});`);
  const port = await freePort(), child = launch(port, "ignore", entry, ["--password-store=basic"]);
  const page = await connectTestPage(port, child);
  try {
    const evaluate = page.evaluate;
    const invoke = (channel, input) => evaluate(`window.harness[${JSON.stringify(channel)}](${JSON.stringify(input) ?? "undefined"})`);
    const value = async (channel, input) => { const result = await invoke(channel, input); assert.ok(result.ok, `${channel}: ${result.error?.code}`); return result.value; };
    const events = async () => (await readFile(witness, "utf8")).trim().split("\n").filter(Boolean).map(JSON.parse);
    const state = () => value("analysis:state", address);
    const readPage = pageKey => value("analysis:page", { ...address, pageKey });
    const click = (selector, label) => eventually(() => evaluate(`(()=>{const b=[...document.querySelectorAll(${JSON.stringify(selector)})].find(x=>!x.disabled&&x.textContent.trim()===${JSON.stringify(label)});if(!b)return false;b.click();return true})()`), label, 15000);
    const action = ".analysis-actions button", modal = ".modal[role=dialog] button";
    const settled = status => eventually(async () => { const s = await state(); return s.status === status ? s : null; }, status, 30000);
    await eventually(() => evaluate("!!document.querySelector('button[title=Settings]')"), "built shell", 15000);
    assert.deepEqual(await value("provider:chatgpt-status"), { providerId, state: "connected", renewalRequired: false });
    const bootstrap = await value("app:bootstrap");
    check("synthetic protected account connected, no startup resource requests", bootstrap.safeStorage.backend === "gnome_libsecret" && !bootstrap.safeStorage.weak && (await events()).length === 0);
    const pi = await value("provider:piCatalog");
    check("static Pi catalog browses locally through typed preload", pi.some(row => row.provider === "openai" && row.id === model) && (await events()).length === 0);
    await value("provider:chatgpt-refresh");
    const models = await value("provider:models", { providerId });
    assert.deepEqual(models.map(m => m.id), ["account-only", model]);
    check("account order and exact Pi image metadata", models[1].metadataSource === "pi" && models[1].inputModalities.includes("image") && models[0].thinkingLevels === undefined);
    const route = { model: { providerId, modelId: model }, thinking: { kind: "preset", level: "high" }, temperature: null, maxOutputTokens: null };
    await value("settings:updateRoleRouting", { routing: { vision: route, formatter: route, grader: route } });
    await page.send("Page.reload");
    assert.equal((await evaluate(openSessionByName("Connected plan fixture"))).clicked, true);
    await click(action, "Start analysis"); await click(modal, "Start analysis");
    const initial = await settled("complete_with_failures");
    assert.deepEqual(initial.failedPages.map(p => p.pageKey), ["q:02"]);
    const initialCalls = (await events()).filter(e => e.kind === "vision");
    assert.equal(initialCalls.length, 6); assert.ok(initialCalls.every(e => e.images.length === 1));
    const before = await readPage("q:01");
    check("Start sent real nonblank PDF rasters and committed validated final-answer pages", before.status === "committed");
    await writeFile(mode, "retry"); await click(action, "Retry 1 failed page");
    const completed = await settled("complete"); assert.equal(completed.runId, initial.runId);
    const retries = (await events()).filter(e => e.kind === "vision" && e.mode === "retry");
    assert.equal(retries.length, 1); assert.equal(retries[0].key, "q:02");
    assert.deepEqual(retries[0].contextPageNumbers, [1, 3]);
    assert.deepEqual(retries[0].labels.map(l => [l.role, l.pageNumber]), [["extraction_target", 2], ["context_only", 1], ["context_only", 3]]);
    assert.deepEqual(retries[0].images, ["q:02", "q:01", "q:03"].map(k => initialCalls.find(e => e.key === k).images[0]));
    assert.deepEqual(await readPage("q:01"), before);
    check("repair retains run and committed evidence; target and context MIME, size, SHA-256 match original rasters", (await readPage("q:02")).status === "committed");

    const answerAddress = { ...address, runId: completed.runId, unitId: "1(a)" };
    const reviewed = await value("answer:review", { ...answerAddress, draftId: null, text: "oxygen" });
    const draft = { ...answerAddress, draftId: reviewed.draftId };
    const formatted = await value("answer:normalize", { ...draft, text: "oxygen", requestId: "synthetic-normalize", reviewId: reviewed.reviewId });
    check("Normalize reaches the same connected Responses route", formatted.normalizedText === "oxygen" && (await events()).some(e => e.kind === "normalize"));
    let finalFormatId = formatted.formatId;
    if (nativeMode) {
      assert.ok(nativeModel);
      const inventory = await value("provider:native-inventory");
      assert.equal(inventory.length, 43);
      assert.equal(inventory.filter(row => row.oauth).length, 9);
      const native = inventory.find(row => row.id === "openrouter");
      assert.equal(native.oauthAvailable, false); assert.equal(native.apiKeyAvailable, true); assert.deepEqual(native.roles, ["formatter"]);
      const beforeKey = (await events()).length;
      await value("provider:native-save-key", { upstreamId: "openrouter", key: nativeKey });
      const status = await value("provider:native-status", { upstreamId: "openrouter" });
      assert.equal(status.state, "connected"); assert.ok(status.providerId && status.providerId !== providerId);
      assert.equal((await events()).length, beforeKey);
      check("native key save and status are local; distinct connection ID", true);
      await value("provider:native-refresh", { upstreamId: "openrouter" });
      assert.deepEqual((await value("provider:models", { providerId: status.providerId })).map(row => row.id), [nativeModel]);
      const nativeRoute = { model: { providerId: status.providerId, modelId: nativeModel }, thinking: { kind: "preset", level: "off" }, temperature: null, maxOutputTokens: 64 };
      await value("settings:updateRoleRouting", { routing: { vision: route, formatter: nativeRoute, grader: route } });
      const nativeReview = await value("answer:review", { ...draft, text: "oxygen" });
      const normalized = await value("answer:normalize", { ...draft, text: "oxygen", requestId: "synthetic-native-normalize", reviewId: nativeReview.reviewId });
      finalFormatId = normalized.formatId;
      check("built Normalize uses the native OpenRouter transport exactly once", normalized.normalizedText === "oxygen" && (await events()).filter(e => e.kind === "native-normalize").length === 1);
      await value("provider:native-disconnect", { upstreamId: "openrouter" });
      const disconnected = await value("provider:native-status", { upstreamId: "openrouter" });
      assert.equal(disconnected.providerId, status.providerId); assert.equal(disconnected.state, "disconnected");
      assert.deepEqual(await value("provider:models", { providerId: status.providerId }), []);
      const after = await value("app:bootstrap");
      check("native disconnect retains saved route and stable ID without credential reflection", after.roleRouting.formatter.model.providerId === status.providerId && !JSON.stringify(after).includes(nativeKey));
      await value("settings:updateRoleRouting", { routing: { vision: route, formatter: route, grader: route } });
      for (const file of [join(profile, "logs", "main.log"), join(dir, "agent-log.jsonl"), join(dir, "session-log.jsonl"), join(dir, "session.json")]) {
        const contents = await readFile(file).catch(error => { if (error.code !== "ENOENT") throw error; return Buffer.alloc(0); });
        assert.ok(!contents.includes(nativeKey));
      }
    }
    const finalReview = await value("answer:review", { ...draft, text: formatted.normalizedText });
    await value("answer:send", { ...draft, reviewId: finalReview.reviewId, submissionId: "synthetic-answer", expectedRevision: 0, finalText: formatted.normalizedText, formatId: finalFormatId, proceedWrong: false });
    const run = { ...address, runId: completed.runId };
    const diagramAddress = { ...run, unitId: "3(a)" };
    const diagramReview = await value("answer:review", { ...diagramAddress, draftId: null, text: "oxygen" });
    await value("answer:send", { ...diagramAddress, draftId: diagramReview.draftId, reviewId: diagramReview.reviewId, submissionId: "synthetic-diagram-answer", expectedRevision: 0, finalText: "oxygen", formatId: null, proceedWrong: false });
    await value("grading:start", run);
    const grades = await eventually(async () => { const s = await value("grading:state", run); return !s.running && s.rows.filter(row => row.grade).length === 2 ? s : null; }, "text and diagram grades committed", 15000);
    check("validated text grade committed through plan", grades.rows.some(row => row.unitId === "1(a)" && row.grade?.finalMarks === 1) && (await events()).some(e => e.kind === "grade" && e.imageCount === 0));
    check("exact Pi image-capable plan model commits diagram grade", grades.rows.some(row => row.unitId === "3(a)" && row.grade?.finalMarks === 1) && (await events()).some(e => e.kind === "grade" && e.imageCount === 1) && (await events()).filter(e => e.kind === "grade").length === 2);

    // A new run explicitly confirmed by the user is the cancellation fixture.
    await writeFile(mode, "hold"); await click(action, "Analyze all again"); await click(modal, "Start analysis");
    await eventually(async () => (await events()).some(e => e.kind === "vision" && e.mode === "hold"), "held vision dispatch", 20000);
    await click(".page-bar button", "Close");
    await click(".analysis-departure-dialog button", "Stop and leave");
    await eventually(() => evaluate("!document.querySelector('.question-paper-page')"), "confirmed departure", 20000);
    check("confirmed departure aborts a held Responses request", (await events()).some(e => e.kind === "cancelled"));
    assert.equal((await evaluate(openSessionByName("Connected plan fixture"))).clicked, true);
    await settled("stopped");
    // Exhausted allowance must block additional requests until explicit refresh.
    await writeFile(mode, "quota"); await click(action, "Continue analysis");
    const quotaRun = await eventually(async () => { const s = await state(); return s.status === "complete_with_failures" || s.status === "stopped" && s.failedPages.length ? s : null; }, "quota terminal pages", 30000);
    check("allowance becomes a terminal safe page failure", quotaRun.failedPages.some(p => p.error === "plan_allowance"));
    check("allowance prevents further resource dispatch", (await events()).filter(e => e.kind === "vision" && e.mode === "quota").length <= 2);
    await value("provider:chatgpt-refresh");

    await value("provider:chatgpt-disconnect");
    check("disconnect removes synthetic account and stored grant", !(await value("provider:list")).some(row => row.kind === "chatgpt-plan") && await access(join(profile, "chatgpt-plan-auth.json")).then(() => false, () => true));
    check("no external network, browser or unexpected fixture boundary attempts", !(await events()).some(e => e.kind === "denied" || e.kind === "fixture-error"));
  } finally { page.close(); }
});
console.log("PASS disposable connected profile and synthetic boundary removed");
