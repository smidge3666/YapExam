// Real Electron renderer and storage; synthetic PDFs, isolated profile and no provider traffic.
import assert from "node:assert/strict";
import { access, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { connectTestPage, eventually, freePort, withTestElectron } from "./test-electron.mjs";
import { loopbackMainEntry, pageHelpers } from "./smoke/harness.mjs";

await withTestElectron("yapexam-session-usability-", async (profile, launch) => {
  const original = resolve("fixtures/40-text.pdf");
  const root = dirname(profile);
  const alternate = join(root, "replacement.pdf"), scheme = join(root, "scheme.pdf"), damaged = join(root, "damaged.pdf");
  await writeFile(damaged, "%PDF-1.4\nAn interrupted PDF export.");
  // Same-length text substitution preserves the PDF stream lengths and xref offsets.
  const pdf = (await readFile(original)).toString("latin1");
  await writeFile(alternate, pdf.replace("Question 1", "Exercise 1"), "latin1");
  await writeFile(scheme, pdf.replace("Question 1", "Mark key 1"), "latin1");
  const gate = join(root, "release"), forcedPick = join(root, "forced-pick");
  const entry = await loopbackMainEntry(profile);
  await writeFile(entry, `
    import { dialog, ipcMain } from "electron";
    import { readFile } from "node:fs/promises";
    import { setTimeout as sleep } from "node:timers/promises";
    let questionPicks = 0;
    dialog.showOpenDialog = async (_window, opts) => ({
      canceled: false,
      filePaths: [(await readFile(${JSON.stringify(forcedPick)}, "utf8").catch(() => "")) || (opts.title.includes("question") ? (++questionPicks === 1 ? ${JSON.stringify(original)} : questionPicks === 2 ? ${JSON.stringify(damaged)} : ${JSON.stringify(alternate)}) : ${JSON.stringify(scheme)})],
    });
    // Hold creation at its real IPC boundary so the tests can try dismissal while busy.
    const register = ipcMain.handle.bind(ipcMain);
    ipcMain.handle = (channel, handle) => register(channel, async (...args) => {
      if (channel === "subject:create" || channel === "session:create") {
        while ((await readFile(${JSON.stringify(gate)}, "utf8").catch(() => "")) !== channel) await sleep(25);
      }
      if (channel === "analysis:state") {
        while ((await readFile(${JSON.stringify(gate)}, "utf8").catch(() => "")) === "hold-analysis-state") await sleep(25);
      }
      return handle(...args);
    });
    ${await readFile(entry, "utf8")}
  `);
  const port = await freePort();
  const page = await connectTestPage(port, launch(port, "ignore", entry, ["--password-store=basic"]));
  const { evaluate: ev, send, poll, openPaper } = pageHelpers(page);
  const selector = sel => `document.querySelector(${JSON.stringify(sel)})`;
  const isFocused = sel => `document.activeElement === ${selector(sel)}`;
  const modal = "dialog.paper-operation-modal[open]";
  const close = `${modal} .close-button`, submit = `${modal} .primary-button`;
  const tile = ".home-new-session-tile";
  const click = async sel => {
    await poll(`${selector(sel)} && !${selector(sel)}.disabled`, sel);
    await ev(`(() => { const el = ${selector(sel)}; el.focus(); el.click(); })()`);
  };
  const key = async (key, modifiers = 0) => {
    const windowsVirtualKeyCode = { Tab: 9, Escape: 27, Enter: 13 }[key];
    for (const type of ["keyDown", "keyUp"]) {
      await send("Input.dispatchKeyEvent", { type, key, code: key, modifiers, windowsVirtualKeyCode, ...(type === "keyDown" && key === "Enter" ? { text: "\r" } : {}) });
    }
  };
  const invoke = async (channel, args) => {
    const response = await ev(`window.harness[${JSON.stringify(channel)}](${JSON.stringify(args)})`);
    assert.equal(response.ok, true, JSON.stringify(response.error));
    return response.value;
  };
  const wrap = async last => {
    await ev(`${selector(last)}.focus()`);
    await key("Tab");
    await poll(isFocused(close), "tab wraps");
    await key("Tab", 8);
    await poll(isFocused(last), "shift-tab wraps");
  };
  const busy = async channel => {
    await poll(`${selector(modal)}?.getAttribute("aria-busy") === "true"`, channel + " busy");
    await key("Escape");
    assert.equal(await ev(`${selector(modal)}?.getAttribute("aria-busy")`), "true", channel + " remains busy after Escape");
    assert.equal(await ev(`${selector(close)}.disabled && ${selector(modal + " .secondary-button")}.disabled`), true);
    await key("Tab");
    assert.equal(await ev(`${selector(modal)}.contains(document.activeElement)`), true);
    await writeFile(gate, channel);
    await poll(`!${selector(modal)}`, channel + " completed");
  };
  try {
    await click(tile);
    await poll(isFocused(modal + " input"), "subject name is focused");
    const drag = await ev(`(() => {
      const input = ${selector(modal + " input")}.getBoundingClientRect();
      const frame = ${selector(modal)}.getBoundingClientRect();
      return { from:{x:input.left+12,y:input.top+12}, to:{x:frame.left-12,y:frame.top+12} };
    })()`);
    await send("Input.dispatchMouseEvent", {type:"mousePressed",button:"left",buttons:1,clickCount:1,...drag.from});
    await send("Input.dispatchMouseEvent", {type:"mouseMoved",button:"left",buttons:1,...drag.to});
    await send("Input.dispatchMouseEvent", {type:"mouseReleased",button:"left",buttons:0,clickCount:1,...drag.to});
    assert.equal(await ev(`!!${selector(modal)}`),true,"a drag starting inside the input cannot dismiss the dialog");
    await wrap(modal + " .secondary-button"); // Create disabled with a blank name
    await key("Escape");
    await poll(isFocused(tile), "subject dialog Escape returns focus");
    await click(tile);
    await poll(isFocused(modal + " input"), "reopened subject name is focused");
    await send("Input.insertText", { text: "Synthetic maths" });
    await poll(`${selector(submit)}?.disabled === false`, "subject name entered");
    await key("Enter");
    await busy("subject:create");
    const [subject] = await invoke("subject:list");
    assert.equal(subject.name, "Synthetic maths");
    await click(tile);
    await poll(isFocused(modal + " .pdf-slot"), "first import action is focused");
    await wrap(modal + " .secondary-button");
    await key("Escape");
    await poll(isFocused(tile), "import dialog Escape returns focus");
    await click(tile);
    await click(modal + " .pdf-slot:first-child");
    await click(modal + " .pdf-slot:last-child");
    await click(submit);
    await busy("session:create");
    const [session] = await invoke("session:list", { subjectId: subject.id });
    const dir = join(profile, "subjects", subject.id, "sessions", session.id);
    const names = { question: join(dir, "question.pdf"), scheme: join(dir, "scheme.pdf"), ink: join(dir, "cover-ink.json") };
    const exists = path => access(path).then(() => true, () => false);
    const strokes = () => readFile(names.ink, "utf8").then(saved => JSON.parse(saved).strokes.length, () => 0);
    console.log("PASS both creation flows: initial focus, Tab and Shift+Tab wrapping, idle Escape/focus restore, busy focus/dismissal, and successful create");

    const enterPaper = async label => {
      await openPaper(session.name);
      await poll("!!document.querySelector('.question-pane .pdf-page canvas')", label);
    };
    await writeFile(gate,"hold-analysis-state");
    await enterPaper("question loaded");
    await click('#session-tab-grading');
    assert.equal(await ev("document.querySelector('#session-panel-grading').innerText.includes('Run paper analysis first.')"),
      false,"an unresolved analysis state does not flash the initial empty-paper message");
    await writeFile(gate,"analysis-state-ready");
    await poll("document.querySelector('#session-panel-grading').innerText.includes('Run paper analysis first.')", "idle grading copy");
    await click(".page-bar-actions > .secondary-button");
    await click(".subject-settings-toggle");
    await poll("document.querySelector('#subject-configuration').innerText.includes('Verified multiple-choice answers can be graded without a schema.')", "no-schema message");
    await ev("localStorage.setItem('yapexam-language','ms')");
    await send("Page.reload");
    await enterPaper("question loaded in Malay");
    await click("#session-tab-grading");
    await poll("document.querySelector('#session-panel-grading').innerText.includes('Jalankan analisis kertas dahulu.')", "Malay grading copy");
    console.log("PASS verified MCQ/no-schema guidance and initial grading copy in English and Malay");
    await ev("localStorage.setItem('yapexam-language','en')");
    await send("Page.reload");
    await enterPaper("question loaded for drawing");
    const drawCover = async () => {
      await poll("!!document.querySelector('.question-pane .pdf-page[data-page=\"1\"] canvas')", "page 1 ready for drawing");
      if (!await ev("document.querySelector('.pdf-draw-toggle')?.getAttribute('aria-pressed') === 'true'")) await click(".pdf-draw-toggle");
      await poll("document.querySelector('.pdf-writing-toolbar')?.textContent.includes('Cover page')", "cover mode");
      const point = await ev(`(() => {
        const r = document.querySelector('.question-pane .pdf-page[data-page="1"]').getBoundingClientRect();
        return { x: r.left + r.width * .35, y: r.top + r.height * .14 };
      })()`);
      await send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", buttons: 1, clickCount: 1, ...point });
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", button: "left", buttons: 1, x: point.x + 32, y: point.y + 23 });
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", buttons: 0, clickCount: 1, x: point.x + 32, y: point.y + 23 });
      await eventually(async () => (await strokes()) === 1, "durable cover ink");
    };
    await drawCover();
    const removeQuestion = 'button[aria-label="Remove: Question paper"]';
    const removeScheme = 'button[aria-label="Remove: Marking scheme"]';
    await click(removeQuestion);
    await poll(`${selector(modal)}?.innerText.includes('This clears your saved notes on page 1.')`, "explicit loss warning");
    await key("Escape");
    await poll(isFocused(removeQuestion), "cover cancellation returns focus");
    assert.ok(await exists(names.question));
    assert.equal(await strokes(), 1);
    await click(removeScheme);
    await eventually(async () => !await exists(names.scheme), "immediate scheme removal");
    assert.equal(await strokes(), 1);
    assert.equal(await ev(`!!${selector(modal)}`), false);

    const replace = ".analysis-slot:first-child .secondary-button";
    await click(replace);
    await poll(`${selector(modal)}?.innerText.includes('Replace and clear notes')`, "replace warns before mutation");
    assert.deepEqual(await readFile(names.question), await readFile(original));
    await click(modal + " .danger-link");
    await poll("document.body.innerText.includes('This PDF could not be opened')", "unreadable replacement explained");
    assert.deepEqual(await readFile(names.question), await readFile(original));
    assert.equal(await strokes(), 1);
    await poll("!!document.querySelector('.question-pane .pdf-page[data-page=\"1\"] canvas')", "previous question PDF readable after rejected replacement");
    await click(replace);
    await poll(`${selector(modal)}?.innerText.includes('Replace and clear notes')`, "valid replacement still requires confirmation");
    await click(modal + " .danger-link");
    await eventually(async () => !await exists(names.ink) && (await readFile(names.question)).equals(await readFile(alternate)), "confirmed replacement resets cover");
    await click(removeQuestion);
    await eventually(async () => !await exists(names.question), "unannotated removal is immediate");
    assert.equal(await ev(`!!${selector(modal)}`), false);
    await click(replace);
    await eventually(() => exists(names.question), "question import without cover warning");
    await drawCover();
    await click(removeQuestion);
    await poll(`${selector(modal)}?.innerText.includes('Remove and clear notes')`, "remove warns before mutation");
    assert.equal(await strokes(), 1);
    assert.ok(await exists(names.question));
    await click(modal + " .danger-link");
    await eventually(async () => !await exists(names.question) && !await exists(names.ink), "confirmed removal resets cover");
    await click(replace);
    await eventually(() => exists(names.question), "question restored for page map");
    const schemeImport = ".analysis-slot:last-child .secondary-button";
    await click(schemeImport);
    await eventually(() => exists(names.scheme), "scheme restored for page map");
    console.log("PASS cover ink: cancel and unreadable replacement preserve PDF and notes, scheme removal leaves notes, confirmed replacement and removal clear them, empty cover does not warn");

    await drawCover();
    const expectedQuestion = await readFile(names.question), expectedScheme = await readFile(names.scheme);
    const locked = join(root, "locked.pdf");
    await writeFile(locked, Buffer.from(await readFile("src/app/main/test-support/locked-empty-page.pdf.base64", "utf8"), "base64"));
    const verifyRejectedReplacement = async (width, height, mobile) => {
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
      await send("Page.reload");
      await enterPaper("replacement viewport " + width + "×" + height);
      await sleep(430);
      await writeFile(forcedPick, damaged);
      await click(replace);
      await poll(`${selector(modal)}?.innerText.includes('Replace and clear notes')`, "replacement confirmation");
      const actions = await ev(`[...document.querySelectorAll('${modal} .modal-actions button')].map(b => {
        const r=b.getBoundingClientRect();
        return { rect:r.toJSON(), visible: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight &&
          b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)) };
      })`);
      assert.equal(actions.length, 2);
      assert.ok(actions.every(a=>a.visible && (!mobile || a.rect.width >= 44 && a.rect.height >= 44)), JSON.stringify({width,height,actions}));
      await click(modal + " .danger-link");
      const errorOwner = `[...document.querySelectorAll('.banner.error')].find(e => e.textContent.includes('This PDF could not be opened'))`;
      await poll(`!!(${errorOwner})`, "staged PDF rejected");
      await sleep(430); // allow the narrow drawer to close before hit testing the banner
      const readBanner = () => ev(`(()=>{const e=${errorOwner}, r=e.getBoundingClientRect();
        return {wrap: e.scrollWidth <= e.clientWidth+1, clear: e.contains(document.elementFromPoint(r.left+12,r.top+r.height/2)),
          target:document.elementFromPoint(r.left+12,r.top+r.height/2)?.outerHTML.slice(0,220),r:r.toJSON(),visible:r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth};})()`);
      const banner = await readBanner();
      assert.ok(banner.wrap && banner.clear && banner.visible, JSON.stringify({width,height,banner}));
      await poll("!!document.querySelector('.question-pane .pdf-page[data-page=\"1\"] canvas')", "working question canvas");
      await writeFile(forcedPick, locked);
      await ev(`window.previousBanner = ${errorOwner}; true`);
      await click(schemeImport);
      await poll(`!window.previousBanner.isConnected && !!(${errorOwner})`, "locked scheme rejected");
      await sleep(430);
      const schemeBanner = await readBanner();
      assert.ok(schemeBanner.wrap && schemeBanner.clear && schemeBanner.visible, JSON.stringify({width,height,schemeBanner}));
      await poll("!!document.querySelector('.question-pane .pdf-page canvas') && !!document.querySelector('.question-pane .pdf-handwriting-ink path')", "previous PDF and ink restored");
      assert.deepEqual(await readFile(names.question), expectedQuestion);
      assert.deepEqual(await readFile(names.scheme), expectedScheme);
      assert.equal(await strokes(), 1);
      console.log("PASS replacement confirmation, visible error, intact cover and previous PDF at " + width + "×" + height + (mobile ? " mobile" : " desktop"));
    };
    // Include the native minimum and a narrower renderer override.
    for (const [width,height] of [[800,600],[940,600],[1024,540],[1440,900],[1920,1080]]) await verifyRejectedReplacement(width,height,false);
    await writeFile(forcedPick, "");
    const css = (await Promise.all(["mobile.css", "mobile-pdf-controls.css", "mobile-session-panels.css"].map(file => readFile("src/app/renderer/ui/" + file, "utf8")))).join("\n");
    await send("Page.enable");
    await send("Emulation.setTouchEmulationEnabled", { enabled: true });
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `
      document.addEventListener("readystatechange", () => {
        if (document.readyState !== "interactive") return;
        document.documentElement.dataset.mobile = "true";
        const style = document.createElement("style");
        style.textContent = ${JSON.stringify(css)};
        document.head.append(style);
      });
    ` });
    for (const width of [320, 360]) {
      await send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: true });
      await send("Page.reload");
      await enterPaper("mobile question loaded");
      const target = '.page-map-slot:first-of-type button[data-page="6"]';
      await poll(`!!${selector(target)}`, "mobile page map");
      await sleep(420); // paper controls slide in on narrow layouts
      await ev(`${selector(target)}.scrollIntoView({ block: "nearest" })`);
      const cell = await ev(`(() => {
        const button = ${selector(target)};
        const r = button.getBoundingClientRect();
        const x = r.x + r.width / 2 + 11, y = r.y + r.height / 2;
        return { x, y, width: r.width, height: r.height, label: button.innerText, hit: button.contains(document.elementFromPoint(x, y)) };
      })()`);
      assert.ok(cell.hit && cell.width >= 36 && cell.height >= 36 && cell.label === "6", JSON.stringify(cell));
      await ev(`document.addEventListener('click', event => {
        window.usabilityPageHit = event.target.closest('.page-map-cell')?.dataset.page;
      }, { capture: true, once: true });`);
      await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: cell.x, y: cell.y }] });
      await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await poll("window.usabilityPageHit === '6' && document.querySelector('.paper-controls-toggle').getAttribute('aria-expanded') === 'false'", `mobile offset tap activates page 6 (${width}px)`);
      await click(".paper-controls-toggle");
      await click("#session-tab-scheme");
      await poll("document.querySelector('.scheme-pane .pdf-page-indicator')?.textContent === '1/40'", "scheme PDF count loaded");
      await click("#session-tab-analysis");
      await poll("document.querySelector('.page-map-slot:nth-of-type(2) button[data-page=\"3\"]')?.innerText === '3'", "scheme map numbered");
    }
    for (const [width,height] of [[320,568],[360,640],[640,360],[844,390],[960,600],[1024,768]]) await verifyRejectedReplacement(width,height,true);
    console.log("PASS 320px and 360px touch-emulated page maps: larger targets, visible numbers, off-center tap goes to the intended page");
  } finally { page.close(); }
});
