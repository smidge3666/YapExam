// Pre-analysis viewer regression: real N9 scans and a digital control. No model calls.
// Usage: node scripts/pdf-viewer-offline.mjs [--baseline|--all] [--synthetic] (after npm run build)
import assert from "node:assert/strict";
import { mkdir, copyFile, writeFile, readFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { connectTestPage, eventually, freePort, openSessionByName, withTestElectron } from "./test-electron.mjs";
const baseline = process.argv.includes("--baseline");
const all = process.argv.includes("--all");
// Keep the original real N9 test as the default. The explicit synthetic mode
// exercises the viewer contract when the original local-only PDFs are unavailable.
const synthetic = process.argv.includes("--synthetic");
const paperName = synthetic ? "Synthetic scan pair" : "N9 Biology";
const questionPages = synthetic ? 40 : 28;
const schemePages = synthetic ? 40 : 20;
const pair = synthetic ? ["fixtures/40-scan.pdf", "fixtures/40-text.pdf"] : [
  "paper-pdfs/SOALAN TRIAL BIOLOGI K2 N9 2026 ES.pdf",
  "paper-pdfs/SKEMA TRIAL BIOLOGI K1&K2 N9 2026 ES.pdf",
];
async function seed(profile, id, name, sources) {
  const subjectId = id.repeat(32), sessionId = (Number(id)+1).toString().repeat(32);
  const dir = join(profile, "subjects", subjectId, "sessions", sessionId);
  await mkdir(dir, { recursive: true });
  const pdfs = await Promise.all(sources.map(async (source, index) => {
    const fileName = index ? "scheme.pdf" : "question.pdf";
    await copyFile(source, join(dir, fileName));
    return { fileName, bytes: (await stat(source)).size, sha256: createHash("sha256").update(await readFile(source)).digest("hex") };
  }));
  await writeFile(join(profile, "subjects", subjectId, "subject.json"), JSON.stringify({
    version: 1, id: subjectId, name, createdAt: new Date().toISOString(),
    settings: { schemaId: null, customModels: [], roleOverrides: {} }, sessionCount: 1,
  }));
  await writeFile(join(dir, "session.json"), JSON.stringify({
    version: 1, id: sessionId, subjectId, name, createdAt: new Date().toISOString(),
    questionPdf: pdfs[0], schemePdf: pdfs[1] ?? null, pairing: "unknown", pairingNote: null,
  }));
}
await withTestElectron("yapexam-viewer-offline-", async (profile, launch) => {
  await seed(profile, "1", paperName, pair);
  await seed(profile, "3", "Digital control", ["fixtures/40-text.pdf"]);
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
  const evaluate = page.evaluate;
  const count = pane => evaluate(`document.querySelectorAll('${pane} .pdf-page').length`);
  const canvas = (pane, n) => `document.querySelector('${pane} .pdf-page[data-page="${n}"] canvas')`;
  const sample = async (pane, n) => {
    const expr = canvas(pane, n);
    await eventually(() => evaluate(`Boolean(${expr}?.width > 1)`), pane + " page " + n, 30000);
    return evaluate(`(() => {
      const c = ${expr}, small = document.createElement('canvas');
      small.width = 120; small.height = 170;
      const ctx = small.getContext('2d'); ctx.drawImage(c, 0, 0, 120, 170);
      const d = ctx.getImageData(0, 0, 120, 170).data;
      let ink = 0; for(let i=0;i<d.length;i+=4) if(d[i+3]>0 && Math.min(d[i],d[i+1],d[i+2])<230) ink++;
      return { ink, width: c.width, height: c.height };
    })()`);
  };
  async function open(name, pane, expected, trigger) {
    const start = performance.now();
    await trigger();
    await eventually(async () => (await count(pane)) === expected, name + " page count", 30000);
    const layoutMs = Math.round(performance.now()-start);
    const first = await sample(pane, 1);
    console.log(JSON.stringify({ name, pages: expected, layoutMs, firstPaintMs: Math.round(performance.now()-start), first }));
    return first;
  }
  async function visit(pane, n) {
    const start = performance.now();
    await evaluate(`document.querySelector('${pane} .pdf-page[data-page="${n}"]').scrollIntoView({block:'start'})`);
    const result = await sample(pane,n);
    console.log(JSON.stringify({pane, n, paintMs: Math.round(performance.now()-start), ...result}));
    return result;
  }
  // Revisiting a retained canvas need not change any controller counters.
  // Pick a page without a mounted canvas, preferably far from the live set,
  // and scroll to it in the same renderer task (before preloading can race us).
  async function visitFresh(pane, phase) {
    const start = performance.now();
    const target = await evaluate(`(() => {
      const root = document.querySelector('${pane}');
      const scroll = root.querySelector('.pdf-scroll');
      const pages = [...scroll.querySelectorAll('.pdf-page')];
      const live = pages.filter(p => p.querySelector('canvas')).map(p => Number(p.dataset.page));
      const distance = p => live.length ? Math.min(...live.map(n => Math.abs(n - Number(p.dataset.page)))) : 0;
      const candidates = pages.filter(p => !p.querySelector('canvas')).sort((a, b) => distance(b) - distance(a));
      const next = candidates[0];
      if (!next) return null;
      const slot = '${pane}' === '.question-pane' ? 'question' : 'scheme';
      const before = window.viewerProbe.last[slot];
      const n = Number(next.dataset.page);
      scroll.scrollTop = next.offsetTop + (next.offsetHeight - scroll.clientHeight) / 2;
      return { n, live, work: (before?.renderedPages ?? 0) + (before?.cacheDecodes ?? 0) };
    })()`);
    assert.ok(target, phase + " " + pane + " has an unmounted page");
    assert.ok(!target.live.includes(target.n), "fresh target must not be live before scrolling");
    const result = await sample(pane, target.n);
    const slot = pane === ".question-pane" ? "question" : "scheme";
    // Require actual rendering or cache decoding, not just unrelated activity
    // or an already-live canvas. Keep the per-phase nonzero event gate too.
    await eventually(() => evaluate(`(() => {
      const last = window.viewerProbe.last['${slot}'];
      return !!last && last.liveCanvases > 0 && last.livePixels > 0 &&
        last.renderedPages + last.cacheDecodes > ${target.work};
    })()`), phase + " " + slot + " fresh render or cache decode", 30000);
    console.log(JSON.stringify({ phase, pane, n: target.n, previouslyLive: target.live, paintMs: Math.round(performance.now()-start), ...result }));
    return result;
  }
  const metricPanes = [".question-pane", ".scheme-pane"];
  const waitMetrics = async (enabled, phase) => {
    await eventually(() => evaluate(`(${JSON.stringify(metricPanes)}).every(pane => {
      const viewer = document.querySelector(pane + ' .pdf-viewer');
      const metrics = viewer?.querySelector('.pdf-debug-metrics');
      return !!viewer && (${enabled} ? !!metrics && /^[1-9][0-9]* canvases$/.test(metrics.textContent) : !metrics);
    })`), phase + " toolbar metrics in both mounted viewers", 30000);
    try {
      await eventually(() => evaluate("window.viewerProbe.nonzero.question > 0 && window.viewerProbe.nonzero.scheme > 0"), phase + " nonzero metrics events from both viewers", 30000);
    } finally {
      console.log(phase + " metrics events:", JSON.stringify(await evaluate("window.viewerProbe.nonzero")));
    }
  };
  async function setMetrics(enabled) {
    if (await evaluate("document.querySelector('.sidebar-clip').inert")) {
      await evaluate("document.querySelector('.sidebar-toggle').click()");
      await eventually(() => evaluate("!document.querySelector('.sidebar-clip').inert"), "navigation available for Debug settings");
    }
    await evaluate("document.querySelector('button[title=Settings]').click()");
    await eventually(() => evaluate("!!document.querySelector('.settings-nav')"), "session settings");
    await evaluate("[...document.querySelectorAll('.settings-nav button')].find(b=>b.textContent==='Debug').click()");
    await eventually(() => evaluate("!!document.querySelector('[data-testid=debug-pdf-metrics]')"), "Debug PDF metrics preference");
    assert.equal(await evaluate("document.querySelector('[data-testid=debug-pdf-metrics]').checked"), !enabled, "PDF metrics preference before toggle");
    await evaluate("document.querySelector('[data-testid=debug-pdf-metrics]').click()");
    assert.equal(await evaluate("document.querySelector('[data-testid=debug-pdf-metrics]').checked"), enabled);
    await evaluate("document.querySelector('button[title=\"Close settings\"]').click()");
    await eventually(() => evaluate("!document.querySelector('.settings-window') && !document.querySelector('.app-shell').inert"), "close Debug settings");
    assert.equal(await evaluate("document.querySelectorAll('.question-pane .pdf-viewer, .scheme-pane .pdf-viewer').length"), 2, "Debug settings must preserve both mounted viewers");
    assert.equal(await evaluate("localStorage.getItem('yapexam-pdf-metrics')"), String(enabled));
    await evaluate("window.viewerProbe.nonzero = {question: 0, scheme: 0}");
  }
  try {
    await eventually(() => evaluate("!!document.querySelector('.session-entry-name')"), "session list", 20000);
    await evaluate(`(() => {
      window.viewerProbe = { maxCanvases: 0, maxPixels: 0, loadingSeen: false, stalePaints: 0, nonzero: {question: 0, scheme: 0}, last: {} };
      window.addEventListener('pdf-viewer-metrics', ({detail}) => {
        const p = window.viewerProbe;
        p.maxCanvases = Math.max(p.maxCanvases, detail.liveCanvases);
        p.maxPixels = Math.max(p.maxPixels, detail.livePixels);
        p.stalePaints = Math.max(p.stalePaints, detail.stalePaints);
        const slot = detail.documentKey.split('/').at(-1);
        if (Object.hasOwn(p.nonzero, slot)) {
          p.last[slot] = detail;
          if (detail.liveCanvases > 0 && detail.livePixels > 0) p.nonzero[slot]++;
        }
      });
      new MutationObserver(() => { if (document.querySelector('.pdf-loading-document[role=status]')) window.viewerProbe.loadingSeen = true; }).observe(document.body, {childList:true, subtree:true});
    })()`);
    const q = await open(paperName + " question", ".question-pane", questionPages, () => evaluate(openSessionByName(paperName)));
    if (!baseline) {
      const wheelZoom = await evaluate(`(() => {
        const pane = document.querySelector('.question-pane .pdf-viewer');
        const select = pane.querySelector('select');
        const scroll = pane.querySelector('.pdf-scroll');
        const page = scroll.querySelector('.pdf-page');
        const original = select.value;
        const set = value => { select.value = value; select.dispatchEvent(new Event('change', { bubbles: true })); };
        const option50 = [...select.options].some(option => option.value === '0.5' && option.textContent === '50%');
        set('1.25');
        const rect = page.getBoundingClientRect(), viewport = scroll.getBoundingClientRect();
        const x = viewport.left + viewport.width * 0.55, y = viewport.top + viewport.height * 0.45;
        const pageX = (x - rect.left) / rect.width, pageY = (y - rect.top) / rect.height;
        const wheel = (target, ctrlKey, deltaY) => target.dispatchEvent(new WheelEvent('wheel', {
          bubbles: true, cancelable: true, ctrlKey, deltaY, clientX: x, clientY: y
        }));
        const normal = wheel(page, false, 100);
        const outside = wheel(pane.querySelector('.pdf-toolbar'), true, -100);
        const handled = !wheel(page, true, -100);
        const after = page.getBoundingClientRect();
        const xDrift = Math.abs(after.left + after.width * pageX - x);
        const yDrift = Math.abs(after.top + after.height * pageY - y);
        const increments = after.width / rect.width;
        for (let i = 0; i < 20; i++) wheel(page, true, -100);
        const max = page.clientWidth;
        for (let i = 0; i < 25; i++) wheel(page, true, 100);
        const min = page.clientWidth;
        const stillHandledAtMin = !wheel(page, true, 100);
        set('1');
        const fill = page.clientWidth;
        set('0.5');
        const preset50 = page.clientWidth;
        set(original);
        scroll.scrollTop = 0;
        return { option50, normal, outside, handled, xDrift, yDrift, increments, max, min, fill, preset50, stillHandledAtMin };
      })()`);
      assert.equal(wheelZoom.option50 && wheelZoom.normal && wheelZoom.outside && wheelZoom.handled && wheelZoom.stillHandledAtMin, true);
      assert.ok(Math.abs(wheelZoom.increments - 1.35 / 1.25) < 0.01, JSON.stringify(wheelZoom));
      assert.ok(wheelZoom.xDrift <= 2 && wheelZoom.yDrift <= 2, JSON.stringify(wheelZoom));
      assert.ok(Math.abs(wheelZoom.max - 2 * wheelZoom.fill) < 2 && Math.abs(wheelZoom.min - 0.5 * wheelZoom.fill) < 2 && wheelZoom.preset50 === wheelZoom.min, JSON.stringify(wheelZoom));
      console.log("PASS desktop Ctrl+wheel is local to the PDF, cursor-anchored and bounded; 50% preset and Fill");
    }
    const q2 = await visit(".question-pane", 2);
    if (all) for (let n = 3; n < questionPages; n++) assert.ok((await visit(".question-pane", n)).ink > 10, "question page " + n + " rendered no source content");
    const q28 = await visit(".question-pane", questionPages);
    const questionGeometry = () => evaluate(`(() => {
      const pane = document.querySelector('.question-pane'), scroll = pane.querySelector('.pdf-scroll'), paper = pane.querySelector('.pdf-page');
      return { width: pane.clientWidth, pageWidth: paper.clientWidth, pageHeight: paper.clientHeight, scrollTop: scroll.scrollTop, scrollLeft: scroll.scrollLeft };
    })()`);
    let beforeScheme = await questionGeometry();
    const s = await open(paperName + " scheme", ".scheme-pane", schemePages, () => evaluate("document.querySelector('.paper-scheme-toggle, .pdf-pane-actions button').click()"));
    if (!baseline) {
      assert.deepEqual(await questionGeometry(), beforeScheme, "overlay must not resize or reposition question paper");
      assert.equal(await evaluate("!!document.querySelector('#paper-controls > #paper-scheme[role=tabpanel]') && !!document.querySelector('.scheme-pane[data-open=true] .pdf-toolbar .paper-scheme-close') && !document.querySelector('.scheme-panel-navigation')"), true);
    }
    if (!baseline) {
      for (const [width,height] of [[800,600],[1024,540],[1440,900],[1920,1080]]) {
        await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
        await new Promise(resolve => setTimeout(resolve, 250));
        for (const pane of [".question-pane", ".scheme-pane"]) {
          const state = await evaluate(`(async () => {
            const root = document.querySelector('${pane} .pdf-viewer');
            const select = root.querySelector('select'), rect = select.getBoundingClientRect();
            const scroll = root.querySelector('.pdf-scroll'), stack = scroll.querySelector('.pdf-page-stack');
            const [first, second] = stack.querySelectorAll('.pdf-page');
            const original = select.value;
            const set = value => { select.value=value; select.dispatchEvent(new Event('change',{bubbles:true})); };
            const wheel = (target, x, y, deltaY) => target.dispatchEvent(new WheelEvent("wheel", {bubbles:true,cancelable:true,ctrlKey:true,clientX:x,clientY:y,deltaY}));
            const visible = rect.top >= 0 && rect.bottom <= innerHeight && select.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2));
            const presets = [...select.options].map(o=>o.textContent);
            set("1.25");
            const view = scroll.getBoundingClientRect();
            wheel(first,view.left+60,view.top+60,-100);
            await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
            const label = select.selectedOptions[0]?.textContent;
            set("1.5");
            scroll.scrollLeft=0;
            scroll.scrollTop = first.offsetTop + first.offsetHeight - view.height*.45;
            const old = first.getBoundingClientRect();
            const y = (old.bottom+second.getBoundingClientRect().top)/2;
            const x = old.left+old.width*.18;
            const target = document.elementFromPoint(x,y);
            const handled = target === stack && !wheel(target,x,y,-100);
            const next=first.getBoundingClientRect();
            const drift=Math.abs(next.left+next.width*.18-x);
            const started=performance.now();
            for(let i=0;i<100;i++) wheel(stack,x,y,-.5);
            const burstMs=performance.now()-started;
            const slot = root.closest(".question-pane") ? "question" : "scheme";
            const before = window.viewerProbe.last[slot];
            for(let i=0;i<12;i++) {
              await new Promise(requestAnimationFrame);
              wheel(stack,x,y,-10);
            }
            await new Promise(r=>setTimeout(r,200));
            const after = window.viewerProbe.last[slot];
            set(original);
            scroll.scrollTop=0;
            return {visible,presets,handled,drift,burstMs,label, cancelled:after.cancelledRenders-before.cancelledRenders,
              renders:after.renderedPages-before.renderedPages, target:target?.className};
          })()`);
          assert.ok(state.visible && state.label === "135%" && state.presets.includes("50%") && state.presets.includes("Fill") && state.handled && state.drift <= 2,
            JSON.stringify({width,height,pane,...state}));
          console.log("PASS Ctrl+wheel near page gap and toolbar in " + pane, JSON.stringify({width,height,burstMs:state.burstMs,cancelled:state.cancelled,renders:state.renders}));
        }
      }
      await page.send("Emulation.clearDeviceMetricsOverride");
      await new Promise(resolve => setTimeout(resolve, 250));
      beforeScheme = await questionGeometry();
    }
    const s2 = await visit(".scheme-pane", 2);
    if (!baseline) {
      // The synthetic scheme has tiny pages; the existing viewer defines the
      // current page by the point one third down the scroll viewport.
      await eventually(() => evaluate(`(() => {
        const pane = document.querySelector('.scheme-pane'), scroll = pane.querySelector('.pdf-scroll');
        const center = scroll.scrollTop + scroll.clientHeight / 3;
        const current = [...scroll.querySelectorAll('.pdf-page')].filter(p => p.offsetTop <= center).at(-1)?.dataset.page ?? "1";
        return Number(current) > 1 && pane.querySelector('.pdf-page-indicator')?.textContent === current + '/${schemePages}';
      })()`), "compact scheme page indicator");
      assert.equal(await evaluate("document.querySelector('.scheme-pane .paper-scheme-close').textContent"), "×");
    }
    if (all) for (let n = 3; n < schemePages; n++) assert.ok((await visit(".scheme-pane", n)).ink > 10, "scheme page " + n + " rendered no source content");
    const s20 = await visit(".scheme-pane", schemePages);
    if (!baseline) {
      for (const [name, pixels] of Object.entries({q,q2,q28,s,s2,s20})) assert.ok(pixels.ink > 10, name + " rendered no source content");
      await waitMetrics(false, "default OFF");
      await evaluate(`(() => { const select = document.querySelector('.scheme-pane .pdf-toolbar select'); select.value = '2'; select.dispatchEvent(new Event('change', {bubbles:true})); })()`);
      await visit(".scheme-pane", schemePages);
      await eventually(() => evaluate(`${canvas('.scheme-pane',schemePages)}?.width > ${s20.width} * 1.5`), "scheme 200% replacement bitmap", 30000);
      assert.ok((await sample(".scheme-pane",schemePages)).ink > 10, "zoomed scheme retains content");
      assert.equal(await evaluate("document.querySelectorAll('.pdf-loading-document').length"), 0, "loading status clears after open");
      assert.equal(await evaluate("document.querySelectorAll('.pdf-error-summary').length"), 0, "no page render errors");
    }
    if (!baseline) {
      await eventually(() => evaluate(`document.querySelectorAll('.page-map-slot').length === 2 && document.querySelectorAll('.page-map-cell').length === ${questionPages + schemePages}`), "physical page map for both PDFs");
      assert.equal(await evaluate("document.querySelectorAll('.page-map-cell[data-status=pending]').length"), questionPages + schemePages, "unanalysed pages must not be falsely marked scanned");
      assert.equal(await evaluate("Array.from(document.querySelectorAll('.page-map-cell')).every(c => !c.textContent.trim() && c.title && c.getAttribute('aria-label') && c.clientWidth <= 14) && !document.querySelector('.page-map-legend')"), true, "small, unnumbered tiles with individual status tooltips");
      // The inspector and scheme now share one overlay area. Configure the
      // filter with the inspector active, then reopen the scheme to verify it.
      await evaluate("document.querySelector('#session-tab-analysis').click()");
      await eventually(() => evaluate("!document.querySelector('.scheme-pane') && !document.querySelector('#paper-controls').inert"), "return to paper controls");
      assert.equal(await evaluate("document.querySelector('.pdf-filter-disclosure').open"), true);
      await eventually(() => evaluate("!!document.querySelector('.agent-log-panel')"), "shared log mounted");
      await evaluate(`(() => {
        const filter = document.querySelector('.pdf-filter-disclosure'), log = document.querySelector('.agent-log-panel');
        if (!log.open) log.querySelector('summary').click();
        window.viewerProbe.disclosures = {filter, log};
      })()`);
      for (const tab of ["grading", "analysis"]) {
        await evaluate(`document.querySelector('#session-tab-${tab}').click()`);
        await eventually(() => evaluate(`document.querySelector('#session-tab-${tab}').getAttribute('aria-selected') === 'true'`), tab + " selected");
        assert.equal(await evaluate(`(() => {
          const filter = document.querySelector('.pdf-filter-disclosure'), log = document.querySelector('.agent-log-panel');
          return filter === window.viewerProbe.disclosures.filter && log === window.viewerProbe.disclosures.log &&
            filter.checkVisibility() === ${tab === "analysis"} && filter.open && log.open && document.querySelectorAll('.pdf-filter-disclosure').length === 1 &&
            document.querySelectorAll('.agent-log-panel').length === 1 && document.querySelectorAll('.analysis-page-map').length === ${tab === "analysis" ? 1 : 0};
        })()`), true, "shared disclosures stay mounted and expanded across tabs");
      }
      await evaluate("document.querySelector('.agent-log-panel summary').click(); delete window.viewerProbe.disclosures");
      console.log("PASS Analysis-only filter and shared agent log retain disclosure state across tabs");
      await evaluate("document.querySelector('.pdf-display-filter input[type=checkbox]').click()");
      await eventually(() => evaluate("Array.from(document.querySelectorAll('.question-pane canvas')).length > 0 && Array.from(document.querySelectorAll('.question-pane canvas')).every(c => getComputedStyle(c).filter.includes('invert(1)'))"), "question inversion");
      await evaluate(`(() => { const range = [...document.querySelectorAll('.pdf-display-filter input[type=range]')].at(-1);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(range,'65');
        range.dispatchEvent(new Event('input',{bubbles:true})); range.dispatchEvent(new Event('change',{bubbles:true})); })()`);
      await evaluate("document.querySelector('.paper-scheme-toggle').click()");
      await eventually(() => evaluate("!!document.querySelector('.scheme-pane canvas') && Array.from(document.querySelectorAll('.pdf-viewer canvas')).every(c => getComputedStyle(c).filter.includes('invert(1)') && getComputedStyle(c).filter.includes('contrast(0.65)'))"), "filter applied to both paper viewers");
      assert.ok((await visit(".scheme-pane",1)).ink > 10, "display filter must not modify canvas pixels");
      await evaluate("document.querySelector('.paper-scheme-close').click()");
      await eventually(() => evaluate("!document.querySelector('.scheme-pane')"), "close scheme overlay");
      assert.deepEqual(await questionGeometry(), beforeScheme, "close scheme must leave question scroll and geometry unchanged");
      assert.equal(await evaluate("document.querySelector('.pdf-display-filter input[type=checkbox]').checked"), true, "filter survives overlay switching");
      await evaluate("document.querySelector('.paper-controls-toggle').click()");
      await eventually(() => evaluate("document.querySelector('#paper-controls').inert && getComputedStyle(document.querySelector('#paper-controls')).visibility === 'hidden'"), "collapse paper controls");
      assert.deepEqual(await questionGeometry(), beforeScheme, "controls collapse must leave question geometry unchanged");
      await evaluate("document.querySelector('.paper-controls-toggle').click()");
      await eventually(() => evaluate("!document.querySelector('#paper-controls').inert"), "restore paper controls");
      assert.deepEqual(await questionGeometry(), beforeScheme, "controls restore must leave question geometry unchanged");
      await evaluate("document.querySelector('.pdf-display-filter input[type=checkbox]').click()");
      await evaluate("document.querySelector('.page-map-slot .page-map-cell[data-page=\"2\"]')?.click()");
      await eventually(() => evaluate("document.querySelector('.question-pane .pdf-page-indicator')?.textContent === '2/' + document.querySelectorAll('.question-pane .pdf-page').length"), "page-map navigation");
      console.log("PASS page map, raw-pixel-safe inversion and right rail collapse");
      // With both viewers mounted, exercise the actual Debug checkbox.
      // Trigger fresh counter changes independently of toolbar presentation.
      await evaluate("document.querySelector('.paper-scheme-toggle').click()");
      await eventually(() => evaluate("!!document.querySelector('.scheme-pane canvas')"), "scheme reopened for metrics toggle", 30000);
      await setMetrics(true);
      assert.ok((await visitFresh(".question-pane", "ON")).ink > 10, "question content with metrics ON");
      assert.ok((await visitFresh(".scheme-pane", "ON")).ink > 10, "scheme content with metrics ON");
      await waitMetrics(true, "ON");
      await setMetrics(false);
      assert.ok((await visitFresh(".question-pane", "OFF again")).ink > 10, "question content with metrics OFF again");
      assert.ok((await visitFresh(".scheme-pane", "OFF again")).ink > 10, "scheme content with metrics OFF again");
      await waitMetrics(false, "OFF again");
      console.log("PASS both viewer toolbars OFF/ON/OFF with independent nonzero events and rendered content in every state");
    }
    console.log(paperName + " page counts and sampled scroll access:", await count(".question-pane"), await count(".scheme-pane"));
    const digital = await open("Digital control", ".question-pane", 40, async () => {
      await evaluate(openSessionByName("Digital control"));
      await eventually(() => evaluate("document.querySelector('.question-paper-page h1')?.textContent === 'Digital control'"), "digital session selected");
    });
    assert.ok(digital.ink > 10, "digital control rendered no content");
    if (!baseline) {
      await evaluate("document.querySelector('.page-bar-actions button.secondary-button').click()");
      await eventually(() => evaluate("!document.querySelector('.question-paper-page')"), "close digital session");
      await evaluate("document.querySelector('button[title=Settings]').click()");
      await eventually(() => evaluate("!!document.querySelector('.settings-window[role=dialog] .page-map-settings')"), "floating settings and page map colors");
      assert.equal(await evaluate("document.querySelector('.settings-nav').getAttribute('aria-orientation') === 'vertical' && document.querySelector('.app-shell').inert"), true);
      assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.settings-nav button')).map(b=>b.firstChild.textContent)"), ["General","Appearance","Models","Providers","Agents","Schemas","Plugins","Debug"]);
      await evaluate("[...document.querySelectorAll('.settings-nav button')].find(b=>b.textContent==='Agents').click()");
      await eventually(() => evaluate("JSON.stringify([...document.querySelectorAll('.schema-list-item')].map(b=>b.textContent.trim()).sort()) === JSON.stringify(['cardmaker.md','formatter.md','grader.md','vision.md'])"), "agent filename list");
      assert.equal(await evaluate("Array.from(document.querySelectorAll('.schema-list-item')).every(b=>b.textContent.trim().endsWith('.md') && !b.querySelector('small'))"), true);
      await evaluate("document.querySelector('button[title=\"Close settings\"]').click()");
      await eventually(() => evaluate("!document.querySelector('.settings-window') && !document.querySelector('.app-shell').inert"), "close settings without blocking shell");
      console.log("PASS floating settings, color preferences and filename-only agents");
    }
    const probe = await evaluate("window.viewerProbe");
    assert.ok(probe.maxCanvases <= 8 && probe.maxPixels <= 32_000_000, "viewer canvas budget exceeded");
    assert.equal(probe.stalePaints, 0);
    if (!baseline) assert.equal(probe.loadingSeen, true, "loading feedback never appeared");
    console.log("Viewer metrics:", JSON.stringify(probe));
    if (!baseline) {
      const css = (await Promise.all(["mobile.css","mobile-pdf-controls.css","mobile-session-panels.css"].map(f=>readFile("src/app/renderer/ui/"+f,"utf8")))).join("\n");
      await page.send("Page.enable");
      await page.send("Emulation.setTouchEmulationEnabled", {enabled:true});
      await page.send("Page.addScriptToEvaluateOnNewDocument",{source:`
        document.addEventListener("readystatechange",()=>{
          if(document.readyState!=="interactive")return;
          document.documentElement.dataset.mobile="true";
          const s=document.createElement("style");s.textContent=${JSON.stringify(css)};document.head.append(s);
        });`});
      for(const [width,height] of [[320,568],[360,640],[640,360],[844,390],[960,600],[1024,768]]) {
        await page.send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:true});
        await page.send("Page.reload");
        await open("Mobile Zoom", ".question-pane", 40, () => evaluate(openSessionByName("Digital control")));
        await evaluate("document.querySelector('.paper-panel-close')?.click()");
        await new Promise(resolve=>setTimeout(resolve,400));
        const geometry = await evaluate(`(()=>{
          const root=document.querySelector('.question-pane .pdf-viewer');
          const scroll=root.querySelector('.pdf-scroll'), r=scroll.getBoundingClientRect();
          return { preset:[...root.querySelectorAll('select option')].some(o=>o.textContent==='50%'),
            x:Math.round(r.left+r.width*.44), y:Math.round(r.top+r.height*.4),
            width:root.querySelector('.pdf-page').clientWidth };
        })()`);
        assert.equal(geometry.preset,false);
        const a={x:geometry.x-25,y:geometry.y,id:1},b={x:geometry.x+25,y:geometry.y,id:2};
        await page.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[a,b]});
        await page.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{...a,x:a.x-18},{...b,x:b.x+18}]});
        await page.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
        await eventually(()=>evaluate(`document.querySelector('.question-pane .pdf-page').clientWidth>${geometry.width}`),"mobile pinch at "+width+"×"+height);
        console.log("PASS Android renderer has pinch and no desktop 50% preset at "+width+"×"+height);
      }
    }
    assert.equal(await readFile(blocked,"utf8"), "", "network attempted");
    console.log("PASS offline viewer checks (zero network attempts)");
  } finally { page.close(); }
});
