// Run after the desktop build. Only writes fixture cards in a disposable profile.
import assert from "node:assert/strict";
import { withTestElectron, freePort, connectTestPage, eventually } from "./test-electron.mjs";
import { loopbackMainEntry } from "./smoke/harness.mjs";

await withTestElectron("anki-browser-", async (userData, launch) => {
  const port = await freePort();
  const child = launch(port, "ignore", await loopbackMainEntry(userData), ["--password-store=basic"]);
  const page = await connectTestPage(port, child);
  const evalPage = page.evaluate;
  const wait = (expr, label) => eventually(() => evalPage("Boolean(" + expr + ")"), label, 15000);
  const click = async (expr, label) => { await wait("(" + expr + ")?.disabled === false", label); await evalPage("(" + expr + ").click()"); };
  const el = selector => "document.querySelector(" + JSON.stringify(selector) + ")";
  const button = label => "[...document.querySelectorAll('button')].find(b => !b.disabled && b.textContent.trim() === " + JSON.stringify(label) + ")";
  try {
    await click(el("button[title=Settings]"), "Settings");
    await click(button("Plugins"), "Plugins settings");
    await click(el('input[aria-label="Enable Anki"]'), "enable Anki");
    await click(el(".settings-close-button"), "close Settings");
    // Seed the same database/read shape used by capture. No AnkiConnect or model requests.
    await evalPage(`new Promise((resolve,reject) => {
      const req = indexedDB.open("yapexam-core-anki", 2);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("questions")) db.createObjectStore("questions", {keyPath:"key"});
        if (!db.objectStoreNames.contains("receipts")) db.createObjectStore("receipts", {keyPath:"id"});
      };
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction("questions","readwrite");
        const blob = new Blob([Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="), c => c.charCodeAt(0))], {type:"image/png"});
        tx.objectStore("questions").put({key:"fixture",subjectId:"fixture",subjectLabel:"Science",title:"Source",created:1,
          question:"Source question",scheme:"Source scheme",answer:"",images:[{side:"back",blob}],cards:Array.from({length:60}, (_,i) => ({
            id:"n"+i,type:"Basic",rich:true,accent:"plain",modified:1,front:"<b>Cue "+i+"</b>",
            back:'<span style="color:#c86432">Answer '+i+'</span><br>Next line',images:i===0?[0]:[] }))});
        tx.oncomplete = () => {db.close();resolve(true)}; tx.onerror = () => reject(tx.error);
      };
    })`);
    await click("[...document.querySelectorAll('.sidebar-main-nav button')].find(b => b.lastChild.textContent === 'Anki')", "Anki sidebar");
    await wait("document.querySelectorAll('.anki-row').length === 60", "all compact rows");
    assert.equal(await evalPage("document.querySelectorAll('.anki-preview').length"), 1);
    assert.equal(await evalPage("getComputedStyle(document.querySelector('.anki-preview b')).fontWeight"), "700");
    assert.equal(await evalPage("getComputedStyle(document.querySelector('.anki-preview span')).color"), "rgb(200, 100, 50)");
    await wait("document.querySelector('.anki-preview img')?.naturalWidth === 1", "local PNG loaded");
    await click("document.querySelectorAll('.anki-row-open')[1]", "second note");
    await wait("document.querySelector('.anki-preview b')?.textContent === 'Cue 1'", "selected front");
    await click(button("Edit card"), "edit note");
    await wait("document.querySelector('.anki-field [aria-label=Front] b')?.textContent === 'Cue 1'", "populated editor");
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await evalPage(`{ const field = document.querySelector('.anki-field [aria-label="Front"]');
      field.focus(); const range = document.createRange(); range.selectNodeContents(field.firstChild.firstChild);
      const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range); }`);
    await wait("getSelection()?.toString() === 'Cue 1' && document.queryCommandEnabled('foreColor')", "focused editable selection");
    await click(el('button[aria-label="Front: purple text"]'), "format selected text");
    const purpleFront = "[...document.querySelectorAll('.anki-preview b, .anki-preview span')].some(n => n.textContent === 'Cue 1' && getComputedStyle(n).color === 'rgb(166, 107, 218)')";
    await wait(purpleFront, "edited front color in live preview");
    await click(button("Save"), "save note");
    await wait("!document.querySelector('.anki-field') && " + purpleFront, "edited purple front persisted");
    await click(el('input[aria-label="Select note: Cue 0"]'), "check first note");
    await click(el('input[aria-label="Select note: Cue 2"]'), "check third note");
    await wait("document.querySelector('.anki-selection small')?.textContent === '2 selected'", "two checked");
    await click(button("Delete selected"), "delete checked");
    assert.equal(await evalPage("document.querySelectorAll('.anki-row').length"), 60);
    await click(button("Confirm delete 2"), "confirm exact count");
    await wait("document.querySelectorAll('.anki-row').length === 58", "only two removed");
    assert.equal(await evalPage("document.querySelector('.anki-preview b').textContent"), "Cue 1");
    await page.send("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:false});
    await wait("document.querySelector('.anki-detail').getBoundingClientRect().top >= document.querySelector('.anki-index').getBoundingClientRect().bottom", "narrow stacked list and detail");
    assert.ok(await evalPage("document.querySelector('.anki-browser').scrollWidth <= document.querySelector('.anki-browser').clientWidth + 1"));
    console.log("PASS: compact list, selected note, colors and local figure, format/save, confirmed multi-delete, 390px stacked layout.");
  } catch (error) {
    console.error("Disposable fixture at failure:", await evalPage("({front:document.querySelector('.anki-field [aria-label=Front]')?.innerHTML,preview:document.querySelector('.anki-preview')?.innerHTML})"));
    throw error;
  } finally { page.close(); }
});
