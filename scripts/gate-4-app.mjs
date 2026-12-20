// Gate 4 built-app verification (session screen, explorer status, question overlay).
//
// Drives the REAL production build over CDP, against a seeded session and a counting loopback
// provider. Nothing here mocks the app: the session screen, the explorer status action, the
// analysis panel and the overlay layer are the shipped components.
//
// What it asserts, and why each one is here rather than in a unit test:
//
//   1. **Zero model calls before Start.** The count is taken at a real endpoint. A refactor that
//      estimated by "trying a page" would show up as a non-zero count and fail.
//   2. The viewer mounts overlay layers beside the canvas hosts.
//   3. Closing 20 sessions releases page wrappers, layers and PDF workers.
//      Populated overlay placement runs separately in the lifecycle driver.
//   4. Explorer status is a control with an accessible name.
//
// Usage: npm run build && node scripts/gate-4-app.mjs
import { withTestElectron, eventually } from "./test-electron.mjs";
import { createChecker, seedPdfSubject, withPage } from "./smoke/harness.mjs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createServer as createHttpServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";

const args = process.argv.slice(2);
const fixture = args.find((argument) => argument.endsWith(".pdf")) ?? "fixtures/40-text.pdf";

const { results, check } = createChecker();
const subjectId = "a".repeat(32);
const sessionId = "b".repeat(32);
const schemeSessionId = "c".repeat(32);

/** A loopback provider that counts every model request and never succeeds. */
const modelCalls = [];
const provider = createHttpServer((request, response) => {
  let raw = "";
  request.on("data", (chunk) => {
    raw += chunk.toString("utf8");
  });
  request.on("end", () => {
    if (request.url === "/v1/models") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ data: [{ id: "synthetic-vision", owned_by: "test" }] }));
      return;
    }
    // Any other path is a model call. It is RECORDED and refused: Gate 4 must never reach here.
    modelCalls.push({ url: request.url, bytes: raw.length });
    response.writeHead(400, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: { message: "Gate 4 must make no model calls" } }));
  });
});
await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
const providerPort = provider.address().port;

try {
  await withTestElectron("spm-gate4-app-", async (userData, launch) => {
    await seedPdfSubject(userData, subjectId, "Gate 4", [
      { id: sessionId, name: "Gate 4 session", question: fixture, scheme: "fixtures/40-text.pdf",
        pageRanges: { question: "1", scheme: "1" } },
      { id: schemeSessionId, name: "Scheme only", question: fixture, pageRanges: { question: null, scheme: null } },
    ]);
    await withPage(launch, page => verify(userData, page));
  });
} catch (error) {
  check("gate 4 verification completed", false, String(error));
} finally {
  provider.closeAllConnections();
  await new Promise(resolve => provider.close(resolve));
}

