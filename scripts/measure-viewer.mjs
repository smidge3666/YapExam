// Gate 3/5 measurement harness (spec §8, §23 Phase 2).
//
// Drives the real app over CDP with a generated 40-page fixture and reports
// numbers instead of adjectives:
//   - live canvases sampled every animation frame (must never exceed the cap)
//   - cancelled renders (must be > 0 on jump/fling)
//   - stale paints (must be 0)
//   - renderer working set at pass 1 vs pass 3 (growth must stay <= 10%)
//   - frame-time p95, time to first page
//
// Runs with optional 4x CPU throttling (CDP) and optional GPU disabling, which
// is the budget-laptop proxy. No application code is added for measurement
// beyond the existing counters.
//
// Usage:
//   node scripts/measure-viewer.mjs [--fixture fixtures/40-scan.pdf] [--throttle 4] [--no-gpu]
import { readFile, readdir } from "node:fs/promises";
import { withTestElectron, eventually } from "./test-electron.mjs";
import { seedPdfSubject, withPage } from "./smoke/harness.mjs";
import { setTimeout as sleep } from "node:timers/promises";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith("--") ? args[index + 1] : fallback;
};
const flag = (name) => args.includes(`--${name}`);
const fixture = option("fixture", "fixtures/40-text.pdf");
const throttle = Number(option("throttle", "1"));
const noGpu = flag("no-gpu");
const forceCleanup = !flag("no-force-cleanup");
const passes = Number(option("passes", "3"));

const subjectId = "a".repeat(32);
const sessionId = "b".repeat(32);
// Optional scheme fixture for the two-viewer memory run.
const schemeFixture = args.includes("--scheme-fixture") ? args[args.indexOf("--scheme-fixture") + 1] : null;
const withScheme = Boolean(schemeFixture);
const flags = noGpu ? ["--disable-gpu", "--disable-software-rasterizer", "--use-gl=disabled", "--disable-gpu-compositing"] : [];

/** Renderer working set from the OS (Linux): sum RSS of Chromium renderer procs. */
async function rendererWorkingSet(userData) {
  const pids = (await readdir("/proc")).filter((name) => /^\d+$/.test(name));
  let total = 0;
  const matched = [];
  for (const pid of pids) {
    try {
      const cmdline = await readFile(`/proc/${pid}/cmdline`, "utf8");
      if (!cmdline.includes(userData)) continue;
      const type = /--type=([a-z-]+)/.exec(cmdline)?.[1] ?? "browser";
      // "Renderer working set" means the renderer process family: the page's
      // renderer plus its dedicated PDF worker process. The browser process is
      // reported separately and is not part of the number under test.
      if (type !== "renderer") continue;
      const status = await readFile(`/proc/${pid}/status`, "utf8");
      const rss = Number(status.match(/VmRSS:\s+(\d+) kB/)?.[1] ?? 0);
      total += rss;
      matched.push({ pid: Number(pid), rssMb: +(rss / 1024).toFixed(1), worker: cmdline.includes("--no-sandbox") ? undefined : undefined });
    } catch {}
  }
  return { totalMb: +(total / 1024).toFixed(1), processes: matched };
}

const report = { fixture, schemeFixture, throttle, gpu: noGpu ? "disabled" : "enabled", passes };

try {
  await withTestElectron("spm-measure-", async (userData, launch) => {
    await seedPdfSubject(userData, subjectId, "Measure", [
      { id: sessionId, name: "Measure", question: fixture, scheme: schemeFixture },
    ]);
    // Long scroll runs synchronize memory sampling between passes.
    await withPage(launch, page => measure(userData, page), { flags, commandTimeout: 180_000 });
  });
} catch (error) {
  console.log(JSON.stringify({ ...report, failed: String(error) }, null, 2));
  process.exitCode = 1;
}

