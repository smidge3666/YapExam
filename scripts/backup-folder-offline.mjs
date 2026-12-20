// Real mobile CSS and a full renderer reload, with a disposable Electron session.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { withTestElectron, freePort, connectTestPage, eventually } from "./test-electron.mjs";

await withTestElectron("yapexam-backup-ui-", async (dir, launch) => {
  await build({
    bundle: true, external: ["/*.png"], jsx: "automatic", outfile: join(dir, "fixture.js"),
    define: { "process.env.NODE_ENV": '"production"' },
    stdin: { resolveDir: resolve("src/app/renderer/ui"), loader: "tsx", contents: `
      import "../styles.css";
      import "./mobile.css";
      import { createRoot } from "react-dom/client";
      import { BackupFolderSettings } from "./BackupFolderSettings";
      const ok = value => ({ ok: true, value });
      window.harness = {
        "backup:status": async () => ok({ supported: true, configured: false, state: "idle" }),
        "backup:chooseFolder": async () => ok({ token: "pick", folderName: "Documents", localHasData: window.localHasData,
          inspection: { kind: "existing_backup", updatedAt: "2026-01-02", sessionCount: 2, subjectCount: 1 } }),
        "backup:discardPick": async () => ok(undefined),
        "backup:restore": async req => {
          if (!req.confirmedOverwriteLocal || req.token !== "pick") throw Error("Invalid restore request");
          sessionStorage.restored = "yes";
          return ok({ reloadRequired: true });
        }
      };
      if (sessionStorage.restored) document.body.dataset.reloaded = "yes";
      createRoot(document.querySelector("main")).render(<BackupFolderSettings home/>);
    ` },
  });
  await writeFile(join(dir, "index.html"), '<!doctype html><html data-mobile="true"><link rel="stylesheet" href="fixture.css"><main></main><script src="fixture.js"></script>');
  const entry = join(dir, "main.cjs");
  await writeFile(entry, `
    const { app, BrowserWindow } = require("electron");
    let win;
    app.whenReady().then(() => {
      win = new BrowserWindow({ width: 360, height: 480, useContentSize: true });
      win.loadFile(require("node:path").join(__dirname, "index.html"));
    });
  `);
  const port = await freePort();
  const page = await connectTestPage(port, launch(port, "ignore", entry));
  try {
    await eventually(() => page.evaluate('document.querySelector("main button")?.textContent === "Restore from backup folder"'), "Home restore action");
    for (const localHasData of [true, false]) {
      await page.evaluate(`window.localHasData = ${localHasData}`);
      await page.evaluate('document.querySelector("main button").click()');
      await eventually(() => page.evaluate('!!document.querySelector("dialog[open]")'), "confirmation");
      for (const [width, height] of [[360, 480], [320, 568], [640, 360]]) {
        await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
        assert.equal(await page.evaluate(`(() => {
          const dialog = document.querySelector("dialog[open]");
          const actions = dialog.querySelector(".modal-actions");
          return innerWidth === ${width} && dialog.scrollWidth <= dialog.clientWidth &&
            getComputedStyle(actions).position === "sticky" &&
            [...document.querySelectorAll("button")].every(b => b.getBoundingClientRect().height >= 44);
        })()`), true, `dialog at ${width}x${height}`);
      }
      if (localHasData) {
        await page.evaluate('document.querySelector("dialog [data-mobile-back]").click()');
        await eventually(() => page.evaluate('!document.querySelector("dialog")'), "cancel overwrite");
      }
    }
    await page.evaluate('document.querySelector("dialog .primary-button").click()');
    await eventually(() => page.evaluate('document.body?.dataset.reloaded === "yes"').catch(() => false), "fresh renderer after restore");
    console.log("PASS backup dialog at three mobile sizes and reload after confirmed restore");
  } finally { page.close(); }
});
