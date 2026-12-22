// Linux desktop smoke for the YapExam identity and fresh-profile policy.
// Run after npm run build: node scripts/yapexam-rebrand-offline.mjs
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { access, mkdir, readdir, readFile, lstat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { ensureElectronPath } from "./ensure-electron.mjs";
import { connectTestPage, eventually, freePort, withTestElectron } from "./test-electron.mjs";

assert.equal(process.platform, "linux", "This profile test uses Linux XDG_CONFIG_HOME");
const entry = "out/main/index.mjs";
const flags = ["--password-store=basic", "--disable-background-networking"];
const checks = [];
function check(label, condition) {
  assert.ok(condition, label);
  checks.push(label);
  console.log("PASS " + label);
}
async function exists(path) {
  return access(path).then(() => true, error => {
    if (error.code !== "ENOENT") throw error;
    return false;
  });
}
async function snapshot(dir) {
  const rows = [];
  async function walk(relative) {
    for (const name of (await readdir(join(dir, relative))).sort()) {
      const path = join(relative, name);
      const full = join(dir, path);
      const stat = await lstat(full);
      rows.push([path, stat.mode, stat.mtimeMs, stat.isDirectory() ? null :
        createHash("sha256").update(await readFile(full)).digest("hex")]);
      if (stat.isDirectory()) await walk(path);
    }
  }
  await walk("");
  return rows;
}

await withTestElectron("yapexam-rebrand-", async (overrideDir, launchOverride, stopOverride) => {
  const root = dirname(overrideDir);
  const xdg = join(root, "xdg");
  const legacy = join(xdg, "spm-harness");
  const defaultDir = join(xdg, "yapexam-v3");
  await mkdir(join(legacy, "subjects"), { recursive: true });
  await mkdir(join(legacy, "Local Storage", "leveldb"), { recursive: true });
  await writeFile(join(legacy, "providers.json"), JSON.stringify({ fakeLegacy: true }));
  await writeFile(join(legacy, "subjects", "sentinel.txt"), "synthetic legacy subject");
  await writeFile(join(legacy, "Local Storage", "leveldb", "sentinel.txt"), "synthetic legacy storage");
  const oldWorkspace = join(xdg, "yapexam");
  await mkdir(join(oldWorkspace, "practice"), { recursive: true });
  await writeFile(join(oldWorkspace, "practice", "sentinel.txt"), "old practice data");
  await writeFile(join(oldWorkspace, "settings.json"), "{}");
  const before = await snapshot(legacy);
  const oldBefore = await snapshot(oldWorkspace);
  const original = Object.fromEntries(["XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME"].map(key => [key, process.env[key]]));
  Object.assign(process.env, {
    XDG_CONFIG_HOME: xdg,
    XDG_CACHE_HOME: join(root, "cache"),
    XDG_DATA_HOME: join(root, "data"),
    XDG_STATE_HOME: join(root, "state"),
  });
  const defaultChildren = new Map();
  const pages = new Set();
  const electronPath = ensureElectronPath();
  function launchDefault(port, launchEntry = entry, extraFlags = []) {
    const child = spawn(electronPath,
      [launchEntry, `--remote-debugging-port=${port}`, ...flags, ...extraFlags,
        ...(process.env.YAPEXAM_TEST_HEADLESS === "1" ? ["--ozone-platform=headless", "--disable-gpu", "--ozone-override-screen-size=1920,1080"] : [])], {
        env: { ...process.env, NODE_ENV: "production",
          TMPDIR: join(root, "tmp"), TMP: join(root, "tmp"), TEMP: join(root, "tmp") },
        stdio: "ignore", detached: true,
      });
    defaultChildren.set(child, new Promise(resolve => child.once("close", (code, signal) => resolve({ code, signal }))));
    child.on("error", () => {});
    return child;
  }
  async function stopDefault(child) {
    const closed = defaultChildren.get(child);
    if (!closed) return;
    if (child.pid) {
      try { process.kill(-child.pid, "SIGKILL"); }
      catch (error) { if (error.code !== "ESRCH") throw error; }
    }
    await closed;
    defaultChildren.delete(child);
  }
  async function boot(mode) {
    const port = await freePort();
    const child = mode === "default" ? launchDefault(port) : launchOverride(port, "ignore", entry, flags);
    const page = await connectTestPage(port, child);
    pages.add(page);
    const poll = (expression, label) => eventually(() => page.evaluate(expression), label, 15000);
    await poll("!!document.querySelector('.brand-button .brand-mark') && !document.querySelector('.brand-name')", "YapExam shell startup");
    return { child, page, poll, port, mode };
  }
  async function invoke(run, name, value) {
    const result = await run.page.evaluate(`window.harness[${JSON.stringify(name)}](${value === undefined ? "undefined" : JSON.stringify(value)})`);
    assert.equal(result.ok, true, name + ": " + (result.error?.message ?? ""));
    return result.value;
  }
  async function quit(run) {
    // Let Chromium flush LevelDB and preferences on a real application close.
    await run.page.evaluate(`document.querySelector('button[aria-label="Close window"]').click(); true`).catch(error => {
      if (!String(error).includes("CDP disconnected")) throw error;
    });
    await eventually(() => run.child.exitCode !== null || run.child.signalCode !== null, "clean application quit", 15000);
    assert.equal(run.child.exitCode, 0, "graceful Electron exit");
    run.page.close();
    pages.delete(run.page);
    if (run.mode === "default") await stopDefault(run.child);
    else await stopOverride(run.child);
  }
  const settingsTabs = ["General", "Appearance", "Models", "Providers", "Agents", "Schemas", "Plugins", "Debug"];
  const debugIds = ["debug-marking-scheme", "animation-speed", "debug-suppress-notifications", "debug-pdf-metrics"];
  const debugKeys = ["yapexam-debug-mode", "yapexam-animation-speed", "yapexam-suppress-notifications", "yapexam-pdf-metrics"];
  const debugDefaults = [false, "100", false, false];
  const debugChanged = [true, "10", true, true];
  const storedDebug = run => run.page.evaluate(`${JSON.stringify(debugKeys)}.map(k=>localStorage.getItem(k))`);
  const debugUi = run => run.page.evaluate(`${JSON.stringify(debugIds)}.map((id,i)=>{const e=document.querySelector('[data-testid="'+id+'"]');return i===1?e?.value:e?.checked})`);
  async function tab(run, name) {
    if (!await run.page.evaluate("!!document.querySelector('.settings-window')")) {
      await run.page.evaluate("document.querySelector('button[title=Settings]').click()");
    }
    await run.poll(`document.querySelectorAll('.settings-nav [role=tab]').length === ${settingsTabs.length}`, "settings tabs");
    const index = settingsTabs.indexOf(name);
    await run.page.evaluate(`document.querySelectorAll('.settings-nav [role=tab]')[${index}].click()`);
    await run.poll(`document.querySelectorAll('.settings-nav [role=tab]')[${index}]?.getAttribute('aria-selected')==='true' && (${JSON.stringify(name === 'Debug' ? ['debug','nyahpepijat'] : [name.toLowerCase()])}).includes(document.querySelector('.settings-content')?.getAttribute('aria-label'))`, name + " selected");
  }
  async function appearance(run) {
    await tab(run, "Appearance");
    await run.poll("!!document.querySelector('.settings-page .presets')", "appearance settings");
  }
  async function debug(run) {
    await tab(run, "Debug");
    await run.poll(`${JSON.stringify(debugIds)}.every(id=>document.querySelector('[data-testid="'+id+'"]'))`, "Debug controls");
  }
  async function changeValue(run, selector, value) {
    await run.page.evaluate(`(() => {const el=document.querySelector(${JSON.stringify(selector)}); const proto=el instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto,'value').set.call(el,${JSON.stringify(value)}); el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  }
  async function setDebug(run, values) {
    await debug(run);
    for (let i=0; i<debugIds.length; i++) {
      const selector = `[data-testid="${debugIds[i]}"]`;
      if (i===1) await changeValue(run, selector, values[i]);
      else if ((await debugUi(run))[i] !== values[i]) await run.page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    }
    await eventually(async()=>JSON.stringify(await debugUi(run))===JSON.stringify(values) && JSON.stringify(await storedDebug(run))===JSON.stringify(values.map(String)), "all debug preferences saved");
  }
  const independentKeys = ["yapexam-theme", "yapexam-theme-presets", "yapexam-overlay-palette", "yapexam-page-map-palette", "yapexam-viewer-margin", "yapexam-pdf-display-filter", "yapexam-hold-shortcut", "yapexam-language", "yapexam-pdf-preload-pages"];
  const independentState = run => run.page.evaluate(`${JSON.stringify(independentKeys)}.map(k=>localStorage.getItem(k))`);
  async function changeAppearance(run) {
    await appearance(run);
    await changeValue(run, '[data-testid="overlay-full-border-picker"]', '#123456');
    await changeValue(run, '[data-testid="page-map-color-committed"]', '#654321');
    await changeValue(run, '.settings-content label.field > .margin-row input[type=range]', '73');
    await tab(run, "General");
    await run.page.evaluate("(() => {const b=[...document.querySelectorAll('.answer-preferences button')].find(b=>b.textContent==='Change shortcut');b.focus();b.click();})()");
    await run.page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "F2", code: "F2", windowsVirtualKeyCode: 113 });
    await run.page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "F2", code: "F2", windowsVirtualKeyCode: 113 });
    await run.poll("JSON.parse(localStorage.getItem('yapexam-overlay-palette'))?.full?.border==='#123456' && JSON.parse(localStorage.getItem('yapexam-page-map-palette'))?.overrides?.committed==='#654321' && localStorage.getItem('yapexam-viewer-margin')==='73' && JSON.parse(localStorage.getItem('yapexam-hold-shortcut'))?.key==='F2'", "nondefault appearance preferences saved");
  }
  async function diskProfile(dir, label) {
    check(label + ": application log exists", await exists(join(dir, "logs", "main.log")));
    check(label + ": Chromium Preferences exists", await exists(join(dir, "Preferences")));
    check(label + ": Chromium Local Storage LevelDB exists", await exists(join(dir, "Local Storage", "leveldb", "CURRENT")));
  }
  try {
    let run = await boot("default");
    check("default launch: heading and document title", await run.page.evaluate(
      "document.querySelector('main h1')?.getAttribute('aria-label') === 'YapExam' && document.title === 'YapExam'"));
    // Check the native X11 window title when this display exposes it. CDP alone
    // can only attest the renderer title, not the window manager's title.
    if (process.env.DISPLAY) {
      let hasXdotool = true;
      try { execFileSync("xdotool", ["version"], { stdio: "ignore" }); }
      catch (error) { if (error.code === "ENOENT") hasXdotool = false; else throw error; }
      if (hasXdotool) {
        await eventually(() => {
          try {
            const ids = execFileSync("xdotool", ["search", "--onlyvisible", "--pid", String(run.child.pid)], { encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] }).trim().split(/\s+/);
            return ids.some(id => execFileSync("xdotool", ["getwindowname", id], { encoding: "utf8", timeout: 2000 }).trim() === "YapExam");
          } catch { return false; }
        }, "native X11 YapExam title");
        check("native X11 window title", true);
      } else console.log("LIMIT native window title: xdotool unavailable");
    } else console.log("LIMIT native window title: no X11 DISPLAY");
    const fresh = await invoke(run, "app:bootstrap");
    check("fresh default profile has exact workspace marker", await readFile(join(defaultDir, "workspace-version"), "utf8") === "3\n");
    check("fresh default profile: no subjects or model providers", fresh.subjects.length === 0 && fresh.providers.every(p => p.kind === "antigravity-acp" && p.connectionState !== "connected" && !p.models.length));
    check("fresh default profile: no legacy language", await run.page.evaluate("localStorage.getItem('yapexam-language') === null"));
    const subject = await invoke(run, "subject:create", { name: "Offline rebrand subject",
      settings: { schemaId: null, roleOverrides: {}, customModels: [] } });
    const subjectFile = join(defaultDir, "subjects", subject.id, "subject.json");
    check("default subject persisted under lower-case yapexam", JSON.parse(await readFile(subjectFile, "utf8")).name === subject.name);
    await appearance(run);
    const tabs = await run.page.evaluate("[...document.querySelectorAll('.settings-nav [role=tab]')].map(t => t.firstChild.textContent)");
    assert.deepEqual(tabs, settingsTabs);
    check("all settings tabs present in order", true);
    check("Appearance has no duplicate debug controls", await run.page.evaluate("!document.querySelector('.answer-preferences input[type=checkbox], [data-testid=animation-speed], [data-testid=debug-marking-scheme]')"));
    const selectPreset = (run, name) => run.page.evaluate(`(() => {const el=document.querySelector('[data-testid=theme-preset-select]');el.value=${JSON.stringify(name)};el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await selectPreset(run, "Catppuccin Mocha");
    await run.poll("JSON.parse(localStorage.getItem('yapexam-theme'))?.name === 'Catppuccin Mocha'", "Mocha preference saved");
    await run.page.evaluate("(() => { const el=document.querySelector('[data-testid=theme-preset-name]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'My Mocha'); el.dispatchEvent(new Event('input',{bubbles:true})); })()");
    await run.poll("!document.querySelector('[data-testid=theme-preset-save]').disabled", "custom preset name accepted");
    await run.page.evaluate("document.querySelector('[data-testid=theme-preset-save]').click()");
    await run.poll("JSON.parse(localStorage.getItem('yapexam-theme-presets'))?.[0]?.name === 'My Mocha'", "custom preset saved");
    await selectPreset(run, "learnharness dark");
    await run.poll("JSON.parse(localStorage.getItem('yapexam-theme'))?.name === 'learnharness dark'", "default selected");
    await selectPreset(run, "My Mocha");
    await run.poll("JSON.parse(localStorage.getItem('yapexam-theme'))?.name === 'My Mocha'", "saved preset reselected");
    await selectPreset(run, "Catppuccin Mocha");
    await run.poll("JSON.parse(localStorage.getItem('yapexam-theme'))?.name === 'Catppuccin Mocha'", "Mocha restored");
    await tab(run, "General");
    check("General no longer contains animation speed", await run.page.evaluate("!document.querySelector('[data-testid=animation-speed]')"));
    await changeValue(run, '.settings-content select', '0');
    await run.poll("localStorage.getItem('yapexam-pdf-preload-pages')==='0'", "nondefault preload saved");
    const pageTimeout = await invoke(run, "settings:pageTimeout");
    await debug(run);
    assert.deepEqual(await debugUi(run), debugDefaults);
    check("fresh profile has all four Debug defaults", true);
    await setDebug(run, debugChanged);
    await changeAppearance(run);
    await run.page.evaluate("[...document.querySelectorAll('.answer-preferences button')].find(b=>b.textContent==='Reset to default').click()");
    await appearance(run);
    await run.page.evaluate("document.querySelector('[data-testid=overlay-reset-all]').click();document.querySelector('[data-testid=page-map-settings] .section-head button').click()");
    await run.poll("JSON.parse(localStorage.getItem('yapexam-overlay-palette'))?.full?.border!=='#123456' && Object.keys(JSON.parse(localStorage.getItem('yapexam-page-map-palette'))?.overrides??{}).length===0 && JSON.parse(localStorage.getItem('yapexam-hold-shortcut'))?.key===' '", "Appearance resets applied");
    await debug(run);
    assert.deepEqual(await debugUi(run), debugChanged);
    assert.deepEqual(await storedDebug(run), debugChanged.map(String));
    check("Appearance overlay and page-map resets plus General shortcut reset preserve Debug settings", true);
    await changeAppearance(run);
    // No current shell control calls setAppLanguage; write the documented key,
    // then verify actual localized controls after restarting the real app.
    await run.page.evaluate("localStorage.setItem('yapexam-language','ms')");
    // The fresh-profile test has no paper; seed a valid nondefault filter for
    // the next launch, where Debug reset must preserve it as well.
    await run.page.evaluate("localStorage.setItem('yapexam-pdf-display-filter',JSON.stringify({invert:true,saturation:80,contrast:120}))");
    check("new preference keys written without old namespace", await run.page.evaluate(
      "Object.keys(localStorage).filter(k => /^spm[-.]/i.test(k)).length === 0"));

    const secondPort = await freePort();
    const sibling = launchDefault(secondPort);
    await eventually(() => sibling.exitCode !== null || sibling.signalCode !== null, "second default instance exits", 15000);
    check("single-instance lock rejects second default launch", sibling.exitCode === 0 && run.child.exitCode === null);
    await stopDefault(sibling);
    check("original instance remains responsive", await run.page.evaluate("document.title === 'YapExam'"));

    await quit(run);
    await diskProfile(defaultDir, "default");
    run = await boot("default");
    const subjects = await invoke(run, "subject:list");
    check("default subject survives restart", subjects.some(s => s.id === subject.id && s.name === subject.name));
    await appearance(run);
    check("appearance preference survives restart in UI", await run.page.evaluate(
      "document.querySelector('[data-testid=theme-preset-select]')?.value === 'Catppuccin Mocha' && getComputedStyle(document.documentElement).getPropertyValue('--app-bg').trim() === '#1e1e2e'"));
    check("custom theme preset survives restart", await run.page.evaluate("!!document.querySelector('[data-testid=theme-preset-select] option[value=\"My Mocha\"]')"));
    await tab(run, "General");
    check("language preference survives restart in UI", await run.page.evaluate(
      "localStorage.getItem('yapexam-language') === 'ms' && document.querySelector('.answer-preferences')?.textContent.includes('Pintasan tahan untuk bercakap')"));
    await debug(run);
    assert.deepEqual(await debugUi(run), debugChanged);
    assert.deepEqual(await storedDebug(run), debugChanged.map(String));
    check("all four Debug preferences survive restart in UI and storage", true);
    const independentBeforeReset = await independentState(run);
    await run.page.evaluate("document.querySelector('[data-testid=debug-reset]').click()");
    await eventually(async()=>JSON.stringify(await debugUi(run))===JSON.stringify(debugDefaults) && JSON.stringify(await storedDebug(run))===JSON.stringify(debugDefaults.map(String)), "Debug reset applied");
    assert.deepEqual(await independentState(run), independentBeforeReset);
    assert.equal(await invoke(run, "settings:pageTimeout"), pageTimeout);
    check("Debug reset changes only the four preferences and preserves unrelated settings", true);

    // A different explicit directory must be able to run even while the normal
    // profile owns its singleton. It must not see or write the default profile.
    const override = await boot("override");
    const clean = await invoke(override, "app:bootstrap");
    check("explicit override is independent and starts empty", clean.subjects.length === 0 && clean.providers.every(p => p.kind === "antigravity-acp" && p.connectionState !== "connected" && !p.models.length) &&
      await override.page.evaluate("JSON.parse(localStorage.getItem('yapexam-theme'))?.name === 'learnharness dark' && localStorage.getItem('yapexam-language') === null"));
    await debug(override);
    assert.deepEqual(await debugUi(override), debugDefaults);
    check("override starts with independent Debug defaults", true);
    const other = await invoke(override, "subject:create", { name: "Offline override subject",
      settings: { schemaId: null, roleOverrides: {}, customModels: [] } });
    check("override subject exists only in override directory", await exists(join(overrideDir, "subjects", other.id, "subject.json")) &&
      !await exists(join(defaultDir, "subjects", other.id, "subject.json")));
    await appearance(override);
    await selectPreset(override, "Ivory");
    await override.poll("JSON.parse(localStorage.getItem('yapexam-theme'))?.name === 'Ivory'", "override preference saved");
    check("simultaneous override does not alter default preferences", await run.page.evaluate(
      "JSON.parse(localStorage.getItem('yapexam-theme'))?.name === 'Catppuccin Mocha'"));
    await quit(override);
    await diskProfile(overrideDir, "override");
    await quit(run);
    const reopened = await boot("override");
    await appearance(reopened);
    check("override appearance survives restart", await reopened.page.evaluate("document.querySelector('[data-testid=theme-preset-select]')?.value === 'Ivory'"));
    check("override subject survives restart", (await invoke(reopened, "subject:list")).some(s => s.id === other.id));
    await quit(reopened);
    run = await boot("default");
    await debug(run);
    assert.deepEqual(await debugUi(run), debugDefaults);
    assert.deepEqual(await storedDebug(run), debugDefaults.map(String));
    assert.deepEqual(await independentState(run), independentBeforeReset);
    assert.equal(await invoke(run, "settings:pageTimeout"), pageTimeout);
    check("Debug reset and preserved unrelated settings survive relaunch", true);
    check("no old namespace keys after reset and relaunch", await run.page.evaluate("Object.keys(localStorage).filter(k=>/^spm[-.]/i.test(k)).length===0"));
    await quit(run);

    // Observe the real startup refusal without an interactive modal blocking automation.
    const refusalPath = join(root, "workspace-refusal.txt");
    const refusalEntry = join(root, "workspace-refusal.mjs");
    await writeFile(refusalEntry, `import { dialog } from "electron";
import { writeFileSync } from "node:fs";
dialog.showErrorBox = (title, message) => writeFileSync(${JSON.stringify(refusalPath)}, title + ": " + message);
await import(${JSON.stringify(pathToFileURL(resolve(entry)).href)});`);
    const rejected = launchDefault(await freePort(), refusalEntry, [`--user-data-dir=${oldWorkspace}`]);
    await eventually(() => rejected.exitCode !== null || rejected.signalCode !== null, "legacy workspace refusal", 10000);
    check("explicit old workspace refused before startup", rejected.exitCode === 1);
    check("fresh workspace explanation displayed", (await readFile(refusalPath, "utf8")).includes("Choose a fresh empty workspace"));
    await stopDefault(rejected);

    assert.deepEqual(await snapshot(legacy), before, "synthetic old profile tree changed");
    check("legacy profile tree, file hashes and modification times unchanged", true);
    assert.deepEqual(await snapshot(oldWorkspace), oldBefore, "v1 workspace changed");
    check("previous YapExam workspace including Practice remains untouched", true);
    check("no uppercase YapExam profile created", !await exists(join(xdg, "YapExam")));
    console.log(`PASS ${checks.length} rebrand checks (Linux built application; no provider requests)`);
  } finally {
    for (const page of pages) page.close();
    await Promise.all([...defaultChildren.keys()].map(stopDefault));
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
