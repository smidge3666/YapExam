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
    const invoke = async name => {
      const result = await evaluate("window.harness[" + JSON.stringify(name) + "](undefined)");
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
    await poll("[...document.querySelectorAll('button')].some(b => b.textContent === 'Continue with ChatGPT' && !b.disabled)", "disconnected plan controls");
    check("provider panel describes disconnected state", await evaluate("[...document.querySelectorAll('fieldset')].some(f => f.querySelector('legend')?.textContent === 'ChatGPT plan' && f.textContent.includes('Not connected'))"));
    await tab("Models");
    await poll("document.querySelectorAll('.routing-grid select').length === 6", "model routing controls");
    check("all three role models are unassigned", await evaluate("[...document.querySelectorAll('.routing-grid:not(.header) select:first-of-type')].length === 3 && [...document.querySelectorAll('.routing-grid:not(.header) select:first-of-type')].every(e => e.value === '')"));
    await tab("Providers");
    await poll("[...document.querySelectorAll('button')].some(b => b.textContent === 'Continue with ChatGPT' && !b.disabled)", "return to providers");
    await noRequests("opening and revisiting Settings: zero network or browser attempts");
    await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent === 'Continue with ChatGPT').click()");
    await poll("[...document.querySelectorAll('fieldset [role=alert]')].some(e => e.textContent.includes('Enable or unlock your OS keyring'))", "weak keyring rejection");
    check("Connect refuses weak keyring with actionable message", true);
    assert.deepEqual(await invoke("provider:chatgpt-status"), { providerId: null, state: "disconnected" });
    check("refusal leaves plan disconnected and provider list empty", (await invoke("provider:list")).length === 0);
    await noRequests("weak keyring refusal: zero network or browser attempts");
    for (const name of ["chatgpt-plan-auth.json", "chatgpt-plan-host.json", "chatgpt-plan-catalog.json"]) {
      check("no " + name + " created", await absent(join(profile, name)));
    }
    await tab("Models");
    await poll("document.querySelectorAll('.routing-grid select').length === 6", "post-refusal routing controls");
    check("role assignments remain empty after refusal", Object.keys((await invoke("app:bootstrap")).roleRouting).length === 0 && await evaluate("[...document.querySelectorAll('.routing-grid:not(.header) select:first-of-type')].every(e => e.value === '')"));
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
