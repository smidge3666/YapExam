import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { withSpeechPage, pageHelpers, seedPapers, invoke, canary, configureSpeech, sleep, eventually } from "./harness.mjs";
async function exercise(userData, launch, stop, check) {
  await withSpeechPage(userData, launch, async (page, speech) => {
    const { evaluate, send, poll, watchTracks, space, openPaper, openAnswer, startHeld,
      selectSettingsTab, openSettingsTab: openAnswerSettings, closeSettings, focusComposer, dispatchKey: dispatch } = pageHelpers(page);
    await invoke(evaluate, "subject:create", { name: "Local folder", settings: { schemaId: null, customModels: [], roleOverrides: {} } });
    await seedPapers(userData, evaluate);
    await configureSpeech(evaluate);
    await send("Page.reload");
    await poll(`[...document.querySelectorAll('.folder-name')].some(el => el.textContent.includes('Local folder'))`, "empty subject folder");
    await evaluate(`[...document.querySelectorAll('.folder-name')].find(b=>b.textContent.includes('Local folder')).click()`);
    await poll(`document.querySelector('.subject-settings-toggle')?.getAttribute('aria-expanded') === 'false'`, 'subject settings collapsed');
    check('subject settings are hidden by default and the gear reveals them', await evaluate(`(() => {const gear=document.querySelector('.subject-settings-toggle'), panel=document.querySelector('#subject-configuration'); if(!panel.hidden) return false; gear.click(); return true;})()`));
    await poll(`!document.querySelector('#subject-configuration').hidden`, 'subject settings revealed');
    await poll(`document.querySelector('.subject-settings select option[value="spm-science-en"]') !== null`, 'subject schema choices');
    await evaluate(`(() => {
      const schema = document.querySelector('.subject-settings select');
      schema.value = 'spm-science-en'; schema.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await poll(`window.harness['subject:list']().then(r => r.value.some(s => s.name === 'Local folder' && s.settings.schemaId === 'spm-science-en'))`, 'subject schema auto-saved');
    await poll(`!document.querySelector('.subject-settings select')?.disabled`, 'subject save settled');
    check('subject settings need no Save button', await evaluate(`!document.querySelector('.subject-settings button[type=submit]') && document.querySelectorAll('.subject-settings select').length === 1 && document.querySelector('[data-testid=subject-answer-language]')?.textContent.includes('English')`));
    await evaluate(`document.querySelector('.subject-settings-toggle').click()`);
    await poll(`document.querySelector('#subject-configuration').hidden`, 'subject gear hides settings');
    await evaluate(`document.querySelector('[aria-label="Settings for Local folder"]').click()`);
    await poll(`!document.querySelector('#subject-configuration').hidden`, 'sidebar gear reopens settings');
    const configuredSubject = await evaluate(`window.harness['subject:list']().then(r => r.value.find(s => s.name === 'Local folder'))`);
    check('Subject settings save only the chosen schema', configuredSubject?.settings?.schemaId === 'spm-science-en' && !('medium' in configuredSubject.settings));

    await openPaper("Offline Voice Paper");
    await openAnswer();
    await watchTracks();
    const debugState = () => evaluate(`(() => {
      const control = id => document.querySelector('[data-testid="' + id + '"]');
      return [control('debug-marking-scheme').checked, control('animation-speed').value,
        control('debug-suppress-notifications').checked, control('debug-pdf-metrics').checked];
    })()`);
    const toggleDebug = id => evaluate(`document.querySelector('[data-testid=' + ${JSON.stringify(id)} + ']').click()`);
    const setSpeed = speed => evaluate(`(() => {
      const el = document.querySelector('[data-testid=animation-speed]');
      el.value = ${JSON.stringify(speed)}; el.dispatchEvent(new Event('change', {bubbles:true}));
    })()`);
    const changeAppearance = async (selector, value) => {
      await evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true}));
      })()`);
      await poll(`document.querySelector(${JSON.stringify(selector)})?.value === ${JSON.stringify(value)}`, "appearance control updated");
    };
    const isDebugState = async expected => JSON.stringify(await debugState()) === JSON.stringify(expected);
    const defaults = [false, "100", false, false];
    // Seed a dismissed genuine loopback fault for deduplication.
    speech.malformedFinal = true;
    const startWithAudio = async () => {
      const frames = speech.frameSizes.length;
      await startHeld();
      await eventually(() => speech.frameSizes.length > frames, "loopback received audio before release");
    };
    await startWithAudio();
    await space("keyUp");
    await poll(`[...document.querySelectorAll('.toast')].some(el=>el.textContent.includes('The speech service returned an incomplete or invalid result'))`, 'invalid speech notification');
    await poll(`!document.querySelector('.answer-editor textarea')?.readOnly &&
      window.__fakeAudioTracks.at(-1)?.readyState === 'ended'`, 'failed capture released composer and track');

    await evaluate(`[...document.querySelectorAll('.toast')].find(el=>el.textContent.includes('The speech service returned an incomplete or invalid result')).querySelector('button[aria-label="Dismiss notification"]').click()`);
    await poll(`![...document.querySelectorAll('.toast')].some(el=>el.textContent.includes('The speech service returned an incomplete or invalid result'))`, "initial fault dismissed");
    // Use the same genuine loopback fault to exercise presentation suppression.
    // Observe the real notification subscription and safe log even when hidden.
    await evaluate(`(() => {
      window.__invalidSpeechNotifications = 0;
      window.__stopInvalidSpeechAudit = window.harness.onNotification(n => {
        if (n.code === 'E_VOICE_PROTOCOL') window.__invalidSpeechNotifications++;
      });
    })()`);
    const invalidSpeechFault = async () => {
      const before = await evaluate("window.__invalidSpeechNotifications");
      await startWithAudio();
      await space("keyUp");
      await poll(`window.__invalidSpeechNotifications > ${before} && !document.querySelector('.answer-editor textarea')?.readOnly && document.querySelector('.hold-to-talk')?.getAttribute('aria-pressed') === 'false' && window.__fakeAudioTracks.at(-1)?.readyState === 'ended'`, "invalid speech fault settled");
    };
    const invalidToast = `[...document.querySelectorAll('.toast')].some(el=>el.textContent.includes('The speech service returned an incomplete or invalid result'))`;
    await sleep(5100); // the dismissed entry remains deduplicated for five seconds
    await invalidSpeechFault();
    await poll(invalidToast, "fresh invalid speech toast");
    await openAnswerSettings("Debug");
    check("Debug controls default to OFF/100/OFF/OFF", await isDebugState(defaults));
    check("Settings places Plugins before Debug", await evaluate(`[...document.querySelectorAll('.settings-nav [role=tab]')].map(b=>b.textContent.replace(/\\d+$/, '')).join(',') === 'General,Appearance,Models,Providers,Agents,Schemas,Plugins,Debug'`));
    await selectSettingsTab("General", '[data-testid=pdf-cache-usage]');
    check("General keeps its cache control but no Debug controls", await evaluate(`!document.querySelector('[data-testid=animation-speed], [data-testid=debug-marking-scheme], [data-testid=debug-reset]')`));
    await selectSettingsTab("Debug", '[data-testid=debug-marking-scheme]');
    await toggleDebug("debug-suppress-notifications");
    await poll(`!document.querySelector('.toast')`, "mute clears visible notification queue");
    await closeSettings();
    const faultLogCount = async () => (await readFile(join(userData, "logs/main.log"), "utf8")).match(/"code":"E_VOICE_PROTOCOL"/g)?.length ?? 0;
    const beforeMutedLog = await faultLogCount();
    await invalidSpeechFault();
    await eventually(async () => await faultLogCount() > beforeMutedLog, "muted speech fault logged");
    check("mute suppresses fresh speech faults and retry actions while preserving notification delivery and safe logs",
      await evaluate(`!document.querySelector('.toast') && !document.querySelector('.answer-editor textarea')?.readOnly`));
    await openAnswerSettings("Debug");
    await toggleDebug("debug-suppress-notifications");
    await closeSettings();
    await sleep(5100);
    check("unmute does not replay discarded notifications after deduplication expires", await evaluate(`!document.querySelector('.toast')`));
    await invalidSpeechFault();
    await poll(invalidToast, "new speech fault after unmute");
    await invalidSpeechFault();
    await poll(`[...document.querySelectorAll('.toast')].filter(el=>el.textContent.includes('The speech service returned an incomplete or invalid result')).length === 1 && [...document.querySelectorAll('.toast strong')].some(el=>el.textContent.includes('×2'))`, "fresh fault deduplicated");
    check("unmute admits a fresh fault and coalesces its duplicate", true);
    await openAnswerSettings("Debug");
    await toggleDebug("debug-suppress-notifications");
    await closeSettings();
    await evaluate(`document.querySelector('.answer-editor textarea').focus()`);
    await send("Input.insertText", { text: "unsent muted draft" });
    await poll(`document.querySelector('.answer-editor textarea')?.value === 'unsent muted draft'`, "unsent draft while muted");
    await startWithAudio();
    check("mute does not change the draft or prevent nonempty paper dictation",
      await evaluate(`!document.querySelector('.answer-discard') && document.querySelector('.answer-preview')?.textContent.includes('unsent muted draft')`));
    // A malformed Finalize is a genuine warm-session fault, not an empty
    // utterance (which intentionally succeeds without a notification).
    const beforeMutedDraftFault = await evaluate("window.__invalidSpeechNotifications");
    await space("keyUp");
    await poll(`window.__invalidSpeechNotifications > ${beforeMutedDraftFault} && window.__fakeAudioTracks.at(-1)?.readyState === 'ended' &&
      document.querySelector('.answer-editor textarea')?.value === 'unsent muted draft'`, "muted fault retains draft and releases track");
    check("second mute discards another fault", await evaluate(`!document.querySelector('.toast')`));
    await openAnswerSettings("Debug");
    await toggleDebug("debug-reset");
    check("Debug Reset restores all defaults and unmuting does not replay old faults", await isDebugState(defaults) && await evaluate(`!document.querySelector('.toast')`));
    await closeSettings();
    await invalidSpeechFault();
    await poll(invalidToast, "new speech fault after Debug Reset");
    await evaluate(`[...document.querySelectorAll('.toast')].find(el=>el.textContent.includes('The speech service returned an incomplete or invalid result')).querySelector('button[aria-label="Dismiss notification"]').click(); window.__stopInvalidSpeechAudit();`);
    await poll(`!(${invalidToast})`, "fresh notification dismissed after Debug Reset");
    speech.malformedFinal = false;

    check("debug mode starts OFF and does not render linked criteria", await evaluate(`!document.querySelector('.answer-debug') && !document.querySelector('.answer-panel').textContent.includes('keyword')`));
    const byText = (selector, text) => `[...document.querySelectorAll(${JSON.stringify(selector)})].find(el=>el.textContent===${JSON.stringify(text)})`;
    const clickText = (selector, text) => evaluate(`${byText(selector, text)}.click()`);
    const armBinding = () => evaluate(`(() => { const b = ${byText(".answer-preferences button", "Change shortcut")}; b.focus(); b.click(); })()`);
    await openAnswerSettings();
    check("General shows Space and no marking-scheme checkbox", await evaluate(`document.querySelector('.answer-preferences').textContent.includes('Current shortcut: Space') && !document.querySelector('.answer-preferences:not(.drawing-preferences) input[type=checkbox]') && !document.querySelector('[data-testid=debug-marking-scheme], [data-testid=animation-speed]') && document.querySelector('.drawing-pressure-setting input').checked`));
    await armBinding();
    let reserved = true;
    for (const [key, code] of [["Escape", 27], ["Enter", 13], ["Backspace", 8], ["Tab", 9]]) {
      await dispatch("keyDown", key, key, code);
      await dispatch("keyUp", key, key, code);
      reserved &&= await evaluate(`document.querySelector('.answer-preferences [role=status]').textContent.includes('are reserved') && document.querySelector('.answer-preferences').textContent.includes('Current shortcut: Space')`);
    }
    check("shortcut capture rejects Escape, Enter, Backspace and Tab with inline feedback", reserved);
    await armBinding();
    await dispatch("keyDown", "F2", "F2", 113);
    await dispatch("keyUp", "F2", "F2", 113);
    await poll(`document.querySelector('.answer-preferences')?.textContent.includes('Current shortcut: F2')`, "F2 binding");
    await selectSettingsTab("Debug", '[data-testid="debug-marking-scheme"]');
    await toggleDebug("debug-marking-scheme");
    await toggleDebug("debug-suppress-notifications");
    await toggleDebug("debug-pdf-metrics");
    await setSpeed("10");
    check("all Debug controls can be set independently", await isDebugState([true, "10", true, true]));
    await selectSettingsTab("Appearance", "[data-testid=overlay-full-border-picker]");
    check("Appearance contains no keyboard shortcut or writing behavior controls", await evaluate(`!document.querySelector('.answer-preferences, .drawing-preferences')`));
    await changeAppearance('[data-testid=overlay-full-border-picker]', "#123456");
    await changeAppearance('[data-testid=page-map-color-committed]', "#654321");
    await evaluate(`document.querySelector('[data-testid=overlay-reset-all]').click(); document.querySelector('.page-map-settings .section-head button').click()`);
    await selectSettingsTab("General", ".answer-preferences");
    await clickText(".answer-preferences button", "Reset to default");
    await selectSettingsTab("Debug", '[data-testid="debug-marking-scheme"]');
    check("Appearance and shortcut resets leave all four Debug controls unchanged", await isDebugState([true, "10", true, true]));
    await selectSettingsTab("Appearance", "[data-testid=overlay-full-border-picker]");
    await changeAppearance('[data-testid=overlay-full-border-picker]', "#123456");
    await changeAppearance('[data-testid=page-map-color-committed]', "#654321");
    const originalMargin = await evaluate(`document.querySelector('.settings-content label.field .margin-row input[type=range]').value`);
    await changeAppearance('.settings-content label.field .margin-row input[type=range]', "75");
    await selectSettingsTab("General", ".answer-preferences");
    await armBinding();
    await dispatch("keyDown", "F2", "F2", 113);
    await dispatch("keyUp", "F2", "F2", 113);
    await poll(`document.querySelector('.answer-preferences')?.textContent.includes('Current shortcut: F2')`, "restored F2 binding");
    const beforePreferenceReload = await evaluate("performance.timeOrigin");
    await send("Page.reload");
    await poll(`performance.timeOrigin !== ${beforePreferenceReload} && !!document.querySelector('button[title="Settings"]')`, "reload preferences");
    await send("Page.bringToFront");
    await watchTracks();
    await openAnswerSettings();
    check("custom shortcut persists across renderer reload", await evaluate(`document.querySelector('.answer-preferences').textContent.includes('Current shortcut: F2')`));
    await selectSettingsTab("Debug", '[data-testid="debug-marking-scheme"]');
    check("all four Debug preferences persist across renderer reload", await isDebugState([true, "10", true, true]));
    await setSpeed("100");
    await toggleDebug("debug-suppress-notifications");
    await closeSettings();
    await openPaper("Offline Second Paper");
    await openAnswer();
    await evaluate(`document.querySelector('.answer-debug summary').click()`);
    check("debug mode handles a unit without linked criteria", await evaluate(`document.querySelector('.answer-debug').open && document.querySelector('.answer-debug').textContent.includes('No marking scheme linked.') && !document.querySelector('.answer-debug ol')`));
    await openPaper("Offline Voice Paper");
    await openAnswer();
    check("debug mode renders the ordered scheme projection, conflicting maxima and safe Markdown", await evaluate(`(() => {
      const details = document.querySelector('.answer-debug');
      if (!details || details.open) return false;
      details.querySelector('summary').click();
      const dd = [...details.querySelectorAll('dd')].map(el=>el.textContent);
      return details.open && details.querySelector('summary').textContent === 'Debug — Marking Scheme' &&
        dd[0] === '1(a)' && dd[2] === '2' && dd[3] === '3' && dd[4].toLowerCase().includes('conflict') &&
        details.querySelector('.scheme-markdown strong')?.textContent === 'keyword' && details.querySelector('u')?.textContent === 'anchor' &&
        details.querySelector('u strong')?.textContent === 'both' && !details.querySelector('img') && details.textContent.includes('<img src="test">');
    })()`));
    const sttRestored = await evaluate(`window.harness['deepgram:setCredential']({credential:${JSON.stringify(canary)}}).then(r=>r.ok)`);
    if (!sttRestored) throw Error("could not restore the synthetic STT credential");
    check("Mic icon exposes F2 in its accessible label and tooltip", await evaluate(`(() => {
      const button = document.querySelector('.hold-to-talk');
      return button.title.includes('F2') && button.getAttribute('aria-label').includes('F2');
    })()`));
    const waitForListening = label => poll(`document.querySelector('.answer-status')?.textContent.includes('Listening')`, label).catch(async error => {
      const state = await evaluate(`({ status: document.querySelector('.answer-status')?.textContent,
        focused: document.hasFocus(), active: document.activeElement?.tagName, draft: document.querySelector(".answer-editor textarea")?.value, discard: Boolean(document.querySelector(".discard-confirm")), toasts: document.querySelector('.toasts')?.textContent })`);
      throw Error(error.message + ': ' + JSON.stringify(state));
    });
    await send("Page.bringToFront");
    await focusComposer();
    await dispatch("keyDown", "F2", "F2", 113);
    await waitForListening("custom F2 starts while composer is focused");
    await sleep(150);
    await dispatch("keyUp", "F2", "F2", 113);
    const firstDraft = "unsent muted draft offline spoken sample";
    const secondDraft = firstDraft + " offline spoken sample";
    const waitRaw = (text, label) => poll(`document.querySelector('.answer-editor textarea')?.value === ${JSON.stringify(text)} &&
      document.querySelector('.answer-pipeline-chip[data-state=failed]') && document.querySelector('.hold-to-talk')?.dataset.warm === 'true'`, label);
    await waitRaw(firstDraft, "custom F2 release");
    check("custom F2 records from the focused composer and leaves the fake device warm", await evaluate(`window.__fakeAudioTracks.at(-1)?.readyState === 'live'`));

    await openAnswerSettings();
    await armBinding();
    await dispatch("keyDown", "Control", "ControlLeft", 17, 2);
    await dispatch("keyDown", " ", "Space", 32, 2);
    await dispatch("keyUp", " ", "Space", 32, 2);
    await dispatch("keyUp", "Control", "ControlLeft", 17);
    await poll(`document.querySelector('.answer-preferences').textContent.includes('Current shortcut: Ctrl+Space')`, "modified binding");
    await closeSettings();
    await openPaper("Offline Voice Paper");
    await openAnswer();
    await send("Page.bringToFront");
    await focusComposer();
    // Settings is display-only, and reopening the same session is a no-op.
    // Preserve the failed Formatter's raw draft across the shortcut change,
    // then append on the same warm connection rather than discarding it.
    await poll(`document.querySelector('.answer-editor textarea')?.value === ${JSON.stringify(firstDraft)}`, "F2 draft retained across binding change");
    const beforeChord = speech.takes, beforeChordCuts = speech.finalizes;
    await dispatch("keyDown", "Control", "ControlLeft", 17, 2);
    await dispatch("keyDown", " ", "Space", 32, 2);
    await waitForListening("Ctrl+Space in composer");
    check("Ctrl+Space appends without a discard confirmation", await evaluate(`!document.querySelector('.answer-discard') && document.querySelector('.answer-preview')?.textContent.includes(${JSON.stringify(firstDraft)})`));
    await sleep(180);
    await dispatch("keyUp", "Control", "ControlLeft", 17);
    await waitRaw(secondDraft, "modifier releases before primary key");
    await evaluate(`(() => {
      document.querySelector('.answer-close').focus();
      window.__chordRelease = null;
      // The app intentionally stops immediate propagation. Observe the real
      // trusted keyup's preventDefault call instead of a later event listener.
      const original = Event.prototype.preventDefault;
      Event.prototype.preventDefault = function() {
        original.call(this);
        if (this.isTrusted && this.type === "keyup" && this.code === "Space") {
          window.__chordRelease = this.defaultPrevented;
          Event.prototype.preventDefault = original;
        }
      };
    })()`);
    await space("keyUp");
    await poll("window.__chordRelease !== null", "physical Space release audited");
    check("Ctrl+Space binds and releases cleanly even when Ctrl lifts first and focus changes", speech.takes === beforeChord && speech.finalizes === beforeChordCuts + 1 && await evaluate(`window.__fakeAudioTracks.at(-1)?.readyState === 'live' && window.__chordRelease === true && !!document.querySelector('.answer-panel')`));
    await openAnswerSettings();
    await selectSettingsTab("Debug", '[data-testid="debug-marking-scheme"]');
    await toggleDebug("debug-suppress-notifications");
    await setSpeed("50");
    const appearanceSnapshot = () => evaluate(`Object.fromEntries(Object.keys(localStorage)
      .filter(k => k.startsWith('yapexam-') && !['yapexam-debug-mode','yapexam-animation-speed','yapexam-suppress-notifications','yapexam-pdf-metrics'].includes(k))
      .sort().map(k => [k, localStorage.getItem(k)]))`);
    const beforeDebugReset = await appearanceSnapshot();
    await toggleDebug("debug-reset");
    check("Debug Reset restores only its four values and preserves other stored preferences",
      await isDebugState(defaults) && JSON.stringify(await appearanceSnapshot()) === JSON.stringify(beforeDebugReset) &&
      await evaluate(`['yapexam-debug-mode','yapexam-animation-speed','yapexam-suppress-notifications','yapexam-pdf-metrics'].map(k=>localStorage.getItem(k)).join(',') === 'false,100,false,false'`));
    await selectSettingsTab("General", ".answer-preferences");
    check("Debug Reset leaves the nondefault Ctrl+Space binding unchanged", await evaluate(`document.querySelector('.answer-preferences').textContent.includes('Current shortcut: Ctrl+Space')`));
    await clickText(".answer-preferences button", "Reset to default");
    await selectSettingsTab("Appearance", "[data-testid=overlay-full-border-picker]");
    check("Debug Reset preserves nondefault appearance controls", await evaluate(`document.querySelector('[data-testid=overlay-full-border-picker]').value === '#123456' && document.querySelector('[data-testid=page-map-color-committed]').value === '#654321' && document.querySelector('.settings-content label.field .margin-row input[type=range]').value === '75'`));
    await evaluate(`document.querySelector('[data-testid=overlay-reset-all]').click(); document.querySelector('.page-map-settings .section-head button').click()`);
    await changeAppearance('.settings-content label.field .margin-row input[type=range]', originalMargin);
    await closeSettings();
    await openPaper("Offline Voice Paper");
    await openAnswer();
    check("reset restores Space and turning OFF removes the debug block", await evaluate(`document.querySelector('.hold-to-talk').getAttribute('aria-label').includes('Space') && !document.querySelector('.answer-debug')`));
  });
}

export async function run(suite) {
  await suite.run("preferences", exercise);
}
