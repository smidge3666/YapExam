import type { MobileFsBackend, YapExamNativePlugin } from "./native-plugin.js";
import type { ShellHost } from "../../app/main/router-host.js";
import { nativeBridge, type CapacitorBridge } from "./capacitor-bridge.js";
import { createCapacitorFsBackend, type SyncFs } from "./capacitor-fs-backend.js";
import { openCapacitorSqlDatabase } from "./capacitor-sql-database.js";
import { createCapacitorNativePlugin } from "./capacitor-native-plugin.js";

export interface MobileDrivers {
  native: YapExamNativePlugin;
  fs: MobileFsBackend;
  openPracticeDb: ShellHost["openPracticeDb"];
  appVersion: string;
  agy: boolean;
}

export async function createCapacitorMobileDrivers(
  bridge: CapacitorBridge = nativeBridge,
  syncFs?: SyncFs,
): Promise<MobileDrivers> {
  const { version, agy } = await bridge.getAppVersion();
  if (typeof version !== "string" || !version) throw new Error("Missing native app version.");
  const native = createCapacitorNativePlugin(bridge);
  if (agy === true) native.agy = bridge;
  return {
    native,
    fs: createCapacitorFsBackend(bridge, syncFs),
    openPracticeDb: path => openCapacitorSqlDatabase(bridge, path),
    appVersion: version,
    agy: agy === true,
  };
}
