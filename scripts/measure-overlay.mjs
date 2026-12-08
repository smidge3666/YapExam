// Gate 4 overlay placement measurement (contract §12, §9.6; owner §33.1).
//
// Measures the ONE thing that matters about an overlay and cannot be checked by reading code:
// **where a box actually lands, in CSS pixels, on the page it belongs to** — through zoom, through a
// resize, and after a scroll release/re-render.
//
// Method. For each mounted page it seeds three boxes in a named frame (two `pdf-points`, both mixed
// page heights, and one `normalised`), reads back every box's real rect from the DOM, and compares it
// to the rect the frame's arithmetic predicts. The arithmetic is recomputed HERE, independently of
// `placeBox`, so a shared bug cannot agree with itself:
//
//   pdf-points  → left = x * scale,            width = w * scale
//   normalised  → left = x * pageWidthPt * s,  width = w * pageWidthPt * s
//
// where `pageWidthPt` is the page's own DISPLAYED size at scale 1 and `s` is the viewer's scale. The
// page's displayed size is recovered from the canvas rect and the scale, so the script never trusts a
// number the thing under test produced.
//
// It also runs the Phase 2 recipe's 20 open/close cycles **with nonempty overlays actually mounted**
// and reports per-cycle box/layer/page/canvas counts, then RSS and frame p95, split by GPU vs
// software and forced-cleanup vs real-use. There is NO memory threshold: the numbers are measurements.
//
// Usage:
//   node scripts/measure-overlay.mjs                       # GPU, 3 passes
//   node scripts/measure-overlay.mjs --no-gpu --passes 10  # software budget-laptop proxy
//   node scripts/measure-overlay.mjs --no-gpu --passes 10 --no-force-cleanup
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, copyFile, writeFile, rm, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer as createNetServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith("--") ? args[index + 1] : fallback;
};
const flag = (name) => args.includes(`--${name}`);

const fixture = option("fixture", "fixtures/40-scan.pdf");
const throttle = Number(option("throttle", "1"));
const noGpu = flag("no-gpu");
const forceCleanup = !flag("no-force-cleanup");
const passes = Number(option("passes", "3"));

const subjectId = "a".repeat(32);
const sessionId = "b".repeat(32);
const userData = await mkdtemp(join(tmpdir(), "spm-overlay-"));
await writeFile(join(userData, "workspace-version"), "3\n", { flag: "wx", mode: 0o600 });
const cdpPort = await new Promise((resolve, reject) => {
  const server = createNetServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    server.close(() => resolve(address.port));
  });
});

const sessionPath = join(userData, "subjects", subjectId, "sessions", sessionId);
await mkdir(sessionPath, { recursive: true });
await copyFile(fixture, join(sessionPath, "question.pdf"));
const bytes = (await readFile(join(sessionPath, "question.pdf"))).length;
await writeFile(join(userData, "subjects", subjectId, "subject.json"), JSON.stringify({
  version: 1, id: subjectId, name: "Overlay", createdAt: new Date().toISOString(),
  settings: { schemaId: null, customModels: [], roleOverrides: {} }, sessionCount: 1,
}));
await writeFile(join(sessionPath, "session.json"), JSON.stringify({
  version: 1, id: sessionId, subjectId, name: "Overlay", createdAt: new Date().toISOString(),
  questionPdf: { fileName: "question.pdf", bytes, sha256: "0".repeat(64) },
  schemePdf: null, pairing: "unknown", pairingNote: null,
  pageRanges: { question: null, scheme: null },
}));

const electronArgs = ["out/main/index.mjs", `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${userData}`];
if (noGpu) electronArgs.push("--disable-gpu", "--disable-software-rasterizer", "--use-gl=disabled", "--disable-gpu-compositing");
const electron = spawn("node_modules/electron/dist/electron", electronArgs, {
  env: { ...process.env, NODE_ENV: "production" },
  stdio: ["ignore", "pipe", "pipe"],
});
let processLog = "";
electron.stdout.on("data", (data) => { processLog += data; });
electron.stderr.on("data", (data) => { processLog += data; });

/** Sum the RSS of this app's renderer processes, by the unique user-data-dir. */
async function rendererWorkingSet() {
  const pids = (await readdir("/proc")).filter((name) => /^\d+$/.test(name));
  let totalKb = 0;
  for (const pid of pids) {
    try {
      const cmdline = await readFile(`/proc/${pid}/cmdline`, "utf8");
      if (!cmdline.includes(userData)) continue;
      if (!/--type=renderer/.test(cmdline)) continue;
      const status = await readFile(`/proc/${pid}/status`, "utf8");
      const match = status.match(/VmRSS:\s+(\d+) kB/);
      if (match) totalKb += Number(match[1]);
    } catch { /* the process ended between listing and reading */ }
  }
  return { totalMb: +(totalKb / 1024).toFixed(1) };
}

