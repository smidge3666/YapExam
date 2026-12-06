// Linux desktop smoke for the YapExam identity and fresh-profile policy.
// Run after npm run build: node scripts/yapexam-rebrand-offline.mjs
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { access, mkdir, readdir, readFile, lstat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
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
  const defaultDir = join(xdg, "yapexam");
  await mkdir(join(legacy, "subjects"), { recursive: true });
  await mkdir(join(legacy, "Local Storage", "leveldb"), { recursive: true });
  await writeFile(join(legacy, "providers.json"), JSON.stringify({ fakeLegacy: true }));
  await writeFile(join(legacy, "subjects", "sentinel.txt"), "synthetic legacy subject");
  await writeFile(join(legacy, "Local Storage", "leveldb", "sentinel.txt"), "synthetic legacy storage");
  const before = await snapshot(legacy);
  const original = Object.fromEntries(["XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME"].map(key => [key, process.env[key]]));
  Object.assign(process.env, {
    XDG_CONFIG_HOME: xdg,
    XDG_CACHE_HOME: join(root, "cache"),
    XDG_DATA_HOME: join(root, "data"),
    XDG_STATE_HOME: join(root, "state"),
  });
  const defaultChildren = new Map();
  const pages = new Set();
  function launchDefault(port) {
    const child = spawn("node_modules/electron/dist/electron",
      [entry, `--remote-debugging-port=${port}`, ...flags], {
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
  async function appearance(run) {
    await run.page.evaluate("document.querySelector('button[title=Settings]').click()");
    await run.poll("!!document.querySelector('.settings-page .presets')", "appearance settings");
  }
  async function diskProfile(dir, label) {
    check(label + ": application log exists", await exists(join(dir, "logs", "main.log")));
    check(label + ": Chromium Preferences exists", await exists(join(dir, "Preferences")));
    check(label + ": Chromium Local Storage LevelDB exists", await exists(join(dir, "Local Storage", "leveldb", "CURRENT")));
  }
  try {
    let run = await boot("default");
    check("default launch: heading and document title", await run.page.evaluate(
      "document.querySelector('main h1')?.textContent === 'YapExam' && document.title === 'YapExam'"));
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
    check("fresh default profile: no subjects or model providers", fresh.subjects.length === 0 && fresh.providers.length === 0);
    check("fresh default profile: no legacy language", await run.page.evaluate("localStorage.getItem('yapexam-language') === null"));
    const subject = await invoke(run, "subject:create", { name: "Offline rebrand subject",
      settings: { medium: "BM", schemaId: null, roleOverrides: {}, customModels: [] } });
    const subjectFile = join(defaultDir, "subjects", subject.id, "subject.json");
    check("default subject persisted under lower-case yapexam", JSON.parse(await readFile(subjectFile, "utf8")).name === subject.name);
    await appearance(run);
    const tabs = await run.page.evaluate("[...document.querySelectorAll('[role=tab]')].map(t => t.firstChild.textContent)");
    assert.deepEqual(tabs, ["Appearance", "Providers", "Models", "Schemas", "Agents"]);
    check("all five settings tabs present", true);
    const selectPreset = (run, name) => run.page.evaluate(`(() => {const el=document.querySelector('[data-testid=theme-preset-select]');el.value=${JSON.stringify(name)};el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await selectPreset(run, "Sage");
    await run.poll("JSON.parse(localStorage.getItem('yapexam-theme'))?.name === 'Sage'", "Sage preference saved");
    await run.page.evaluate("(() => { const el=document.querySelector('[data-testid=theme-preset-name]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'My Sage'); el.dispatchEvent(new Event('input',{bubbles:true})); })()");
    await run.poll("!document.querySelector('[data-testid=theme-preset-save]').disabled", "custom preset name accepted");
    await run.page.evaluate("document.querySelector('[data-testid=theme-preset-save]').click()");
    await run.poll("JSON.parse(localStorage.getItem('yapexam-theme-presets'))?.[0]?.name === 'My Sage'", "custom preset saved");
    await selectPreset(run, "Reference");
    await run.poll("JSON.parse(localStorage.getItem('yapexam-theme'))?.name === 'Reference'", "reference selected");
    await selectPreset(run, "My Sage");
    await run.poll("JSON.parse(localStorage.getItem('yapexam-theme'))?.name === 'My Sage'", "saved preset reselected");
    await selectPreset(run, "Sage");
    await run.poll("JSON.parse(localStorage.getItem('yapexam-theme'))?.name === 'Sage'", "Sage restored");
    await run.page.evaluate("document.querySelector('.answer-preferences input[type=checkbox]').click()");
    await run.poll("localStorage.getItem('yapexam-debug-mode') === 'true'", "debug preference saved");
    // No current shell control calls setAppLanguage; write the documented key,
    // then verify actual localized controls after restarting the real app.
    await run.page.evaluate("localStorage.setItem('yapexam-language','ms')");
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
      "document.querySelector('[data-testid=theme-preset-select]')?.value === 'Sage' && getComputedStyle(document.documentElement).getPropertyValue('--app-bg').trim() === '#151a19'"));
    check("custom theme preset survives restart", await run.page.evaluate("!!document.querySelector('[data-testid=theme-preset-select] option[value=\"My Sage\"]')"));
    check("language and debug preferences survive restart in UI", await run.page.evaluate(
      "localStorage.getItem('yapexam-language') === 'ms' && document.querySelector('.answer-preferences')?.textContent.includes('Pintasan tahan untuk bercakap') && document.querySelector('.answer-preferences input[type=checkbox]')?.checked"));

    // A different explicit directory must be able to run even while the normal
    // profile owns its singleton. It must not see or write the default profile.
    const override = await boot("override");
    const clean = await invoke(override, "app:bootstrap");
    check("explicit override is independent and starts empty", clean.subjects.length === 0 && clean.providers.length === 0 &&
      await override.page.evaluate("JSON.parse(localStorage.getItem('yapexam-theme'))?.name === 'Reference' && localStorage.getItem('yapexam-language') === null"));
    const other = await invoke(override, "subject:create", { name: "Offline override subject",
      settings: { medium: "BM", schemaId: null, roleOverrides: {}, customModels: [] } });
    check("override subject exists only in override directory", await exists(join(overrideDir, "subjects", other.id, "subject.json")) &&
      !await exists(join(defaultDir, "subjects", other.id, "subject.json")));
    await appearance(override);
    await selectPreset(override, "Clay");
    await override.poll("JSON.parse(localStorage.getItem('yapexam-theme'))?.name === 'Clay'", "override preference saved");
    check("simultaneous override does not alter default preferences", await run.page.evaluate(
      "JSON.parse(localStorage.getItem('yapexam-theme'))?.name === 'Sage'"));
    await quit(override);
    await diskProfile(overrideDir, "override");
    await quit(run);
    const reopened = await boot("override");
    await appearance(reopened);
    check("override appearance survives restart", await reopened.page.evaluate("document.querySelector('[data-testid=theme-preset-select]')?.value === 'Clay'"));
    check("override subject survives restart", (await invoke(reopened, "subject:list")).some(s => s.id === other.id));
    await quit(reopened);

    assert.deepEqual(await snapshot(legacy), before, "synthetic old profile tree changed");
    check("legacy profile tree, file hashes and modification times unchanged", true);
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
