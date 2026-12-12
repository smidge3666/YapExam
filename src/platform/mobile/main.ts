import { Capacitor } from "@capacitor/core";
import type { MobileDrivers } from "./capacitor-drivers.js";
import { registerLazyOAuthFlows } from "@earendil-works/pi-ai/lazy-oauth";

void (async () => {
  let drivers = (window as Window & { yapexamMobileDrivers?: MobileDrivers }).yapexamMobileDrivers;
  if (!drivers && Capacitor.isNativePlatform()) {
    const { createCapacitorMobileDrivers } = await import("./capacitor-drivers.js");
    drivers = await createCapacitorMobileDrivers();
  }
  if (!drivers) {
    document.getElementById("root")!.textContent = "Mobile platform drivers are not installed.";
    return;
  }
  registerLazyOAuthFlows();
  const { bootstrapMobileApp } = await import("./bootstrap.js");
  await bootstrapMobileApp(drivers);
  await import("../../app/renderer/main.js");
})().catch(() => {
  document.getElementById("root")!.textContent = "YapExam could not initialize local storage.";
});
