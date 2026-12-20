// Built Electron acceptance for subject cards, including the mobile renderer layout.
// Use only synthetic PDFs and a disposable profile. No native Android picker or WebView.
import assert from "node:assert/strict";
import { readFile, writeFile, stat } from "node:fs/promises";
import { join, dirname } from "node:path";
import { withTestElectron, connectTestPage, eventually, freePort } from "./test-electron.mjs";
import { loopbackMainEntry, startFakeProvider } from "./smoke/harness.mjs";

// Build a one-page PDF with visible printed text and a line (including a landscape cover).
function paper(text, width, height) {
  const content = `BT /F1 24 Tf 24 ${height - 48} Td (${text}) Tj ET 2 w 30 60 m 120 100 l S\n`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}endstream`,
  ];
  let pdf = "%PDF-1.7\n";
  const offsets = objects.map((object, index) => {
    const offset = Buffer.byteLength(pdf);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = Buffer.byteLength(pdf);
  return Buffer.from(pdf + `xref\n0 6\n0000000000 65535 f \n${offsets.map(o => String(o).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}

await withTestElectron("yapexam-subject-cards-", async (profile, launch) => {
  const root = dirname(profile);
  const question1 = join(root, "Long synthetic examination paper.pdf");
  const question2 = join(root, "Landscape paper.pdf");
  const scheme = join(root, "Scheme.pdf");
  const original1 = paper("Synthetic written question", 420, 594);
  const original2 = paper("Landscape cover", 594, 420);
  await writeFile(question1, original1);
  await writeFile(question2, original2);
  await writeFile(scheme, paper("Synthetic marking scheme", 420, 594));
  const entry = await loopbackMainEntry(profile);
  const source = await readFile(entry, "utf8");
  await writeFile(entry, `import { app, dialog, session } from "electron";
    app.commandLine.appendSwitch("disable-background-networking");
    app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1");
    void app.whenReady().then(() => session.defaultSession.webRequest.onBeforeRequest(({ url }, cb) => cb({ cancel: /^(https?|wss?):/.test(url) })));
    const questions = ${JSON.stringify([question1, question2])};
    dialog.showOpenDialog = async (_window, options) => ({ canceled: false, filePaths: [options.title === "Choose question paper PDF" ? questions.shift() : ${JSON.stringify(scheme)}] });
    ${source}`);
  const port = await freePort();
  const electron = launch(port, "ignore", entry, ["--password-store=basic"]);
  const page = await connectTestPage(port, electron);
  const ev = page.evaluate;
  const poll = (expr, label) => eventually(() => ev("Boolean(" + expr + ")"), label, 20000);
  const click = async selector => {
    await poll(`document.querySelector(${JSON.stringify(selector)}) && !document.querySelector(${JSON.stringify(selector)}).disabled`, selector);
    await ev(`document.querySelector(${JSON.stringify(selector)}).click()`);
  };
  const button = async (scope, label) => {
    const expr = `[...document.querySelectorAll(${JSON.stringify(scope + " button")})].find(b => b.textContent.trim() === ${JSON.stringify(label)} && !b.disabled)`;
    await poll(expr, label);
    await ev(`(${expr}).click()`);
  };
  const fill = async (selector, text) => {
    await poll(`document.querySelector(${JSON.stringify(selector)})`, selector);
    await ev(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.focus(); e.select(); })()`);
    await page.send("Input.insertText", { text });
    await poll(`document.querySelector(${JSON.stringify(selector)}).value === ${JSON.stringify(text)}`, text);
  };
  const ipc = async (name, args) => {
    const reply = await ev(`window.harness[${JSON.stringify(name)}](${args === undefined ? "undefined" : JSON.stringify(args)})`);
    assert.equal(reply.ok, true, JSON.stringify(reply.error));
    return reply.value;
  };
  const title = "Long synthetic examination paper title that must truncate on narrow screens";
  let fake;
  try {
    await poll("document.querySelector('.home-page')", "Home");
    const mobileCss = (await Promise.all(["mobile.css", "mobile-pdf-controls.css", "mobile-session-panels.css"].map(name => readFile("src/app/renderer/ui/" + name, "utf8")))).join("\n");
    await page.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 800, deviceScaleFactor: 1, mobile: true });
    // Install mobile mode before React binds the drawer recognizer.
    await page.send("Emulation.setTouchEmulationEnabled", { enabled: true });
    await page.send("Page.enable");
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `
      document.addEventListener("readystatechange", () => {
        if (document.readyState !== "interactive") return;
        document.documentElement.dataset.mobile = "true";
        const style = document.createElement("style");
        style.textContent = ${JSON.stringify(mobileCss)};
        document.head.append(style);
      });` });
    await page.send("Page.reload");
    await poll("document.querySelector('.rail-collapsed .home-new-session-tile')", "mobile Home");
    const swipe = async (x, y, dx) => {
      const touch = (type, touchPoints) => page.send("Input.dispatchTouchEvent", { type, touchPoints });
      await touch("touchStart", [{ x, y }]);
      await touch("touchMove", [{ x: x + dx / 2, y }]);
      await touch("touchMove", [{ x: x + dx, y }]);
      await touch("touchEnd", []);
    };
    const openDrawerFrom = async (selector, dx = 130) => {
      await poll(`document.querySelector('.app-frame.rail-collapsed') && document.querySelector('${selector}')`, selector);
      const { x, y, hit } = await ev(`(() => {
        const el = document.querySelector('${selector}');
        const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
        return { x, y, hit: el.contains(document.elementFromPoint(x, y)) };
      })()`);
      assert.ok(hit, selector + " must receive the touch");
      await swipe(x, y, dx);
      await poll("document.querySelector('.app-frame:not(.rail-collapsed):not([data-drawer-motion])')", "drawer from " + selector);
      assert.equal(await ev("!!document.querySelector('.modal-backdrop')"), false);
    };
    await openDrawerFrom(".home-new-session-tile");
    await click(".sidebar-main-nav button:last-child");
    await openDrawerFrom(".practice-list .practice-actions button:nth-child(2)");
    assert.equal(await ev("document.querySelector('.practice-list .practice-actions button').getAttribute('aria-pressed')"), "true");
    await click(".sidebar-main-nav button:first-child");
    await poll("document.querySelector('.home-page')", "returned Home");
    await click('button[title="Settings"]');
    await poll("document.querySelector('.settings-current[aria-label=appearance]')", "mobile settings");
    // Check the selection on release, without waiting for a transition between swipes.
    const tabs = ["general", "appearance", "models", "providers", "agents", "schemas", "plugins", "debug"];
    const selected = () => ev("document.querySelector('.settings-nav [aria-selected=true]').dataset.settingsTab");
    for (const [dx, targets] of [[-155, tabs.slice(2)], [155, tabs.slice(0, -1).reverse()], [-155, ["appearance"]]]) {
      for (const tab of targets) {
        await swipe(dx < 0 ? 285 : 75, 165, dx);
        assert.equal(await selected(), tab);
      }
    }
    await poll("!document.querySelector('.settings-pager[data-paging]')", "last swipe settled");
    assert.equal(await ev("document.querySelectorAll('.settings-content').length"), 1);
    assert.equal(await ev("document.querySelector('.settings-current').getAttribute('aria-label')"), "appearance");
    await button(".settings-nav", "Schemas");
    await click(".schema-workspace .panel-head .icon-button");
    await poll("document.querySelector('.schema-id-input')", "new schema draft");
    await ev("document.activeElement.blur()");
    await swipe(285, 165, -155);
    await poll("document.querySelector('.schema-discard-dialog')", "guarded swipe");
    assert.equal(await selected(), "schemas");
    await click(".schema-discard-dialog .primary-button");
    await poll("document.querySelector('.settings-current[aria-label=plugins]')", "confirmed departure");
    console.log("PASS drawer from Home tile, consecutive Settings swipes both ways and schema discard guard");
    await button(".settings-nav", "Appearance");
    await click('[data-testid="theme-preset-select"]');
    await poll("document.querySelector('[data-testid=theme-preset-select]').getAttribute('aria-expanded') === 'true'", "theme picker open");
    // A click on a heading or the menu padding must not synthesize a trigger click.
    assert.equal(await ev(`(() => {
      const trigger = document.querySelector('[data-testid=theme-preset-select]');
      let forwarded = 0;
      const count = () => forwarded++;
      trigger.addEventListener("click", count);
      const picker = trigger.closest(".model-picker");
      picker.querySelector(".model-picker-group").click();
      picker.querySelector(".model-picker-menu").click();
      trigger.removeEventListener("click", count);
      return forwarded === 0 && trigger.getAttribute("aria-expanded") === "true" && !picker.closest("label");
    })()`), true);
    await click('.mobile-settings-select .model-picker-menu button[data-value="Ivory"]');
    await poll("document.querySelector('[data-testid=theme-preset-select]').dataset.value === 'Ivory'", "theme applied");
    await button(".settings-nav", "General");
    await poll("document.querySelector('.settings-content[aria-label=general]')", "general settings");
    assert.equal(await ev("document.querySelectorAll('.settings-content select, #next-question-shortcut, #previous-question-shortcut, #pen-shortcut-setting, #eraser-shortcut-setting').length"), 0);
    assert.equal(await ev("getComputedStyle(document.querySelector('.drawing-smoothing-setting label')).userSelect"), "none");
    await button(".settings-nav", "Plugins");
    await poll("document.querySelector('.plugin-card details')", "mobile plugin details");
    assert.equal(await ev("document.querySelector('.plugin-card details').open"), false);
    assert.ok(await ev("document.querySelector('.plugin-card summary').getBoundingClientRect().height >= 44"));
    await click(".plugin-card summary");
    assert.equal(await ev("document.querySelector('.plugin-card details[open] code').textContent"), "ui");
    await click(".plugin-card input[role=switch]");
    await poll("document.querySelector('.plugin-card button[aria-expanded]')", "calculator enabled");
    assert.equal(await ev("document.querySelectorAll('.plugin-card input[aria-label^=Shortcut]').length"), 0);
    await click(".plugin-card input[role=switch]");
    await button(".settings-nav", "Schemas");
    await poll("document.querySelectorAll('.schema-list-item').length > 1", "schemas listed");
    await click(".schema-list-item:first-child");
    await poll("document.querySelector('.schema-list-item.selected')?.nextElementSibling?.classList.contains('schema-detail')", "editor directly follows selected schema");
    await button(".settings-nav", "Models");
    await poll("document.querySelector('.routing-grid .mobile-settings-select .model-picker-trigger')", "custom thinking selector");
    await button(".settings-nav", "Debug");
    await poll("document.querySelector('button[data-testid=animation-speed]')", "custom debug selector");
    assert.equal(await ev("document.querySelector('label[for=animation-speed-setting]').control === document.querySelector('[data-testid=animation-speed]') && !document.querySelector('[data-testid=animation-speed]').closest('label')"), true);
    // Discover only local synthetic models and exercise the actual summary's picker.
    fake = await startFakeProvider();
    await click(".settings-nav .tab-count");
    await click(".provider-add-menu > button");
    await button(".provider-add-options", "Custom Provider");
    await fill('.provider-form input[placeholder="https://api.example.com/v1"]', `http://127.0.0.1:${fake.port}/v1`);
    await fill('.provider-form input[type=password]', "sk-test-key-123456");
    await button(".provider-form", "Test & discover");
    await poll("document.querySelector('.model-row .model-picker-trigger')", "discovered thinking policy");
    const row = ".model-row:first-child";
    for (const [open, value] of [[false, "custom"], [true, "reported"]]) {
      await ev(`document.querySelector(${JSON.stringify(row)}).open = ${open}`);
      await click(row + " .model-picker-trigger");
      await poll(`document.querySelector('${row} .model-picker-trigger').getAttribute('aria-expanded') === 'true'`, "policy picker open");
      await click(row + ` .model-picker-menu button[data-value="${value}"]`);
      await poll(`document.querySelector('${row} .model-picker-trigger').dataset.value === '${value}'`, "policy committed");
      assert.equal(await ev(`document.querySelector('${row}').open`), open, "choosing policy must not toggle model details");
    }
    await click(".provider-form .close-button");
    await poll("!document.querySelector('.provider-form')", "provider dialog closed");
    console.log("PASS picker padding and headers do not forward clicks; thinking policy commits without toggling closed or open details");
    await click('button[title="Back from settings"]');
    await poll("!document.querySelector('.settings-nav')", "settings closed");
    console.log("PASS mobile theme picker commits, General hides pen shortcuts, Schemas editor follows selection, Models and Debug use custom pickers");
    await click(".home-new-session-tile");
    await fill(".modal input", "Biology");
    await button(".modal", "Create subject");
    await poll("document.querySelector('.subject-hero h1')?.textContent === 'Biology'", "automatic subject navigation from Home");
    assert.equal(await ev("document.querySelectorAll('main button[aria-label=\"New session\"]').length"), 1);
    assert.equal(await ev("document.querySelectorAll('.subject-new-session-card').length"), 1);
    await openDrawerFrom(".subject-new-session-card");
    await click(".mobile-drawer-backdrop");
    const subject = (await ipc("subject:list"))[0];
    console.log("PASS mobile subject creation opens its Sessions screen with one add action");

    for (const name of [title, "Landscape paper"]) {
      await click(".subject-new-session-card");
      await click(".modal .pdf-slot:first-child");
      await poll("document.querySelector('.modal .pdf-slot:first-child').classList.contains('chosen')", "question picked");
      await click(".modal .pdf-slot:last-child");
      await poll("document.querySelector('.modal .pdf-slot:last-child').classList.contains('chosen')", "scheme picked");
      await fill(".modal input", name);
      await button(".modal", "Create session");
      await poll(`[...document.querySelectorAll('.subject-session-title')].some(e => e.textContent === ${JSON.stringify(name)}) && !document.querySelector('.modal-backdrop')`, "new session card");
    }
    await poll("document.querySelectorAll('.subject-session-preview img.session-cover-image').length === 2 && [...document.querySelectorAll('.subject-session-preview img')].every(i => i.naturalWidth > 0)", "two real PDF covers");
    const sessions = await ipc("session:list", { subjectId: subject.id });
    assert.equal(sessions.length, 2);
    const first = sessions.find(s => s.name === title);
    const dir = join(profile, "subjects", subject.id, "sessions", first.id);
    const thumb = join(dir, "cover-thumb.png");
    await eventually(async () => !!(await stat(thumb).catch(() => null)), "thumbnail cached");
    const before = await stat(thumb);
    assert.deepEqual(await readFile(join(dir, "question.pdf")), original1);
    console.log("PASS existing import workflow creates two cards and stores cached original page previews");

    for (const width of [320, 360, 393, 430]) {
      await page.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: true });
      await poll(`innerWidth === ${width}`, "mobile viewport");
      const layout = await ev(`(() => {
        const cards = [...document.querySelectorAll('.subject-session-card')];
        const titles = [...document.querySelectorAll('.subject-session-title')];
        const long = titles.find(e => e.textContent === ${JSON.stringify(title)});
        const r = cards.map(e => e.getBoundingClientRect());
        const add = document.querySelector(".subject-new-session-card").getBoundingClientRect();
        const preview = cards.map(e => e.querySelector('.subject-session-preview').getBoundingClientRect());
        const images = cards.map(e => e.querySelector('img').getBoundingClientRect());
        return { addSquare: Math.abs(add.width-add.height)<2 && add.left>=0 && add.right<=innerWidth, sideBySide: Math.abs(r[0].top-r[1].top)<2, fits: r.every(x => x.width>=124 && x.left>=0 && x.right<=innerWidth), square: preview.every(x => Math.abs(x.width-x.height)<2), unclipped: images.every((x,i) => x.width<=preview[i].width+1 && x.height<=preview[i].height+1), truncated: getComputedStyle(long).whiteSpace==="nowrap" && long.scrollWidth>long.clientWidth && getComputedStyle(long).textOverflow==='ellipsis', hitbox: cards.every(e=>e.querySelector('.subject-session-menu-toggle').getBoundingClientRect().width>=44) };
      })()`);
      assert.deepEqual(layout, { addSquare: true, sideBySide: true, fits: true, square: true, unclipped: true, truncated: true, hitbox: true }, JSON.stringify({ width, layout }));
    }
    assert.equal((await stat(thumb)).mtimeMs, before.mtimeMs);
    console.log("PASS 320/360/393/430px mobile grid, square cover areas, full portrait/landscape previews, ellipsis, 44px actions, no cache rewrite");

    const menu = name => `button[aria-label=${JSON.stringify("Session actions for " + name)}]`;
    await click(menu(title));
    await poll("document.querySelectorAll('.subject-session-options button').length === 2", "session actions");
    assert.ok(await ev(`[...document.querySelectorAll('.subject-session-options button')].every(button =>
      button.offsetHeight >= 44 && button.offsetWidth >= 44)`), "mobile Rename and Delete touch targets");
    await click(`button[aria-label=${JSON.stringify("Rename " + title)}]`);
    await fill(".modal input", "Renamed paper");
    await button(".modal", "Save");
    await poll("document.querySelector('.subject-session-open[title=\"Renamed paper\"]')", "renamed card");
    await click(".subject-session-open[title=\"Renamed paper\"]");
    await poll("document.querySelector('.question-pane .pdf-page canvas')", "open real question PDF from card");
    await poll("document.querySelector('.pdf-bottom-center .pdf-draw-toggle:not(:disabled)')", "bottom dock Draw mode ready");
    await poll("[...document.querySelectorAll('.controls-pane')].every(e => !e.getAnimations().length)", "paper panel settled");
    await click(".paper-panel-close");
    await poll("getComputedStyle(document.querySelector('.controls-pane')).visibility === 'hidden'", "paper panel closed");
    await openDrawerFrom(".question-pane .pdf-scroll");
    assert.equal(await ev("document.querySelector('#session-tab-analysis').getAttribute('aria-selected')"), "true");
    await click(".mobile-drawer-backdrop");
    await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    console.log("PASS drawer from Practice filter, subject card and question PDF without activating buttons");
    assert.equal(await ev("document.querySelectorAll('.pdf-toolbar .sidebar-toggle').length"), 1);
    assert.equal(await ev("document.querySelector('.question-pane .pdf-page-indicator').textContent"), "1/1");
    const paperTop = () => ev("document.querySelector('.question-pane .pdf-page').getBoundingClientRect().top");
    const initialTop = await paperTop();
    await click(".pdf-bottom-center .pdf-draw-toggle");
    await poll("document.querySelector('.pdf-bottom-center .pdf-draw-toggle')?.getAttribute('aria-pressed') === 'true'", "drawing enabled");
    assert.equal(await ev("document.querySelectorAll('.pdf-question-navigation button').length"), 0);
    assert.equal(await ev("!!document.querySelector('.mobile-writing-toolbar select[aria-label=\"Pen size\"]') && !document.querySelector('.pdf-writing-toolbar .pdf-pen-size input')"), true);
    assert.ok(Math.abs(await paperTop() - initialTop) <= 1, "mobile paper stays put on Draw Mode entry");
    await click(".pdf-bottom-center .pdf-draw-toggle");
    await poll("!document.querySelector('.mobile-writing-toolbar')", "drawing disabled");
    assert.ok(Math.abs(await paperTop() - initialTop) <= 1, "mobile paper stays put on Draw Mode exit");
    console.log("PASS mobile PDF bottom-dock Draw Mode toggles and navigation arrows are absent");
    await button(".page-bar-actions", "Close");
    await poll("document.querySelector('.subject-session-open[title=\"Renamed paper\"]')", "return to cards");
    console.log("PASS card rename persists and card opens the PDF");

    await ev("delete document.documentElement.dataset.mobile");
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
    await poll("innerWidth === 1100", "desktop viewport");
    assert.equal(await ev(`(() => { const r=[...document.querySelectorAll('.subject-session-card')].map(e=>e.getBoundingClientRect()); return r.length===2 && Math.abs(r[0].top-r[1].top)<2 && r.every(x=>x.width>=160 && x.right<=innerWidth); })()`), true);
    const openDelete = async () => {
      await click(menu("Landscape paper"));
      await click('button[aria-label="Delete Landscape paper"]');
      await poll("document.querySelector('dialog.card-delete-dialog[open]') && document.activeElement?.textContent.trim()==='Cancel'", "delete confirmation and Cancel focus");
    };
    const key = async (key, modifiers = 0) => {
      const code = key === "Tab" ? 9 : 27;
      await page.send("Input.dispatchKeyEvent", {type:"keyDown",key,code:key,windowsVirtualKeyCode:code,modifiers});
      await page.send("Input.dispatchKeyEvent", {type:"keyUp",key,code:key,windowsVirtualKeyCode:code,modifiers});
    };
    const focused = label => poll(`document.activeElement?.closest('dialog.card-delete-dialog[open]') && document.activeElement.textContent.trim() === ${JSON.stringify(label)}`, label + " focused");
    const restored = () => poll(`!document.querySelector('dialog.card-delete-dialog[open]') && document.activeElement === document.querySelector(${JSON.stringify(menu("Landscape paper"))})`, "invoking overflow focus restored");
    await openDelete();
    for (const [modifiers, label] of [[8,"Delete session"],[8,"Cancel"],[0,"Delete session"],[0,"Cancel"]]) {
      await key("Tab", modifiers);
      await focused(label);
    }
    // Programmatic focus on a control outside the native modal must fail too.
    await ev(`document.querySelector(${JSON.stringify(menu("Renamed paper"))}).focus()`);
    await focused("Cancel");
    await key("Escape");
    await restored();
    await openDelete();
    await button(".card-delete-dialog", "Cancel");
    await restored();
    assert.equal((await ipc("session:list", { subjectId: subject.id })).length, 2);
    // Click the actual backdrop instead of calling the cancellation handler.
    await openDelete();
    await page.send("Input.dispatchMouseEvent", {type:"mousePressed",x:5,y:5,button:"left",buttons:1,clickCount:1});
    await page.send("Input.dispatchMouseEvent", {type:"mouseReleased",x:5,y:5,button:"left",buttons:0,clickCount:1});
    await restored();
    console.log("PASS native modal traps forward/reverse Tab and external focus; Escape, Cancel and backdrop restore the invoking overflow");
    await openDelete();
    await button(".card-delete-dialog", "Delete session");
    await poll("document.querySelectorAll('.subject-session-card').length === 1 && !document.querySelector('dialog.card-delete-dialog[open]') && !document.querySelector('.modal-backdrop')", "deleted card");
    await poll("document.activeElement === document.querySelector('.subject-sessions-head button')", "Add focused after successful deletion");
    assert.deepEqual((await ipc("session:list", { subjectId: subject.id })).map(s=>s.name), ["Renamed paper"]);
    assert.deepEqual(await readFile(question2), original2);
    assert.deepEqual(await readFile(question1), original1);
    console.log("PASS desktop card layout, confirmed deletion, cancellation, retained session and untouched original PDFs");
    await page.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 800, deviceScaleFactor: 1, mobile: true });
    await ev('document.documentElement.dataset.mobile="true"');
    if (await ev("document.querySelector('.sidebar-toggle').getAttribute('aria-expanded') !== 'true'")) await click(".sidebar-toggle");
    await click(".sidebar-subjects-tab");
    await button("main", "New subject");
    await fill(".modal input", "Chemistry");
    await button(".modal", "Create subject");
    await poll("document.querySelector('.subject-hero h1')?.textContent === 'Chemistry'", "automatic subject navigation from Subjects");
    assert.equal(await ev("document.querySelectorAll('.subject-session-card').length"), 0);
    assert.equal(await ev("document.querySelectorAll('.subject-new-session-card').length"), 1);
    await click(".sidebar-toggle");
    await ev("[...document.querySelectorAll('.folder-name')].find(e => e.textContent === 'Biology').click()");
    await poll("document.querySelector('.subject-hero h1')?.textContent === 'Biology' && document.querySelector('.subject-session-open[title=\"Renamed paper\"]')", "existing sessions after subject switch");
    console.log("PASS Subjects creation automatically opens the new subject, and switching back retains the existing session");

  } finally { page.close(); if (fake) await fake.close(); }
});
