// Real renderer input and draft persistence, without any model or speech dispatch.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { invoke, loopbackMainEntry, pageHelpers, seedVoicePaper, voiceFixturePdf } from "./smoke/harness.mjs";
import { connectTestPage, eventually, freePort, withTestElectron } from "./test-electron.mjs";

const address = { subjectId: "6".repeat(32), sessionId: "7".repeat(32), runId: "offline-question-nav", unitId: "1(a)" };
const second = { ...address, unitId: "1(b)" };
const third = { ...address, unitId: "2(a)" };
const base = unitId => ({ unitId, isContinuation: false, questionText: null, box: null, questionMarks: null,
  schemeMaxMarks: null, figureRefs: [], requiresVisualGrading: false });
const question = (unitId, top) => ({ ...base(unitId), box: [0.1, top, 0.6, 0.15], questionText: "Synthetic question", questionMarks: 1 });
const scheme = (unitId, top) => ({ ...base(unitId), box: [0.1, top, 0.6, 0.15], schemeText: "Synthetic answer [1]", schemeMaxMarks: 1 });
const pageEvidence = (slot, units) => ({ pageKind: slot, sectionHeading: "Section B", sectionTag: "B", figures: [], units });

await withTestElectron("yapexam-question-nav-", async (profile, launch) => {
  const pdf = Buffer.from(voiceFixturePdf().toString().replaceAll("480 200", "480 900"));
  await seedVoicePaper(profile, address, pdf, "Navigation paper", true, { fixturePages: {
    "q:01": pageEvidence("question", [question(address.unitId, 0.1), question(second.unitId, 0.55)]),
    "q:02": pageEvidence("question", [question(third.unitId, 0.55)]),
    "s:01": pageEvidence("scheme", [scheme(address.unitId, 0.1), scheme(second.unitId, 0.3), scheme(third.unitId, 0.5)]),
  } });
  await writeFile(join(profile, "subjects", address.subjectId, "subject.json"), JSON.stringify({
    version: 1, id: address.subjectId, name: "Navigation subject", createdAt: new Date().toISOString(), sessionCount: 1,
    settings: { schemaId: "spm-science-en", roleOverrides: {}, customModels: [] },
  }));
  const port = await freePort();
  const electron = launch(port, "ignore", await loopbackMainEntry(profile), ["--password-store=basic"]);
  const page = await connectTestPage(port, electron);
  const { evaluate, openPaper, openSettingsTab, closeSettings, dispatchKey, focusComposer } = pageHelpers(page);
  const poll = (expression, label) => eventually(() => evaluate(expression), label, 15000);
  const selected = id => `document.querySelector('.pdf-overlay-box[aria-pressed="true"]')?.dataset.unitId === ${JSON.stringify(id)}`;
  const waitUnit = async id => {
    await poll(selected(id), "selected " + id);
    await poll("!!document.querySelector('.answer-editor textarea') && !document.querySelector('.answer-editor textarea').readOnly && !document.querySelector('.answer-editor textarea').placeholder.startsWith('Loading')", "answer ready");
  };
  const press = async (key, text) => {
    const code = "Key" + key.toUpperCase(), vk = key.toUpperCase().charCodeAt(0);
    await dispatchKey("keyDown", key, code, vk, 0, text);
    await dispatchKey("keyUp", key, code, vk);
  };
  const edit = text => evaluate(`{ const e=document.querySelector('.answer-editor textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,${JSON.stringify(text)}); e.dispatchEvent(new Event('input',{bubbles:true})); }`);
  try {
    await openPaper("Navigation paper");
    await poll("document.querySelector('.pdf-question-navigation button[aria-label=\"Next question\"]')?.disabled === false", "navigation available");
    await evaluate("document.activeElement.blur()");
    await press("s");
    await waitUnit(address.unitId);
    await focusComposer();
    await press("s", "s");
    assert.equal(await evaluate(selected(address.unitId)), true, "typing must not navigate");
    await edit("first unsent draft");
    await evaluate("document.activeElement.blur()");
    await press("s");
    await waitUnit(second.unitId);
    await eventually(async () => (await invoke(evaluate, "answer:draftGet", address)).text === "first unsent draft", "first draft flushed");
    await edit("second unsent draft");
    await evaluate("document.querySelector('.pdf-question-navigation button[aria-label=\"Next question\"]').click()");
    await waitUnit(third.unitId);
    await poll(`(() => { const b = document.querySelector('.pdf-overlay-box[data-unit-id="${third.unitId}"]'); const s = document.querySelector('.question-pane .pdf-scroll'); const r = b?.getBoundingClientRect(), v = s?.getBoundingClientRect(); return r && v && r.top >= v.top - 2 && r.top < v.bottom; })()`, "next-page question revealed");
    assert.equal(await evaluate("document.querySelector('.pdf-question-navigation button[aria-label=\"Next question\"]').disabled"), true);
    await edit("last unsent draft");
    await eventually(async () => (await invoke(evaluate, "answer:draftGet", third)).text === "last unsent draft", "last question autosaved without navigation");
    await evaluate("document.activeElement.blur()");
    await press("w");
    await waitUnit(second.unitId);
    await poll("document.querySelector('.answer-editor textarea').value === 'second unsent draft'", "second draft restored");
    await openSettingsTab();
    await evaluate(`(() => { const group = document.querySelector('[aria-label="Question shortcuts"]'); const [prev,next] = group.querySelectorAll('select'); if (!prev.querySelector('option[value=p]').disabled || !next.querySelector('option[value=w]').disabled) throw Error('collision not disabled'); next.value='n'; next.dispatchEvent(new Event('change',{bubbles:true})); })()`);
    await evaluate(`(() => { const button = [...document.querySelectorAll('.answer-preferences button')].find(b => b.textContent === 'Change shortcut'); button.focus(); button.click(); })()`);
    await press("w");
    await poll("document.querySelector('.answer-preferences [role=status]').textContent.includes('already in use')", "mic rejects question shortcut");
    await dispatchKey("keyDown", "F2", "F2", 113);
    await dispatchKey("keyUp", "F2", "F2", 113);
    await poll("document.querySelector('.answer-preferences').textContent.includes('Current shortcut: F2')", "mic remapped");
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
    console.log("PASS W/S, clickable navigation, typing safety, cross-page reveal, key remapping and per-question autosave");
  } finally { page.close(); }
});
