// Built renderer, sandboxed preload, synthetic microphone and loopback speech.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { eventually, withTestElectron } from "./test-electron.mjs";
import { configureSpeech, invoke, pageHelpers, seedVoicePaper, sleep, voiceFixturePdf, startFakeSpeech, withPage } from "./smoke/harness.mjs";

let gradeRequests = 0;
const formatted = [];
// One explicit baseline grade; subsequent provider calls must be Formatter only.
const grader = createServer(async (req, res) => {
  if (req.url === "/v1/models") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
    data: ["offline-grader", "offline-formatter"].map(id => ({ id, context_length: 128000 })),
  }));
  if (req.url !== "/v1/chat/completions") return res.writeHead(404).end();
  let body = "";
  for await (const chunk of req) body += chunk;
  const request = JSON.parse(body);
  const prefix = { id: "offline-grade", object: "chat.completion.chunk", created: 1, model: request.model };
  let reply;
  if (request.model === "offline-formatter") {
    const user = request.messages.find(message => message.role === "user");
    const content = typeof user?.content === "string" ? user.content : user?.content?.find(part => part.type === "text")?.text;
    const payload = JSON.parse(content);
    if (payload.targetLanguage !== "en" || typeof payload.text !== "string") return res.writeHead(400).end();
    formatted.push(payload.text);
    if (payload.text.includes("format failure")) return res.writeHead(500).end("Synthetic Formatter failure");
    reply = payload.text;
  } else if (request.model === "offline-grader") {
    gradeRequests++;
    reply = JSON.stringify({ status: "graded", items: [{ id: "M1", scope: null, availableMarks: 1, awardedMarks: 1, reason: "Synthetic fixture" }], totalAward: 1, confidence: 0.8 });
  } else return res.writeHead(400).end();
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.write("data: " + JSON.stringify({ ...prefix, choices: [{ index: 0, delta: { role: "assistant", content: reply }, finish_reason: null }] }) + "\n\n");
  res.write("data: " + JSON.stringify({ ...prefix, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 80, completion_tokens: 20 } }) + "\n\n");
  res.end("data: [DONE]\n\n");
});
await new Promise((resolve, reject) => { grader.once("error", reject); grader.listen(0, "127.0.0.1", resolve); });
try {
await withTestElectron("yapexam-speech-nav-", async (profile, launch) => {
  const fixture = await startFakeSpeech(profile);
  const speech = fixture.stats;
  try {
  await withPage(launch, async (page, runtimeErrors) => {
    const { evaluate, send, poll, openPaper, startHeld, space, dispatchKey, openSettingsTab, closeSettings, watchTracks } = pageHelpers(page);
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
    const route = modelId => ({ model: { providerId: provider.id, modelId },
      thinking: { kind: "preset", level: "off" }, temperature: null, maxOutputTokens: 2048 });
    await invoke(evaluate, "settings:updateRoleRouting", { routing: { grader: route("offline-grader"), formatter: route("offline-formatter") } });
    await send("Page.reload");
    await openPaper("Speech navigation paper");
    await watchTracks();
    await evaluate(`window.__speechPipeline = []; window.harness.onVoicePipeline(e => window.__speechPipeline.push(e))`);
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
    const waitSaved = (address, text) => eventually(async () => {
      const saved = (await answer(address)).answer;
      return saved?.finalText === text ? saved : null;
    }, "saved " + address.unitId);
    const waitFrames = after => eventually(() => speech.frameSizes.length > after, "PCM after utterance start");
    const waitCut = after => eventually(() => speech.finalizes === after + 1, "Finalize boundary");
    const live = id => poll(`${selected(id)} && document.querySelector('.hold-to-talk')?.getAttribute('aria-pressed') === 'true' && !document.querySelector('.answer-discard')`, "live " + id);
    const warm = () => poll("document.querySelector('.hold-to-talk')?.dataset.warm === 'true' && document.querySelector('.hold-to-talk')?.getAttribute('aria-pressed') === 'false'", "warm idle");
    const begin = async (text, empty = false) => {
      speech.finalText = text;
      speech.emptyFinal = empty;
      const before = speech.frameSizes.length;
      await startHeld();
      await waitFrames(before);
    };
    const release = async () => {
      const before = speech.finalizes;
      await space("keyUp");
      await waitCut(before);
      await warm();
    };

    await select(second);
    // Persist and grade an existing answer. Warm dictation should append and
    // save a new revision without making another grading request.
    const review = await invoke(evaluate, "answer:review", { ...second, draftId: null, text: "Prior submitted answer" });
    await invoke(evaluate, "answer:send", { ...second, draftId: review.draftId, reviewId: review.reviewId,
      submissionId: "speech-nav-prior", expectedRevision: 0, finalText: "Prior submitted answer", formatId: null, proceedWrong: false });
    const before = await answer(second);
    await invoke(evaluate, "grading:startUnit", { ...second, expectedAnswerRevision: before.answer.revision });
    const beforeGrades = await gradeState();
    assert.ok(beforeGrades.rows.some(row => row.unitId === second.unitId && row.state === "committed" && row.grade));
    assert.equal(gradeRequests, 1);
    speech.finalDelayMs = 750;
    await begin("spoken on second");
    const initialCut = speech.finalizes;
    await press("s");
    await live(third.unitId);
    await waitCut(initialCut);
    // The prior boundary is delayed; the next unit is already capturing on
    // the very same socket. Configure its distinct synthetic response.
    speech.finalText = "spoken on third";
    await waitFrames(speech.frameSizes.length);
    await release();
    const secondText = "Prior submitted answer spoken on second";
    const thirdText = "spoken on third";
    const savedSecond = await waitSaved(second, secondText);
    const savedThird = await waitSaved(third, thirdText);
    assert.equal(savedSecond.revision, before.answer.revision + 1);
    assert.equal(savedSecond.rawTranscript, "spoken on second");
    assert.equal(savedThird.rawTranscript, thirdText);
    assert.deepEqual(savedSecond.segments.map(s => s.text), ["spoken on second"]);
    assert.deepEqual(savedThird.segments.map(s => s.text), [thirdText]);
    assert.equal((await draft(first)).text, "");
    assert.equal(speech.takes, 1, "both utterances use one warm connection");
    assert.equal(speech.closeStreams, 0);
    assert.equal(gradeRequests, 1);
    const frameCount = speech.frameSizes.length;
    await sleep(250);
    assert.equal(speech.frameSizes.length, frameCount, "no PCM crosses IPC/loopback during warm idle");
    assert.equal(await evaluate("window.__fakeAudioTracks.length === 1 && window.__fakeAudioTracks[0].readyState === 'live'"), true);
    console.log("PASS delayed FIFO W/S cut, immediate new-unit capture, durable isolated speech, auto-save, and warm idle PCM gate");

    await openSettingsTab();
    await evaluate(`(() => { const el = document.querySelectorAll('[aria-label="Question shortcuts"] select')[0]; el.value = 'b'; el.dispatchEvent(new Event('change',{bubbles:true})); })()`);
    await closeSettings();
    // Settings must preserve the saved wording; if it takes the native window
    // out of focus, the normal departure path may legitimately close capture.
    await ready(third.unitId);
    const connectionsBeforeRevisit = speech.takes;
    await begin("third appended");
    const revisitConnections = speech.takes;
    assert.ok(revisitConnections === connectionsBeforeRevisit || revisitConnections === connectionsBeforeRevisit + 1);
    let boundary = speech.finalizes;
    await press("b");
    await live(second.unitId);
    await waitCut(boundary);
    speech.finalText = "second appended";
    await waitFrames(speech.frameSizes.length);
    boundary = speech.finalizes;
    await evaluate("document.querySelector('.pdf-question-navigation button[aria-label=\"Previous question\"]').click()");
    await live(first.unitId);
    await waitCut(boundary);
    speech.finalText = "spoken on first";
    await waitFrames(speech.frameSizes.length);
    await release();
    const secondRevisit = secondText + " second appended";
    const thirdRevisit = thirdText + " third appended";
    const firstText = "spoken on first";
    assert.equal((await waitSaved(second, secondRevisit)).revision, savedSecond.revision + 1);
    assert.equal((await waitSaved(third, thirdRevisit)).revision, savedThird.revision + 1);
    await waitSaved(first, firstText);
    assert.equal(speech.takes, revisitConnections, "remapped and toolbar cuts stay on the warm connection");
    console.log("PASS append on revisit, remapped reverse navigation and toolbar cut without reconnect");

    // Escape cancels only the active take, does not discard earlier cuts or
    // change the selection, and leaves the microphone available for reuse.
    speech.finalDelayMs = 0;
    await begin("cancelled sample");
    const beforeCancel = speech.finalizes;
    const formattedBeforeCancel = formatted.length;
    await dispatchKey("keyDown", "Escape", "Escape", 27);
    await dispatchKey("keyUp", "Escape", "Escape", 27);
    await space("keyUp");
    await waitCut(beforeCancel);
    await warm();
    assert.equal(await evaluate(selected(first.unitId)), true);
    assert.equal((await answer(first)).answer.finalText, firstText);
    assert.equal((await draft(first)).text, "");
    assert.equal(formatted.length, formattedBeforeCancel);

    await begin("", true);
    await release();
    assert.equal((await answer(first)).answer.finalText, firstText);
    assert.equal((await draft(first)).text, "");
    assert.equal(formatted.length, formattedBeforeCancel);
    assert.equal(speech.takes, revisitConnections);
    console.log("PASS Escape cancels only its utterance; empty cut makes no submission");

    // A Formatter fault preserves the outgoing raw draft, including speech
    // evidence, and never changes the current submitted answer revision.
    speech.finalDelayMs = 750;
    const beforeFailure = await answer(first);
    await begin("format failure");
    await release();
    await press("s");
    await ready(second.unitId);
    await poll(`window.__speechPipeline.some(e => e.unitId === ${JSON.stringify(first.unitId)} && e.state === "failed")`, "outgoing Formatter failure");
    const failedDraft = await draft(first);
    assert.equal(failedDraft.text, firstText + " format failure");
    assert.ok(failedDraft.voice?.draftId, "raw speech evidence survives formatting failure");
    assert.deepEqual(await answer(first), beforeFailure, "failed Formatter cannot replace saved answer");
    assert.equal(gradeRequests, 1, "automatic voice saves and navigation never grade");
    console.log("PASS failed background Formatter preserves original unit draft and existing saved revision");

    // Departure and reopening force reads from the durable session store.
    await evaluate("[...document.querySelectorAll('.page-bar-actions button')].find(b=>b.textContent==='Close').click()");
    await poll("!document.querySelector('.question-paper-page')", "paper closed");
    await openPaper("Speech navigation paper");
    await select(first);
    await poll(`document.querySelector('.answer-editor textarea').value === ${JSON.stringify(failedDraft.text)}`, "first durable spoken draft");
    await select(second);
    await waitSaved(second, secondRevisit);
    await select(third);
    await waitSaved(third, thirdRevisit);
    assert.ok((await draft(first)).voice?.draftId);
    assert.deepEqual(await answer(first), beforeFailure);
    assert.equal(await evaluate("window.__fakeAudioTracks.every(track => track.readyState === 'ended')"), true);
    assert.equal(gradeRequests, 1, "no additional model grading calls after reopen");
    assert.deepEqual(runtimeErrors, []);
    console.log("PASS durable saved answers and failed raw draft after reopen; departure releases microphone without grading");
  }, { entry: fixture.entry });
  } finally { await fixture.close(); }
});
} finally {
  await new Promise(resolve => { grader.closeAllConnections(); grader.close(resolve); });
}