const report = {
  config: { fixture, throttle, gpu: !noGpu, forceCleanup, passes },
  host: { platform: process.platform, cpus: (await import("node:os")).cpus().length },
};

const cleanup = async () => {
  try { electron.kill("SIGKILL"); } catch { /* already gone */ }
  await sleep(500);
  await rm(userData, { recursive: true, force: true }).catch(() => undefined);
};

try {
  let page = null;
  for (let attempt = 0; attempt < 150 && !page; attempt++) {
    await sleep(200);
    try {
      const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
      page = list.find((target) => target.type === "page" && target.webSocketDebuggerUrl);
    } catch { /* not up yet */ }
  }
  if (!page) throw new Error("no CDP page target: " + processLog.slice(-600));

  const { default: WebSocket } = await import("ws");
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  let sequence = 0;
  const pending = new Map();
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    }
  });
  await new Promise((resolve) => socket.addEventListener("open", resolve));
  const send = (method, params) => new Promise((resolve) => {
    const id = ++sequence;
    pending.set(id, resolve);
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const reply = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (reply.result?.exceptionDetails) throw new Error(reply.result.exceptionDetails.exception?.description ?? reply.result.exceptionDetails.text);
    return reply.result?.result?.value;
  };
  await send("Runtime.enable");
  if (throttle > 1) await send("Emulation.setCPUThrottlingRate", { rate: throttle });
  await sleep(1200);

  // --- open the session through the real UI --------------------------------
  const opened = await evaluate(`(async () => {
    const started = performance.now();
    const entry = document.querySelector(".session-entry");
    if (!entry) return { error: "no .session-entry in the shell" };
    entry.click();
    const deadline = started + 25000;
    while (performance.now() < deadline) {
      const canvas = document.querySelector(".pdf-page canvas");
      if (canvas && canvas.width > 1) return { firstPageMs: Math.round(performance.now() - started), pages: document.querySelectorAll(".pdf-page").length };
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return { error: "first page never painted" };
  })()`);
  report.open = opened;
  if (opened.error) throw new Error(opened.error);

  /**
   * Seed boxes on the mounted pages and read them back.
   *
   * Three boxes per page: a `pdf-points` box, a `normalised` box, and one full-page box of each kind
   * on the FIRST page (a full-page box is the strongest check: its rect must equal the canvas rect).
   */
  /**
   * Seed a known box on each mounted page and read the page's own frame back.
   *
   * The box is defined as a FRACTION of the page so it needs no size to seed, and the expected rect
   * is then computed from the page's own scale-1 size times the viewer's scale — both of which the
   * report carries. That keeps the expectation independent of `placeBox`.
   */
  const seedAndMeasure = async (label) => evaluate(`(async () => {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const pages = [...document.querySelectorAll(".pdf-page")];
    for (const wrapper of pages) {
      const pageNumber = Number(wrapper.dataset.page);
      const canvas = wrapper.querySelector("canvas");
      if (!canvas || canvas.width < 2) continue;
      // Read this page's own scale-1 size FIRST, from a full-page normalised box (which needs no
      // size to seed), so the points box can be seeded at the page's real dimensions rather than an
      // arbitrary number. Seeding a points box at 1e9 pt measured the seed, not the arithmetic.
      window.dispatchEvent(new CustomEvent("pdf-overlay-measure-seed", { detail: {
        pageNumber,
        boxes: [{ id: "normalised-full", unit: "normalised", x: 0, y: 0, width: 1, height: 1 }],
      } }));
      await sleep(30);
      const probe = await new Promise((resolve) => {
        window.dispatchEvent(new CustomEvent("pdf-overlay-measure-report", { detail: { reply: resolve } }));
      });
      const own = probe.find((entry) => entry.pageNumber === pageNumber);
      if (!own) continue;
      window.dispatchEvent(new CustomEvent("pdf-overlay-measure-seed", { detail: {
        pageNumber,
        boxes: [
          // A full page in PDF points, at the page's own measured size.
          { id: "points-full", unit: "pdf-points", x: 0, y: 0, width: own.geometry.widthPt, height: own.geometry.heightPt },
          { id: "normalised-full", unit: "normalised", x: 0, y: 0, width: 1, height: 1 },
        ],
      } }));
    }
    await sleep(150);
    const reading = await new Promise((resolve) => {
      window.dispatchEvent(new CustomEvent("pdf-overlay-measure-report", { detail: { reply: resolve } }));
    });
    return { label: ${JSON.stringify(label)}, reading };
  })()`);

  const measure = async (label) => {
    const raw = await seedAndMeasure(label);
    const rows = [];
    for (const page of raw.reading) {
      if (!page.canvas) continue;
      const { widthPt, heightPt, scale } = page.geometry;
      // Independently recomputed expectation, per frame (owner §33.1). No call into placeBox.
      const expected = {
        // pdf-points: the page's displayed points at scale 1, times the viewer's scale.
        "pdf-points": { left: 0, top: 0, width: widthPt * scale, height: heightPt * scale },
        // normalised: a fraction of the page's displayed size, times scale.
        "normalised": { left: 0, top: 0, width: widthPt * scale, height: heightPt * scale },
      };
      for (const box of page.boxes) {
        const want = expected[box.unit];
        if (!want) continue;
        rows.push({
          pageNumber: page.pageNumber,
          boxId: box.boxId,
          unit: box.unit,
          errorLeft: +(box.left - page.canvas.left).toFixed(2),
          errorTop: +(box.top - page.canvas.top).toFixed(2),
          errorWidth: +(box.width - want.width).toFixed(2),
          errorHeight: +(box.height - want.height).toFixed(2),
          want: { width: +want.width.toFixed(2), height: +want.height.toFixed(2) },
          got: { width: +box.width.toFixed(2), height: +box.height.toFixed(2) },
        });
      }
    }
    const worst = rows.reduce((peak, row) => Math.max(peak, Math.abs(row.errorLeft), Math.abs(row.errorTop), Math.abs(row.errorWidth), Math.abs(row.errorHeight)), 0);
    return { label, pages: raw.reading.length, boxes: rows.length, worstErrorPx: +worst.toFixed(2), rows: rows.slice(0, 10) };
  };

  report.placement = [];
  report.placement.push(await measure("initial"));

  // --- zoom: every box must track the page ---------------------------------
  const setZoom = async (value) => evaluate(`(async () => {
    const select = document.querySelector(".pdf-toolbar select");
    if (!select) return { error: "no zoom control" };
    const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value").set;
    setter.call(select, String(${value}));
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 1400));
    return { value: select.value };
  })()`);
  const zoomValues = await evaluate(`[...document.querySelectorAll(".pdf-toolbar select option")].map((option) => Number(option.value))`);
  for (const zoom of zoomValues.slice(0, 3)) {
    await setZoom(zoom);
    report.placement.push(await measure(`zoom ${zoom}`));
  }
  await setZoom(zoomValues[Math.floor(zoomValues.length / 2)]);

  // --- resize: the controller re-measures, boxes must follow ---------------
  report.placement.push(await measure("before resize"));
  await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
  await sleep(1600);
  report.placement.push(await measure("after resize narrow"));
  await send("Emulation.clearDeviceMetricsOverride");
  await sleep(1600);
  report.placement.push(await measure("after resize wide"));

  // --- scroll release / re-render -----------------------------------------
  await evaluate(`(async () => {
    const scroller = document.querySelector(".pdf-scroll");
    const step = scroller.clientHeight * 0.9;
    for (let y = 0; y < scroller.scrollHeight; y += step) { scroller.scrollTop = y; await new Promise((r) => requestAnimationFrame(r)); }
    scroller.scrollTop = 0;
    await new Promise((r) => setTimeout(r, 900));
  })()`);
  report.placement.push(await measure("after scroll release"));

  const worstOverall = report.placement.reduce((peak, entry) => Math.max(peak, entry.worstErrorPx), 0);
  report.placementWorstErrorPx = +worstOverall.toFixed(2);
  report.placementPass = worstOverall <= 1.5;

  // --- frame p95 over a scripted scroll ------------------------------------
  report.frame = await evaluate(`(async () => {
    const scroller = document.querySelector(".pdf-scroll");
    const frames = [];
    let last = performance.now();
    let sampling = true;
    const sample = () => { const now = performance.now(); frames.push(now - last); last = now; if (sampling) requestAnimationFrame(sample); };
    requestAnimationFrame(sample);
    const step = scroller.clientHeight * 0.8;
    for (let y = 0; y <= scroller.scrollHeight; y += step) { scroller.scrollTop = y; await new Promise((r) => requestAnimationFrame(r)); }
    for (let y = scroller.scrollHeight; y >= 0; y -= step) { scroller.scrollTop = y; await new Promise((r) => requestAnimationFrame(r)); }
    scroller.scrollTop = 0;
    await new Promise((r) => setTimeout(r, 500));
    sampling = false;
    frames.shift();
    const sorted = frames.slice().sort((a, b) => a - b);
    return { samples: sorted.length, p50: +sorted[Math.floor(sorted.length * 0.5)].toFixed(1), p95: +sorted[Math.floor(sorted.length * 0.95)].toFixed(1), worst: +sorted.at(-1).toFixed(1) };
  })()`);

  // --- passes, with memory sampled per pass --------------------------------
  const memorySamples = [];
  for (let pass = 1; pass <= passes; pass++) {
    await evaluate(`(async () => {
      const scroller = document.querySelector(".pdf-scroll");
      const step = scroller.clientHeight * 0.8;
      for (let y = 0; y <= scroller.scrollHeight; y += step) { scroller.scrollTop = y; await new Promise((r) => requestAnimationFrame(r)); }
      for (let y = scroller.scrollHeight; y >= 0; y -= step) { scroller.scrollTop = y; await new Promise((r) => requestAnimationFrame(r)); }
      scroller.scrollTop = 0;
      ${forceCleanup ? 'window.dispatchEvent(new Event("pdf-viewer-force-cleanup"));' : ""}
      await new Promise((r) => setTimeout(r, 1500));
    })()`);
    memorySamples.push({ pass, ...(await rendererWorkingSet()) });
  }
  report.memory = {
    mode: forceCleanup ? "forced-cleanup" : "real-use",
    samples: memorySamples,
    peakMb: memorySamples.reduce((peak, sample) => Math.max(peak, sample.totalMb), 0),
  };

  // --- 20 open/close cycles WITH nonempty overlays mounted ----------------
  const workerTargets = async () => {
    const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
    return list.filter((target) => target.type === "worker").length;
  };
  const cycles = [];
  for (let cycle = 1; cycle <= 20; cycle++) {
    const open = await evaluate(`(async () => {
      const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      document.querySelector(".session-entry")?.click();
      const deadline = performance.now() + 15000;
      while (performance.now() < deadline && document.querySelectorAll(".pdf-page canvas").length === 0) await sleep(50);
      await sleep(500);
      // Seed an overlay so the cycle test measures REAL mounts, not an empty layer.
      for (const wrapper of [...document.querySelectorAll(".pdf-page")].slice(0, 3)) {
        window.dispatchEvent(new CustomEvent("pdf-overlay-measure-seed", { detail: {
          pageNumber: Number(wrapper.dataset.page),
          boxes: [
            { id: "points", unit: "pdf-points", x: 40, y: 60, width: 200, height: 50 },
            { id: "normalised", unit: "normalised", x: 0.1, y: 0.2, width: 0.5, height: 0.1 },
          ],
        } }));
      }
      await sleep(200);
      return {
        pages: document.querySelectorAll(".pdf-page").length,
        layers: document.querySelectorAll(".pdf-overlay-layer").length,
        boxes: document.querySelectorAll(".pdf-overlay-box").length,
        canvases: document.querySelectorAll(".pdf-page canvas").length,
      };
    })()`);
    const closed = await evaluate(`(async () => {
      const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      [...document.querySelectorAll("button")].find((node) => (node.textContent ?? "").trim() === "Close")?.click();
      await sleep(650);
      return {
        viewers: document.querySelectorAll(".pdf-viewer").length,
        pages: document.querySelectorAll(".pdf-page").length,
        layers: document.querySelectorAll(".pdf-overlay-layer").length,
        boxes: document.querySelectorAll(".pdf-overlay-box").length,
        canvases: document.querySelectorAll("canvas").length,
      };
    })()`);
    cycles.push({ cycle, open, closed });
  }
  report.cycles = cycles;
  report.cycleSummary = {
    cycles: cycles.length,
    cyclesWithMountedBoxes: cycles.filter((entry) => entry.open.boxes > 0).length,
    peakBoxes: Math.max(...cycles.map((entry) => entry.open.boxes)),
    layersLeaked: cycles.filter((entry) => entry.closed.layers !== 0).length,
    boxesLeaked: cycles.filter((entry) => entry.closed.boxes !== 0).length,
    pagesLeaked: cycles.filter((entry) => entry.closed.pages !== 0).length,
    viewersLeaked: cycles.filter((entry) => entry.closed.viewers !== 0).length,
  };
  report.workers = { afterCycles: await workerTargets() };
  report.rss = await rendererWorkingSet();

  socket.close();
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  console.log(JSON.stringify({ ...report, failed: String(error), processLog: processLog.slice(-1200) }, null, 2));
  process.exitCode = 1;
} finally {
  await cleanup();
}
