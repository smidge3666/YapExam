// Built Electron regression checks for BUG-001/002/006/007/008.
// Run after npm run build: node scripts/ui-bugs-offline.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { copyFile, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { connectTestPage, eventually, freePort, withTestElectron } from "./test-electron.mjs";

const check = (label, condition) => { assert.ok(condition, label); console.log("PASS " + label); };
const subjectName = "Offline subject";
const customName = "My practice session";
const renamed = "Renamed practice session";
const firstName = "Question Paper";
const secondName = "Alternative Question";
const requests = [];
const server = createServer((req, res) => {
  requests.push(req.method + " " + req.url);
  if (req.method !== "GET" || req.url !== "/v1/models") return res.writeHead(403).end();
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "fixture-alpha", input_modalities: ["text", "image"] }, { id: "fixture-beta", input_modalities: ["text"] }] }));
});
await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
const origin = "http://127.0.0.1:" + server.address().port;
try {
  await withTestElectron("yapexam-ui-bugs-", async (profile, launch, stop) => {
    const root = dirname(profile);
    const entry = join(root, "offline-main.mjs");
    const blocked = join(root, "blocked");
    // Two source fixture PDFs, with disposable aliases for alternate questions.
    const question = join(root, firstName + ".PDF");
    const alternate = join(root, secondName + ".pdf");
    const scheme = join(root, "Answer Scheme.pdf");
    await copyFile(fileURLToPath(new URL("../fixtures/40-text.pdf", import.meta.url)), question);
    await copyFile(question, alternate);
    await copyFile(fileURLToPath(new URL("../fixtures/40-scan.pdf", import.meta.url)), scheme);
    await writeFile(blocked, "");
    await writeFile(entry, [
      "import { app, dialog, session, shell } from 'electron';",
      "import { appendFileSync } from 'node:fs';",
      "const record = kind => appendFileSync(" + JSON.stringify(blocked) + ", kind + '\\n');",
      "app.commandLine.appendSwitch('disable-background-networking');",
      "app.commandLine.appendSwitch('no-proxy-server');",
      "app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1');",
      "const nativeFetch = fetch;",
      "globalThis.fetch = async (input, init) => {",
      " const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);",
      " if (url.href !== " + JSON.stringify(origin + "/v1/models") + " || (init?.method ?? 'GET') !== 'GET') { record('fetch'); throw Error('Offline test: fetch denied'); }",
      " return nativeFetch(input, { ...init, redirect: 'error' });",
      "};",
      "globalThis.WebSocket = new Proxy(WebSocket, { construct() { record('websocket'); throw Error('Offline test: websocket denied'); } });",
      "shell.openExternal = async () => { record('browser'); throw Error('Offline test: browser denied'); };",
      "void app.whenReady().then(() => session.defaultSession.webRequest.onBeforeRequest(({ url }, callback) => { const cancel = /^(https?|wss?):/.test(url); if (cancel) record('chromium'); callback({ cancel }); }));",
      "const questions = " + JSON.stringify([question, alternate, question, alternate]) + ";",
      "dialog.showOpenDialog = async (_window, options) => {",
      " const file = options.title === 'Choose question paper PDF' ? questions.shift() : options.title === 'Choose answer scheme PDF' ? " + JSON.stringify(scheme) + " : null;",
      " if (!file) throw Error('Unexpected fixture PDF dialog'); return { canceled: false, filePaths: [file] };",
      "};",
      "await import(" + JSON.stringify(new URL("../out/main/index.mjs", import.meta.url).href) + ");",
    ].join("\n"));
    let child, page;
    const evaluate = expression => page.evaluate(expression);
    const poll = (expression, label) => eventually(() => evaluate("Boolean(" + expression + ")"), label, 15000);
    const invoke = async (name, args) => {
      const result = await evaluate("window.harness[" + JSON.stringify(name) + "](" + (args === undefined ? "undefined" : JSON.stringify(args)) + ")");
      assert.ok(result?.ok, name + ": " + (result?.error?.code ?? "missing result"));
      return result.value;
    };
    const boot = async () => {
      const port = await freePort();
      child = launch(port, "ignore", entry, ["--password-store=basic"]);
      page = await connectTestPage(port, child);
      await poll("document.querySelector('main h1')?.getAttribute('aria-label') === 'YapExam'", "welcome");
    };
    const quit = async () => {
      await evaluate("document.querySelector('button[aria-label=\"Close window\"]').click(); true").catch(error => { if (!String(error).includes("CDP disconnected")) throw error; });
      await eventually(() => child.exitCode !== null || child.signalCode !== null, "clean app quit", 15000);
      assert.equal(child.exitCode, 0);
      page.close(); page = null;
      await stop(child); child = null;
    };
    const click = async selector => {
      await poll("!!document.querySelector(" + JSON.stringify(selector) + ")", selector);
      await evaluate("document.querySelector(" + JSON.stringify(selector) + ").click()");
    };
    const button = async (scope, label) => {
      const expr = "[...document.querySelectorAll(" + JSON.stringify(scope + " button") + ")].find(b => b.textContent.trim() === " + JSON.stringify(label) + " && !b.disabled)";
      await poll("!!(" + expr + ")", label);
      await evaluate("(" + expr + ").click()");
    };
    const fill = async (selector, text) => {
      await poll("!!document.querySelector(" + JSON.stringify(selector) + ")", selector);
      await evaluate("(() => { const e = document.querySelector(" + JSON.stringify(selector) + "); e.focus(); e.select(); })()");
      await page.send("Input.insertText", { text });
      await poll("document.querySelector(" + JSON.stringify(selector) + ")?.value === " + JSON.stringify(text), "edited input");
    };
    const choose = async (selector, value) => {
      await poll("!!document.querySelector(" + JSON.stringify(selector + ":not(:disabled)") + ")", "enabled select");
      await evaluate("(() => { const e = document.querySelector(" + JSON.stringify(selector) + "); e.value = " + JSON.stringify(value) + "; e.dispatchEvent(new Event('change', { bubbles:true })); })()");
    };
    const point = expression => evaluate("(() => { const r = (" + expression + ").getBoundingClientRect(); return { x: Math.round(r.x+r.width/2), y: Math.round(r.y+r.height/2) }; })()");
    const mouse = (type, p, buttons) => page.send("Input.dispatchMouseEvent", { type, ...p, button: type === "mouseMoved" ? "none" : "left", buttons, clickCount: type === "mouseMoved" ? 0 : 1 });
    const actualClick = async p => { await mouse("mouseMoved", p, 0); await mouse("mousePressed", p, 1); await mouse("mouseReleased", p, 0); };
    const openSubject = async () => { await click(".folder-name"); await poll("document.querySelector('main h1')?.textContent === " + JSON.stringify(subjectName), "subject page"); };
    const sessionNames = async id => (await invoke("session:list", { subjectId: id })).map(s => s.name);
    const input = "dialog.paper-operation-modal[open] input, .modal-backdrop .modal input";
    const currentName = () => evaluate("document.querySelector(" + JSON.stringify(input) + ")?.value");
    const pick = async (index, name) => {
      await evaluate("document.querySelectorAll('.modal .pdf-slot')[" + index + "].click()");
      await poll("document.querySelectorAll('.modal .pdf-slot small')[" + index + "]?.textContent === " + JSON.stringify(name), "selected " + name);
    };
    try {
      await boot();
      check("welcome no SPM-specific hero or redundant no-subject copy", await evaluate("!document.querySelector('.page-hero p') && !document.querySelector('main').textContent.includes('Practise SPM') && !!document.querySelector('.home-new-session-tile') && !!document.querySelector('.home-manage-subjects button')"));
      await button("main", "Manage subjects");
      await poll("document.querySelector('main h1')?.textContent === 'Nothing here yet'", "empty subjects");
      check("empty subjects retains useful text and create action, removes hero subtext and diamond", await evaluate("!document.querySelector('.page-hero p') && !document.querySelector('main .empty-icon') && [...document.querySelectorAll('main .empty-block')].some(e=>e.textContent.includes('No subjects') && [...e.querySelectorAll('button')].some(b=>b.textContent.trim()==='Create subject'&&!b.disabled)) && !document.querySelector('main').textContent.includes('Create your first subject')"));
      await button("main", "Create subject");
      await fill(input, subjectName);
      await button(".modal", "Create subject");
      await poll("!!document.querySelector('.folder-name') && !document.querySelector('dialog.paper-operation-modal[open]')", "subject created");
      const [subject] = await invoke("subject:list");
      assert.equal(subject.name, subjectName);
      await openSubject();
      await click("button[aria-label='Subject settings']");
      // Scope the two selects by their label, not their relative DOM position.
      const schemaSelect = ".subject-settings select";
      await poll("!!document.querySelector(" + JSON.stringify(schemaSelect + ":not(:disabled)") + ") && document.querySelector(" + JSON.stringify(schemaSelect) + ").options.length > 1", "schemas loaded");
      check("One schema selector, no Save subject settings button", await evaluate("document.querySelectorAll('.subject-settings select').length === 1 && !document.querySelector('.subject-settings').textContent.includes('Save subject settings')"));
      const schemaId = await evaluate("document.querySelector(" + JSON.stringify(schemaSelect) + ").options[1].value");
      await choose(schemaSelect, schemaId);
      await eventually(async () => (await invoke("subject:list"))[0].settings.schemaId === schemaId, "schema persisted automatically");
      const after = (await invoke("subject:list"))[0].settings;
      check("schema persists and other settings unchanged", !("medium" in after) && after.schemaId === schemaId && JSON.stringify(after.customModels) === JSON.stringify(subject.settings.customModels) && JSON.stringify(after.roleOverrides) === JSON.stringify(subject.settings.roleOverrides));
      await click("button[aria-label='Subject settings']");
      await click("button[aria-label='Subject settings']");
      check("reopened subject settings reflect persisted selections", await evaluate("document.querySelector(" + JSON.stringify(schemaSelect) + ").value === " + JSON.stringify(schemaId)));
      await click("button[aria-label='Subject settings']");
      // First session: untouched automatic name follows a replacement question.
      await click("button[aria-label='New session']");
      await pick(0, firstName + ".PDF");
      check("question filename populates real editable name without PDF extension", await currentName() === firstName);
      await pick(0, secondName + ".pdf");
      check("untouched automatic name refreshes on question replacement", await currentName() === secondName);
      await pick(1, "Answer Scheme.pdf");
      check("scheme selection preserves automatic name", await currentName() === secondName);
      await button(".modal", "Create session");
      await eventually(async () => (await sessionNames(subject.id)).includes(secondName), "automatic session persisted");
      await poll("!document.querySelector('dialog.paper-operation-modal[open]')", "automatic session modal closed");
      // Second session: explicit edits survive both paper selections.
      await click("button[aria-label='New session']");
      await pick(0, firstName + ".PDF");
      await fill(input, customName);
      await pick(1, "Answer Scheme.pdf");
      check("custom name survives scheme selection", await currentName() === customName);
      await pick(0, secondName + ".pdf");
      check("custom name survives question replacement", await currentName() === customName);
      await button(".modal", "Create session");
      await eventually(async () => (await sessionNames(subject.id)).includes(customName), "custom session persisted");
      await poll("!document.querySelector('dialog.paper-operation-modal[open]')", "custom session modal closed");
      await click("button[aria-label='Session actions for " + customName + "']");
      await click("button[aria-label='Rename " + customName + "']");
      check("rename opens with existing name", await currentName() === customName);
      await fill(input, renamed);
      await button(".modal", "Save");
      await eventually(async () => (await sessionNames(subject.id)).includes(renamed), "rename persisted");
      check("renaming preserves other session and replaces old name", JSON.stringify((await sessionNames(subject.id)).sort()) === JSON.stringify([renamed, secondName].sort()));
      // Page selection estimates are based on committed scope, never unfinished input.
      const rangeSession = (await invoke("session:list", { subjectId: subject.id })).find(s => s.name === renamed);
      await evaluate(`[...document.querySelectorAll(".session-entry-name")].find(e=>e.textContent===${JSON.stringify(renamed)}).closest("button").click()`);
      await poll("document.querySelector('.page-bar h1')?.textContent === " + JSON.stringify(renamed), "range fixture open");
      // Narrow the sidebar and viewport before opening the range dialog.
      await page.send("Emulation.setDeviceMetricsOverride", {width: 640, height: 300, deviceScaleFactor: 1, mobile: false});
      await click(".analysis-scope-button");
      check("page selection is portaled directly to body", await evaluate("document.querySelector('.analysis-ranges').closest('.modal-backdrop').parentElement === document.body && !document.querySelector('.paper-overlay .modal-backdrop')"));
      check("range dialog stays within viewport", await evaluate(`(() => { const m = document.querySelector('.analysis-ranges').closest('.modal'); const r = m.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && m.scrollHeight <= m.clientHeight + 1; })()`));
      check("range inputs and actions fit horizontally", await evaluate(`(() => { const m = document.querySelector('.analysis-ranges').closest('.modal'); return m.scrollWidth <= m.clientWidth && [...m.querySelectorAll('input, .modal-actions button')].every(e => e.getBoundingClientRect().width > 0); })()`));
      await poll("document.querySelector('.page-picker-grid button:first-child')", "page buttons");
      await evaluate("document.querySelector('.page-picker-grid button:first-child').scrollIntoView({block:'center'})");
      await poll("document.querySelector('.page-picker-grid img')?.naturalWidth > 0", "first page preview");
      check("distant page not rasterised upfront", await evaluate("!document.querySelector('.page-picker-grid button:last-child img')"));
      await evaluate("document.querySelector('.page-picker-grid button:last-child').scrollIntoView({block:'center'})");
      await poll("document.querySelector('.page-picker-grid button:last-child img')?.naturalWidth > 0", "last page preview");
      await click(".page-picker-grid button:last-child");
      check("last page excluded from range", await evaluate("document.querySelector('.analysis-ranges input').value === '1-39'"));
      await fill(".analysis-ranges input:first-of-type", "2-4");
      await page.send("Input.dispatchKeyEvent", {type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27});
      await page.send("Input.dispatchKeyEvent", {type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27});
      await poll("!document.querySelector('.analysis-ranges')", "Escape cancels range selection");
      await click(".analysis-scope-button");
      await evaluate("document.querySelector('.analysis-ranges').closest('.modal-backdrop').click()");
      await poll("!document.querySelector('.analysis-ranges')", "backdrop cancels range selection");
      await click(".analysis-scope-button");
      await click(".page-picker-sources button:last-child");
      await fill(".analysis-ranges input", "3-5");
      await button(".modal", "Cancel");
      await poll("!document.querySelector('.analysis-ranges')", "Cancel button closes range selection");
      await click(".analysis-scope-button");
      check("cancel restores question range", await evaluate("document.querySelector('.analysis-ranges input').value === ''"));
      await click(".page-picker-sources button:last-child");
      check("cancel restores scheme range", await evaluate("document.querySelector('.analysis-ranges input').value === ''"));
      await click(".page-picker-sources button:first-child");
      const rangeInput = ".analysis-ranges input:first-of-type";
      const noRangeError = () => evaluate("!document.querySelector('.analysis-ranges [aria-invalid=true], .analysis-ranges .inline-error, .analysis-panel .inline-error, .toast.error')");
      for (const draft of ["1", "1-", "1-8"]) {
        await fill(rangeInput, draft);
        await new Promise(resolve => setTimeout(resolve, 500));
        check("no premature page range error for " + draft, await noRangeError());
      }
      const enter = async () => {
        await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
      };
      const readRanges = async () => (await invoke("session:list", { subjectId: subject.id })).find(s => s.id === rangeSession.id).pageRanges;
      await fill(rangeInput, "1-");
      await enter();
      await poll("!!document.querySelector('.analysis-ranges .inline-error')", "incomplete range rejected on Enter");
      check("invalid submission leaves persisted range unchanged", JSON.stringify(await readRanges()) === JSON.stringify(rangeSession.pageRanges));
      await fill(rangeInput, "999999");
      check("editing clears submitted range error", await evaluate("!document.querySelector('.analysis-ranges .inline-error, .analysis-ranges [aria-invalid=true]')"));
      await button(".modal", "Save selection");
      await poll("!!document.querySelector('.analysis-ranges .inline-error')", "out-of-bounds range rejected on Save");
      await fill(rangeInput, "1-8");
      await enter();
      await poll("!document.querySelector('.analysis-ranges')", "valid range submitted via Enter");
      check("valid range persisted without changing other slot", (await readRanges()).question === "1-8" && (await readRanges()).scheme === rangeSession.pageRanges.scheme);
      await page.send("Emulation.clearDeviceMetricsOverride");
      await button(".page-bar", "Close");
      await poll("!document.querySelector('.question-paper-page')", "range fixture closed");
      if (process.argv.includes("--page-selection")) {
        check("page-selection regression made no network attempts", (await readFile(blocked, "utf8")) === "" && requests.length === 0);
        await quit();
        return;
      }
      // Seed only the synthetic discovery endpoint; role assignment itself is exercised via UI.
      const provider = await invoke("provider:save", { id: null, label: "Offline models", baseUrl: origin + "/v1", apiKey: null, thinkingLevelMap: {}, modelConfigs: [], manualModelIds: [] });
      check("synthetic provider returns both fixture models", provider.models.length === 2 && requests.length === 1);
      await quit();
      await boot();
      await openSubject();
      await click("button[aria-label='Subject settings']");
      await poll("document.querySelector(" + JSON.stringify(schemaSelect) + ")?.value === " + JSON.stringify(schemaId), "reopened schema after restart");
      check("subject settings and renamed sessions survive application restart", await evaluate("document.querySelectorAll('.subject-settings select').length === 1") && JSON.stringify((await sessionNames(subject.id)).sort()) === JSON.stringify([renamed, secondName].sort()));
      await click("button[title=Settings]");
      await button("[role=tablist]", "Models");
      await poll("!!document.querySelector('.individual-models > summary')", "individual model controls");
      check("shared model visible and individual models closed by default", await evaluate("!document.querySelector('.individual-models').open && !!document.querySelector('[aria-label=\"Shared model\"]')"));
      await click(".individual-models > summary");
      const trigger = "document.querySelector('.routing-grid .model-picker-trigger')";
      const opt = "document.querySelector('.routing-grid .model-picker [role=option][data-value=" + JSON.stringify(provider.id + ":fixture-alpha") + "]')";
      await poll("!!(" + trigger + ") && !!(" + opt + ")", "model picker and fixture option");
      const initial = await invoke("app:bootstrap");
      check("roles initially unassigned", Object.keys(initial.roleRouting).length === 0);
      await evaluate("Promise.allSettled(document.querySelector('.settings-window').getAnimations({subtree:true}).filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished)).then(() => true)");
      await evaluate(`(${trigger}).scrollIntoView({block:"center"})`);
      await poll(`(() => {
        const button = ${trigger}, r = button.getBoundingClientRect();
        const x = Math.round(r.x + r.width / 2), y = Math.round(r.y + r.height / 2);
        return !button.disabled && button.contains(document.elementFromPoint(x, y));
      })()`, "model trigger reachable");
      const start = await point(trigger);
      await actualClick(start);
      await poll("(" + trigger + ").getAttribute('aria-expanded') === 'true'", "picker opened on distinct click");
      const target = await point(opt);
      check("fixture model is a visible and separate mouse target", await evaluate("document.elementFromPoint(" + target.x + "," + target.y + ")?.closest('[role=option]')?.dataset.value === " + JSON.stringify(provider.id + ":fixture-alpha")));
      await actualClick(start);
      await poll("(" + trigger + ").getAttribute('aria-expanded') === 'false'", "picker dismissed");
      await mouse("mouseMoved", start, 0);
      await mouse("mousePressed", start, 1);
      check("opening press alone does not open model choices", await evaluate("(" + trigger + ").getAttribute('aria-expanded') === 'false'"));
      await mouse("mouseMoved", target, 1);
      await mouse("mouseReleased", target, 0);
      check("actual press-drag-release does not select model", await evaluate("(" + trigger + ").dataset.value === ''") && Object.keys((await invoke("app:bootstrap")).roleRouting).length === 0);
      if (await evaluate("(" + trigger + ").getAttribute('aria-expanded') === 'false'")) await actualClick(start);
      await poll("(" + trigger + ").getAttribute('aria-expanded') === 'true'", "picker reopened");
      await actualClick(await point(opt));
      await eventually(async () => Object.values((await invoke("app:bootstrap")).roleRouting).some(r => r.model?.modelId === "fixture-alpha" && r.model?.providerId === provider.id), "deliberate click persisted model");
      await poll("(" + trigger + ").dataset.value === " + JSON.stringify(provider.id + ":fixture-alpha"), "renderer reflects saved model");
      check("deliberate second click selects exact model", await evaluate("(" + trigger + ").dataset.value === " + JSON.stringify(provider.id + ":fixture-alpha")));
      const sharedTrigger = 'button[aria-label="Shared model"]';
      await poll("document.querySelector(" + JSON.stringify(sharedTrigger) + ").textContent.includes('Mixed assignments')", "partial assignment shown as mixed");
      await click(sharedTrigger);
      await click('[role=listbox][aria-label="Shared model"] [role=option][data-value="' + provider.id + ':fixture-alpha"]');
      await eventually(async () => { const routes = (await invoke("app:bootstrap")).roleRouting; return Object.keys(routes).length === 3 && Object.values(routes).every(r => r.model?.providerId === provider.id && r.model?.modelId === "fixture-alpha"); }, "all role assignments persisted together");
      await poll("document.querySelector(" + JSON.stringify(sharedTrigger) + ").dataset.value === " + JSON.stringify(provider.id + ":fixture-alpha"), "common assignment displayed");
      check("shared picker excludes the text-only model", await evaluate("!document.querySelector('[role=listbox][aria-label=\"Shared model\"] [role=option][data-value=\"' + " + JSON.stringify(provider.id + ":fixture-beta") + " + '\"]')"));
      await click('button[aria-label="grader model"]');
      await click('[role=listbox][aria-label="grader model"] [role=option][data-value="' + provider.id + ':fixture-beta"]');
      await eventually(async () => { const routes = (await invoke("app:bootstrap")).roleRouting; return routes.vision?.model?.modelId === "fixture-alpha" && routes.formatter?.model?.modelId === "fixture-alpha" && routes.grader?.model?.modelId === "fixture-beta"; }, "individual assignment changes one role only");
      await poll("document.querySelector(" + JSON.stringify(sharedTrigger) + ").textContent.includes('Mixed assignments')", "individual edit shown as mixed");
      check("no network or browser attempts outside synthetic discovery", (await readFile(blocked, "utf8")) === "" && requests.length === 1 && requests[0] === "GET /v1/models");
      // Custom endpoint configuration exposes only its own discovery and explicit manual IDs.
      await evaluate("[...document.querySelectorAll('[role=tab]')].find(b=>b.firstChild.textContent==='Providers').click()");
      await poll("[...document.querySelectorAll('.provider-list .row')].some(b=>b.textContent.includes('Offline models'))", "custom provider visible");
      await evaluate("[...document.querySelectorAll('.provider-list .row')].find(b=>b.textContent.includes('Offline models')).click()");
      await poll("!!document.querySelector('dialog.provider-modal[open]')", "custom provider modal");
      check("custom provider has no bundled Pi catalog", await evaluate("!document.querySelector('.pi-catalog-browser') && !document.querySelector('dialog.provider-modal').textContent.includes('Browse Pi models')") && requests.length === 1);
      await fill("dialog.provider-modal input[placeholder=model-id]", "offline-typed-id");
      await button("dialog.provider-modal", "Add");
      await button("dialog.provider-modal", "Save provider");
      await poll("!document.querySelector('dialog.provider-modal')", "provider save closes modal");
      const retained = (await invoke("provider:list")).find(p => p.id === provider.id);
      assert.ok(retained.manualModelIds.includes("offline-typed-id"));
      assert.equal(retained.baseUrl, origin + "/v1");
      assert.ok(retained.models.every(m => m.metadataSource !== "pi"));
      check("custom discovery metadata and existing model assignment retained", Object.values((await invoke("app:bootstrap")).roleRouting).some(r => r.model?.providerId === provider.id && r.model?.modelId === "fixture-alpha"));
      await quit();
      await boot();
      const reopened = (await invoke("provider:list")).find(p => p.id === provider.id);
      check("Typed ID survives reopen on the same custom provider", reopened.manualModelIds.includes("offline-typed-id"));
      await click("button[title=Settings]");
      await button("[role=tablist]", "Models");
      await click("button[aria-label='Add model selection for " + subjectName + "']");
      await click(".custom-form .model-picker-trigger");
      await evaluate("document.querySelector('.custom-form [role=option][data-value=' + CSS.escape(" + JSON.stringify(provider.id + ":offline-typed-id") + ") + ']').click()");
      await button(".custom-form", "Add model");
      await eventually(async () => (await invoke("subject:list"))[0].settings.customModels.some(m => m.providerId === provider.id && m.modelId === "offline-typed-id"), "subject model persists");
      await click(".individual-models > summary");
      const ankiKey = "plugin:core-anki:cards";
      const ankiModel = provider.id + ":fixture-alpha";
      await click('.individual-models button[aria-label="Anki model"]:enabled');
      await click('[role=listbox][aria-label="Anki model"] [data-value="' + ankiModel + '"]');
      await eventually(async () => (await invoke("settings:getPluginRoleRouting"))[ankiKey]?.model?.modelId === "fixture-alpha", "Anki global model");
      await button("[role=tablist]", "Plugins");
      await click('input[aria-label="Enable Anki"]');
      const ankiNav = "[...document.querySelectorAll('.sidebar-main-nav button')].find(b => b.lastChild.textContent === 'Anki')";
      await poll(ankiNav, "Anki navigation");
      check("Anki override outside Plugins", await evaluate("!document.querySelector('.plugin-settings .subject-override')"));
      await button("[role=tablist]", "Models");
      await click(".individual-models > summary");
      check("Anki listed once with the other roles", await evaluate(`
        document.querySelectorAll('.individual-models button[aria-label="Anki model"]').length === 1 &&
        document.querySelector('[aria-label="Anki model"]').closest('.routing-grid').firstChild.textContent === 'Anki' &&
        !/Subject override|Plugin roles/.test(document.querySelector('.settings-current').textContent)`));
      await click(".settings-close-button");
      await poll("!document.querySelector('.settings-window')", "closed settings");
      await evaluate("(" + ankiNav + ").click()");
      const override = ".plugin-override .routing-grid .model-picker-trigger:enabled";
      await click(".anki-actions .subject-override");
      await click(override);
      await click('.plugin-override [role=option][data-value="' + ankiModel + '"]');
      const savedOverride = async () => (await invoke("subject:list"))[0].settings.pluginRoleOverrides?.[ankiKey];
      await eventually(async () => (await savedOverride())?.model?.modelId === "fixture-alpha", "subject model saved");
      await click(".anki-page dialog .close-button:enabled");
      await click(".anki-actions .subject-override");
      await click(override + '[data-value="' + ankiModel + '"]');
      await click('.plugin-override [role=option][data-value=""]');
      await eventually(async () => !await savedOverride(), "Use global clears subject model");
      check("Anki override leaves the global model and subject schema intact",
        (await invoke("settings:getPluginRoleRouting"))[ankiKey]?.model?.modelId === "fixture-alpha" &&
        (await invoke("subject:list"))[0].settings.schemaId === schemaId);
      await click(".anki-page dialog .close-button:enabled");
      check("manual model and subject selection remain provider-qualified", (await readFile(blocked, "utf8")) === "" && requests.every(r => r === "GET /v1/models"));
      await quit();
    } finally {
      page?.close();
      if (child) await stop(child);
    }
  });
  console.log("PASS tracked disposable profile, fixtures and wrapper removed");
} finally {
  await new Promise(resolve => server.close(resolve));
}
