import * as fs from "node:fs/promises";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { withSpeechPage, pageHelpers, seedVoicePaper, voiceFixturePdf, invoke, canary, configureSpeech, sleep } from "./harness.mjs";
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
    // A focused ordinary control cannot turn a mic hold into its own click.
    await evaluate(`document.querySelector('.answer-close').focus()`);
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
    await poll(`document.querySelector(".answer-panel")?.textContent.includes("Listening") ||
      [...document.querySelectorAll(".toast")].find(el => /denied|disconnected|intact/.test(el.textContent))?.textContent`, "fake mic and worklet ready");
    const recording = await evaluate(`document.querySelector(".answer-panel")?.textContent.includes("Listening")`);
    if (!recording) throw Error("Fake capture could not start: " + await evaluate(`document.querySelector(".toasts")?.textContent`));
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32, autoRepeat: true });
    const videoDenied = await evaluate(`navigator.mediaDevices.getUserMedia({video:true}).then(s=>{s.getTracks().forEach(t=>t.stop());return false;}, e=>e.name==="NotAllowedError")`);
    check("built app denies video even while an audio capture lease is eligible", videoDenied);
    await sleep(240);
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
    await poll(`document.querySelector(".answer-editor textarea")?.value === "offline spoken sample" &&
      !document.querySelector(".answer-editor textarea")?.readOnly`, "finished worklet take").catch(async error => {
      const state = await evaluate(`({ status: document.querySelector('.answer-status')?.textContent,
        focused: document.hasFocus(), active: document.activeElement?.className, toasts: document.querySelector('.toasts')?.textContent })`);
      throw Error(error.message + ': ' + JSON.stringify(state) + ` (${speech.frameSizes.length} frames, finished=${speech.finish})`);
    });
    check("local worklet sends nominal and trailing PCM frames to loopback", speech.takes === before + 1 &&
      speech.frameSizes.slice(1).includes(3200) && speech.frameSizes.at(-1) > 0 && speech.frameSizes.at(-1) < 3200);
    check("Space and repeats on the focused answer-close control record once without closing the composer",
      await evaluate(`!!document.querySelector('.answer-panel') && document.querySelector('.answer-editor textarea')?.value === 'offline spoken sample'`) && speech.takes === before + 1);
    await evaluate(`document.querySelector('.answer-send[aria-label="Send"]').click()`);
    await readSaved("offline spoken sample");
    const afterRelease = await evaluate(`navigator.mediaDevices.getUserMedia({audio:true}).then(s=>{s.getTracks().forEach(t=>t.stop());return false;}, e=>e.name==="NotAllowedError")`);
    check("Send shows committed answer and release revokes audio permission", afterRelease);

    // A deferred pointer-focus release can blur the mic during a keyboard hold.
    // Only physical key release (or window-level abandonment) should end it.
    await watchTracks();
    const beforeBlur = speech.takes;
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
    await poll(`document.querySelector('.answer-editor textarea')?.value === 'offline spoken sample' && !document.querySelector('.answer-editor textarea')?.readOnly`, "blurred microphone hold finishes on key release");
    check("blurred keyboard hold returns a single transcript and releases the track", speech.takes === beforeBlur + 1 &&
      await evaluate(`window.__fakeAudioTracks.at(-1)?.readyState === 'ended'`));

    const voiceLogs = await Promise.all([join(userData, 'logs/main.log'), join(dir, 'agent-log.jsonl')].map(path => readFile(path, 'utf8')));
    check("built-main logs omit answer text and credential", voiceLogs.every(log => !log.includes(canary) && !log.includes('offline spoken sample') && !log.includes('offline edited sample')));
    await watchTracks();
    for (const [tone, tags] of [["orange", ["en", "en", "en", "en", "fr"]], ["red", ["fr"]], ["neutral", [null]]]) {
      speech.tags = tags;
      await startHeld();
      await sleep(130);
      await space("keyUp");
      await poll(`Boolean(document.querySelector(".answer-warning.${tone}"))`, `${tone} warning`);
      const sendEnabled = () => evaluate(`document.querySelector('.answer-send[aria-label="Send"]')?.disabled === false`);
      if (tone !== "red") {
        check(`built answer panel shows ${tone} without blocking Send`, await sendEnabled());
      } else {
        const blocked = !await sendEnabled();
        await evaluate(`[...document.querySelectorAll(".answer-warning button")].find(b=>b.textContent==="Proceed anyway").click()`);
        const permitted = await sendEnabled();
        await evaluate(`document.querySelector(".answer-editor textarea").focus()`);
        await send("Input.insertText", { text: "Edited" });
        await poll(`document.querySelector(".answer-editor textarea")?.value.includes("Edited")`, "manual edit");
        check("built red override allows Send but resets on edit", blocked && permitted && !await sendEnabled());
        await focusMic();
        const beforeRetake = speech.takes;
        await space("keyDown");
        await space("keyUp");
        await poll(`Boolean(document.querySelector(".discard-cancel"))`, "in-panel retake confirmation");
        await evaluate(`document.querySelector(".discard-cancel").click()`);
        check("declining a retake preserves edited and saved wording without connecting", speech.takes === beforeRetake &&
          await evaluate(`document.querySelector(".answer-editor textarea")?.value.includes("Edited")`) && await readSaved("offline spoken sample"));

      }
    }
    speech.tags = undefined;

    // Clearing a reviewed spoken draft must not leave a phantom discard prompt.
    // Keep provenance if the student types wording again before starting a new take.
    await evaluate(`document.querySelector(".answer-editor textarea").focus()`);
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: 2 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: 2 });
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
    await poll(`document.querySelector(".answer-editor textarea")?.value === ""`, "cleared reviewed draft");
    check("clearing reviewed wording hides warning but preserves saved answer", await evaluate(`!document.querySelector(".answer-warning")`) && await readSaved("offline spoken sample"));
    await send("Input.insertText", { text: " " });
    await focusMic();
    await space("keyDown");
    await poll(`document.querySelector(".answer-panel")?.textContent.includes("Listening")`, "blank retake starts without confirmation");
    check("blank or whitespace-only reviewed draft starts a retake without discard dialog", await evaluate(`!document.querySelector(".answer-discard")`));
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await space("keyUp");
    await poll(`document.querySelector('.hold-to-talk')?.getAttribute('aria-pressed') === 'false' && !document.querySelector('.answer-editor textarea')?.readOnly`, "blank retake cancellation");


    const toggleMic = async () => {
      const point = await evaluate(`(() => { const r = document.querySelector('.hold-to-talk').getBoundingClientRect(); return { x:r.x+r.width/2,y:r.y+r.height/2 }; })()`);
      await send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, ...point });
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, ...point });
    };
    await toggleMic();
    await poll(`document.querySelector(".answer-panel")?.textContent.includes("Listening")`, "click toggles dictation on");
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await poll(`document.querySelector('.hold-to-talk')?.getAttribute('aria-pressed') === 'false' && !document.querySelector('.answer-editor textarea')?.readOnly`, "Escape cancellation");
    check("click starts capture and Escape cancels without producing a draft",
      await evaluate(`window.__fakeAudioTracks.at(-1)?.readyState === "ended" && document.querySelector(".answer-editor textarea")?.value === ""`));
    const beforeToggle = speech.takes;
    await toggleMic();
    await poll(`document.querySelector('.answer-status')?.textContent.includes('Listening')`, "click starts a second take");
    await sleep(180);
    await toggleMic();
    await poll(`document.querySelector('.answer-editor textarea')?.value === 'offline spoken sample' && !document.querySelector('.answer-editor textarea')?.readOnly`, "click stops and reviews dictation");
    check("toggle dictation releases tracks, yields editable text and makes one speech connection", speech.takes === beforeToggle + 1 &&
      await evaluate(`window.__fakeAudioTracks.at(-1)?.readyState === 'ended' && document.querySelector('.hold-to-talk')?.getAttribute('aria-pressed') === 'false'`));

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
