import type { MobileFsBackend, YapExamNativePlugin } from "./native-plugin.js";
import type { ShellHost } from "../../app/main/router-host.js";
import { registerLazyOAuthFlows } from "@earendil-works/pi-ai/lazy-oauth";

interface MobileDrivers {
  native: YapExamNativePlugin;
  fs: MobileFsBackend;
  openPracticeDb: ShellHost["openPracticeDb"];
  appVersion: string;
}

// The platform integration supplies drivers before loading this entry.
// Phase 2 deliberately does not install or simulate native drivers in production.
const drivers = (window as Window & { yapexamMobileDrivers?: MobileDrivers }).yapexamMobileDrivers;
if (!drivers) {
  document.getElementById("root")!.textContent = "Mobile platform drivers are not installed.";
} else {
  registerLazyOAuthFlows();
  void import("./bootstrap.js").then(async ({ bootstrapMobileApp }) => {
    await bootstrapMobileApp(drivers);
    await import("../../app/renderer/main.js");
  }).catch(() => {
    document.getElementById("root")!.textContent = "YapExam could not initialize local storage.";
  });
}
