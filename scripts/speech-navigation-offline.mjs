// Built renderer, sandboxed preload, synthetic microphone and loopback speech.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import { withTestElectron } from "./test-electron.mjs";
import { configureSpeech, invoke, pageHelpers, seedVoicePaper, sleep, voiceFixturePdf, startFakeSpeech, withPage } from "./smoke/harness.mjs";

let gradeRequests = 0;
// One explicit baseline grade, then no further provider calls during navigation.
const grader = createServer(async (req, res) => {
  if (req.url === "/v1/models") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "offline-grader", context_length: 128000 }] }));
  if (req.url !== "/v1/chat/completions") return res.writeHead(404).end();
  gradeRequests++;
  let body = "";
  for await (const chunk of req) body += chunk;
  const request = JSON.parse(body);
  const prefix = { id: "offline-grade", object: "chat.completion.chunk", created: 1, model: request.model };
  const reply = { status: "graded", items: [{ id: "M1", scope: null, availableMarks: 1, awardedMarks: 1, reason: "Synthetic fixture" }], totalAward: 1, confidence: 0.8 };
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.write("data: " + JSON.stringify({ ...prefix, choices: [{ index: 0, delta: { role: "assistant", content: JSON.stringify(reply) }, finish_reason: null }] }) + "\n\n");
  res.write("data: " + JSON.stringify({ ...prefix, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 80, completion_tokens: 20 } }) + "\n\n");
  res.end("data: [DONE]\n\n");
});
await new Promise((resolve, reject) => { grader.once("error", reject); grader.listen(0, "127.0.0.1", resolve); });
try {
await withTestElectron("yapexam-speech-nav-", async (profile, launch) => {
  const fixture = await startFakeSpeech(profile);
  const speech = fixture.stats;
  try {
  // Delay only a specific passive review, without changing the production
  // IPC handler, its validation, or the renderer.
  const wrapper = await readFile(fixture.entry, "utf8");
  await writeFile(fixture.entry, `
    import { ipcMain } from "electron";
    const handle = ipcMain.handle.bind(ipcMain);
    ipcMain.handle = (channel, fn) => handle(channel, async (event, request) => {
      if (channel === "answer:review" && request.text === "passive review sample")
        await new Promise(resolve => setTimeout(resolve, 1000));
      if (channel === "voice:stop" && request.mode === "cancel" && request.unitId === "2(a)") {
        await fn(event, request);
        return {ok:false,error:{code:"E_VOICE_CAPTURE",message:"Synthetic cancel acknowledgement failure",detail:null,retryable:false}};
      }
      return fn(event, request);
    });
    ${wrapper}
  `);
  await withPage(launch, async (page, runtimeErrors) => {
    const { evaluate, send, poll, openPaper, startHeld, space, dispatchKey, openSettingsTab, closeSettings } = pageHelpers(page);
    const subject = await invoke(evaluate, "subject:create", { name: "Speech navigation", settings: { schemaId: "spm-science-en", roleOverrides: {}, customModels: [] } });
    const first = { subjectId: subject.id, sessionId: "4".repeat(32), runId: "offline-speech-nav", unitId: "1(a)" };
    const second = { ...first, unitId: "1(b)" };
    const third = { ...first, unitId: "2(a)" };
    const base = unitId => ({ unitId, isContinuation: false, questionText: null, box: null, questionMarks: null,
      schemeMaxMarks: null, figureRefs: [], requiresVisualGrading: false });
    const question = (unitId, top) => ({ ...base(unitId), box: [0.1, top, 0.6, 0.15], questionText: "Synthetic question", questionMarks: 1 });
    const scheme = (unitId, top) => ({ ...base(unitId), box: [0.1, top, 0.6, 0.15], schemeText: "Synthetic answer [1]", schemeMaxMarks: 1 });
    const evidence = (slot, units) => ({ pageKind: slot, sectionHeading: "Section B", sectionTag: "B", figures: [], units });
    await seedVoicePaper(profile, first, voiceFixturePdf(), "Speech navigation paper", true, { fixturePages: {
      "q:01": evidence("question", [question(first.unitId, 0.1), question(second.unitId, 0.55)]),
      "q:02": evidence("question", [question(third.unitId, 0.1)]),
      "s:01": evidence("scheme", [scheme(first.unitId, 0.1), scheme(second.unitId, 0.3), scheme(third.unitId, 0.5)]),
    } });
    await configureSpeech(evaluate);
    const provider = await invoke(evaluate, "provider:save", { id: null, label: "Offline grader", baseUrl: "http://127.0.0.1:" + grader.address().port + "/v1",
      apiKey: "sk-offline-test-only", thinkingLevelMap: { off: "off", low: "low", medium: "medium", high: "high" } });
    await invoke(evaluate, "settings:updateRoleRouting", { routing: { grader: { model: { providerId: provider.id, modelId: "offline-grader" },
      thinking: { kind: "preset", level: "off" }, temperature: null, maxOutputTokens: 2048 } } });
    await send("Page.reload");
    await openPaper("Speech navigation paper");
    const selected = id => `document.querySelector('.pdf-overlay-box[aria-pressed="true"]')?.dataset.unitId === ${JSON.stringify(id)}`;
    const ready = id => poll(`${selected(id)} && !!document.querySelector('.answer-editor textarea') && !document.querySelector('.answer-editor textarea').readOnly && document.querySelector('.hold-to-talk')?.disabled === false`, "ready " + id);
    const select = async address => {
      await poll(`!!document.querySelector('.pdf-overlay-box[data-unit-id="${address.unitId}"]')`, "question box " + address.unitId);
      await evaluate(`document.querySelector('.pdf-overlay-box[data-unit-id="${address.unitId}"]').click()`);
      await ready(address.unitId);
    };
    const press = async key => {
      await dispatchKey("keyDown", key, "Key" + key.toUpperCase(), key.toUpperCase().charCodeAt(0));
      await dispatchKey("keyUp", key, "Key" + key.toUpperCase(), key.toUpperCase().charCodeAt(0));
    };
    const draft = address => invoke(evaluate, "answer:draftGet", address);
    const answer = address => invoke(evaluate, "answer:get", address);
    const gradeState = () => invoke(evaluate, "grading:state", first);
    const noDiscard = () => evaluate("!document.querySelector('.answer-discard')");
    const take = async (text, empty = false) => {
      speech.finalText = text;
      speech.emptyFinal = empty;
      speech.finalDelayMs = 750;
      await startHeld();
      await sleep(240);
      await space("keyUp");
    };

    await select(second);
    // Persist an existing submitted answer; navigation must never replace it.
    const review = await invoke(evaluate, "answer:review", { ...second, draftId: null, text: "Prior submitted answer" });
    await invoke(evaluate, "answer:send", { ...second, draftId: review.draftId, reviewId: review.reviewId,
      submissionId: "speech-nav-prior", expectedRevision: 0, finalText: "Prior submitted answer", formatId: null, proceedWrong: false });
    const before = await answer(second);
    await invoke(evaluate, "grading:startUnit", { ...second, expectedAnswerRevision: before.answer.revision });
    const beforeGrades = await gradeState();
    assert.ok(beforeGrades.rows.some(row => row.unitId === second.unitId && row.state === "committed" && row.grade));
    assert.equal(gradeRequests, 1);
    await take("spoken on second");
    await press("s");
    await press("w");
    assert.equal(await evaluate(selected(second.unitId)), true, "remain on source until delayed final arrives");
    assert.equal(await noDiscard(), true, "released speech must not prompt discard");
    await ready(first.unitId);
    const secondDraft = await draft(second);
    assert.equal(secondDraft.text, "spoken on second");
    assert.ok(secondDraft.voice?.draftId, "speech evidence persisted");
    assert.equal((await draft(first)).text, "");
    assert.equal((await draft(third)).text, "");
    assert.deepEqual(await answer(second), before, "submitted answer unchanged");
    assert.deepEqual((await gradeState()).rows, beforeGrades.rows, "grading rows unchanged");
    console.log("PASS delayed final, latest rapid W/S target, outgoing-only draft and unchanged submitted answer/grade rows");

    await take("spoken on first");
    await evaluate("document.querySelector('.pdf-question-navigation button[aria-label=\"Next question\"]').click()");
    await ready(second.unitId);
    assert.equal((await draft(first)).text, "spoken on first");
    await poll("document.querySelector('.answer-editor textarea').value === 'spoken on second'", "restored second transcript");
    await press("s");
    await ready(third.unitId);

    await openSettingsTab();
    await evaluate(`(() => { const el = document.querySelectorAll('[aria-label="Question shortcuts"] select')[0]; el.value = 'b'; el.dispatchEvent(new Event('change',{bubbles:true})); })()`);
    await closeSettings();
    await take("spoken on third");
    await press("b");
    await ready(second.unitId);
    assert.equal((await draft(third)).text, "spoken on third");
    console.log("PASS delayed final with toolbar navigation, both directions and custom binding");

    // A take with no final text must not navigate away and hide the fault.
    await take("", true);
    await press("s");
    await poll("document.querySelector('.toasts')?.textContent.includes('No final speech was received')", "no speech fault");
    await ready(second.unitId);
    assert.equal(await noDiscard(), true);
    assert.equal((await draft(third)).text, "spoken on third");
    assert.deepEqual(await answer(second), before);
    assert.deepEqual((await gradeState()).rows, beforeGrades.rows);
    assert.equal(gradeRequests, 1, "navigation did not dispatch grading");
    console.log("PASS speech failure cancels pending navigation without modifying saved answer or grades");

    await take("passive review sample");
    await poll("document.querySelector('.answer-status')?.textContent.includes('Checking spoken language')", "passive review in flight");
    await press("s");
    assert.equal(await evaluate(selected(second.unitId)), true, "wait for in-flight passive review");
    assert.equal(await noDiscard(), true, "passive review must not prompt discard");
    await ready(third.unitId);
    assert.equal((await draft(second)).text, "passive review sample");
    assert.ok((await draft(second)).voice?.draftId);
    console.log("PASS navigation during passive language review waits and persists outgoing transcript");

    // Departure and reopening force reads from the durable session store.
    await evaluate("[...document.querySelectorAll('.page-bar-actions button')].find(b=>b.textContent==='Close').click()");
    await poll("!document.querySelector('.question-paper-page')", "paper closed");
    await openPaper("Speech navigation paper");
    await select(first);
    await poll("document.querySelector('.answer-editor textarea').value === 'spoken on first'", "first durable spoken draft");
    await select(second);
    await poll("document.querySelector('.answer-editor textarea').value === 'passive review sample'", "second durable spoken draft");
    await select(third);
    await poll("document.querySelector('.answer-editor textarea').value === 'spoken on third'", "third durable spoken draft");
    assert.ok((await draft(first)).voice?.draftId);
    assert.ok((await draft(third)).voice?.draftId);
    assert.deepEqual(await answer(second), before);
    assert.deepEqual((await gradeState()).rows, beforeGrades.rows);
    assert.equal(speech.takes, 5, "exactly five mocked speech takes");
    assert.equal(gradeRequests, 1, "no additional model grading calls after reopen");
    console.log("PASS durable reopen and no implicit submission or grading");

    // While the key is still held, leaving is a deliberate discard decision.
    speech.emptyFinal = false;
    await startHeld();
    await press("b");
    await poll("!!document.querySelector('.discard-confirm')", "active hold navigation confirmation");
    assert.equal(await evaluate(selected(third.unitId)), true);
    await evaluate("document.querySelector('.discard-cancel').click()");
    await poll("!document.querySelector('.answer-discard') && document.querySelector('.answer-status')?.textContent.includes('Listening')", "cancel keeps live capture");
    await press("b");
    await poll("!!document.querySelector('.discard-confirm')", "active hold second confirmation");
    await evaluate("document.querySelector('.discard-confirm').click()");
    await ready(second.unitId);
    await space("keyUp");
    assert.equal((await draft(second)).text, "passive review sample");
    assert.equal(speech.takes, 6);
    assert.equal(gradeRequests, 1);
    assert.deepEqual(runtimeErrors, []);
    console.log("PASS active hold retains discard confirmation, Cancel preserves capture and confirmed departure proceeds despite failed cancel acknowledgement");

    await take("cancelled pending navigation");
    await press("s");
    assert.equal(await evaluate(selected(second.unitId)), true);
    await dispatchKey("keyDown", "Escape", "Escape", 27);
    await dispatchKey("keyUp", "Escape", "Escape", 27);
    await ready(second.unitId);
    await sleep(1000);
    assert.equal(await evaluate(selected(second.unitId)), true, "Escape cancels the pending navigation as well as capture");
    await press("s");
    await ready(third.unitId);
    assert.equal(speech.takes, 7);
    assert.equal(gradeRequests, 1);
    assert.deepEqual(runtimeErrors, []);
    console.log("PASS Escape cancels pending speech navigation and a subsequent explicit navigation still works");
  }, { entry: fixture.entry });
  } finally { await fixture.close(); }
});
} finally {
  await new Promise(resolve => { grader.closeAllConnections(); grader.close(resolve); });
}
