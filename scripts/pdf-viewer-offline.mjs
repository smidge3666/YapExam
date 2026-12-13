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
  const metricPanes = [".question-pane", ".scheme-pane"];
  const waitMetrics = async (enabled, phase) => {
    await eventually(() => evaluate(`(${JSON.stringify(metricPanes)}).every(pane => {
      const viewer = document.querySelector(pane + ' .pdf-viewer');
      const metrics = viewer?.querySelector('.pdf-debug-metrics');
      return !!viewer && (${enabled} ? !!metrics && /^[1-9][0-9]* canvases$/.test(metrics.textContent) : !metrics);
    })`), phase + " toolbar metrics in both mounted viewers", 30000);
    await eventually(() => evaluate("window.viewerProbe.nonzero.question > 0 && window.viewerProbe.nonzero.scheme > 0"), phase + " nonzero metrics events from both viewers", 30000).catch(async error => { console.error("Metrics timeout", phase, await evaluate("JSON.stringify(window.viewerProbe)")); throw error; });
  };
  // Scrolling can land on an already-live canvas; unchanged counters are
  // intentionally deduplicated by the controller. Change the real zoom control
  // after resetting the probe, so each slot must do new render/cache work.
  async function exerciseMetrics(pane, slot, n, zoom) {
    await visit(pane, n);
    const before = await evaluate(`(() => {
      const select = document.querySelector('${pane} .pdf-toolbar select');
      const before = window.viewerProbe.nonzero.${slot};
      if (Number(select.value) === ${zoom}) throw Error("Metrics fixture must change zoom");
      select.value = String(${zoom});
      select.dispatchEvent(new Event('change', {bubbles:true}));
      return before;
    })()`);
    await eventually(() => evaluate(`window.viewerProbe.nonzero.${slot} > ${before}`),
      slot + " nonzero metrics after zoom change", 30000).catch(async error => {
        console.error("Metrics timeout", slot, await evaluate("JSON.stringify(window.viewerProbe)"));
        throw error;
      });
    assert.ok((await sample(pane, n)).ink > 10, slot + " rendered content after zoom change");
  }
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
      window.viewerProbe = { maxCanvases: 0, maxPixels: 0, loadingSeen: false, stalePaints: 0, nonzero: {question: 0, scheme: 0} };
      window.addEventListener('pdf-viewer-metrics', ({detail}) => {
        const p = window.viewerProbe;
        p.maxCanvases = Math.max(p.maxCanvases, detail.liveCanvases);
        p.maxPixels = Math.max(p.maxPixels, detail.livePixels);
        p.stalePaints = Math.max(p.stalePaints, detail.stalePaints);
        const slot = detail.documentKey.split('/').at(-1);
        if (Object.hasOwn(p.nonzero, slot) && detail.liveCanvases > 0 && detail.livePixels > 0) p.nonzero[slot]++;
      });
      new MutationObserver(() => { if (document.querySelector('.pdf-loading-document[role=status]')) window.viewerProbe.loadingSeen = true; }).observe(document.body, {childList:true, subtree:true});
    })()`);
    const q = await open(paperName + " question", ".question-pane", questionPages, () => evaluate(openSessionByName(paperName)));
    const q2 = await visit(".question-pane", 2);
    if (all) for (let n = 3; n < questionPages; n++) assert.ok((await visit(".question-pane", n)).ink > 10, "question page " + n + " rendered no source content");
    const q28 = await visit(".question-pane", questionPages);
    const questionGeometry = () => evaluate(`(() => {
      const pane = document.querySelector('.question-pane'), scroll = pane.querySelector('.pdf-scroll'), paper = pane.querySelector('.pdf-page');
      return { width: pane.clientWidth, pageWidth: paper.clientWidth, pageHeight: paper.clientHeight, scrollTop: scroll.scrollTop, scrollLeft: scroll.scrollLeft };
    })()`);
    const beforeScheme = await questionGeometry();
    const s = await open(paperName + " scheme", ".scheme-pane", schemePages, () => evaluate("document.querySelector('.paper-scheme-toggle, .pdf-pane-actions button').click()"));
    if (!baseline) {
      assert.deepEqual(await questionGeometry(), beforeScheme, "overlay must not resize or reposition question paper");
      assert.equal(await evaluate("getComputedStyle(document.querySelector('.scheme-pane')).position === 'absolute' && !!document.querySelector('.scheme-pane[data-open=true] .paper-scheme-close')"), true);
    }
    const s2 = await visit(".scheme-pane", 2);
    if (all) for (let n = 3; n < schemePages; n++) assert.ok((await visit(".scheme-pane", n)).ink > 10, "scheme page " + n + " rendered no source content");
    const s20 = await visit(".scheme-pane", schemePages);
    if (!baseline) {
      for (const [name, pixels] of Object.entries({q,q2,q28,s,s2,s20})) assert.ok(pixels.ink > 10, name + " rendered no source content");
      await waitMetrics(false, "default OFF");
      await evaluate(`(() => { const select = document.querySelector('.scheme-pane .pdf-toolbar select'); select.value = '2'; select.dispatchEvent(new Event('change', {bubbles:true})); })()`);
      await eventually(() => evaluate(`${canvas('.scheme-pane',schemePages)}?.width > ${s20.width} * 1.5`), "scheme 200% replacement bitmap", 30000);
      assert.ok((await sample(".scheme-pane",schemePages)).ink > 10, "zoomed scheme retains content");
      assert.equal(await evaluate("document.querySelectorAll('.pdf-loading-document').length"), 0, "loading status clears after open");
      assert.equal(await evaluate("document.querySelectorAll('.pdf-error-summary').length"), 0, "no page render errors");
    }
    if (!baseline) {
      await eventually(() => evaluate(`document.querySelectorAll('.page-map-slot').length === 2 && document.querySelectorAll('.page-map-cell').length === ${questionPages + schemePages}`), "physical page map for both PDFs");
      assert.equal(await evaluate("document.querySelectorAll('.page-map-cell[data-status=pending]').length"), questionPages + schemePages, "unanalysed pages must not be falsely marked scanned");
      assert.equal(await evaluate("Array.from(document.querySelectorAll('.page-map-cell')).every(c => !c.textContent.trim() && c.title && c.getAttribute('aria-label') && c.clientWidth <= 14) && !!document.querySelector('.page-map-legend')"), true, "small, unnumbered tiles with tooltips and a status legend");
      // The inspector and scheme now share one overlay area. Configure the
      // filter with the inspector active, then reopen the scheme to verify it.
      await evaluate("document.querySelector('.paper-controls-toggle').click()");
      await eventually(() => evaluate("!document.querySelector('.scheme-pane') && !document.querySelector('#paper-controls').inert"), "return to paper controls");
      await evaluate("document.querySelector('.pdf-filter-disclosure summary').click()");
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
            filter.open && log.open && document.querySelectorAll('.pdf-filter-disclosure').length === 1 &&
            document.querySelectorAll('.agent-log-panel').length === 1 && document.querySelectorAll('.analysis-page-map').length === 1;
        })()`), true, "shared disclosures stay mounted and expanded across tabs");
      }
      await evaluate("document.querySelector('.agent-log-panel summary').click(); delete window.viewerProbe.disclosures");
      console.log("PASS shared filter and agent log retain disclosure state across Analysis/Grading");
      await evaluate("document.querySelector('.pdf-display-filter input[type=checkbox]').click()");
      await eventually(() => evaluate("Array.from(document.querySelectorAll('.question-pane canvas')).length > 0 && Array.from(document.querySelectorAll('.question-pane canvas')).every(c => getComputedStyle(c).filter.includes('invert(1)'))"), "question inversion");
      await evaluate(`(() => { const range = [...document.querySelectorAll('.pdf-display-filter input[type=range]')].at(-1);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(range,'65');
        range.dispatchEvent(new Event('input',{bubbles:true})); range.dispatchEvent(new Event('change',{bubbles:true})); })()`);
      await evaluate("document.querySelector('.paper-scheme-toggle').click()");
      await eventually(() => evaluate("!!document.querySelector('.scheme-pane canvas') && Array.from(document.querySelectorAll('.pdf-viewer canvas')).every(c => getComputedStyle(c).filter.includes('invert(1)') && getComputedStyle(c).filter.includes('contrast(0.65)'))"), "filter applied to both paper viewers");
      assert.ok((await sample(".scheme-pane",1)).ink > 10, "display filter must not modify canvas pixels");
      await evaluate("document.querySelector('.paper-scheme-close').click()");
      await eventually(() => evaluate("!document.querySelector('.scheme-pane')"), "close scheme overlay");
      assert.deepEqual(await questionGeometry(), beforeScheme, "close scheme must leave question scroll and geometry unchanged");
      assert.equal(await evaluate("document.querySelector('.pdf-display-filter input[type=checkbox]').checked"), true, "filter survives overlay switching");
      await evaluate("document.querySelector('.paper-controls-toggle').click()");
      await eventually(() => evaluate("document.querySelector('#paper-controls').inert && getComputedStyle(document.querySelector('#paper-controls')).visibility === 'hidden'"), "collapse paper controls");
      assert.deepEqual(await questionGeometry(), beforeScheme, "controls collapse must leave question geometry unchanged");
      await evaluate("document.querySelector('.paper-controls-toggle').click()");
      await eventually(() => evaluate("!document.querySelector('#paper-controls').inert"), "restore paper controls");
      await evaluate("document.querySelector('.pdf-display-filter input[type=checkbox]').click()");
      await evaluate("document.querySelector('.page-map-slot .page-map-cell[data-page=\"2\"]')?.click()");
      await eventually(() => evaluate("document.querySelector('.question-pane .pdf-page-indicator')?.textContent.includes('2')"), "page-map navigation");
      console.log("PASS page map, raw-pixel-safe inversion and right rail collapse");
      // With both viewers mounted, exercise the actual Debug checkbox.
      // Trigger fresh counter changes independently of toolbar presentation.
      await evaluate("document.querySelector('.paper-scheme-toggle').click()");
      await eventually(() => evaluate("!!document.querySelector('.scheme-pane canvas')"), "scheme reopened for metrics toggle", 30000);
      await setMetrics(true);
      await exerciseMetrics(".question-pane", "question", questionPages, 1.25);
      await exerciseMetrics(".scheme-pane", "scheme", schemePages, 1.25);
      await waitMetrics(true, "ON");
      await setMetrics(false);
      await exerciseMetrics(".question-pane", "question", 2, 0.75);
      await exerciseMetrics(".scheme-pane", "scheme", 2, 0.75);
      await waitMetrics(false, "OFF again");
      console.log("PASS both viewer toolbars OFF/ON/OFF with independent nonzero events and rendered content in every state");
    }
    console.log(paperName + " page counts and sampled scroll access:", await count(".question-pane"), await count(".scheme-pane"));
    const digital = await open("Digital control", ".question-pane", 40, () => evaluate(openSessionByName("Digital control")));
    assert.ok(digital.ink > 10, "digital control rendered no content");
    if (!baseline) {
      await evaluate("document.querySelector('.page-bar-actions button.secondary-button').click()");
      await eventually(() => evaluate("!document.querySelector('.question-paper-page')"), "close digital session");
      await evaluate("document.querySelector('button[title=Settings]').click()");
      await eventually(() => evaluate("!!document.querySelector('.settings-window[role=dialog] .page-map-settings')"), "floating settings and page map colors");
      assert.equal(await evaluate("document.querySelector('.settings-nav').getAttribute('aria-orientation') === 'vertical' && document.querySelector('.app-shell').inert"), true);
      assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.settings-nav button')).map(b=>b.firstChild.textContent)"), ["General","Appearance","Models","Providers","Agents","Schemas","Debug"]);
      await evaluate("[...document.querySelectorAll('.settings-nav button')].find(b=>b.textContent==='Agents').click()");
      await eventually(() => evaluate("JSON.stringify([...document.querySelectorAll('.schema-list-item')].map(b=>b.textContent.trim()).sort()) === JSON.stringify(['formatter.md','grader.md','vision.md'])"), "agent filename list");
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
    assert.equal(await readFile(blocked,"utf8"), "", "network attempted");
    console.log("PASS offline viewer checks (zero network attempts)");
  } finally { page.close(); }
});
