import type { PluginManifest } from "./plugin-sdk.js";

export interface DiscoveredPlugin extends PluginManifest { entry: string }
export interface PluginsConfig {
  thirdPartyEnabled: boolean;
  safeMode: boolean;
  enabled: Record<string, boolean>;
  shortcutOverrides: Record<string, string | null>;
  crashDisabled: Record<string, string>;
}
export type PluginsConfigPatch = Partial<Omit<PluginsConfig, "crashDisabled">> & { clearCrash?: string };
export interface PluginsHostSnapshot extends PluginsConfig {
  plugins: DiscoveredPlugin[];
  warnings: string[];
}
export type PluginImport = {
  status: "installed" | "updated" | "canceled";
  plugin?: DiscoveredPlugin;
  snapshot: PluginsHostSnapshot;
};
type Channel<Request, Response = PluginsHostSnapshot> = { request: Request; response: Response };
export interface PluginsIpc {
  "plugins:state": Channel<undefined>;
  "plugins:setConfig": Channel<PluginsConfigPatch>;
  "plugins:recordBootCrash": Channel<{ id: string; message: string }>;
  "plugins:rescan": Channel<undefined>;
  "plugins:importZip": Channel<undefined, PluginImport>;
  "plugins:uninstall": Channel<{ id: string; deleteData: boolean }>;
  "plugins:openFolder": Channel<undefined, { opened: boolean }>;
  "plugins:readData": Channel<{ id: string }, { data: unknown }>;
  "plugins:writeData": Channel<{ id: string; data: unknown }, { ok: true }>;
}
export const PLUGIN_CHANNELS = [
  "plugins:state", "plugins:setConfig", "plugins:recordBootCrash", "plugins:rescan",
  "plugins:importZip", "plugins:uninstall", "plugins:openFolder", "plugins:readData", "plugins:writeData",
] as const satisfies readonly (keyof PluginsIpc)[];
