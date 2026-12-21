import { manifest as anki } from "../../../plugins/core/anki/manifest.js";
import { manifest } from "../../../plugins/core/calculator-570ex/manifest.js";
import type { PluginManifest, PluginModule } from "@shared/plugin-sdk.js";

export interface CorePlugin {
  manifest: PluginManifest;
  defaultEnabled: boolean;
  load: () => Promise<{ default: PluginModule; styles?: string }>;
}
export const corePlugins: readonly CorePlugin[] = [
  { manifest, defaultEnabled: false, load: () => import("../../../plugins/core/calculator-570ex/index.js") },
  { manifest: anki, defaultEnabled: false, load: () => import("../../../plugins/core/anki/index.js") },
];
