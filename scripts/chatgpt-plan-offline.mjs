// Offline Linux smoke of the built app. Run after npm run build.
import assert from "node:assert/strict";
import { access, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { connectTestPage, eventually, freePort, withTestElectron } from "./test-electron.mjs";

assert.equal(process.platform, "linux", "This smoke uses Linux basic_text storage");
await withTestElectron("yapexam-chatgpt-offline-", async (profile, launch, stop) => {
  const root = dirname(profile);
  const entry = join(root, "offline-main.mjs");
  const attempts = join(root, "blocked-attempts");
  await writeFile(attempts, "");
  // Never record URLs, request bodies or credentials. All external I/O is denied
  // in this test-only wrapper, including an unexpected attempt to open a browser.
  await writeFile(entry, [
    "import { app, session, shell } from 'electron';",
    "import { appendFileSync } from 'node:fs';",
    "const record = kind => appendFileSync(" + JSON.stringify(attempts) + ", kind + '\\n');",
    "app.commandLine.appendSwitch('disable-background-networking');",
    "app.commandLine.appendSwitch('no-proxy-server');",
    "app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1');",
    "globalThis.fetch = async () => { record('fetch'); throw Error('Offline smoke: fetch denied'); };",
    "globalThis.WebSocket = new Proxy(WebSocket, { construct() { record('websocket'); throw Error('Offline smoke: websocket denied'); } });",
    "shell.openExternal = async () => { record('browser'); throw Error('Offline smoke: browser denied'); };",
    "void app.whenReady().then(() => session.defaultSession.webRequest.onBeforeRequest(({ url }, callback) => { const cancel = /^(https?|wss?):/.test(url); if (cancel) record('chromium'); callback({ cancel }); }));",
    "await import(" + JSON.stringify(new URL("../out/main/index.mjs", import.meta.url).href) + ");",
  ].join("\n"));
  const port = await freePort();
  const child = launch(port, "ignore", entry, ["--password-store=basic"]);
  let page;
  const check = (label, condition) => { assert.ok(condition, label); console.log("PASS " + label); };
  const noRequests = async label => check(label, (await readFile(attempts, "utf8")) === "");
  const absent = path => access(path).then(() => false, error => { if (error.code !== "ENOENT") throw error; return true; });
  try {
    page = await connectTestPage(port, child);
    const evaluate = expression => page.evaluate(expression);
    const poll = (expression, label) => eventually(() => evaluate(expression), label, 15000);
    const rawInvoke = (name, request) => evaluate("window.harness[" + JSON.stringify(name) + "](" + (request === undefined ? "undefined" : JSON.stringify(request)) + ")");
    const invoke = async (name, request) => {
      const result = await rawInvoke(name, request);
      assert.equal(result.ok, true, name + ": " + (result.error?.code ?? ""));
      return result.value;
    };
    await poll("!!document.querySelector('button[title=Settings]')", "built shell");
    const bootstrap = await invoke("app:bootstrap");
    check("actual Linux weak storage backend", bootstrap.safeStorage.backend === "basic_text" && bootstrap.safeStorage.weak);
    check("fresh providers and role assignments empty", bootstrap.providers.length === 0 && Object.keys(bootstrap.roleRouting).length === 0);
    assert.deepEqual(await invoke("provider:chatgpt-status"), { providerId: null, state: "disconnected" });
    check("fresh plan disconnected", true);
    await noRequests("startup: zero network or browser attempts");
    await evaluate("document.querySelector('button[title=Settings]').click()");
    await poll("!!document.querySelector('[role=tab]')", "settings navigation");
    const tab = name => evaluate("[...document.querySelectorAll('[role=tab]')].find(e => e.firstChild.textContent === " + JSON.stringify(name) + ").click()");
    await tab("Providers");
    const openProviderMenu = async () => {
      await poll("!!document.querySelector('button[aria-label=\"Add provider\"]')", "provider add button");
      await evaluate("document.querySelector('button[aria-label=\"Add provider\"]').click()");
      await poll("document.querySelectorAll('.provider-add-options button').length === 2", "provider add choices");
    };
    const chooseProvider = async name => {
      await openProviderMenu();
      await evaluate("[...document.querySelectorAll('.provider-add-options button')].find(b => b.textContent === " + JSON.stringify(name) + ").click()");
    };
    check("Deepgram occupies the adjacent provider panel", await evaluate("document.querySelector('.providers-layout > .provider-list')?.nextElementSibling?.matches('.deepgram-settings')"));
    await chooseProvider("Custom Provider");
    await poll("!!document.querySelector('dialog.provider-modal[open]')", "custom provider modal");
    check("custom provider form is modal and has existing configuration fields", await evaluate("(() => { const d = document.querySelector('dialog.provider-modal[open]'); return d.matches(':modal') && d.textContent.includes('Provider name') && d.textContent.includes('Base URL') && d.querySelector('input[type=password]') && d.textContent.includes('Save provider') && !d.querySelector('.pi-catalog-browser') && !d.textContent.includes('Browse Pi models'); })()"));
    await evaluate("document.querySelector('dialog.provider-modal button[aria-label=Close]').click()");
    await poll("!document.querySelector('dialog.provider-modal')", "modal dismissed");
    await chooseProvider("Providers");
    const nativeDialog = "dialog.pi-native-modal[open]";
    await poll("document.querySelectorAll('.pi-native-modal .native-factory-row').length === 43", "native factory inventory");
    const inventory = await invoke("provider:native-inventory");
    check("native inventory includes 43 distinct factories and 9 upstream OAuth capabilities", inventory.length === 43 && new Set(inventory.map(row => row.id)).size === 43 && inventory.filter(row => row.oauth).length === 9);
    check("native inventory exposes blocked OAuth separately from OpenRouter explicit key", inventory.every(row => !row.oauthAvailable) && inventory.filter(row => row.apiKeyAvailable).map(row => row.id).join() === "openrouter");
    check("native inventory opens as a modal, with all factory rows visible", await evaluate(`document.querySelector('${nativeDialog}').matches(':modal') && [...document.querySelectorAll('.native-factory-row')].every(row => row.textContent.trim())`));
    check("one ChatGPT entry replaces the duplicate Codex entry", await evaluate("document.querySelectorAll('.native-factory-row[data-provider-id=chatgpt]').length === 1 && !document.querySelector('.native-factory-row[data-provider-id=openai-codex]')"));
    const search = value => evaluate(`(() => { const input = document.querySelector('.provider-search'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)}); input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await search("BEDROCK");
    await poll("document.querySelectorAll('.native-factory-row').length === 1 && !!document.querySelector('.native-factory-row[data-provider-id=amazon-bedrock]')", "case-insensitive provider search");
    await search("not-a-real-provider");
    await poll("document.querySelector('.pi-native-modal').textContent.includes('No matching providers')", "empty provider search");
    await search("");
    await poll("document.querySelectorAll('.native-factory-row').length === 43", "clear provider search");
    await evaluate("document.querySelector('.native-factory-row[data-provider-id=amazon-bedrock]').click()");
    await poll("document.querySelector('.pi-native-modal .chatgpt-plan-status')?.textContent.includes('Not connected')", "blocked provider connection status");
    check("blocked provider retains a reason and no login or key control", await evaluate(`(() => { const d = document.querySelector('${nativeDialog}'); return d.textContent.includes('not verified') && !d.querySelector('input[type=password]') && ![...d.querySelectorAll('button')].some(b => ['Sign in','Save API key'].includes(b.textContent)); })()`));
    const blocked = await rawInvoke("provider:native-connect", { upstreamId: "openai-codex" });
    check("direct blocked Codex OAuth IPC refuses before any I/O", !blocked.ok && blocked.error.code === "E_PROVIDER_ERROR");
    await evaluate("[...document.querySelectorAll('.pi-native-modal button')].find(b => b.textContent === 'All providers').click()");
    await poll("document.querySelectorAll('.pi-native-modal .native-factory-row').length === 43", "return to native inventory");
    await evaluate("document.querySelector('.native-factory-row[data-provider-id=openrouter]').click()");
    await poll("!!document.querySelector('.pi-native-modal input[type=password]')", "OpenRouter key form");
    check("OpenRouter explicit key form has no OAuth sign-in or refresh on disconnected account", await evaluate(`(() => { const d = document.querySelector('${nativeDialog}'); return d.textContent.includes('Not connected') && d.textContent.includes('Save API key') && ![...d.querySelectorAll('button')].some(b => ['Sign in','Refresh models'].includes(b.textContent)); })()`));
    assert.deepEqual(await invoke("provider:native-status", { upstreamId: "openrouter" }), { providerId: null, state: "disconnected", prompt: null });
    const oauthRefusal = await rawInvoke("provider:native-connect", { upstreamId: "openrouter" });
    check("OpenRouter OAuth is independently blocked at IPC", !oauthRefusal.ok && oauthRefusal.error.code === "E_PROVIDER_ERROR");
    await noRequests("native inventory and connection browsing: zero network or browser attempts");
    const fakeKey = "synthetic-offline-only-key";
    await evaluate(`(() => { const input = document.querySelector('${nativeDialog} input[type=password]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(fakeKey)}); input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await poll("[...document.querySelectorAll('.pi-native-modal button')].some(b => b.textContent === 'Save API key' && !b.disabled)", "native key save enabled");
    await evaluate("[...document.querySelectorAll('.pi-native-modal button')].find(b => b.textContent === 'Save API key').click()");
    await poll("[...document.querySelectorAll('.pi-native-modal [role=alert]')].some(e => e.textContent.includes('Enable or unlock your OS keyring'))", "native weak keyring rejection");
    check("native key save refuses weak keyring and clears input", await evaluate(`document.querySelector('${nativeDialog} input[type=password]').value === '' && !document.querySelector('${nativeDialog}').textContent.includes(${JSON.stringify(fakeKey)})`));
    assert.deepEqual(await invoke("provider:native-status", { upstreamId: "openrouter" }), { providerId: null, state: "disconnected", prompt: null });
    check("native refusal leaves provider list empty and creates no credential record", (await invoke("provider:list")).length === 0 && await absent(join(profile, "pi-native-auth", "openrouter.json")));
    await noRequests("native weak keyring refusal: zero network or browser attempts");
    await evaluate("document.querySelector('.pi-native-modal button[aria-label=Close]').click()");
    await poll("!document.querySelector('.pi-native-modal')", "native modal dismissed");
    await chooseProvider("Providers");
    await poll("!!document.querySelector('.native-factory-row[data-provider-id=chatgpt]')", "ChatGPT provider entry");
    await evaluate("document.querySelector('.native-factory-row[data-provider-id=chatgpt]').click()");
    const signInReady = "!!document.querySelector('dialog.chatgpt-plan-modal[open] .chatgpt-connect:not(:disabled)')";
    await poll(signInReady, "disconnected plan controls");
    check("ChatGPT Plan opens a concise native modal without an enable switch", await evaluate("(() => { const d = document.querySelector('dialog.chatgpt-plan-modal[open]'); return d?.matches(':modal') && d.textContent.includes('Not connected') && d.textContent.includes('Sign in with ChatGPT') && !d.querySelector('[role=switch]') && d.querySelectorAll('.panel-note').length === 1 && !document.querySelector('.provider-list .chatgpt-provider'); })()"));
    const closePlan = async () => { await evaluate("document.querySelector('dialog.chatgpt-plan-modal button[aria-label=Close]').click()"); await poll("!document.querySelector('dialog.chatgpt-plan-modal')", "ChatGPT modal dismissed"); };
    await closePlan();
    await tab("Models");
    await poll("document.querySelectorAll('.routing-grid .model-picker-trigger').length === 3", "model routing controls");
    check("all three role models are unassigned", await evaluate("[...document.querySelectorAll('.routing-grid .model-picker-trigger')].length === 3 && [...document.querySelectorAll('.routing-grid .model-picker-trigger')].every(e => e.dataset.value === '')"));
    await tab("Providers");
    await chooseProvider("Providers");
    await poll("!!document.querySelector('.native-factory-row[data-provider-id=chatgpt]')", "ChatGPT provider entry");
    await evaluate("document.querySelector('.native-factory-row[data-provider-id=chatgpt]').click()");
    await poll(signInReady, "return to providers");
    await noRequests("opening and revisiting Settings: zero network or browser attempts");
    await evaluate("document.querySelector('.chatgpt-connect').click()");
    await poll("[...document.querySelectorAll('.chatgpt-provider [role=alert]')].some(e => e.textContent.includes('Enable or unlock your OS keyring'))", "weak keyring rejection");
    check("Connect refuses weak keyring with actionable message", true);
    assert.deepEqual(await invoke("provider:chatgpt-status"), { providerId: null, state: "disconnected" });
    check("refusal leaves plan disconnected and provider list empty", (await invoke("provider:list")).length === 0);
    await noRequests("weak keyring refusal: zero network or browser attempts");
    for (const name of ["chatgpt-plan-auth.json", "chatgpt-plan-host.json", "chatgpt-plan-catalog.json"]) {
      check("no " + name + " created", await absent(join(profile, name)));
    }
    await closePlan();
    await tab("Models");
    await poll("document.querySelectorAll('.routing-grid .model-picker-trigger').length === 3", "post-refusal routing controls");
    check("role assignments remain empty after refusal", Object.keys((await invoke("app:bootstrap")).roleRouting).length === 0 && await evaluate("[...document.querySelectorAll('.routing-grid .model-picker-trigger')].every(e => e.dataset.value === '')"));
    await noRequests("final: zero network or browser attempts");
    await evaluate("document.querySelector('button[aria-label=\"Close window\"]').click(); true").catch(error => {
      if (!String(error).includes("CDP disconnected")) throw error;
    });
    await eventually(() => child.exitCode !== null || child.signalCode !== null, "clean application quit", 15000);
    assert.equal(child.exitCode, 0);
    check("clean application quit", true);
  } finally {
    page?.close();
    await stop(child);
  }
});
console.log("PASS tracked disposable profile and wrapper removed");
