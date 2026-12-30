// Built Electron regression for the shared animated paper panels. Synthetic PDFs;
// disposable profile and blocked external requests. Run after npm run build.
import assert from "node:assert/strict";
import { writeFile, readFile } from "node:fs/promises";
import { seedPdfSubject } from "./smoke/harness.mjs";
import { dirname, join } from "node:path";
import { connectTestPage, eventually, freePort, openSessionByName, withTestElectron } from "./test-electron.mjs";

await withTestElectron("yapexam-paper-motion-", async (profile, launch) => {
  const subjectId = "a".repeat(32), sessionId = "b".repeat(32);
  const source = "fixtures/40-text.pdf";
  await seedPdfSubject(profile, subjectId, "Motion subject", [
    { id: sessionId, name: "Motion paper", question: source, scheme: source },
    { id: "c".repeat(32), name: "No scheme", question: source },
  ]);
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
  // The fixture mixes portrait, landscape and foldout pages. Wait for the
  // debounced PDF resize, then check the widest page against the full paper
  // width while ensuring the toolbar and bottom controls avoid the right panel.
  const waitForFill = label => eventually(() => evaluate(`(() => {
    const paper = document.querySelector('.question-paper');
    const pane = paper.querySelector('.question-pane');
    const scroll = pane.querySelector('.pdf-scroll');
    const stack = getComputedStyle(scroll.querySelector('.pdf-page-stack'));
    const available = scroll.clientWidth - parseFloat(stack.paddingLeft) - parseFloat(stack.paddingRight);
    const pages = [...scroll.querySelectorAll('.pdf-page')].map(p => p.getBoundingClientRect());
    const panel = document.querySelector('#paper-controls');
    const paperRight = paper.getBoundingClientRect().right;
    const controlsRight = (panel.inert || pane.inert) ? paperRight : panel.getBoundingClientRect().left;
    const toolbar = pane.querySelector('.pdf-toolbar').getBoundingClientRect();
    const bottom = pane.querySelector('.pdf-bottom-bar')?.getBoundingClientRect();
    return Math.abs(scroll.getBoundingClientRect().right - paperRight) <= 1 &&
      Math.abs(Math.max(...pages.map(p => p.width)) - available) <= 1 &&
      scroll.scrollWidth === scroll.clientWidth &&
      toolbar.right <= controlsRight + 1 &&
      (!bottom || bottom.right <= controlsRight + 1);
  })()`), label);
  const visible = selector => evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).visibility === 'visible'`);
  const rect = selector => evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [r.x,r.y,r.width,r.height]; })()`);
  const touchSwipe = async (selector, dx, excluded = "", duringDrag) => {
    const point = await evaluate(`(() => {
      const root = document.querySelector(${JSON.stringify(selector)});
      if (!root) return null;
      const r = root.getBoundingClientRect();
      const blocked = ${JSON.stringify(excluded)};
      for (const yf of [.12,.24,.38,.52,.68,.82,.92]) for (const xf of [.08,.2,.35,.5,.65,.8,.92]) {
        const x = r.left + r.width * (${dx} < 0 ? 1 - xf : xf), y = r.top + r.height * yf;
        if (x + ${dx} < 0 || x + ${dx} >= innerWidth) continue;
        const target = document.elementFromPoint(x, y);
        if (target && root.contains(target) && (!blocked || !target.closest(blocked))) return { x, y };
      }
      return null;
    })()`);
    assert.ok(point, `No eligible touch start in ${selector}`);
    const touch = (type, x) => page.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: point.y }] });
    await touch("touchStart", point.x);
    for (const progress of [.25,.5,.75,1]) {
      await new Promise(resolve => setTimeout(resolve, 18));
      await touch("touchMove", point.x + dx * progress);
      if (progress === .5 && duringDrag && await duringDrag() === "cancel") {
        await page.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
        return;
      }
    }
    await touch("touchEnd", point.x + dx);
  };
  const overlayState = () => evaluate(`(() => {
    const frame = document.querySelector('.app-frame');
    const paper = document.querySelector('.question-paper');
    const drawer = document.querySelector('#app-sidebar');
    const pane = document.querySelector('#paper-controls');
    const backdrops = [...document.querySelectorAll('.mobile-drawer-backdrop,.paper-panel-backdrop')].filter(el => {
      const style = getComputedStyle(el), r = el.getBoundingClientRect();
      return style.display !== 'none' && style.visibility === 'visible' && Number(style.opacity) > .01 && r.width > 0 && r.height > 0;
    });
    const drawerRect = drawer?.getBoundingClientRect(), paneRect = pane?.getBoundingClientRect();
    return {
      width: innerWidth, panel: paper?.dataset.activePanel ?? null,
      drawerOpen: !!frame && !frame.classList.contains('rail-collapsed'),
      drawerVisible: !!drawer && !drawer.inert && drawer.getAttribute('aria-hidden') !== 'true' && getComputedStyle(drawer).visibility === 'visible' && drawerRect.width > 0,
      paneVisible: !!pane && !pane.inert && pane.getAttribute('aria-hidden') !== 'true' && getComputedStyle(pane).visibility === 'visible' && paneRect.width > 0,
      backdrops: backdrops.length,
      selectedTab: document.querySelector('[role=tab][aria-selected=true]')?.id ?? null
    };
  })()`);
  const scheme = ".paper-scheme-toggle", controls = ".paper-controls-toggle", rail = ".sidebar-toggle";
  try {
    await evaluate(openSessionByName("Motion paper"));
    await eventually(() => evaluate("!!document.querySelector('.question-pane canvas')"), "question paint", 30000);
    await waitPanel("controls");
    await eventually(() => evaluate("getComputedStyle(document.querySelector('.controls-pane')).transform === 'matrix(1, 0, 0, 1, 0, 0)'"), "controls enter");
    assert.equal(await evaluate("document.querySelector('.question-pane .pdf-toolbar select').value"), "1");
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.question-pane .pdf-scroll')).overscrollBehaviorX"), "none");
    await page.send("Emulation.setDeviceMetricsOverride", { width: 940, height: 600, deviceScaleFactor: 1, mobile: false });
    await waitForFill("minimum desktop width with Analysis");
    await click(scheme);
    await waitPanel("scheme");
    await waitForFill("minimum desktop width with scheme");
    await page.send("Emulation.clearDeviceMetricsOverride");
    await waitForFill("desktop width restored");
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
      await waitForFill("resized " + tab + " keeps controls clear of panel");
      assert.deepEqual(await geometry(), original, "resizing " + tab + " must preserve question geometry");
    }
    const controlsRect = await rect(".controls-pane");
    await click(controls);
    await waitPanel("none");
    await eventually(async () => !(await visible(".controls-pane")), "controls exit");
    await waitForFill("closing controls keeps full-width PDF");
    assert.deepEqual(await geometry(), original, "closing controls must preserve PDF geometry");
    await click(controls);
    await waitPanel("controls");
    await eventually(() => evaluate("getComputedStyle(document.querySelector('.controls-pane')).transform === 'matrix(1, 0, 0, 1, 0, 0)'"), "controls reopen");
    await waitForFill("restored controls keep toolbar and bottom bar clear");
    assert.deepEqual(await geometry(), original, "reopening controls must preserve PDF geometry");
    await click(scheme);
    await waitPanel("scheme");
    assert.equal(await evaluate("document.querySelector('.controls-pane').inert"), false);
    await eventually(() => evaluate("!!document.querySelector('.scheme-pane canvas')"), "scheme paint", 30000);
    await eventually(() => evaluate("getComputedStyle(document.querySelector('.controls-pane')).transform === 'matrix(1, 0, 0, 1, 0, 0)'"), "scheme enter");
    assert.equal(await evaluate("document.querySelector('.scheme-pane .pdf-toolbar select').value"), "1");
    assert.deepEqual(await rect(".controls-pane"), controlsRect, "tab switch preserves the sidebar rectangle");
    assert.ok((await rect(".scheme-pane"))[1] > controlsRect[1], "PDF sits below the sidebar tabs");
    assert.deepEqual(await geometry(), original, "scheme must preserve question geometry");
    await click("#session-tab-analysis");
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
    assert.equal(await evaluate("document.querySelector('.question-pane .pdf-toolbar select').value"), "1");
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
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.controls-pane')).transitionDuration"), "0s");
    await click("#session-tab-analysis");
    await eventually(() => evaluate("!document.querySelector('.scheme-pane')"), "reduced-motion teardown");
    assert.deepEqual(await geometry(), original);
    // Animation playback speed is a separate setting from marking-scheme debug.
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
    await click(rail);
    await eventually(() => evaluate("document.querySelector('.sidebar-clip').clientWidth > 200"), "navigation visible");
    await click('button[title="Settings"]');
    await eventually(() => evaluate("!!document.querySelector('.settings-nav')"), "session settings");
    await evaluate("[...document.querySelectorAll('.settings-nav button')].find(b=>b.textContent==='Plugins').click()");
    await eventually(() => evaluate("!!document.querySelector('.plugin-card input[role=switch]')"), "calculator settings");
    await click(".plugin-card input[role=switch]");
    await eventually(() => evaluate("!!document.querySelector('.plugin-card input[aria-label^=Shortcut]')"), "desktop calculator shortcut");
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
    await eventually(() => evaluate("getComputedStyle(document.querySelector('.controls-pane')).transform === 'matrix(1, 0, 0, 1, 0, 0)'"), "slow scheme enters");
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.controls-pane')).transitionDuration"), "2.6s, 0s");
    assert.deepEqual(await geometry(), original);
    await click(controls);
    await waitPanel("none");
    await new Promise(resolve => setTimeout(resolve, 400));
    assert.equal(await evaluate("!!document.querySelector('.scheme-pane[data-open=false]')"), true, "outgoing scheme must survive beyond normal-speed duration");
    await eventually(() => evaluate("!document.querySelector('.scheme-pane')"), "slow scheme release");
    await waitForFill("slow scheme release keeps full-width paper");
    assert.deepEqual(await geometry(), original);
    await click(controls);
    await waitPanel("scheme");
    await eventually(() => evaluate("!!document.querySelector('#paper-scheme canvas')"), "desktop scheme remount");
    await eventually(() => evaluate("getComputedStyle(document.querySelector('.controls-pane')).transform === 'matrix(1, 0, 0, 1, 0, 0)'"), "scheme reopens");
    assert.equal((await overlayState()).selectedTab, "session-tab-scheme");
    await click(".paper-scheme-close");
    await waitPanel("controls");
    assert.equal((await overlayState()).selectedTab, "session-tab-analysis");
    await click('[role="tab"][id^="session-tab-plugin:core-calculator"]');
    await eventually(() => evaluate("!!document.querySelector('.controls-pane .ex-key[data-key=MENU]')"), "desktop calculator");
    await click(controls);
    await eventually(async () => !(await visible(".controls-pane")), "calculator exit");
    // Force the selected plugin tab out of view in the narrowest desktop strip.
    await evaluate("document.querySelector('.question-paper').style.setProperty('--scheme-width', '280px'); document.querySelector('.paper-side-navigation').scrollLeft = 0");
    await click(controls);
    await waitPanel("controls");
    await eventually(async () => {
      assert.deepEqual(await geometry(), original, "reopening Calculator must keep the paper stationary throughout the slide");
      return evaluate("getComputedStyle(document.querySelector('.controls-pane')).transform === 'matrix(1, 0, 0, 1, 0, 0)'");
    }, "calculator reopens");
    await waitForFill("calculator keeps toolbar and bottom bar clear");
    assert.match((await overlayState()).selectedTab, /^session-tab-plugin:core-calculator/);
    assert.equal(await evaluate(`(() => {
      const strip = document.querySelector('.paper-side-navigation');
      const tab = strip.querySelector('[aria-selected=true]').getBoundingClientRect();
      return strip.scrollLeft > 0 && tab.right <= strip.getBoundingClientRect().right + 1;
    })()`), true, "only the overflowing tab strip scrolls to reveal Calculator");
    console.log("PASS desktop marking scheme restoration and stable Calculator reopen");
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
    // Install Android mode and its styles in the new document before React mounts,
    // matching the subject/session-card harness. Start wide to exercise the live
    // 960px transition rather than only mounting an already-narrow paper.
    const mobileCss = (await Promise.all(["mobile.css", "mobile-pdf-controls.css", "mobile-session-panels.css"].map(name => readFile("src/app/renderer/ui/" + name, "utf8")))).join("\n");
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 800, deviceScaleFactor: 1, mobile: true });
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
    await eventually(() => evaluate("document.documentElement?.dataset.mobile === 'true' && !!document.querySelector('.app-frame')"), "mobile shell before paper mount", 20000);
    await evaluate(openSessionByName("Motion paper"));
    await waitPanel("controls");
    await eventually(() => evaluate("!!document.querySelector('.question-pane canvas')"), "wide Android question paint", 30000);
    await waitForFill("wide Android panel overlays full-width paper");
    await click("#session-tab-grading");
    await eventually(() => evaluate("document.querySelector('#session-tab-grading')?.getAttribute('aria-selected') === 'true'"), "wide grading tab");
    await click(rail);
    await eventually(() => evaluate("!document.querySelector('.app-frame').classList.contains('rail-collapsed') && document.querySelector('#app-sidebar').getBoundingClientRect().width > 200"), "wide Android navigation opens beside paper pane");
    await page.send("Emulation.setDeviceMetricsOverride", { width: 959, height: 800, deviceScaleFactor: 1, mobile: true });
    await eventually(() => evaluate("innerWidth === 959 && matchMedia('(max-width: 959px)').matches"), "cross into narrow Android");
    await eventually(async () => {
      const state = await overlayState();
      return state.width === 959 && state.panel === "controls" && !state.drawerOpen && !state.drawerVisible && state.paneVisible && state.backdrops === 1 && state.selectedTab === "session-tab-grading";
    }, "narrow transition keeps Grading and collapses navigation");
    await page.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 800, deviceScaleFactor: 1, mobile: true });
    await eventually(() => evaluate("innerWidth === 360"), "phone viewport");
    assert.deepEqual(await overlayState(), { width: 360, panel: "controls", drawerOpen: false, drawerVisible: false, paneVisible: true, backdrops: 1, selectedTab: "session-tab-grading" });
    // The right pane remains independently dismissible after the transition.
    await touchSwipe(".controls-pane", 145, "input,textarea,select,button,[contenteditable]:not([contenteditable=false]),[role=textbox],[role=slider],[data-gesture-exclude],.floating-audio-orb,.pdf-toolbar,.pdf-writing-toolbar,.answer-sheet-canvas,.scheme-selecting,.scheme-repair,.scheme-resize-handle");
    await waitPanel("none");
    await eventually(() => evaluate("!document.querySelector('.paper-panel-backdrop')"), "right pane reverse swipe closes only paper pane");
    await click(controls);
    await waitPanel("controls");
    await click(".paper-panel-backdrop");
    await waitPanel("none");
    await eventually(() => evaluate("document.querySelector('.app-frame').classList.contains('rail-collapsed')"), "paper backdrop leaves navigation closed");
    // Reopen the opposite surface; its reverse swipe and backdrop must also work.
    await click(rail);
    await eventually(() => evaluate("!document.querySelector('.app-frame').classList.contains('rail-collapsed')"), "phone navigation opens after pane dismissal");
    await touchSwipe(".sidebar-main-nav", -145);
    await eventually(() => evaluate("document.querySelector('.app-frame').classList.contains('rail-collapsed')"), "navigation reverse swipe closes drawer");
    await click(rail);
    await eventually(() => evaluate("!document.querySelector('.app-frame').classList.contains('rail-collapsed')"), "navigation reopens for backdrop dismissal");
    await click(".mobile-drawer-backdrop");
    await eventually(() => evaluate("document.querySelector('.app-frame').classList.contains('rail-collapsed')"), "navigation backdrop closes only drawer");
    console.log("PASS 1100→959→360 overlay exclusivity, retained Grading tab, independent reverse swipes and backdrop dismissal");
    await click(controls);
    await waitPanel("controls");
    const mobileGeometry = await geometry();
    await click('[role="tab"][id^="session-tab-plugin:core-calculator"]');
    await eventually(() => evaluate("!!document.querySelector('.controls-pane .ex-key[data-key=MENU]')"), "calculator tab");
    const press = async (...keys) => {
      for (const key of keys) await click(`.controls-pane .ex-key[data-key="${key}"]`);
    };
    await press("MENU", "◀");
    assert.equal(await evaluate("document.querySelector('.ex-launcher .ex-readout').textContent"), "C:Ratio");
    assert.equal(await evaluate("document.querySelectorAll('.ex-launcher button').length"), 8);
    await click('.ex-launcher button[aria-current=true]');
    await press("1", "3", "=", "8", "=", "1", "2", "=", "=");
    assert.equal(await evaluate("document.querySelector('.ex-results button').textContent"), "X=4.5");
    await press("MENU", "(−)", "2", "2", "1", "=", "2", "=", "3", "=");
    assert.equal(await evaluate("document.querySelector('.ex-coefficients').textContent"), "1x²+2x+3=0");
    await press("=");
    assert.equal(await evaluate("document.querySelector('.ex-solution').ariaLabel"), "x₁=-1+√2i");
    assert.equal(await evaluate("document.querySelector('.ex-solution .ex-radicand').textContent"), "2");
    assert.equal(await evaluate("document.querySelector('.ex-solution .ex-root').nextSibling.textContent"), "i");
    await press("▼");
    assert.equal(await evaluate("document.querySelector('.ex-solution').ariaLabel"), "x₂=-1−√2i");
    await press("MENU", "(−)", "2", "2", "1", "=", "9", "=", "9", "=", "=");
    assert.equal(await evaluate(`(() => {
      const solution = document.querySelector('.ex-solution');
      const [top, bottom] = solution.querySelector('.ex-fraction').children;
      const a = top.getBoundingClientRect(), b = bottom.getBoundingClientRect();
      return solution.ariaLabel === 'x₁=(-9+3√5)/2' && top.querySelector('.ex-radicand').textContent === '5' &&
        bottom.textContent === '2' && a.bottom <= b.top &&
        solution.scrollHeight <= solution.clientHeight && solution.scrollWidth <= solution.clientWidth;
    })()`), true, "the full quadratic numerator fits above the denominator");
    await press("MENU", "1", "SHIFT", "∫", "x", "x²", "▶", "3", "=");
    assert.equal(await evaluate("document.querySelector('.ex-output').textContent"), "6");
    await press("AC", "1", "□/□", "1", "2", "▶", "ALPHA", "CALC", "1", "□/□", "x", "SHIFT", "CALC", "0", "=");
    assert.equal(await evaluate("document.querySelector('.ex-output').textContent"), "12");
    console.log("PASS calculator MENU scrolling, tap selection, ratio, quadratic roots, numerical derivative and reciprocal SOLVE");
    await click("#session-tab-scheme");
    await waitPanel("scheme");
    await eventually(() => evaluate("!!document.querySelector('.controls-pane .scheme-pane canvas')"), "mobile scheme paint", 30000);
    assert.equal(await evaluate(`(() => {
      const pane = document.querySelector('.controls-pane'), close = pane.querySelector('.paper-panel-close');
      return close.getBoundingClientRect().width >= 44 && !pane.querySelector('.mobile-panel-handle-row, .paper-scheme-close') &&
        pane.querySelectorAll('[role=tab]').length === 4 && pane.querySelector('#session-tab-scheme').ariaSelected === 'true';
    })()`), true, "single shared mobile pane with persistent tabs");
    assert.equal(await evaluate("/^\\d+\\/40$/.test(document.querySelector('.scheme-pane .pdf-page-indicator').textContent) && /^\\d+\\/40$/.test(document.querySelector('.question-pane .pdf-page-indicator').textContent)"), true, "compact mobile page indicators");
    await click(".paper-panel-close");
    await waitPanel("none");
    const schemeReleased = () => evaluate("!document.querySelector('.question-paper').dataset.panelGesture && !document.querySelector('#paper-scheme .pdf-viewer')");
    await eventually(schemeReleased, "scheme reader released after closing Calculator → Scheme");
    const checkSchemeDrag = async () => {
      assert.equal(await evaluate("document.querySelector('.question-paper').dataset.panelGesture"), "drag");
      assert.equal((await overlayState()).selectedTab, "session-tab-scheme");
      assert.equal(await evaluate("document.querySelector('.controls-scroll').hidden && !document.querySelector('#paper-scheme').hidden"), true);
    };
    await touchSwipe(".question-pane .pdf-scroll", -145, "", async () => {
      await checkSchemeDrag();
      return "cancel";
    });
    await eventually(schemeReleased, "cancelled peek settled without a scheme reader");
    await waitPanel("none");
    assert.equal((await overlayState()).selectedTab, "session-tab-scheme");
    await touchSwipe(".question-pane .pdf-scroll", -145, "", checkSchemeDrag);
    await waitPanel("scheme");
    await eventually(() => evaluate("!!document.querySelector('#paper-scheme canvas')"), "scheme remount after drag", 30000);
    const schemeReading = () => evaluate(`(() => {
      const scroll = document.querySelector('.scheme-pane .pdf-scroll');
      return [document.querySelector('.scheme-pane select')?.value, scroll?.scrollTop, scroll?.scrollLeft];
    })()`);
    await evaluate(`(() => {
      const zoom = document.querySelector('.scheme-pane select');
      zoom.value = '1.5';
      zoom.dispatchEvent(new Event('change',{bubbles:true}));
      const scroll = document.querySelector('.scheme-pane .pdf-scroll');
      scroll.scrollTop = scroll.querySelector('[data-page="8"]').offsetTop + 38;
      scroll.scrollLeft = 25;
    })()`);
    await touchSwipe(".scheme-pane .pdf-scroll", -190);
    await eventually(async () => (await schemeReading())[2] > 45, "one-finger pan moves the enlarged scheme");
    await waitPanel("scheme");
    await eventually(() => evaluate(`(() => {
      const scroll = document.querySelector('.scheme-pane .pdf-scroll');
      return Math.abs(scroll.scrollWidth - scroll.clientWidth - scroll.scrollLeft) < 2;
    })()`), "horizontal pan stops at the scheme edge");
    const reading = await schemeReading();
    assert.ok(reading[0] === '1.5' && reading[1] > 500 && reading[2] > 0);
    await click("#session-tab-grading");
    await eventually(() => evaluate("!document.querySelector('.scheme-pane .pdf-viewer')"), "scheme released on tab switch");
    await click("#session-tab-scheme");
    await eventually(() => evaluate("!!document.querySelector('.scheme-pane canvas')"), "scheme restored", 30000);
    assert.deepEqual(await schemeReading(), reading, "scheme zoom and position after switching tabs");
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
    assert.equal((await schemeReading())[0], "1.5", "new scheme jump overrides position but retains zoom");
    await evaluate("document.querySelector('.scheme-pane .pdf-scroll').scrollTop += 500");
    const afterJump = await schemeReading();
    await click("#session-tab-analysis");
    await waitPanel("controls");
    await click("#session-tab-scheme");
    await eventually(() => evaluate("!!document.querySelector('.scheme-pane canvas')"), "return after scheme jump");
    assert.deepEqual(await schemeReading(), afterJump, "a previous page jump must not replay");
    await click(".paper-panel-backdrop");
    await waitPanel("none");
    assert.deepEqual(await geometry(), mobileGeometry, "tab changes and dismissal preserve the question PDF");
    assert.equal(await evaluate("document.activeElement.matches('.paper-controls-toggle')"), true, "return focus on dismiss");
    await touchSwipe(".question-pane .pdf-scroll", -145);
    await waitPanel("scheme");
    assert.equal((await overlayState()).selectedTab, "session-tab-scheme");
    await click("#session-tab-analysis");
    await waitPanel("controls");
    await click("#session-panel-analysis .page-map-slot:nth-of-type(1) button[data-page='3']");
    await waitPanel("none");
    await eventually(() => pageAtTop("question", 3), "question page jump");
    // Two consecutive swipes in the same direction switch sides without
    // waiting for the outgoing overlay to finish animating.
    const switchSides = async reduced => {
      await click(controls);
      await waitPanel("controls");
      await touchSwipe(".paper-panel-backdrop", 145);
      await waitPanel("none");
      if (!reduced) assert.equal(await evaluate("document.querySelector('.question-paper').dataset.panelGesture"), "settle");
      await touchSwipe(".question-pane .pdf-scroll", 145);
      await eventually(() => evaluate("!document.querySelector('.app-frame').classList.contains('rail-collapsed') && !document.querySelector('.app-frame').dataset.drawerMotion"), "navigation opens during pane dismissal");
      assert.equal((await overlayState()).backdrops, 1);
      await touchSwipe(".sidebar-main-nav", -145);
      await eventually(() => evaluate("document.querySelector('.app-frame').classList.contains('rail-collapsed')"), "drawer closes");
      if (!reduced) assert.equal(await evaluate("document.querySelector('.app-frame').dataset.drawerMotion"), "settle");
      await touchSwipe(".question-pane .pdf-scroll", -145);
      await waitPanel("controls");
      await eventually(async () => (await overlayState()).backdrops === 1, "only one backdrop after switching sides");
      await click(".paper-panel-close");
      await waitPanel("none");
    };
    await switchSides(true);
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
    await switchSides(false);
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    console.log("PASS rapid swipes in both directions and retained scheme reading position");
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
    // Returning to wide Android restores the two independently usable surfaces.
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 800, deviceScaleFactor: 1, mobile: true });
    await eventually(() => evaluate("innerWidth === 1100 && !!document.querySelector('.page-bar .paper-controls-toggle')"), "return to wide Android");
    await click(".page-bar .paper-controls-toggle");
    await waitPanel("controls");
    await click(rail);
    await eventually(() => evaluate("!document.querySelector('.app-frame').classList.contains('rail-collapsed')"), "wide navigation coexists with controls");
    assert.equal((await overlayState()).backdrops, 0, "wide overlays do not render narrow backdrops");
    await click(scheme);
    await waitPanel("scheme");
    await eventually(() => evaluate("!!document.querySelector('.scheme-pane canvas')"), "wide scheme is mounted", 30000);
    await page.send("Emulation.setDeviceMetricsOverride", { width: 959, height: 600, deviceScaleFactor: 1, mobile: true });
    await eventually(() => evaluate("innerWidth === 959"), "scheme crosses into narrow Android");
    await eventually(async () => {
      const state = await overlayState();
      return state.panel === "scheme" && !state.drawerOpen && !state.drawerVisible && state.paneVisible && state.backdrops === 1 && state.selectedTab === "session-tab-scheme";
    }, "narrow transition retains Scheme and collapses navigation");
    await page.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 800, deviceScaleFactor: 1, mobile: true });
    await eventually(() => evaluate("innerWidth === 360 && document.querySelector('#session-tab-scheme')?.getAttribute('aria-selected') === 'true'"), "Scheme tab remains selected at phone width");
    assert.deepEqual(await overlayState(), { width: 360, panel: "scheme", drawerOpen: false, drawerVisible: false, paneVisible: true, backdrops: 1, selectedTab: "session-tab-scheme" });
    await click(".paper-panel-backdrop");
    await waitPanel("none");
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 800, deviceScaleFactor: 1, mobile: true });
    await eventually(() => evaluate("innerWidth === 1100 && !!document.querySelector('.page-bar .paper-controls-toggle')"), "second return to wide Android");
    await click(".page-bar .paper-controls-toggle");
    await waitPanel("scheme");
    assert.equal((await overlayState()).selectedTab, "session-tab-scheme", "closed scheme survives the phone to tablet transition");
    await click(rail);
    await eventually(() => evaluate("!document.querySelector('.app-frame').classList.contains('rail-collapsed') && getComputedStyle(document.querySelector('.scheme-pane')).visibility === 'visible'"), "wide Android navigation and scheme coexist");
    assert.equal((await overlayState()).backdrops, 0, "wide Scheme and navigation have no narrow backdrops");
    // The wide Android layout also needs a reachable X, without restoring a
    // second DOM button or the bottom-sheet grab handle.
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
    // The other paper has no scheme. Start with the default animation speed
    // and check that crossing the breakpoint retains a lone drawer or pane.
    await evaluate("localStorage.removeItem('yapexam-animation-speed')");
    await page.send("Page.reload");
    await eventually(() => evaluate("!!document.querySelector('.home-page') && document.documentElement.dataset.mobile === 'true'"), "mobile Home");
    await evaluate(openSessionByName("No scheme"));
    await waitPanel("controls");
    await eventually(() => evaluate("!!document.querySelector('.question-pane canvas')"), "question-only paper");
    const size = async width => {
      await page.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: true });
      await eventually(() => evaluate(`innerWidth === ${width} && !!document.querySelector('.paper-panel-header') === ${width < 960}`), "updated layout at " + width);
    };
    await size(960);
    await size(959);
    assert.equal(await evaluate("document.querySelectorAll('.paper-panel-header [role=tab]').length===3 && !document.querySelector('#session-tab-scheme')"), true);
    assert.equal((await overlayState()).selectedTab, "session-tab-analysis");
    await click(".paper-panel-close");
    await waitPanel("none");
    await size(960);
    await click(rail);
    await eventually(() => evaluate("!document.querySelector('.app-frame').classList.contains('rail-collapsed')"), "wide navigation alone");
    await size(959);
    await size(360);
    const alone = await overlayState();
    assert.ok(alone.drawerVisible && !alone.paneVisible && alone.backdrops === 1, JSON.stringify(alone));
    await click(".mobile-drawer-backdrop");
    await eventually(() => evaluate("document.querySelector('.app-frame').classList.contains('rail-collapsed')"), "dismiss lone navigation");
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
    await switchSides(false);
    console.log("PASS default-speed cross-drawer swipes, missing scheme, lone navigation and Analysis through resize");
    assert.equal(await readFile(blocked, "utf8"), "", "no external network attempts");
    console.log("PASS Fill defaults, right-panel overlay without PDF resize, scroll stability, rapid toggles, reduced motion, scheme teardown, zero network attempts");
  } finally { page.close(); }
});
