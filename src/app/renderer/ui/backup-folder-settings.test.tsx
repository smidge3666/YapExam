import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";
import { trackTempDir } from "../../main/test-support/temp-dirs.js";

it.skipIf(!existsSync("/usr/bin/chromium"))("handles folder inspection, cancellation, replacement and clean reload in Chromium", async () => {
  const dir = await trackTempDir("yapexam-backup-ui-");
  const bundle = await build({ bundle: true, write: false, jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    stdin: { resolveDir: resolve("src/app/renderer/ui"), loader: "tsx", contents: `
import { createRoot } from "react-dom/client";
import { BackupFolderSettings } from "./BackupFolderSettings";
const output = document.querySelector("output");
async function test() {
  if (sessionStorage.restored) { output.textContent = "backup-ui-passed"; return; }
  let status = { supported: false, configured: false, folderName: null, state: "idle" };
  let hasData = false, discarded = 0, subscribe;
  const ok = value => ({ ok: true, value });
  const tick = () => new Promise(done => setTimeout(done, 30));
  const find = label => [...document.querySelectorAll("button")].find(b => b.textContent === label);
  const must = value => { if (!value) throw Error("Control assertion failed: " + document.body.innerText); };
  const click = async label => { must(find(label)); find(label).click(); await tick(); };
  window.harness = {
    onBackupStatus: fn => { subscribe = fn; return () => {}; }, "backup:status": async () => ok(status),
    "backup:chooseFolder": async () => ok({ token: "pick", folderName: "Documents", localHasData: hasData,
      inspection: { kind: "existing_backup", updatedAt: "2026-01-02", sessionCount: 2, subjectCount: 1 } }),
    "backup:discardPick": async () => { discarded++; return ok(); },
    "backup:linkFolder": async req => { must(req.mode === "overwrite_remote"); status = { ...status, configured: true }; return ok(status); },
    "backup:disconnect": async () => { status.configured = false; return ok({...status}); },
    "backup:restore": async req => { must(req.confirmedOverwriteLocal && req.token === "pick"); sessionStorage.restored = 1; return ok({reloadRequired:true}); }
  };
  const root = createRoot(document.querySelector("main"));
  root.render(<BackupFolderSettings/>);
  await tick();
  must(!document.querySelector("button"));
  status.supported = true;
  subscribe({...status}); await tick();
  await click("Choose backup folder");
  must(find("Restore & enable auto-backup") && !find("Overwrite backup with this device’s data"));
  await click("Cancel"); must(discarded === 1);
  hasData = true;
  await click("Choose backup folder"); await click("Overwrite backup with this device’s data");
  must(find("Back up now") && find("Change folder"));
  subscribe({...status, state:"permission_lost"}); await tick(); must(document.body.innerText.includes("Folder access lost"));
  subscribe({...status, state:"conflict"}); await tick(); must(document.body.innerText.includes("Backup conflict"));
  await click("Restore from folder"); await click("Cancel");
  await click("Disconnect"); await click("Disconnect folder");
  hasData = false;
  root.render(<BackupFolderSettings home/>); await tick();
  await click("Restore from backup folder"); await click("Restore & enable auto-backup");
}
test().catch(e => output.textContent = e.message);
` } });
  await writeFile(join(dir, "fixture.js"), bundle.outputFiles[0]!.contents);
  await writeFile(join(dir, "index.html"), '<main></main><output></output><script src="fixture.js"></script>');
  const { stdout } = await promisify(execFile)("/usr/bin/chromium", ["--headless", "--no-sandbox", "--disable-gpu",
    "--disable-background-networking", "--disable-dev-shm-usage", "--user-data-dir=" + join(dir, "profile"),
    "--virtual-time-budget=5000", "--dump-dom", pathToFileURL(join(dir, "index.html")).href], { timeout: 25000 });
  expect(stdout).toContain("<output>backup-ui-passed</output>");
}, 30000);
