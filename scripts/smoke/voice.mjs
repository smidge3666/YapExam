import * as fs from "node:fs/promises";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { withSpeechPage, pageHelpers, seedVoicePaper, voiceFixturePdf, invoke, canary, configureSpeech, eventually, sleep } from "./harness.mjs";
async function exercise(userData, launch, stop, check) {
  await withSpeechPage(userData, launch, async (page, speech, runtimeErrors) => {
    const { evaluate, send, poll, watchTracks, space, openPaper, openAnswer, startHeld,
      focusMic, focusComposer, dispatchKey: dispatch } = pageHelpers(page);
    const subject = await invoke(evaluate, "subject:create", { name: "Biology (SPM)", settings: { schemaId: "spm-science-en", customModels: [], roleOverrides: {} } });
    const pdfBytes = voiceFixturePdf();
    // Phase 4b: actual built main + sandbox/preload, synthetic PCM and closed loopback socket.
    const address = { subjectId: subject.id, sessionId: "4".repeat(32), runId: "run-smoke", unitId: "1(a)" };
    const dir = await seedVoicePaper(userData, address, pdfBytes);
    const voice = await evaluate(`(async () => {
      const invoke = async (channel, args) => {
        const result = await window.harness[channel](args);
        if (!result.ok) throw Error(channel + ': ' + result.error.code);
        return result.value;
      };
      const address = ${JSON.stringify(address)};
      await invoke('deepgram:setCredential', { credential: ${JSON.stringify(canary)} });
      await invoke('deepgram:setProfile', { sttProfile: 'nova-3-multilingual' });
      await invoke('analysis:state', address);
      const events = [];
      const unsubscribe = window.harness.onVoiceTranscript(e => events.push(e));
      try {
        const started = await invoke('voice:start', address);
        const capture = { ...address, captureId: started.captureId };
        const draft = { ...address, draftId: started.draftId };
        const ack = await invoke('voice:chunk', { ...capture, seq: 0, pcm: new Uint8Array([1, 2, 3, 4]).buffer });
        await invoke('voice:stop', { ...capture, mode: 'finish', reason: 'release', lastSeq: 0 });
        const finalText = 'offline edited sample';
        const reviewed = await invoke('answer:review', { ...draft, text: finalText });
        const sent = await invoke('answer:send', { ...draft, reviewId: reviewed.reviewId, submissionId: 'smoke-submit',
          expectedRevision: 0, finalText, formatId: null, proceedWrong: false });
        await invoke('analysis:closeHarness', address);
        const late = await window.harness['voice:chunk']({ ...capture, seq: 1, pcm: new ArrayBuffer(4) });
        await invoke('analysis:state', address);
        const saved = await invoke('answer:get', address);
        await invoke('analysis:closeHarness', address);
        return { ack, reviewed, sent, late, saved, events };
      } finally { unsubscribe(); }
    })()`);
    check("built Electron sends header auth, PCM and CloseStream only to loopback",
      speech.auth === `Token ${canary}` && !speech.url?.includes(canary) && speech.pcm?.join(',') === '1,2,3,4' && speech.finish && voice.ack.ackSeq === 0);
    check("built preload receives final words and reloads exact committed answer after Close",
      voice.events.length === 1 && voice.events[0].isFinal && voice.sent.revision === 1 && voice.saved.answer?.rawTranscript === 'offline spoken sample' &&
      voice.saved.answer?.finalText === 'offline edited sample' && voice.late.error?.code === 'E_ANSWER_STALE');
    check("spoken review and durable answer use the selected scalar language", voice.reviewed.assessment.language === "en" &&
      voice.reviewed.assessment.status === "match" && voice.reviewed.formatId === null &&
      voice.saved.answer.language.policyDigest === voice.reviewed.policyDigest &&
      voice.saved.answer.language.language === "en" && !("medium" in voice.saved.answer.language) &&
      !("exemptWords" in voice.saved.answer.language) && !("lengthHint" in voice.reviewed));
    // 4c: real built renderer with Chromium fake devices, real permissions, and only loopback speech.
    const otherAddress = { ...address, sessionId: "5".repeat(32) };
    const other = await seedVoicePaper(userData, otherAddress, pdfBytes, "Offline Second Paper", false);
    await send("Page.reload");
    const before = speech.takes;
    await poll(`Boolean(document.querySelector(".question-paper-page")) || (() => {
      const name = [...document.querySelectorAll(".session-entry-name")].find(el => el.textContent === "Offline Voice Paper");
      name?.closest("button")?.click();
      return Boolean(name);
    })()`, "open seeded answer paper");
    await poll(`document.querySelectorAll(".pdf-overlay-box").length >= 2`, "continuation boxes").catch(async error => {
      const diag = await evaluate(`({ pages: document.querySelectorAll('.pdf-page').length, boxes: document.querySelectorAll('.pdf-overlay-box').length,
        banner: document.body?.innerText.slice(0, 800), toasts: document.querySelector('.toasts')?.innerText })`);
      throw Error(error.message + ': ' + JSON.stringify(diag) + ' ' + runtimeErrors.slice(-2).join('\n'));
    });
    const noLease = await evaluate(`navigator.mediaDevices.getUserMedia({audio:true}).then(s => {s.getTracks().forEach(t=>t.stop());return "allowed";}, e=>e.name)`);
    check("built app denies a microphone request without a live lease", noLease === "NotAllowedError", noLease);
    await evaluate(`document.querySelectorAll(".pdf-overlay-box")[0].click()`);
    const savedSelector = '.pdf-overlay-saved-control:not([hidden])';
    const readSaved = async (expected) => {
      await poll(`document.querySelector(${JSON.stringify(savedSelector)})`, "saved answer control");
      await poll(`(() => { const b = document.querySelector(${JSON.stringify(savedSelector)}); if (!b) return false;
        if (b.getAttribute('aria-expanded') !== 'true') { b.scrollIntoView({block:'center',inline:'nearest'}); b.click(); }
        return document.querySelector('[data-testid=saved-answer-text]')?.textContent === ${JSON.stringify(expected)};
      })()`, "saved answer popup");
      const result = await evaluate(`document.querySelector('.answer-saved').textContent`);
      await evaluate(`document.querySelector(${JSON.stringify(savedSelector)} + '[aria-expanded=true]')?.click()`);
      return result.includes(expected);
    };
    await poll(`document.querySelector(${JSON.stringify(savedSelector)}) && document.querySelector(".hold-to-talk")?.disabled === false`, "saved panel");
    check("idle composer is a single compact row with direct microphone and hidden Normalize", await evaluate(`(() => {
      const panel = document.querySelector('.answer-panel'), editor = panel.querySelector('textarea');
      const composer = panel.querySelector('.answer-composer');
      return !panel.querySelector('header,.answer-saved') && editor.placeholder.includes('Question') && composer.getBoundingClientRect().height <= 52 &&
        !panel.querySelector('.answer-more') && panel.querySelector('.hold-to-talk').getBoundingClientRect().width > 0 && panel.querySelector('.answer-normalize').hidden &&
        Math.abs(editor.getBoundingClientRect().bottom - panel.querySelector('.answer-send').getBoundingClientRect().bottom) <= 2;
    })()`));
    const samePanel = await evaluate(`(() => {
      const panel = document.querySelector(".answer-panel");
      document.querySelectorAll(".pdf-overlay-box")[1].click();
      return document.querySelector(".answer-panel") === panel && !panel.textContent.includes("offline edited sample");
    })()`);
    check("continuation fragments share the same built answer panel and saved answer", samePanel && await readSaved("offline edited sample") && speech.takes === before);
    await send("Page.bringToFront");
    await watchTracks();
    const raw = "offline spoken sample", appended = "offline edited sample " + raw;
    const waitRaw = expected => poll(`document.querySelector('.answer-editor textarea')?.value === ${JSON.stringify(expected)} &&
      !document.querySelector('.answer-editor textarea')?.readOnly && !!document.querySelector('.answer-pipeline-chip[data-state=failed]')`, "durable raw draft (no Formatter assigned)");
    const reset = async () => {
      await poll(`document.querySelector('.answer-reset')?.disabled === false`, "reset available");
      await evaluate(`document.querySelector('.answer-reset').click()`);
      await poll(`document.querySelector('.answer-editor textarea')?.value === "" && !document.querySelector('.answer-editor textarea')?.readOnly && !document.querySelector('.answer-reset')`, "explicit fresh reset");
    };
    const warmTrack = () => evaluate(`document.querySelector('.hold-to-talk')?.dataset.warm === 'true' &&
      window.__fakeAudioTracks.at(-1)?.readyState === 'live'`);
    // A focused ordinary control cannot turn a mic hold into its own click.
    await evaluate(`document.querySelector('.answer-close').focus()`);
    await space("keyDown");
    await poll(`document.querySelector(".answer-panel")?.textContent.includes("Listening")`, "fake mic and worklet ready");
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32, autoRepeat: true });
    const videoDenied = await evaluate(`navigator.mediaDevices.getUserMedia({video:true}).then(s=>{s.getTracks().forEach(t=>t.stop());return false;}, e=>e.name==="NotAllowedError")`);
    check("built app denies video even during a microphone hold", videoDenied);
    const beforeCut = speech.finalizes;
    await eventually(() => speech.frameSizes.length > 1, "worklet PCM reached loopback before release");
    await space("keyUp");
    await waitRaw(appended).catch(async error => {
      const state = await evaluate(`({ status: document.querySelector('.answer-status')?.textContent,
        focused: document.hasFocus(), active: document.activeElement?.className, toasts: document.querySelector('.toasts')?.textContent })`);
      throw Error(error.message + ': ' + JSON.stringify(state) + ` (${speech.frameSizes.length} frames, finalizes=${speech.finalizes})`);
    });
    check("warm worklet sends full PCM frames to loopback and cuts without closing",
      speech.takes === before + 1 && speech.frameSizes.length > 1 && speech.frameSizes.slice(1).every(size => size === 3200) &&
      speech.finalizes === beforeCut + 1 && speech.cuts.at(-1)?.bytes > 0 && await warmTrack());
    check("Space and repeats on the focused answer-close control record once without closing the composer",
      await evaluate(`!!document.querySelector('.answer-panel')`) && speech.takes === before + 1);
    const idleFrames = speech.frameSizes.length;
    await sleep(250);
    check("warm release keeps the fake audio track but sends no idle PCM", await warmTrack() && speech.frameSizes.length === idleFrames);
    // No Formatter is configured in this fixture: raw fallback remains explicit and durable.
    await evaluate(`document.querySelector('.answer-send[aria-label="Send"]').click()`);
    check("manual Send after Formatter failure saves the appended raw wording", await readSaved(appended));

    // A deferred pointer-focus release can blur the mic during a keyboard hold.
    // Only physical key release (or window-level abandonment) should end it.
    await reset();
    const beforeBlur = speech.finalizes;
    await focusMic();
    await space("keyDown");
    await poll(`document.querySelector('.answer-status')?.textContent.includes('Listening')`, "focused microphone starts keyboard hold");
    await evaluate(`(() => {
      const mic = document.querySelector('.hold-to-talk');
      if (document.activeElement !== mic) throw Error("microphone lost focus before regression");
      mic.blur();
    })()`);
    await sleep(180);
    check("keyboard hold survives microphone button blur", await evaluate(`document.querySelector('.hold-to-talk')?.getAttribute('aria-pressed') === 'true' && window.__fakeAudioTracks.at(-1)?.readyState === 'live'`));
    await space("keyUp");
    await waitRaw(raw);
    check("blurred keyboard hold cuts one fresh transcript and retains the same warm connection", speech.finalizes === beforeBlur + 1 &&
      speech.takes === before + 1 && await warmTrack() && await readSaved(appended));

    const voiceLogs = await Promise.all([join(userData, 'logs/main.log'), join(dir, 'agent-log.jsonl')].map(path => readFile(path, 'utf8')));
    check("built-main logs omit answer text and credential", voiceLogs.every(log => !log.includes(canary) && !log.includes('offline spoken sample') && !log.includes('offline edited sample')));
    for (const [status, tags] of [["minor_mix", ["en", "en", "en", "en", "fr"]], ["wrong", ["fr"]], ["unassessed", [null]]]) {
      await reset();
      speech.tags = tags;
      await startHeld();
      await sleep(180);
      await space("keyUp");
      await waitRaw(raw);
      // Warm paper capture no longer reviews in the composer at release.
      // Check the main-owned assessment of the preserved speech evidence.
      const review = await evaluate(`(async () => {
        const address = ${JSON.stringify(address)};
        const draft = await window.harness['answer:draftGet'](address);
        if (!draft.ok || !draft.value.voice) throw Error("missing speech evidence");
        return window.harness['answer:review']({ ...address, draftId: draft.value.voice.draftId, text: draft.value.text });
      })()`);
      check(`raw fallback retains ${status} speech evidence for explicit review`, review.ok && review.value.assessment.status === status);
      if (status === "wrong") {
        const sendEnabled = () => evaluate(`document.querySelector('.answer-send[aria-label="Send"]')?.disabled === false`);
        await evaluate(`document.querySelector('.answer-send[aria-label="Send"]').click()`);
        await poll(`!!document.querySelector('.answer-warning.red') && document.querySelector('.answer-send')?.disabled`, "explicit Send requires wrong-language override");
        const blocked = !await sendEnabled();
        await evaluate(`[...document.querySelectorAll(".answer-warning button")].find(b=>b.textContent==="Proceed anyway").click()`);
        const permitted = await sendEnabled();
        await focusComposer();
        await send("Input.insertText", { text: "Edited" });
        await poll(`document.querySelector(".answer-editor textarea")?.value.includes("Edited")`, "manual edit");
        check("built red override allows Send but resets on edit", blocked && permitted && !await sendEnabled());
        await startHeld();
        check("nonempty draft starts another hold without a discard prompt or reconnect", speech.takes === before + 1 &&
          await evaluate(`!document.querySelector('.answer-discard') && document.querySelector('.answer-preview')?.textContent.includes('Edited')`));
        await dispatch("keyDown", "Escape", "Escape", 27);
        await space("keyUp");
        await poll(`document.querySelector('.hold-to-talk')?.getAttribute('aria-pressed') === 'false' && !document.querySelector('.answer-editor textarea')?.readOnly`, "cancel revisit");
        check("cancelling the revisit preserves edited draft and saved wording", await evaluate(`document.querySelector('.answer-editor textarea')?.value.includes('Edited')`) && await readSaved(appended));
      }
    }
    speech.tags = undefined;
    await reset();
    check("explicit reset clears speech draft but preserves the submitted answer", await readSaved(appended));

    // Unlike a legacy single-take stop, a warm cut with no recognized words
    // is an ordinary empty result and does not start a Formatter.
    speech.emptyFinal = true;
    const beforeEmpty = speech.finalizes;
    await startHeld();
    await sleep(180);
    await space("keyUp");
    await poll(`document.querySelector('.hold-to-talk')?.dataset.warm === 'true'`, "empty cut leaves warm session");
    await sleep(150);
    check("empty warm cut leaves draft and saved answer unchanged", speech.finalizes === beforeEmpty + 1 &&
      speech.cuts.at(-1)?.transcript === "" && await warmTrack() &&
      await evaluate(`document.querySelector('.answer-editor textarea')?.value === "" && !document.querySelector('.answer-pipeline-chip')`) &&
      await readSaved(appended));
    speech.emptyFinal = false;

    const toggleMic = async () => {
      const point = await evaluate(`(() => { const r = document.querySelector('.hold-to-talk').getBoundingClientRect(); return { x:r.x+r.width/2,y:r.y+r.height/2 }; })()`);
      await send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, ...point });
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, ...point });
    };
    await toggleMic();
    await poll(`document.querySelector(".answer-panel")?.textContent.includes("Listening")`, "click toggles dictation on");
    await dispatch("keyDown", "Escape", "Escape", 27);
    await poll(`document.querySelector('.hold-to-talk')?.getAttribute('aria-pressed') === 'false' && !document.querySelector('.answer-editor textarea')?.readOnly`, "Escape cancellation");
    check("click starts capture and Escape cancels without producing a draft or closing the warm session",
      await warmTrack() && await evaluate(`document.querySelector(".answer-editor textarea")?.value === ""`));
    const beforeToggle = speech.finalizes;
    await toggleMic();
    await poll(`document.querySelector('.answer-status')?.textContent.includes('Listening')`, "click starts a second take");
    await sleep(180);
    await toggleMic();
    await waitRaw(raw);
    check("toggle dictation cuts once, retains editable raw text and reuses the speech connection", speech.finalizes === beforeToggle + 1 &&
      speech.takes === before + 1 && await warmTrack());

    const typedStatus = () => evaluate(`window.harness['answer:get'](${JSON.stringify(otherAddress)})`);
    await openPaper("Offline Second Paper");
    await openAnswer();
    const blankBadge = await evaluate(`!document.querySelector('.pdf-overlay-saved-control:not([hidden])')`);
    const typedTakes = speech.takes;
    await focusComposer();
    await send("Input.insertText", { text: "typed" });
    await dispatch("keyDown", " ", "Space", 32, 0, " ");
    await space("keyUp");
    await send("Input.insertText", { text: "without a microphone" });
    await poll(`document.querySelector('.answer-editor textarea')?.value === 'typed without a microphone'`, "Space types inside composer");
    check("Normalize appears for a nonempty typed draft", await evaluate(`!document.querySelector('.answer-normalize').hidden && document.querySelector('.answer-normalize').getBoundingClientRect().width > 0`));
    await poll(`window.__fakeAudioTracks.length > 0 && window.__fakeAudioTracks.every(track=>track.readyState==='ended')`, "paper switch releases warm microphone");
    const sttCleared = await evaluate(`window.harness['deepgram:deleteCredential']().then(r => r.ok)`);
    check("bare Space types in the focused composer without starting capture", speech.takes === typedTakes &&
      await evaluate(`window.__fakeAudioTracks.length > 0 && window.__fakeAudioTracks.every(track=>track.readyState==='ended') && !document.querySelector('.answer-preview')`));
    await evaluate(`document.querySelector('.answer-close').click()`);
    await poll(`!document.querySelector('.answer-panel')`, "composer closes without discarding the draft");
    await openAnswer();
    await poll(`document.querySelector('.answer-editor textarea')?.value === 'typed without a microphone'`, "draft restored after returning");
    check("closing and reopening composer preserves unsent typed wording and does not mark it Answered", blankBadge &&
      await evaluate(`document.querySelector('.answer-editor textarea')?.value === 'typed without a microphone' && !document.querySelector('.pdf-overlay-saved-control:not([hidden])')`));
    const noNormalize = await evaluate(`document.querySelector('.answer-normalize[aria-label="Normalize"]').disabled`);
    await evaluate(`document.querySelector('.answer-send[aria-label="Send"]').click()`);
    await poll(`document.querySelector('.pdf-overlay-saved-control:not([hidden])') !== null`, "typed SQLite ACK");
    check("Send works without a Deepgram credential or Formatter and shows no language warning", sttCleared && noNormalize && speech.takes === typedTakes &&
      await readSaved('typed without a microphone') && await evaluate(`!document.querySelector('.answer-warning')`));
    for (const [index, mods] of [[2, 2], [3, 4]]) { // Ctrl and Cmd respectively.
      await focusComposer();
      await send("Input.insertText", { text: `typed revision ${index}` });
      await dispatch("keyDown", "Enter", "Enter", 13, mods);
      await dispatch("keyUp", "Enter", "Enter", 13, mods);
      await readSaved(`typed revision ${index}`);
    }

    const beforeReload = await evaluate("performance.timeOrigin");
    await send("Page.reload");
    await poll(`performance.timeOrigin !== ${beforeReload} && !!document.querySelector('button[title="Settings"]')`, "reload typed answer");
    await send("Page.bringToFront");
    await watchTracks();
    await openPaper("Offline Second Paper");
    await openAnswer();
    const typed = (await typedStatus()).value?.answer;
    check("Ctrl+Enter and Cmd+Enter show the final revision after reopening; typed evidence is unassessed", typed?.revision === 3 &&
      typed.finalText === "typed revision 3" && typed.rawTranscript === "" && typed.segments.length === 0 &&
      typed.language.status === "unassessed" && typed.language.language === "en" && typed.language.basis === "typed_only" && !typed.language.proceeded);

    await configureSpeech(evaluate);
    await openPaper("Offline Voice Paper");
    await openAnswer();
    // Three real session exit controls must stop local tracks before awaiting the main barrier.
    const noMic = () => evaluate(`navigator.mediaDevices.getUserMedia({audio:true}).then(s=>{s.getTracks().forEach(t=>t.stop());return false;}, e=>e.name==="NotAllowedError")`);
    for (const action of ["Close", "Switch", "Delete session"]) {
      await startHeld();
      const live = await evaluate(`window.__fakeAudioTracks.at(-1)?.readyState === "live"`);
      if (action === "Switch") {
        await evaluate(`document.querySelector('.window-control[title="Show sidebar"]')?.click()`);
        await openPaper("Offline Second Paper");
      } else {
        if (action === "Delete session") await evaluate("document.querySelector('.paper-session-menu-toggle').click()");
        await evaluate(`[...document.querySelectorAll(".page-bar button")].find(b=>b.textContent===${JSON.stringify(action)}).click()`);
        if (action === "Delete session") {
          await poll(`Boolean(document.querySelector(".analysis-departure-dialog .danger-link"))`, "delete confirmation");
          await evaluate(`document.querySelector(".analysis-departure-dialog .danger-link").click()`);
        }
        await poll(`!document.querySelector(".question-paper-page")`, "departed paper");
      }
      await space("keyUp");
      check(`${action} leaves no active fake audio tracks or permission`, live &&
        await evaluate(`window.__fakeAudioTracks.every(track=>track.readyState==="ended")`) && await noMic());
      if (action !== "Delete session") { await openPaper("Offline Voice Paper"); await openAnswer(); }
    }
    check("Delete removed only the selected session after capture teardown",
      await fs.access(dir).then(() => false, error => error.code === "ENOENT") && await fs.access(other).then(() => true, () => false));
  });
}

export async function run(suite) {
  await suite.run("pipeline", exercise);
}
