// Emulated touch input against the mobile paper layout using loopback speech and a fake Chromium mic.
import assert from "node:assert/strict";
import { join } from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { eventually, withTestElectron } from "./test-electron.mjs";
import { configureSpeech, invoke, pageHelpers, seedVoicePaper, sleep, voiceFixturePdf, startFakeSpeech, withPage } from "./smoke/harness.mjs";

await withTestElectron("yapexam-orb-", async (profile, launch) => {
  const { entry, stats: speech, close } = await startFakeSpeech(profile);
  try {
    // Observe only the synthetic destination and freshness bit at main's IPC boundary.
    const cuts = join(profile, "switches.jsonl");
    const main = await readFile(entry, "utf8");
    await writeFile(entry, `import { ipcMain } from "electron";
      import { appendFileSync } from "node:fs";
      const register = ipcMain.handle.bind(ipcMain);
      ipcMain.handle = (channel, handler) => register(channel, channel === "voice:holdCut"
        ? (event, request) => {
            if (request.reason === "switch") appendFileSync(${JSON.stringify(cuts)},
              JSON.stringify([request.nextUnitId, request.nextFresh]) + "\\n");
            return handler(event, request);
          }
        : handler);
      ${main}`);
    await withPage(launch, (page, errors) => exerciseOrb(page, errors, speech, cuts), { entry });
  } finally { await close(); }

  async function exerciseOrb(page, errors, speech, cuts) {
    const { evaluate, send, poll, openPaper, watchTracks, dispatchKey, space } = pageHelpers(page);
    const subject = await invoke(evaluate, "subject:create", { name: "Orb", settings: { schemaId: "general", roleOverrides: {}, customModels: [] } });
    const first = { subjectId: subject.id, sessionId: "4".repeat(32), runId: "orb-test", unitId: "1(a)" };
    const second = { ...first, unitId: "1(b)" };
    const focus = process.argv.includes("--focus");
    const units = [first, second].map(({ unitId }, i) => ({ unitId, box: focus ? [.05+i*.5, .1+i*.45, .4, .15] : [0.1, 0.1 + i * 0.45, 0.6, 0.15],
      questionText: "Synthetic question", questionMarks: 1, schemeMaxMarks: null, isContinuation: false, figureRefs: [], requiresVisualGrading: false }));
    await seedVoicePaper(profile, first, voiceFixturePdf(), "Orb paper", false, { fixturePages: {
      "q:01": { pageKind: "question", units },
    } });
    await configureSpeech(evaluate);
    const css = (await Promise.all(["mobile.css", "mobile-pdf-controls.css", "mobile-session-panels.css"].map(name => readFile("src/app/renderer/ui/" + name, "utf8")))).join("\n");
    await send("Emulation.setDeviceMetricsOverride", { width: 360, height: 800, deviceScaleFactor: 1, mobile: true });
    await send("Emulation.setTouchEmulationEnabled", { enabled: true });
    // Install mobile mode before React mounts the drawer gesture listener.
    await send("Page.enable");
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `
      document.addEventListener("readystatechange", () => {
        if (document.readyState !== "interactive") return;
        document.documentElement.dataset.mobile = "true";
        const style = document.createElement("style");
        style.textContent = ${JSON.stringify(css)};
        document.head.append(style);
      });` });
    await send("Page.reload");
    await poll("document.documentElement?.dataset.mobile === 'true'", "mobile renderer");
    await openPaper("Orb paper");
    await watchTracks();
    await evaluate("document.querySelector('.paper-panel-close').click()");
    await poll("!!document.querySelector('.pdf-overlay-box')", "question");
    await evaluate("document.querySelector('.pdf-overlay-box').click()");
    await poll("document.querySelector('.answer-editor textarea')?.readOnly === false && document.querySelector('.audio-orb-button')?.disabled === false", "orb ready");
    // Zoom past both viewport edges so native panning would be observable.
    await evaluate(`(() => {
      const zoom = document.querySelector('.question-pane .pdf-toolbar select');
      zoom.value = '${focus ? "focus" : "2"}';
      zoom.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await sleep(400);
    assert.equal(await evaluate("document.querySelector('.audio-orb-button').getBoundingClientRect().bottom < document.querySelector('.pdf-composer-island').getBoundingClientRect().top"), true);
    assert.equal(await evaluate("document.querySelectorAll('.hold-to-talk').length"), 0);
    const center = () => evaluate(`(() => {
      const r = document.querySelector('.audio-orb-button').getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    const touch = (type, point) => send("Input.dispatchTouchEvent", { type, touchPoints: point ? [point] : [] });
    const atFinger = async point => {
      await eventually(async () => {
        const actual = await center();
        return Math.hypot(actual.x - point.x, actual.y - point.y) < 1;
      }, "orb tracks contact " + JSON.stringify(point), 500);
    };
    const state = name => poll(`document.querySelector('.audio-orb-button').dataset.state === '${name}'`, name);
    const tension = name => evaluate("document.querySelector('.floating-audio-orb').style.getPropertyValue('--orb-" + name + "')");
    const begin = async () => {
      // A warm socket can outlive a pending draft write or a moving composer.
      const point = await eventually(() => evaluate(`(async () => {
        const button = document.querySelector('.audio-orb-button:enabled');
        if (!button || document.querySelector('.answer-editor textarea')?.readOnly !== false) return null;
        const before = button.getBoundingClientRect();
        await new Promise(requestAnimationFrame);
        const rect = button.getBoundingClientRect();
        const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
        return before.top === rect.top && before.left === rect.left &&
          button.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
      })()`), "stationary orb and writable composer");
      const before = speech.frameSizes.length;
      await touch("touchStart", point);
      await state("recording");
      assert.deepEqual(await evaluate("Array.from(document.querySelector('.orb-arrows').children, el => [el.tagName, el.dataset.dir])"), [["SPAN","up"],["SPAN","down"]]);
      assert.equal(await evaluate("document.querySelectorAll('.choice-buttons button').length"), 0);
      await eventually(() => speech.frameSizes.length > before, "new PCM");
      await atFinger(point);
      return point;
    };
    const selected = id => poll(`document.querySelector('.pdf-overlay-box[aria-pressed=true]')?.dataset.unitId === '${id}'`, id);
    const draft = address => invoke(evaluate, "answer:draftGet", address);
    // Leave Formatter unconfigured to keep the finalized transcripts as editable drafts.
    speech.interimText = "A provisional transcript that changes the height of the composer.";
    speech.finalText = "First answer";
    const origin = await begin();
    await poll("document.querySelector('.answer-preview')?.innerText.includes('provisional')", "interim");
    await atFinger(origin);
    const scroll = () => evaluate(`(() => {
      const pdf = document.querySelector('.question-pane .pdf-scroll');
      return [pdf.scrollLeft, pdf.scrollTop];
    })()`);
    await evaluate("document.querySelector('.question-pane .pdf-scroll').scrollTo(50, 40)");
    const offset = await scroll();
    assert.deepEqual(offset, [50, 40]);
    const small = { x: origin.x - 24, y: origin.y - 30 };
    await touch("touchMove", small);
    await atFinger(small);
    assert.deepEqual(await scroll(), offset);
    const next = { x: origin.x - 5, y: origin.y - 60 };
    await touch("touchMove", next);
    await selected(second.unitId);
    if (focus) await eventually(async () => (await scroll())[0] > 300, "Focus reveals right column during held navigation");
    await atFinger(next);
    assert.equal(await tension("up"), "1");
    await eventually(() => speech.finalizes === 1, "first cut");
    speech.finalText = "Second answer";
    const frames = speech.frameSizes.length;
    await eventually(() => speech.frameSizes.length > frames, "second PCM");
    const further = { ...next, y: origin.y - 120 };
    await touch("touchMove", further);
    await atFinger(further);
    await selected(second.unitId);
    await touch("touchMove", origin);
    await atFinger(origin);
    await selected(second.unitId);
    assert.equal(speech.finalizes, 1);
    const previous = { ...origin, y: origin.y + 60 };
    await touch("touchMove", previous);
    await selected(first.unitId);
    await atFinger(previous);
    assert.equal(await tension("down"), "1");
    await eventually(() => speech.finalizes === 2, "second cut");
    speech.emptyFinal = true;
    await touch("touchEnd");
    await state("warm");
    await eventually(async () => (await draft(first)).text === "First answer" && (await draft(second)).text === "Second answer", "isolated transcripts");
    console.log("PASS held tracking, next and previous, warm release and per-question drafts");

    for (const action of ["touchCancel", "back", "second finger", "reset"]) {
      await sleep(400);
      const point = await begin();
      const left = { x: point.x - 118, y: point.y };
      const before = await scroll();
      await touch("touchMove", left);
      await poll("document.querySelector('.floating-audio-orb').dataset.armed === 'true'", "reset armed");
      await atFinger(left);
      assert.equal(await tension("reset"), "1");
      if (action === "back") {
        assert.equal(await evaluate("window.dispatchEvent(new Event('yapexam:choice-back',{cancelable:true}))"), false);
      } else if (action === "second finger") {
        await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [left, point] });
      }
      if (action === "back" || action === "second finger") await state("warm");
      await touch(action === "touchCancel" ? "touchCancel" : "touchEnd");
      await state("warm");
      for (const name of ["up", "down", "reset"]) assert.equal(await tension(name), "");
      assert.deepEqual(await scroll(), before);
      assert.equal(await evaluate("document.querySelector('#app-sidebar').inert"), true);
      if (action !== "reset") {
        assert.equal((await draft(first)).text, "First answer");
      } else {
        await poll("!!document.querySelector('.audio-orb-undo button')", "undo");
        assert.equal((await draft(first)).text, "");
        await evaluate("document.querySelector('.audio-orb-undo button').click()");
        await eventually(async () => (await draft(first)).text === "First answer", "undo draft");
      }
    }
    // Clear the first draft, then switch into it from the unreset second question.
    const reset = await begin();
    await touch("touchMove", { x: reset.x - 118, y: reset.y });
    await poll("document.querySelector('.floating-audio-orb').dataset.armed === 'true'", "reset armed");
    await touch("touchEnd");
    await state("warm");
    await poll("!!document.querySelector('.audio-orb-undo button')", "first answer reset");
    await evaluate("document.querySelectorAll('.pdf-overlay-box')[1].click()");
    await selected(second.unitId);
    const start = await begin();
    await touch("touchMove", { ...start, y: start.y + 60 });
    await selected(first.unitId);
    await touch("touchEnd");
    await state("warm");
    const switches = (await readFile(cuts, "utf8")).trim().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(switches, [[second.unitId, false], [first.unitId, false], [first.unitId, true]]);
    console.log("PASS only the reset destination starts fresh after an orb switch");
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await sleep(400);
    const last = await begin();
    const moved = { x: last.x - 28, y: last.y };
    await touch("touchMove", moved);
    await atFinger(moved);
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.audio-orb-button'), '::before').animationName"), "none");
    await evaluate("window.dispatchEvent(new Event('blur'))");
    await state("warm");
    await touch("touchEnd");
    assert.equal(await evaluate("document.querySelector('.floating-audio-orb').dataset.held"), "false");
    await evaluate("document.querySelector('.audio-orb-button').focus()");
    const beforeKey = speech.frameSizes.length;
    await dispatchKey("keyDown", "Enter", "Enter", 13, 0, "\r");
    await dispatchKey("keyUp", "Enter", "Enter", 13);
    await state("recording");
    await eventually(() => speech.frameSizes.length > beforeKey, "keyboard PCM");
    assert.equal(await evaluate("document.activeElement.matches('.audio-orb-button[aria-pressed=true]')"), true);
    await space("keyDown");
    await space("keyUp");
    await state("warm");
    assert.equal(await evaluate("document.activeElement.matches('.audio-orb-button[aria-pressed=false]')"), true);
    await space("keyDown");
    await space("keyUp");
    await state("recording");
    await evaluate("window.dispatchEvent(new Event('blur'))");
    await state("warm");
    console.log("PASS focused orb toggles dictation with Enter and Space and stops on blur");
    assert.equal(speech.takes, 1);
    assert.equal(await evaluate("window.__fakeAudioTracks.length"), 1);
    assert.deepEqual(errors, []);
    console.log("PASS cancel, reset, Undo, blur, PDF and drawer isolation on a single mic and connection");
  }
});
