import type { CommandDefinition, Dispose, PaperTabDefinition, PluginContext } from "@shared/plugin-sdk.js";
import type { PluginsHostSnapshot } from "@shared/plugin-ipc.js";

export interface Registration<T = PaperTabDefinition> {
  key: string;
  ctx: PluginContext;
  def: T;
  close: Dispose;
}
export type Surface = "paperTabs" | "floatingTools" | "sidebarViews" | "settingsPanes" | "activeModals";
export type ToolWindow = { x: number; y: number; width: number; height: number; zIndex: number; open: boolean };
type Status = "idle" | "loading" | "active" | "error";
interface State extends Record<Surface, Registration[]> {
  config: PluginsHostSnapshot | null;
  commands: Registration<CommandDefinition>[];
  windows: Record<string, ToolWindow>;
  activeMobileToolId: string | null;
  status: Record<string, { state: Status; error?: string }>;
  notice?: { message: string; tone: string };
}

export class Registry {
  private nextZ = 0;
  private listeners = new Set<Dispose>();
  private value: State = {
    config: null, commands: [], paperTabs: [], floatingTools: [], sidebarViews: [], settingsPanes: [],
    activeModals: [], windows: {}, activeMobileToolId: null, status: {},
  };
  subscribe = (fn: Dispose) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };
  snapshot = () => this.value;
  update(patch: Partial<State>) {
    this.value = { ...this.value, ...patch };
    for (const listener of this.listeners) listener();
  }
  status(id: string, state: Status, error?: string) {
    this.update({ status: { ...this.value.status, [id]: { state, error } } });
  }
  register(type: Surface | "commands", ctx: PluginContext, definition: PaperTabDefinition | CommandDefinition) {
    const key = ctx.manifest.id + ":" + definition.id;
    const command = type === "commands";
    if (typeof definition.id !== "string" || !/^[a-z0-9-]{1,64}$/.test(definition.id) || this.value[type].some(r => r.key === key) ||
        (command ? !("run" in definition && typeof definition.run === "function" && typeof definition.title === "string" &&
          (definition.defaultShortcut === undefined || typeof definition.defaultShortcut === "string"))
          : !("mount" in definition && typeof definition.mount === "function" && typeof definition.label === "string" &&
              (definition.icon === undefined || typeof definition.icon === "string")))) throw Error("Invalid plugin registration.");
    const item = { key, ctx, def: Object.freeze({ ...definition }), close: () => {
      if (type === "floatingTools") {
        const windows = { ...this.value.windows };
        delete windows[key];
        this.update({ windows });
        this.closeMobileTool(key);
      }
      this.update({ [type]: this.value[type].filter(r => r !== item) });
    } };
    this.update({ [type]: [...this.value[type], item] });
    if (type === "floatingTools") this.restoreWindow(key);
    return item.close;
  }
  private restoreWindow(key: string) {
    try {
      const data: ToolWindow = JSON.parse(localStorage.getItem("plugin-tool:" + key) ?? "null");
      if (data && [data.x, data.y, data.width, data.height].every(Number.isFinite)) {
        // Stacking is session-local. Ignore legacy timestamp z-indices.
        const box = { ...data, open: data.open === true, zIndex: ++this.nextZ };
        this.update({ windows: { ...this.value.windows, [key]: box } });
      }
    } catch { /* No saved window. */ }
  }
  focusWindow(key: string) {
    const current = this.value.windows[key];
    if (!current?.open || current.zIndex === this.nextZ) return;
    this.update({ windows: { ...this.value.windows, [key]: { ...current, zIndex: ++this.nextZ } } });
  }
  window(key: string, patch: Partial<Omit<ToolWindow, "zIndex">>) {
    const current = this.value.windows[key] ?? { x: 18, y: 18, width: 320, height: 340, open: false, zIndex: 1 };
    const next = { ...current, ...patch, zIndex: patch.open ? ++this.nextZ : current.zIndex };
    this.update({ windows: { ...this.value.windows, [key]: next } });
    try { localStorage.setItem("plugin-tool:" + key, JSON.stringify(next)); } catch { /* Storage unavailable. */ }
  }
  closeMobileTool = (key?: string) => {
    if (!this.value.activeMobileToolId || key && key !== this.value.activeMobileToolId) return false;
    this.update({ activeMobileToolId: null });
    return true;
  };
}
