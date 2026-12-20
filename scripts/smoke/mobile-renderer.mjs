import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { withTestElectron } from "../test-electron.mjs";
import { bootPaperApp, loopbackMainEntry, waitForRenderer } from "./harness.mjs";

// Apply the Android flag and styles before React mounts in a fresh offline desktop shell.
export async function withMobileRenderer(test) {
  const styles = await Promise.all(["mobile.css", "mobile-pdf-controls.css", "mobile-session-panels.css"]
    .map(file => readFile("src/app/renderer/ui/" + file, "utf8")));
  await withTestElectron("spm-mobile-renderer-", async (userData, launch) => {
    const errors = [];
    const { page } = await bootPaperApp(launch, await loopbackMainEntry(userData), errors);
    try {
      await page.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 640, deviceScaleFactor: 1, mobile: true });
      await page.send("Emulation.setTouchEmulationEnabled", { enabled: true });
      await page.send("Page.enable");
      await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `
        document.addEventListener("readystatechange", () => {
          if (document.readyState !== "interactive") return;
          document.documentElement.dataset.mobile = "true";
          const style = document.createElement("style");
          style.textContent = ${JSON.stringify(styles.join("\n"))};
          document.head.append(style);
        });` });
      await page.send("Page.reload");
      await waitForRenderer(page.evaluate, "document.documentElement?.dataset.mobile === 'true' && document.querySelector('button[title=Settings]')", "mobile shell");
      await test(page);
      assert.deepEqual(errors, []);
    } finally { page.close(); }
  });
}
