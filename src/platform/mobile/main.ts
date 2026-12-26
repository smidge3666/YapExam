import { Capacitor } from "@capacitor/core";
import { App } from "@capacitor/app";
import { Keyboard } from "@capacitor/keyboard";
import { Haptics, ImpactStyle, NotificationType } from "@capacitor/haptics";
import type { MobileDrivers } from "./capacitor-drivers.js";
import { registerLazyOAuthFlows } from "@earendil-works/pi-ai/lazy-oauth";
import { installMobileLifecycle } from "../../app/renderer/mobile-lifecycle.js";
import { configureOrbHaptics } from "../../app/renderer/ui/orb-haptics.js";
import "../../app/renderer/ui/mobile.css";
import "../../app/renderer/ui/mobile-pdf-controls.css";
import "../../app/renderer/ui/mobile-session-panels.css";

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
  document.documentElement.dataset.platform = Capacitor.getPlatform();
  document.documentElement.dataset.mobile = "true";
  if (drivers.native.agy) document.documentElement.dataset.agy = "true";
  if (Capacitor.isNativePlatform()) {
    configureOrbHaptics({
      tick: () => Haptics.impact({ style: ImpactStyle.Light }),
      warning: () => Haptics.notification({ type: NotificationType.Warning }),
      success: () => Haptics.notification({ type: NotificationType.Success }),
      error: () => Haptics.notification({ type: NotificationType.Error }),
      boundary: () => Haptics.impact({ style: ImpactStyle.Medium }),
    });
    installMobileLifecycle(App, Keyboard);
  }
  await import("../../app/renderer/main.js");
})().catch(() => {
  document.getElementById("root")!.textContent = "YapExam could not initialize local storage.";
});
