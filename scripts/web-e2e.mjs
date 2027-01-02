import assert from "node:assert/strict";
import { chromium } from "playwright";
import { samplePdf, completion } from "./web-fixture.mjs";
import { preview } from "vite";

const server = await preview({ configFile: false, base: "/YapExam/", build: { outDir: "dist-pages" },
  preview: { host: "127.0.0.1", port: 0 } });
const origin = "http://127.0.0.1:" + server.httpServer.address().port;
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  for (const mobile of [false, true]) {
    const context = await browser.newContext({ isMobile: mobile, hasTouch: mobile,
      viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 850 } });
    const calls = [], unexpected = [], destinations = [];
    const watchPage = page => {
      page.on("pageerror", error => unexpected.push(error.name));
      page.on("console", msg => { if (msg.type() === "error") unexpected.push("browser error"); });
    };
    context.on("page", watchPage);
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    let speech = 0;
    await context.routeWebSocket(/.*/, ws => {
      const url = new URL(ws.url());
      if (url.origin !== "wss://api.deepgram.com" || url.pathname !== "/v1/listen" || url.href.includes("offline")) unexpected.push("speech");
      speech++;
      ws.onMessage(data => { if (String(data).includes("CloseStream")) void ws.close(); });
    });
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.hostname === "api.github.com") return route.fulfill({ json: [] });
      if (url.href === "https://example.invalid/v1/models") return route.fulfill({ json: {
        data: [{ id: "fixture", input_modalities: ["text", "image"], context_length: 128000, max_output_tokens: 16384 }],
      } });
      if (["https://example.invalid/v1/chat/completions", "https://api.openai.com/v1/responses",
        "https://api.anthropic.com/v1/messages"].includes(url.origin + url.pathname)) {
        destinations.push(url.hostname);
        const headers = route.request().headers();
        if (![headers.authorization, headers["x-api-key"]].some(value => value?.endsWith("sk-offline-fixture"))) unexpected.push("auth");
        return route.fulfill({
          contentType: "text/event-stream", body: completion(route.request().postDataJSON(), calls),
        });
      }
      if (url.origin !== origin) { unexpected.push(url.origin); return route.abort(); }
      if (!url.pathname.startsWith("/YapExam/") || route.request().method() !== "GET") unexpected.push("non-static request");
      return route.continue();
    });
    await context.addInitScript(() => {
      if (location.pathname !== "/YapExam/app/") return;
      let attempts = 0;
      navigator.storage.persisted = async () => attempts === 3;
      navigator.storage.persist = async () => {
        if (++attempts === 1) throw new Error("Unavailable");
        return attempts === 3;
      };
    });
    await page.goto(origin + "/YapExam/");
    const link = page.getByRole("link", { name: "Try in browser" });
    await link.waitFor();
    if (process.env.WEB_PREVIEWS && !mobile) await page.screenshot({ path: "tmp/web-download.png" });
    await link.click();
    const button = name => page.getByRole("button", { name });
    const press = locator => mobile ? locator.tap() : locator.click();
    await button(/^New session/).waitFor();
    const invoke = async (channel, input) => {
      const result = await page.evaluate(([name, payload]) => window.harness[name](payload), [channel, input]);
      assert.ok(result.ok, channel + " " + result.error?.message);
      return result.value;
    };
    const notice = page.locator(".web-storage-notice");
    await notice.getByText("Protect your saved work").waitFor();
    if (process.env.WEB_PREVIEWS) await page.screenshot({ animations: "disabled", path: "tmp/storage-" + (mobile ? "phone" : "desktop") + ".png" });
    await press(notice.getByRole("button", { name: "Enable persistent storage" }));
    await notice.getByText(/Couldn’t confirm/).waitFor();
    await press(notice.getByRole("button", { name: "Try again" }));
    await notice.getByText(/didn’t grant/).waitFor();
    await press(notice.getByRole("button", { name: "Try again" }));
    await notice.getByText("Persistent storage enabled").waitFor();
    assert.equal(await notice.getByRole("button").count(), 0);
    const other = await context.newPage();
    await other.goto(page.url());
    await other.locator('#root > p[role="alert"]:only-child').filter({ hasText: /already open/ }).waitFor();
    await other.close();
    await page.bringToFront();
    if (mobile) await press(button("Show sidebar"));
    await press(page.locator('.sidebar-footer button[title="Settings"]'));
    await press(page.locator('[data-settings-tab="providers"]'));
    await press(button("Add provider"));
    assert.deepEqual(await page.locator(".provider-add-options button").allTextContents(),
      ["OpenAI", "Claude (Anthropic)", "OpenAI compatible"]);
    if (process.env.WEB_PREVIEWS) await page.screenshot({ animations: "disabled", path: "tmp/web-providers-" + (mobile ? "phone" : "desktop") + ".png" });
    await press(page.locator(".provider-add-options").getByRole("button", { name: mobile ? "Claude (Anthropic)" : "OpenAI", exact: true }));
    const modal = page.locator(".pi-native-modal");
    await modal.locator("input[type=password]").waitFor();
    assert.doesNotMatch(await modal.innerText(), /Sign in with ChatGPT|Antigravity/i);
    await press(modal.locator(".close-button"));
    await press(page.locator('[data-settings-tab="plugins"]'));
    const plugins = page.locator(".plugin-settings");
    await plugins.getByRole("heading", { name: "Core Plugins" }).waitFor();
    for (const name of [/Enable Scientific Calculator/, /Enable Anki/]) {
      const control = plugins.getByRole("switch", { name });
      await control.waitFor();
      assert.ok(await control.isEnabled());
    }
    assert.match(await plugins.innerText(), /only available in the desktop and Android apps/);
    assert.doesNotMatch(await plugins.textContent(), /Trust third-party plugins|Safe Mode|Import \.zip|Open Plugins Folder|Reload Plugins/i);
    if (!mobile) {
      await page.setViewportSize({ width: 959, height: 850 });
      await page.locator('.settings-nav[aria-orientation="horizontal"]').waitFor();
      await plugins.locator(".plugin-card details").first().waitFor();
      await page.setViewportSize({ width: 1366, height: 850 });
      await page.locator('.settings-nav[aria-orientation="vertical"]').waitFor();
      assert.equal(await plugins.locator(".plugin-card details").count(), 0);
    }
    await press(page.locator(".settings-close-button"));
    await page.locator(".settings-window").waitFor({ state: "hidden" });
    if (mobile && await button("Hide sidebar").isVisible()) await press(button("Hide sidebar"));
    const inventory = await invoke("provider:native-inventory");
    assert.deepEqual(inventory.map(row => row.id).sort(), ["anthropic", "openai"]);
    for (const row of inventory) {
      assert.ok(row.apiKeyAvailable && !row.oauthAvailable);
      await invoke("provider:native-save-key", { upstreamId: row.id, key: "sk-offline-fixture" });
    }
    await invoke("deepgram:setCredential", { credential: "offline-voice-fixture" });
    const provider = await invoke("provider:save", { id: null, label: "Offline", baseUrl: "https://example.invalid/v1",
      apiKey: "sk-offline-fixture", thinkingLevelMap: { off: "off" } });
    assert.equal(provider.models.length, 1);
    const route = { model: { providerId: provider.id, modelId: "fixture" }, thinking: { kind: "preset", level: "off" }, temperature: null, maxOutputTokens: 8192 };
    const providers = await invoke("provider:list");
    const select = id => {
      const provider = providers.find(item => item.upstreamId === id);
      const model = provider.models.find(row => row.inputModalities.includes("image") && row.thinkingLevels.includes("off"));
      return { ...route, model: { providerId: provider.id, modelId: model.id } };
    };
    const vision = mobile ? route : select("openai");
    const formatter = mobile ? route : select("anthropic");
    assert.deepEqual(await invoke("practice:list"), []);
    await press(button(/^New session/));
    await page.getByLabel("Subject name").fill("Physics");
    await press(button("Create subject"));
    await page.getByLabel("Subject name").waitFor({ state: "hidden" });
    const subjectId = (await invoke("subject:list"))[0].id;
    await invoke("subject:updateSettings", { subjectId, settings: { roleOverrides: { vision, formatter } } });
    await press(page.locator("main").getByRole("button", { name: /^New session/ }));
    for (const slot of ["Question paper", "Answer scheme"]) {
      const chosen = page.waitForEvent("filechooser");
      await press(page.locator(".pdf-slot").filter({ hasText: slot }));
      await (await chosen).setFiles({ name: slot + ".pdf", mimeType: "application/pdf", buffer: samplePdf(slot) });
    }
    await press(page.locator(".paper-operation-form button[type=submit]"));
    // Force the breakpoint change to render even when the sidebar is already collapsed.
    if (!mobile) await press(button("Hide sidebar"));
    // Desktop Home includes the date and subject. On mobile, only the open button has the exact title.
    await press(page.locator("main").getByRole("button", { name: mobile ? /^Question paper$/ : /^Question paper/ }));
    await page.locator(".question-paper-page").waitFor();
    if (!mobile) {
      const desktopToggle = page.locator(".page-bar-actions .paper-controls-toggle");
      await desktopToggle.waitFor();
      await page.setViewportSize({ width: 959, height: 850 });
      await page.locator(".paper-panel-close").click();
      await page.locator('.question-pane:not([inert]) .paper-controls-toggle[aria-expanded="false"]').waitFor();
      await page.locator(".question-pane .pdf-mobile-sidebar .sidebar-toggle").waitFor();
      assert.equal(await page.locator(".paper-panel-backdrop").count(), 0);
      assert.equal(await desktopToggle.count(), 0);
      await page.setViewportSize({ width: 960, height: 850 });
      await desktopToggle.waitFor();
      assert.equal(await page.locator(".paper-panel-close, .question-pane .pdf-mobile-sidebar").count(), 0);
      assert.equal(await page.locator(".question-pane .paper-controls-toggle").count(), 1);
      await desktopToggle.click();
      await page.setViewportSize({ width: 1366, height: 850 });
    }
    const sessionId = (await invoke("session:list", { subjectId }))[0].id;
    const address = { subjectId, sessionId };
    await press(page.locator(".analysis-scope-button"));
    const picker = page.locator(".page-picker");
    const tile = name => picker.getByRole("button", { name, exact: true });
    const range = picker.getByRole("textbox");
    const grid = picker.locator(".page-picker-grid");
    assert.equal(await range.count(), 1);
    await tile("Question paper page 30").waitFor({ state: "attached" });
    await page.waitForFunction(() => [...document.querySelectorAll(".page-picker-grid button")]
      .filter(button => button.offsetTop < button.parentElement.clientHeight + button.parentElement.offsetTop)
      .every(button => button.querySelector("img")?.naturalWidth));
    await press(tile("Question paper page 2"));
    assert.equal(await range.inputValue(), "1, 3-30");
    if (process.env.WEB_PREVIEWS) await page.screenshot({ animations: "disabled", path: "tmp/pages-" + (mobile ? "phone" : "desktop") + ".png" });
    const bounds = await grid.boundingBox();
    if (mobile) {
      assert.ok(bounds.height > 844 * 0.7 && bounds.width >= 365);
      const client = await context.newCDPSession(page);
      for (let i = 0; i <= 8; i++) {
        await client.send("Input.dispatchTouchEvent", { type: i ? "touchMove" : "touchStart",
          touchPoints: [{ x: 160, y: bounds.y + bounds.height - 60 - i * 52 }] });
      }
      await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await client.detach();
      await page.waitForFunction(() => document.querySelector(".page-picker-grid").scrollTop > 200);
    }
    const lastPage = tile("Question paper page 30");
    await lastPage.scrollIntoViewIfNeeded();
    await lastPage.locator("img").waitFor();
    await press(lastPage);
    assert.equal(await range.inputValue(), "1, 3-29");
    assert.deepEqual(await grid.boundingBox(), bounds);
    assert.ok(await picker.evaluate(el => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth));
    await press(tile("Marking scheme"));
    assert.equal(await range.inputValue(), "");
    await tile("Marking scheme page 2").locator("img").waitFor();
    await press(tile("Marking scheme page 2"));
    assert.equal(await range.inputValue(), "1");
    assert.ok(await tile("Marking scheme page 1").isDisabled());
    await press(tile("Question paper"));
    await lastPage.locator("img").waitFor();
    assert.equal(await lastPage.getAttribute("aria-pressed"), "false");
    assert.equal(await range.inputValue(), "1, 3-29");
    assert.ok(await grid.evaluate(el => el.scrollTop > 200));
    await press(tile("Select all"));
    assert.equal(await range.inputValue(), "");
    assert.equal(await lastPage.getAttribute("aria-pressed"), "true");
    // The alert identifies the invalid PDF even while its range is hidden.
    await range.fill("31");
    await press(tile("Marking scheme"));
    await press(tile("Save selection"));
    const alert = picker.getByRole("alert");
    await alert.waitFor();
    await press(page.locator(".toast.error").filter({ hasText: "question pages:" })
      .getByRole("button", { name: "Dismiss notification" }));
    assert.match(await alert.innerText(), /^question pages:/);
    assert.equal(await range.getAttribute("aria-invalid"), null);
    await press(tile("Question paper"));
    assert.ok(await alert.isVisible());
    assert.equal(await range.getAttribute("aria-invalid"), "true");
    await range.fill("1");
    assert.ok(await alert.isHidden());
    assert.equal(await range.getAttribute("aria-invalid"), null);
    if (mobile) {
      const phone = page.viewportSize();
      const tablet = { width: 1024, height: 768 };
      await page.setViewportSize(tablet);
      await page.locator(':root[data-mobile="true"] .modal.page-picker').waitFor();
      const rect = await picker.boundingBox();
      assert.deepEqual(rect, { x: 0, y: 0, ...tablet });
      console.log("PASS tablet picker", rect);
      if (process.env.WEB_PREVIEWS) {
        await grid.evaluate(el => { el.scrollTop = 0; });
        await page.waitForFunction(() => [...document.querySelectorAll(".page-picker-grid img")].filter(img => img.naturalWidth).length === 30);
        await page.screenshot({ animations: "disabled", path: "tmp/pages-tablet.png" });
      }
      await page.setViewportSize(phone);
    }
    await press(tile("Marking scheme"));
    assert.equal(await range.inputValue(), "1");
    await press(tile("Save selection"));
    await picker.waitFor({ state: "hidden" });
    assert.deepEqual((await invoke("session:list", { subjectId }))[0].pageRanges, { question: "1", scheme: "1" });
    assert.deepEqual(calls, []);
    await press(button("Start analysis"));
    await press(page.locator(".modal").getByRole("button", { name: "Start analysis" }));
    await page.locator(".pdf-overlay-box[data-unit-id]").first().waitFor({timeout:15000}).catch(async error => {
      console.log(calls, unexpected, (await page.locator("main").innerText()).slice(-950));
      throw error;
    });
    if (mobile && await button("Close paper controls").last().isVisible()) await press(button("Close paper controls").last());
    await press(page.locator(".pdf-overlay-box[data-unit-id]").first());
    const unit = (await invoke("analysis:units", address))[0];
    assert.equal(unit.choice?.key?.id, "B");
    const run = { ...address, runId: (await invoke("analysis:state", address)).runId };
    const target = { ...run, unitId: unit.unitId };
    await page.locator(".choice-buttons button:enabled").first().waitFor();
    if (mobile) await button(/^B$/).tap();
    else await page.keyboard.press("2");
    await page.waitForFunction(async target => (await window.harness["answer:get"](target)).value?.answer?.finalText === "B", target);
    await invoke("grading:startUnit", { ...target, expectedAnswerRevision: 1, choiceOnly: true });
    await page.waitForFunction(async run => (await window.harness["grading:state"](run)).value?.rows[0]?.grade?.finalMarks === 1, run);
    if (!mobile) await page.getByText("1 of 1 marked", { exact: true }).waitFor();
    if (process.env.WEB_PREVIEWS) await page.screenshot({ animations: "disabled", path: "tmp/web-" + (mobile ? "phone" : "desktop") + ".png" });
    assert.equal((await invoke("practice:save", target)).kind, "saved");
    await invoke("deepgram:setProfile", { sttProfile: "nova-3-multilingual" });
    const { sessionVoiceId } = await invoke("voice:sessionOpen", run);
    await invoke("voice:sessionClose", { ...run, sessionVoiceId, reason: "leave" });
    assert.equal(speech, 1);
    assert.deepEqual(destinations.sort(), mobile ? Array(3).fill("example.invalid") :
      ["api.anthropic.com", "api.openai.com", "api.openai.com"]);
    assert.deepEqual(calls.sort(), ["question", "scheme", "structure"]);
    await page.reload();
    await button(/^New session/).waitFor();
    assert.deepEqual(await invoke("provider:list"), []);
    assert.equal((await invoke("deepgram:status")).configured, false);
    assert.equal((await invoke("practice:list")).length, 1);
    await press(page.locator(".home-recent-tile"));
    await page.locator(".pdf-overlay-box[data-unit-id]").first().waitFor();
    assert.equal((await invoke("answer:get", target)).answer.finalText, "B");
    assert.equal((await invoke("grading:state", run)).rows[0].grade.finalMarks, 1);
    assert.deepEqual(unexpected, []);
    console.log("PASS", mobile ? "phone" : "desktop");
    await context.close();
    const sampleContext = await browser.newContext({ isMobile: mobile, hasTouch: mobile, viewport: mobile ? { width: 360, height: 740 } : { width: 1280, height: 800 } });
    sampleContext.on("page", watchPage);
    const demo = await sampleContext.newPage();
    demo.setDefaultTimeout(15000);
    await sampleContext.route("**/*", request => {
      if (request.request().url().startsWith(origin + "/YapExam/app/")) return request.continue();
      unexpected.push("Unexpected sample request");
      return request.abort();
    });
    await sampleContext.routeWebSocket(/.*/, socket => {
      unexpected.push("Unexpected sample socket");
      return socket.close();
    });
    await demo.addInitScript(unsupported => {
      navigator.storage.persisted = unsupported ? undefined : async () => true;
    }, mobile);
    await demo.goto(origin + "/YapExam/app/");
    const trySample = demo.getByRole("button", { name: "Try sample paper" });
    await trySample.waitFor();
    if (mobile) await demo.getByText("Persistent storage is unavailable here").waitFor();
    else assert.equal(await demo.locator(".web-storage-notice").count(), 0);
    assert.equal(await demo.locator(".web-storage-notice button").count(), 0);
    if (process.env.WEB_PREVIEWS) await demo.screenshot({ path: "tmp/web-home-" + (mobile ? "phone" : "desktop") + ".png" });
    await press(trySample);
    await demo.locator(".pdf-overlay-box[data-unit-id]").first().waitFor();
    assert.deepEqual(unexpected, []);
    console.log("PASS sample without credentials");
    await sampleContext.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