async function measure(userData, { send, evaluate }) {
  await send("Performance.enable").catch(() => undefined);
  if (throttle > 1) await send("Emulation.setCPUThrottlingRate", { rate: throttle });
  await eventually(() => evaluate("!!document.querySelector('.session-entry')"), "session list");

  // --- open the session through the real UI -----------------------------
  const opened = await evaluate(`(async () => {
    const started = performance.now();
    const click = (text, filter) => [...document.querySelectorAll("button")].find((button) => (button.textContent?.includes(text) || button.getAttribute("aria-label")?.includes(text)) && (!filter || filter(button)));
    const entry = document.querySelector(".session-entry");
    if (!entry) return { error: "no .session-entry in the shell", buttons: document.querySelectorAll("button").length };
    entry.click();
    const deadline = started + 20000;
    let firstPageMs = null;
    while (performance.now() < deadline) {
      const canvas = document.querySelector(".pdf-page canvas");
      if (canvas && canvas.width > 1) {
        const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, Math.min(canvas.height, 40)).data;
        let painted = 0;
        for (let index = 3; index < data.length; index += 4 * 31) if (data[index] > 0) painted += 1;
        if (painted > 5) { firstPageMs = Math.round(performance.now() - started); break; }
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return { firstPageMs, pages: document.querySelectorAll(".pdf-page").length, scrollHeight: document.querySelector(".pdf-scroll")?.scrollHeight ?? 0 };
  })()`);
  report.open = opened;
  if (withScheme) {
    await evaluate(`document.querySelector("#session-tab-scheme").click()`);
    await eventually(() => evaluate("!!document.querySelector('.scheme-pane canvas')"), "marking scheme canvas");
    report.scheme = await evaluate(`({
      viewers: document.querySelectorAll(".pdf-viewer").length,
      canvases: document.querySelectorAll("canvas").length
    })`);
  }

  // --- per-frame sampling + scripted scroll ------------------------------
  const runPromise = evaluate(`(async () => {
    const scroller = document.querySelector(".pdf-scroll");
    const frames = [];
    const liveSamples = [];
    const stalePaints = [];
    let lastFrame = performance.now();
    let sampling = true;
    const metrics = [];
    window.addEventListener("pdf-viewer-metrics", (event) => metrics.push(event.detail));
    const sample = () => {
      const now = performance.now();
      frames.push(now - lastFrame);
      lastFrame = now;
      const canvases = [...document.querySelectorAll(".pdf-page canvas")];
      let live = 0;
      let pixels = 0;
      for (const canvas of canvases) {
        if (canvas.width > 1 && canvas.height > 1) {
          live += 1;
          pixels += canvas.width * canvas.height;
          // A stale paint is a canvas whose page is far outside the viewport.
          // getBoundingClientRect is used because offsetTop is relative to the
          // nearest positioned ancestor, not to the scroll container.
          const wrapper = canvas.closest(".pdf-page");
          const rect = wrapper.getBoundingClientRect();
          const view = scroller.getBoundingClientRect();
          if (rect.bottom < view.top - 3000 || rect.top > view.bottom + 3000) stalePaints.push(Number(wrapper.dataset.page));
        }
      }
      liveSamples.push({ live, pixels });
      if (sampling) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);

    const settle = async (ms) => { const end = performance.now() + ms; while (performance.now() < end) await new Promise((r) => setTimeout(r, 16)); };
    const pass = async () => {
      const step = scroller.clientHeight * 0.8;
      for (let y = 0; y <= scroller.scrollHeight; y += step) { scroller.scrollTop = y; await new Promise((r) => requestAnimationFrame(r)); }
      scroller.scrollTop = scroller.scrollHeight;
      await settle(700);
      for (let y = scroller.scrollHeight; y >= 0; y -= step) { scroller.scrollTop = y; await new Promise((r) => requestAnimationFrame(r)); }
      scroller.scrollTop = 0;
      await settle(700);
    };

    const pageTop = (number) => document.querySelector('.pdf-page[data-page="' + number + '"]')?.offsetTop ?? 0;
    const total = document.querySelectorAll(".pdf-page").length;

    window.__measureCheckpoints = [];
    const passMemory = [];
    for (let index = 0; index < ${passes}; index++) {
      await pass();
      window.__measurePass = index + 1;
      passMemory.push({ pass: index + 1, live: liveSamples.at(-1)?.live ?? 0 });
      if (${forceCleanup}) {
        // Force PDF.js document cache cleanup at a quiescent pass boundary. The
        // host acknowledges only after taking the exact RSS sample for this pass.
        window.dispatchEvent(new Event("pdf-viewer-force-cleanup"));
        if (window.gc) window.gc();
        await settle(1500);
        window.__measurePassReady = index + 1;
        while ((window.__measurePassAck ?? 0) < index + 1) await settle(50);
      } else {
        // Real-use: allow idle time for any automatic cleanup, but do not force
        // a document cleanup event between passes.
        await settle(1800);
      }
    }

    // Instant jump 1 -> last -> 1 while renders are in flight. Settling first
    // would make the jump a no-op for cancellation, which is the whole point.
    scroller.scrollTop = 0;
    for (let index = 0; index < 6; index++) { scroller.scrollTop += 240; await new Promise((r) => requestAnimationFrame(r)); }
    const beforeJump = metrics.at(-1)?.cancelledRenders ?? 0;
    scroller.scrollTop = pageTop(total);
    await new Promise((r) => requestAnimationFrame(r));
    scroller.scrollTop = pageTop(1);
    await settle(600);
    const afterJump = metrics.at(-1)?.cancelledRenders ?? 0;

    // Fling: many large jumps in consecutive frames, starting mid-render.
    for (let index = 0; index < 4; index++) { scroller.scrollTop += 200; await new Promise((r) => requestAnimationFrame(r)); }
    const beforeFling = metrics.at(-1)?.cancelledRenders ?? 0;
    for (let index = 0; index < 30; index++) {
      scroller.scrollTop = pageTop(1 + Math.floor(Math.random() * total));
      await new Promise((r) => requestAnimationFrame(r));
    }
    await settle(900);
    const afterFling = metrics.at(-1)?.cancelledRenders ?? 0;

    sampling = false;
    await new Promise((r) => setTimeout(r, 120));

    const sorted = [...frames].sort((a, b) => a - b);
    const pct = (value) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * value))] ?? 0;
    return {
      frameCount: frames.length,
      p50: +pct(0.5).toFixed(1),
      p95: +pct(0.95).toFixed(1),
      p99: +pct(0.99).toFixed(1),
      worst: +(sorted.at(-1) ?? 0).toFixed(1),
      maxLiveCanvases: Math.max(...liveSamples.map((sample) => sample.live)),
      maxLivePixels: Math.max(...liveSamples.map((sample) => sample.pixels)),
      stalePaints: metrics.at(-1)?.stalePaints ?? 0,
      stalePaintHeuristicSamples: stalePaints.length,
      cancelledJump: afterJump - beforeJump,
      cancelledFling: afterFling - beforeFling,
      cancelledTotal: metrics.at(-1)?.cancelledRenders ?? 0,
      renderedPages: metrics.at(-1)?.renderedPages ?? 0,
      pageErrors: metrics.at(-1)?.pageErrors ?? 0,
      passMemory,
    };
  })()`);
  const memorySamples = [];
  let runDone = false;
  const runResult = runPromise.then((value) => { runDone = true; return value; });
  let lastPass = 0;
  while (!runDone) {
    const ready = await evaluate("window.__measurePassReady ?? 0").catch(() => 0);
    const current = await evaluate("window.__measurePass ?? 0").catch(() => 0);
    if (forceCleanup) {
      if (ready > lastPass) {
        const memory = await rendererWorkingSet(userData);
        memorySamples.push({ pass: ready, ...memory });
        lastPass = ready;
        await evaluate(`window.__measurePassAck = ${ready}`);
      }
    } else {
      const memory = await rendererWorkingSet(userData);
      memorySamples.push({ pass: current, ...memory });
    }
    await sleep(forceCleanup ? 80 : 180);
  }
  const run = await runResult;
  report.scroll = run;
  report.memorySamples = memorySamples;
  report.memoryPeak = memorySamples.reduce((peak, sample) => Math.max(peak, sample.totalMb), 0);
  report.memoryByPass = memorySamples;
  report.memoryAfterPass1 = memorySamples.find((sample) => sample.pass === 1) ?? null;
  report.memoryAfterPass3 = memorySamples.find((sample) => sample.pass === 3) ?? null;
  report.heap = await evaluate("(() => { const m = performance.memory; return m ? { usedMb: +(m.usedJSHeapSize / 1048576).toFixed(1), totalMb: +(m.totalJSHeapSize / 1048576).toFixed(1) } : null; })()");

  // --- leak test: open/close 20 times ----------------------------------
  const baselineTargets = (await send("Target.getTargets")).targetInfos.filter((target) => target.type === "worker").length;
  const baselineMemory = await rendererWorkingSet(userData);
  // The leak loop is driven from Node in small bounded steps, not one long
  // in-page script. A single 20-cycle evaluate left the whole harness at an
  // unsettled top-level await when the renderer was busy (the script then
  // printed NO report at all), and it reported only one aggregate cycle count.
  // Separate steps give per-cycle data and let one slow cycle fail visibly.
  const leakCycles = [];
  for (let cycle = 1; cycle <= 20; cycle++) {
    const opened = await evaluate(`(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const entry = document.querySelector(".session-entry");
      if (!entry) return { error: "no session entry" };
      entry.click();
      await sleep(1200);
      const scroll = document.querySelector(".pdf-scroll");
      return {
        pages: document.querySelectorAll(".pdf-page").length,
        canvases: document.querySelectorAll(".pdf-page canvas").length,
        scrollWidth: scroll ? Math.round(scroll.getBoundingClientRect().width) : 0,
        scrollHeight: scroll ? Math.round(scroll.getBoundingClientRect().height) : 0,
      };
    })()`).catch((error) => ({ error: String(error) }));
    const closed = await evaluate(`(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const button = [...document.querySelectorAll("button")].find((item) => (item.textContent || "").includes("Close"));
      if (!button) return { error: "no Close control" };
      button.click();
      await sleep(400);
      return {
        viewers: document.querySelectorAll(".pdf-viewer").length,
        pages: document.querySelectorAll(".pdf-page").length,
        canvases: document.querySelectorAll("canvas").length,
      };
    })()`).catch((error) => ({ error: String(error) }));
    leakCycles.push({ cycle, opened, closed });
  }
  const leak = { cycles: leakCycles.length };
  report.leakCycles = leakCycles;
  await sleep(800);
  report.leak = {
    ...leak,
    workerTargetsBaseline: baselineTargets,
    workerTargetsAfter: (await send("Target.getTargets")).targetInfos.filter((target) => target.type === "worker").length,
    memoryBaselineMb: baselineMemory.totalMb,
    memoryAfterMb: (await rendererWorkingSet(userData)).totalMb,
  };

  console.log(JSON.stringify(report, null, 2));
}
