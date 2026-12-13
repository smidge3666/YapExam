// Exercise the built Settings tree with the mobile flag, mocked provider IPC
// and a disposable profile. No browser, credentials or provider traffic.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { withTestElectron, connectTestPage, eventually, freePort } from "./test-electron.mjs";
import { loopbackMainEntry } from "./smoke/harness.mjs";

await withTestElectron("yapexam-oauth-dismiss-", async (profile, launch) => {
  const entry = await loopbackMainEntry(profile);
  const wrapper = await readFile(entry, "utf8");
  await writeFile(entry, `
    import { app, ipcMain, session } from "electron";
    app.commandLine.appendSwitch("disable-background-networking");
    app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1");
    void app.whenReady().then(() => session.defaultSession.webRequest.onBeforeRequest(({url}, cb) => cb({cancel: /^(https?|wss?):/.test(url)})));
    const saved = { kind: "pi-native", id: "fixture", upstreamId: "openai", label: "OpenAI",
      authType: "oauth", connectionState: "connected", models: [{ id: "fixture-model" }] };
    let attempt = 0, pending = false, connected = false, staleSnapshot = false;
    let releaseAction;
    const handle = ipcMain.handle.bind(ipcMain);
    ipcMain.handle = (channel, fn) => handle(channel, async (event, request) => {
      const ok = value => ({ ok: true, value });
      switch (channel) {
        case "provider:native-connect":
          if (pending || ++attempt > 4) throw Error("Unexpected login");
          if (attempt === 4) return new Promise(resolve => {
            releaseAction = () => resolve({ ok: false, error: { code: "E_PROVIDER", message: "Fixture connection failure" } });
          });
          pending = true;
          return ok();
        case "provider:native-disconnect":
          return new Promise(resolve => { releaseAction = () => { connected = false; resolve(ok()); }; });
        case "provider:native-status": {
          if (releaseAction) { const release = releaseAction; releaseAction = undefined; release(); }
          const state = pending ? "connecting" : connected ? "connected" : "disconnected";
          // On retry the commit wins immediately after the last connecting
          // snapshot. The renderer must reconcile without another poll.
          if (pending && attempt === 2) { connected = true; pending = false; }
          return ok({ state, providerId: state === "connected" ? saved.id : null,
            authType: state === "connected" ? "oauth" : null, prompt: null });
        }
        case "provider:native-cancel":
          // Simulate a stale inventory snapshot on the cancelled reconnect.
          staleSnapshot = attempt === 3;
          pending = false;
          return ok();
        case "provider:list":
          if (staleSnapshot) {
            staleSnapshot = false;
            return ok([{ ...saved, connectionState: "connecting", models: [] }]);
          }
          return ok(connected ? [saved] : []);
        case "provider:native-inventory": return fn(event, request);
        default:
          if (channel.startsWith("provider:")) throw Error("Unexpected provider IPC");
          return fn(event, request);
      }
    });
    ${wrapper}`);
  const port = await freePort();
  const page = await connectTestPage(port, launch(port, "ignore", entry, ["--password-store=basic"]));
  const ev = page.evaluate;
  const wait = (expr, label) => eventually(() => ev("Boolean(" + expr + ")"), label);
  const click = async selector => {
    const el = `document.querySelector(${JSON.stringify(selector)})`;
    await wait(`${el} && !${el}.disabled`, selector);
    await ev(`${el}.click()`);
  };
  const open = async () => {
    await click(".provider-add-menu > button");
    await click(".provider-add-options button");
    await click('.native-factory-row[data-provider-id="openai"]');
  };
  const start = async () => {
    await click(".native-provider .inline-row .primary-button");
    await wait("document.querySelector('.native-provider .status-dot.busy') && !document.querySelector('.native-provider .inline-row button').disabled", "connecting snapshot");
  };
  const dismiss = async () => {
    await click(".pi-native-modal .close-button");
    await wait("!document.querySelector('.pi-native-modal')", "dialog unmounted");
  };
  try {
    await click('button[title="Settings"]');
    await wait("document.querySelector('.settings-nav')", "Settings");
    await ev(`(() => {
      document.documentElement.dataset.mobile = "true";
      const schedule = window.setTimeout.bind(window);
      // Freeze the next status poll regardless of machine speed.
      window.setTimeout = (fn, ms, ...args) => ms === 750 ? 0 : schedule(fn, ms, ...args);
      document.querySelector(".settings-nav .tab-count").parentElement.click();
    })()`);
    await open();
    await start();
    await dismiss();
    const status = () => ev('window.harness["provider:native-status"]({upstreamId:"openai"}).then(r=>r.value.state)');
    assert.equal(await status(), "disconnected");
    assert.equal(await ev('document.querySelectorAll(".native-provider-row").length'), 0);
    await open();
    await start();
    assert.equal(await status(), "connected");
    await dismiss();
    await wait("parseInt(document.querySelector('.native-provider-row .row-meta')?.textContent, 10) === 1", "committed provider in parent list before any status poll");
    assert.equal(await ev('document.querySelectorAll(".native-provider-row").length'), 1);
    await click(".native-provider-row");
    await wait("document.querySelector('.native-provider .provider-model-list small')?.textContent === 'fixture-model'", "reopened catalog");
    await start();
    await dismiss();
    assert.equal(await status(), "connected");
    await wait("parseInt(document.querySelector('.native-provider-row .row-meta')?.textContent, 10) === 0", "stale inventory before reopening");
    await click(".native-provider-row");
    await wait("document.querySelector('.native-provider .provider-model-list small')?.textContent === 'fixture-model'", "retained catalog after cancelled reconnect");
    console.log("PASS: unfinished dismissal, retry, completion before dismissal, reopen and cancelled reconnect");
    // Exercise the gesture gate in the same task as starting an action, before
    // React has committed the new busy state. Status IPC releases the held action.
    const actionAndSwipe = selector => ev(`(() => {
      const dialog = document.querySelector(".pi-native-modal");
      const target = dialog.querySelector(".modal-header");
      const action = dialog.querySelector(${JSON.stringify(selector)});
      if (!action || action.disabled) throw Error("Action unavailable");
      action.click();
      const touch = y => new Touch({ identifier: 99, target, clientX: 80, clientY: y });
      const send = (type, y, end = false) => target.dispatchEvent(new TouchEvent(type, {
        bubbles: true, cancelable: true, touches: end ? [] : [touch(y)], changedTouches: [touch(y)]
      }));
      send("touchstart", 40);
      const claimed = !send("touchmove", 40 + dialog.offsetHeight * .6);
      send("touchend", 40 + dialog.offsetHeight * .6, true);
      return claimed;
    })()`);
    assert.equal(await actionAndSwipe(".native-provider .inline-row .primary-button"), true);
    assert.equal(await ev("Boolean(document.querySelector('.pi-native-modal[open]:not([data-sheet-motion])'))"), true);
    await status();
    await wait("document.querySelector('.pi-native-modal .banner')?.textContent.includes('Fixture connection failure')", "failed held connect remains visible");
    assert.equal(await ev("Boolean(document.querySelector('.pi-native-modal[open]:not([data-sheet-motion])'))"), true);
    assert.equal(await actionAndSwipe(".native-provider .inline-row .danger-link"), true);
    await status();
    await wait("document.querySelector('.native-provider .status-dot.grey') && !document.querySelector('.native-provider .inline-row .primary-button').disabled && document.querySelector('.pi-native-modal[open]:not([data-sheet-motion])')", "disconnect completed and sheet settled open");
    assert.equal(await ev("Boolean(document.querySelector('.pi-native-modal[open]:not([data-sheet-motion])'))"), true);
    console.log("PASS: pending connection error stays visible; active disconnect cannot be dismissed by a same-task gesture");
  } finally {
    page.close();
  }
});
