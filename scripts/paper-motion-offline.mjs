// Built Electron regression for the shared animated paper panels. Synthetic PDFs;
// disposable profile and blocked external requests. Run after npm run build.
import assert from "node:assert/strict";
import { mkdir, copyFile, writeFile, readFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { connectTestPage, eventually, freePort, openSessionByName, withTestElectron } from "./test-electron.mjs";

await withTestElectron("yapexam-paper-motion-", async (profile, launch) => {
  const subjectId = "a".repeat(32), sessionId = "b".repeat(32);
  const subject = join(profile, "subjects", subjectId);
  const dir = join(subject, "sessions", sessionId);
  const source = "fixtures/40-text.pdf";
  await mkdir(dir, { recursive: true });
  const bytes = (await stat(source)).size;
  const sha256 = createHash("sha256").update(await readFile(source)).digest("hex");
  for (const slot of ["question", "scheme"]) await copyFile(source, join(dir, slot + ".pdf"));
  await writeFile(join(subject, "subject.json"), JSON.stringify({
    version: 1, id: subjectId, name: "Motion subject", createdAt: new Date().toISOString(),
    settings: { schemaId: null, customModels: [], roleOverrides: {} }, sessionCount: 1,
  }));
  await writeFile(join(dir, "session.json"), JSON.stringify({
    version: 1, id: sessionId, subjectId, name: "Motion paper", createdAt: new Date().toISOString(),
    questionPdf: { fileName: "question.pdf", bytes, sha256 },
    schemePdf: { fileName: "scheme.pdf", bytes, sha256 }, pairing: "unknown", pairingNote: null,
  }));
  const entry = join(dirname(profile), "offline-main.mjs");
  const blocked = join(dirname(profile), "blocked");
  await writeFile(blocked, "");
  await writeFile(entry, [
    "import { app, session, shell } from 'electron';",
    "import { appendFileSync } from 'node:fs';",
    "const deny = kind => { appendFileSync(" + JSON.stringify(blocked) + ", kind + '\\n'); throw Error('Offline test: network denied'); };",
    "app.commandLine.appendSwitch('disable-background-networking');",
    "app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND');",
    "globalThis.fetch = async () => deny('fetch');",
    "globalThis.WebSocket = new Proxy(WebSocket, { construct() { return deny('websocket'); } });",
    "shell.openExternal = async () => deny('browser');",
    "void app.whenReady().then(() => session.defaultSession.webRequest.onBeforeRequest(({ url }, callback) => { const cancel = /^(https?|wss?):/.test(url); if (cancel) appendFileSync(" + JSON.stringify(blocked) + ", 'chromium\\n'); callback({ cancel }); }));",
    "await import(" + JSON.stringify(new URL("../out/main/index.mjs", import.meta.url).href) + ");",
  ].join("\n"));
  const port = await freePort();
  const child = launch(port, ["ignore", "pipe", "pipe"], entry);
  child.stdout.resume(); child.stderr.resume();
  const page = await connectTestPage(port, child);
  const { evaluate } = page;
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const active = name => evaluate(`document.querySelector('.question-paper')?.dataset.activePanel === '${name}'`);
  const waitPanel = name => eventually(() => active(name), name + " panel");
  const geometry = () => evaluate(`(() => {
    const pane = document.querySelector('.question-pane'), scroll = pane.querySelector('.pdf-scroll'), pdf = pane.querySelector('.pdf-page');
    const r = pane.getBoundingClientRect();
    return { x:r.x, y:r.y, width:r.width, height:r.height, pageWidth:pdf.clientWidth, pageHeight:pdf.clientHeight, scrollTop:scroll.scrollTop, scrollLeft:scroll.scrollLeft };
  })()`);
  const visible = selector => evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).visibility === 'visible'`);
  const rect = selector => evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [r.x,r.y,r.width,r.height]; })()`);
  const scheme = ".paper-scheme-toggle", controls = ".paper-controls-toggle", rail = ".sidebar-toggle";
  try {
    await evaluate(openSessionByName("Motion paper"));
    await eventually(() => evaluate("!!document.querySelector('.question-pane canvas')"), "question paint", 30000);
    await waitPanel("controls");
    await eventually(() => evaluate("getComputedStyle(document.querySelector('.controls-pane')).transform === 'matrix(1, 0, 0, 1, 0, 0)'"), "controls enter");
    assert.equal(await evaluate("document.querySelector('.question-pane .pdf-toolbar select').value"), "0.75");
    await evaluate("document.querySelector('.question-pane .pdf-scroll').scrollTop = 600");
    let original = await geometry();
    for (const tab of ["analysis", "grading"]) {
      await click("#session-tab-" + tab);
      const handle = ".controls-pane > .scheme-resize-handle";
      assert.equal(await evaluate("document.querySelector('" + handle + "').getAttribute('role')"), "separator");
      const before = await rect(".controls-pane");
      const [x, y] = await rect(handle);
      await page.send("Input.dispatchMouseEvent", {type:"mousePressed", x:x+4, y:y+30, button:"left", buttons:1, clickCount:1});
      await page.send("Input.dispatchMouseEvent", {type:"mouseMoved", x:x-65, y:y+30, button:"left", buttons:1});
      await page.send("Input.dispatchMouseEvent", {type:"mouseReleased", x:x-65, y:y+30, button:"left", buttons:0, clickCount:1});
      await eventually(async () => (await rect(".controls-pane"))[2] > before[2], "resized " + tab + " controls");
      assert.deepEqual(await geometry(), original, "resizing " + tab + " must preserve question geometry");
    }
    const controlsRect = await rect(".controls-pane");
    await click(controls);
    await waitPanel("none");
    await eventually(async () => !(await visible(".controls-pane")), "controls exit");
    assert.deepEqual(await geometry(), original, "closing controls must preserve PDF geometry");
    await click(controls);
    await waitPanel("controls");
    await eventually(() => evaluate("getComputedStyle(document.querySelector('.controls-pane')).transform === 'matrix(1, 0, 0, 1, 0, 0)'"), "controls reopen");
    await click(scheme);
    await waitPanel("scheme");
    assert.equal(await evaluate("document.querySelector('.controls-pane').inert"), true);
    await eventually(() => evaluate("!!document.querySelector('.scheme-pane canvas')"), "scheme paint", 30000);
    await eventually(() => evaluate("getComputedStyle(document.querySelector('.scheme-pane')).transform === 'matrix(1, 0, 0, 1, 0, 0)'"), "scheme enter");
    assert.equal(await evaluate("document.querySelector('.scheme-pane .pdf-toolbar select').value"), "0.75");
    assert.deepEqual(await rect(".scheme-pane"), controlsRect, "both overlays use same rectangle");
    assert.deepEqual(await geometry(), original, "scheme must preserve question geometry");
    await click(controls);
    await waitPanel("controls");
    await eventually(() => evaluate("!document.querySelector('.scheme-pane')"), "scheme release");
    assert.deepEqual(await geometry(), original, "return to controls must preserve question geometry");
    await click(rail);
    await eventually(() => evaluate("document.querySelector('.sidebar-clip').clientWidth > 200 && getComputedStyle(document.querySelector('.sidebar-clip')).position === 'relative'"), "left sidebar expands in grid");
    await eventually(async () => {
      const g = await geometry(), sidebar = await rect(".sidebar-clip");
      return Math.abs(g.x - original.x - sidebar[2]) < 2 && Math.abs(g.width + sidebar[2] - original.width) < 2 && g.pageWidth < original.pageWidth;
    }, "left navigation pushes paper without changing zoom");
    await click(rail);
    await eventually(async () => {
      const g = await geometry();
      return g.x === original.x && g.width === original.width && g.pageWidth === original.pageWidth;
    }, "left sidebar collapses and paper refits");
    assert.equal(await evaluate("document.querySelector('.question-pane .pdf-toolbar select').value"), "0.75");
    assert.ok(Math.abs((await geometry()).scrollTop - original.scrollTop) < 8, "left sidebar retains approximate scroll anchor");
    original = await geometry();
    assert.equal(await evaluate("!document.querySelector('.page-bar .danger-link') && !document.querySelector('.page-bar .paper-scheme-toggle')"), true, "delete and scheme removed from direct header actions");
    await click(".paper-session-menu-toggle");
    assert.equal(await evaluate("document.querySelector('.paper-session-options .danger-link').textContent.trim() === 'Delete session'"), true);
    assert.equal(await evaluate("(() => { const b=document.querySelector('.paper-session-options .danger-link'), r=b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)); })()"), true, "delete menu is above the paper");
    await click(".paper-session-options .danger-link");
    await eventually(() => evaluate("!!document.querySelector('.analysis-departure-dialog')"), "delete still requires confirmation");
    await click(".analysis-departure-dialog .secondary-button");
    await eventually(() => evaluate("!document.querySelector('.analysis-departure-dialog') && !document.querySelector('.paper-session-options')"), "cancel leaves paper intact");
    await click(scheme); await waitPanel("scheme");
    await click(".paper-scheme-close"); await waitPanel("controls");
    await click(scheme);
    await waitPanel("scheme");
    await eventually(() => evaluate("!!document.querySelector('.scheme-pane[data-open=true] canvas')"), "rapid toggles recover");
    assert.deepEqual(await geometry(), original);
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.scheme-pane')).transitionDuration"), "0s");
    await click(controls);
    await eventually(() => evaluate("!document.querySelector('.scheme-pane')"), "reduced-motion teardown");
    assert.deepEqual(await geometry(), original);
    // Animation playback speed is a separate setting from marking-scheme debug.
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
    await click(rail);
    await eventually(() => evaluate("document.querySelector('.sidebar-clip').clientWidth > 200"), "navigation visible");
    await click('button[title="Settings"]');
    await eventually(() => evaluate("!!document.querySelector('.settings-nav')"), "session settings");
    await evaluate("[...document.querySelectorAll('.settings-nav button')].find(b=>b.textContent==='Debug').click()");
    await eventually(() => evaluate("!!document.querySelector('[data-testid=animation-speed]')"), "Debug animation preference");
    assert.equal(await evaluate("!!document.querySelector('.question-pane canvas') && document.querySelector('.settings-content').getAttribute('aria-label') === 'debug'"), true, "Debug settings preserve the mounted paper");
    assert.equal(await evaluate("document.querySelector('[data-testid=animation-speed]').value"), "100");
    await eventually(() => evaluate("getComputedStyle(document.querySelector('.settings-window')).opacity === '1'"), "settings entrance settles");
    const debugBefore = await evaluate("localStorage.getItem('yapexam-debug-mode')");
    const setSpeed = speed => evaluate(`(() => {
      const select = document.querySelector('[data-testid=animation-speed]');
      select.value = '${speed}';
      select.dispatchEvent(new Event('change', {bubbles:true}));
    })()`);
    await setSpeed(50);
    await eventually(() => evaluate("getComputedStyle(document.querySelector('.settings-window')).transitionDuration === '0.52s, 0.52s'"), "50% settings animation");
    await setSpeed(10);
    await eventually(() => evaluate("getComputedStyle(document.querySelector('.settings-window')).transitionDuration === '2.6s, 2.6s'"), "10% settings animation");
    assert.equal(await evaluate("localStorage.getItem('yapexam-debug-mode')"), debugBefore);
    assert.equal(await evaluate("localStorage.getItem('yapexam-animation-speed')"), "10");
    await click('button[title="Close settings"]');
    await eventually(() => evaluate("document.querySelector('.settings-backdrop')?.dataset.closing === 'true'"), "settings exit starts");
    await new Promise(resolve => setTimeout(resolve, 400));
    assert.equal(await evaluate("document.querySelector('.settings-window').inert && document.querySelector('.app-shell').inert && !!document.querySelector('[data-testid=animation-speed]')"), true, "exit retains the selected tab and both interaction barriers");
    await eventually(() => evaluate("(() => { const window = document.querySelector('.settings-window'); if (!window) return false; const opacity = Number(getComputedStyle(window).opacity); return opacity > 0 && opacity < 1; })()"), "slow exit actually interpolates opacity", 1800);
    await eventually(() => evaluate("!document.querySelector('.settings-window') && !document.querySelector('.app-shell').inert"), "close settings");
    await click(rail);
    await eventually(async () => { const g = await geometry(); return g.x === original.x && g.width === original.width && g.pageWidth === original.pageWidth; }, "slow left sidebar collapses");
    original = await geometry();
    await click(scheme);
    await waitPanel("scheme");
    await eventually(() => evaluate("getComputedStyle(document.querySelector('.scheme-pane')).transform === 'matrix(1, 0, 0, 1, 0, 0)'"), "slow scheme enters");
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.scheme-pane')).transitionDuration"), "2.6s, 0s");
    assert.deepEqual(await geometry(), original);
    await click(controls);
    await waitPanel("controls");
    await new Promise(resolve => setTimeout(resolve, 400));
    assert.equal(await evaluate("!!document.querySelector('.scheme-pane[data-open=false]')"), true, "outgoing scheme must survive beyond normal-speed duration");
    await eventually(() => evaluate("!document.querySelector('.scheme-pane')"), "slow scheme release");
    assert.deepEqual(await geometry(), original);
    await page.send("Page.reload");
    await eventually(() => evaluate("!!document.querySelector('.app-frame') && document.documentElement.style.getPropertyValue('--motion-factor') === '10'"), "saved animation preference after reload", 20000);
    assert.equal(await evaluate("localStorage.getItem('yapexam-debug-mode')"), debugBefore);
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.sidebar-clip')).animationDuration"), "3.8s");
    assert.equal(await evaluate("document.querySelector('.sidebar-clip').getAnimations().some(a => a.animationName === 'sidebar-launch' && a.playState === 'running')"), true, "startup sidebar slide running");
    await eventually(() => evaluate("document.querySelector('.sidebar-clip').getAnimations().every(a => a.animationName !== 'sidebar-launch' || a.playState !== 'running')"), "startup sidebar slide finishes");
    await click('button[title="Settings"]');
    await eventually(() => evaluate("!!document.querySelector('.settings-window')"), "reopened settings");
    await eventually(() => evaluate("Number(getComputedStyle(document.querySelector('.settings-window')).opacity) > 0 && Number(getComputedStyle(document.querySelector('.settings-window')).opacity) < 1"), "slow settings opening interpolates");
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await click('button[title="Close settings"]');
    await eventually(() => evaluate("!document.querySelector('.settings-window') && !document.querySelector('.app-shell').inert"), "reduced motion settings exit");
    console.log("PASS startup sidebar slide, settings entrance and exit, modal barriers and reduced motion");
    console.log("PASS independent speed control, 50%/10% timing, slow teardown, persisted speed");
    // Exercise the real shared renderer with its Android stylesheet in a phone viewport.
    const mobileCss = (await Promise.all(["mobile.css", "mobile-pdf-controls.css", "mobile-session-panels.css"].map(name => readFile("src/app/renderer/ui/" + name, "utf8")))).join("\n");
    await page.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 800, deviceScaleFactor: 1, mobile: true });
    await evaluate(`(() => { document.documentElement.dataset.mobile = "true"; const style = document.createElement("style"); style.textContent = ${JSON.stringify(mobileCss)}; document.head.append(style); })()`);
    await evaluate(openSessionByName("Motion paper"));
    await waitPanel("controls");
    await eventually(() => evaluate("!!document.querySelector('.question-pane canvas')"), "mobile question paint", 30000);
    const mobileGeometry = await geometry();
    await click("#session-tab-grading");
    await click("#session-tab-scheme");
    await waitPanel("scheme");
    await eventually(() => evaluate("!!document.querySelector('.controls-pane .scheme-pane canvas')"), "mobile scheme paint", 30000);
    assert.equal(await evaluate(`(() => {
      const pane = document.querySelector('.controls-pane'), close = pane.querySelector('.paper-panel-close');
      return close.getBoundingClientRect().width >= 44 && !pane.querySelector('.mobile-panel-handle-row, .paper-scheme-close') &&
        pane.querySelectorAll('[role=tab]').length === 3 && pane.querySelector('#session-tab-scheme').ariaSelected === 'true';
    })()`), true, "single shared mobile pane with persistent tabs");
    assert.equal(await evaluate("/^\\d+\\/40$/.test(document.querySelector('.scheme-pane .pdf-page-indicator').textContent) && /^\\d+\\/40$/.test(document.querySelector('.question-pane .pdf-page-indicator').textContent)"), true, "compact mobile page indicators");
    await click("#session-tab-analysis");
    await waitPanel("controls");
    await eventually(() => evaluate("!document.querySelector('.scheme-pane .pdf-viewer')"), "mobile scheme reader release");
    await click("#session-panel-analysis .page-map-slot:nth-of-type(2) button[data-page='2']");
    await waitPanel("scheme");
    // Several short pages can fit in this viewport. The indicator follows the
    // upper third of the viewer, while a jump aligns the target page at the top.
    const pageAtTop = (pane, number) => evaluate(`(() => {
      const scroll = document.querySelector('.${pane}-pane .pdf-scroll');
      const target = scroll?.querySelector('.pdf-page[data-page="${number}"]');
      return !!target && target.offsetTop > 0 && Math.abs(target.offsetTop - scroll.scrollTop) < 2;
    })()`);
    await eventually(() => pageAtTop("scheme", 2), "scheme page jump", 30000);
    await click(".paper-panel-backdrop");
    await waitPanel("none");
    assert.deepEqual(await geometry(), mobileGeometry, "tab changes and dismissal preserve the question PDF");
    assert.equal(await evaluate("document.activeElement.matches('.paper-controls-toggle')"), true, "return focus on dismiss");
    await click(controls);
    await waitPanel("controls");
    await click("#session-panel-analysis .page-map-slot:nth-of-type(1) button[data-page='3']");
    await waitPanel("none");
    await eventually(() => pageAtTop("question", 3), "question page jump");
    for (const [width, height] of [[411, 860], [800, 360], [959, 600], [960, 600]]) {
      await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true });
      await eventually(() => evaluate(`innerWidth === ${width} && !!document.querySelector('.pdf-toolbar .paper-controls-toggle') === ${width < 960}`), "paper layout at " + width);
      if (width < 960) {
        await click(controls);
        await waitPanel("controls");
        await eventually(() => evaluate("Math.abs(document.querySelector('#paper-controls').getBoundingClientRect().right - document.querySelector('.question-paper').getBoundingClientRect().right) < 1"), "right-aligned pane");
        await click(".paper-panel-close");
        await waitPanel("none");
      }
    }
    // The wide Android layout also needs a reachable X, without restoring a
    // second DOM button or the bottom-sheet grab handle.
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 800, deviceScaleFactor: 1, mobile: true });
    await click(controls);
    await waitPanel("controls");
    await click(scheme);
    await waitPanel("scheme");
    await eventually(() => evaluate(`(() => {
      const pane = document.querySelector('.scheme-pane'), close = pane?.querySelector('.pdf-toolbar-end .paper-scheme-close');
      const toolbar = pane?.querySelector('.pdf-toolbar');
      if (!close || !toolbar) return false;
      const r = close.getBoundingClientRect(), t = toolbar.getBoundingClientRect();
      return r.width >= 44 && r.height >= 44 && r.top >= t.top && r.bottom <= t.bottom + 1 &&
        r.right <= t.right &&
        close.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2)) &&
        !pane.querySelector('.mobile-panel-handle-row, .scheme-panel-navigation') && pane.querySelectorAll('button[aria-label="Close marking scheme"]').length === 1;
    })()`), "single reachable wide Android scheme close control");
    await click(".scheme-pane .paper-scheme-close");
    await waitPanel("controls");
    console.log("PASS narrow Android shared tabs, scheme jump, focus, dismissal, breakpoint and wide Android scheme controls");
    assert.equal(await readFile(blocked, "utf8"), "", "no external network attempts");
    console.log("PASS 75% defaults, shared overlay dimensions, left/right geometry and scroll stability, rapid toggles, reduced motion, scheme teardown, zero network attempts");
  } finally { page.close(); }
});
