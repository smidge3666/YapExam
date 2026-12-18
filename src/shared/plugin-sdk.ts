/** Public API. Plugins ship browser ESM and need no framework or host imports. */
export const PLUGIN_API_VERSION = 1 as const;
export const PLUGIN_CAPABILITIES = ["ui", "storage", "paper.read", "paper.draft", "paper.navigate", "commands"] as const;
export type PluginCapability = typeof PLUGIN_CAPABILITIES[number];

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  apiVersion: number;
  minAppVersion: string;
  description: string;
  author?: string;
  entry?: string;
  styles?: string;
  capabilities: readonly PluginCapability[];
}

export type ThemeSnapshot = Readonly<{ name: string; dark: boolean }>;
export type AppViewSnapshot = Readonly<{ view: string; subjectId: string | null; sessionId: string | null }>;
export type PaperSnapshot = Readonly<{
  subjectId: string;
  sessionId: string;
  selectedUnit: Readonly<{ id: string; label: string; choice: boolean }> | null;
  page: number;
  schemePage: number | null;
}>;
export type InsertDraftResult = { ok: true } | {
  ok: false;
  reason: "no-paper" | "no-selection" | "mcq-unit" | "voice-active" | "read-error" | "structure-review" | "empty-text";
};
export type Dispose = () => void;
export type Subscribe = (listener: () => void) => Dispose;
// Also typecheck the manifest contract in the DOM-free main build.
type Container = typeof globalThis extends { HTMLElement: { prototype: infer Element } } ? Element : never;
export type Mount = (container: Container, ctx: PluginContext) => void | Dispose;
interface Surface { id: string; label: string; icon?: string; mount: Mount }
export type PaperTabDefinition = Surface;
export type FloatingToolDefinition = Surface;
export type SidebarViewDefinition = Surface;
export type PluginSettingsDefinition = Surface;
export interface PluginModalDefinition { title: string; mount: Mount }
export interface CommandDefinition {
  id: string;
  title: string;
  defaultShortcut?: string;
  when?: "global" | "paper";
  run(): void | Promise<void>;
}
export interface PluginContext {
  readonly manifest: Readonly<PluginManifest>;
  readonly app: {
    readonly version: string;
    readonly platform: "desktop" | "mobile";
    readonly narrowMobile: boolean;
    readonly theme: ThemeSnapshot;
    readonly activeView: AppViewSnapshot;
    subscribe: Subscribe;
  };
  readonly paper: {
    getSnapshot(): PaperSnapshot | null;
    subscribe: Subscribe;
    insertDraftText(text: string, mode?: "insert" | "append"): InsertDraftResult;
    navigatePage(slot: "question" | "scheme", page: number): boolean;
    /** Toggle a tab registered by this plugin. */
    toggleTab(id: string): void;
  };
  readonly ui: {
    registerPaperTab(def: PaperTabDefinition): Dispose;
    registerFloatingTool(def: FloatingToolDefinition): Dispose;
    registerSidebarView(def: SidebarViewDefinition): Dispose;
    registerSettingsPane(def: PluginSettingsDefinition): Dispose;
    showToast(message: string, tone?: "info" | "success" | "warning" | "error"): void;
    openModal(def: PluginModalDefinition): Dispose;
    assetUrl(relativePath: string): string;
  };
  readonly commands: { registerCommand(def: CommandDefinition): Dispose };
  readonly storage: {
    load<T = unknown>(): Promise<T | null>;
    save(value: unknown): Promise<void>;
    clear(): Promise<void>;
  };
  onCleanup(dispose: Dispose): void;
}
export interface PluginModule {
  onload(ctx: PluginContext): void | Promise<void>;
  onunload?(): void | Promise<void>;
}
