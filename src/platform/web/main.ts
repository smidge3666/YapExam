import { installWebLifecycle } from "../../app/renderer/mobile-lifecycle.js";
import { version } from "../../../package.json";
import { openWorkspace } from "./workspace.js";
import { openPractice } from "./practice.js";
import { browserDrivers } from "./drivers.js";
import "../../app/renderer/ui/mobile.css";
import "../../app/renderer/ui/mobile-pdf-controls.css";
import "../../app/renderer/ui/mobile-session-panels.css";
import "./web.css";

const root = document.getElementById("root")!;
function showError(message: string) {
  const alert = document.createElement("p");
  alert.setAttribute("role", "alert");
  alert.textContent = message;
  root.replaceChildren(alert);
}

async function start() {
  if (!window.isSecureContext || !navigator.locks || window.top !== window.self) {
    showError("Open YapExam directly in a current browser over HTTPS.");
    return;
  }
  await navigator.locks.request("yapexam-workspace", { ifAvailable: true }, async lock => {
    if (!lock) {
      showError("YapExam is already open. Close the other tab and reload to continue.");
      return;
    }
    const fs = await openWorkspace();
    const native = await browserDrivers(fs);
    const { bootstrapMobileApp } = await import("../mobile/bootstrap.js");
    installWebLifecycle();
    await bootstrapMobileApp({ native, fs, appVersion: version, openPracticeDb: path => openPractice(fs, path) });
    let installing: Promise<string> | undefined;
    Object.defineProperty(window, "installSamplePaper", { value: () =>
      installing ??= import("./sample.js").then(module => module.installSample(fs)).finally(() => { installing = undefined; }) });
    await import("../../app/renderer/main.js");
    window.addEventListener("pageshow", event => { if (event.persisted) location.reload(); });
    await new Promise<void>(resolve => window.addEventListener("pagehide", () => resolve(), { once: true }));
  });
}

void start().catch(() => {
  showError("YapExam could not open local storage. Allow site storage and reload this page.");
});
