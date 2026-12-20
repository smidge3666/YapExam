// Real renderer input and draft persistence, without any model or speech dispatch.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { invoke, loopbackMainEntry, pageHelpers, seedVoicePaper, voiceFixturePdf } from "./smoke/harness.mjs";
import { connectTestPage, eventually, freePort, withTestElectron } from "./test-electron.mjs";

const address = { subjectId: "6".repeat(32), sessionId: "7".repeat(32), runId: "offline-question-nav", unitId: "1(a)" };
const second = { ...address, unitId: "1(b)" };
const third = { ...address, unitId: "2(a)" };
const bottomOnly = { ...address, sessionId: "8".repeat(32), runId: "offline-bottom-nav" };
const base = unitId => ({ unitId, isContinuation: false, questionText: null, box: null, questionMarks: null,
  schemeMaxMarks: null, figureRefs: [], requiresVisualGrading: false });
const question = (unitId, top) => ({ ...base(unitId), box: [0.1, top, 0.6, 0.15], questionText: "Synthetic question", questionMarks: 1 });
const scheme = (unitId, top) => ({ ...base(unitId), box: [0.1, top, 0.6, 0.15], schemeText: "Synthetic answer [1]", schemeMaxMarks: 1 });
const pageEvidence = (slot, units) => ({ pageKind: slot, sectionHeading: "Section B", sectionTag: "B", figures: [], units });