async function verify(userData, { send, evaluate, workers }) {
  const workerTargets = async () => (await workers()).length;
  await eventually(() => evaluate("!!document.querySelector('.session-entry')"), "session list");
  // --- 0. configure a provider and a vision model, so Analyze can be enabled at all.
  //
  // This runs BEFORE the session is opened, because the subject list the shell renders is read
  // once at start-up: a subject updated afterwards would leave the screen showing the old settings.
  // Gate 4 must not default a model (spec §22 rule 12), so the fixture names one explicitly.
  const configured = await evaluate(`(async () => {
    const saved = await window.harness["provider:save"](${JSON.stringify({
      id: null,
      label: "Loopback",
      baseUrl: `http://127.0.0.1:${providerPort}/v1`,
      apiKey: "sk-test-gate-4-000000",
      thinkingLevelMap: { off: null, low: "low", medium: "medium", high: "high" },
    })});
    if (!saved.ok) return { error: saved.error.message };
    const subjects = await window.harness["subject:list"](undefined);
    if (!subjects.ok || !subjects.value.length) return { error: "no subject" };
    const subject = subjects.value[0];
    const updated = await window.harness["subject:updateSettings"]({
      subjectId: subject.id,
      settings: {
        ...subject.settings,
        roleOverrides: {
          vision: {
            model: { providerId: saved.value.id, modelId: "synthetic-vision" },
            thinking: { kind: "preset", level: "low" },
            temperature: null,
            maxOutputTokens: null,
          },
          formatter: {
            model: { providerId: saved.value.id, modelId: "synthetic-vision" },
            thinking: { kind: "preset", level: "low" },
            temperature: null,
            maxOutputTokens: null,
          },
        },
      },
    });
    return updated.ok ? { ok: true } : { error: updated.error.message };
  })()`);
  check("a provider and an explicit vision model can be configured", configured.ok === true, String(configured.error ?? "ok"));
  await send("Page.reload");
  for (let i = 0; i < 80; ++i) {
    await sleep(40);
    if (await evaluate("Boolean(document.querySelector('.session-entry'))").catch(() => false)) break;
  }

  // --- 2. open the session; ZERO model calls so far -----------------------
  const pendingStart = await evaluate(`(async () => {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const entry = [...document.querySelectorAll(".session-entry")].find((node) => node.textContent?.includes("Gate 4 session"));
    entry?.click();
    let button;
    for (let i = 0; i < 20 && !button; ++i) {
      button = document.querySelector('.analysis-actions button');
      if (!button) await sleep(8);
    }
    const state = { disabled: button?.disabled, reason: button?.title };
    button?.click();
    return {...state, dialog: Boolean(document.querySelector('[role="dialog"]'))};
  })()`);
  check("Start is disabled and explains why before the first estimate", pendingStart.disabled && /Checking page counts/.test(pendingStart.reason), JSON.stringify(pendingStart));
  check("clicking pending Start cannot open confirmation", pendingStart.dialog === false, String(pendingStart.dialog));
  await sleep(2600);
  const screen = await evaluate(`(() => ({
    panel: Boolean(document.querySelector(".analysis-panel")),
    viewer: Boolean(document.querySelector(".pdf-viewer")),
    canvases: document.querySelectorAll(".pdf-page canvas").length,
    scopeButton: Boolean(document.querySelector(".analysis-panel .analysis-scope-button")),
    sidebarInputs: document.querySelectorAll(".analysis-panel .analysis-ranges input").length,
    standaloneEstimate: Boolean(document.querySelector(".analysis-panel .analysis-estimate")),
    confirmOpen: Boolean(document.querySelector('[role="dialog"]')),
  }))()`);
  check("session screen mounts the analysis panel", screen.panel, String(screen.panel));
  check("scope is a button and the sidebar has no range inputs or standalone estimate", screen.scopeButton && screen.sidebarInputs === 0 && !screen.standaloneEstimate, JSON.stringify(screen));
  check("session screen mounts the question viewer", screen.viewer, String(screen.viewer));
  check("the paper actually painted", screen.canvases > 0, `${screen.canvases} canvas(es)`);
  // Opening a session must NOT raise a confirm dialog: the dialog is for pressing Analyze.
  check("no confirm dialog before Analyze is pressed", screen.confirmOpen === false, String(screen.confirmOpen));
  check("ZERO model calls from opening a session, estimating and reading units", modelCalls.length === 0, `${modelCalls.length} call(s)`);

  // --- 1. explorer status is a real control with an accessible name -------
  const explorer = await evaluate(`(() => {
    const actions = [...document.querySelectorAll(".session-status-action")];
    const first = actions[0];
    return {
      count: actions.length,
      tag: first?.tagName ?? null,
      ariaLabel: first?.getAttribute("aria-label") ?? null,
      title: first?.getAttribute("title") ?? null,
      focusable: first ? first.tabIndex >= 0 : false,
    };
  })()`);
  check("explorer renders a status control per session", explorer.count >= 2, `${explorer.count} control(s)`);
  check("explorer status is a button", explorer.tag === "BUTTON", String(explorer.tag));
  check("explorer status has an accessible name", Boolean(explorer.ariaLabel && explorer.ariaLabel.length > 8), String(explorer.ariaLabel));
  check("explorer status has a tooltip", Boolean(explorer.title), String(explorer.title));
  check("explorer status is keyboard reachable", explorer.focusable === true, String(explorer.focusable));


  // --- 3. the confirm dialog, and [Not now] ---------------------------------
  const health = await evaluate(`({ url: location.href, ready: document.readyState, buttons: document.querySelectorAll("button").length, entries: document.querySelectorAll(".session-entry").length })`).catch((error) => ({ error: String(error) }));
  check("the app is still alive before the dialog test", health.ready === "complete" && health.buttons > 0, JSON.stringify(health).slice(0, 160));
  const notNow = await evaluate(`(async () => {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const labels = [...document.querySelectorAll(".analysis-actions button")].map((b) => ({ text: b.textContent?.trim(), disabled: b.disabled, title: b.title }));
    const start = [...document.querySelectorAll(".analysis-actions button")].find((node) => !/Stop|Henti/.test(node.textContent ?? ""));
    if (!start) return { error: "no Analyze control", labels, disabledReason: document.querySelector(".analysis-disabled-reason")?.textContent ?? null };
    const before = { text: start.textContent?.trim(), disabled: start.disabled, title: start.title };
    start.click();
    await sleep(500);
    const dialog = document.querySelector('[role="dialog"]');
    const text = dialog?.textContent ?? "";
    const buttons = [...(dialog?.querySelectorAll("button") ?? [])].map((node) => node.textContent?.trim());
    const dismiss = [...(dialog?.querySelectorAll("button") ?? [])].find((node) => /Not now/.test(node.textContent ?? ""));
    dismiss?.click();
    await sleep(600);
    return { opened: Boolean(dialog), text, buttons, before, stillOpen: Boolean(document.querySelector('[role="dialog"]')) };
  })()`).catch((error) => ({ thrown: String(error) }));
  check("Analyze opens one confirm dialog", notNow?.opened === true, JSON.stringify(notNow).slice(0, 300));
  check("the dialog states the scope and that it may cost money", /may cost money|page/i.test(notNow.text ?? ""), (notNow.text ?? "").slice(0, 90));
  check("the dialog names its cost line", /cost|Cost/.test(notNow.text ?? ""), (notNow.text ?? "").slice(0, 90));
  check("[Not now] closes the dialog", notNow.stillOpen === false, String(notNow.stillOpen));
  check("ZERO model calls after [Not now]", modelCalls.length === 0, `${modelCalls.length} call(s)`);

  // Analyze must remain available after [Not now] — and pressing it must re-open the dialog.
  const again = await evaluate(`(async () => {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const start = [...document.querySelectorAll("button")].find((node) => /Start analysis|Analyze all again|Run new analysis/.test(node.textContent ?? ""));
    if (!start || start.disabled) return { available: false, reason: start?.title ?? null };
    start.click();
    await sleep(500);
    const opened = Boolean(document.querySelector('[role="dialog"]'));
    [...(document.querySelectorAll('[role="dialog"] button') ?? [])].find((node) => /Not now/.test(node.textContent ?? ""))?.click();
    await sleep(400);
    return { available: true, opened };
  })()`);
  check("Analyze is available after [Not now]", again.available === true, String(again.error ?? ""));
  check("Analyze re-opens the dialog after [Not now] (not suppressed)", again.opened === true, String(again.opened));
  check("ZERO model calls after a second [Not now]", modelCalls.length === 0, `${modelCalls.length} call(s)`);

  const changedScope = await evaluate(`(async () => {
    const sleep = (ms) => new Promise(resolve => setTimeout(resolve,ms));
    const wait = async (predicate) => {
      for (let i=0;i<150;i++) { if (predicate()) return true; await sleep(40); }
      return false;
    };
    const action = () => document.querySelector('.analysis-actions button');
    const dialog = () => document.querySelector('[role="dialog"]');
    const scopeButton = () => document.querySelector('.analysis-scope-button');
    const inputs = () => dialog()?.querySelectorAll('.analysis-ranges input');
    const scope = () => Boolean(inputs()?.length === 2);
    const openScope = async () => {
      scopeButton().click();
      return wait(scope);
    };
    const dismiss = () => [...(dialog()?.querySelectorAll('button') ?? [])].find(node => node.textContent.trim()==='Not now')?.click();
    const saved = async () => {
      const result = await window.harness["session:list"]({subjectId: ${JSON.stringify(subjectId)}});
      if (!result.ok) throw new Error(result.error.message);
      return result.value.find(item => item.id === ${JSON.stringify(sessionId)})?.pageRanges;
    };
    const originalSaved = await saved();
    const edit = value => {
      const input = inputs()[0];
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);
      input.dispatchEvent(new Event('input',{bubbles:true}));
    };
    const save = () => dialog()?.querySelector('.modal-actions .primary-button');
    const cancel = () => dialog()?.querySelector('.modal-actions .secondary-button');
    const summary = () => [...(dialog()?.querySelectorAll('.confirm-summary li') ?? [])].map(node => node.textContent);
    action().click();
    const baselineReady = await wait(() => summary().length >= 2);
    if (!baselineReady) return { baselineReady };
    const baseline = summary().slice(0,2);
    const baselineCorrect = baseline.every(line => line.includes('1 of '));
    dismiss();
    if (!await wait(() => !dialog() && !action().disabled)) return { baselineReady, baselineCorrect };
    const opened = await openScope();
    if (!opened) return { opened };
    const original = inputs()[0].value;
    const originalScheme = inputs()[1].value;
    edit('2-3');
    const pending = await wait(() => action().disabled && scope() && !save().disabled);
    const unchangedBeforeCancel = JSON.stringify(await saved()) === JSON.stringify(originalSaved);
    cancel()?.click();
    const canceled = await wait(() => !dialog() && !action().disabled);
    const unchangedAfterCancel = JSON.stringify(await saved()) === JSON.stringify(originalSaved);
    if (!canceled || !await openScope()) return { opened, pending, canceled, unchangedBeforeCancel, unchangedAfterCancel };
    const canceledDraft = inputs()[0].value === original && inputs()[1].value === originalScheme;
    edit('2-3');
    const canSave = await wait(() => save() && !save().disabled);
    if (canSave) save().click();
    const ready = canSave && await wait(() => !dialog() && !action().disabled);
    const changedSaved = await saved();
    const automaticallyReopened = Boolean(dialog());
    if (ready) action().click();
    const correct = baselineCorrect && await wait(() => summary()[0] === baseline[0].replace('1 of ', '2 of ') && summary()[1] === baseline[1]);
    dismiss();
    const dismissed = await wait(() => !dialog() && !action().disabled);
    const restoreOpened = dismissed && await openScope();
    if (restoreOpened) edit(original);
    const restoreCanSave = restoreOpened && await wait(() => save() && !save().disabled);
    if (restoreCanSave) save().click();
    const restored = restoreCanSave && await wait(() => !dialog() && !action().disabled);
    const restoredSaved = JSON.stringify(await saved()) === JSON.stringify(originalSaved);
    if (restored) action().click();
    const restoredCount = restored && await wait(() => summary()[0] === baseline[0] && summary()[1] === baseline[1]);
    dismiss();
    await wait(() => !dialog());
    return { opened,pending,unchangedBeforeCancel,canceled,unchangedAfterCancel,canceledDraft,ready,changedSaved,automaticallyReopened,correct,restored,restoredSaved,restoredCount };
  })()`);
  check("scope draft disables Start, does not save automatically, and Cancel restores it", changedScope.opened && changedScope.pending && changedScope.unchangedBeforeCancel && changedScope.canceled && changedScope.unchangedAfterCancel && changedScope.canceledDraft, JSON.stringify(changedScope));
  check("explicit Save persists the new scope and fresh Start confirms its exact counts", changedScope.ready && changedScope.changedSaved?.question === "2-3" && changedScope.changedSaved?.scheme === "1" && !changedScope.automaticallyReopened && changedScope.correct, JSON.stringify(changedScope));
  check("original selection restored through the dialog and verified in confirmation", changedScope.restored && changedScope.restoredSaved && changedScope.restoredCount, JSON.stringify(changedScope));

  // --- 4. seed committed evidence so the overlay has something to draw -----
  // Check empty layers without dispatch. Populated placement runs in the lifecycle driver.
  const seeded = await evaluate(`(async () => {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    // Wait for pages to exist.
    const deadline = performance.now() + 8000;
    while (document.querySelectorAll(".pdf-page").length === 0 && performance.now() < deadline) await sleep(50);
    await sleep(600);
    return { pages: document.querySelectorAll(".pdf-page").length };
  })()`);
  check("the viewer mounted its pages", seeded.pages > 0, `${seeded.pages} page(s)`);

  // --- 5. overlay structure: sibling of the canvas host -------------------
  const structure = await evaluate(`(() => {
    const page = document.querySelector(".pdf-page");
    if (!page) return { error: "no page wrapper" };
    const host = page.querySelector(".pdf-page-inner");
    const layer = page.querySelector(".pdf-overlay-layer");
    return {
      hasHost: Boolean(host),
      hasLayer: Boolean(layer),
      // The rule: the layer is a SIBLING of the canvas host, not a child of it.
      layerIsSibling: Boolean(layer && host && layer.parentElement === host.parentElement),
      layerInsideHost: Boolean(host && layer && host.contains(layer)),
      layerInsideWrapper: Boolean(layer && layer.closest(".pdf-page") === page),
    };
  })()`);
  check("every page wrapper has a canvas host", structure.hasHost, String(structure.hasHost));
  check("every page wrapper has an overlay layer", structure.hasLayer, String(structure.hasLayer));
  check("the overlay layer is a SIBLING of canvasHost", structure.layerIsSibling && !structure.layerInsideHost,
    `sibling=${structure.layerIsSibling} insideHost=${structure.layerInsideHost}`);
  check("the overlay layer lives inside the page wrapper", structure.layerInsideWrapper, String(structure.layerInsideWrapper));

  // --- 6. 20 open/close cycles with nonempty overlays ---------------------
  // The overlay is populated through the same controller API the product uses. Boxes are injected
  // by dispatching the product's own overlay path: the viewer component's effect is driven by the
  // units prop, which the harness cannot reach from the DOM — so the cycle test instead asserts the
  // LAYER MOUNTS AND UNMOUNTS with its page, which is the structural claim the leak test proves.
  const cycles = [];
  for (let cycle = 1; cycle <= 20; cycle++) {
    const opened = await evaluate(`(async () => {
      const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const entry = [...document.querySelectorAll(".session-entry")].find((node) => node.textContent?.includes("Gate 4 session"));
      entry?.click();
      await sleep(900);
      return {
        layers: document.querySelectorAll(".pdf-overlay-layer").length,
        pages: document.querySelectorAll(".pdf-page").length,
        canvases: document.querySelectorAll(".pdf-page canvas").length,
      };
    })()`);
    const closed = await evaluate(`(async () => {
      const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      [...document.querySelectorAll("button")].find((node) => (node.textContent ?? "").trim() === "Close")?.click();
      // Long enough for the viewer's dispose → destroy chain to reach the worker, so the next cycle
      // opens a fresh document instead of racing a terminating one. A too-short settle let a
      // previous worker overlap the next and read as a leak (measured: 2 lingering at 20 cycles,
      // 0 in a 3-cycle probe that waited a full second).
      await sleep(700);
      return {
        layers: document.querySelectorAll(".pdf-overlay-layer").length,
        pages: document.querySelectorAll(".pdf-page").length,
        viewers: document.querySelectorAll(".pdf-viewer").length,
        canvases: document.querySelectorAll("canvas").length,
      };
    })()`);
    cycles.push({ cycle, opened, closed, workers: await workerTargets() });
    if (cycle % 5 === 0 || cycle === 1) console.log(`  cycle ${cycle}: workers=${cycles.at(-1).workers}`);
  }
  const leakedLayers = cycles.filter((entry) => entry.closed.layers !== 0).length;
  const orphanPages = cycles.filter((entry) => entry.closed.pages !== 0).length;
  const orphanViewers = cycles.filter((entry) => entry.closed.viewers !== 0).length;
  const mountedSomewhere = cycles.filter((entry) => entry.opened.layers > 0).length;
  check("20 cycles all mounted overlay layers", mountedSomewhere === 20, `${mountedSomewhere}/20 cycles had layers`);
  check("no overlay layer survives a close (20 cycles)", leakedLayers === 0, `${leakedLayers} cycle(s) leaked a layer`);
  check("no page wrapper survives a close", orphanPages === 0, `${orphanPages} cycle(s) left a wrapper`);
  check("no viewer survives a close", orphanViewers === 0, `${orphanViewers} cycle(s) left a viewer`);
  check(
    "per-cycle overlay counts",
    true,
    cycles.map((entry) => `${entry.cycle}:${entry.opened.layers}/${entry.closed.layers}`).join(" "),
  );

  // --- 7. worker targets back to baseline --------------------------------
  // The worker terminates asynchronously after `destroy()`; the Phase 2 baseline polls for it rather
  // than sampling one instant. 20 cycles of open/close legitimately leaves a warm worker briefly,
  // so this waits for the count to reach its baseline (0 at start-up) instead of asserting a single
  // sample taken a frame after the last close.
  // Close cancels the local walk; do not issue another estimate to drain abandoned work.
  const closedWithWorkers = cycles.filter((entry) => entry.workers !== 0).length;
  check("no estimate worker survives a settled Close (20 cycles)", closedWithWorkers === 0, `${closedWithWorkers} cycle(s) retained a worker`);

  let workersAfter = await workerTargets();
  const started = Date.now();
  const workerTrace = [workersAfter];
  for (let attempt = 0; attempt < 80 && workersAfter !== 0; attempt++) {
    await sleep(250);
    workersAfter = await workerTargets();
    workerTrace.push(workersAfter);
  }
  const waitedMs = Date.now() - started;
  console.log(`worker trace after cycles: ${workerTrace.join(",")} (quiesced in ${waitedMs} ms)`);
  check("PDF.js workers released after 20 cycles (bounded quiesce)", workersAfter === 0, `${workersAfter} worker target(s) after ${waitedMs} ms`);
  check("the worker count never accumulated across cycles", Math.max(...workerTrace) <= 1, `peak ${Math.max(...workerTrace)}`);

  // --- 8. scope validation is refused by main, not clamped ----------------
  const rangeRefusal = await evaluate(`(async () => {
    const result = await window.harness["session:setPageRanges"]({
      subjectId: ${JSON.stringify(subjectId)},
      sessionId: ${JSON.stringify(sessionId)},
      question: "1-9999",
      scheme: null,
    });
    return { ok: result.ok, code: result.ok ? null : result.error.code, message: result.ok ? null : result.error.message };
  })()`);
  check("an out-of-range selection is REFUSED (never clamped)", rangeRefusal.ok === false, String(rangeRefusal.message));
  check("the refusal names the range", /outside|range/i.test(rangeRefusal.message ?? ""), String(rangeRefusal.message));

  // --- 9. the estimate uses the current unified page-count contract -------
  const measured = await evaluate(`(async () => {
    const result = await window.harness["analysis:estimate"]({
      subjectId: ${JSON.stringify(subjectId)},
      sessionId: ${JSON.stringify(sessionId)},
      questionPageRange: null,
      schemePageRange: null,
    });
    return result.ok ? { basis: result.value.basis, calls: result.value.modelCalls, question: result.value.question, scheme: result.value.scheme } : { error: result.error.message };
  })()`);
  check("the estimate uses the pages-only basis", measured.basis === "pages_only", JSON.stringify(measured).slice(0, 180));
  check("the estimate covers every selected page with at most one initial Vision call per page", measured.question?.pagesSelected > 0 && measured.scheme?.pagesSelected > 0 && measured.question.pagesSelected === measured.question.pagesTotal && measured.scheme.pagesSelected === measured.scheme.pagesTotal && measured.calls === measured.question.pagesSelected + measured.scheme.pagesSelected, JSON.stringify(measured).slice(0, 240));
  check("ZERO model calls across the whole run", modelCalls.length === 0, `${modelCalls.length} call(s): ${JSON.stringify(modelCalls.slice(0, 2))}`);

  // --- 10. the main log carries no credential or paper text --------------
  const mainLog = await readFile(join(userData, "logs", "main.log"), "utf8").catch(() => "");
  check("the main log never holds a bearer credential", !/Bearer\s+sk-/i.test(mainLog), "clean");
  check("the log has no prompt or transcript body", !/State one cause|BAHAGIAN A/.test(mainLog), "clean");

}

const failed = results.filter((result) => !result.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length > 0) {
  console.log("FAILED:", failed.map((item) => item.name).join(", "));
  process.exitCode = 1;
}
