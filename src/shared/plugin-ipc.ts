import type * as Anki from "./anki.js";
import type { PluginAgentRunInput, PluginAgentRunResult, PluginAgentErrorReason, PluginManifest } from "./plugin-sdk.js";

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
export type AgentRequest = PluginAgentRunInput & {
  pluginId: string; requestId: string; roleId: string; subjectId?: string | null; timeoutMs?: number;
};
export type AgentReply = { result: PluginAgentRunResult } | { reason: PluginAgentErrorReason };
export interface PluginsIpc {
  "plugins:ankiCapture": Channel<{ practiceId: string; revision: number; assessmentRevision: number; digest: string }, Anki.AnkiSource>;
  "plugins:ankiSubmit": Channel<Anki.AnkiSelection, number>;
  "plugins:ankiStatus": Channel<"retry" | "dismiss" | undefined, Anki.CaptureStatus>;
  "plugins:ankiConsume": Channel<string, Anki.AnkiSource | "busy" | "changed" | "failed" | "gone">;
  "plugins:ankiAck": Channel<{ id: string; outcome: Anki.CaptureOutcome }, Anki.CaptureSummary | null>;
  "plugins:ankiExport": Channel<Uint8Array, "saved" | "shared" | "canceled">;
  "plugins:runAgent": Channel<AgentRequest, AgentReply>;
  "plugins:cancelAgent": Channel<Pick<AgentRequest, "pluginId" | "requestId">, { ok: true }>;
  "plugins:state": Channel<undefined>;
  "plugins:setConfig": Channel<PluginsConfigPatch>;
  "plugins:recordBootCrash": Channel<{ id: string }>;
  "plugins:rescan": Channel<undefined>;
  "plugins:importZip": Channel<undefined, PluginImport>;
  "plugins:uninstall": Channel<{ id: string; deleteData: boolean }>;
  "plugins:openFolder": Channel<undefined, { opened: boolean }>;
  "plugins:readData": Channel<{ id: string }, { data: unknown }>;
  "plugins:writeData": Channel<{ id: string; data: unknown }, { ok: true }>;
}
export const PLUGIN_CHANNELS = [
  "plugins:ankiCapture", "plugins:ankiSubmit", "plugins:ankiStatus", "plugins:ankiConsume", "plugins:ankiAck", "plugins:ankiExport", "plugins:runAgent", "plugins:cancelAgent",
  "plugins:state", "plugins:setConfig", "plugins:recordBootCrash", "plugins:rescan",
  "plugins:importZip", "plugins:uninstall", "plugins:openFolder", "plugins:readData", "plugins:writeData",
] as const satisfies readonly (keyof PluginsIpc)[];