await withTestElectron("yapexam-question-nav-", async (profile, launch) => {
  const pdf = Buffer.from(voiceFixturePdf().toString().replaceAll("480 200", "480 900"));
  await seedVoicePaper(profile, address, pdf, "Navigation paper", true, { fixturePages: {
    "q:01": pageEvidence("question", [question(address.unitId, 0.01), question(second.unitId, 0.55)]),
    "q:02": pageEvidence("question", [question(third.unitId, 0.55)]),
    "s:01": pageEvidence("scheme", [scheme(address.unitId, 0.1), scheme(second.unitId, 0.3), scheme(third.unitId, 0.5)]),
  } });
  await seedVoicePaper(profile, bottomOnly, pdf, "Bottom-only paper", true, { fixturePages: {
    "q:01": pageEvidence("question", []),
    "q:02": pageEvidence("question", [question(bottomOnly.unitId, 0.85)]),
    "s:01": pageEvidence("scheme", [scheme(bottomOnly.unitId, 0.1)]),
  } });
  await writeFile(join(profile, "subjects", address.subjectId, "subject.json"), JSON.stringify({
    version: 1, id: address.subjectId, name: "Navigation subject", createdAt: new Date().toISOString(), sessionCount: 2,
    settings: { schemaId: "general", roleOverrides: {}, customModels: [] },
  }));
  const port = await freePort();
  const entry = await loopbackMainEntry(profile);
  const wrapper = await readFile(entry, "utf8");
  // Gate the synthetic open acknowledgement so the focus/keyup assertions
  // exercise a pending warm capture without a microphone or speech server.
  const openGate = join(profile, "navigation-voice-open-gate");
  const openCount = join(profile, "navigation-voice-open-count");
  const rejectedSend = join(profile, "navigation-rejected-send");
  const closeCount = join(profile, "navigation-voice-close-count");
  await writeFile(openGate, "0");
  await writeFile(openCount, "0");
  await writeFile(closeCount, "0");
  await writeFile(entry, `
    import { ipcMain } from "electron";
    import { readFile, writeFile } from "node:fs/promises";
    const handle = ipcMain.handle.bind(ipcMain);
    let failed = false, failedRead = false;
    let opens = 0, closes = 0;
    ipcMain.handle = (channel, fn) => handle(channel, async (event, request) => {
      if (channel === "voice:sessionOpen") {
        const attempt = ++opens;
        await writeFile(${JSON.stringify(openCount)}, String(attempt));
        const deadline = Date.now() + 15000;
        while (Number(await readFile(${JSON.stringify(openGate)}, "utf8")) < attempt && Date.now() < deadline)
          await new Promise(resolve => setTimeout(resolve, 20));
        return {ok:false,error:{code:"E_VOICE_NETWORK",message:"Synthetic offline speech connection rejection",detail:null,retryable:true}};
      }
      if (channel === "voice:sessionClose") {
        await writeFile(${JSON.stringify(closeCount)}, String(++closes));
        return {ok:true,value:undefined};
      }
      if (channel === "answer:get" && request.unitId === "1(a)" && !failedRead) {
        failedRead = true;
        return {ok:false,error:{code:"E_ANSWER_BUSY",message:"Synthetic read failure",detail:null,retryable:true}};
      }
      if (channel === "answer:send" && request.finalText === "rejected answer") {
        await writeFile(${JSON.stringify(rejectedSend)}, request.unitId);
        return {ok:false,error:{code:"E_ANSWER_WRITE",message:"Synthetic send failure",detail:null,retryable:true}};
      }
      if (channel === "answer:draftSave") {
        if (request.text === "coalesced navigation draft") await new Promise(resolve => setTimeout(resolve, 1500));
        if (request.text === "navigation save failure") {
          if (!failed) {
            failed = true;
            return {ok:false,error:{code:"E_ANSWER_WRITE",message:"Synthetic write failure",detail:null,retryable:true}};
          }
          await new Promise(resolve => setTimeout(resolve, 750));
        }
      }
      return fn(event, request);
    });
    ${wrapper}
  `);
  const electron = launch(port, "ignore", entry, ["--password-store=basic"]);
  const page = await connectTestPage(port, electron);
  const { evaluate, openPaper, openSettingsTab, selectSettingsTab, closeSettings, dispatchKey, focusComposer, clickPoint } = pageHelpers(page);
  const poll = (expression, label) => eventually(() => evaluate(expression), label, 15000);
  const selected = id => `document.querySelector('.pdf-overlay-box[aria-pressed="true"]')?.dataset.unitId === ${JSON.stringify(id)}`;
  const waitUnit = async id => {
    await poll(selected(id), "selected " + id);
    await poll("!!document.querySelector('.answer-editor textarea') && !document.querySelector('.answer-editor textarea').readOnly && !document.querySelector('.answer-editor textarea').placeholder.startsWith('Loading')", "answer ready");
  };
  const press = async (key, text) => {
    const code = key.startsWith("Arrow") ? key : "Key" + key.toUpperCase();
    const vk = { ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39 }[key] ?? key.toUpperCase().charCodeAt(0);
    await dispatchKey("keyDown", key, code, vk, 0, text);
    await dispatchKey("keyUp", key, code, vk);
  };
  const auditedPress = async (key, prevented) => {
    await evaluate("window.__navKeyAudit = null");
    await press(key);
    await poll(`window.__navKeyAudit?.key === ${JSON.stringify(key)}`, "native key audit " + key);
    assert.equal(await evaluate("window.__navKeyAudit.prevented"), prevented, key + " default prevention");
  };
  const focusPane = selector => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.tabIndex = -1; el.focus({preventScroll:true}); if (document.activeElement !== el) throw Error("pane not focused"); })()`);
  const bindQuestion = (index, key) => evaluate(`(() => { const el = document.querySelectorAll('[aria-label="Question shortcuts"] select')[${index}]; el.value = ${JSON.stringify(key)}; el.dispatchEvent(new Event('change',{bubbles:true})); })()`);
  const edit = text => evaluate(`{ const e=document.querySelector('.answer-editor textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,${JSON.stringify(text)}); e.dispatchEvent(new Event('input',{bubbles:true})); }`);
  const focusControl = selector => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.focus({preventScroll:true}); if (document.activeElement !== el) throw Error("control not focused"); })()`);
  const clickControl = async selector => {
    const q = JSON.stringify(selector);
    await evaluate(`document.querySelector(${q}).scrollIntoView({block:"center",inline:"nearest"})`);
    const point = await eventually(() => evaluate(`(() => { const el=document.querySelector(${q}); const r=el.getBoundingClientRect(); const x=(r.left+r.right)/2,y=(r.top+r.bottom)/2; return el.contains(document.elementFromPoint(x,y)) ? {x,y} : null; })()`), "pointer target " + selector);
    await clickPoint(point);
  };
  const nativeKey = async (key, code, vk, text) => {
    await dispatchKey("keyDown", key, code, vk, 0, text);
    await dispatchKey("keyUp", key, code, vk);
  };
  try {
    await openPaper("Navigation paper");
    await evaluate(`(() => {
      window.__spaceAudit = [];
      const seen = new WeakSet();
      const audit = e => {
        if (!e.isTrusted || !["keydown", "keyup"].includes(e.type) || seen.has(e)) return;
        seen.add(e);
        const spaceAudit = window.__spaceAudit;
        setTimeout(() => {
          if (e.type === "keydown") window.__navKeyAudit = {key:e.key, prevented:e.defaultPrevented};
          if (e.code === "Space") spaceAudit.push([e.type,e.defaultPrevented,e.repeat]);
        }, 0);
      };
      for (const type of ["keydown", "keyup"]) window.addEventListener(type, audit, true);
      // The paper's earlier window listener can stop immediate propagation
      // before this audit listener runs. Observe that same event once.
      const stop = Event.prototype.stopImmediatePropagation;
      Event.prototype.stopImmediatePropagation = function () {
        audit(this);
        return stop.call(this);
      };
    })()`);
    await poll("document.querySelector('.pdf-question-navigation button[aria-label=\"Next question\"]')?.disabled === false", "navigation available");
    await evaluate("document.activeElement.blur()");
    await press("s");
    await poll("!!document.querySelector('.answer-read-error button')", "failed answer read offers Retry");
    assert.equal(await evaluate("document.querySelector('.hold-to-talk').disabled && document.querySelector('.answer-send').disabled"), true);
    await evaluate("document.querySelector('.answer-read-error button').click()");
    await waitUnit(address.unitId);
    const menu = ".paper-session-menu-toggle";
    const paperControls = ".paper-controls-toggle";
    await clickControl(paperControls);
    await poll(`document.activeElement !== document.querySelector('${paperControls}')`, "pointer toolbar blur");
    await clickControl(paperControls);
    await poll(`document.activeElement !== document.querySelector('${paperControls}')`, "pointer toolbar blur after reopen");
    await clickControl(menu);
    await poll(`document.querySelector('${menu}').getAttribute('aria-expanded') === 'true' && document.activeElement === document.querySelector('${menu}')`, "expanded menu keeps pointer focus");
    await clickControl(menu);
    await poll(`document.querySelector('${menu}').getAttribute('aria-expanded') === 'false' && document.activeElement !== document.querySelector('${menu}')`, "closed menu releases pointer focus");
    await focusControl(paperControls);
    await nativeKey("Tab", "Tab", 9);
    await poll(`document.activeElement === document.querySelector('${menu}')`, "Tab reaches session menu");
    await nativeKey("Enter", "Enter", 13, "\r");
    await poll(`document.querySelector('${menu}').getAttribute('aria-expanded') === 'true' && document.activeElement === document.querySelector('${menu}')`, "Enter opens menu and retains keyboard focus");
    await nativeKey("Escape", "Escape", 27);
    await poll(`document.querySelector('${menu}').getAttribute('aria-expanded') === 'false'`, "Escape closes menu");
    const firstBox = '.pdf-overlay-box[data-unit-id="1(a)"]';
    const secondBox = '.pdf-overlay-box[data-unit-id="1(b)"]';
    await clickControl(secondBox);
    await waitUnit(second.unitId);
    await poll(`document.activeElement !== document.querySelector(${JSON.stringify(secondBox)})`, "pointer question switch releases focus");
    await clickControl(firstBox);
    await waitUnit(address.unitId);
    await poll(`document.activeElement !== document.querySelector(${JSON.stringify(firstBox)})`, "pointer question box releases focus");
    await focusComposer();
    await press("s", "s");
    assert.equal(await evaluate(selected(address.unitId)), true, "typing must not navigate");
    await nativeKey(" ", "Space", 32, " ");
    await poll("document.querySelector('.answer-editor textarea').value === 's '", "Space remains ordinary typing in the composer");
    await edit("first unsent draft");
    // Existing text is the append base, not a retake confirmation. The
    // physical Space press remains consumed if focus moves during capture.
    let attempt = 0;
    for (const selector of ['.pdf-overlay-box[data-unit-id="1(b)"]', '.pdf-question-navigation button[aria-label="Next question"]', '.question-paper-page .page-bar-actions > button.secondary-button']) {
      attempt++;
      await focusControl(selector);
      await evaluate("window.__spaceAudit = []");
      await dispatchKey("keyDown", " ", "Space", 32, 0, " ");
      await eventually(async () => Number(await readFile(openCount, "utf8")) === attempt, "warm capture attempted from " + selector);
      await poll("document.querySelector('.answer-waveform')?.dataset.phase === 'connecting' && !!document.querySelector('.answer-append-label') && document.querySelector('.answer-preview')?.textContent.includes('first unsent draft') && !document.querySelector('.answer-discard')", "Space shows append preview rather than activating " + selector);
      await focusControl(".hold-to-talk");
      await page.send("Input.dispatchKeyEvent", {type:"keyDown", key:" ", code:"Space", windowsVirtualKeyCode:32, text:" ", autoRepeat:true});
      await dispatchKey("keyUp", " ", "Space", 32);
      await poll("window.__spaceAudit.length === 3", "repeat and release audited");
      assert.deepEqual(await evaluate("window.__spaceAudit"), [["keydown",true,false],["keydown",true,true],["keyup",true,false]]);
      assert.equal(await evaluate(selected(address.unitId)), true, "Space must not select another question");
      assert.equal(await evaluate("document.querySelector('.question-paper-page .page-bar h1')?.textContent"), "Navigation paper", "Space must not close the paper");
      assert.equal(await evaluate("document.querySelector('.answer-editor textarea').value"), "first unsent draft");
      await poll("!document.querySelector('.answer-discard') && !document.querySelector('.answer-live') && document.querySelector('.hold-to-talk').getAttribute('aria-pressed') === 'false'", "Space release stops the hold without toggling the focused mic");
      await writeFile(openGate, String(attempt));
      await eventually(async () => Number(await readFile(closeCount, "utf8")) === attempt, "synthetic connection released");
      assert.equal(Number(await readFile(openCount, "utf8")), attempt, "no duplicate connection from repeat or release");
    }
    await openSettingsTab();
    await focusControl('button[title="Close settings"]');
    await nativeKey(" ", "Space", 32, " ");
    await poll("!document.querySelector('.settings-window')", "Space activates the focused modal control instead of the mic");
    assert.equal(await evaluate("document.querySelector('.answer-editor textarea').value"), "first unsent draft");
    // A native dialog is modal even without an explicit aria-modal attribute.
    await evaluate(`(() => { const d = document.createElement('dialog'); d.id = 'shortcut-test-dialog'; const b = document.createElement('button'); b.textContent = 'Test dialog action'; b.type = 'button'; b.onclick = () => { d.dataset.clicked = 'true'; }; d.append(b); document.querySelector('.question-paper-page').append(d); d.showModal(); b.focus(); })()`);
    await nativeKey(" ", "Space", 32, " ");
    await poll("document.querySelector('#shortcut-test-dialog').dataset.clicked === 'true'", "native dialog Space activation");
    assert.equal(await evaluate("!!document.querySelector('.answer-discard') || !!document.querySelector('.answer-live')"), false, "native dialog never starts capture");
    assert.equal(Number(await readFile(openCount, "utf8")), attempt, "modal Space never opens a speech session");
    await evaluate("document.querySelector('#shortcut-test-dialog').close(); document.querySelector('#shortcut-test-dialog').remove()");
    console.log("PASS paper pointer blur, expanded menu focus, Tab/Enter, editable/modal Space, and warm append hold repeat/release");
    await evaluate("document.activeElement.blur()");
    await press("s");
    await waitUnit(second.unitId);
    await eventually(async () => (await invoke(evaluate, "answer:draftGet", address)).text === "first unsent draft", "first draft flushed");
    await edit("second unsent draft");
    await evaluate(`(() => { const s = document.querySelector('.question-pane .pdf-scroll'); window.__scrollSteps = []; s.addEventListener('scroll', () => window.__scrollSteps.push(s.scrollTop)); })()`);
    await evaluate("document.querySelector('.pdf-question-navigation button[aria-label=\"Next question\"]').click()");
    await waitUnit(third.unitId);
    await poll(`(() => { const b = document.querySelector('.pdf-overlay-box[data-unit-id="${third.unitId}"]'); const s = document.querySelector('.question-pane .pdf-scroll'); const r = b?.getBoundingClientRect(), v = s?.getBoundingClientRect(); return r && v && Math.abs(r.top - (v.top + v.height / 2)) <= 4; })()`, "next-page question revealed at viewer midpoint");
    assert.ok(await evaluate("new Set(window.__scrollSteps.map(Math.round)).size >= 3"), "question reveal animates smoothly across intermediate scroll positions");
    assert.equal(await evaluate("document.querySelector('.pdf-question-navigation button[aria-label=\"Next question\"]').disabled"), true);
    await edit("last unsent draft");
    await eventually(async () => (await invoke(evaluate, "answer:draftGet", third)).text === "last unsent draft", "last question autosaved without navigation");
    await evaluate("document.activeElement.blur()");
    await press("w");
    await waitUnit(second.unitId);
    await poll("document.querySelector('.answer-editor textarea').value === 'second unsent draft'", "second draft restored");

    // The outgoing unit stays selected until its draft is durable. A rapid
    // opposite shortcut replaces the pending target rather than skipping units.
    await edit("coalesced navigation draft");
    await evaluate("document.activeElement.blur()");
    await press("s");
    await press("w");
    assert.equal(await evaluate(selected(second.unitId)), true, "pending save retains source selection");
    // The composer still owns Space while its outgoing save blocks new capture.
    // A focused paper Close must not replace the coalesced question destination.
    await focusControl('.question-paper-page .page-bar-actions > button.secondary-button');
    assert.equal(await evaluate("document.querySelector('.answer-editor textarea').readOnly && document.querySelector('.hold-to-talk').disabled"), true, "navigation pending before Space");
    await evaluate("window.__spaceAudit = []");
    await dispatchKey("keyDown", " ", "Space", 32, 0, " ");
    await page.send("Input.dispatchKeyEvent", {type:"keyDown", key:" ", code:"Space", windowsVirtualKeyCode:32, text:" ", autoRepeat:true});
    await dispatchKey("keyUp", " ", "Space", 32);
    await poll("window.__spaceAudit.length === 3", "pending navigation Space audited");
    assert.deepEqual(await evaluate("window.__spaceAudit"), [["keydown",true,false],["keydown",true,true],["keyup",true,false]]);
    assert.equal(await evaluate(selected(second.unitId)), true, "Space retains the pending source until persistence");
    assert.equal(await evaluate("!!document.querySelector('.answer-editor textarea') && document.querySelector('.answer-editor textarea').readOnly && !document.querySelector('.answer-discard') && !document.querySelector('.answer-live')"), true, "no capture during pending save");
    assert.equal(await evaluate("document.querySelector('.question-paper-page .page-bar h1')?.textContent"), "Navigation paper", "Space does not close the paper");
    await waitUnit(address.unitId);
    assert.equal((await invoke(evaluate, "answer:draftGet", second)).text, "coalesced navigation draft");
    assert.equal(Number(await readFile(openCount, "utf8")), attempt, "a released Space press cannot start capture after navigation saves");
    await press("s");
    await waitUnit(second.unitId);
    assert.equal(await evaluate("document.querySelector('.answer-editor textarea').value"), "coalesced navigation draft");

    // Failed persistence must keep the source editable and offer the same
    // recovery used for paper departure; Retry must actually run the write.
    await edit("navigation save failure");
    await evaluate("document.activeElement.blur()");
    await press("s");
    await poll("!!document.querySelector('.draft-departure-dialog')", "navigation save failure recovery");
    assert.equal(await evaluate(selected(second.unitId)), true);
    assert.equal(await evaluate("document.querySelector('.answer-editor textarea').value"), "navigation save failure");
    assert.equal((await invoke(evaluate, "answer:get", second)).answer, null);
    await evaluate("[...document.querySelectorAll('.draft-departure-dialog button')].find(b=>b.textContent==='Retry').click()");
    await poll("!document.querySelector('.draft-departure-dialog')", "retry started");
    await press("w");
    assert.equal(await evaluate(selected(second.unitId)), true, "retry retains source selection");
    await waitUnit(address.unitId);
    assert.equal((await invoke(evaluate, "answer:draftGet", second)).text, "navigation save failure");
    await press("s");
    await waitUnit(second.unitId);
    assert.equal(await evaluate("document.querySelector('.answer-editor textarea').value"), "navigation save failure");
    console.log("PASS coalesced navigation waits for outgoing draft; pending Space cannot activate Close; failed save retains source, Retry persists and navigates");

    // Begin a hold before navigation, while its outgoing text is still dirty.
    // The hold's draft preparation and navigation share the delayed write.
    await edit("coalesced navigation draft");
    await evaluate("document.activeElement.blur()");
    await dispatchKey("keyDown", " ", "Space", 32, 0, " ");
    await press("w");
    assert.equal(await evaluate(selected(second.unitId)), true, "held navigation retains outgoing unit until its draft saves");
    assert.equal(await evaluate("!document.querySelector('.answer-live')"), true, "no outgoing capture while draft save is pending");
    assert.equal(Number(await readFile(openCount, "utf8")), attempt, "no session opens on the outgoing unit");
    attempt++;
    await poll(`${selected(address.unitId)} && document.querySelector('.answer-waveform')?.dataset.phase === 'connecting' && !!document.querySelector('.answer-append-label') && document.querySelector('.answer-preview')?.textContent.includes('first unsent draft') && !document.querySelector('.answer-discard')`, "pending hold follows committed navigation target and its append base");
    await eventually(async () => Number(await readFile(openCount, "utf8")) === attempt, "exactly one retargeted warm connection opens");
    assert.equal((await invoke(evaluate, "answer:draftGet", second)).text, "coalesced navigation draft");
    await dispatchKey("keyUp", " ", "Space", 32);
    await poll("!document.querySelector('.answer-live') && document.querySelector('.hold-to-talk').getAttribute('aria-pressed') === 'false'", "retargeted hold released");
    await writeFile(openGate, String(attempt));
    await eventually(async () => Number(await readFile(closeCount, "utf8")) === attempt, "retargeted synthetic connection released");
    assert.equal(Number(await readFile(openCount, "utf8")), attempt, "no duplicate connection on release");
    await waitUnit(address.unitId);
    assert.equal(await evaluate("document.querySelector('.answer-editor textarea').value"), "first unsent draft");
    await press("s");
    await waitUnit(second.unitId);
    console.log("PASS held Space during delayed draft save retargets after committed W/S navigation");

    await openSettingsTab();
    await evaluate(`(() => { const group = document.querySelector('[aria-label="Question shortcuts"]'); const [prev,next] = group.querySelectorAll('select'); if (!prev.querySelector('option[value=p]').disabled || !next.querySelector('option[value=w]').disabled) throw Error('collision not disabled'); next.value='n'; next.dispatchEvent(new Event('change',{bubbles:true})); })()`);
    await evaluate(`(() => { const button = [...document.querySelectorAll('.answer-preferences button')].find(b => b.textContent === 'Change shortcut'); button.focus(); button.click(); })()`);
    await press("p");
    await poll("document.querySelector('.answer-preferences [role=status]').textContent.includes('already in use')", "mic rejects pen shortcut");
    await press("w");
    await poll("document.querySelector('.answer-preferences [role=status]').textContent.includes('already in use')", "mic rejects question shortcut");
    await press("n");
    await poll("document.querySelector('.answer-preferences [role=status]').textContent.includes('already in use')", "mic rejects next shortcut");
    await dispatchKey("keyDown", "F2", "F2", 113);
    await dispatchKey("keyUp", "F2", "F2", 113);
    await poll("document.querySelector('.answer-preferences').textContent.includes('Current shortcut: F2')", "mic remapped");
    await selectSettingsTab("General", ".drawing-preferences");
    assert.equal(await evaluate(`[...document.querySelectorAll('.drawing-preferences select')].every(el => ['w','n'].every(key => el.querySelector('option[value='+key+']').disabled))`), true, "both drawing tools reject question bindings");
    // Force a change even on a disabled option to exercise the preference handler, not just its UI.
    await evaluate(`(() => { const selects = document.querySelectorAll('.drawing-preferences select'); for (const [i,key] of [[0,'w'],[1,'n']]) { selects[i].value=key; selects[i].dispatchEvent(new Event('change',{bubbles:true})); } })()`);
    assert.deepEqual(await evaluate("JSON.parse(localStorage.getItem('yapexam-drawing-shortcuts'))"), { pen: "p", eraser: "e" });
    await closeSettings();
    await evaluate("document.activeElement.blur()");
    await press("s");
    assert.equal(await evaluate(selected(second.unitId)), true, "old key no longer navigates");
    await press("n");
    await waitUnit(third.unitId);
    await poll("document.querySelector('.answer-editor textarea').value === 'last unsent draft'", "last draft restored");
    assert.match(await evaluate("document.querySelector('.hold-to-talk').title"), /F2/);
    assert.equal((await invoke(evaluate, "answer:get", third)).answer, null, "autosave never submits");
    assert.equal(await evaluate("JSON.parse(localStorage.getItem('yapexam-question-shortcuts')).next"), "n");
    console.log("PASS W/S, clickable navigation, typing safety, cross-page reveal, three-way shortcut conflicts and per-question autosave");

    await openSettingsTab();
    await bindQuestion(1, "ArrowDown");
    await closeSettings();
    await focusPane('.controls-pane[data-open="true"] .controls-scroll');
    await auditedPress("w", true);
    await waitUnit(second.unitId);
    await auditedPress("ArrowDown", false);
    assert.equal(await evaluate(selected(second.unitId)), true, "controls-pane arrow leaves question selection alone");
    await evaluate("document.querySelector('.paper-scheme-toggle').click()");
    await poll('!!document.querySelector(\'.scheme-pane[data-open="true"] .pdf-scroll\')', "scheme pane open");
    await focusPane('.scheme-pane[data-open="true"] .pdf-scroll');
    await auditedPress("ArrowDown", false);
    assert.equal(await evaluate(selected(second.unitId)), true, "scheme-pane arrow leaves question selection alone");
    await auditedPress("w", true);
    await waitUnit(address.unitId);
    await evaluate("document.querySelector('.paper-scheme-close').click()");
    await openSettingsTab();
    await bindQuestion(0, "ArrowUp");
    await closeSettings();
    await evaluate("document.activeElement.blur()");
    await auditedPress("ArrowUp", true);
    assert.equal(await evaluate(selected(address.unitId)), true, "first question boundary");
    await auditedPress("ArrowDown", true);
    await waitUnit(second.unitId);
    await auditedPress("ArrowDown", true);
    await waitUnit(third.unitId);
    await auditedPress("ArrowDown", true);
    assert.equal(await evaluate(selected(third.unitId)), true, "last question boundary");
    console.log("PASS bound arrow boundaries, open-pane arrow yielding and letter navigation from either pane");

    const pageTop = () => evaluate("document.querySelector('.question-pane .pdf-page').getBoundingClientRect().top");
    const toggleDrawing = async enabled => {
      const before = await pageTop();
      await evaluate("document.querySelector('.question-pane .write-mode').click(); document.activeElement.blur()");
      await poll(`!!document.querySelector('.pdf-writing-toolbar') === ${enabled}`, "writing toolbar toggle");
      assert.ok(Math.abs(await pageTop() - before) <= 1, `paper stays put on Draw Mode ${enabled ? "entry" : "exit"}`);
    };
    await evaluate("document.querySelector('.question-pane .pdf-scroll').dispatchEvent(new Event('wheel'))");
    await evaluate("document.querySelector('.question-pane .pdf-scroll').scrollTop = 0");
    await toggleDrawing(true);
    await toggleDrawing(false);
    await evaluate("document.querySelector('.question-pane .pdf-scroll').scrollTop = 300");
    await toggleDrawing(true);
    await toggleDrawing(false);
    await toggleDrawing(true);
    const beforeWrap = await pageTop();
    const toolbarHeight = () => evaluate("document.querySelector('.pdf-writing-toolbar').offsetHeight");
    const initialHeight = await toolbarHeight();
    await evaluate("document.querySelector('.pdf-writing-toolbar').style.width = '260px'");
    await evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
    assert.ok(await toolbarHeight() > initialHeight, "toolbar wrapped");
    assert.ok(Math.abs(await pageTop() - beforeWrap) <= 1, "wrapping the writing toolbar keeps the paper still");
    const aboveToolbar = `(() => { const b = document.querySelector('.pdf-overlay-box[aria-pressed="true"]'); const t = document.querySelector('.pdf-writing-toolbar'); return b && t && b.getBoundingClientRect().top >= t.getBoundingClientRect().bottom + 12; })()`;
    await press("ArrowUp");
    await waitUnit(second.unitId);
    await poll(aboveToolbar, "mid-page Write Mode reveal clearance");
    await press("ArrowUp");
    await waitUnit(address.unitId);
    await poll(aboveToolbar, "first-page top Write Mode reveal clearance");
    await poll("document.querySelector('.question-pane .pdf-scroll').scrollTop === 0", "reveal reached the start of the paper");
    await toggleDrawing(false);
    await evaluate("document.querySelector('.question-pane .pdf-scroll').scrollTop = 400");
    await poll("getComputedStyle(document.querySelector('.question-pane .pdf-page-stack')).paddingTop === '0px'", "unused toolbar space released after scrolling");
    const enter = () => nativeKey("Enter", "Enter", 13, "\r");
    await press("ArrowDown");
    await waitUnit(second.unitId);
    await focusControl('.pdf-question-navigation button[aria-label="Previous question"]');
    await enter();
    await waitUnit(address.unitId);
    assert.equal(await evaluate("document.activeElement.matches('.answer-editor textarea')"), false, "Enter activates focused Previous");
    await evaluate("document.activeElement.blur()");
    await press("ArrowDown");
    await waitUnit(second.unitId);
    await enter();
    await poll("document.activeElement.matches('.answer-editor textarea')", "Enter focuses the selected answer");
    await edit("");
    await enter();
    assert.equal(await evaluate(selected(second.unitId)), true, "empty Enter stays put");
    await page.send("Input.insertText", { text: "rejected answer" });
    await enter();
    await eventually(async () => (await readFile(rejectedSend, "utf8").catch(() => "")) === second.unitId, "synthetic send rejection executed on second");
    await poll("!document.querySelector('.answer-send').disabled", "failed send releases the editor");
    assert.equal(await evaluate(selected(second.unitId)), true, "failed Enter stays put");
    assert.equal(await evaluate("document.activeElement.value"), "rejected answer");
    await edit("");
    await page.send("Input.insertText", { text: "save in place" });
    await dispatchKey("keyDown", "Enter", "Enter", 13, 2);
    await dispatchKey("keyUp", "Enter", "Enter", 13, 2);
    await eventually(async () => (await invoke(evaluate, "answer:get", second)).answer?.finalText === "save in place", "Ctrl+Enter saves second");
    await poll("document.activeElement.matches('.answer-editor textarea') && document.activeElement.value === 'save in place' && document.querySelector('.answer-send').disabled", "Ctrl+Enter shows saved text without a draft");
    assert.equal(await evaluate(selected(second.unitId)), true, "Ctrl+Enter stays on second");
    await evaluate("document.activeElement.select()");
    await page.send("Input.insertText", { text: "first line" });
    await dispatchKey("keyDown", "Enter", "Enter", 13, 8, "\r");
    await dispatchKey("keyUp", "Enter", "Enter", 13, 8);
    await page.send("Input.insertText", { text: "second line" });
    await enter();
    await waitUnit(third.unitId);
    assert.equal((await invoke(evaluate, "answer:get", second)).answer?.finalText, "first line\nsecond line");
    await poll("document.activeElement.matches('.answer-editor textarea')", "successful send focuses next answer");
    await nativeKey("Escape", "Escape", 27);
    assert.equal(await evaluate("document.activeElement.matches('.answer-editor textarea')"), false);
    await press("ArrowUp");
    await waitUnit(second.unitId);
    await poll("document.querySelector('.answer-editor textarea').value === 'first line\\nsecond line' && document.querySelector('.answer-send').disabled", "unfocused saved answer");
    assert.equal(await evaluate("document.activeElement.matches('.answer-editor textarea')"), false);
    await press("ArrowDown");
    await waitUnit(third.unitId);
    await enter();
    await enter();
    await eventually(async () => (await invoke(evaluate, "answer:get", third)).answer?.finalText === "last unsent draft", "last answer saved");
    assert.equal(await evaluate(selected(third.unitId)), true);
    console.log("PASS Enter focuses, saves and advances, Shift+Enter adds a line, last answer saves in place");

    await openPaper("Bottom-only paper");
    await poll("document.querySelector('.pdf-question-navigation button[aria-label=\"Next question\"]')?.disabled === false", "bottom-only navigation available");
    assert.equal(await evaluate("!!document.querySelector('.pdf-composer-island')"), false, "first selection has no existing composer");
    await evaluate("document.activeElement.blur()");
    await press("ArrowDown");
    await waitUnit(bottomOnly.unitId);
    const aboveComposer = `(() => { const b = document.querySelector('.pdf-overlay-box[aria-pressed="true"]'), c = document.querySelector('.pdf-composer-island'), s = document.querySelector('.question-pane .pdf-scroll'); const r = b?.getBoundingClientRect(), v = s?.getBoundingClientRect(); return r && c && v && r.top >= v.top - 2 && r.bottom <= c.getBoundingClientRect().top - 4; })()`;
    try {
      await poll(aboveComposer, "first selection near final page bottom revealed above composer");
    } catch (error) {
      console.error(await evaluate(`(() => { const s = document.querySelector('.question-pane .pdf-scroll'), stack = s.querySelector('.pdf-page-stack'), c = document.querySelector('.pdf-composer-island'), b = document.querySelector('.pdf-overlay-box[aria-pressed="true"]'); return {scrollTop:s.scrollTop, scrollHeight:s.scrollHeight,clientHeight:s.clientHeight, scrollRect:s.getBoundingClientRect().toJSON(), box:b.getBoundingClientRect().toJSON(), composer:c.getBoundingClientRect().toJSON(), clearance:getComputedStyle(stack).paddingBottom, pages:[...s.querySelectorAll('.pdf-page')].map(p=>({top:p.offsetTop,height:p.offsetHeight}))}; })()`));
      throw error;
    }
    // Repeat with the viewer fully measured: the only missing layout is the
    // new composer, so this specifically regresses the synchronous reveal bug.
    await evaluate("document.querySelector('.answer-close').click()");
    await poll("!document.querySelector('.pdf-composer-island') && !!document.querySelector('.pdf-overlay-box')", "composer closed, PDF still measured");
    await evaluate("document.querySelector('.question-pane .pdf-scroll').scrollTop = 0; document.activeElement.blur()");
    await press("ArrowDown");
    await waitUnit(bottomOnly.unitId);
    await poll(aboveComposer, "measured PDF first selection revealed after composer mounts");
    console.log("PASS first-selection composer clearance and Write Mode toolbar clearance (including first-page top)");

    await evaluate("document.querySelector('.answer-close').click()");
    await poll("!document.querySelector('.pdf-composer-island')", "composer closed before Grading jump");
    await evaluate("document.querySelector('.question-pane .pdf-scroll').scrollTop = 0; document.querySelector('#session-tab-grading').click()");
    await poll("!!document.querySelector('.grading-question-grid button')?.offsetWidth", "Grading question visible");
    await evaluate("document.querySelector('.grading-question-grid button').click()");
    await waitUnit(bottomOnly.unitId);
    await poll(aboveComposer, "Grading jump reveals the question above the composer");
    assert.equal(await evaluate("document.querySelector('.grading-question-grid button').getAttribute('aria-current')"), "true");
    console.log("PASS Grading navigator selects and reveals the final-page question");
  } finally { page.close(); }
});
